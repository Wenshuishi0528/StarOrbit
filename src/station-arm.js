import { Box3, DirectionalLight, MathUtils, Quaternion, Raycaster, Vector3 } from 'three';
import { onLanguageChange, t } from './i18n.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { ARM_MEMORY_KEY, readArmMemory } from './station-arm-launcher.js';
import { relocateArmMemory } from './station-arm-relocation.js';
import { jointIndicator } from './station-arm-hardware.js';
import { connectArmKeys } from './station-arm-keys.js';
import {
  advanceCameraGuide,
  chooseCameraDestination,
  readCameraGuide,
} from './station-arm-camera-guide.js';
import { createArmCapturePanel } from './station-arm-capture-panel.js';
import { createStationArmOperations } from './station-arm-operations.js';
import { stationOrbitNear } from './station-camera-depth.js';
import { armReferenceBasis, renderArmReference } from './station-arm-reference.js';
import { createArmWorkpanel, reasonText } from './station-arm-workpanel.js';
import {
  createArmExercise,
  indicateJoint,
  readArmRig,
  stationObstacles,
} from './station-arm-rig.js';

const titles = { TH: '天和大机械臂', WT: '问天小机械臂' };
const siteNames = { rack: '相机货架', A: '安装座 A', B: '安装座 B' };
const cameraActions = {
  enable: '开始搬运',
  'return-base': '返回相机工位',
  unberth: '解锁停泊端',
  'align-source': '对准相机',
  'pick-up': '抓起相机',
  'align-destination': '对准安装座',
  install: '锁紧并放下相机',
  working: '动作进行中',
  paused: '运动已暂停。',
  complete: '查看舱外相机',
  unavailable: '当前构型无法执行此动作。',
};
const cameraHints = {
  enable: '选好目的地后开始。相机和练习支架会随任务显示。',
  'return-base': '相机工装位于初始工位。返回初始停泊位后可搬运。',
  unberth: '先释放停泊端，另一端继续支撑机械臂。',
  'align-source': '将自由端移到相机接口。',
  'pick-up': '接口已就位，可以收紧抓手。',
  'align-destination': '将手中的相机移到所选安装座。',
  install: '相机已就位。锁紧安装座后，机械臂会松开抓手。',
  complete: '相机已锁定。可查看画面，或更换目的地继续搬运。',
};
const jointNames = [
  '肩部回转',
  '肩部偏航',
  '肩部俯仰',
  '肘部俯仰',
  '腕部俯仰',
  '腕部偏航',
  '腕部回转',
];
const modes = {
  external: 'armExternal',
  site: 'armSiteView',
  tool: 'armTool',
  wrist: 'armWrist',
  installed: 'armInstalled',
};
const delta = (from, to) => Math.max(...to.map((v, i) => Math.abs(v - from[i])));
const assignText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
const cleanAngle = (number) =>
  (Math.abs(number) < 0.025 ? '0' : Number(number.toFixed(1)).toString()) + '°';

function bookmark(camera, controls) {
  return {
    position: camera.position.clone(),
    up: camera.up.clone(),
    target: controls.target.clone(),
    fov: camera.fov,
    zoom: camera.zoom,
    min: controls.minDistance,
    max: controls.maxDistance,
    enabled: controls.enabled,
  };
}
function restoreCamera(camera, controls, saved) {
  controls.stopMotion();
  camera.position.copy(saved.position);
  camera.up.copy(saved.up);
  camera.fov = saved.fov;
  camera.zoom = saved.zoom;
  camera.updateProjectionMatrix();
  controls.minDistance = saved.min;
  controls.maxDistance = saved.max;
  controls.enabled = saved.enabled;
  controls.target.copy(saved.target);
  camera.lookAt(controls.target);
  controls.update();
}

