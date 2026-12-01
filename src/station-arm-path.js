import { Matrix4, Vector3 } from 'three';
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
export function reachFrame(
  arm,
  targetWorld,
  supportWorld,
  { preferred, via = [], departure, exact } = {}
) {
  const support = new Vector3().setFromMatrixPosition(supportWorld),
    wanted = new Vector3().setFromMatrixPosition(targetWorld);
  if (wanted.distanceTo(support) > (arm.rig.type === 'TH' ? 10.75 : 5.85) * VIEW_UNITS_PER_METRE)
    return { reason: 'out-of-reach' };
  const q0 = arm.task.angles,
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
    const route = armPath(arm, approach, via, start);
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
