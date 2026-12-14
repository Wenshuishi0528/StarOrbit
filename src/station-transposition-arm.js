import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { meshBoundsTree } from './mesh-bounds-tree.js';
import { readArmRig, createArmExercise, stationObstacles } from './station-arm-rig.js';
import {
  createArmKinematics,
  jointLimitViolation,
  angleDistance,
  frameError,
  relativeFrame,
} from './station-arm-kinematics.js';
import { bindTianheTerminal, terminalPhases } from './station-arm-terminal.js';

const phases = ['capture', 'unlock', 'transfer', 'dock', 'release'];
const pickupSeed = {
  WT: [14.58454, 81.8704, 89.79237, 99.42173, -9.21443, -98.1296, 45.4158],
  MT: [-2.90548, 83.52195, 30.63929, -103.3957, -107.24648, -96.47806, 62.90839],
};
const position = (m) => new Vector3().setFromMatrixPosition(m);
const rotation = (m) => new Quaternion().setFromRotationMatrix(m).normalize();
const setMatrix = (object, matrix) => {
  matrix.decompose(object.position, object.quaternion, object.scale);
  object.updateWorldMatrix(true, true);
};
const fail = (reason, blocker) => ({ ok: false, reason, blocker: blocker?.name || null });

// A task-local operational berth near the node. Rotating the actual saddle
// around the cylinder preserves the curved mounting foot and its clocking.
// The arm's normal simulation keeps its four permanent Tianhe footholds.
function nodeBerth(core, original, type) {
  const native = relativeFrame(core, original),
    normal = new Vector3(0, 0, 1).transformDirection(native);
  // Use a temporary working position further around the small cylinder
  // for the short collars. This keeps the folded elbow clear of the wrist.
  const fitted = core.userData.orbital;
  const angle = fitted && type === 'MT' ? 0.15 : 0;
  const location = new Matrix4()
    .makeRotationX(Math.atan2(normal.y, normal.z) + Math.PI + angle)
    .multiply(native);
  location.elements[12] = fitted ? 16.2 : 12;
  const berth = original.clone(true);
  berth.name = 'MissionArmNodeBerth';
  berth.userData = { stationWorksite: true, interfaceFamily: 'large', missionOnly: true };
  core.add(berth);
  setMatrix(berth, location);
  return berth;
}

