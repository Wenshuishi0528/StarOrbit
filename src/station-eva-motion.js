import { MathUtils, Quaternion, Vector3 } from 'three';

const up = new Vector3(0, 1, 0);
const directions = [new Vector3(1, 0, 0), up, new Vector3(0, 0, 1)];
const zero = new Vector3();
const bodies = [
  ['boots', 0.29, 0.22],
  ['body', 0.89, 0.34],
  ['helmet', 1.47, 0.29],
];
const hatchStandoff = 0.72,
  footStandoff = 0.64;
const maxSpeed = 0.64,
  acceleration = 0.42,
  brakePower = 0.67;
const maxSpin = 0.65,
  spinPower = 0.68,
  attitudeRate = 0.68;
const ok = () => ({ ok: true, reason: null });
const failed = (reason) => ({ ok: false, reason });
const limit = (n) => (Number.isFinite(n) ? MathUtils.clamp(n, -1, 1) : 0);
const copyPose = (p, q) => ({ p: p.clone(), q: q.clone() });
function framePose(matrix, height = 0) {
  if (!matrix?.isMatrix4 || !matrix.elements.every(Number.isFinite)) return null;
  const p = new Vector3(),
    q = new Quaternion();
  matrix.decompose(p, q, new Vector3());
  return { p: p.addScaledVector(up.clone().applyQuaternion(q), height), q: q.normalize() };
}
function toward(value, goal, step) {
  const change = goal.clone().sub(value);
  if (change.length() <= step) return value.copy(goal);
  return value.addScaledVector(change.normalize(), step);
}