export function createStationArmWorkspace(sim, launcher, returningChanged) {
  const { camera, controls, stage, groups, scene } = sim.api;
  const style = document.createElement('style');
  style.textContent = __STATION_ARM_STYLE__;
  const dialog = document.createElement('dialog');
  dialog.id = 'stationArmWindow';
  dialog.setAttribute('data-workspace-fullscreen', '');
  dialog.setAttribute('aria-labelledby', 'armTitle');
  dialog.innerHTML = __STATION_ARM_PANEL__;
  document.head.append(style);
  document.body.append(dialog);
  const inputs = Object.fromEntries(
    [...dialog.querySelectorAll('[id]')].map((node) => [node.id, node])
  );
  const marker = inputs.armMarker,
    reticle = inputs.armReticle,
    viewport = inputs.armViewport;
  const rigs = new Map(),
    exercises = new Map();
  const worklight = new DirectionalLight(0xe0f1ff, 2.2),
    ring = jointIndicator();
  const tempQ = new Quaternion(),
    forward = new Vector3(),
    point = new Vector3(),
    up = new Vector3();
  const outside = new Vector3(0.12, -0.23, 1).normalize(),
    previousToolCenter = new Vector3(),
    previousSiteCenter = new Vector3();
  const markerRay = new Raycaster(),
    markerHits = [],
    markerPosition = new Vector3(),
    markerDirection = new Vector3();
  markerRay.firstHitOnly = true;
  const saved = readArmMemory();
  const resumeAfterWings = document.createElement('button');
  resumeAfterWings.id = 'armResumeAfterWings';
  resumeAfterWings.type = 'button';
  let blockedWing = null;
  let task,
    selected = '',
    driveGroup = 'both',
    joint = 0,
    view = 'external',
    motion = null,
    afterRelease = null,
    before,
    placeholder,
    zenithOverview = null,
    active = false,
    paused = false,
    lastPinUpdate = -Infinity,
    opsSignature = '',
    lastRead = -Infinity,
    outdoor = null,
    notice = '',
    noticeParams = {},
    noticeError = false;
  const operations = createStationArmOperations({
    groups,
    rigs,
    exercise,
    wingDrive: (id, degrees, side) => sim.tracker.armWing(id, degrees, side),
    wingTracking: () => document.getElementById('autoTrack').checked,
    saved: saved.$operations,
  });
  sim.tracker.trackArmWing = operations.trackWing;
  const storedJob = saved.$operations?.job;
  let returning = ['park', 'park-all'].includes(storedJob?.verb) || !!storedJob?.parkRequest;
  if (returning) returningChanged(true);
  const work = createArmWorkpanel(inputs, operations, rigs, (id) => sim.api.instanceName(id));
  const capture = createArmCapturePanel(inputs, operations, saved, save, result, {
    obstacles: () => sim.tracker.meshes,
  });
  const jointButtons = jointNames.map((key, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    const label = document.createElement('strong');
    label.textContent = 'J' + (index + 1);
    const value = document.createElement('small');
    button.append(label, value);
    button.onclick = () => chooseJoint(index);
    inputs.armJointStrip.append(button);
    return button;
  });
  const hardwareChanged = () => {
    sim.shadowCache.dirty = true;
  };
  function setTraining(id, enabled) {
    if (operations.training(id) === enabled) return;
    operations.setTraining(id, enabled);
    sim.tracker.rebuild();
    hardwareChanged();
  }
  function save() {
    for (const [id, value] of exercises) saved[id] = value.snapshot();
    saved.$operations = operations.snapshot();
    try {
      localStorage.setItem(ARM_MEMORY_KEY, JSON.stringify(saved));
    } catch {}
  }
  function relocateInstance(from, to, apply) {
    save();
    const original = { ...saved },
      previous = selected;
    const next = relocateArmMemory(
      original,
      from,
      to,
      exercises.get(from)?.snapshot() || original[from]
    );
    function replaceMemory(value) {
      for (const key of Object.keys(saved)) delete saved[key];
      Object.assign(saved, value);
    }
    replaceMemory(next);
    let applied = false;
    try {
      operations.prepareRelocation(to);
      const result = apply();
      applied = result !== false && result?.ok !== false;
      if (applied) {
        if (selected === from) {
          selected = to;
          task = exercises.get(to) || null;
        }
        save();
      }
      return applied;
    } finally {
      if (!applied) {
        replaceMemory(original);
        selected = previous;
        try {
          localStorage.setItem(ARM_MEMORY_KEY, JSON.stringify(original));
        } catch {}
      }
    }
  }
  function rebuild() {
    let removed = false;
    for (const [id, rig] of rigs) {
      if (groups[id] === rig.group) continue;
      if (active && id === selected) close();
      exercises.get(id)?.dispose();
      exercises.delete(id);
      rigs.delete(id);
      delete saved[id];
      removed = true;
    }
    for (const [id, group] of Object.entries(groups)) {
      if (rigs.has(id)) continue;
      const rig = readArmRig(group, sim.api.types[id]);
      if (!rig) continue;
      rigs.set(id, rig);
      if (saved[id]?.type === rig.type) exercise(id);
    }
    const obstacles = stationObstacles(groups, sim.api.rig);
    for (const value of exercises.values()) value.setObstacles(obstacles);
    operations.rebuild();
    if (!active && !returning) operations.releaseWings();
    if (removed) save();
    if (active) {
      work.change(selected, work.mode);
      refresh();
    }
  }
  function exercise(id) {
    if (!exercises.has(id)) {
      const rig = rigs.get(id);
      exercises.set(id, createArmExercise(rig, saved[id], stationObstacles(groups, sim.api.rig)));
      if (sim.capabilities.solarArrays) {
        sim.tracker.rebuild();
        sim.dirty = true;
      }
    }
    return exercises.get(id);
  }
  function choose(id, group) {
    if (!rigs.has(id)) return false;
    const state = operations.state(id);
    const samePair = active && state.combined && (selected === id || selected === state.partner);
    const previousView = view;
    capture.clear();
    keys.release();
    afterRelease = null;
    if (task) save();
    if (selected && selected !== id) setTraining(selected, false);
    driveGroup =
      group ||
      (samePair && selected !== id
        ? rigs.get(id).type === 'TH'
          ? 'large'
          : 'small'
        : state.combined
          ? driveGroup
          : 'both');
    selected = id;
    task = exercise(id);
    joint = 0;
    motion = null;
    notice = '';
    outdoor = null;
    inputs.armSelect.value = id;
    work.change(
      id,
      work.mode === 'payload' && state.cameraAvailable === false ? 'drive' : work.mode
    );
    setView(samePair && previousView !== 'installed' ? previousView : 'external', true);
    if (view === 'external') indicateJoint(ring, task.rig.joints[joint], task.rig.type);
    refresh();
    return true;
  }
  function training() {
    return work.mode === 'payload' && operations.training(selected);
  }
  function frame() {
    const arm = operations.state(selected);
    const pair =
      work.mode === 'pair'
        ? [work.pairId(), work.peer()]
        : arm.combined
          ? [selected, arm.partner]
          : [];
    const root = (rigs.get(pair[0]) || task.rig).root;
    const direction = outside.clone().applyQuaternion(root.getWorldQuaternion(tempQ));
    const cameraUp = new Vector3(0, 1, 0).applyQuaternion(tempQ);
    const zenith =
      work.mode === 'surface' &&
      arm.zenithReady &&
      work.catalog.find((site) => site.id === arm.zenithSite);
    if (zenith) {
      zenith.object.getWorldDirection(cameraUp);
      const along = new Vector3(1, 0, 0)
        .applyQuaternion(groups[selected].getWorldQuaternion(tempQ))
        .projectOnPlane(cameraUp)
        .normalize();
      direction
        .crossVectors(along, cameraUp)
        .addScaledVector(along, -0.45)
        .addScaledVector(cameraUp, 0.3)
        .normalize();
    }
    const right = cameraUp.clone().cross(direction).normalize();
    up.crossVectors(direction, right).normalize();
    const points = training()
      ? task.framePoints.map((local) => local.clone().applyMatrix4(root.matrixWorld))
      : work.mode === 'surface' && !zenith
        ? work.catalog.map((site) => site.object.getWorldPosition(new Vector3()))
        : [];
    if (zenith)
      points.push(
        zenith.object
          .getWorldPosition(new Vector3())
          .addScaledVector(cameraUp, -1.35 * VIEW_UNITS_PER_METRE)
      );
    if (!training()) {
      for (const [id, rig] of rigs) {
        if (id === selected || pair.includes(id)) {
          for (const { node } of rig.joints) points.push(node.getWorldPosition(new Vector3()));
          points.push(
            rig.tip.getWorldPosition(new Vector3()),
            rig.baseTip.getWorldPosition(new Vector3())
          );
        }
      }
      const rack = pair.length && root.getObjectByName('CSS_COUPLER_DOCK');
      if (rack) points.push(rack.getWorldPosition(new Vector3()));
    }
    const projected = new Box3(),
      dots = points.map((world) => {
        const dot = new Vector3(world.dot(right), world.dot(up), world.dot(direction));
        projected.expandByPoint(dot);
        return dot;
      });
    const mid = projected.getCenter(new Vector3());
    const center = right
      .clone()
      .multiplyScalar(mid.x)
      .addScaledVector(up, mid.y)
      .addScaledVector(direction, mid.z);
    const tanY = Math.tan(MathUtils.degToRad(camera.fov / 2)),
      tanX = tanY * camera.aspect;
    const margin = (zenith ? 1.15 : 0.48) * VIEW_UNITS_PER_METRE;
    const distance =
      Math.max(
        ...dots.map(
          (v) =>
            v.z -
            mid.z +
            Math.max(
              (Math.abs(v.x - mid.x) + margin) / tanX,
              (Math.abs(v.y - mid.y) + margin) / tanY
            )
        )
      ) * 1.16;
    camera.up.copy(up);
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, distance);
    controls.minDistance = 0.6 * VIEW_UNITS_PER_METRE;
    controls.maxDistance = Math.max(before.camera.max, distance * 5);
    controls.stopMotion();
    controls.update();
  }
  function frameTool(center, scale, tool) {
    const rig = rigs.get(tool.armId);
    const distance = ((rig.type === 'WT' ? 2.8 : 1.85) * scale) / Math.min(1, camera.aspect);
    const wristMeshes = new Set();
    const shoulder = tool.workingEnd === 'shoulder';
    (shoulder ? rig.root : rig.joints[6].node).traverse((node) => {
      if (node.isMesh && (!shoulder || /base|shoulder_terminal|shoulder_roll/i.test(node.name)))
        wristMeshes.add(node);
    });
    exercises.get(tool.armId)?.payload?.object.traverse((node) => wristMeshes.delete(node));
    // In the parked pose the open face points at the hull. Try oblique views on
    // both sides and check the actual rendered meshes before placing the camera.
    const eye = new Vector3(),
      axis = new Vector3(0, 0, 1).applyQuaternion(tempQ);
    let best = -1;
    markerRay.near = 0.014;
    markerRay.far = distance + 0.75 * scale;
    for (const z of [-0.72, -0.14, 0.45]) {
      for (const [x, y] of [
        [-1, 0.38],
        [1, 0.38],
        [-0.38, -1],
        [0.38, 1],
      ]) {
        eye.set(x, y, z).normalize().applyQuaternion(tempQ).multiplyScalar(distance).add(center);
        let visible = 0;
        for (const offset of [0, -0.16, 0.2]) {
          markerDirection
            .copy(center)
            .addScaledVector(axis, offset * scale)
            .sub(eye)
            .normalize();
          markerRay.set(eye, markerDirection);
          markerHits.length = 0;
          markerRay.intersectObjects(sim.tracker.meshes, false, markerHits);
          if (wristMeshes.has(markerHits[0]?.object)) visible++;
        }
        if (visible > best) {
          best = visible;
          camera.position.copy(eye);
        }
        if (visible === 3) return;
      }
    }
  }
  function followTool(reset = false) {
    const tool = operations.tool(selected);
    const { tip } = tool;
    const type = rigs.get(tool.armId).type;
    const scale = (type === 'TH' ? 1 : 0.68) * VIEW_UNITS_PER_METRE;
    tip.getWorldPosition(point);
    tip.getWorldQuaternion(tempQ);
    // Aim just behind the mating plane so both the rim and the wrist housing stay in frame.
    point.add(forward.set(0, 0, 0.18 * scale).applyQuaternion(tempQ));
    if (reset) {
      frameTool(point, scale, tool);
      camera.up.set(0, 1, 0).applyQuaternion(tempQ);
      controls.target.copy(point);
      controls.minDistance = 0.46 * scale;
      controls.maxDistance = 8 * scale;
    } else {
      forward.subVectors(point, previousToolCenter);
      camera.position.add(forward);
      controls.target.add(forward);
    }
    previousToolCenter.copy(point);
    controls.update();
  }
  function followSite(reset = false) {
    const site = work.target(true);
    if (!site) return;
    site.object.getWorldPosition(point);
    if (reset) {
      site.object.getWorldQuaternion(tempQ);
      const scale = VIEW_UNITS_PER_METRE * (site.family === 'large' ? 1 : 0.7);
      const distance = (2.05 * scale) / Math.min(1, camera.aspect);
      const meshes = new Set();
      site.object.traverse((node) => {
        if (node.isMesh) meshes.add(node);
      });
      const eye = new Vector3(),
        sample = new Vector3();
      let best = -1;
      markerRay.near = 0.014;
      markerRay.far = distance + scale;
      // A folded boom can sit directly above a fixture. Prefer a view of its
      // capture face before falling back to the outward normal.
      for (const [x, y, z] of [
        [0.33, 0.28, 1],
        [0.75, 0, 0.66],
        [-0.75, 0, 0.66],
        [0, 0.82, 0.58],
        [0, -0.82, 0.58],
        [1, 0, 0.29],
        [-1, 0, 0.29],
      ]) {
        forward.set(x, y, z).normalize().applyQuaternion(tempQ);
        eye.copy(point).addScaledVector(forward, distance);
        let score = 0;
        for (const [dx, dy] of [
          [0, 0],
          [-0.18, 0],
          [0.18, 0],
          [0, -0.18],
          [0, 0.18],
        ]) {
          sample
            .set(dx * scale, dy * scale, 0)
            .applyQuaternion(tempQ)
            .add(point);
          markerRay.set(eye, markerDirection.subVectors(sample, eye).normalize());
          markerHits.length = 0;
          markerRay.intersectObjects(sim.tracker.meshes, false, markerHits);
          if (meshes.has(markerHits[0]?.object)) score++;
        }
        if (score > best) {
          best = score;
          camera.position.copy(eye);
        }
        if (score === 5 || !meshes.size) break;
      }
      camera.up.set(0, 1, 0).applyQuaternion(tempQ);
      controls.target.copy(point);
      controls.minDistance = 0.35 * VIEW_UNITS_PER_METRE;
      controls.maxDistance = 12 * VIEW_UNITS_PER_METRE;
    } else {
      forward.subVectors(point, previousSiteCenter);
      camera.position.add(forward);
      controls.target.add(forward);
    }
    previousSiteCenter.copy(point);
    controls.update();
  }
  function setView(mode, reframe = false) {
    if (mode === 'installed' && (!training() || !['A', 'B'].includes(task.payloadAt))) return;
    if (mode !== view) keys.release();
    if (mode === 'site' && !work.target(true)) return;
    if (view === 'external' && active && !reframe && mode !== 'external')
      outdoor = bookmark(camera, controls);
    view = mode;
    camera.zoom = 1;
    camera.fov = { external: 42, site: 42, tool: 40, wrist: 72, installed: 58 }[mode];
    camera.updateProjectionMatrix();
    controls.stopMotion();
    controls.enabled = mode === 'external' || mode === 'tool' || mode === 'site';
    if (mode === 'external') {
      if (outdoor && !reframe) restoreCamera(camera, controls, outdoor);
      else frame();
    } else if (mode === 'site') followSite(true);
    else if (mode === 'tool') followTool(true);
    else followCamera();
    ring.visible = mode === 'external';
    reticle.hidden = mode !== 'wrist' && mode !== 'installed';
    inputs.armPointing.hidden = mode !== 'installed';
    for (const [name, id] of Object.entries(modes))
      inputs[id].setAttribute('aria-pressed', String(view === name));
    dialog.dataset.view = mode;
    inputs.armPilot.hidden = mode !== 'wrist';
    inputs.armJointKeys.hidden = mode === 'wrist';
    inputs.armPilotKeys.hidden = mode !== 'wrist';
    updateReadings();
    lastPinUpdate = -Infinity;
  }
  function followCamera() {
    const sensor = view === 'wrist' ? operations.tool(selected).wrist : task.payload.sensor;
    sensor.getWorldPosition(camera.position);
    sensor.getWorldQuaternion(tempQ);
    camera.up.set(0, 1, 0).applyQuaternion(tempQ);
    forward.set(0, 0, -1).applyQuaternion(tempQ);
    controls.target.copy(camera.position).addScaledVector(forward, VIEW_UNITS_PER_METRE);
    camera.lookAt(controls.target);
  }
  function targetInSight(target) {
    markerDirection.subVectors(markerPosition, camera.position);
    const length = markerDirection.length();
    if (target.getWorldDirection(point).dot(markerDirection) >= 0) return false;
    markerRay.set(camera.position, markerDirection.normalize());
    markerRay.near = camera.near;
    markerRay.far = length - 0.008;
    // The Tianhe reference marks the axis at the base of a raised optical
    // stud. Its own visible face is the target. Only objects in front of the
    // actual surface should suppress its annotation.
    if (target.children.length) {
      markerHits.length = 0;
      markerRay.intersectObject(target, true, markerHits);
      if (markerHits.length) markerRay.far = markerHits[0].distance - 0.008;
    }
    for (const mesh of sim.tracker.meshes) {
      if (!mesh.visible || mesh === target) continue;
      markerHits.length = 0;
      mesh.raycast(markerRay, markerHits);
      if (markerHits.length) return false;
    }
    return true;
  }
  function updatePins(wall) {
    const visible = view === 'external' && work.mode === 'surface';
    inputs.armSiteMarkers.hidden = !visible;
    if (!visible || wall - lastPinUpdate < 100) return;
    lastPinUpdate = wall;
    const width = viewport.clientWidth;
    for (const { button, site } of work.pins) {
      site.object.getWorldPosition(markerPosition);
      markerPosition.addScaledVector(
        site.object.getWorldDirection(forward),
        0.05 * VIEW_UNITS_PER_METRE
      );
      point.copy(markerPosition).project(camera);
      const x = point.x,
        y = point.y;
      button.hidden =
        point.z < -1 ||
        point.z > 1 ||
        Math.abs(x) > 0.97 ||
        Math.abs(y) > 0.96 ||
        !targetInSight(site.object);
      if (!button.hidden) {
        button.toggleAttribute('data-label-left', ((1 - x) * width) / 2 < Math.min(170, width / 2));
        button.style.left = 50 + 50 * x + '%';
        button.style.top = 50 - 50 * y + '%';
      }
    }
  }
  function updateMarker() {
    if (
      view === 'installed' ||
      view === 'tool' ||
      view === 'site' ||
      (work.mode !== 'payload' && view !== 'wrist')
    ) {
      marker.hidden = true;
      return;
    }
    const manualTarget = view === 'wrist' ? capture.activeSite : null;
    const target = manualTarget
      ? manualTarget.kind === 'camera'
        ? task.opticalTarget()
        : manualTarget.object
      : training()
        ? task.opticalTarget()
        : work.mode === 'surface'
          ? work.target()?.object
          : null;
    if (!target) {
      marker.hidden = true;
      return;
    }
    target.getWorldPosition(markerPosition);
    point.copy(markerPosition).project(camera);
    const outside =
      point.z < -1 || point.z > 1 || Math.abs(point.x) > 0.98 || Math.abs(point.y) > 0.97;
    const left = 50 + point.x * 50,
      top = 50 - point.y * 50;
    marker.hidden = outside || !targetInSight(target);
    if (!marker.hidden) {
      marker.style.left = left + '%';
      marker.style.top = top + '%';
      assignText(
        marker.lastElementChild,
        manualTarget
          ? manualTarget.kind === 'camera'
            ? t('对准标靶')
            : t(manualTarget.label)
          : work.mode === 'surface'
            ? t(work.target().label)
            : t(view === 'wrist' ? '对准标靶' : siteNames[task.targetKey()])
      );
    }
  }
  function show(key = '', error = false, params = {}, wing = null) {
    blockedWing = wing;
    notice = key;
    noticeParams = params;
    noticeError = error;
    updateReadings();
  }
  function showObstruction(blocker = task.blockedMesh) {
    const ancestors = new Set();
    for (let node = blocker; node; node = node.parent) ancestors.add(node);
    dialog.dataset.obstruction = [...ancestors]
      .map((node) => node.name)
      .filter(Boolean)
      .reverse()
      .join('/');
    for (const [id, group] of Object.entries(groups)) {
      if (!ancestors.has(group)) continue;
      const module = sim.api.instanceName(id);
      const wings = sim.api.rig[id];
      const wing = ancestors.has(wings?.left)
        ? '左翼板'
        : ancestors.has(wings?.right)
          ? '右翼板'
          : '';
      const fixture = [...ancestors]
        .map((node) => /^StationArmFixture_(rack|A|B)$/.exec(node.name)?.[1])
        .find(Boolean);
      if (wing)
        show(
          '受到{module}的{wing}阻挡。调整翼角后可重新尝试。',
          true,
          {
            module,
            wing: t(wing),
          },
          { id, right: wing === '右翼板' }
        );
      else if ([...ancestors].some((node) => node.name === 'CSS_COUPLER_RACK'))
        show('转接件悬挂架挡住了当前路径。请调整姿态后重试。', true);
      else if (fixture)
        show('受到{module}的{fixture}阻挡。请调整姿态后重试。', true, {
          module,
          fixture: t(siteNames[fixture]),
        });
      else if ([...ancestors].some((node) => /^ARM_(TH|WT)(_MOBILE)?$/.test(node.name)))
        show('受到{module}机械臂阻挡。请调整姿态后重试。', true, { module });
      else show('机械臂接近{module}的舱体。请调整关节后重试。', true, { module });
      return;
    }
    show('接近舱体或太阳翼，运动已停止。', true);
  }
  function refresh() {
    if (view === 'installed' && task.payloadAt === 'held') setView('wrist');
    if (work.mode === 'surface' && operations.tool(selected).armId !== work.surfaceArm)
      work.change(selected, work.mode);
    for (const el of dialog.querySelectorAll('[data-copy]')) assignText(el, t(el.dataset.copy));
    keys.refreshPad();
    for (const el of dialog.querySelectorAll('[data-label]'))
      el.setAttribute('aria-label', t(el.dataset.label));
    dialog.querySelector('.arm-view-actions').setAttribute('aria-label', t('视角选择'));
    const options = [...rigs].map(([id, rig]) => {
      const duplicate = [...rigs.values()].filter((r) => r.type === rig.type).length > 1;
      return new Option(
        t(titles[rig.type]) + (duplicate ? ' · ' + sim.api.instanceName(id) : ''),
        id
      );
    });
    inputs.armSelect.replaceChildren(...options);
    inputs.armSelect.value = selected;
    inputs.armJoint.replaceChildren(
      ...jointNames.map((key, i) => new Option('J' + (i + 1) + ' · ' + t(key), String(i)))
    );
    inputs.armJoint.value = String(joint);
    jointButtons.forEach((button, i) => {
      button.setAttribute('aria-label', 'J' + (i + 1) + ' · ' + t(jointNames[i]));
      button.title = t(jointNames[i]);
      button.setAttribute('aria-pressed', String(i === joint));
    });
    const destinationKeys = task.payloadAt === 'held' ? ['A', 'B'] : [task.payloadAt];
    inputs.armTarget.replaceChildren(
      ...destinationKeys.map((key) => new Option(t(siteNames[key]), key))
    );
    inputs.armTarget.value = task.targetKey();
    inputs.armTarget.disabled = !!task.transfer || task.payloadAt !== 'held';
    const entry = task.rig.joints[joint];
    inputs.armAngle.min = entry.min;
    inputs.armAngle.max = entry.max;
    inputs.armTraining.checked = training();
    inputs.armCargoControls.hidden = !training();
    inputs.armReset.hidden = !training();
    inputs.armInstalled.hidden = !training();
    inputs.armInstalled.disabled =
      !training() || !!task.transfer || !['A', 'B'].includes(task.payloadAt);
    const stageKey =
      task.payloadAt === 'rack'
        ? '对准货架上的相机，然后捕获。'
        : task.payloadAt === 'held'
          ? '选择安装座，将相机送入接口。'
          : '相机已锁定。可切换到舱外相机查看。';
    assignText(inputs.armHint, t(stageKey));
    assignText(
      inputs.armAction,
      t(
        task.payloadAt === 'rack'
          ? '捕获相机'
          : task.payloadAt === 'held'
            ? '锁定并释放'
            : '重新捕获'
      )
    );
    inputs.armPan.value = task.pan;
    inputs.armTilt.value = task.tilt;
    for (const id of ['armPan', 'armTilt'])
      assignText(inputs[id].nextElementSibling, cleanAngle(Number(inputs[id].value)));
    dialog.dataset.arm = selected;
    dialog.dataset.job = work.mode;
    dialog.dataset.payload = task.payloadAt;
    const tool = operations.tool(selected);
    capture.refresh(selected, rigs.get(tool.armId).type, (id) => sim.api.instanceName(id));
    updateReadings();
  }
  function updateReadings() {
    if (!task) return;
    const state = operations.state(selected);
    const transferring = !!task.transferPhase;
    const moving = !!motion || !!state.busy || transferring;
    const locked = paused || moving;
    capture.read(locked);
    const tool = operations.tool(selected);
    if (work.mode === 'payload' && !inputs.armCargoManual.open) {
      const guide = readCameraGuide(guideContext(state, tool));
      inputs.armCameraGuide.dataset.phase = guide.phase;
      assignText(inputs.armGuideSource, t(siteNames[guide.source] || '机械臂末端'));
      if (inputs.armGuideTo.value !== guide.destination)
        inputs.armGuideTo.value = guide.destination;
      inputs.armGuideTo.disabled = !guide.canChooseDestination;
      assignText(inputs.armGuideHint, t(cameraHints[guide.phase] || ''));
      assignText(
        inputs.armGuideNext,
        t(
          guide.phase === 'complete' && view === 'installed'
            ? '外部视角'
            : cameraActions[guide.phase]
        )
      );
      inputs.armGuideNext.disabled = !guide.action && guide.phase !== 'complete';
    }
    inputs.armGroup.hidden = !state.combined;
    inputs.armEva.disabled = moving || !operations.evaEnd(selected)?.available;
    inputs.armEva.title = inputs.armEva.disabled ? t('请先完成当前动作。') : '';
    inputs.armGroupWrist.hidden = view === 'wrist';
    inputs.armGroupWrist.disabled = locked;
    for (const button of inputs.armGroups.children) {
      button.setAttribute('aria-pressed', String(button.dataset.driveGroup === driveGroup));
      button.disabled = locked;
    }
    inputs.armManual.hidden = work.mode !== 'drive' || view === 'wrist' || state.combined;
    inputs.armDriveStart.disabled = locked;
    assignText(inputs.armDriveStart, t(tool?.needsDeploy ? '展开并驾驶' : '进入腕端驾驶'));
    dialog.dataset.driveGroup = state.combined ? driveGroup : '';
    const field = work.read(state, locked);
    const cargo = training();
    const measurement = cargo ? task.metrics() : field.metrics;
    const { metres, degrees, aligned, seated } = measurement || {};
    inputs.armMetrics.hidden = !measurement;
    inputs.armContact.hidden = view !== 'wrist' || !(seated ?? aligned);
    assignText(
      inputs.armDistance,
      !Number.isFinite(metres)
        ? '—'
        : metres < 0.1
          ? Number((metres * 1000).toFixed(1)) + ' mm'
          : metres < 1
            ? Math.round(metres * 100) + ' cm'
            : metres.toFixed(2) + ' m'
    );
    assignText(
      inputs.armError,
      Number.isFinite(degrees)
        ? degrees < 1
          ? Number(degrees.toFixed(2)) + '°'
          : cleanAngle(degrees)
        : '—'
    );
    assignText(inputs.armDegrees, cleanAngle(task.angles[joint]));
    inputs.armAngle.value = task.angles[joint];
    const partnerGripped = state.combined && !!operations.state(state.partner).contact;
    const jogLocked = paused || transferring || !!state.busy || !!state.contact || partnerGripped;
    inputs.armAngle.disabled = jogLocked;
    inputs.armMinus.disabled = jogLocked || task.angles[joint] <= task.rig.joints[joint].min;
    inputs.armPlus.disabled = jogLocked || task.angles[joint] >= task.rig.joints[joint].max;
    jointButtons.forEach((button, i) =>
      assignText(button.lastElementChild, cleanAngle(task.angles[i]))
    );
    inputs.armAction.disabled = locked || state.cameraAvailable === false || !aligned;
    inputs.armAlign.disabled =
      paused || !!state.busy || transferring || state.cameraAvailable === false;
    if (view === 'wrist') {
      inputs.armDeploy.hidden = !tool?.needsDeploy;
      inputs.armDeploy.disabled = locked;
      const blocked = locked || tool?.needsDeploy || !tool?.canMove;
      for (const button of inputs.armPilot.querySelectorAll('[data-pilot]'))
        button.disabled = blocked;
    }
    inputs.armReset.disabled = locked || state.cameraAvailable === false;
    inputs.armPause.disabled = !moving && !paused && view !== 'wrist';
    inputs.armPause.setAttribute('aria-pressed', String(paused));
    assignText(inputs.armPause.lastElementChild, t(paused ? '继续运动' : '暂停运动'));
    assignText(inputs.armAlign, t(motion ? '停止对位' : '辅助对位'));
    const alignment = seated
      ? '已对准，可执行操作。'
      : aligned
        ? '已进入对位范围，执行操作时会微调关节。'
        : '';
    const status = cargo
      ? state.cameraAvailable === false
        ? '相机工装位于初始工位。返回初始停泊位后可搬运。'
        : !inputs.armCargoManual.open && inputs.armCameraGuide.dataset.phase === 'complete'
          ? '相机已锁定。可切换到舱外相机查看。'
          : alignment
      : work.mode === 'surface' &&
          state.zenithReady &&
          (!field.reason || work.target()?.id === state.zenithSite)
        ? '天顶作业区已就绪。'
        : reasonText(field.reason) ||
          (state.contact
            ? '两端已锁定。'
            : state.combined
              ? '组合接口已锁定。'
              : state.atHome
                ? view === 'wrist'
                  ? '先展开机械臂，再用镜头方向驾驶。'
                  : '当前已在初始停泊位。'
                : '');
    const message = paused
      ? '运动已暂停。'
      : task.transferPhase ||
        (state.busy
          ? state.transferPhase || reasonText(state.phase)
          : motion
            ? '机械臂正在移动。'
            : notice || status);
    const messageParams =
      state.wingDegrees != null ? { ...noticeParams, degrees: state.wingDegrees } : noticeParams;
    assignText(inputs.armNotice, t(message, messageParams));
    inputs.armNotice.toggleAttribute('data-error', !!notice && noticeError && message === notice);
    inputs.armOpenWing.hidden = !blockedWing || locked || !notice || message !== notice;
    dialog.dataset.motion = paused
      ? 'paused'
      : motion || state.busy
        ? 'moving'
        : transferring
          ? 'operating'
          : 'idle';
    dialog.dataset.phase = state.phase || '';
    dialog.dataset.parked = String(!!state.atHome);
    dialog.dataset.training = String(training());
    dialog.dataset.combined = String(!!state.combined);
  }
  function stop() {
    motion = null;
    updateReadings();
  }
  function animateTo(goal, captureOnArrival = false, tolerance = captureOnArrival ? 1e-5 : 0.01) {
    const path = task.plan(goal, tolerance);
    if (!path) {
      stop();
      showObstruction();
      return { ok: false, reason: 'obstructed', blocker: task.blockedMesh };
    }
    notice = '';
    noticeError = false;
    motion = path.length ? { path, from: [...task.angles], elapsed: 0, captureOnArrival } : null;
    if (motion) viewport.focus({ preventScroll: true });
    if (!motion && captureOnArrival) operateTerminal();
    updateReadings();
    return { ok: true };
  }
  function advance(dt) {
    if (!motion) return;
    const { path, from } = motion,
      goal = path[0];
    motion.elapsed += dt;
    const duration = Math.max(0.22, delta(from, goal) / 55);
    const time = Math.min(motion.elapsed / duration, 1),
      smooth = time * time * (3 - 2 * time);
    if (!task.move(from.map((n, i) => n + (goal[i] - n) * smooth))) {
      stop();
      showObstruction();
      save();
      return;
    }
    hardwareChanged();
    if (time === 1) {
      path.shift();
      if (path.length) {
        motion.from = [...task.angles];
        motion.elapsed = 0;
      } else {
        const captureOnArrival = motion.captureOnArrival;
        stop();
        if (captureOnArrival) operateTerminal();
        save();
        sim.tracker.refreshPose(selected);
      }
    }
  }
  function chooseJoint(index) {
    if (!task || !Number.isInteger(index) || !task.rig.joints[index]) return;
    keys.release();
    afterRelease = null;
    joint = index;
    inputs.armJointDetails.open = true;
    indicateJoint(ring, task.rig.joints[joint], task.rig.type);
    refresh();
  }
  function afterUnberth(action) {
    const outcome = operations.command(selected, 'unberth');
    if (outcome.ok) afterRelease = { id: selected, action };
    result(outcome);
    return outcome.ok;
  }
  function manual(value, relative = false) {
    if (!Number.isFinite(value) || !active || paused || task.transferPhase) return false;
    const state = operations.state(selected);
    if (state.busy || state.contact || (state.combined && operations.state(state.partner).contact))
      return false;
    if (operations.tool(selected).needsDeploy) {
      const change = value - task.angles[joint];
      return afterUnberth(() => manual(relative ? task.angles[joint] + change : value));
    }
    motion = null;
    const next = [...task.angles];
    const { min, max } = task.rig.joints[joint];
    next[joint] = MathUtils.clamp(value, min, max);
    if (next[joint] === task.angles[joint]) return false;
    if (!task.move(next)) {
      showObstruction();
      return false;
    }
    hardwareChanged();
    sim.tracker.refreshPose(selected);
    if (state.partner) sim.tracker.refreshPose(state.partner);
    show();
    return true;
  }
  function result(outcome) {
    keys.release();
    if (!outcome?.ok) {
      if (outcome?.reason === 'obstructed' && (outcome.blocker || task.blockedMesh))
        showObstruction(outcome.blocker || task.blockedMesh);
      else show(reasonText(outcome?.reason), true);
    } else {
      delete dialog.dataset.obstruction;
      notice = '';
      if (operations.busy) viewport.focus({ preventScroll: true });
      hardwareChanged();
      refresh();
    }
    save();
  }
  function selectMode(mode, nextView = 'external') {
    keys.release();
    if (mode === work.mode) return;
    capture.clear();
    afterRelease = null;
    if (motion) stop();
    notice = '';
    outdoor = null;
    if (work.mode === 'payload') setTraining(selected, false);
    work.change(selected, mode);
    setView(nextView, nextView === 'external');
    hardwareChanged();
    refresh();
  }
  function togglePause() {
    if (inputs.armPause.disabled) return;
    keys.release();
    paused = !paused;
    if (paused) operations.stop();
    else operations.resume();
    updateReadings();
    save();
  }
  function open(id) {
    if (!sim.capabilities.assembly || sim.missions?.busy || sim.sceneBusy) return false;
    if (active) return choose(rigs.has(id) ? id : selected);
    rebuild();
    const wanted = [id, selected, 'TH', ...rigs.keys()].find((key) => rigs.has(key));
    if (!wanted) {
      sim.api.toast('当前组合没有可操作的机械臂。');
      return false;
    }
    resumeAfterWings.remove();
    exercise(wanted);
    paused = !!operations.state(wanted).paused;
    driveGroup = 'both';
    work.change(wanted, operations.state(wanted).combined ? 'pair' : 'drive');
    dialog.showModal();
    before = {
      camera: bookmark(camera, controls),
      overview: bookmark(sim.spaceCamera, sim.orbitControls),
      mode: sim.view,
      paused: sim.paused,
      skyFrame: sim.mainSkyFrame,
    };
    sim.mainSkyFrame = null;
    sim.mainFlight?.suspend();
    sim.setView('follow');
    active = true;
    placeholder = document.createComment('station preview');
    stage.replaceWith(placeholder);
    viewport.append(stage);
    scene.add(worklight, worklight.target, ring);
    sim.api.resize();
    try {
      choose(wanted);
    } catch (error) {
      close();
      throw error;
    }
    launcher.setAttribute('aria-expanded', 'true');
    viewport.focus({ preventScroll: true });
    return true;
  }
  function close() {
    if (!active) return;
    if (inputs.armInfoDialog.open) inputs.armInfoDialog.close();
    capture.clear();
    inputs.armCapturePanel.open = false;
    inputs.armCargoManual.open = false;
    inputs.armAllSites.checked = false;
    afterRelease = null;
    keys.close();
    setTraining(selected, false);
    operations.hideTraining();
    operations.releaseWings();
    hardwareChanged();
    if (!operations.state(selected).busy) paused = false;
    motion = null;
    save();
    ring.removeFromParent();
    worklight.removeFromParent();
    worklight.target.removeFromParent();
    active = false;
    placeholder.replaceWith(stage);
    if (dialog.open) dialog.close();
    sim.setView(before.mode);
    restoreCamera(camera, controls, before.camera);
    restoreCamera(sim.spaceCamera, sim.orbitControls, before.overview);
    sim.mainSkyFrame = before.skyFrame;
    if (sim.mainFlight?.active) {
      sim.paused = before.paused;
      sim.timeUI();
    }
    sim.api.resize();
    sim.cameraFocus?.resetAnchor();
    sim.tracker.refreshPose(selected);
    launcher.setAttribute('aria-expanded', 'false');
    launcher.focus({ preventScroll: true });
  }
  function tick(wall, dt) {
    if (!active) return;
    sim.update(wall);
    if (!sim.capabilities.assembly || !groups[selected]) {
      close();
      return;
    }
    const transferActive = !!task.transferPhase;
    keys.tick(dt);
    if (!paused) {
      advance(dt);
      if (operations.tick(dt)) hardwareChanged();
      if (returning && !operations.busy) finishReturn();
      if (afterRelease && !operations.busy) {
        const { id, action } = afterRelease;
        afterRelease = null;
        if (id === selected && !operations.reason && !operations.tool(id).needsDeploy) action();
      }
      if (
        operations.state(selected).phase !== 'securing-camera' &&
        transferActive &&
        task.updateGrip(dt)
      ) {
        refresh();
        save();
        sim.tracker.refreshPose(selected);
      }
      if (transferActive) hardwareChanged();
    }
    if (ring.visible) indicateJoint(ring, task.rig.joints[joint], task.rig.type);
    if (view === 'external') controls.update();
    else if (view === 'tool') followTool();
    else if (view === 'site') followSite();
    else followCamera();
    const distance = camera.position.distanceTo(controls.target);
    camera.near = controls.enabled ? stationOrbitNear(sim, distance, 0.014) : 0.014;
    camera.far = Math.max(3000, distance * 5);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    worklight.position
      .copy(camera.position)
      .addScaledVector(camera.up, 0.25 * VIEW_UNITS_PER_METRE);
    if (view === 'tool') {
      // Raking light reveals the folds and the step down into the capture ring.
      forward.setFromMatrixColumn(camera.matrixWorld, 0);
      worklight.position.addScaledVector(forward, -0.72 * VIEW_UNITS_PER_METRE);
    }
    worklight.target.position.copy(controls.target);
    worklight.visible = inputs.armLight.checked;
    sim.render();
    updateMarker();
    updatePins(wall);
    if (wall - lastRead > 65) {
      const state = operations.state(selected);
      const signature = [
        selected,
        state.base,
        state.contact,
        state.phase,
        state.coupler,
        state.partner,
        state.busy,
        state.reason,
      ].join('|');
      if (signature !== opsSignature) {
        opsSignature = signature;
        if (!state.busy) {
          if (
            zenithOverview?.id === selected &&
            state.zenithReady &&
            view === 'external' &&
            work.mode === 'surface' &&
            camera.position.distanceToSquared(zenithOverview.eye) < 1e-7 &&
            controls.target.distanceToSquared(zenithOverview.target) < 1e-7
          )
            frame();
          zenithOverview = null;
          for (const id of rigs.keys()) sim.tracker.refreshPose(id);
          if (state.reason) {
            if (state.reason === 'obstructed' && state.blocker) showObstruction(state.blocker);
            else show(reasonText(state.reason), true);
          }
          save();
        }
        refresh();
      } else updateReadings();
      lastRead = wall;
    }
  }
  inputs.armSelect.onchange = () => choose(inputs.armSelect.value);
  for (const button of inputs.armGroups.children) {
    button.onclick = () => {
      const state = operations.state(selected);
      const group = button.dataset.driveGroup;
      if (!state.combined || !rigs.has(state.partner)) return;
      const large = rigs.get(selected).type === 'TH' ? selected : state.partner;
      const small = large === selected ? state.partner : selected;
      choose(group === 'small' ? small : large, group);
    };
  }
  inputs.armGroupWrist.onclick = () => setView('wrist');
  inputs.armDriveStart.onclick = () => {
    setView('wrist');
    if (operations.tool(selected)?.needsDeploy) result(operations.command(selected, 'deploy'));
    viewport.focus({ preventScroll: true });
  };
  inputs.armBasis.onchange = () => {
    keys.release();
    inputs.armBasisHint.hidden = inputs.armBasis.value !== 'launch';
    keys.refreshPad();
  };
  inputs.armTarget.onchange = () => {
    stop();
    task.setDestination(inputs.armTarget.value);
    notice = '';
    refresh();
    capture.select(selected + ':camera', false);
    save();
  };
  inputs.armJoint.onchange = () => chooseJoint(Number(inputs.armJoint.value));
  inputs.armSite.onchange = () => {
    work.select();
    if (work.mode === 'surface') capture.select(inputs.armSite.value, false);
    notice = '';
    lastPinUpdate = -Infinity;
    if (view === 'site') followSite(true);
    updateReadings();
  };
  inputs.armAllSites.onchange = () => {
    work.change(selected, 'surface');
    inputs.armSite.onchange();
  };
  for (const button of [
    inputs.armModeDrive,
    inputs.armModeSurface,
    inputs.armModePair,
    inputs.armModePayload,
  ])
    button.onclick = () => selectMode(button.dataset.mode);
  function displayTraining(enabled) {
    keys.release();
    capture.clear();
    afterRelease = null;
    stop();
    setTraining(selected, enabled);
    if (view === 'installed' || view === 'external') setView('external', true);
    hardwareChanged();
    refresh();
  }
  inputs.armTraining.onchange = () => displayTraining(inputs.armTraining.checked);
  function guideContext(state = operations.state(selected), tool = operations.tool(selected)) {
    return {
      active: active && work.mode === 'payload' && !inputs.armCargoManual.open,
      task,
      state,
      tool,
      moving: !!motion,
      paused,
    };
  }
  inputs.armCargoManual.ontoggle = () => {
    if (active && work.mode === 'payload') updateReadings();
  };
  inputs.armGuideTo.onchange = () => {
    const outcome = chooseCameraDestination(guideContext(), inputs.armGuideTo.value);
    if (outcome.ok) capture.clear();
    result(outcome);
  };
  inputs.armGuideNext.onclick = () => {
    const context = guideContext();
    if (!context.active || inputs.armGuideNext.disabled) return;
    if (readCameraGuide(context).phase === 'complete') {
      setView(view === 'installed' ? 'external' : 'installed');
      return;
    }
    capture.clear();
    result(
      advanceCameraGuide(context, {
        enable: () => displayTraining(true),
        park: () => operations.command(selected, 'park'),
        unberth: () => operations.command(selected, 'unberth'),
        align: (goal, tolerance) => animateTo(goal, false, tolerance),
        operate: operateTerminal,
      })
    );
  };
  inputs.armDeploy.onclick = () => result(operations.command(selected, 'deploy'));
  inputs.armZenithAction.onclick = () => {
    if (work.mode !== 'surface' || inputs.armZenithAction.disabled) return;
    const state = operations.state(selected);
    if (!state.zenithSite || state.zenithReason || state.busy || state.paused) return;
    if (state.zenithReady) {
      selectMode('drive', 'wrist');
      viewport.focus({ preventScroll: true });
    } else {
      capture.clear();
      const action = operations.command(selected, 'zenith');
      zenithOverview =
        action.ok && view === 'external'
          ? { id: selected, eye: camera.position.clone(), target: controls.target.clone() }
          : null;
      result(action);
    }
  };
  for (const [button, action] of [
    [inputs.armFieldAction, 'primary'],
    [inputs.armFieldRelease, 'secondary'],
    [inputs.armPairStep, 'step'],
  ])
    button.onclick = () => {
      capture.clear();
      result(work.command(action));
    };
  inputs.armPause.onclick = togglePause;
  inputs.armAlign.onclick = () => {
    capture.clear();
    if (motion) {
      stop();
      save();
    } else {
      const align = () => animateTo(task.rig.poses[task.targetKey()]);
      if (operations.tool(selected).needsDeploy) afterUnberth(align);
      else align();
    }
  };
  function operateTerminal() {
    const outcome = operations.command(selected, 'camera');
    if (!outcome.ok) return outcome;
    viewport.focus({ preventScroll: true });
    if (view === 'installed' && (task.payloadAt === 'held' || task.transfer?.to === 'held'))
      setView('wrist');
    notice = '';
    hardwareChanged();
    refresh();
    save();
    return outcome;
  }
  inputs.armAction.onclick = () => {
    capture.clear();
    if (motion || task.transfer) return;
    const { aligned, seated } = task.metrics();
    if (!aligned) return;
    if (seated) operateTerminal();
    else animateTo(task.rig.poses[task.targetKey()], true);
  };
  function finishReturn() {
    returning = false;
    returningChanged(false);
    for (const id of rigs.keys()) sim.tracker.refreshPose(id);
    const message = reasonText(operations.reason) || '双臂已回到初始收纳状态。';
    if (active) {
      if (operations.blocker) showObstruction(operations.blocker);
      else show(message, !!operations.reason);
    } else sim.api.toast(message);
    save();
  }
  function tickReturn(dt) {
    if (!returning && operations.restoringWorkWings) {
      returning = true;
      returningChanged(true);
    }
    if (!returning || active || !sim.capabilities.assembly || sim.sceneBusy || sim.missions?.busy)
      return;
    if (operations.tick(dt)) hardwareChanged();
    if (!operations.busy) finishReturn();
  }
  function parkAll() {
    if (!active) rebuild();
    capture.clear();
    keys.release();
    motion = null;
    afterRelease = null;
    paused = false;
    operations.resume();
    const outcome = operations.parkAll();
    if (active) result(outcome);
    else if (!outcome.ok) sim.api.toast(reasonText(outcome.reason));
    if (outcome.ok) {
      returning = operations.busy;
      returningChanged(returning);
      if (!returning) finishReturn();
      else save();
    }
    return outcome.ok;
  }
  inputs.armHome.onclick = parkAll;
  inputs.armReset.onclick = () => {
    capture.clear();
    stop();
    task.reset();
    notice = '';
    setView('external', true);
    hardwareChanged();
    refresh();
    save();
    sim.tracker.refreshPose(selected);
  };
  inputs.armAngle.oninput = () => manual(Number(inputs.armAngle.value));
  inputs.armAngle.onchange = save;
  for (const [key, id] of Object.entries(modes))
    inputs[id].onclick = () => setView(key, key === 'external' && view === 'external');
  for (const id of ['armPan', 'armTilt']) {
    inputs[id].oninput = () => {
      task.point(Number(inputs.armPan.value), Number(inputs.armTilt.value));
      assignText(inputs[id].nextElementSibling, cleanAngle(Number(inputs[id].value)));
      hardwareChanged();
    };
    inputs[id].onchange = save;
  }
  inputs.armClose.onclick = close;
  inputs.armEva.onclick = async () => {
    const end = operations.evaEnd(selected);
    if (!end?.available) return;
    close();
    if (await sim.eva.open()) sim.eva.selectSupport(end.id);
    else sim.api.toast('航天员出舱未能载入。');
  };
  inputs.armOpenWing.onclick = () => {
    if (!active || inputs.armOpenWing.hidden || !blockedWing) return;
    const { id, right } = blockedWing;
    const solar = document.getElementById('settings-solar');
    const target = document.getElementById('target');
    if (!solar || !Array.from(target.options).some((option) => option.value === id)) return;
    const arm = selected,
      owner = groups[arm],
      mode = work.mode;
    const priorView = view,
      usedTraining = training(),
      manual = inputs.armCargoManual.open;
    const group = driveGroup,
      allSites = inputs.armAllSites.checked;
    close();
    if (solar.hidden) document.querySelector('[aria-controls="settings-solar"]').click();
    target.value = id;
    target.dispatchEvent(new Event('change', { bubbles: true }));
    resumeAfterWings.textContent = t('返回机械臂作业');
    solar.querySelector('.angle-actions').after(resumeAfterWings);
    const paired = document.getElementById('pairWings');
    const field =
      right && paired.checked ? paired : document.getElementById(right ? 'right' : 'left');
    field.focus();
    field.scrollIntoView({ block: 'nearest' });
    resumeAfterWings.onclick = async () => {
      if (!sim.capabilities.assembly || owner !== groups[arm]) {
        resumeAfterWings.remove();
        return;
      }
      if (!(await sim.stationArms.open(arm))) return;
      if (operations.state(arm).combined) driveGroup = group;
      inputs.armAllSites.checked = allSites;
      selectMode(mode);
      if (mode === 'payload') {
        inputs.armCargoManual.open = manual;
        if (usedTraining) displayTraining(true);
      }
      setView(priorView, true);
      refresh();
    };
  };
  function fillReference() {
    renderArmReference(inputs.armReferenceContent, {
      rig: task.rig,
      tool: operations.tool(selected),
      groups,
      state: operations.state(selected),
      site: capture.activeSite || (work.mode === 'surface' ? work.target() : null),
    });
  }
  inputs.armInfo.onclick = () => {
    keys.release();
    fillReference();
    inputs.armInfoDialog.showModal();
    inputs.armInfoClose.focus({ preventScroll: true });
  };
  inputs.armInfoClose.onclick = () => inputs.armInfoDialog.close();
  inputs.armInfoDialog.addEventListener('close', () => {
    if (active && dialog.open) inputs.armInfo.focus({ preventScroll: true });
  });
  for (const event of ['keydown', 'keyup'])
    inputs.armInfoDialog.addEventListener(event, (e) => e.stopPropagation());
  dialog.addEventListener('cancel', (e) => {
    if (e.target !== dialog) return;
    e.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => {
    if (active && !dialog.open) close();
  });
  const keys = connectArmKeys(dialog, inputs, {
    joint: chooseJoint,
    jog: (step) => manual(task.angles[joint] + step, true),
    releasing: () => !!afterRelease,
    piloting: () => active && view === 'wrist',
    drive(axes, dt, fine) {
      if (paused || operations.busy || motion || !task || task.transferPhase) return false;
      if (operations.tool(selected).needsDeploy) {
        show('先展开机械臂，再用镜头方向驾驶。');
        return false;
      }
      const state = operations.state(selected);
      const primary =
        state.combined && driveGroup === 'both' && task.rig.type === 'WT'
          ? rigs.get(state.partner)
          : task.rig;
      const referenceBasis = inputs.armBasis.value === 'launch' ? armReferenceBasis(primary) : null;
      if (inputs.armBasis.value === 'launch' && !referenceBasis) {
        show('当前机械臂缺少发射安装系基准。', true);
        return false;
      }
      const outcome = operations.jogTool(selected, axes, dt, {
        fine,
        paused,
        driveGroup,
        referenceBasis,
        ...capture.options,
      });
      if (outcome.captured) {
        capture.clear();
        result(outcome);
      } else if (!outcome.ok) {
        if (outcome.blocker) showObstruction(outcome.blocker);
        else show(reasonText(outcome.reason), true);
      } else if (notice) show();
      if (outcome.moved) {
        hardwareChanged();
        for (const arm of new Set([
          ...(outcome.armIds || [outcome.armId]),
          state.partner,
          selected,
        ]))
          if (arm) sim.tracker.refreshPose(arm);
      }
      return outcome.moved;
    },
    operate() {
      if (capture.manualTarget || (view === 'wrist' && capture.selected))
        inputs.armCaptureNow.click();
      else if (work.mode === 'drive') {
        if (view !== 'wrist')
          (operations.state(selected).combined
            ? inputs.armGroupWrist
            : inputs.armDriveStart
          ).click();
        else if (!inputs.armDeploy.hidden) inputs.armDeploy.click();
      } else if (work.mode !== 'payload') inputs.armFieldAction.click();
      else if (!inputs.armCargoManual.open) inputs.armGuideNext.click();
      else if (training()) {
        if (!inputs.armAction.disabled) inputs.armAction.click();
        else inputs.armAlign.click();
      }
    },
    park: () => inputs.armHome.click(),
    view() {
      const available = Object.keys(modes).filter(
        (name) => !inputs[modes[name]].hidden && !inputs[modes[name]].disabled
      );
      setView(available[(available.indexOf(view) + 1) % available.length]);
    },
    pause: togglePause,
    save,
  });
  onLanguageChange(() => {
    if (resumeAfterWings.isConnected) resumeAfterWings.textContent = t('返回机械臂作业');
    if (active) {
      work.change(selected, work.mode);
      refresh();
      if (inputs.armInfoDialog.open) fillReference();
    }
  });
  window.addEventListener('pagehide', () => {
    if (task) save();
  });
  rebuild();
  return {
    open,
    evaEnd: operations.evaEnd,
    guardEva: operations.guardEva,
    prepareEva: operations.prepareEva,
    pairEva: (large, small, separate) =>
      operations.command(large, separate ? 'separate' : 'assemble', small),
    evaPairState: operations.state,
    pauseEvaPair: (pause) => (pause ? operations.stop() : operations.resume()),
    tickEva(dt) {
      if (operations.busy) {
        operations.tick(dt);
        hardwareChanged();
      }
    },
    driveEva(id, axes, dt, options) {
      const res = operations.driveEva(id, axes, dt, options);
      if (res.moved) {
        hardwareChanged();
        for (const arm of res.armIds) sim.tracker.refreshPose(arm);
      }
      return res;
    },
    saveEva: save,
    relocationSnapshot: () => operations.snapshot(),
    relocateInstance,
    parkAll,
    tickReturn,
    get parking() {
      return returning;
    },
    close,
    rebuild,
    tick,
    get active() {
      return active;
    },
  };
}
