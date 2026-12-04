import { Matrix4, MathUtils, Quaternion, Vector3 } from 'three';
import {
  angleDistance,
  dampedStep,
  frameError,
  jointLimitViolation,
} from './station-arm-kinematics.js';

function chain(arm, q, support) {
  const mobile = arm.kin.mobileWorld(q, support, arm.supportEnd);
  return mobile.multiply(arm.supportEnd === 'shoulder' ? arm.kin.forward(q) : arm.kin.base);
}
function orientationDelta(from, to) {
  const q = new Quaternion()
    .setFromRotationMatrix(from)
    .invert()
    .premultiply(new Quaternion().setFromRotationMatrix(to))
    .normalize();
  const v = new Vector3(q.x, q.y, q.z).multiplyScalar(q.w < 0 ? -1 : 1);
  const angle = 2 * Math.atan2(v.length(), Math.abs(q.w));
  if (angle > 1e-8) v.setLength(angle);
  return v;
}
const xyz = (m) => new Vector3().setFromMatrixPosition(m);
export function combinedKinematics(large, small, coupler, supportMatrix) {
  const joints = [...large.rig.joints, ...small.rig.joints];
  function forward(q) {
    const shoulder = chain(large, q.slice(0, 7), supportMatrix).multiply(coupler.smallFromLarge);
    return chain(small, q.slice(7), shoulder);
  }
  const weight = 4;
  function jacobian(q, toolPoint, angularWeight, linearScale = 1) {
    const big = q.slice(0, 7),
      little = q.slice(7);
    const wrist = chain(large, big, supportMatrix).multiply(coupler.smallFromLarge);
    return [
      ...large.kin.jacobian(
        big,
        supportMatrix,
        large.supportEnd,
        toolPoint,
        angularWeight,
        linearScale
      ),
      ...small.kin.jacobian(little, wrist, small.supportEnd, toolPoint, angularWeight, linearScale),
    ];
  }
  function solve(target, start, limit = 7) {
    const seeds = [
      start,
      [...large.task.angles, ...small.rig.poses.transit],
      [...large.rig.poses.transit, ...small.task.angles],
      Array(14).fill(0),
    ];
    let salt = 15643;
    for (let k = 0; k < 32; k++)
      seeds.push(
        joints.map((j, i) => {
          salt = (Math.imul(salt, 1664525) + 1013904223) >>> 0;
          const r = salt / 4294967296;
          return k < 14
            ? MathUtils.clamp(start[i] + (r - 0.5) * 155, j.min, j.max)
            : j.min + r * (j.max - j.min);
        })
      );
    const best = [];
    for (const seed of seeds) {
      if (jointLimitViolation(joints, seed)) continue;
      let q = seed.slice(),
        last = Infinity,
        stalled = 0;
      for (let k = 0; k < 65; k++) {
        const at = forward(q),
          p = xyz(at),
          dp = xyz(target).sub(p),
          dr = orientationDelta(at, target);
        if (dp.length() < 0.003 && dr.length() < 0.0015) {
          if (best.every((s) => angleDistance(s, q) > 2)) best.push(q);
          break;
        }
        const err = [...dp.toArray(), ...dr.multiplyScalar(weight).toArray()],
          cost = err.reduce((n, x) => n + x * x, 0);
        stalled = cost >= last * 0.99998 ? stalled + 1 : 0;
        if (stalled > 7) break;
        last = cost;
        const cols = jacobian(q, p, weight);
        const d = dampedStep(cols, err, cost > 5 ? 0.48 : 0.1);
        if (!d) break;
        const speed = Math.min(1, MathUtils.degToRad(10) / Math.max(1e-7, ...d.map(Math.abs)));
        q = q.map((v, i) =>
          MathUtils.clamp(v + MathUtils.radToDeg(d[i] * speed), joints[i].min, joints[i].max)
        );
      }
      if (best.length >= limit) break;
    }
    return best.sort((a, b) => angleDistance(a, start) - angleDistance(b, start));
  }
  return { forward, solve, jacobian };
}
export function pairedSweep(large, small, from, to, commit = false, step = 1.2, checkRider) {
  for (const q of [from, to]) {
    if (q?.length !== 14) return large.rig.joints[0].node;
    const limit =
      jointLimitViolation(large.rig.joints, q.slice(0, 7)) ||
      jointLimitViolation(small.rig.joints, q.slice(7));
    if (limit) return limit.node;
  }
  const initial = [...large.task.angles, ...small.task.angles],
    n = Math.max(1, Math.ceil(angleDistance(from, to) / step));
  let last = from,
    hit = null;
  const set = (q) => {
    large.task.applyCoordinatedPose(q.slice(0, 7));
    small.task.applyCoordinatedPose(q.slice(7));
  };
  for (let k = 1; k <= n; k++) {
    const q = from.map((x, i) => x + ((to[i] - x) * k) / n);
    set(q);
    hit = large.task.obstruction() || checkRider?.(k, n) || null;
    if (hit) break;
    last = q;
  }
  // The final accepted sample has already placed both articulated rigs.
  if (!commit || (hit && checkRider)) set(initial);
  else if (hit) set(last);
  return hit;
}
export function pairRoute(large, small, kin, target, goalHint, authored) {
  const start = [...large.task.angles, ...small.task.angles];
  if (frameError(kin.forward(start), target).aligned) return { path: [] };
  if (
    Array.isArray(authored) &&
    authored.length &&
    authored.every((q) => Array.isArray(q) && q.length === 14 && q.every(Number.isFinite))
  ) {
    const last = kin.forward(authored.at(-1)),
      error = frameError(last, target);
    let guide = authored;
    // A small change to a physical support shifts every tool waypoint. Refit
    // the taught path in Cartesian space and collision-check the new poses.
    if (!error.aligned && error.metres <= 0.25 && error.degrees <= 5) {
      const correction = target.clone().multiply(last.invert());
      guide = authored.map((q) => kin.solve(correction.clone().multiply(kin.forward(q)), q, 1)[0]);
    }
    if (guide.every(Boolean) && frameError(kin.forward(guide.at(-1)), target).aligned) {
      const path = [];
      let previous = start;
      for (const q of guide) {
        if (angleDistance(previous, q) < 0.008) continue;
        if (pairedSweep(large, small, previous, q)) break;
        path.push(q.slice());
        previous = q;
      }
      if (frameError(kin.forward(previous), target).aligned) return { path };
    }
  }
  const pre = target.clone().multiply(new Matrix4().makeTranslation(0, 0, 0.7));
  let blocker;
  const approaches = kin.solve(pre, start);
  for (const q of approaches) {
    const hit = pairedSweep(large, small, q, q);
    if (hit) {
      blocker = hit;
      continue;
    }
    const end = kin.solve(target, q, 1)[0];
    if (!end) continue;
    const close = pairedSweep(large, small, q, end);
    if (close) {
      blocker = close;
      continue;
    }
    const helpers = [[q]];
    if (goalHint) helpers.push([goalHint, q]);
    for (const ratio of [0.33, 0.65]) {
      const mid = start.map((v, i) => v + (q[i] - v) * ratio);
      for (const off of [-45, 45, -85, 85]) {
        const m = mid.slice();
        m[0] = MathUtils.clamp(m[0] + off, large.rig.joints[0].min, large.rig.joints[0].max);
        helpers.push([m, q]);
      }
    }
    for (const trial of helpers) {
      let from = start;
      const clear = trial.every((point) => {
        const blocked = pairedSweep(large, small, from, point);
        from = point;
        if (blocked) blocker = blocked;
        return !blocked;
      });
      if (clear) return { path: [...trial, end] };
    }
  }
  return { reason: blocker ? 'obstructed' : 'pose-unreachable', blocker };
}
