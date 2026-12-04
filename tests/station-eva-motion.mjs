import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createEvaMotion } from '../src/station-eva-motion.js';
import {
  EVA_COM,
  EVA_JETS,
  EVA_INERTIA_PER_MASS,
  allocateEvaJets,
} from '../src/station-eva-rcs.js';

// Reconstruct the force and torque independently from the actual nozzle
// locations and exhaust directions used to render the suit.
function checkJets(levels, expectedA, expectedAlpha) {
  const force = new Vector3(),
    torque = new Vector3();
  for (const [i, jet] of EVA_JETS.entries()) {
    assert(levels[i] >= 0 && levels[i] <= 1);
    const f = jet.exhaust.clone().multiplyScalar(-levels[i]);
    force.add(f);
    torque.add(jet.origin.clone().sub(EVA_COM).cross(f));
  }
  assert(force.distanceTo(expectedA) < 1e-9);
  assert(torque.divideScalar(EVA_INERTIA_PER_MASS).distanceTo(expectedAlpha) < 1e-9);
}
for (const x of [-1, 0, 1])
  for (const y of [-1, 0, 1])
    for (const z of [-1, 0, 1]) {
      const a = new Vector3(x, y, z).setLength(0.67);
      const alpha = new Vector3(z, x, -y).setLength(1.5);
      for (const [linear, angular] of [
        [a, new Vector3()],
        [new Vector3(), alpha],
        [a, alpha],
      ]) {
        const levels = [];
        assert.equal(allocateEvaJets(linear, angular, levels), 1);
        checkJets(levels, linear, angular);
      }
    }
{
  // A request beyond the envelope is limited uniformly, never axis-clipped.
  const a = new Vector3(3, -4, 6),
    alpha = new Vector3(-6, 7, 5),
    levels = [];
  const scale = allocateEvaJets(a, alpha, levels);
  assert(scale < 1 && Math.max(...levels) === 1);
  checkJets(levels, a.multiplyScalar(scale), alpha.multiplyScalar(scale));
}

for (const fps of [30, 60, 144]) {
  const flight = createEvaMotion({
    hatchFrame: () => new Matrix4().makeRotationZ(0.53).setPosition(2, -3, 1),
  });
  function fly(seconds, input) {
    let s = flight.state();
    for (let i = 0; i < seconds * fps; i++) {
      const prev = s;
      s = flight.step(1 / fps, input);
      checkJets(
        s.jets,
        s.velocity
          .clone()
          .sub(prev.velocity)
          .applyQuaternion(prev.quaternion.clone().invert())
          .multiplyScalar(fps),
        s.angularVelocity.clone().sub(prev.angularVelocity).multiplyScalar(fps)
      );
    }
    return s;
  }
  assert(!flight.command('toggle-sas').ok);
  assert(flight.command('exit').ok);
  const initial = flight.step(12);
  assert(initial.rcs && initial.sas);
  const turn = fly(1, { pitch: 1, yaw: 0.8, roll: -0.3 });
  assert(turn.centre.distanceTo(initial.centre) < 1e-9);
  assert(turn.position.distanceTo(initial.position) > 0.1, 'Boots move around the COM');
  const settled = fly(1);
  assert(settled.angularVelocity.length() === 0 && settled.thrusters === 0);
  assert(settled.centre.distanceTo(initial.centre) < 1e-9);
  assert(settled.quaternion.angleTo(initial.quaternion) > 0.4);
  const translated = fly(1, { right: 0.6, forward: 0.8 });
  assert(translated.quaternion.angleTo(settled.quaternion) < 1e-7);
  assert(Math.abs(translated.speed - 0.42) < 1e-9);
  const coast = fly(1);
  assert(coast.centre.distanceTo(translated.centre.clone().add(translated.velocity)) < 1e-9);
  assert(coast.thrusters === 0 && coast.quaternion.angleTo(settled.quaternion) < 1e-7);

  assert(flight.command('toggle-sas').ok);
  const spin = fly(1, { roll: 1 });
  const passive = fly(1);
  assert(passive.thrusters === 0);
  assert(passive.angularVelocity.equals(spin.angularVelocity));
  assert(passive.quaternion.angleTo(spin.quaternion) > 0.6);
  assert(flight.command('toggle-rcs').ok);
  assert(flight.command('toggle-sas').ok);
  const off = fly(1, { forward: 1, pitch: -1 });
  assert(!off.rcs && off.sas && !off.thrusters && !off.backpack);
  assert(off.angularVelocity.equals(spin.angularVelocity));
  assert(off.velocity.equals(translated.velocity));
  assert(flight.command('toggle-rcs').ok);
  const deploying = fly(0.2);
  assert(deploying.backpack > 0 && deploying.backpack < 1 && deploying.thrusters === 0);
  const on = fly(1);
  assert(on.angularVelocity.length() === 0 && on.velocity.equals(translated.velocity));
  assert(on.quaternion.angleTo(settled.quaternion) > 1, 'No stale attitude on re-enable');
  assert(flight.command('toggle-rcs').ok);
  assert(flight.command('brake').ok);
  const rest = fly(2);
  assert(rest.rcs && !rest.braking && !rest.speed && !rest.thrusters);
  assert(flight.command('toggle-rcs').ok);
  assert(flight.command('return').ok);
  assert(!flight.command('toggle-sas').ok);
  assert(!flight.command('toggle-rcs').ok);
  assert.equal(flight.step(45).mode, 'inside');
}