// Matrices use assembly-local model units. A rigid payload follows the actual
// wrist FK between taught joint samples, including during fast-forward.
export function createArmRelocation(
  coreGroup,
  labGroup,
  { type, startMatrix, endMatrix, obstacles = [] } = {}
) {
  const parent = coreGroup?.parent,
    rig = coreGroup && readArmRig(coreGroup, 'TH'),
    target = labGroup?.getObjectByName('CSS_SITE_' + type + '_FORE'),
    template = coreGroup?.getObjectByName('CSS_SITE_TH_BARREL');
  if (
    !parent ||
    labGroup?.parent !== parent ||
    !rig ||
    !template ||
    !target ||
    !pickupSeed[type] ||
    !startMatrix?.isMatrix4 ||
    !endMatrix?.isMatrix4
  )
    return { frame: () => fail('missing-arm-hardware'), dispose() {} };
  const initialLab = labGroup.matrix.clone(),
    initialMobile = rig.mobile.matrix.clone();
  const berth = nodeBerth(coreGroup, template, type);
  const kin = createArmKinematics(rig),
    support = relativeFrame(parent, berth);
  const grapple = relativeFrame(labGroup, target),
    toLab = grapple.clone().invert(),
    shoulder = support.clone().multiply(kin.base.clone().invert());
  const byGroup = { core: coreGroup, moving: labGroup };
  for (const [i, group] of obstacles.entries())
    if (group?.isObject3D && group !== coreGroup && group !== labGroup)
      byGroup['other' + i] = group;
  const colliders = stationObstacles(byGroup, {});
  for (const group of Object.values(byGroup)) {
    const inactive = group.getObjectByName('ARM_WT_MOBILE');
    inactive?.traverseVisible((n) => {
      if (!n.isMesh) return;
      meshBoundsTree(n.geometry);
      colliders.push(n);
    });
  }
  const task = createArmExercise(rig, null, colliders);
  const baseTerminal = bindTianheTerminal(rig.root, true);
  rig.place = () => {
    const local = relativeFrame(parent, rig.mobile.parent).invert().multiply(shoulder);
    local.decompose(rig.mobile.position, rig.mobile.quaternion, rig.mobile.scale);
    rig.mobile.updateMatrix();
  };
  const start = startMatrix.clone(),
    end = endMatrix.clone();
  const axis = new Vector3(1, 0, 0),
    standoff = 1.6,
    withdrawal = 1.2;
  const keys = [];
  const solve = (lab, previous, offset = 0) => {
    const face = lab
      .clone()
      .multiply(grapple)
      .multiply(new Matrix4().makeTranslation(0, 0, offset));
    const next = kin.solve(kin.localGoal(face, support, 'shoulder'), previous, {
      limit: 1,
      seeds: 0,
      precise: true,
    })[0];
    if (!next || angleDistance(previous, next) > 38) return null;
    return next;
  };
  function keyframes() {
    const entry = solve(start, pickupSeed[type]);
    if (!entry) return false;
    const approach = [[0.68, entry]];
    let prior = entry;
    for (let i = 1; i <= 6; i++) {
      prior = solve(start, prior, (withdrawal * i) / 6);
      if (!prior) return false;
      approach.push([0.68 * (1 - i / 6), prior]);
    }
    keys.push(...approach.reverse(), [1, entry]);
    prior = entry;
    const startAxis = axis.clone().transformDirection(start),
      endAxis = axis.clone().transformDirection(end),
      qStart = rotation(start),
      qEnd = rotation(end),
      pStart = position(start),
      pEnd = position(end);
    const origin = new Vector3(); // centre of Tianhe's spherical docking node
    const radius0 = pStart.distanceTo(origin),
      radius1 = pEnd.distanceTo(origin);
    function add(time, pose) {
      const q = solve(pose, prior);
      if (!q) return false;
      keys.push([time, q]);
      prior = q;
      return true;
    }
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      if (
        !add(
          1 + t,
          start.clone().setPosition(pStart.clone().addScaledVector(startAxis, standoff * t))
        )
      )
        return false;
    }
    for (let i = 1; i <= 24; i++) {
      const t = i / 24,
        attitude = qStart.clone().slerp(qEnd, t);
      const radial = axis.clone().applyQuaternion(attitude);
      const at = origin
        .clone()
        .addScaledVector(radial, MathUtils.lerp(radius0, radius1, t) + standoff);
      if (!add(2 + t, new Matrix4().makeRotationFromQuaternion(attitude).setPosition(at)))
        return false;
    }
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      if (
        !add(
          3 + t,
          end.clone().setPosition(pEnd.clone().addScaledVector(endAxis, standoff * (1 - t)))
        )
      )
        return false;
    }
    keys.push([4.32, prior]);
    for (let i = 1; i <= 6; i++) {
      prior = solve(end, prior, (withdrawal * i) / 6);
      if (!prior) return false;
      keys.push([4.32 + (0.68 * i) / 6, prior]);
    }
    return true;
  }
  const valid = keyframes() && keys.every(([, q]) => !jointLimitViolation(rig.joints, q));
  let last = null,
    disposed = false;
  function pose(progress) {
    const endKey = keys.findIndex(([t]) => t >= progress - 1e-9);
    const [time, next] = keys[endKey < 0 ? keys.length - 1 : endKey];
    const [previousTime, previous] = keys[Math.max(0, endKey - 1)];
    const t =
      time === previousTime
        ? 1
        : MathUtils.clamp((progress - previousTime) / (time - previousTime), 0, 1);
    const q = previous.map((v, i) => MathUtils.lerp(v, next[i], t));
    const lab =
      progress <= 1
        ? start
        : progress >= 4
          ? end
          : shoulder.clone().multiply(kin.forward(q)).multiply(toLab);
    const grip =
      progress < 1
        ? MathUtils.clamp((progress - 0.68) / 0.32, 0, 1)
        : progress > 4
          ? MathUtils.clamp((4.32 - progress) / 0.32, 0, 1)
          : 1;
    return { progress, q, lab, grip };
  }
  function display(at) {
    setMatrix(labGroup, at.lab);
    task.applyCoordinatedPose(at.q);
    rig.terminal?.apply(terminalPhases(at.grip));
    baseTerminal?.apply(terminalPhases(1));
    rig.root.updateWorldMatrix(true, true);
  }
  function frame(phase, t) {
    const index = phases.indexOf(phase);
    if (disposed || !valid || index < 0 || !Number.isFinite(t)) return fail('pose-unreachable');
    const progress = index + MathUtils.clamp(t, 0, 1),
      from = last?.progress ?? 0;
    const between = keys
      .map(([at]) => at)
      .filter((at) => at > Math.min(from, progress) + 1e-9 && at < Math.max(from, progress) - 1e-9);
    if (progress < from) between.reverse();
    const origin = last || pose(0);
    let at = origin;
    for (const endTime of [...between, progress]) {
      const qEnd = pose(endTime),
        begin = at.progress,
        steps = Math.max(1, Math.ceil(angleDistance(at.q, qEnd.q) / 1.2));
      for (let i = 1; i <= steps; i++) {
        const next = pose(MathUtils.lerp(begin, endTime, i / steps));
        display(next);
        const blocker = task.obstruction();
        if (blocker) {
          display(origin);
          return { ...fail('obstructed', blocker), labMatrix: origin.lab.clone() };
        }
        at = next;
      }
    }
    last = at;
    const error = frameError(relativeFrame(parent, rig.tip), relativeFrame(parent, target));
    return { ok: true, ...error, captured: at.grip === 1, labMatrix: at.lab.clone() };
  }
  return {
    frame,
    berth,
    dispose() {
      if (disposed) return;
      disposed = true;
      rig.place = null;
      task.applyCoordinatedPose(Array(7).fill(0));
      setMatrix(rig.mobile, initialMobile);
      rig.terminal?.apply(terminalPhases(1));
      task.dispose();
      berth.removeFromParent();
      setMatrix(labGroup, initialLab);
    },
  };
}
