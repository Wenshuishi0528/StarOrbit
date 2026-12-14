// Time and mass coefficients below are scenario assumptions for the learning
// workspace. No gravity term is applied to a freely orbiting manipulator.
import { MathUtils, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE as U } from './missions.js';

const { clamp, smootherstep } = MathUtils;
const xyz = (m) => new Vector3().setFromMatrixPosition(m).divideScalar(U);
const slope = (a, b) => (a * b > 0 ? (2 * a * b) / (a + b) : 0);

// Shape-preserving cubic interpolation keeps the angle between its adjacent
// solved knots, including when one bearing is up against a stop.
export function interpolate(points, fraction) {
  const x = clamp(fraction, 0, 1) * (points.length - 1),
    i = Math.min(points.length - 2, Math.floor(x)),
    u = x - i;
  const a = points[i],
    b = points[i + 1],
    prev = points[i - 1],
    next = points[i + 2];
  return a.map((v, j) => {
    const d = b[j] - v,
      m0 = prev ? slope(v - prev[j], d) : d,
      m1 = next ? slope(d, next[j] - b[j]) : d;
    return v + u * (m0 + u * (3 * d - 2 * m0 - m1 + u * (m0 + m1 - 2 * d)));
  });
}
export function trajectory({ out, path, into }, lift, chain, inverseGrip, spec) {
  let length = 0,
    last;
  for (const q of path) {
    const v = xyz(chain.forward(q).multiply(inverseGrip));
    if (last) length += v.distanceTo(last);
    last = v;
  }
  // Heavier devices use a slower profile. The display can accelerate this
  // clock independently; derivatives are always in simulation seconds.
  const seconds = Math.ceil(Math.max(74, length / (0.44 * 0.25)) * (1 + spec.mass / 135));
  function at(t, release = 0) {
    let q;
    if (t < 0.12) q = interpolate(out, (0.18 / lift) * (1 - smootherstep(t, 0, 0.09)));
    else if (t < 0.32) q = interpolate(out, smootherstep(t, 0.12, 0.32));
    else if (t < 0.76) q = interpolate(path, smootherstep(t, 0.32, 0.76));
    else if (t < 0.86) q = interpolate(into, (1 - 0.1 / lift) * smootherstep(t, 0.76, 0.86));
    else if (release > 0) q = interpolate(into, 1 - (0.26 / lift) * smootherstep(release, 0.25, 1));
    else q = interpolate(into, 1 - (0.1 / lift) * (1 - smootherstep(t, 0.86, 1)));
    return { q };
  }
  return { seconds, at };
}

// Lump each span's distributed inertia at its midpoint and each drive at
// its axis. Finite differences of world positions include the centripetal
// term. Backward propagation gives about-axis torques, not m*g*reach.
export function telemetry(move, chain, invGrip, spec) {
  const duration = move.seconds + 10,
    n = duration * 8,
    dt = duration / n,
    invDt2 = 1 / (dt * dt);
  // The second moments of these eight equal masses exactly reproduce those
  // of a uniform solid cuboid, including its rotational inertia.
  const samples = [];
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      for (const z of [-1, 1]) {
        const unit = 1 / (2 * Math.sqrt(3));
        samples.push(
          new Vector3(
            x * unit * spec.width,
            y * unit * spec.depth,
            (0.5 + z * unit) * spec.height
          ).multiplyScalar(U)
        );
      }
  const joints = chain.joints;
  const combined = joints.length > 7,
    indices = joints.map((_, i) => i + 1 + (i >= 7 ? 2 : 0));
  function sample(i) {
    const fraction = clamp((i * dt) / move.seconds, 0, 1),
      release = clamp((i * dt - move.seconds) / 10, 0, 1),
      { q } = move.at(fraction, release);
    const frames = chain.frames(q),
      points = frames.map(xyz);
    const tool = frames.at(-1).clone().multiply(invGrip);
    const load = samples.map((p) => p.clone().applyMatrix4(tool).divideScalar(U));
    return { frames, points, load, held: fraction >= 0.12 && release <= 0.25 };
  }
  const values = [],
    force = new Vector3(),
    moment = new Vector3(),
    a = new Vector3(),
    axis = new Vector3(),
    arm = new Vector3();
  let before = sample(-1),
    now = sample(0);
  const add = (left, mid, right, mass) => {
    a.copy(left)
      .add(right)
      .addScaledVector(mid, -2)
      .multiplyScalar(mass * invDt2);
    force.add(a);
    moment.add(arm.crossVectors(mid, a));
  };
  // One damped elastic mode excited by the base reaction (teaching model).
  const displacement = new Vector3(),
    velocity = new Vector3(),
    accel = new Vector3();
  const omega = 2 * Math.PI * 0.62,
    damping = 0.11;
  for (let i = 0; i <= n; i++) {
    const after = sample(i + 1);
    force.set(0, 0, 0);
    moment.set(0, 0, 0);
    if (now.held)
      for (let k = 0; k < samples.length; k++)
        add(before.load[k], now.load[k], after.load[k], spec.mass / samples.length);
    let torque = 0,
      span = now.points.length - 1;
    for (let j = joints.length - 1; j >= 0; j--) {
      const idx = indices[j],
        large = combined && j < 7;
      while (span > idx) {
        const mid = (s) => s.points[span].clone().lerp(s.points[span - 1], 0.5);
        const mass = (large ? 7 : 3.6) * now.points[span].distanceTo(now.points[span - 1]);
        add(mid(before), mid(now), mid(after), mass);
        span--;
      }
      add(before.points[idx], now.points[idx], after.points[idx], large ? 12 : 5);
      axis.copy(joints[j].axis).transformDirection(now.frames[idx]);
      torque = Math.max(
        torque,
        Math.abs(axis.dot(arm.crossVectors(now.points[idx], force).sub(moment)))
      );
    }
    for (let step = 0; step < 3; step++) {
      accel
        .copy(force)
        .multiplyScalar(-1 / 66000)
        .addScaledVector(velocity, -2 * damping * omega)
        .addScaledVector(displacement, -omega * omega);
      velocity.addScaledVector(accel, dt / 3);
      displacement.addScaledVector(velocity, dt / 3);
    }
    const speed = after.points.at(-1).distanceTo(before.points.at(-1)) / (2 * dt);
    values.push({ speed, torque, vibration: accel.length() });
    before = now;
    now = after;
  }
  return {
    // One second of the nominal move per row, independent of playback speed.
    profile: Array.from({ length: duration }, (_, second) => {
      const bucket = values.slice(second * 8, second * 8 + 8);
      return [
        Math.max(...bucket.map((p) => p.speed)),
        Math.max(...bucket.map((p) => p.torque)),
        Math.sqrt(bucket.reduce((s, p) => s + p.vibration ** 2, 0) / 8),
      ].map((x) => Number(x.toPrecision(6)));
    }),
    at: (t, release = 0) => {
      const x = (t * move.seconds + 10 * release) / dt,
        i = Math.min(n - 1, Math.floor(x)),
        u = x - i;
      const lerp = (k) => MathUtils.lerp(values[i][k], values[i + 1][k], u);
      return { speed: lerp('speed'), torque: lerp('torque'), vibration: lerp('vibration') };
    },
  };
}