const origin = new Matrix4(),
  foot = new Matrix4().makeTranslation(3.2, 0.72, 0);
let installed = false,
  detours = 0,
  contact = 0;
function obstacle(a, b, r, { passage }) {
  if (passage === 'hatch') return null;
  // A finite handrail between the airlock and the foot restraint. Sphere
  // sweeps use its expanded box and retain the correct outward contact normal.
  const min = [1 - r, -0.8 - r, -0.55 - r],
    max = [1.85 + r, 4.2 + r, 0.55 + r],
    normal = new Vector3();
  let lo = 0,
    hi = 1;
  const s = a.toArray(),
    d = b.clone().sub(a).toArray();
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-10) {
      if (s[k] < min[k] || s[k] > max[k]) return null;
      continue;
    }
    const enter = ((d[k] > 0 ? min[k] : max[k]) - s[k]) / d[k],
      leave = ((d[k] > 0 ? max[k] : min[k]) - s[k]) / d[k];
    if (enter > lo) {
      lo = enter;
      normal.setScalar(0).setComponent(k, Math.sign(-d[k]));
    }
    hi = Math.min(hi, leave);
    if (lo > hi) return null;
  }
  if (hi < 0 || lo > 1) return null;
  contact++;
  return { fraction: lo, normal };
}
const eva = createEvaMotion({
  hatchFrame: () => origin,
  footFrame: () => (installed ? foot : null),
  sweep: obstacle,
});
const state = () => eva.state();
function until(fn, steps = 4500) {
  for (let i = 0; i < steps; i++) {
    if (fn(state())) return;
    eva.step(0.05);
  }
  assert.fail(JSON.stringify(state()));
}
assert.equal(state().mode, 'inside');
assert(!eva.command('toggle-pack').ok);
assert(eva.command('exit').ok);
until((s) => s.mode === 'free');
until((s) => s.backpack === 1);
const outside = state().position.clone();
assert(!eva.command('dock-foot').ok);
eva.step(0.6, { forward: 1 });
const speed = state().speed,
  p = state().position.clone();
eva.step(0.4);
assert(Math.abs(state().speed - speed) < 1e-8 && state().position.z > p.z + 0.05);
assert(state().thrusters === 0);
assert(eva.command('brake').ok);
until((s) => s.speed < 0.001);
const q = state().quaternion;
eva.step(0.35, { yaw: 1, pitch: 0.3, roll: -0.2 });
eva.step(0.2);
assert(q.angleTo(state().quaternion) > 0.02);
assert(eva.command('brake').ok);
until((s) => s.angularVelocity.length() < 0.001);
assert(eva.command('toggle-pack').ok);
until((s) => s.backpack === 0);
const folded = state().position.clone();
eva.step(0.6, { right: 1 });
assert(state().position.distanceTo(folded) < 0.002);
assert(eva.command('return').ok);
until((s) => s.mode === 'inside');
assert(eva.command('exit').ok);
until((s) => s.mode === 'free');
assert(state().position.distanceTo(outside) < 0.025);
installed = true;
assert.equal(eva.command('dock-foot').reason, 'outside-foot-window');
assert(eva.command('approach-foot').ok);
until((s) => {
  if (Math.abs(s.position.z) > 1 || s.position.y > 4.4) detours++;
  return s.mode === 'free' && s.lockReady;
});
assert(eva.command('dock-foot').ok);
until((s) => s.mode === 'on-foot');
assert(detours && contact);
assert(!state().rcs && !state().thrusters);
assert(!eva.command('toggle-rcs').ok);
assert(state().position.distanceTo(new Vector3(3.2, 0.72, 0)) < 0.002);
foot.elements[12] += 0.04;
eva.step(0.1);
assert(Math.abs(state().position.x - foot.elements[12]) < 1e-8);
assert(Math.abs(state().velocity.x - 0.4) < 1e-8);
foot.multiply(new Matrix4().makeRotationY(0.02));
eva.step(0.1);
assert(Math.abs(state().angularVelocity.y - 0.2) < 1e-8);
assert(eva.command('leave-foot').ok);
assert(state().departing && state().rcs && !state().braking);
assert(!eva.command('toggle-rcs').ok && !eva.command('dock-foot').ok);
until((s) => s.mode === 'free' && s.position.y > 1.29);
assert.equal(eva.command('enter').reason, 'hatch-out-of-range');
assert(eva.command('return').ok);
until((s) => s.mode === 'inside');
assert.equal(state().backpack, 0);

