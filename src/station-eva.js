import { DirectionalLight, Matrix4, Sphere, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { readPackedModel } from './runtime-assets.js';
import { describeAssembly } from './assembly.js';
import {
  hatchLocations,
  createEvaObstacles,
  nativeFrameToMetres,
} from './station-eva-environment.js';
import { articulateEvaHatch } from './station-eva-hatch.js';
import { createEvaActor } from './station-eva-actor.js';
import { createEvaMotion, evaBodySpheres } from './station-eva-motion.js';
import { createHandrails } from './station-eva-handrails.js';
import { helmetLight } from './station-eva-light.js';
import { hatchGrip } from './station-eva-grip.js';
import { EVA_COM } from './station-eva-rcs.js';
import { stationOrbitNear } from './station-camera-depth.js';

const units = VIEW_UNITS_PER_METRE;
const pos = (m) => new Vector3().setFromMatrixPosition(m);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const failed = (reason) => ({ ok: false, reason }),
  ok = () => ({ ok: true });
let source;
async function crewModel() {
  source ??= (async () => {
    const packed = JSON.parse(document.getElementById('spacecraftModels').textContent).feitianEva;
    const buffer = await readPackedModel(packed);
    return new GLTFLoader().parseAsync(buffer, '');
  })().catch((e) => {
    source = null;
    throw e;
  });
  return source;
}
function bookmark(cam, controls) {
  return {
    position: cam.position.clone(),
    up: cam.up.clone(),
    target: controls.target.clone(),
    fov: cam.fov,
    zoom: cam.zoom,
    near: cam.near,
    far: cam.far,
    enabled: controls.enabled,
    min: controls.minDistance,
    max: controls.maxDistance,
  };
}
function restore(cam, controls, saved) {
  cam.position.copy(saved.position);
  cam.up.copy(saved.up);
  controls.target.copy(saved.target);
  cam.fov = saved.fov;
  cam.zoom = saved.zoom;
  cam.near = saved.near;
  cam.far = saved.far;
  cam.updateProjectionMatrix();
  controls.minDistance = saved.min;
  controls.maxDistance = saved.max;
  controls.enabled = saved.enabled;
  controls.stopMotion();
  cam.lookAt(controls.target);
  controls.update();
}

export function createEvaSession(sim, refresh) {
  const { groups, types, model, camera, controls, scene } = sim.api;
  let grip,
    rails,
    contact,
    lamp,
    lit = false;
  let mounting = 'side',
    pickup = 'hatch';
  let sites = [],
    site,
    supportId,
    mountedTip,
    actor,
    door,
    obstacles,
    motion,
    status,
    arm,
    saved,
    light;
  let loading = false,
    reason = null,
    pendingClose = false,
    opened = false,
    request = 0;
  let supports = [],
    supportInstances = [],
    assembly,
    pairing = null,
    armUsed = false;
  let clearanceAttempt = false,
    climbTransfer = false,
    retracing = false;
  const rideTrail = [];
  const climbPath = (feet, home = false) =>
    rails.planClimb(
      home ? motion.hatchGrip() : status,
      home ? null : contact,
      feet,
      motion.climbClear,
      obstacles.sweep
    );
  let pendingInstall = false,
    autoApproach = false,
    install = 0,
    hardware = false,
    working = false;
  let shut = false;
  let hatchAmount = 0,
    viewName = 'follow',
    refocus = true,
    priorTarget = null,
    axes = {};
  const footWorld = new Matrix4(),
    priorModel = new Matrix4(),
    showLabels = new Map();
  const hatchFrame = () => nativeFrameToMetres(model, site.module, site.pose);
  const waiting = () => ['free', 'holding', 'on-rail'].includes(status?.mode) && !status.departing;
  const footFrame = () => (hardware && install >= 1 ? footWorld : null);
  function removeEquipment() {
    hardware = pendingInstall = autoApproach = climbTransfer = retracing = false;
    rideTrail.length = 0;
    install = 0;
    mountedTip = null;
    actor?.placeRestraint(null);
    obstacles?.updateEquipment(null);
  }
  function refreshSupports() {
    supports = [];
    for (const id of supportInstances) {
      const end = arm?.evaEnd(id);
      // Either member of a joined pair reports the same physical Wentian tip.
      if (!end || end.id !== id) continue;
      supports.push({
        id,
        kind: end.kind,
        combined: end.combined,
        carrier: end.armIds?.[0],
        deployingForEva: end.deployingForEva,
        available: !!end.available && !end.busy,
        reason: end.reason || null,
      });
    }
  }
  function canSelectSupport() {
    return (
      opened &&
      supports.length > 0 &&
      !pendingClose &&
      !pendingInstall &&
      !working &&
      !pairing &&
      !status?.departing &&
      !hardware &&
      (status?.mode === 'inside' || waiting())
    );
  }
  function selectSupport(id) {
    if (!canSelectSupport()) return failed('arm-busy');
    refreshSupports();
    const choice = supports.find((s) => s.id === id);
    if (!choice?.available) return failed(choice?.reason || 'support-removed');
    supportId = choice.id;
    axes = {};
    reason = null;
    refresh();
    return ok();
  }
  // Exactly one camera and job owner. Reconfiguration is only safe with
  // the crew inside. Use the very same physical job and saved trail as the
  // workbench, including its checked rendezvous and separation sequence.
  function pairChoice() {
    const choice = supports.find((s) => s.id === supportId);
    if (!choice || !arm?.pairEva) return null;
    if (choice.combined) return { large: choice.carrier, small: choice.id, separate: true };
    const parent = (id) => assembly.byId.get(id)?.parentId;
    const large =
      choice.kind === 'TH'
        ? choice
        : supports.find((s) => s.kind === 'TH' && s.id === parent(choice.id));
    const small =
      choice.kind === 'WT'
        ? choice
        : supports.find((s) => s.kind === 'WT' && !s.combined && parent(s.id) === large?.id);
    if (!large || !small || small.combined) return null;
    return { large: large.id, small: small.id, separate: false };
  }
  function pairArms() {
    const choice = pairChoice();
    if (!choice || !canSelectSupport() || status.mode !== 'inside' || arm.parking)
      return failed('arm-busy');
    const res = arm.pairEva(choice.large, choice.small, choice.separate);
    reason = res.ok ? null : res.reason;
    if (res.ok) {
      armUsed = true;
      pairing = { ...choice, paused: false, view: viewName };
      view('external');
    }
    refreshSupports();
    refresh();
    return res;
  }
  function controlSite(id) {
    if (!opened) return failed('unavailable');
    const next = sites.find((item) => item.id === id);
    if (!next || pairing || working || (motion && status?.mode !== 'inside'))
      return failed('airlock-busy');
    removeEquipment();
    rails?.dispose();
    rails = contact = null;
    grip?.dispose();
    grip = null;
    door?.dispose();
    site = next;
    hatchAmount = 0;
    shut = false;
    const layout = (assembly = describeAssembly(sim.api.state.slots));
    const coreId = next.type === 'TH' ? next.id : layout.byId.get(next.id)?.parentId;
    const preferred = next.type === 'WT' ? next.id : coreId;
    const preferredEnd = arm?.evaEnd(preferred)?.id;
    supportInstances = layout.instances
      .filter((row) => row.type === 'TH' || row.type === 'WT')
      .map((row) => row.id);
    refreshSupports();
    const available = supports.filter((s) => s.available);
    const deploying = supports.find((s) => s.deployingForEva);
    supportId =
      (
        deploying ||
        available.find((s) => s.id === preferredEnd) ||
        available.find((s) => s.id === coreId || layout.byId.get(s.id)?.parentId === coreId) ||
        available[0] ||
        supports.find((s) => s.id === preferredEnd) ||
        supports[0]
      )?.id || null;
    // An assembly rebuild can interrupt an EVA deployment. The arm keeps its
    // physical job, but a new sortie still starts with no restraint installed.
    if (deploying) working = armUsed = true;
    // The suit and detachable restraint are separate from the permanent station.
    obstacles = createEvaObstacles(model, groups, site);
    door = articulateEvaHatch(site);
    grip = hatchGrip(actor, site.type, hatchFrame());
    rails = createHandrails(actor, model, groups, site);
    motion = createEvaMotion({
      hatchFrame,
      footFrame,
      gripHeight: grip.height,
      sweep: obstacles.sweep,
    });
    status = motion.state();
    reason = null;
    pendingClose = false;
    refocus = true;
    priorTarget = null;
    return ok();
  }
  function canOpen() {
    return (
      sim.capabilities.assembly &&
      !sim.sceneBusy &&
      !sim.missions?.busy &&
      !sim.freeFlight?.active &&
      !sim.stationArms?.active &&
      !sim.stationTransposition?.active
    );
  }
  async function open(id) {
    if (opened) return true;
    if (loading || !canOpen()) return false;
    const ticket = ++request;
    loading = true;
    reason = null;
    refresh();
    try {
      const [gltf, workspace] = await Promise.all([
        crewModel(),
        sim.stationArms.loadEva().catch((error) => {
          console.error('StarOrbit EVA arm workspace', error);
          return null;
        }),
      ]);
      if (ticket !== request || !canOpen()) return false;
      sites = hatchLocations(groups, types);
      if (!sites.length) {
        reason = 'hatch-unavailable';
        return false;
      }
      arm = workspace;
      arm?.guardEva?.(waitingCrew);
      model.updateWorldMatrix(true, false);
      saved = {
        mode: sim.view,
        model: model.matrixWorld.clone(),
        main: bookmark(camera, controls),
        space: bookmark(sim.spaceCamera, sim.orbitControls),
        sky: sim.mainSkyFrame,
      };
      sim.mainFlight?.clearInput();
      sim.mainSkyFrame = null;
      sim.setView('follow');
      sim.update(performance.now());
      for (const tag of Object.values(sim.api.tags)) {
        showLabels.set(tag.el, tag.el.style.visibility);
        tag.el.style.visibility = 'hidden';
      }
      actor = createEvaActor(gltf, model);
      lamp = helmetLight(actor);
      light = new DirectionalLight(0xfff4dc, 1.2);
      scene.add(light, light.target);
      opened = true;
      mounting = 'side';
      pickup = 'hatch';
      sim.controlUI?.();
      viewName = 'follow';
      axes = {};
      controlSite(sites.some((h) => h.id === id) ? id : sites[0].id);
      actor.update(status, 0);
      updateCamera();
      return true;
    } catch (error) {
      console.error('StarOrbit EVA', error);
      reason = 'eva-load-failed';
      if (saved) teardown();
      return false;
    } finally {
      loading = false;
      refresh();
    }
  }
  function teardown() {
    arm?.guardEva?.(null);
    removeEquipment();
    if (pairing) arm?.pauseEvaPair(true);
    pairing = null;
    if (armUsed) arm?.saveEva();
    armUsed = false;
    supportInstances = [];
    supports = [];
    supportId = null;
    rails?.dispose();
    rails = contact = null;
    grip?.dispose();
    grip = null;
    door?.dispose();
    lamp?.dispose();
    lamp = null;
    lit = false;
    actor?.dispose();
    light?.removeFromParent();
    light?.target.removeFromParent();
    for (const [tag, value] of showLabels) tag.style.visibility = value;
    showLabels.clear();
    opened = false;
    pendingClose = working = false;
    axes = {};
    sites = [];
    motion = door = actor = status = arm = site = obstacles = light = priorTarget = null;
    if (saved) {
      sim.setView(saved.mode);
      // Preserve the observer's original station-relative framing even if
      // a piloted station has travelled during the sortie.
      model.updateWorldMatrix(true, false);
      if (!saved.model.equals(model.matrixWorld)) {
        const moved = model.matrixWorld.clone().multiply(saved.model.invert());
        saved.main.position.applyMatrix4(moved);
        saved.main.target.applyMatrix4(moved);
        saved.main.up.transformDirection(moved);
      }
      restore(camera, controls, saved.main);
      restore(sim.spaceCamera, sim.orbitControls, saved.space);
      sim.mainSkyFrame = saved.sky;
      sim.poseDirty = true;
      sim.controlUI?.();
      sim.api.resize();
      sim.cameraFocus?.resetAnchor();
      saved = null;
    }
    refresh();
  }
  function close() {
    if (loading && !opened) {
      ++request;
      return ok();
    }
    if (!opened) return ok();
    if (status.mode === 'inside' && !working && hatchAmount === 0) {
      teardown();
      return ok();
    }
    pendingClose = true;
    if (status.mode === 'inside') return ok();
    const result = command('return');
    if (!result.ok) pendingClose = false;
    return result;
  }
  function installIssue(result) {
    if (result.reason === 'obstructed' && result.blocker) {
      const wings = Object.values(sim.api.rig);
      for (let part = result.blocker; part; part = part.parent) {
        if (part.name === 'WT_Airlock_outer_fixed_platform') return 'arm-platform-obstructed';
        if (wings.some((rig) => part === rig.left || part === rig.right))
          return 'arm-wing-obstructed';
      }
    }
    return result.reason || 'arm-busy';
  }
  const largeArm = (end) => end?.kind === 'TH' && !end.combined;
  // Use the core hatch normal, not world up: the station rolls in orbit.
  // The wrist must lower to rail height, below the high transit corridor.
  function overhead(end) {
    if (!end) return false;
    if (!largeArm(end)) return true;
    const core = sites.find((h) => h.id === end.id);
    if (!core || !end.zenithLocked) return false;
    const inv = nativeFrameToMetres(model, core.module, core.pose).invert();
    const inCorridor = (node, minHeight) => {
      const point = pos(nativeFrameToMetres(model, node)).applyMatrix4(inv);
      return point.y > minHeight && Math.abs(point.z) < 2.5 && point.x > -1.7 && point.x < 14;
    };
    return inCorridor(end.elbow, 0.5) && inCorridor(end.tip, 0);
  }
  function installFoot(approach, climb = false) {
    if (!opened || !waiting()) return failed('unavailable');
    if (hardware && install >= 1) return approach ? command('approach-foot') : ok();
    if (pendingInstall || hardware) {
      autoApproach ||= approach;
      return ok();
    }
    const end = arm?.evaEnd(supportId);
    if (!end?.available || end.id !== supportId) return failed(end?.reason || 'foot-unavailable');
    if (largeArm(end) && pickup === 'current' && !overhead(end)) {
      reason = 'zenith-required';
      refresh();
      return failed(reason);
    }
    const toZenith = largeArm(end) && !end.zenithLocked;
    const result = arm.prepareEva(supportId, mounting, null, toZenith ? { zenith: true } : null);
    if (!result.ok) {
      reason = installIssue(result);
      refreshSupports();
      refresh();
      return failed(reason);
    }
    if (toZenith && viewName === 'follow') refocus = true;
    climbTransfer = climb;
    armUsed = pendingInstall = true;
    clearanceAttempt = false;
    autoApproach = approach;
    if (approach && status.mode === 'free') {
      motion.command('brake');
      status = motion.state();
    }
    reason = null;
    working = !!arm.evaEnd(supportId)?.deployingForEva;
    refreshSupports();
    refresh();
    return ok();
  }
  function command(action) {
    if (!opened || !motion) return failed('unavailable');
    if (retracing) {
      if (action === 'brake') {
        retracing = pendingClose = false;
        reason = null;
        axes = {};
        refresh();
        return ok();
      }
      if (action === 'return') return ok();
      if (action !== 'toggle-lamp') return failed('arm-busy');
    }
    if (
      action === 'return' &&
      (status.mode === 'ready-foot' || (status.mode === 'on-foot' && climbTransfer))
    )
      action = 'climb-home';
    if (
      hardware &&
      ['climb-foot', 'approach-foot', 'dock-foot'].includes(action) &&
      !overhead(arm.evaEnd(supportId))
    ) {
      reason = 'zenith-required';
      refresh();
      return failed(reason);
    }
    if (action === 'fly-home') action = 'return';
    if (action === 'climb-home' || action === 'climb-foot') {
      const home = action === 'climb-home';
      if (working || pendingInstall || (hardware && install < 1)) return failed('arm-busy');
      if (
        home
          ? !['on-foot', 'ready-foot'].includes(status.mode)
          : !['holding', 'on-rail'].includes(status.mode)
      )
        return failed('rail-unavailable');
      if (!home && !hardware) return installFoot(true, true);
      // Move the locked rider back to the boarding pose. Never release the
      // boots before the arm stops and a complete rail route is verified.
      const localPath = home && !climbTransfer && footFrame() && climbPath(footWorld, true);
      if (!localPath && home && status.mode === 'on-foot' && rideTrail.length > 1) {
        retracing = true;
        reason = null;
        axes = {};
        refresh();
        return ok();
      }
      const path = localPath || (footFrame() && climbPath(footWorld, home));
      const result = path ? motion.command(action, path) : failed('rail-route-unavailable');
      reason = result.ok ? null : result.reason;
      if (result.ok) {
        climbTransfer = true;
        if (home) shut = false;
        status = motion.state();
        axes = {};
      } else pendingClose = false;
      refresh();
      return result;
    }
    if (
      climbTransfer &&
      (working || pendingInstall || autoApproach) &&
      ['release-rail', 'approach-foot'].includes(action)
    )
      return failed('arm-busy');
    if (action === 'stage-zenith') {
      const end = arm?.evaEnd(supportId);
      if (status.mode !== 'inside' || !canSelectSupport() || !largeArm(end))
        return failed('arm-busy');
      const result = arm.prepareEva(supportId, mounting, null, { zenith: true });
      reason = result.ok ? null : installIssue(result);
      if (result.ok) {
        working = !!arm.evaEnd(supportId)?.deployingForEva;
        armUsed = refocus = true;
        refreshSupports();
      }
      refresh();
      return result;
    }
    if (action === 'exit' && working && arm?.evaEnd(supportId)?.changingBase)
      return failed('arm-busy');
    if (action === 'pickup-current' || action === 'pickup-hatch') {
      if (!canSelectSupport()) return failed('arm-busy');
      pickup = action.slice(7);
      reason = null;
      refresh();
      return ok();
    }
    if (action === 'mount-axial' || action === 'mount-side') {
      if (!canSelectSupport()) return failed('arm-busy');
      mounting = action.slice(6);
      reason = null;
      refresh();
      return ok();
    }
    if (action === 'toggle-lamp') {
      if (status.mode === 'inside') return failed('inside-airlock');
      lit = !lit;
      lamp.update(lit);
      refresh();
      return ok();
    }
    if (action === 'toggle-door') {
      if (!['free', 'on-rail', 'on-foot'].includes(status.mode)) return failed('airlock-busy');
      shut = !shut;
      refresh();
      return ok();
    }
    if (action === 'workbench') {
      if (status.mode !== 'inside' || working) return failed('arm-busy');
      const id = pairing?.large || supportId;
      teardown();
      return sim.stationArms.open(id).then((open) => (open ? ok() : failed('unavailable')));
    }
    if (action === 'pair') return pairArms();
    if (pairing) {
      if (action !== 'pause-pair') return failed('arm-busy');
      pairing.paused = !pairing.paused;
      arm.pauseEvaPair(pairing.paused);
      refresh();
      return ok();
    }
    if (action === 'remove-foot') {
      if (!canRemoveFoot()) return failed('arm-busy');
      removeEquipment();
      refreshSupports();
      reason = null;
      refresh();
      return ok();
    }
    if (action === 'install-foot' || (action === 'approach-foot' && (!hardware || install < 1)))
      return installFoot(action === 'approach-foot');
    if (action === 'approach-foot' && (status.mode === 'holding' || status.mode === 'on-rail')) {
      if (!motion.canApproach(footWorld)) {
        reason = 'route-obstructed';
        return failed(reason);
      }
      // A hatch grip releases through the rest of the throat before flying.
      const result = command('release-rail');
      if (result.ok) climbTransfer = false;
      autoApproach = result.ok;
      return result;
    }
    if (
      action === 'grab-rail' &&
      (!contact || working || pendingInstall || autoApproach || arm?.parking)
    )
      return failed('rail-unavailable');
    const result = motion.command(action, contact);
    if (result.ok) {
      if (action === 'return' || action === 'enter') autoApproach = pendingInstall = false;
      if (action === 'brake' || action === 'retreat-climb') autoApproach = pendingClose = false;
      if (action === 'approach-foot' || action === 'leave-foot') climbTransfer = false;
      if (action === 'dock-foot') rideTrail.length = 0;
      if (action === 'exit' || action === 'brake') pendingClose = false;
      if (action === 'exit' && viewName === 'follow') refocus = true;
    }
    status = motion.state();
    reason = result.ok ? null : result.reason;
    refresh();
    return result;
  }
  function view(id) {
    if (!['follow', 'chase', 'helmet', 'external'].includes(id)) return;
    viewName = id;
    refocus = true;
    priorTarget = null;
    updateCamera();
    refresh();
  }
  function astronautFrame() {
    if (!status || status.mode === 'inside') return hatchFrame();
    return new Matrix4().makeRotationFromQuaternion(status.quaternion).setPosition(status.position);
  }
  // Pick a clear three-quarter view on arrival. The camera used to stay
  // on the hatch side of the astronaut even with a boom in front of the visor.
  function portraitEye(frame) {
    const face = new Vector3(0, 1.6, 0.1).applyMatrix4(frame);
    const chest = EVA_COM.clone().applyMatrix4(frame);
    const preferred = new Vector3(1.65, 1.91, 3.65);
    for (const elevation of [1.91, 3.2]) {
      for (const azimuth of [0.42, -0.42, 0, 1, -1, 1.6, -1.6, 2.5, -2.5]) {
        const eye = new Vector3(4 * Math.sin(azimuth), elevation, 4 * Math.cos(azimuth));
        const end = eye.clone().applyMatrix4(frame);
        if (!obstacles.sweep(face, end, 0.19) && !obstacles.sweep(chest, end, 0.23)) return eye;
      }
    }
    return preferred;
  }
  let cameraStage = '';
  function updateCamera() {
    if (!opened || !site) return;
    const isInside = status.mode === 'inside';
    const bigHatch = viewName === 'follow' && site.type === 'TH' && supportId === site.id;
    // Frame the actual handoff from the side of the node. A tight
    // portrait crops off the footplate and hides the supporting boom.
    const stage = !bigHatch
      ? ''
      : working && arm?.evaEnd(supportId)?.changingBase
        ? 'relocate'
        : (working && pendingInstall) ||
            (hardware &&
              (['holding', 'climbing', 'ready-foot'].includes(status.mode) ||
                (status.mode === 'free' &&
                  status.lockReady &&
                  pos(footWorld).distanceTo(pos(hatchFrame())) < 3)))
          ? 'pickup'
          : '';
    if (stage !== cameraStage) refocus = true;
    cameraStage = stage;
    const current = stage ? hatchFrame() : astronautFrame();
    const world = (p) => model.localToWorld(p.applyMatrix4(current).multiplyScalar(units));
    const target = world(
      stage === 'pickup'
        ? new Vector3(1.6, 2.4, 0)
        : isInside
          ? new Vector3(0, 0.18, 0)
          : EVA_COM.clone()
    );
    const chase =
      viewName === 'chase' && !['inside', 'holding', 'exiting', 'entering'].includes(status.mode);
    if ((viewName === 'helmet' && !isInside) || chase) {
      const anchor = new Vector3(0, 1.59, 0.18);
      let eye = anchor.clone(),
        aim = new Vector3(0, 1.59, 3);
      if (chase) {
        eye.set(-0.68, 1.7, -3.6);
        aim.set(-0.3, 1.16, 0.9);
        const hit = obstacles.sweep(
          anchor.clone().applyMatrix4(current),
          eye.clone().applyMatrix4(current),
          0.12
        );
        if (hit) eye.lerp(anchor, 1 - Math.max(0, hit.fraction - 0.03));
        // Fall back to helmet view when there is no room behind the pack.
        if (eye.distanceTo(anchor) < 0.95) {
          eye.copy(anchor);
          aim.set(0, 1.59, 3);
        }
      }
      actor.suit.visible = chase && !eye.equals(anchor);
      camera.position.copy(world(eye));
      controls.target.copy(world(aim));
      camera.up
        .copy(world(new Vector3(0, 2.59, 0.18)))
        .sub(world(anchor))
        .normalize();
      camera.lookAt(controls.target);
      controls.enabled = false;
    } else {
      actor.suit.visible = !isInside;
      controls.enabled = true;
      if (refocus || !priorTarget) {
        const eye =
          stage === 'pickup'
            ? new Vector3(-3.6, 7.4, -8.1)
            : pairing || (working && arm?.evaEnd(supportId)?.changingBase)
              ? new Vector3(12, 21, 15)
              : viewName === 'external'
                ? new Vector3(4.5, 6, 8)
                : !isInside
                  ? portraitEye(current)
                  : new Vector3(1.55, 2.25, 3.5);
        camera.position.copy(world(eye));
        controls.target.copy(target);
        camera.up
          .copy(world(new Vector3(0, 1, 0)))
          .sub(world(new Vector3()))
          .normalize();
        controls.minDistance = 0.7 * units;
        controls.maxDistance = 250 * units;
        controls.stopMotion();
        camera.lookAt(target);
      } else {
        // Move the orbit camera with the station first, then translate
        // with the astronaut. Manual orbit/pan offsets remain intact.
        if (!priorModel.equals(model.matrixWorld)) {
          const moved = model.matrixWorld.clone().multiply(priorModel.invert());
          camera.position.applyMatrix4(moved);
          camera.up.transformDirection(moved);
          controls.target.applyMatrix4(moved);
          priorTarget.applyMatrix4(moved);
          camera.lookAt(controls.target);
        }
        const delta = target.clone().sub(priorTarget);
        camera.position.add(delta);
        controls.target.add(delta);
      }
      controls.update();
    }
    priorTarget = target;
    priorModel.copy(model.matrixWorld);
    refocus = false;
    const distance = camera.position.distanceTo(controls.target);
    camera.near = controls.enabled
      ? stationOrbitNear(
          sim,
          distance,
          0.025,
          stage && !isInside
            ? model.localToWorld(
                EVA_COM.clone().applyMatrix4(astronautFrame()).multiplyScalar(units)
              )
            : target
        )
      : 0.025;
    camera.far = Math.max(1400, saved.main.far, distance * 4);
    camera.updateProjectionMatrix();
    light.position.copy(camera.position).add(camera.up);
    light.target.position.copy(target);
    if (isInside) lit = false;
    lamp.update(lit);
  }
  // A high arm may clear the wing but pass through the person waiting
  // at the hatch. Check the same suit envelope during joint sweeps.
  let guardedPose,
    guardFrame = new Matrix4(),
    suit = [];
  const localBall = new Sphere(),
    toMesh = new Matrix4();
  function waitingCrew(links) {
    if (!status || !['holding', 'on-rail', 'free'].includes(status.mode)) return null;
    if (guardedPose !== status || !guardFrame.equals(model.matrixWorld)) {
      guardedPose = status;
      guardFrame.copy(model.matrixWorld);
      suit = evaBodySpheres(status.backpack).map(([, y, r, x = 0, z = 0]) =>
        new Sphere(
          new Vector3(x, y, z)
            .applyQuaternion(status.quaternion)
            .add(status.position)
            .multiplyScalar(units),
          units * r
        ).applyMatrix4(guardFrame)
      );
    }
    for (const link of links) {
      link.updateWorld();
      for (const ball of suit) {
        if (!link.world.intersectsSphere(ball)) continue;
        for (const mesh of link.parts) {
          localBall.copy(ball).applyMatrix4(toMesh.copy(mesh.matrixWorld).invert());
          if (
            mesh.geometry.boundingBox.intersectsSphere(localBall) &&
            mesh.geometry.boundsTree.intersectsSphere(localBall)
          )
            return mesh;
        }
      }
    }
    return null;
  }
  function payloadObstruction(before, after) {
    obstacles.refresh();
    const toLocal = model.matrixWorld.clone().invert();
    function feet(matrix) {
      const m = toLocal.clone().multiply(matrix),
        p = pos(m).multiplyScalar(1 / units);
      return new Matrix4()
        .extractRotation(m)
        .setPosition(p)
        .multiply(actor.offsetFor(types[supportId], mounting));
    }
    const a = feet(before),
      b = feet(after);
    for (const [part, height, r, x = 0, z = 0] of evaBodySpheres(status.backpack)) {
      const hit = obstacles.sweep(
        new Vector3(x, height, z).applyMatrix4(a),
        new Vector3(x, height, z).applyMatrix4(b),
        r,
        { part, passage: 'foot' }
      );
      if (hit) return { name: hit.name };
    }
    return null;
  }
  function tick(dt) {
    if (!opened) return;
    if (!sim.capabilities.assembly || groups[site.id] !== site.module) {
      teardown();
      return;
    }
    if (pairing) {
      if (!pairing.paused) arm.tickEva(dt);
      const state = arm.evaPairState(pairing.large);
      pairing.phase = state.phase;
      pairing.paused = state.paused;
      pairing.degrees = state.wingDegrees;
      if (!state.busy) {
        reason = state.reason || null;
        supportId = arm.evaEnd(pairing.large)?.id || pairing.small;
        viewName = pairing.view;
        refocus = true;
        pairing = null;
        refreshSupports();
        // Coupling changes the parentage of the small arm and adapter.
        obstacles = createEvaObstacles(model, groups, site);
        motion = createEvaMotion({
          hatchFrame,
          footFrame,
          gripHeight: grip.height,
          sweep: obstacles.sweep,
        });
        status = motion.state();
      }
    } else if (working && arm) {
      if (arm.evaEnd(supportId)?.deployingForEva) arm.tickEva(dt);
      working = !!arm.evaEnd(supportId)?.deployingForEva;
      obstacles.refresh();
      if (!working) {
        const issue = arm.evaPairState?.(supportId)?.reason;
        if (issue) {
          removeEquipment();
          reason = issue;
        }
        refreshSupports();
      }
    } else if (arm?.parking) {
      // A user-initiated stow may still be running when the EVA panel opens.
      arm.tickReturn(dt);
      obstacles.refresh();
      if (!arm.parking) refreshSupports();
    }
    if (pendingInstall && arm && !working) {
      const end = arm.evaEnd(supportId);
      if (end?.available && end.ready && end.id === supportId) {
        const feet = () =>
          nativeFrameToMetres(model, end.tip).multiply(actor.offsetFor(end.kind, mounting));
        const blocked = (checkFlight = false) =>
          actor.boardingObstruction(end, mounting, obstacles, climbTransfer) ||
          !overhead(end) ||
          (checkFlight && (climbTransfer ? !climbPath(feet()) : !motion.canApproach(feet())));
        if (!clearanceAttempt) {
          const hover = new Vector3(0, 0.72, 0).applyMatrix4(hatchFrame());
          const target =
            pickup === 'hatch'
              ? {
                  distance: () => pos(feet()).distanceTo(hover),
                  hatchId: site.id,
                  climb: climbTransfer,
                }
              : null;
          const res = arm.prepareEva(supportId, mounting, blocked, target);
          clearanceAttempt = true;
          working = !!arm.evaEnd(supportId)?.deployingForEva;
          if (!res.ok) {
            reason = climbTransfer ? 'rail-route-unavailable' : 'boarding-obstructed';
            removeEquipment();
          }
          refreshSupports();
        }
        if (pendingInstall && !working && blocked(climbTransfer)) {
          reason = climbTransfer ? 'rail-route-unavailable' : 'boarding-obstructed';
          removeEquipment();
        }
        if (pendingInstall && !working) {
          pendingInstall = false;
          hardware = true;

          mountedTip = end.tip;
          install = 0;
          obstacles.refresh();
        }
      } else if (!end?.busy) {
        removeEquipment();
        reason = end?.reason || 'arm-busy';
        refreshSupports();
      }
    }
    const mountedEnd = hardware && arm.evaEnd(supportId);
    if (
      hardware &&
      (!mountedEnd?.available || mountedEnd.id !== supportId || mountedEnd.tip !== mountedTip)
    ) {
      removeEquipment();
      refreshSupports();
      reason = 'foot-unavailable';
    }
    if (hardware) {
      let movedFoot = false;
      if (
        status.mode === 'on-foot' &&
        (retracing ||
          axes.armRight ||
          axes.armUp ||
          axes.armForward ||
          axes.armPitch ||
          axes.armYaw ||
          axes.armRoll)
      ) {
        const res = arm.driveEva(
          supportId,
          {
            right: axes.armRight,
            up: axes.armUp,
            forward: axes.armForward,
            pitch: axes.armPitch,
            yaw: axes.armYaw,
            roll: axes.armRoll,
          },
          dt,
          {
            rideTrail,
            retrace: retracing,
            fine: axes.fine,
            group: axes.group,
            bootOffset: actor.offsetFor(mountedEnd.kind, mounting),
            payloadObstruction,
          }
        );
        if (res.moved) {
          reason = null;
          movedFoot = true;
        }
        if (!res.ok) {
          retracing = pendingClose = false;
          obstacles.refresh();
          reason = res.reason;
        }
      }
      const tip = nativeFrameToMetres(model, mountedTip);
      const placing = install < 1;
      install = Math.min(1, install + dt / 0.9);
      footWorld.copy(actor.placeRestraint(tip, install, mountedEnd.kind, mounting));
      if (placing || movedFoot) obstacles.updateEquipment(actor.restraint);
      if (autoApproach && install >= 1 && waiting()) {
        autoApproach = false;
        command(climbTransfer ? 'climb-foot' : 'approach-foot');
      }
    }
    const before = status.mode;
    // Allow the door to finish unlatching before the astronaut crosses it.
    if (['returning', 'entering', 'inside', 'exiting', 'climbing'].includes(before)) shut = false;
    const openDoor = before !== 'inside' && !shut;
    hatchAmount = clamp(hatchAmount + (openDoor ? 1 : -1) * dt * 1.8, 0, 1);
    door.set(hatchAmount * hatchAmount * (3 - 2 * hatchAmount));
    if (!['entering', 'exiting', 'climbing'].includes(before) || hatchAmount === 1)
      status = motion.step(dt, axes);
    if (retracing && rideTrail.length <= 1) {
      retracing = false;
      command('climb-home');
    }
    if (
      before !== status.mode &&
      ((viewName === 'follow' &&
        (status.mode === 'on-rail' ||
          (status.mode === 'ready-foot' && cameraStage !== 'pickup') ||
          status.mode === 'on-foot' ||
          (status.mode === 'free' && (status.lockReady || before === 'exiting')))) ||
        (viewName === 'chase' && status.mode === 'entering'))
    )
      refocus = true;
    if (before !== 'inside' && status.mode === 'inside') {
      removeEquipment();
      refocus = true;
      refreshSupports();
    }
    if (status.mode === 'inside' && armUsed && !working && !pairing) {
      arm?.saveEva();
      armUsed = false;
    }
    if (status.mode === 'free' || (before === 'climbing' && status.mode === 'on-rail'))
      pendingClose = false;
    if (pendingClose && status.mode === 'inside' && !working && hatchAmount === 0) {
      teardown();
      return;
    }
    if (
      status.mode === 'free' &&
      !status.departing &&
      !working &&
      !pendingInstall &&
      !autoApproach &&
      !arm?.parking
    )
      contact = rails.find(status, motion.railClear, obstacles.sweep);
    else if (!['grabbing', 'on-rail', 'climbing', 'ready-foot'].includes(status.mode))
      contact = null;
    rails.restore();
    grip.restore();
    actor.update(status, dt);
    grip.pose(status);
    rails.pose(status, contact, dt);
    updateCamera();
    sim.render();
    refresh();
  }
  function canRemoveFoot() {
    return !!(footFrame() && waiting() && !autoApproach);
  }
  function read() {
    const available = opened && !!supports.find((s) => s.id === supportId)?.available;
    const foot = footFrame(),
      support = opened && arm?.evaEnd(supportId),
      end = hatchFrameIfPresent();
    return {
      active: opened,
      loading,
      mode: status?.mode || 'inside',
      reason: reason || status?.reason || null,
      hatches: sites.map(({ id, type }) => ({ id, type })),
      shut,
      hatchAmount,
      rail: contact ? { id: contact.id, name: contact.name, distance: contact.distance } : null,
      lit,
      hatchId: site?.id || null,
      supports,
      supportId,
      mounting,
      pickup,
      retracing,
      climbTransfer,
      climbPaused: !!status?.climbPaused,
      climbHome: !!status?.climbHome,
      climbRetreat: !!status?.climbRetreat,
      climbProgress: status?.climbProgress || 0,
      canSelectSupport: canSelectSupport(),
      armMoving: working,
      changingBase: working && !!support?.changingBase,
      zenithLocked: !!support?.zenithLocked,
      wingPhase: working ? arm?.evaPairState?.(supportId)?.phase : null,
      clearingCrew: working && clearanceAttempt,
      pairing: pairing && { ...pairing },
      pair: pairChoice(),
      canRemoveFoot: canRemoveFoot(),
      departing: !!status?.departing,
      sas: !!status?.sas,
      rcs: !!status?.rcs,
      braking: !!status?.braking,
      quaternion: status?.quaternion.toArray(),
      velocity: status?.velocity.toArray(),
      angularVelocity: status?.angularVelocity.toArray(),
      targetFoot:
        !!foot && ['free', 'approaching-foot'].includes(status?.mode) && !status?.departing,
      hatchVector: status && end ? pos(end).sub(status.position).toArray() : null,
      footVector: status && foot ? pos(foot).sub(status.position).toArray() : null,
      view: viewName,
      backpack: status?.backpack || 0,
      packTarget: status?.packTarget || 0,
      thrusters: status?.thrusters || 0,
      speed: status?.speed || 0,
      distance: status && end ? status.position.distanceTo(pos(end)) : null,
      footDistance: foot && status ? status.position.distanceTo(pos(foot)) : null,
      footAvailable: available,
      footInstalled: hardware && install >= 1,
      installing: pendingInstall || (hardware && install < 1),
      armReady: !!(hardware && support?.ready),
      canExit:
        status?.mode === 'inside' ||
        (status?.mode === 'entering' && status.reason === 'airlock-obstructed'),
      canEnter: status?.mode === 'holding' || (status?.mode === 'free' && status.atHatch),
      canLock: status?.mode === 'ready-foot' || (status?.mode === 'free' && !!status.lockReady),
      canApproach: available && waiting(),
      canRide: status?.mode === 'on-foot' && !retracing,
      pendingClose,
    };
  }
  function hatchFrameIfPresent() {
    return site ? hatchFrame() : null;
  }
  return {
    open,
    close,
    command,
    selectSupport,
    selectHatch(id) {
      const r = controlSite(id);
      refresh();
      return r;
    },
    input(value) {
      axes = { ...(value || {}) };
      if (axes.fine)
        for (const k of ['forward', 'right', 'up', 'pitch', 'yaw', 'roll'])
          axes[k] = (axes[k] || 0) * 0.24;
    },
    view,
    read,
    tick,
    get active() {
      return opened;
    },
    abortForAssembly() {
      if (loading) ++request;
      if (opened) teardown();
    },
  };
}
