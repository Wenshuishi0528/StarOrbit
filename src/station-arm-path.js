import { Matrix4, Quaternion, Vector3 } from 'three';
import { angleDistance, frameError, jointLimitViolation } from './station-arm-kinematics.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';
// A Tianhe wrist can graze a locating pin for less than 0.2° of joint travel.
// Screen candidate branches cheaply, then verify each edge selected for motion.
export const ARM_SWEEP_DEGREES = 0.12;
const SEARCH_SWEEP_DEGREES = 1.2;
export function armPath(arm, goal, preferred = [], start = arm.task.angles) {
  const rig = arm.rig;
  if (jointLimitViolation(rig.joints, start) || jointLimitViolation(rig.joints, goal))
    return { reason: 'pose-unreachable' };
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
  const cache = new Map(),
    verified = new Set();
  let blocker = null;
  for (const route of options) {
    let previous = start,
      ok = true;
    const result = [];
    for (const q of route) {
      if (angleDistance(previous, q) < 0.012) continue;
      const key = previous.join(',') + '|' + q.join(',');
      if (!cache.has(key)) cache.set(key, arm.task.probe(previous, q, SEARCH_SWEEP_DEGREES));
      const hit = cache.get(key);
      if (hit) {
        blocker = hit;
        ok = false;
        break;
      }
      result.push(q.slice());
      previous = q;
    }
    if (ok) {
      let from = start;
      for (const q of result) {
        const key = from.join(',') + '|' + q.join(',');
        if (!verified.has(key)) {
          const hit = arm.task.probe(from, q);
          if (hit) {
            cache.set(key, hit);
            blocker = hit;
            ok = false;
            break;
          }
          verified.add(key);
        }
        from = q;
      }
      if (ok) return { path: result };
    }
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

// Connect a free pose to one of the verified stand-off poses. The two trees
// only retain edges that pass the same joint sweep used during motion.
function connectApproaches(arm, start, goals) {
  if (!goals.length) return null;
  const startTree = [{ q: start }],
    goalTree = goals.map((g) => ({ q: g.q, finish: g.finish }));
  let seed = 191;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = (nodes) => nodes[Math.floor(random() * nodes.length)];
  function verifyBranch(tree, node) {
    const edges = [];
    for (; node.parent && !node.verified; node = node.parent) edges.push(node);
    for (const child of edges.reverse()) {
      if (arm.task.probe(child.parent.q, child.q)) {
        // Every descendant inherits this blocked edge. Keep the other
        // branches available for a connection around the obstacle.
        const blocked = new Set([child]);
        for (const entry of tree) if (blocked.has(entry.parent)) blocked.add(entry);
        for (let i = tree.length - 1; i >= 0; i--) if (blocked.has(tree[i])) tree.splice(i, 1);
        return false;
      }
      child.verified = true;
    }
    return true;
  }
  function extend(tree, target) {
    let nearest = tree[0],
      best = Infinity;
    for (const node of tree) {
      const distance = node.q.reduce((sum, v, i) => sum + (v - target[i]) ** 2, 0);
      if (distance < best) {
        best = distance;
        nearest = node;
      }
    }
    const gap = angleDistance(nearest.q, target);
    if (gap < 0.001) return nearest;
    const t = Math.min(1, 34 / gap);
    const q = nearest.q.map((v, j) => v + (target[j] - v) * t);
    if (arm.task.probe(nearest.q, q, SEARCH_SWEEP_DEGREES)) return null;
    const node = { q, parent: nearest, finish: nearest.finish };
    tree.push(node);
    return node;
  }
  function trace(node) {
    const result = [];
    for (; node; node = node.parent) result.push(node.q);
    return result;
  }
  for (let i = 0; i < 80; i++) {
    const a = i % 2 ? startTree : goalTree,
      b = i % 2 ? goalTree : startTree;
    const bias = random(),
      centre = pick(a).q;
    const sample =
      bias < 0.15
        ? pick(b).q
        : arm.rig.joints.map((joint, j) =>
            bias > 0.85
              ? joint.min + random() * (joint.max - joint.min)
              : Math.max(
                  joint.min,
                  Math.min(joint.max, centre[j] + (random() - 0.5) * (bias < 0.5 ? 80 : 220))
                )
          );
    const one = extend(a, sample);
    if (!one) continue;
    let two;
    for (let j = 0; j < 12; j++) {
      two = extend(b, one.q);
      if (!two || angleDistance(two.q, one.q) < 0.001) break;
    }
    if (!two || angleDistance(two.q, one.q) >= 0.001) continue;
    if (!verifyBranch(a, one) || !verifyBranch(b, two)) continue;
    const first = i % 2 ? one : two,
      last = i % 2 ? two : one;
    const route = [...trace(first).reverse(), ...trace(last).slice(1)];
    for (let lo = 0; lo + 2 < route.length; lo++)
      for (let hi = route.length - 1; hi > lo + 1; hi--)
        if (
          !arm.task.probe(route[lo], route[hi], SEARCH_SWEEP_DEGREES) &&
          !arm.task.probe(route[lo], route[hi])
        ) {
          route.splice(lo + 1, hi - lo - 1);
          break;
        }
    return [...route.slice(1), ...last.finish];
  }
  return null;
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
  { preferred, via = [], departure, exact, initial = arm.task.angles, explore = false } = {}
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
  const approaches = [];
  let blocker;
  function trySolution(q) {
    if (jointLimitViolation(arm.rig.joints, q)) return null;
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
      if (
        explore &&
        approaches.length < 6 &&
        approaches.every((a) => angleDistance(a.q, approach) > 4)
      )
        approaches.push({ q: approach, finish: [...retreat.path.reverse(), q] });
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
  if (explore && !exact) {
    // IK at the face alone can miss a different elbow branch that allows a
    // straight insertion. Seed from the outer end of the approach as well.
    const standOff = targetWorld
      .clone()
      .multiply(new Matrix4().makeTranslation(0, 0, clearance * VIEW_UNITS_PER_METRE));
    const outerGoal = kin.localGoal(standOff, supportWorld, arm.supportEnd);
    for (const outer of kin.solve(outerGoal, start, { limit: 9, seeds: 36 })) {
      if (arm.task.probe(outer, outer)) continue;
      const seated = kin.solve(goal, outer, { limit: 1, seeds: 0, precise: true })[0];
      if (!seated) continue;
      const route = trySolution(seated);
      if (route) return route;
    }
    const route = connectApproaches(arm, start, approaches);
    if (route) return { path: [...prefix, ...route] };
  }
  return { reason: blocker ? 'obstructed' : 'pose-unreachable', blocker };
}