// Lock an already aligned restraint on request and preserve the helmet and
// boots' last valid world pose if the support later disappears.
foot.copy(origin).setPosition(0, 0.72, 0);
assert(eva.command('exit').ok);
until((s) => s.mode === 'free');
assert(state().lockReady);
assert(eva.command('dock-foot').ok);
until((s) => s.mode === 'on-foot');
const before = state().position;
installed = false;
eva.step(0.1);
assert.equal(state().mode, 'free');
assert.equal(state().reason, 'foot-unavailable');
assert(state().position.distanceTo(before) < 0.003);
installed = true;
assert(eva.command('dock-foot').ok);
until((s) => s.mode === 'on-foot');
assert(eva.command('return').ok);
until((s) => s.mode === 'inside');
assert(eva.command('exit').ok);
until((s) => s.mode === 'free');
assert(eva.command('enter').ok);
until((s) => s.mode === 'inside');

// A panel outside the airlock stops the helmet in mid-passage. Reversing
// direction must retrace the remaining clear corridor from this exact pose.
let obstruction = { direction: 1, plane: 0.1 };
const passage = createEvaMotion({
  hatchFrame: () => origin,
  sweep(a, b, r, { part, passage }) {
    const dy = b.y - a.y;
    if (
      !obstruction ||
      part !== 'helmet' ||
      passage !== 'hatch' ||
      Math.sign(dy) !== obstruction.direction
    )
      return null;
    const fraction = (obstruction.plane - obstruction.direction * r - a.y) / dy;
    return fraction >= 0 && fraction <= 1
      ? { fraction, normal: new Vector3(0, -obstruction.direction, 0) }
      : null;
  },
});
assert(passage.command('exit').ok);
let blocked = passage.step(3);
assert.equal(blocked.reason, 'airlock-obstructed');
assert.equal(blocked.mode, 'exiting');
assert(passage.command('return').ok);
assert(passage.command('return').ok);
assert(passage.state().position.equals(blocked.position));
assert.equal(passage.step(5).mode, 'inside');

obstruction = null;
assert(passage.command('exit').ok);
assert.equal(passage.step(12).mode, 'free');
// Near the opening, the button and command must share the same capture
// window. A spinning pilot must brake before committing to the passage.
passage.step(0.35, { yaw: 1 });
assert(!passage.state().atHatch);
assert.equal(passage.command('enter').reason, 'hatch-out-of-range');
assert(passage.command('brake').ok);
assert(passage.step(0.6).atHatch);
assert(passage.command('enter').ok);
obstruction = { direction: -1, plane: 1.3 };
blocked = passage.step(6);
assert.equal(blocked.reason, 'airlock-obstructed');
assert.equal(blocked.mode, 'entering');
assert(passage.command('exit').ok);
assert(passage.state().position.equals(blocked.position));
assert.equal(passage.step(8).mode, 'free');
obstruction = null;
assert(passage.command('return').ok);
assert.equal(passage.step(20).mode, 'inside');

// Neither a release nor Home may detach the rider when there is no
// clearance to open the side pods or to lift the helmet off the plate.
{
  let blocker;
  const plate = new Matrix4().makeTranslation(0, 0.72, 0);
  const rider = createEvaMotion({
    hatchFrame: () => origin,
    footFrame: () => plate,
    sweep: (a, b, r, { part }) =>
      part === blocker && a.distanceTo(b) > 0.1 ? { fraction: 0.5 } : null,
  });
  rider.command('exit');
  rider.step(12);
  rider.command('dock-foot');
  const locked = rider.step(1);
  assert.equal(locked.mode, 'on-foot');
  for (blocker of ['pack', 'helmet']) {
    for (const action of ['leave-foot', 'return']) {
      assert.equal(rider.command(action).reason, 'departure-obstructed');
      const s = rider.state();
      assert(s.position.equals(locked.position) && s.mode === 'on-foot' && !s.rcs);
    }
  }
  blocker = null;
  assert(rider.command('return').ok);
  assert.equal(rider.step(35).mode, 'inside');
}

