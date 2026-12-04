import { MathUtils, Quaternion, Vector3 } from 'three';
import { allocateEvaJets, EVA_COM, EVA_JETS, evaPodCenter } from './station-eva-rcs.js';

const up = new Vector3(0, 1, 0);
const directions = [new Vector3(1, 0, 0), up, new Vector3(0, 0, 1)];
const zero = new Vector3();
// Shared with the arm's payload guard: [part, y, radius, x, z].
function suitBounds(pack) {
  const bodies = [
    ['boots', 0.29, 0.22, 0, 0],
    ['body', 0.89, 0.34 + 0.065 * pack, 0, 0],
    ['helmet', 1.47, 0.29, 0, 0],
  ];
  for (const side of [-1, 1]) {
    const c = evaPodCenter(side, pack);
    for (const dy of [-0.064, 0.064]) bodies.push(['pack', c.y + dy, 0.082, c.x, c.z]);
  }
  return bodies;
}
const stowed = suitBounds(0),
  deployed = suitBounds(1);
export function evaBodySpheres(pack) {
  return pack === 1 ? deployed : pack === 0 ? stowed : suitBounds(pack);
}
const hatchStandoff = 0.72;
export const footStandoff = 0.64;
const maxSpeed = 0.64,
  acceleration = 0.42,
  brakePower = 0.67;
const maxSpin = 0.65,
  spinPower = 0.68,
  spinBrake = 1.5,
  attitudeRate = 0.68;
const ok = () => ({ ok: true, reason: null });
const failed = (reason) => ({ ok: false, reason });
const limit = (n) => (Number.isFinite(n) ? MathUtils.clamp(n, -1, 1) : 0);
const copyPose = (p, q) => ({ p: p.clone(), q: q.clone() });
const centre = (p, q) => EVA_COM.clone().applyQuaternion(q).add(p);
const boots = (c, q) => c.sub(EVA_COM.clone().applyQuaternion(q));
function between(from, to, t) {
  const q = from.q.clone().slerp(to.q, t).normalize();
  const c = centre(from.p, from.q).lerp(centre(to.p, to.q), t);
  return { p: boots(c, q), q };
}
export { between as betweenEvaPoses };

export const maxGripGap = 1.05;
export const climbWaist = (pose, anchor) =>
  new Vector3(anchor.hand === 'L' ? 0.19 : -0.19, 1.02, 0.17).applyQuaternion(pose.q).add(pose.p);

export function tetherClear(pose, anchor, passage, sweep) {
  const belt = climbWaist(pose, anchor),
    length = belt.distanceTo(anchor.point);
  if (length > 1.65) return false;
  // The connection at the bar itself is in contact by design.
  const end = anchor.point.clone().lerp(belt, Math.min(1, 0.08 / length));
  return !sweep(belt, end, 0.012, { passage, part: 'tether' });
}
// Shortest rotation in body axes, independent of the sign of either quaternion.
function rotationVector(from, to) {
  const q = from.clone().conjugate().multiply(to);
  const v = new Vector3(q.x, q.y, q.z);
  if (q.w < 0) v.negate();
  return v.setLength(2 * Math.atan2(v.length(), Math.abs(q.w)));
}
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

