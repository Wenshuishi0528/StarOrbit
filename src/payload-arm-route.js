// Cartesian contact legs are solved against the same 7/14 physical bearings
// used by the station trainer. Never blend two unrelated IK branches.
import { Matrix4, MathUtils, Quaternion, Vector3 } from 'three';
import { angleDistance, dampedStep } from './station-arm-kinematics.js';
import { combinedKinematics } from './station-arm-pair.js';
import { VIEW_UNITS_PER_METRE as U } from './missions.js';

const { clamp, degToRad, radToDeg } = MathUtils;
const xyz = (m) => new Vector3().setFromMatrixPosition(m);
export function mountChain(large, small, coupler, support) {
  const pair = large ? combinedKinematics(large, small, coupler, support) : null;
  const joints = large ? [...large.rig.joints, ...small.rig.joints] : small.rig.joints;
  const base = (large || small).kin.mobileWorld(null, support, 'shoulder');
  const forward = (q) => (pair ? pair.forward(q) : base.clone().multiply(small.kin.forward(q)));
  function frames(q) {
    const result = [support];
    let mobile = base;
    if (large) {
      const points = large.kin.points(q.slice(0, 7));
      for (const frame of points) result.push(frame.premultiply(mobile));
      const wrist = points.at(-1).clone().multiply(coupler.smallFromLarge);
      result.push(wrist);
      mobile = small.kin.mobileWorld(null, wrist, 'shoulder');
    }
    for (const frame of small.kin.points(q.slice(-7))) result.push(frame.premultiply(mobile));
    return result;
  }
  function solve(target, start) {
    let q = start.slice();
    const weight = 0.8 * U,
      desired = xyz(target),
      orientation = new Quaternion().setFromRotationMatrix(target).normalize();
    const v = new Vector3(),
      rot = new Quaternion();
    let last = Infinity,
      stall = 0;
    for (let step = 0; step < 52; step++) {
      const m = forward(q),
        p = xyz(m),
        dp = desired.clone().sub(p);
      rot.setFromRotationMatrix(m).invert().premultiply(orientation).normalize();
      const sign = rot.w < 0 ? -1 : 1;
      v.set(rot.x * sign, rot.y * sign, rot.z * sign);
      const angle = 2 * Math.atan2(v.length(), Math.abs(rot.w));
      if (dp.length() < 0.000005 * U && angle < 0.00001) return q;
      v.setLength(angle * weight);
      const error = [dp.x, dp.y, dp.z, v.x, v.y, v.z],
        cost = dp.lengthSq() + v.lengthSq();
      stall = cost >= last * 0.999995 ? stall + 1 : 0;
      if (stall > 6) break;
      last = cost;
      const cols = pair
        ? pair.jacobian(q, p, weight)
        : small.kin.jacobian(q, support, 'shoulder', p, weight);
      let d;
      // A saturated bearing cannot contribute further in that direction.
      // Refactor the six-axis system with the remaining bearings instead.
      for (let iter = 0; iter < joints.length; iter++) {
        d = dampedStep(cols, error, cost > 1 ? 0.35 : 0.04);
        if (!d) return null;
        let blocked = false;
        joints.forEach(({ min, max }, i) => {
          if ((q[i] <= min + 1e-9 && d[i] < -1e-10) || (q[i] >= max - 1e-9 && d[i] > 1e-10)) {
            cols[i].fill(0);
            blocked = true;
          }
        });
        if (!blocked) break;
      }
      const scale = Math.min(1, degToRad(10) / Math.max(0.0001, ...d.map(Math.abs)));
      q = q.map((x, i) => clamp(x + radToDeg(scale * d[i]), joints[i].min, joints[i].max));
    }
    return null;
  }
  return { solve, forward, joints, frames, base, support };
}

export const lifted = (m, z) => m.clone().multiply(new Matrix4().makeTranslation(0, 0, U * z));
export function approach(chain, goal, start, check, height = 0.8) {
  const n = 12,
    path = [];
  let q = chain.solve(lifted(goal, height), start);
  if (!q) return null;
  for (let i = n; i >= 0; i--) {
    const next = i === n ? q : chain.solve(lifted(goal, (height * i) / n), q);
    if (!next || angleDistance(q, next) > 14 || check(next).gap < 0.001) return null;
    path.push(next);
    q = next;
  }
  return path;
}