// A narrow L-shaped clearance corridor connects two working ends only
// through the exterior hatch hover point. Closing the second leg must
// reject the transfer without moving the pilot down the first leg.
{
  let closed = false;
  const support = new Matrix4().makeTranslation(4.17, 0.08, 0);
  const pilot = createEvaMotion({
    hatchFrame: () => origin,
    footFrame: () => support,
    sweep(a, b, r, { part }) {
      if (part !== 'boots') return null;
      const along = (axis) => Math.abs(a[axis]) < 0.01 && Math.abs(b[axis]) < 0.01;
      return along('z') || (!closed && along('x')) ? null : { fraction: 0.5 };
    },
  });
  pilot.command('exit');
  const hover = pilot.step(12).position;
  assert(pilot.command('approach-foot').ok);
  assert(pilot.step(22).lockReady);
  assert(pilot.command('dock-foot').ok);
  assert.equal(pilot.step(3).mode, 'on-foot');
  assert(pilot.command('leave-foot').ok);
  assert(!pilot.step(6).departing);
  support.makeTranslation(0, 0.08, 3.42);
  closed = true;
  const before = pilot.state();
  assert.equal(pilot.command('approach-foot').reason, 'route-obstructed');
  assert.deepEqual(pilot.state(), before);
  closed = false;
  assert(pilot.command('approach-foot').ok);
  let visited = false;
  for (let i = 0; i < 320 && pilot.state().mode === 'approaching-foot'; i++)
    if (pilot.step(0.1).position.distanceTo(hover) < 0.02) visited = true;
  assert(visited && pilot.state().lockReady);
}

// Manual rail transfers never borrow thrust, including pause/reversal
// and a request to return home midway through the climb.
{
  const feet = new Matrix4().makeTranslation(0.8, 0.5, 0);
  let blocked = false;
  const motion = createEvaMotion({
    hatchFrame: () => origin,
    gripHeight: -0.74,
    footFrame: () => feet,
    sweep: () => (blocked ? { fraction: 0.5 } : null),
  });
  const pose = (x, y, passage) => ({
    p: new Vector3(x, y, 0),
    q: new Quaternion(),
    point: new Vector3(x, 0.4, 0),
    passage,
  });
  const path = [pose(0, -0.74), pose(0, 0.5, 'hatch'), pose(0.8, 0.5, 'foot')];
  const step = (dt = 15) => {
    const s = motion.step(dt, { up: 1, roll: 1 });
    assert(!s.rcs && !s.thrusters && s.jets.every((v) => v === 0));
    return s;
  };
  motion.command('exit');
  assert.equal(step().mode, 'holding');
  assert(!motion.command('climb-foot', null).ok);
  const disconnected = [path[0], { ...path[1], point: new Vector3(2, 0.4, 0) }, path[2]];
  assert.equal(motion.command('climb-foot', disconnected).reason, 'rail-route-unavailable');
  blocked = true;
  assert.equal(motion.command('climb-foot', path).reason, 'route-obstructed');
  blocked = false;
  assert(motion.command('climb-foot', path).ok);
  const mid = step(2);
  assert(mid.climbProgress > 0 && mid.climbProgress < 1);
  blocked = true;
  const paused = step(1);
  assert(paused.climbPaused && paused.position.equals(mid.position));
  assert.equal(paused.reason, 'route-obstructed');
  assert(!motion.command('toggle-rcs').ok);
  blocked = false;
  assert(motion.command('resume-climb').ok);
  assert(step(1).climbProgress > mid.climbProgress);
  assert(motion.command('brake').ok);
  assert(step().climbPaused);
  assert(motion.command('retreat-climb').ok);
  assert.equal(step().mode, 'holding');
  assert(motion.command('climb-foot', path).ok);
  assert.equal(step().mode, 'ready-foot');
  assert(motion.command('dock-foot').ok);
  assert.equal(step().mode, 'on-foot');
  assert(motion.command('climb-home', path).ok);
  assert(step(1).climbHome);
  assert(motion.command('retreat-climb').ok);
  assert.equal(step().mode, 'ready-foot');
  assert(motion.command('climb-home', path).ok);
  assert.equal(step(30).mode, 'inside');
  motion.command('exit');
  step();
  motion.command('climb-foot', path);
  step(5);
  motion.command('return');
  assert.equal(step(30).mode, 'inside');
  motion.command('exit');
  step();
  motion.command('release-rail');
  motion.step(15);
  assert(motion.command('grab-rail', path[1]).ok);
  assert.equal(motion.step(4).mode, 'on-rail');
  assert(motion.command('climb-foot', path.slice(1)).ok);
  step(1.5);
  motion.command('return');
  assert.equal(
    step().mode,
    'on-rail',
    'Returning to the starting rail must not silently launch powered flight'
  );
}