// The rig and docking poses originate between the soles. Linear velocity
// always belongs to the suit COM, in metres/second relative to the host.
export function createEvaMotion({
  hatchFrame,
  gripHeight = null,
  footFrame = () => null,
  sweep = () => null,
}) {
  let holdingExit = false;
  const grip = () => framePose(hatchFrame(), gripHeight);
  const cabin = () => framePose(hatchFrame(), -1.83);
  const outside = () => framePose(hatchFrame(), hatchStandoff);
  const start = cabin() || { p: new Vector3(), q: new Quaternion() };
  const position = start.p,
    quaternion = start.q,
    velocity = new Vector3(),
    angularVelocity = new Vector3();
  const jets = new Array(EVA_JETS.length).fill(0);
  let mode = 'inside',
    reason = null,
    pack = 0,
    packTarget = 0,
    sas = true,
    hold = null,
    braking = false;
  let route = [],
    climb = null,
    trail = [],
    nearFoot = false,
    lockRequested = false,
    departing = false,
    returnFromFoot = false;
  const current = () => copyPose(position, quaternion);

  function collision(from, to, passage = null, bounds = evaBodySpheres(pack)) {
    let nearest = null;
    for (const [part, y, r, x, z] of bounds) {
      const first = new Vector3(x, y, z).applyQuaternion(from.q).add(from.p),
        last = new Vector3(x, y, z).applyQuaternion(to.q).add(to.p);
      const hit = sweep(first, last, r, {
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
    const next = hit ? between(before, to, Math.max(0, hit.fraction - 0.012)) : to;
    position.copy(next.p);
    quaternion.copy(next.q).normalize();
    if (hit) {
      const normal = hit.normal?.isVector3 ? hit.normal : null;
      if (normal && velocity.dot(normal) < 0)
        velocity.addScaledVector(normal, -velocity.dot(normal));
      else if (!normal) velocity.setScalar(0);
      angularVelocity.setScalar(0);
      hold = null;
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
  function bodyPath(from, to, passage = null, bounds = deployed) {
    // The sweep API handles complete segments. Subdivide rotations as well:
    // the top of the helmet follows an arc as the astronaut turns in place.
    const count = Math.max(1, Math.ceil(from.q.angleTo(to.q) / 0.18));
    let previous = from;
    for (let i = 1; i <= count; i++) {
      const next = between(from, to, i / count);
      const hit = collision(previous, next, passage, bounds);
      if (hit) return { ...hit, fraction: (i - 1 + hit.fraction) / count };
      previous = next;
    }
    return null;
  }
  function bridge(here, to) {
    const hit = bodyPath(here, to);
    if (!hit) return [to];
    const contact = between(here, to, hit.fraction).p;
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
  function plan(to, here = current()) {
    if (!bodyPath(here, to)) return [to];
    // Leave each piece of hardware along its own surface normal first. A
    // route around the node can then turn in open space with head clearance.
    const a = up.clone().applyQuaternion(here.q),
      b = up.clone().applyQuaternion(to.q);
    const detours = [];
    for (const height of [1.2, 2.5, 4, 6]) {
      const start = copyPose(here.p.clone().addScaledVector(a, height), here.q);
      const end = copyPose(to.p.clone().addScaledVector(b, height), to.q);
      if (bodyPath(here, start) || bodyPath(end, to)) continue;
      if (!bodyPath(start, end)) return [start, end, to];
      detours.push([start, end]);
    }
    for (const [start, end] of detours) {
      const crossing = bridge(start, end);
      if (crossing) return [start, ...crossing, to];
    }
    return bridge(here, to);
  }
  function viaHatch(to) {
    // When switching arms, the new working end may be across both the
    // station and its arrays. Split the flight at the original exterior
    // hover pose. Neither leg may use the hatch passage exemptions.
    const hover = outside();
    if (!hover || (position.distanceTo(hover.p) < 0.01 && quaternion.angleTo(hover.q) < 0.01))
      return null;
    const first = plan(hover);
    if (!first) return null;
    const second = plan(to, hover);
    return second ? [...first, ...second] : null;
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
    hold = null;
    braking = true;
    packTarget = 1;
    jets.fill(0);
  }
  function planReturn(goal) {
    // Every recorded pose was flown with the astronaut's actual attitude.
    // Reuse clear stretches of that trail around panels and pressure shells.
    route = plan(goal) || (trail.length > 1 ? reverseTrail(goal) : [goal]);
  }
  function rest() {
    velocity.setScalar(0);
    angularVelocity.setScalar(0);
    jets.fill(0);
    hold = null;
    braking = false;
  }
  const climbClear = (a, b, passage) => !bodyPath(a, b, passage, stowed);
  const samePose = (a, b) => a && b && a.p.distanceTo(b.p) < 0.015 && a.q.angleTo(b.q) < 0.015;
  function startClimb(path, home) {
    if (home ? !['on-foot', 'ready-foot'].includes(mode) : !['on-rail', 'holding'].includes(mode))
      return failed('autopilot-active');
    if (
      !Array.isArray(path) ||
      path.length < 2 ||
      path.some(
        (node) =>
          !node?.point?.isVector3 ||
          !node?.p?.isVector3 ||
          !node?.q?.isQuaternion ||
          !Number.isFinite(node.point.lengthSq() + node.p.lengthSq()) ||
          !(Math.abs(node.q.lengthSq() - 1) < 1e-5)
      ) ||
      !samePose(path[0], home ? grip() : current()) ||
      !samePose(path.at(-1), framePose(footFrame())) ||
      (home && !samePose(path.at(-1), current()))
    )
      return failed('rail-route-unavailable');
    // The route is always specified from the first handhold to the
    // boot catches, even when the crew will traverse it backwards.
    const legs = [];
    let duration = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i];
      if (a.point.distanceTo(b.point) > maxGripGap) return failed('rail-route-unavailable');
      if (!climbClear(home ? b : a, home ? a : b, b.passage)) return failed('route-obstructed');
      const time = Math.max(
        0.65,
        centre(a.p, a.q).distanceTo(centre(b.p, b.q)) / 0.26,
        a.q.angleTo(b.q) / 0.55
      );
      legs.push({ a, b, time, start: duration });
      duration += time;
    }
    const first = home ? legs.at(-1) : legs[0];
    climb = {
      origin: home ? 'holding' : mode,
      home,
      legs,
      duration,
      elapsed: home ? duration : 0,
      paused: false,
      retreat: false,
      enter: home,
      progress: { from: first.a, to: first.b, t: home ? 1 : 0 },
    };
    mode = 'climbing';
    packTarget = 0;
    reason = null;
    rest();
    return ok();
  }
  function stopClimb(message) {
    rest();
    climb.paused = true;
    reason = message;
  }
  function climbStep(dt) {
    if (climb.paused || pack > 0) return;
    const back = climb.home !== climb.retreat;
    if (!back && !samePose(climb.legs.at(-1).b, framePose(footFrame())))
      return stopClimb('foot-unavailable');
    // Land precisely on each intermediate handhold. Never take a
    // shortcut across a corner or combine two passage exceptions.
    const leg =
      (back
        ? climb.legs.find((l) => l.start + l.time >= climb.elapsed)
        : climb.legs.find((l) => l.start + l.time > climb.elapsed)) || climb.legs.at(-1);
    const elapsed = MathUtils.clamp(
      climb.elapsed + (back ? -dt : dt),
      leg.start,
      leg.start + leg.time
    );
    const t = MathUtils.smoothstep(elapsed - leg.start, 0, leg.time);
    const pose = between(leg.a, leg.b, t),
      old = current();
    if (
      collision(old, pose, leg.b.passage, stowed) ||
      !tetherClear(pose, leg.a, leg.b.passage, sweep)
    )
      return stopClimb('route-obstructed');
    climb.elapsed = elapsed;
    climb.progress = { from: leg.a, to: leg.b, t };
    position.copy(pose.p);
    quaternion.copy(pose.q);
    velocity.copy(centre(pose.p, pose.q)).sub(centre(old.p, old.q)).divideScalar(dt);
    angularVelocity.copy(rotationVector(old.q, pose.q)).divideScalar(dt);
    if (back ? elapsed > 0 : elapsed < climb.duration) return;
    rest();
    if (!back) {
      mode = 'ready-foot';
      return;
    }
    const enter = climb.enter;
    mode = climb.origin;
    climb = null;
    // A mid-climb return to an exterior bar ends on that bar. Only a
    // separate subsequent flight request may start the RCS backpack.
    if (enter && mode === 'holding') returnHome();
  }
  function moveThroughHatch(nextMode) {
    mode = nextMode;
    rest();
    nearFoot = departing = returnFromFoot = false;
    packTarget = 0;
    reason = null;
    return ok();
  }
  function canDeploy(passage = null) {
    if (pack === 1) return true;
    const body = evaBodySpheres(pack);
    const at = ([, y, , x, z]) => new Vector3(x, y, z).applyQuaternion(quaternion).add(position);
    for (let i = 0; i < body.length; i++) {
      const [part, , r] = deployed[i];
      if (part !== 'pack' && part !== 'body') continue;
      if (sweep(at(body[i]), at(deployed[i]), r, { part, mode, passage })) return false;
    }
    return true;
  }
  function departureIssue() {
    const goal = framePose(footFrame(), footStandoff);
    if (!goal) return 'foot-unavailable';
    // Keep both catches locked until the side pods and the complete lift
    // off the plate are clear. The pilot can still turn or back out the arm.
    if (!canDeploy('foot')) return 'departure-obstructed';
    return collision(current(), goal, 'foot', deployed) ? 'departure-obstructed' : null;
  }
  function railIssue(contact) {
    if (mode !== 'free' || departing) return 'autopilot-active';
    if (
      !contact?.p?.isVector3 ||
      !Number.isFinite(contact.p.lengthSq()) ||
      !contact?.q?.isQuaternion ||
      !(Math.abs(contact.q.lengthSq() - 1) < 1e-5)
    )
      return 'rail-unavailable';
    // The glove may reach the selected bar. The rest of the suit receives
    // no collision exemption, including at the intended final pose.
    return !canDeploy() || bodyPath(current(), contact) ? 'route-obstructed' : null;
  }
  function returnHome() {
    const goal = outside();
    if (!goal) return failed('hatch-unavailable');
    if (mode === 'inside') return failed('already-inside');
    if (mode === 'entering' || mode === 'returning') return ok();
    if (mode === 'exiting' || mode === 'holding') return moveThroughHatch('entering');
    if (mode === 'on-foot') {
      const issue = departureIssue();
      if (issue) return failed(issue);
    }
    // Home can be pressed between releasing the catches and physically
    // clearing the plate, or before choosing to engage the catches.
    returnFromFoot = mode === 'on-foot' || departing || nearFoot || !!bootReady();
    // The arm stops at release. Withdraw normally to the plate without
    // carrying the last sample of the driven arm's velocity into flight.
    if (mode === 'on-foot') rest();
    mode = 'returning';
    nearFoot = false;
    departing = false;
    hold = null;
    packTarget = 1;
    braking = false;
    reason = null;
    if (returnFromFoot) route = [];
    else planReturn(goal);
    return ok();
  }
  function command(action, contact) {
    if (action === 'climb-foot' || action === 'climb-home')
      return startClimb(contact, action === 'climb-home');
    if (climb) {
      if (action === 'dock-foot' && mode === 'ready-foot') {
        const target = framePose(footFrame());
        if (!samePose(current(), target) || !climbClear(current(), target, 'foot'))
          return failed('foot-unavailable');
        position.copy(target.p);
        quaternion.copy(target.q);
        rest();
        mode = 'on-foot';
        climb = reason = null;
      } else if (action === 'brake') stopClimb(null);
      else if (['resume-climb', 'retreat-climb', 'return'].includes(action)) {
        if (action === 'retreat-climb' || action === 'return') {
          climb.retreat = action === 'return' ? !climb.home : true;
          climb.enter = action === 'return';
          mode = 'climbing';
        }
        reason = null;
        climb.paused = false;
      } else return failed('autopilot-active');
      return ok();
    }
    if (action === 'return') return returnHome();
    if (mode === 'holding') {
      if (action === 'enter') return moveThroughHatch('entering');
      if (action !== 'release-rail') return failed('inside-airlock');
      holdingExit = false;
      return moveThroughHatch('exiting');
    }
    if (action === 'enter') {
      if (mode === 'inside') return failed('already-inside');
      if (mode !== 'free' || departing || !hatchReady(outside()))
        return failed('hatch-out-of-range');
      return moveThroughHatch('entering');
    }
    if (action === 'exit') {
      if (mode !== 'inside' && !(mode === 'entering' && reason === 'airlock-obstructed'))
        return failed('airlock-busy');
      if (!cabin() || !outside()) return failed('hatch-unavailable');
      trail = [];
      holdingExit = gripHeight !== null;
      return moveThroughHatch('exiting');
    }
    if (mode === 'inside' || mode === 'entering' || mode === 'exiting')
      return failed('inside-airlock');
    if (action === 'grab-rail') {
      const issue = railIssue(contact);
      if (issue) return failed(issue);
      mode = 'grabbing';
      route = [copyPose(contact.p, contact.q)];
      hold = null;
      packTarget = 1;
      braking = velocity.lengthSq() > 0 || angularVelocity.lengthSq() > 0;
      reason = null;
      return ok();
    }
    if (action === 'release-rail' && mode === 'on-rail') {
      rest();
      mode = 'free';
      reason = null;
      return ok();
    }
    if (action === 'brake') {
      if (mode === 'on-foot') return ok();
      mode = 'free';
      route = [];
      nearFoot = departing = returnFromFoot = false;
      braking = true;
      hold = null;
      packTarget = 1;
      reason = null;
      return ok();
    }
    if (action === 'toggle-pack' || action === 'toggle-rcs' || action === 'toggle-sas') {
      if (mode !== 'free' || departing) return failed('autopilot-active');
      if (action === 'toggle-sas') sas = !sas;
      else {
        packTarget = packTarget ? 0 : 1;
        braking = false;
        jets.fill(0);
      }
      hold = null;
      reason = null;
      return ok();
    }
    if (action === 'leave-foot') {
      if (mode !== 'on-foot') return failed('not-on-foot');
      const issue = departureIssue();
      if (issue) return failed(issue);
      mode = 'free';
      departing = true;
      rest();
      nearFoot = false;
      packTarget = 1;
      reason = null;
      return ok();
    }
    if (action === 'approach-foot' || action === 'dock-foot') {
      if (mode === 'on-foot') return failed('already-on-foot');
      if (mode !== 'free' || departing) return failed('autopilot-active');
      const foot = framePose(footFrame(), footStandoff);
      if (!foot) return failed('foot-unavailable');
      if (action === 'dock-foot' && !bootReady()) return failed('outside-foot-window');
      const path = action === 'dock-foot' ? [] : plan(foot) || viaHatch(foot);
      if (!path) return failed('route-obstructed');
      route = path;
      nearFoot = action === 'dock-foot';
      lockRequested = nearFoot;
      mode = 'approaching-foot';
      reason = null;
      departing = false;
      braking = false;
      packTarget = 1;
      hold = null;
      return ok();
    }
    return failed('unknown-command');
  }
  function fire(v, w, dt) {
    return allocateEvaJets(
      v.clone().sub(velocity).divideScalar(dt).applyQuaternion(quaternion.clone().conjugate()),
      w.clone().sub(angularVelocity).divideScalar(dt),
      jets
    );
  }
  function steer(goal, dt, passage, speed = maxSpeed) {
    const start = centre(position, quaternion),
      finish = centre(goal.p, goal.q),
      delta = finish.clone().sub(start),
      distance = delta.length(),
      angle = quaternion.angleTo(goal.q);
    // The swept path interpolates attitude with position. Turning to the
    // final attitude early can put the helmet through an otherwise clear rail.
    const linearLimit = angle > 1e-6 ? Math.min(speed, (attitudeRate * distance) / angle) : speed;
    const desired = delta.setLength(
      Math.min(linearLimit, Math.sqrt(2 * acceleration * distance) * 0.77)
    );
    const v = toward(velocity.clone(), desired, acceleration * dt);
    const after = start.clone().addScaledVector(v, dt);
    const gap = finish.clone().sub(start);
    if (gap.dot(v) >= 0 && gap.length() <= v.length() * dt + 0.00005) {
      after.copy(finish);
      v.setScalar(0);
    }
    const progress =
      distance > 0.003 ? MathUtils.clamp(1 - after.distanceTo(finish) / distance, 0, 1) : 1;
    const q = quaternion
      .clone()
      .rotateTowards(goal.q, Math.min(attitudeRate * dt, angle * progress));
    const w = rotationVector(quaternion, q).divideScalar(dt);
    if (passage !== 'hatch') fire(v, w, dt);
    velocity.copy(v);
    angularVelocity.copy(w);
    return advance({ p: boots(after, q), q }, passage);
  }
  function drift(v, w, dt) {
    const c = centre(position, quaternion)
      .addScaledVector(velocity, dt / 2)
      .addScaledVector(v, dt / 2);
    const mean = angularVelocity.clone().lerp(w, 0.5),
      angle = mean.length() * dt;
    const q = quaternion.clone();
    if (angle) q.multiply(new Quaternion().setFromAxisAngle(mean.normalize(), angle)).normalize();
    velocity.copy(v);
    angularVelocity.copy(w);
    return advance({ p: boots(c, q), q });
  }
  function manualTurn(spin, dt) {
    const w = angularVelocity.clone();
    if (!sas) {
      if (spin.lengthSq()) w.addScaledVector(spin, spinPower * dt).clampLength(0, maxSpin);
      return w;
    }
    if (spin.lengthSq()) {
      // Rate command. Damp unwanted motion about the two other axes too.
      hold = null;
      return toward(w, spin.clone().multiplyScalar(maxSpin), spinPower * dt);
    }
    // First arrest rotation, then hold the attained attitude. Capturing
    // before braking would make a fast turn reverse as soon as it stops.
    if (!hold && w.lengthSq()) return toward(w, zero, spinBrake * dt);
    hold ??= quaternion.clone();
    const error = rotationVector(quaternion, hold);
    if (error.lengthSq() < 1e-14) error.setScalar(0);
    return toward(w, error.multiplyScalar(4).clampLength(0, maxSpin), spinBrake * dt);
  }
  function free(dt, input) {
    if (departing) {
      const foot = framePose(footFrame(), footStandoff);
      if (!foot) return abort('foot-unavailable');
      const hit = steer(foot, dt, 'foot', 0.18);
      if (hit) abort('route-obstructed');
      else if (stoppedAt(foot)) {
        departing = false;
        rest();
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
    if (input.brake) {
      braking = true;
      hold = null;
      packTarget = 1;
    } else if (linear.lengthSq() || spin.lengthSq()) braking = false;
    const v = velocity.clone(),
      w = angularVelocity.clone();
    if (packTarget && pack === 1) {
      if (braking) {
        toward(v, zero, brakePower * dt);
        toward(w, zero, spinBrake * dt);
      } else {
        if (linear.lengthSq())
          v.addScaledVector(linear.applyQuaternion(quaternion), acceleration * dt).clampLength(
            0,
            maxSpeed
          );
        w.copy(manualTurn(spin, dt));
      }
      const scale = fire(v, w, dt);
      if (scale < 1) {
        v.lerp(velocity, 1 - scale);
        w.lerp(angularVelocity, 1 - scale);
      }
      if (!v.lengthSq() && !w.lengthSq()) braking = false;
    }
    const hit = drift(v, w, dt);
    if (hit) reason = 'obstructed';
    else if (reason === 'obstructed' || input.brake || linear.lengthSq() || spin.lengthSq())
      reason = null;
    logTrail(!!hit);
  }
  function substep(dt, input) {
    jets.fill(0);
    pack = MathUtils.clamp(pack + MathUtils.clamp(packTarget - pack, -dt * 2.5, dt * 2.5), 0, 1);
    if (mode === 'climbing') return climbStep(dt);
    if (mode === 'ready-foot') return;
    if (mode === 'inside' || mode === 'holding') {
      const pose = mode === 'holding' ? grip() : cabin();
      if (pose) {
        position.copy(pose.p);
        quaternion.copy(pose.q);
      }
      return;
    }
    if (mode === 'exiting' || mode === 'entering') {
      const exiting = mode === 'exiting',
        goal = exiting ? (holdingExit ? grip() : outside()) : cabin();
      if (!goal) {
        reason = 'hatch-unavailable';
        return;
      }
      if (!exiting && pack > 0.001) return;
      const hit = steer(goal, dt, 'hatch', 0.33);
      if (hit) {
        reason = 'airlock-obstructed';
        return;
      }
      reason = null;
      if (stoppedAt(goal, 0.005)) {
        position.copy(goal.p);
        quaternion.copy(goal.q);
        rest();
        if (exiting && holdingExit) {
          mode = 'holding';
          return;
        }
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
        rest();
        abort('foot-unavailable');
        return;
      }
      const before = current(),
        hit = advance(goal, 'foot');
      if (hit) {
        rest();
        abort('foot-obstructed');
        return;
      }
      velocity.copy(centre(position, quaternion)).sub(centre(before.p, before.q)).divideScalar(dt);
      angularVelocity.copy(rotationVector(before.q, quaternion)).divideScalar(dt);
      logTrail();
      return;
    }
    if (mode === 'on-rail') return;
    // A powered automatic manoeuvre must wait for the jet rails to open.
    if ((mode !== 'free' || departing) && pack < 1) {
      if (velocity.lengthSq() || angularVelocity.lengthSq()) drift(velocity, angularVelocity, dt);
      return;
    }
    if (mode === 'free') {
      free(dt, input);
      return;
    }
    if (mode === 'grabbing') {
      const goal = route[0];
      if (braking) {
        // Initial drift can change the line to the rail. Settle first,
        // then verify the actual approach before moving towards the grip.
        const v = toward(velocity.clone(), zero, brakePower * dt),
          w = toward(angularVelocity.clone(), zero, spinBrake * dt);
        fire(v, w, dt);
        if (drift(v, w, dt)) return abort('route-obstructed');
        logTrail();
        if (v.lengthSq() || w.lengthSq()) return;
        braking = false;
        if (bodyPath(current(), goal)) abort('route-obstructed');
        return;
      }
      if (steer(goal, dt, null, 0.28)) return abort('route-obstructed');
      logTrail();
      if (stoppedAt(goal, 0.002) && quaternion.angleTo(goal.q) < 0.003) {
        if (advance(goal)) return abort('route-obstructed');
        mode = 'on-rail';
        route = [];
        rest();
        logTrail(true);
      }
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
      } else {
        const transfer = foot && !nearFoot && viaHatch(final);
        if (!transfer) return abort('route-obstructed');
        route = transfer;
        rest();
      }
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
        rest();
        return;
      }
      const lock = framePose(footFrame());
      if (!lock || advance(lock, 'foot')) {
        abort('foot-obstructed');
        return;
      }
      mode = 'on-foot';
      packTarget = 0;
      nearFoot = false;
      rest();
      return;
    }
    moveThroughHatch('entering');
  }
  function state() {
    const goal = outside();
    return {
      mode,
      position: position.clone(),
      centre: centre(position, quaternion),
      quaternion: quaternion.clone(),
      velocity: velocity.clone(),
      angularVelocity: angularVelocity.clone(),
      speed: velocity.length(),
      backpack: pack,
      packTarget,
      sas,
      rcs: !!packTarget && mode !== 'on-rail',
      jets: jets.slice(),
      thrusters: Math.max(...jets),
      reason,
      braking,
      climb: climb?.progress || null,
      climbPaused: !!climb?.paused,
      climbHome: !!climb?.home,
      climbRetreat: !!climb?.retreat,
      climbProgress: climb ? Math.abs(Number(climb.home) - climb.elapsed / climb.duration) : 0,
      departing,
      footAvailable: !!footFrame(),
      lockReady: !departing && !!bootReady(),
      atHatch: !departing && hatchReady(goal),
    };
  }
  return {
    command,
    climbClear,
    hatchGrip() {
      const pose = grip();
      return pose && { mode: 'holding', position: pose.p, quaternion: pose.q };
    },
    canApproach(feet) {
      const goal = framePose(feet, footStandoff);
      if (!goal) return false;
      return mode === 'holding' ? !!plan(goal, outside()) : !!(plan(goal) || viaHatch(goal));
    },
    railClear: (contact) => !railIssue(contact),
    state,
    step(dt, input = {}) {
      if (!Number.isFinite(dt) || dt <= 0) return state();
      const duration = Math.min(dt, 60),
        // A moving arm provides one already-guarded pose per frame. A
        // second substep at the same pose would erase the measured rates.
        steps = mode === 'on-foot' ? 1 : Math.ceil(duration * 30);
      for (let i = 0; i < steps; i++) substep(duration / steps, input);
      return state();
    },
  };
}
