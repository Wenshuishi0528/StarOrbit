import { relocationArmBusy, relocationSignature } from './station-arm-relocation.js';
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import { bindDockFaces } from './station-dock-state.js';
import { describeAssembly, laboratoryRelocation, placementMatrices } from './assembly.js';
import { posePanels } from './free-flight-assembly.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { createDedicatedRelocation } from './station-transposition-mechanism.js';
import { createArmRelocation } from './station-transposition-arm.js';
import { createRelocationClearance } from './station-transposition-clearance.js';

const stages = ['capture', 'unlock', 'transfer', 'dock', 'release'];
const seconds = { capture: 4, unlock: 3, transfer: 12, dock: 4, release: 3 };
const position = (m) => new Vector3().setFromMatrixPosition(m);
const orientation = (m) => new Quaternion().setFromRotationMatrix(m).normalize();
const setPose = (object, m) => {
  m.decompose(object.position, object.quaternion, object.scale);
  object.updateMatrix();
};
const failure = (reason) => ({ ok: false, reason });
export function createStationTransposition(options) {
  const {
    templates,
    meta,
    sim,
    type = 'WT',
    coreId = 'TH',
    source = 'historical',
    method = 'dedicated',
  } = options;
  const sceneRoot = new Group();
  const actual = () => sim?.api?.state;
  const branch = source === 'historical' ? 'TH' : coreId;
  let syncDocks, motion, clear, lab, start, end, node, normal, sceneSignature;
  let originalSignature,
    originalGroup,
    commitBlock = null,
    completed = 0,
    elapsed = 0,
    disposed = false;
  const state = { source, type, method, coreId };
  function currentEligibility(checkOriginal = true) {
    const current = actual();
    if (!current?.slots) return failure('no-current-station');
    const route = laboratoryRelocation(current.slots, coreId, type);
    if (!route.ok) return route;
    if (
      checkOriginal &&
      (originalSignature !== relocationSignature(current) ||
        (originalGroup && originalGroup !== sim.api.groups?.[route.sourcePort]))
    )
      return failure('station-changed');
    if (relocationArmBusy(sim.stationArms?.relocationSnapshot?.(), coreId, route.sourcePort))
      return failure('arm-busy');
    return route;
  }
  function block(reason, blocker, blockerInstance) {
    Object.assign(state, {
      phase: 'blocked',
      reason,
      blocker: blocker || null,
      blockerInstance: blockerInstance || null,
      next: null,
      running: false,
      paused: false,
      canCommit: false,
    });
    return failure(reason);
  }
  function clearScene() {
    motion?.dispose?.();
    motion = null;
    clear = null;
    lab = null;
    node = null;
    sceneRoot.clear();
  }
  function reset() {
    clearScene();
    const current = actual();
    originalSignature = relocationSignature(current);
    commitBlock = null;
    const actualRoute = current?.slots && laboratoryRelocation(current.slots, coreId, type);
    originalGroup = actualRoute?.sourcePort && sim?.api?.groups?.[actualRoute.sourcePort];
    completed = elapsed = 0;
    Object.assign(state, {
      phase: 'ready',
      progress: 0,
      next: 'capture',
      running: false,
      paused: false,
      committed: false,
      canCommit: false,
      reason: null,
      blocker: null,
      blockerInstance: null,
      metres: null,
      degrees: null,
      frontLocked: true,
      sideLocked: false,
      carrierLocked: false,
      sourcePort: actualRoute?.sourcePort || 'TH_FORWARD',
      destPort: actualRoute?.destPort || (type === 'WT' ? 'TH_WENTIAN' : 'TH_MENGTIAN'),
    });
    if (
      !['historical', 'current'].includes(source) ||
      !['dedicated', 'large'].includes(method) ||
      !['WT', 'MT'].includes(type)
    )
      return block('invalid-configuration');
    if (source === 'current') {
      const result = currentEligibility(false);
      if (!result.ok) return block(result.reason);
    }
    const layout =
      source === 'historical'
        ? {
            slots: { TH_FORWARD: type, ...(type === 'MT' ? { TH_WENTIAN: 'WT' } : {}) },
            angles: type === 'MT' ? { TH_WENTIAN: { roll: 45 } } : {},
          }
        : current;
    const route = laboratoryRelocation(layout.slots, branch, type);
    if (!route.ok) return block(route.reason);
    const graph = describeAssembly(layout.slots),
      orbital = templates.TH.userData.orbital,
      poses = placementMatrices(meta, graph, undefined, orbital);
    const toLocal = poses.get(branch).clone().invert();
    start = toLocal.clone().multiply(poses.get(route.sourcePort));
    end = toLocal
      .clone()
      .multiply(
        placementMatrices(meta, describeAssembly(route.slots), undefined, orbital).get(
          route.destPort
        )
      );
    const all = new Map();
    function add(id, kind, placement) {
      const original = (source === 'current' && sim?.api?.groups?.[id]) || templates[kind];
      if (!original) return false;
      const group = original.clone(true);
      group.name = 'transposition_' + id;
      group.userData.transpositionInstance = id;
      group.visible = true;
      sceneRoot.add(group);
      setPose(group, toLocal.clone().multiply(placement));
      posePanels(group, kind, layout.angles?.[id]);
      all.set(id, group);
      return true;
    }
    for (const entry of graph.instances)
      if (!add(entry.id, entry.type, poses.get(entry.id))) return block('invalid-configuration');
    if (layout.showXT) add('freeXT', 'XT', new Matrix4().set(...meta.modules.XT.matrix.flat()));
    syncDocks = bindDockFaces(all, graph);
    const core = all.get(branch);
    lab = all.get(route.sourcePort);
    const neighbours = [...all.values()].filter((group) => group !== core && group !== lab);
    sceneRoot.updateWorldMatrix(true, true);
    const make = method === 'dedicated' ? createDedicatedRelocation : createArmRelocation;
    motion = make(core, lab, {
      type,
      startMatrix: start,
      endMatrix: end,
      obstacles: neighbours,
      meta,
    });
    const first = motion.frame('capture', 0);
    if (!first.ok) return block(normalise(first.reason), first.blocker);
    clear = createRelocationClearance(core, lab, neighbours, { type, method });
    const initialBlocker = clear(start);
    if (initialBlocker)
      return block('obstruction', initialBlocker.meshes, initialBlocker.instanceId);
    sceneSignature = relocationSignature(layout);
    const socket = (port) => position(new Matrix4().set(...meta.modules.TH.ports[port].flat()));
    node = socket('TH_WENTIAN').lerp(socket('TH_MENGTIAN'), 0.5);
    normal = socket('TH_FORWARD')
      .sub(node)
      .cross(socket(type === 'WT' ? 'TH_WENTIAN' : 'TH_MENGTIAN').sub(node))
      .normalize();
    if (normal.z < 0) normal.negate();
    return { ok: true };
  }
  function normalise(reason) {
    if (reason === 'obstructed' || reason === 'obstruction') return 'obstruction';
    if (reason === 'pose-unreachable') return 'capture-failed';
    return 'invalid-configuration';
  }
  function frame(phase, t) {
    const result = motion.frame(phase, t);
    if (!result.ok) return block(normalise(result.reason), result.blocker);
    const locked =
      ['unlock', 'transfer', 'dock'].includes(phase) || (phase === 'capture' && t >= 1);
    if (
      locked &&
      (!Number.isFinite(result.metres) ||
        !Number.isFinite(result.degrees) ||
        result.metres > 0.01 ||
        result.degrees > 0.5)
    )
      return block('capture-failed');
    if (
      phase === 'dock' &&
      t >= 1 &&
      (position(result.labMatrix).distanceTo(position(end)) / VIEW_UNITS_PER_METRE > 0.001 ||
        orientation(result.labMatrix).angleTo(orientation(end)) > 0.001)
    )
      return block('capture-failed');
    if (method === 'dedicated' || ['unlock', 'transfer', 'dock'].includes(phase)) {
      const obstacle = clear(result.labMatrix);
      if (obstacle) {
        motion.frame(phase, state.progress);
        return block('obstruction', obstacle.meshes, obstacle.instanceId);
      }
    }
    syncDocks();
    Object.assign(state, { metres: result.metres, degrees: result.degrees, progress: t });
    return { ok: true };
  }
  function update(dt) {
    if (disposed || !state.running || state.paused || !Number.isFinite(dt) || dt <= 0) return;
    const phase = state.phase;
    const to = Math.min(1, (elapsed + dt) / seconds[phase]);
    // Check intermediate display poses even when a slow frame or fast-forward
    // crosses a visible obstacle. Keep the model at its last accepted pose.
    const from = state.progress;
    const samples = Math.max(1, Math.ceil((to - from) * (phase === 'transfer' ? 240 : 32) - 1e-9));
    for (let i = 1; i <= samples; i++)
      if (!frame(phase, from + ((to - from) * i) / samples).ok) return;
    elapsed = to * seconds[phase];
    if (to < 1) return;
    completed++;
    if (phase === 'capture') state.carrierLocked = true;
    if (phase === 'dock') state.sideLocked = true;
    if (phase === 'release') state.carrierLocked = false;
    Object.assign(state, { running: false, next: stages[completed] || null });
    if (completed === stages.length) state.phase = 'complete';
  }
  function commit() {
    if (state.committed) return failure('committed');
    if (state.phase !== 'complete') return failure('not-ready');
    const check = currentEligibility();
    if (!check.ok) return check;
    if (commitBlock) return commitBlock;
    // A historical preview can be applied to a different set of bystanders
    // only after playing the same path against the actual assembly and wings.
    if (source === 'historical' && (sceneSignature !== originalSignature || sim?.api?.groups)) {
      const probe = createStationTransposition({ ...options, source: 'current' });
      try {
        while (probe.state.next) {
          if (!probe.command('next').ok) break;
          probe.update(60);
        }
        if (probe.state.phase !== 'complete') {
          commitBlock = {
            ok: false,
            reason: probe.state.reason || 'obstruction',
            blocker: probe.state.blocker,
            blockerInstance: probe.state.blockerInstance,
          };
          return commitBlock;
        }
      } finally {
        probe.dispose();
      }
    }
    const result = sim?.api?.commitStationTransposition?.({
      coreId,
      type,
      signature: originalSignature,
    });
    if (result !== true && !result?.ok) return failure(result?.reason || 'station-changed');
    state.committed = true;
    return { ok: true };
  }
  function command(action) {
    if (disposed) return failure('not-ready');
    if (action === 'reset') return state.committed ? failure('committed') : reset();
    if (action === 'commit') return commit();
    if (action === 'pause' && state.running && !state.paused) {
      state.paused = true;
      return { ok: true };
    }
    if (action === 'resume' && state.running && state.paused) {
      state.paused = false;
      return { ok: true };
    }
    if (action !== 'next' || state.running || !state.next) return failure('not-ready');
    const phase = state.next;
    if ((phase === 'unlock' && !state.carrierLocked) || (phase === 'release' && !state.sideLocked))
      return failure('not-ready');
    Object.assign(state, {
      phase,
      running: true,
      paused: false,
      progress: 0,
      next: null,
      reason: null,
    });
    elapsed = 0;
    const result = frame(phase, 0);
    if (result.ok && phase === 'unlock') state.frontLocked = false;
    return result;
  }
  reset();
  return {
    sceneRoot,
    get state() {
      const eligibility =
        !disposed && state.phase === 'complete' && !state.committed ? currentEligibility() : null;
      const current = eligibility?.ok && commitBlock ? commitBlock : eligibility;
      return {
        ...state,
        canCommit: !!current?.ok,
        commitReason: current?.reason || null,
      };
    },
    command,
    update,
    viewFrame() {
      if (!node || !lab) return null;
      return {
        node: node.clone(),
        planeNormal: normal.clone(),
        moving: new Vector3(40, 0, 0).applyMatrix4(lab.matrix),
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        clearScene();
      }
    },
  };
}
