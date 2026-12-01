import { Matrix4, Quaternion, Vector3 } from 'three';
import { angleDistance, frameError } from './station-arm-kinematics.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';
const rounded = (q) => q.map((n) => Math.round(n * 10) / 10).join(',');
export function armPath(arm, goal, preferred = [], start = arm.task.angles) {
  const rig = arm.rig;
  if (angleDistance(start, goal) < 0.012) return { path: [] };
  const middle = [rig.poses.clear, rig.poses.transit].filter(Boolean),
    options = [
      ...(preferred.length ? [[...preferred, goal]] : []),
      [goal],
      ...middle.map((q) => [q, goal]),
      [...middle, goal],
      [...middle.slice().reverse(), goal],
    ];
  const middlePose = start.map((n, i) => (n + goal[i]) / 2);
  for (const offset of [-38, 38, -72, 72]) {
    for (const joint of [0, 2, 3, 5]) {
      const q = middlePose.slice();
      q[joint] = Math.max(
        rig.joints[joint].min,
        Math.min(rig.joints[joint].max, q[joint] + offset)
      );
      options.push([q, goal]);
    }
  }
  const cache = new Map();
  let blocker = null;
  for (const route of options) {
    let previous = start,
      ok = true;
    const result = [];
    for (const q of route) {
      if (angleDistance(previous, q) < 0.012) continue;
      const key = rounded(previous) + '|' + rounded(q);
      if (!cache.has(key)) cache.set(key, arm.task.probe(previous, q));
      const hit = cache.get(key);
      if (hit) {
        blocker = hit;
        ok = false;
        break;
      }
      result.push(q.slice());
      previous = q;
    }
    if (ok) return { path: result };
  }
  return { reason: 'obstructed', blocker };
}
export function withdraw(arm, matingWorld, supportWorld, seated, clearance) {
  const n = Math.max(3, Math.ceil(clearance / 0.055)),
    path = [];
  let q = seated;
  for (let i = 1; i <= n; i++) {
    const offset = (clearance * VIEW_UNITS_PER_METRE * i) / n;
    const frame = matingWorld.clone().multiply(new Matrix4().makeTranslation(0, 0, offset));
    const local = arm.kin.localGoal(frame, supportWorld, arm.supportEnd);
    const next = arm.kin.solve(local, q, { limit: 1, seeds: 0 })[0];
    if (!next || angleDistance(q, next) > 32) return { reason: 'pose-unreachable' };
    const blocker = arm.task.probe(q, next);
    if (blocker) return { reason: 'obstructed', blocker };
    path.push(next);
    q = next;
  }
  return { path };
}

// Guide a nearly seated end along a short straight segment in workspace.
// Every incremental solution must stay on the current IK branch and pass a
// continuous joint sweep; a distant posture or a detour would miss the socket.
export function capturePath(from, target, start, solve, probe) {
  const error = frameError(from, target);
  const steps = Math.max(1, Math.ceil(error.metres / 0.012), Math.ceil(error.degrees));
  const fromPoint = new Vector3().setFromMatrixPosition(from),
    toPoint = new Vector3().setFromMatrixPosition(target),
    fromRotation = new Quaternion().setFromRotationMatrix(from).normalize(),
    toRotation = new Quaternion().setFromRotationMatrix(target).normalize(),
    scale = new Vector3(1, 1, 1);
  const path = [];
  let prior = start;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const frame = new Matrix4().compose(
      fromPoint.clone().lerp(toPoint, t),
      fromRotation.clone().slerp(toRotation, t),
      scale
    );
    const next = solve(frame, prior);
    if (!next || angleDistance(next, prior) > 10) return { reason: 'pose-unreachable' };
    const blocker = probe(prior, next);
    if (blocker) return { reason: 'obstructed', blocker };
    if (angleDistance(prior, next) > 1e-6) path.push(next);
    prior = next;
  }
  return { path };
}
export function reachFrame(
  arm,
  targetWorld,
  supportWorld,
  { preferred, via = [], departure, exact, initial = arm.task.angles } = {}
) {
  const support = new Vector3().setFromMatrixPosition(supportWorld),
    wanted = new Vector3().setFromMatrixPosition(targetWorld);
  if (wanted.distanceTo(support) > (arm.rig.type === 'TH' ? 10.75 : 5.85) * VIEW_UNITS_PER_METRE)
    return { reason: 'out-of-reach' };
  const q0 = initial,
    kin = arm.kin;
  const goal = kin.localGoal(targetWorld, supportWorld, arm.supportEnd);
  if (frameError(kin.forward(q0), goal).aligned && (!exact || angleDistance(q0, exact) < 0.02))
    return { path: [] };
  const clearance = arm.rig.type === 'TH' ? 0.32 : 0.14;
  let prefix = [];
  if (
    departure &&
    frameError(kin.forward(q0), kin.localGoal(departure, supportWorld, arm.supportEnd)).aligned
  ) {
    const leave = withdraw(arm, departure, supportWorld, q0, clearance);
    if (!leave.path) return leave;
    prefix = leave.path;
  }
  const start = prefix.at(-1) || q0;
  let blocker;
  function trySolution(q) {
    if (!frameError(kin.forward(q), goal).aligned) return null;
    if (arm.supportEnd === 'wrist') {
      // A small angular residual at a reverse-chain support is magnified
      // across the entire boom. Refine the actual free shoulder at the berth.
      const free = (q) => kin.mobileWorld(q, supportWorld, 'wrist').multiply(kin.base);
      const fit = frameError(free(q), targetWorld);
      if (!fit.aligned || (!exact && fit.metres > 0.0007)) {
        const refined = kin.solve(goal, q, { limit: 1, seeds: 0, precise: true })[0];
        if (
          refined &&
          angleDistance(q, refined) <= 3 &&
          frameError(free(refined), targetWorld).aligned
        )
          q = refined;
        else if (!fit.aligned) return null;
      }
    }
    const probe = arm.task.probe(q, q);
    if (probe) {
      blocker = probe;
      return null;
    }
    const retreat = withdraw(arm, targetWorld, supportWorld, q, clearance);
    if (!retreat.path) {
      blocker = retreat.blocker || blocker;
      return null;
    }
    const approach = retreat.path.pop();
    let route = armPath(arm, approach, via, start);
    // A saved camera exercise can start on the far side of the Tianhe wing
    // without the original outbound trail. Plan each side of the open bay
    // separately, then finish with the same axial approach to the native berth.
    if (
      !route.path &&
      exact?.every((angle) => Math.abs(angle) < 0.01) &&
      arm.rig.type === 'WT' &&
      arm.supportEnd === 'shoulder' &&
      arm.rig.poses.clear
    ) {
      const clear = arm.rig.poses.clear;
      const outbound = armPath(arm, clear, [], start);
      if (outbound.path) {
        const inbound = armPath(arm, approach, [], clear);
        if (inbound.path) route = { path: [...outbound.path, ...inbound.path] };
      }
    }
    if (!route.path) {
      blocker = route.blocker || blocker;
      return null;
    }
    return { path: [...prefix, ...route.path, ...retreat.path.reverse(), q] };
  }
  const authored = exact || preferred;
  if (authored) {
    const route = trySolution(authored);
    if (route) return route;
  }
  if (!exact)
    for (const q of kin.solve(goal, preferred || start, { limit: 6, seeds: 24 })) {
      if (authored && angleDistance(q, authored) < 0.02) continue;
      const route = trySolution(q);
      if (route) return route;
    }
  return { reason: blocker ? 'obstructed' : 'pose-unreachable', blocker };
}
