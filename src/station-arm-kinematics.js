import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';

const { degToRad, radToDeg, clamp } = MathUtils;
const ones = new Vector3(1, 1, 1),
  primes = [2, 3, 5, 7, 11, 13, 17];
export const angleDistance = (a, b) => Math.max(...a.map((n, i) => Math.abs(n - b[i])));
export const zeroAngles = () => Array(7).fill(0);
export function relativeFrame(parent, child) {
  parent.updateWorldMatrix(true, false);
  child.updateWorldMatrix(true, false);
  return parent.matrixWorld.clone().invert().multiply(child.matrixWorld);
}
const shift = new Vector3(),
  currentRotation = new Quaternion(),
  targetRotation = new Quaternion();
export function frameError(first, second) {
  const metres =
    shift.setFromMatrixPosition(first).distanceTo(new Vector3().setFromMatrixPosition(second)) /
    VIEW_UNITS_PER_METRE;
  const degrees = radToDeg(
    currentRotation
      .setFromRotationMatrix(first)
      .normalize()
      .angleTo(targetRotation.setFromRotationMatrix(second).normalize())
  );
  return { metres, degrees, aligned: metres < 0.002 && degrees < 0.25 };
}
function halton(index, base) {
  let f = 1,
    r = 0;
  while (index > 0) {
    f /= base;
    r += f * (index % base);
    index = Math.floor(index / base);
  }
  return r;
}

// Solve (J Jᵀ + λ² I)y = e. The damping keeps the local correction finite
// when a folded or extended arm loses an instantaneous degree of freedom.
export function dampedStep(columns, error, damping) {
  const n = 6;
  const m = error.map((v, i) => [
    ...error.map((_, j) =>
      columns.reduce((s, col) => s + col[i] * col[j], i === j ? damping * damping : 0)
    ),
    v,
  ]);
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(m[k][i]) > Math.abs(m[pivot][i])) pivot = k;
    [m[i], m[pivot]] = [m[pivot], m[i]];
    const d = m[i][i];
    if (Math.abs(d) < 1e-12) return null;
    for (let j = i; j <= n; j++) m[i][j] /= d;
    for (let k = 0; k < n; k++)
      if (k !== i) {
        const v = m[k][i];
        for (let j = i; j <= n; j++) m[k][j] -= v * m[i][j];
      }
  }
  return columns.map((col) => col.reduce((s, v, j) => s + v * m[j][n], 0));
}
export function createArmKinematics(rig) {
  const { joints, mobile, tip, baseTip } = rig;
  const base = relativeFrame(mobile, baseTip),
    end = relativeFrame(joints[6].node, tip);
  const local = joints.map(({ node }, i) => relativeFrame(i ? joints[i - 1].node : mobile, node));
  const offsets = local.map((m) => new Vector3().setFromMatrixPosition(m));
  const chain = new Matrix4(),
    tempM = new Matrix4(),
    rot = new Quaternion(),
    spin = new Quaternion();
  const frames = joints.map(() => new Matrix4()),
    axis = new Vector3(),
    point = new Vector3(),
    tipPoint = new Vector3(),
    gap = new Vector3(),
    desired = new Vector3(),
    turn = new Quaternion(),
    destinationRotation = new Quaternion(),
    v = new Vector3();
  const weights = VIEW_UNITS_PER_METRE * 0.7;
  function forward(angles, out = new Matrix4()) {
    chain.identity();
    joints.forEach((j, i) => {
      rot.copy(j.rest).multiply(spin.setFromAxisAngle(j.axis, degToRad(angles[i])));
      chain.multiply(tempM.compose(offsets[i], rot, ones));
      frames[i].copy(chain);
    });
    return out.copy(chain).multiply(end);
  }
  const fk = new Matrix4();
  function solve(goal, start, { limit = 6, seeds = 32 } = {}) {
    desired.setFromMatrixPosition(goal);
    destinationRotation.setFromRotationMatrix(goal);
    const candidates = [
      start,
      zeroAngles(),
      ...Object.values(rig.poses).filter((q) => Array.isArray(q) && q.length === 7),
    ];
    for (let k = 1; k <= seeds; k++)
      candidates.push(joints.map((j, i) => j.min + (j.max - j.min) * halton(k, primes[i])));
    const solutions = [];
    for (const seed of candidates) {
      let q = seed.slice(),
        last = Infinity,
        stalled = 0;
      for (let k = 0; k < 70; k++) {
        forward(q, fk);
        tipPoint.setFromMatrixPosition(fk);
        gap.copy(desired).sub(tipPoint);
        turn.setFromRotationMatrix(fk).invert().premultiply(destinationRotation).normalize();
        const sign = turn.w < 0 ? -1 : 1;
        v.set(turn.x * sign, turn.y * sign, turn.z * sign);
        const a = 2 * Math.atan2(v.length(), Math.abs(turn.w));
        if (gap.length() < 0.003 && a < 0.0015) {
          if (solutions.every((other) => angleDistance(q, other) > 1.5)) solutions.push(q);
          break;
        }
        if (a > 1e-10) v.setLength(a * weights);
        const cost = gap.lengthSq() + v.lengthSq();
        stalled = cost >= last * 0.99999 ? stalled + 1 : 0;
        if (stalled > 8) break;
        last = cost;
        const columns = joints.map((j, i) => {
          axis.copy(j.axis).transformDirection(frames[i]);
          point.setFromMatrixPosition(frames[i]).sub(tipPoint).cross(axis);
          return [point.x, point.y, point.z, axis.x * weights, axis.y * weights, axis.z * weights];
        });
        const d = dampedStep(
          columns,
          [gap.x, gap.y, gap.z, v.x, v.y, v.z],
          cost > 0.4 ? 0.32 : 0.065
        );
        if (!d) break;
        const speed = Math.min(1, degToRad(14) / Math.max(1e-8, ...d.map(Math.abs)));
        q = q.map((n, i) => clamp(n + radToDeg(d[i] * speed), joints[i].min, joints[i].max));
      }
      if (solutions.length >= limit) break;
    }
    return solutions.sort((a, b) => angleDistance(a, start) - angleDistance(b, start));
  }
  // If the wrist is supporting the arm the original shoulder is free. The
  // same native seven links can be solved in reverse without reversing bones.
  function localGoal(workWorld, supportWorld, supportEnd) {
    return supportEnd === 'wrist'
      ? base.clone().multiply(workWorld.clone().invert()).multiply(supportWorld)
      : base.clone().multiply(supportWorld.clone().invert()).multiply(workWorld);
  }
  function mobileWorld(angles, supportWorld, supportEnd) {
    return supportWorld
      .clone()
      .multiply((supportEnd === 'wrist' ? forward(angles) : base.clone()).invert());
  }
  function points(q) {
    const tip = forward(q);
    return [...frames.map((n) => n.clone()), tip];
  }
  return { base, forward, points, solve, localGoal, mobileWorld };
}