// Short joint-space seeds near the pickup, not animation keyframes. Each one
// still has to solve the full requested pose, payload height and current rig.
const top = [-99, -50, 1, 40, 96, -83, -81, -70, -97, -74, 127, 8, 61, -68];
const underside = [-73, 45, -5, -5, -16, 21, -29, 29, -3, 22, 55, 37, -42, -9];
const longReach = [-165, 100, -21, 155, 33, -2, -8, -59, 74, -5, -127, -3, -88, 8];
const guides = {
  MT_FLAG: [
    top,
    underside,
    [22, 86, -92, 5, -19, 31, 113, -71, -23, -66, 127, 129, 100, 95],
    [-17, -21, -94, -45, -90, -54, 82, 43, -36, -11, -52, 83, -13, -151],
    [-99, -15, 15, 20, 127, -26, 34, -165, -96, 69, 127, 9, 69, -44],
    [110, 72, -42, 57, 89, 26, 77, 165, -89, 102, -75, 82, 25, 156],
    [-63, -37, -24, 74, 14, 21, -25, 25, 27, 30, -39, -71, 100, 71],
  ],
  TH_BARREL: [longReach, [145, 62, 4, -155, -43, -100, -52, -109, 8, -33, -127, 35, -100, -43]],
  WT_NODE_FLANK: [
    [-165, 67, 39, 53, -12, -86, 69, 0, 12, -29, 127, -44, -71, -61],
    [-163, 87, -102, -101, 100, 9, 113, 16, 2, -16, -127, 70, 100, 6],
    [-8, 61, 136, -155, 107, 5, 117, 64, -63, -29, -55, -23, 22, -66],
  ],
};
export const lift = 0.8;
const norm = (m) => new Vector3(0, 0, 1).transformDirection(m);
const rot = (m) => new Quaternion().setFromRotationMatrix(m).normalize();
function waypoints(a, b, station) {
  const inv = station.clone().invert(),
    p = xyz(a).applyMatrix4(inv).divideScalar(U),
    q = xyz(b).applyMatrix4(inv).divideScalar(U);
  const na = norm(a).transformDirection(inv),
    nb = norm(b).transformDirection(inv);
  const v = [p];
  const horizontal = Math.abs(na.z) < 0.6,
    side = Math.abs(nb.z) < 0.6;
  if (na.dot(nb) < 0.88 || p.y * q.y < 0) {
    const sa = horizontal ? (nb.z < -0.1 ? -1 : 1) : Math.sign(na.z),
      sb = side ? sa : Math.sign(nb.z);
    if (sa !== sb) {
      v.push(new Vector3(3.9, p.y, sa * 3.22), new Vector3(3.9, q.y, sb * 3.22));
    } else if (horizontal || side) {
      if (horizontal) v.push(new Vector3(na.x > 0 ? 3.94 : -3.55, p.y, sa * 3.22));
      if (side) v.push(new Vector3(nb.x > 0 ? 3.94 : -3.55, q.y, sb * 3.22));
    } else if (p.y * q.y < 0) v.push(new Vector3(1.8, 0, sa * 3.98));
  }
  v.push(q);
  const route = [];
  // Round each corner while keeping the load outside the two open platforms.
  const add = (m) => route.push(m.clone().multiplyScalar(U).applyMatrix4(station));
  add(p);
  for (let i = 1; i < v.length - 1; i++) {
    const prev = v[i - 1],
      corner = v[i],
      next = v[i + 1];
    const entry = corner.clone().lerp(prev, Math.min(0.32, 0.72 / (prev.distanceTo(corner) || 1)));
    const exit = corner.clone().lerp(next, Math.min(0.32, 0.72 / (next.distanceTo(corner) || 1)));
    for (let k = 0; k <= 6; k++) {
      const u = k / 6;
      add(
        entry
          .clone()
          .multiplyScalar((1 - u) ** 2)
          .addScaledVector(corner, 2 * u * (1 - u))
          .addScaledVector(exit, u * u)
      );
    }
  }
  add(q);
  return route;
}
export function corridor(start, end, station, grip) {
  const a = lifted(start, lift),
    b = lifted(end, lift);
  const route = waypoints(a, b, station),
    lengths = route.slice(1).map((v, i) => v.distanceTo(route[i]));
  const total = lengths.reduce((a, b) => a + b, 0),
    r0 = rot(a),
    r1 = rot(b);
  let via;
  if (norm(a).dot(norm(b)) < -0.995) {
    const normal = norm(a).transformDirection(station.clone().invert());
    const outer = (
      Math.abs(normal.x) > 0.8 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0)
    ).transformDirection(station);
    via = new Quaternion().setFromUnitVectors(norm(a), outer).multiply(r0);
  }
  const n = Math.ceil(Math.max(12, total / (0.135 * U), r0.angleTo(r1) / 0.052));
  const path = [];
  let i = 0,
    s = 0;
  for (let k = 0; k <= n; k++) {
    const t = k / n,
      d = total * t;
    while (i < lengths.length - 1 && d > s + lengths[i]) s += lengths[i++];
    const point = route[i].clone().lerp(route[i + 1], clamp((d - s) / (lengths[i] || 1), 0, 1));
    path.push(
      new Matrix4()
        .makeRotationFromQuaternion(
          via
            ? t < 0.5
              ? r0.clone().slerp(via, 2 * t)
              : via.clone().slerp(r1, 2 * t - 1)
            : r0.clone().slerp(r1, t)
        )
        .setPosition(point)
        .multiply(grip)
    );
  }
  return path;
}
export function follow(chain, start, end, goals, seed, check) {
  const out = approach(chain, start, seed, check, lift);
  if (!out) return null;
  let q = out[0];
  const path = [q];
  for (let i = 1; i < goals.length; i++) {
    const next = chain.solve(goals[i], q);
    if (!next || angleDistance(q, next) > 13 || check(next).gap < 0.001) return null;
    path.push(next);
    q = next;
  }
  const into = approach(chain, end, q, check, lift);
  if (!into) return null;
  return { out: out.reverse(), path, into };
}
export function guidePoses(name) {
  return guides[name] || [];
}
