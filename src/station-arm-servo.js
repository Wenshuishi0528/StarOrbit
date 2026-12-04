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

function boundedCorrection(q, joints, bounds, jacobian, error, damping) {
  let columns = jacobian,
    delta = dampedStep(columns, error, damping),
    atLimit = false;
  // A joint at a speed or travel bound can still move back from that bound.
  // Recompute the correction on the remaining bearings for an outward request.
  for (let round = 0; delta && round < joints.length; round++) {
    let changed = false;
    for (let i = 0; i < joints.length; i++) {
      const outward =
        (q[i] <= bounds[i].lo + 1e-7 && delta[i] < 0) ||
        (q[i] >= bounds[i].hi - 1e-7 && delta[i] > 0);
      if (!outward || !columns[i].some(Boolean)) continue;
      if (columns === jacobian) columns = jacobian.slice();
      columns[i] = [0, 0, 0, 0, 0, 0];
      changed = true;
      if (q[i] <= joints[i].min + 1e-7 || q[i] >= joints[i].max - 1e-7) atLimit = true;
    }
    if (!changed) break;
    delta = dampedStep(columns, error, damping);
  }
  if (!delta) return null;
  // Scale all joint increments together up to the first bound. Independent
  // clipping changes the tool's direction near a singularity.
  const degrees = delta.map(radToDeg);
  let step = 1;
  for (let i = 0; i < degrees.length; i++) {
    const d = degrees[i];
    if (d !== 0) step = Math.min(step, ((d > 0 ? bounds[i].hi : bounds[i].lo) - q[i]) / d);
  }
  return {
    next: q.map((v, i) => clamp(v + step * degrees[i], bounds[i].lo, bounds[i].hi)),
    constrained: columns !== jacobian || step < 1,
    atLimit,
  };
}

// Resolved-rate control follows the selected tool centre (camera or boots).
// Only the current joint branch is used, including near a singularity.
export function servoStep(
  forward,
  joints,
  start,
  axes,
  seconds,
  fine = false,
  referenceBasis,
  columnsAt
) {
  const dt = clamp(seconds, 0, 0.12),
    scale = fine ? 0.2 : 1;
  const unit = (k) => (Number.isFinite(axes?.[k]) ? clamp(axes[k], -1, 1) : 0);
  // Optical coordinates look down -Z. The launch installation frame has its
  // longitudinal axis along +Y and +Z outward.
  const linear = referenceBasis
    ? new Vector3(unit('right'), unit('forward'), unit('up'))
    : new Vector3(unit('right'), unit('up'), -unit('forward'));
  const spin = referenceBasis
    ? new Vector3(unit('pitch'), unit('roll'), unit('yaw'))
    : new Vector3(unit('pitch'), unit('yaw'), -unit('roll'));
  linear.clampLength(0, 1);
  spin.clampLength(0, 1);
  if (!dt || (!linear.lengthSq() && !spin.lengthSq())) return { angles: start, moved: false };
  const initial = forward(start),
    p0 = position(initial),
    r0 = rotation(initial);
  const basis = referenceBasis || r0;
  const displacement = linear.applyQuaternion(basis).multiplyScalar(0.22 * dt * scale);
  const finalAttitude = r0.clone(),
    turn = spin.length();
  if (turn)
    finalAttitude.premultiply(
      new Quaternion().setFromAxisAngle(
        spin.normalize().applyQuaternion(basis),
        degToRad(14) * dt * scale * turn
      )
    );
  const want = difference(p0, r0, p0.clone().add(displacement), finalAttitude),
    size = norm2(want),
    eps = 0.035,
    rate = 35 * dt;
  const bounds = joints.map((joint, i) => ({
    lo: Math.max(joint.min, start[i] - rate),
    hi: Math.min(joint.max, start[i] + rate),
  }));
  let atLimit = false,
    fallback = null;
  // Prefer a slower motion on the requested axis over lateral drift. Small
  // gains keep a nearly straight arm steerable at the joint speed bound.
  for (let gain = 1; gain >= 1 / 32; gain *= 0.5) {
    const target = p0.clone().addScaledVector(displacement, gain),
      attitude = r0.clone().slerp(finalAttitude, gain);
    let q = start,
      here = initial,
      constrained = false;
    for (let iteration = 0; iteration < 5; iteration++) {
      const p = position(here),
        r = rotation(here),
        error = difference(p, r, target, attitude);
      if (norm2(error) < size * gain * gain * 0.00001) break;
      const columns =
        columnsAt?.(q, here, reachWeight) ||
        joints.map((_, i) => {
          const next = q.slice();
          next[i] += eps;
          const frame = forward(next);
          return difference(p, r, position(frame), rotation(frame)).map((x) => x / degToRad(eps));
        });
      // Damp the first step. For a residual on a weak axis reduce damping;
      // the same speed/travel bounds still apply to the *whole* correction.
      const correction = boundedCorrection(
        q,
        joints,
        bounds,
        columns,
        error,
        iteration ? 0.002 : 0.012
      );
      if (!correction) break;
      constrained ||= correction.constrained;
      atLimit ||= correction.atLimit;
      if (correction.next.every((n, i) => Math.abs(n - q[i]) < 1e-7)) break;
      q = correction.next;
      here = forward(q);
    }
    const got = difference(p0, r0, position(here), rotation(here));
    const fraction = got.reduce((sum, v, i) => sum + v * want[i], 0) / size;
    const drift = norm2(got.map((v, i) => v - fraction * want[i])) / size;
    // Measure error relative to actual progress. A fixed allowance proportional
    // to the full command would permit large sideways drift at low gain.
    if (fraction >= 0.025 && fraction <= 1.01 && drift <= (0.01 * fraction) ** 2) {
      fallback ||= q;
      if (drift <= (0.0035 * fraction) ** 2) return { angles: q, moved: true };
    }
    if (!constrained || q === start) break;
  }
  return fallback
    ? { angles: fallback, moved: true }
    : { reason: atLimit ? 'joint-limit' : 'singular-pose', moved: false };
}
