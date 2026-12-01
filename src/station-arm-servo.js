import { MathUtils, Quaternion, Vector3 } from 'three';
import { dampedStep } from './station-arm-kinematics.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';

const { clamp, degToRad, radToDeg } = MathUtils;
const position = (m) => new Vector3().setFromMatrixPosition(m).divideScalar(VIEW_UNITS_PER_METRE);
const rotation = (m) => new Quaternion().setFromRotationMatrix(m).normalize();
const reachWeight = 0.55;

function difference(p, q, target, attitude) {
  const d = attitude.clone().multiply(q.clone().invert()).normalize();
  if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w);
  const axis = new Vector3(d.x, d.y, d.z),
    len = axis.length();
  if (len > 1e-12) axis.multiplyScalar((2 * Math.atan2(len, d.w) * reachWeight) / len);
  return [...target.clone().sub(p).toArray(), ...axis.toArray()];
}
const norm2 = (a) => a.reduce((sum, x) => sum + x * x, 0);

// Resolved-rate control follows the actual optical centre. Only the current
// joint branch is used; holding a key never starts a distant IK solution.
export function servoStep(forward, joints, start, axes, seconds, fine = false) {
  const dt = clamp(seconds, 0, 0.12),
    scale = fine ? 0.2 : 1;
  const unit = (k) => (Number.isFinite(axes?.[k]) ? clamp(axes[k], -1, 1) : 0);
  const linear = new Vector3(unit('right'), unit('up'), -unit('forward')).clampLength(0, 1);
  const spin = new Vector3(unit('pitch'), unit('yaw'), -unit('roll')).clampLength(0, 1);
  if (!dt || (!linear.lengthSq() && !spin.lengthSq())) return { angles: start, moved: false };
  const initial = forward(start),
    p0 = position(initial),
    r0 = rotation(initial);
  const target = p0.clone().add(linear.applyQuaternion(r0).multiplyScalar(0.22 * dt * scale));
  const attitude = r0.clone(),
    turn = spin.length();
  if (turn)
    attitude.multiply(
      new Quaternion().setFromAxisAngle(spin.normalize(), degToRad(14) * dt * scale * turn)
    );
  const want = difference(p0, r0, target, attitude),
    size = norm2(want),
    eps = 0.035,
    rate = 35 * dt;
  let q = start.slice(),
    atLimit = false;
  for (let iteration = 0; iteration < 5; iteration++) {
    const here = forward(q),
      p = position(here),
      r = rotation(here);
    const error = difference(p, r, target, attitude);
    if (norm2(error) < size * 0.00001) break;
    const columns = joints.map((_, i) => {
      const next = q.slice();
      next[i] += eps;
      const frame = forward(next);
      return difference(p, r, position(frame), rotation(frame)).map((x) => x / degToRad(eps));
    });
    let delta = dampedStep(columns, error, 0.012);
    if (!delta) break;
    // Once a joint reaches a stop, solve again with its column removed so
    // a redundant seventh or fourteenth axis can take over.
    for (let round = 0; round < joints.length; round++) {
      let changed = false;
      for (let i = 0; i < joints.length; i++)
        if (
          columns[i].some(Boolean) &&
          ((q[i] <= joints[i].min + 1e-5 && delta[i] < 0) ||
            (q[i] >= joints[i].max - 1e-5 && delta[i] > 0))
        ) {
          columns[i].fill(0);
          changed = true;
          atLimit = true;
        }
      if (!changed) break;
      delta = dampedStep(columns, error, 0.012);
      if (!delta) break;
    }
    if (!delta) break;
    const next = q.map((v, i) => {
      const requested = v + radToDeg(delta[i]),
        joint = joints[i];
      if (requested < joint.min || requested > joint.max) atLimit = true;
      return clamp(
        requested,
        Math.max(joint.min, start[i] - rate),
        Math.min(joint.max, start[i] + rate)
      );
    });
    if (next.every((n, i) => Math.abs(n - q[i]) < 1e-7)) break;
    q = next;
  }
  const end = forward(q),
    got = difference(p0, r0, position(end), rotation(end));
  const fraction = got.reduce((sum, v, i) => sum + v * want[i], 0) / size;
  const drift = norm2(got.map((v, i) => v - fraction * want[i])) / size;
  if (fraction < 0.1 || drift > (0.22 * fraction + 0.015) ** 2)
    return { reason: atLimit ? 'joint-limit' : 'singular-pose', moved: false };
  return { angles: q, moved: true };
}
