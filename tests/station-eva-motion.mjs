import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { createEvaMotion } from '../src/station-eva-motion.js';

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
assert(state().position.distanceTo(new Vector3(3.2, 0.72, 0)) < 0.002);
foot.elements[12] += 0.04;
eva.step(0.1);
assert(Math.abs(state().position.x - foot.elements[12]) < 1e-8);
assert(eva.command('leave-foot').ok);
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
console.log(
  'EVA ingress capture, obstructed airlock reversals, inertial controls, swept avoidance, foot locking and automatic return passed.'
);
