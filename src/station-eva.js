import { DirectionalLight, Matrix4, Vector3 } from 'three';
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
import { createEvaMotion } from './station-eva-motion.js';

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
    armUsed = false;
  let pendingInstall = false,
    autoApproach = false,
    install = 0,
    hardware = false,
    working = false;
  let hatchAmount = 0,
    viewName = 'follow',
    refocus = true,
    priorTarget = null,
    axes = {};
  const footWorld = new Matrix4(),
    showLabels = new Map();
  const hatchFrame = () => nativeFrameToMetres(model, site.module, site.pose);
  const footFrame = () => (hardware && install >= 1 ? footWorld : null);
  function removeEquipment() {
    hardware = pendingInstall = autoApproach = false;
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
      !hardware &&
      (status?.mode === 'inside' || status?.mode === 'free')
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
  function controlSite(id) {
    if (!opened) return failed('unavailable');
    const next = sites.find((item) => item.id === id);
    if (!next || working || (motion && status?.mode !== 'inside')) return failed('airlock-busy');
    removeEquipment();
    door?.dispose();
    site = next;
    hatchAmount = 0;
    const layout = describeAssembly(sim.api.state.slots);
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
    motion = createEvaMotion({ hatchFrame, footFrame, sweep: obstacles.sweep });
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
      saved = {
        mode: sim.view,
        main: bookmark(camera, controls),
        space: bookmark(sim.spaceCamera, sim.orbitControls),
        sky: sim.mainSkyFrame,
      };
      sim.mainFlight?.suspend();
      sim.mainSkyFrame = null;
      sim.setView('follow');
      sim.update(performance.now());
      for (const tag of Object.values(sim.api.tags)) {
        showLabels.set(tag.el, tag.el.style.visibility);
        tag.el.style.visibility = 'hidden';
      }
      actor = createEvaActor(gltf, model);
      light = new DirectionalLight(0xfff4dc, 1.2);
      scene.add(light, light.target);
      opened = true;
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
    removeEquipment();
    if (armUsed) arm?.saveEva();
    armUsed = false;
    supportInstances = [];
    supports = [];
    supportId = null;
    door?.dispose();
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
      restore(camera, controls, saved.main);
      restore(sim.spaceCamera, sim.orbitControls, saved.space);
      sim.mainSkyFrame = saved.sky;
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
  function installFoot(approach) {
    if (!opened || status.mode !== 'free') return failed('unavailable');
    if (hardware && install >= 1) return approach ? command('approach-foot') : ok();
    if (pendingInstall || hardware) {
      autoApproach ||= approach;
      return ok();
    }
    const end = arm?.evaEnd(supportId);
    if (!end?.available || end.id !== supportId) return failed(end?.reason || 'foot-unavailable');
    const result = arm.prepareEva(supportId);
    if (!result.ok) {
      reason = installIssue(result);
      refreshSupports();
      refresh();
      return failed(reason);
    }
    armUsed = pendingInstall = true;
    autoApproach = approach;
    reason = null;
    working = !!arm.evaEnd(supportId)?.deployingForEva;
    refreshSupports();
    refresh();
    return ok();
  }
  function command(action) {
    if (!opened || !motion) return failed('unavailable');
    if (action === 'install-foot' || (action === 'approach-foot' && (!hardware || install < 1)))
      return installFoot(action === 'approach-foot');
    const result = motion.command(action);
    if (result.ok) {
      if (action === 'return' || action === 'enter') autoApproach = pendingInstall = false;
      if (action === 'exit' || action === 'brake') pendingClose = false;
    }
    status = motion.state();
    reason = result.ok ? null : result.reason;
    refresh();
    return result;
  }
  function view(id) {
    if (!['follow', 'helmet', 'external'].includes(id)) return;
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
  function updateCamera() {
    if (!opened || !site) return;
    const current = astronautFrame(),
      isInside = status.mode === 'inside';
    const world = (p) => model.localToWorld(p.applyMatrix4(current).multiplyScalar(units));
    const target = world(new Vector3(0, isInside ? 0.18 : 0.98, 0));
    if (viewName === 'helmet' && !isInside) {
      camera.position.copy(world(new Vector3(0, 1.59, 0.18)));
      controls.target.copy(world(new Vector3(0, 1.59, 3)));
      camera.up
        .copy(world(new Vector3(0, 2.59, 0.18)))
        .sub(camera.position)
        .normalize();
      camera.lookAt(controls.target);
      controls.enabled = false;
    } else {
      controls.enabled = true;
      if (refocus || !priorTarget) {
        const eye = viewName === 'external' ? new Vector3(4.5, 6, 8) : new Vector3(1.55, 2.25, 3.5);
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
        const delta = target.clone().sub(priorTarget);
        camera.position.add(delta);
        controls.target.add(delta);
      }
      controls.update();
    }
    priorTarget = target;
    refocus = false;
    camera.near = 0.025;
    camera.far = Math.max(1400, saved.main.far);
    camera.updateProjectionMatrix();
    light.position.copy(camera.position).add(camera.up);
    light.target.position.copy(target);
    actor.suit.visible = !isInside && viewName !== 'helmet';
  }
  function payloadObstruction(before, after) {
    const toLocal = model.matrixWorld.clone().invert();
    function feet(matrix) {
      const m = toLocal.clone().multiply(matrix),
        p = pos(m).multiplyScalar(1 / units);
      return new Matrix4()
        .extractRotation(m)
        .setPosition(p)
        .multiply(actor.offsetFor(types[supportId]));
    }
    const a = feet(before),
      b = feet(after);
    for (const [part, height, r] of [
      ['boots', 0.29, 0.22],
      ['body', 0.89, 0.34],
      ['helmet', 1.47, 0.29],
    ]) {
      const hit = obstacles.sweep(
        new Vector3(0, height, 0).applyMatrix4(a),
        new Vector3(0, height, 0).applyMatrix4(b),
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
    if (working && arm) {
      if (arm.evaEnd(supportId)?.deployingForEva) arm.tickEva(dt);
      working = !!arm.evaEnd(supportId)?.deployingForEva;
      obstacles.refresh();
      if (!working) refreshSupports();
    } else if (arm?.parking) {
      // A user-initiated stow may still be running when the EVA panel opens.
      arm.tickReturn(dt);
      obstacles.refresh();
      if (!arm.parking) refreshSupports();
    }
    if (pendingInstall && arm && !working) {
      const end = arm.evaEnd(supportId);
      if (end?.available && end.ready && end.id === supportId) {
        pendingInstall = false;
        hardware = true;
        mountedTip = end.tip;
        install = 0;
        obstacles.refresh();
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
      if (status.mode === 'on-foot' && (axes.armRight || axes.armUp || axes.armForward)) {
        const res = arm.driveEva(
          supportId,
          { right: axes.armRight, up: axes.armUp, forward: axes.armForward },
          dt,
          { fine: axes.fine, payloadObstruction }
        );
        if (res.moved) {
          reason = null;
          obstacles.refresh();
          movedFoot = true;
        }
        if (!res.ok) reason = res.reason;
      }
      const tip = nativeFrameToMetres(model, mountedTip);
      const placing = install < 1;
      install = Math.min(1, install + dt / 0.9);
      footWorld.copy(actor.placeRestraint(tip, install, mountedEnd.kind));
      if (placing || movedFoot) obstacles.updateEquipment(actor.restraint);
      if (autoApproach && install >= 1) {
        autoApproach = false;
        command('approach-foot');
      }
    }
    const before = status.mode;
    // Allow the door to finish unlatching before the astronaut crosses it.
    const openDoor = before !== 'inside';
    hatchAmount = clamp(hatchAmount + (openDoor ? 1 : -1) * dt * 1.8, 0, 1);
    door.set(hatchAmount * hatchAmount * (3 - 2 * hatchAmount));
    if (before !== 'exiting' || hatchAmount === 1) status = motion.step(dt, axes);
    if (before !== 'inside' && status.mode === 'inside') {
      removeEquipment();
      if (viewName === 'helmet') refocus = true;
      refreshSupports();
    }
    if (status.mode === 'inside' && armUsed && !working) {
      arm?.saveEva();
      armUsed = false;
    }
    if (status.mode === 'free') pendingClose = false;
    if (pendingClose && status.mode === 'inside' && !working && hatchAmount === 0) {
      teardown();
      return;
    }
    actor.update(status, dt);
    updateCamera();
    sim.render();
    refresh();
  }
  function read() {
    const available = opened && !!supports.find((s) => s.id === supportId)?.available;
    const foot = footFrame(),
      end = hatchFrameIfPresent();
    return {
      active: opened,
      loading,
      mode: status?.mode || 'inside',
      reason: reason || status?.reason || null,
      hatches: sites.map(({ id, type }) => ({ id, type })),
      hatchId: site?.id || null,
      supports,
      supportId,
      canSelectSupport: canSelectSupport(),
      armMoving: working,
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
      armReady: !!(hardware && arm?.evaEnd(supportId)?.ready),
      canExit:
        status?.mode === 'inside' ||
        (status?.mode === 'entering' && status.reason === 'airlock-obstructed'),
      canEnter: status?.mode === 'free' && status.atHatch,
      canLock: status?.mode === 'free' && !!status.lockReady,
      canApproach: available && status?.mode === 'free',
      canRide: status?.mode === 'on-foot',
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