// An external bar is a stationary contact in the host frame. It must
// remain distinct from the halfway hold in the moving hatch corridor.
{
  let blocked = false;
  const pilot = createEvaMotion({
    hatchFrame: () => origin,
    gripHeight: -0.85,
    sweep: (_, __, r, { part }) => (blocked && part === 'pack' ? { fraction: 0.4 } : null),
  });
  const grip = {
    p: new Vector3(0.49, 0.91, -0.28),
    q: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.91),
  };
  function leaveHatch() {
    pilot.command('exit');
    assert.equal(pilot.step(12).mode, 'holding');
    assert(!pilot.railClear(grip) && !pilot.command('grab-rail', grip).ok);
    assert(pilot.command('release-rail').ok);
    assert.equal(pilot.step(10).mode, 'free');
  }
  leaveHatch();
  assert.equal(pilot.command('grab-rail').reason, 'rail-unavailable');
  assert(!pilot.railClear({ p: grip.p, q: new Quaternion(0, 0, 0, 0) }));
  const start = pilot.state();
  blocked = true;
  assert(!pilot.railClear(grip));
  assert.equal(pilot.command('grab-rail', grip).reason, 'route-obstructed');
  assert.deepEqual(pilot.state(), start);
  blocked = false;

  // An unpowered, spinning pilot is stabilised before final approach.
  pilot.command('toggle-sas');
  pilot.step(0.5, { roll: 1, up: 1 });
  pilot.command('toggle-rcs');
  pilot.step(0.5);
  assert(pilot.railClear(grip));
  const selected = { p: grip.p.clone(), q: grip.q.clone() };
  assert(pilot.command('grab-rail', selected).ok);
  selected.p.y += 4; // later selections cannot move an engaged target
  assert(pilot.state().rcs && pilot.state().mode === 'grabbing');
  assert(!pilot.command('toggle-rcs').ok);
  const locked = pilot.step(15, { forward: 1, pitch: 1 });
  assert.equal(locked.mode, 'on-rail');
  assert(locked.position.equals(grip.p) && locked.quaternion.angleTo(grip.q) < 1e-7);
  assert(!locked.speed && !locked.angularVelocity.length() && !locked.thrusters && !locked.rcs);
  assert.deepEqual(pilot.step(3, { forward: 1, pitch: 1 }), locked);
  assert(pilot.command('release-rail').ok);
  const released = pilot.step(0.5);
  assert(released.mode === 'free' && released.rcs && !released.sas);
  assert(released.centre.distanceTo(locked.centre) < 1e-8 && !released.speed);
  assert(!released.angularVelocity.length() && !released.thrusters);

  assert(pilot.command('grab-rail', grip).ok);
  assert.equal(pilot.step(0.5).mode, 'on-rail');
  assert(pilot.command('return').ok);
  assert.equal(pilot.step(25).mode, 'inside');

  leaveHatch();
  assert(pilot.command('grab-rail', grip).ok);
  pilot.step(0.5);
  assert(pilot.command('brake').ok);
  assert.equal(pilot.step(2).mode, 'free');
  assert(pilot.command('grab-rail', grip).ok);
  blocked = true;
  const abort = pilot.step(1 / 30);
  assert.equal(abort.reason, 'route-obstructed');
  assert.equal(abort.mode, 'free');
  blocked = false;
  assert(pilot.command('grab-rail', grip).ok);
  assert.equal(pilot.step(0.5).mode, 'grabbing');
  assert(pilot.command('return').ok);
  assert.equal(pilot.step(25).mode, 'inside');
}
console.log(
  'EVA jet balance, COM flight, SAS hold, RCS coasting, ingress, rail grips, swept avoidance, arm rates and automatic return passed.'
);