// Inputs and collision sweeps are in metres in the host core's frame. The
// model origin is between the boot soles, +Y towards the head and +Z forward.
export function createEvaMotion({ hatchFrame, footFrame = () => null, sweep = () => null }) {
  const cabin = () => framePose(hatchFrame(), -1.83);
  const outside = () => framePose(hatchFrame(), hatchStandoff);
  const start = cabin() || { p: new Vector3(), q: new Quaternion() };
  const position = start.p,
    quaternion = start.q,
    velocity = new Vector3(),
    angularVelocity = new Vector3();
  let mode = 'inside',
    reason = null,
    pack = 0,
    packTarget = 0,
    thrusters = 0,
    braking = false;
  let route = [],
    trail = [],
    nearFoot = false,
    lockRequested = false,
    departing = false,
    returnFromFoot = false,
    previousFoot = null;
  const current = () => copyPose(position, quaternion);

  function collision(from, to, passage = null) {
    let nearest = null;
    const a = up.clone().applyQuaternion(from.q),
      b = up.clone().applyQuaternion(to.q);
    for (const [part, height, r] of bodies) {
      const first = from.p.clone().addScaledVector(a, height),
        last = to.p.clone().addScaledVector(b, height);
      const hit = sweep(first, last, r + (part === 'body' ? 0.065 * pack : 0), {
        passage,
        part,
        mode,
      });
      if (hit && Number.isFinite(hit.fraction)) {
        const fraction = MathUtils.clamp(hit.fraction, 0, 1);
        if (!nearest || fraction < nearest.fraction)
          nearest = { fraction, normal: hit.normal, part };
      }
    }
    return nearest;
  }
  function advance(to, passage = null) {
    const before = current(),
      hit = collision(before, to, passage);
    const fraction = hit ? Math.max(0, hit.fraction - 0.012) : 1;
    position.lerp(to.p, fraction);
    quaternion.slerp(to.q, fraction).normalize();
    if (hit) {
      const normal = hit.normal?.isVector3 ? hit.normal : null;
      if (normal && velocity.dot(normal) < 0)
        velocity.addScaledVector(normal, -velocity.dot(normal));
      else if (!normal) velocity.setScalar(0);
      angularVelocity.setScalar(0);
    }
    return hit;
  }
  function logTrail(force = false) {
    const last = trail.at(-1);
    if (
      !last ||
      position.distanceTo(last.p) > 0.16 ||
      quaternion.angleTo(last.q) > 0.13 ||
      (force && position.distanceTo(last.p) > 0.002)
    )
      trail.push(current());
  }
  function bodyPath(from, to) {
    // The sweep API handles complete segments. Subdivide rotations as well:
    // the top of the helmet follows an arc as the astronaut turns in place.
    const count = Math.max(1, Math.ceil(from.q.angleTo(to.q) / 0.18));
    let previous = from;
    for (let i = 1; i <= count; i++) {
      const t = i / count,
        next = { p: from.p.clone().lerp(to.p, t), q: from.q.clone().slerp(to.q, t) };
      const hit = collision(previous, next);
      if (hit) return { ...hit, fraction: (i - 1 + hit.fraction) / count };
      previous = next;
    }
    return null;
  }
  function bridge(here, to) {
    const hit = bodyPath(here, to);
    if (!hit) return [to];
    const contact = here.p.clone().lerp(to.p, hit.fraction);
    const towards = to.p.clone().sub(here.p).normalize();
    const normal = hit.normal?.isVector3 ? hit.normal.clone() : towards.clone().negate();
    const tangent = towards.clone().cross(normal);
    const axes = [...directions];
    if (tangent.lengthSq() > 0.001)
      axes.unshift(tangent.normalize(), tangent.clone().cross(towards).normalize());
    for (const radius of [0.75, 1.5, 3, 6, 10]) {
      for (const axis of axes)
        for (const sign of [1, -1]) {
          const offset = axis.clone().multiplyScalar(radius * sign);
          const midway = copyPose(contact.clone().addScaledVector(normal, 0.5).add(offset), here.q);
          if (!bodyPath(here, midway) && !bodyPath(midway, to)) return [midway, to];
          // Clear the full face of a long vehicle before approaching its far end.
          const fromSide = copyPose(here.p.clone().add(offset), here.q);
          const toSide = copyPose(to.p.clone().add(offset), to.q);
          if (!bodyPath(here, fromSide) && !bodyPath(fromSide, toSide) && !bodyPath(toSide, to))
            return [fromSide, toSide, to];
        }
    }
    return null;
  }
  function plan(to) {
    const here = current();
    if (!bodyPath(here, to)) return [to];
    // Leave each piece of hardware along its own surface normal first. A
    // route around the node can then turn in open space with head clearance.
    const a = up.clone().applyQuaternion(here.q),
      b = up.clone().applyQuaternion(to.q);
    for (const height of [1.2, 2.5, 4, 6]) {
      const start = copyPose(here.p.clone().addScaledVector(a, height), here.q);
      const end = copyPose(to.p.clone().addScaledVector(b, height), to.q);
      if (bodyPath(here, start) || bodyPath(end, to)) continue;
      const crossing = bridge(start, end);
      if (crossing) return [start, ...crossing, to];
    }
    return bridge(here, to);
  }
  function reverseTrail(goal) {
    const waypoints = [current(), ...trail.slice().reverse(), goal],
      chosen = [];
    let i = 0;
    while (i < waypoints.length - 1) {
      let next = Math.min(i + 18, waypoints.length - 1);
      while (next > i + 1 && bodyPath(waypoints[i], waypoints[next]))
        next = i + Math.max(1, Math.floor((next - i) / 2));
      chosen.push(waypoints[next]);
      i = next;
    }
    return chosen;
  }
  function stoppedAt(goal, range = 0.045) {
    return (
      position.distanceTo(goal.p) < range &&
      quaternion.angleTo(goal.q) < 0.05 &&
      velocity.length() < 0.075 &&
      angularVelocity.length() < 0.08
    );
  }
  function hatchReady(door) {
    return (
      !!door &&
      position.distanceTo(door.p) <= 0.25 &&
      quaternion.angleTo(door.q) <= 0.25 &&
      velocity.length() <= 0.15 &&
      angularVelocity.length() <= 0.17
    );
  }
  function bootReady() {
    const foot = framePose(footFrame());
    return (
      foot &&
      position.distanceTo(foot.p) < 0.17 &&
      quaternion.angleTo(foot.q) < MathUtils.degToRad(12) &&
      velocity.length() < 0.13 &&
      angularVelocity.length() < 0.17
    );
  }
  function abort(message) {
    mode = 'free';
    reason = message;
    route = [];
    nearFoot = false;
    departing = false;
    returnFromFoot = false;
    previousFoot = null;
    braking = true;
    thrusters = 0;
  }
  function planReturn(goal) {
    // Every recorded pose was flown with the astronaut's actual attitude.
    // Reuse clear stretches of that trail around panels and pressure shells.
    if (!bodyPath(current(), goal)) route = [goal];
    else route = trail.length > 1 ? reverseTrail(goal) : plan(goal) || [goal];
  }
  function moveThroughHatch(nextMode) {
    mode = nextMode;
    velocity.setScalar(0);
    angularVelocity.setScalar(0);
    packTarget = 0;
    reason = null;
    return ok();
  }
  function returnHome() {
    const goal = outside();
    if (!goal) return failed('hatch-unavailable');
    if (mode === 'inside') return failed('already-inside');
    if (mode === 'entering' || mode === 'returning') return ok();
    if (mode === 'exiting') return moveThroughHatch('entering');
    // Home can be pressed between releasing the catches and physically
    // clearing the plate, or before choosing to engage the catches.
    returnFromFoot = mode === 'on-foot' || departing || nearFoot || !!bootReady();
    mode = 'returning';
    nearFoot = false;
    departing = false;
    previousFoot = null;
    packTarget = 1;
    braking = false;
    reason = null;
    if (returnFromFoot) route = [];
    else planReturn(goal);
    return ok();
  }
  function command(action) {
    if (action === 'return') return returnHome();
    if (action === 'enter') {
      if (mode === 'inside') return failed('already-inside');
      if (mode !== 'free' || !hatchReady(outside())) return failed('hatch-out-of-range');
      return moveThroughHatch('entering');
    }
    if (action === 'exit') {
      if (mode !== 'inside' && !(mode === 'entering' && reason === 'airlock-obstructed'))
        return failed('airlock-busy');
      if (!cabin() || !outside()) return failed('hatch-unavailable');
      trail = [];
      return moveThroughHatch('exiting');
    }
    if (mode === 'inside' || mode === 'entering' || mode === 'exiting')
      return failed('inside-airlock');
    if (action === 'brake') {
      if (mode === 'on-foot') return ok();
      mode = 'free';
      route = [];
      nearFoot = departing = returnFromFoot = false;
      braking = true;
      packTarget = 1;
      reason = null;
      return ok();
    }
    if (action === 'toggle-pack') {
      if (mode !== 'free' && mode !== 'on-foot') return failed('autopilot-active');
      packTarget = packTarget ? 0 : 1;
      reason = null;
      return ok();
    }
    if (action === 'leave-foot') {
      if (mode !== 'on-foot') return failed('not-on-foot');
      mode = 'free';
      departing = true;
      previousFoot = null;
      nearFoot = false;
      packTarget = 1;
      reason = null;
      return ok();
    }
    if (action === 'approach-foot' || action === 'dock-foot') {
      if (mode === 'on-foot') return failed('already-on-foot');
      const foot = framePose(footFrame(), footStandoff);
      if (!foot) return failed('foot-unavailable');
      if (action === 'dock-foot' && !bootReady()) return failed('outside-foot-window');
      const path = action === 'dock-foot' ? [] : plan(foot);
      if (!path) return failed('route-obstructed');
      route = path;
      nearFoot = action === 'dock-foot';
      lockRequested = nearFoot;
      mode = 'approaching-foot';
      reason = null;
      departing = false;
      braking = false;
      packTarget = 1;
      return ok();
    }
    return failed('unknown-command');
  }
  function steer(goal, dt, passage, speed = maxSpeed) {
    const delta = goal.p.clone().sub(position),
      distance = delta.length(),
      angle = quaternion.angleTo(goal.q);
    // The swept path interpolates attitude with position. Turning to the
    // final attitude early can put the helmet through an otherwise clear rail.
    const linearLimit = angle > 1e-6 ? Math.min(speed, (attitudeRate * distance) / angle) : speed;
    const desired = delta.setLength(
      Math.min(linearLimit, Math.sqrt(2 * acceleration * distance) * 0.77)
    );
    const old = velocity.clone();
    toward(velocity, desired, acceleration * dt);
    const after = position.clone().addScaledVector(velocity, dt);
    const gap = goal.p.clone().sub(position);
    if (gap.dot(velocity) >= 0 && gap.length() <= velocity.length() * dt + 0.00005) {
      after.copy(goal.p);
      velocity.setScalar(0);
    }
    const progress =
      distance > 0.003 ? MathUtils.clamp(1 - after.distanceTo(goal.p) / distance, 0, 1) : 1;
    const q = quaternion
      .clone()
      .rotateTowards(goal.q, Math.min(attitudeRate * dt, angle * progress));
    toward(angularVelocity, zero, spinPower * dt);
    thrusters = Math.min(
      1,
      old.distanceTo(velocity) / (acceleration * dt) + quaternion.angleTo(q) / (attitudeRate * dt)
    );
    return advance({ p: after, q }, passage);
  }
  function free(dt, input) {
    if (departing) {
      const foot = framePose(footFrame(), footStandoff);
      if (!foot) {
        departing = false;
        return;
      }
      const hit = steer(foot, dt, 'foot', 0.18);
      if (hit) abort('route-obstructed');
      else if (stoppedAt(foot)) {
        departing = false;
        velocity.setScalar(0);
      }
      logTrail();
      return;
    }
    // In the helmet view +Z is forward and +Y is up, so screen right is -X.
    // The shared pilot input reports nose-down pitch as a negative command.
    const linear = new Vector3(
      -limit(input.right),
      limit(input.up),
      limit(input.forward)
    ).clampLength(0, 1);
    const spin = new Vector3(-limit(input.pitch), limit(input.yaw), limit(input.roll)).clampLength(
      0,
      1
    );
    if (input.brake) braking = true;
    else if (linear.lengthSq() || spin.lengthSq()) braking = false;
    const power = packTarget ? pack : 0;
    if (braking) {
      const work = velocity.lengthSq() + angularVelocity.lengthSq();
      toward(velocity, zero, brakePower * power * dt);
      toward(angularVelocity, zero, spinPower * power * dt);
      thrusters = work > 0.00001 ? power : 0;
      if (!velocity.lengthSq() && !angularVelocity.lengthSq()) braking = false;
    } else {
      velocity
        .addScaledVector(linear.applyQuaternion(quaternion), acceleration * power * dt)
        .clampLength(0, maxSpeed);
      angularVelocity.addScaledVector(spin, spinPower * power * dt).clampLength(0, maxSpin);
      thrusters = power * Math.max(linear.length(), spin.length());
    }
    const q = quaternion.clone(),
      rate = angularVelocity.length();
    if (rate)
      q.multiply(
        new Quaternion().setFromAxisAngle(angularVelocity.clone().divideScalar(rate), rate * dt)
      );
    const hit = advance({ p: position.clone().addScaledVector(velocity, dt), q });
    if (hit) reason = 'obstructed';
    else if (reason === 'obstructed' || input.brake || linear.lengthSq() || spin.lengthSq())
      reason = null;
    logTrail(!!hit);
  }
  function substep(dt, input) {
    thrusters = 0;
    pack = MathUtils.clamp(pack + MathUtils.clamp(packTarget - pack, -dt * 0.8, dt * 0.8), 0, 1);
    if (mode === 'inside') {
      const pose = cabin();
      if (pose) {
        position.copy(pose.p);
        quaternion.copy(pose.q);
      }
      return;
    }
    if (mode === 'exiting' || mode === 'entering') {
      const exiting = mode === 'exiting',
        goal = exiting ? outside() : cabin();
      if (!goal) {
        reason = 'hatch-unavailable';
        return;
      }
      if (!exiting && pack > 0.001) return;
      const hit = steer(goal, dt, 'hatch', 0.33);
      thrusters = 0;
      if (hit) {
        reason = 'airlock-obstructed';
        return;
      }
      reason = null;
      if (stoppedAt(goal, 0.005)) {
        position.copy(goal.p);
        quaternion.copy(goal.q);
        velocity.setScalar(0);
        angularVelocity.setScalar(0);
        mode = exiting ? 'free' : 'inside';
        packTarget = exiting ? 1 : 0;
        trail = [];
        if (exiting) logTrail(true);
      }
      return;
    }
    if (mode === 'on-foot') {
      const goal = framePose(footFrame());
      if (!goal) {
        abort('foot-unavailable');
        return;
      }
      const old = position.clone(),
        hit = advance(goal, 'foot');
      if (hit) {
        abort('foot-obstructed');
        return;
      }
      if (previousFoot) velocity.copy(position).sub(old).divideScalar(dt).clampLength(0, maxSpeed);
      previousFoot = goal;
      logTrail();
      return;
    }
    if (mode === 'free') {
      free(dt, input);
      return;
    }
    if (mode === 'returning' && returnFromFoot) {
      const foot = framePose(footFrame(), footStandoff);
      if (foot) {
        if (steer(foot, dt, 'foot', 0.18)) {
          abort('foot-obstructed');
          return;
        }
        if (!stoppedAt(foot)) return;
      }
      returnFromFoot = false;
      const goal = outside();
      if (goal) planReturn(goal);
      else abort('hatch-unavailable');
      return;
    }
    const foot = mode === 'approaching-foot';
    const final = foot
      ? framePose(footFrame(), nearFoot ? (lockRequested ? 0 : 0.07) : footStandoff)
      : outside();
    if (!final) {
      abort(foot ? 'foot-unavailable' : 'hatch-unavailable');
      return;
    }
    if (route.length === 1) route[0] = final;
    const goal = route[0] || final,
      passage = foot && nearFoot ? 'foot' : null;
    const hit = steer(goal, dt, passage, foot && nearFoot ? 0.16 : maxSpeed);
    if (hit) {
      const retry = !passage && plan(goal);
      if (retry && retry.length > 1) {
        route.splice(0, 1, ...retry);
        velocity.setScalar(0);
      } else abort('route-obstructed');
      return;
    }
    if (foot) logTrail();
    if (!stoppedAt(goal, 0.003) || velocity.length() > 0.015) return;
    if (route.length) route.shift();
    if (route.length) return;
    if (foot && !nearFoot) {
      nearFoot = true;
      return;
    }
    if (foot) {
      if (!lockRequested) {
        mode = 'free';
        nearFoot = false;
        velocity.setScalar(0);
        angularVelocity.setScalar(0);
        return;
      }
      const lock = framePose(footFrame());
      if (!lock || advance(lock, 'foot')) {
        abort('foot-obstructed');
        return;
      }
      mode = 'on-foot';
      previousFoot = lock;
      nearFoot = false;
      velocity.setScalar(0);
      angularVelocity.setScalar(0);
      return;
    }
    velocity.setScalar(0);
    angularVelocity.setScalar(0);
    mode = 'entering';
    packTarget = 0;
  }
  function state() {
    const goal = outside();
    return {
      mode,
      position: position.clone(),
      quaternion: quaternion.clone(),
      velocity: velocity.clone(),
      angularVelocity: angularVelocity.clone(),
      speed: velocity.length(),
      backpack: pack,
      packTarget,
      thrusters,
      reason,
      braking,
      footAvailable: !!footFrame(),
      lockReady: !!bootReady(),
      atHatch: hatchReady(goal),
    };
  }
  return {
    command,
    state,
    step(dt, input = {}) {
      if (!Number.isFinite(dt) || dt <= 0) return state();
      const duration = Math.min(dt, 60),
        steps = Math.ceil(duration * 30);
      for (let i = 0; i < steps; i++) substep(duration / steps, input);
      return state();
    },
  };
}
