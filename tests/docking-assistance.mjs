import assert from 'node:assert/strict';
import { DockingTraining } from '../src/docking-training.js';
import {
  DOCKING_LIMITS,
  DOCKING_STEP,
  stepDocking,
  dockingMetrics,
  setDockingAttitude,
} from '../src/docking-physics.js';
import { DockingRecorder } from '../src/docking-instruments.js';
import { pilotSas } from '../src/pilot-controls.js';
const near = (a, b) => assert(Math.abs(a - b) < 1e-10, `${a} != ${b}`);
const free = (speed = 0.15) =>
  new DockingTraining('alignment', { assistanceEnabled: false, contactSpeed: speed });
const state = (position, velocity, speed = 0.15) => ({ ...free(speed).state, position, velocity });

// The panel resolves F through the same shared switch as both flight modes.
// Check actual rotation rather than just the displayed toggle value.
{
  const on = new DockingTraining('alignment');
  on.state.angularVelocity = [0.01, 0, 0];
  on.advance(0.1, { angularDamping: pilotSas(true, true) });
  near(on.state.angularVelocity[0], 0.01);
  on.advance(DOCKING_STEP, { angularDamping: pilotSas(true, false) });
  assert(
    on.state.angularVelocity[0] > 0 && on.state.angularVelocity[0] < 0.01,
    'release restores bounded damping after temporary SAS-off'
  );
  const off = new DockingTraining('alignment');
  off.state.angularVelocity = [0.01, 0, 0];
  off.advance(DOCKING_STEP, { angularDamping: pilotSas(false, true) });
  assert(
    off.state.angularVelocity[0] > 0 && off.state.angularVelocity[0] < 0.01,
    'F temporarily enables finite damping when the stored switch is off'
  );
  const rate = off.state.angularVelocity[0];
  off.advance(0.1, { angularDamping: pilotSas(false, false) });
  near(off.state.angularVelocity[0], rate);
  const unassisted = free();
  unassisted.state.angularVelocity = [0.01, 0, 0];
  for (const base of [true, false])
    for (const held of [true, false])
      unassisted.advance(0.1, { angularDamping: pilotSas(base, held) });
  near(unassisted.state.angularVelocity[0], 0.01, 'F cannot bypass disabled training assistance');
}

// Off is a real controller switch, preserving the physical state and time.
{
  const events = [],
    s = new DockingTraining('approach', { onEvent: (e) => events.push(e) });
  assert(s.assistanceEnabled);
  near(s.contactSpeed, 0.15);
  s.setMode('approach');
  s.advance(1);
  const before = structuredClone(s.state);
  s.setAssistance(false);
  for (const k of ['position', 'velocity', 'quaternion', 'angularVelocity', 'time', 'deltaV'])
    assert.deepEqual(s.state[k], before[k]);
  assert.equal(s.mode, 'manual');
  assert.equal(s.guidance().gate, null);
  assert.equal(s.releaseGate(), false);
  for (const mode of ['approach', 'hold', 'retreat']) assert.equal(s.setMode(mode), false);
  const expected = stepDocking(s.state, { angularDamping: false }, DOCKING_STEP);
  s.advance(DOCKING_STEP);
  assert.deepEqual(s.state, expected);
  s.state.position = [2, 10, 1];
  s.setAssistance(true);
  assert.equal(s.mode, 'manual');
  assert.equal(s.guidance().gate.distance, 5);
  assert.equal(s.violations.length, 0);
  assert.equal(events.filter((e) => e.type === 'assistance').length, 2);
  s.setContactSpeed(0.4);
  s.setAssistance(false);
  s.reset();
  assert.equal(s.assistanceEnabled, false);
  near(s.contactSpeed, 0.4);
  assert.equal(s.guidance().gate, null);
  for (const value of [0, -1, NaN, Infinity, '1']) assert.throws(() => s.setContactSpeed(value));
}

// No teaching boundaries or hidden velocity damping in free flight.
{
  for (const [p, v] of [
    [
      [0, 2500, 0],
      [0, 1, 0],
    ],
    [
      [20, 20, 0],
      [0, -1, 0],
    ],
    [
      [1, 0.4, 0],
      [0, -5, 0],
    ],
    [
      [20, -100, 0],
      [0, -2, 0],
    ],
  ]) {
    const s = free();
    s.state = { ...s.state, position: p, velocity: v };
    s.advance(0.2);
    assert.equal(s.state.status, 'flying');
    assert.equal(s.violations.length, 0);
  }
  const s = free();
  s.state.position = [0, 100, 0];
  for (let i = 0; i < 200; i++) s.advance(0.02, { rotation: [1, 0, 0] });
  assert(s.state.angularVelocity[0] > DOCKING_LIMITS.maxAngularRate);
  const omega = [...s.state.angularVelocity];
  s.advance(1, { angularDamping: true, brake: true });
  assert.deepEqual(s.state.angularVelocity, omega);
  const normal = stepDocking(s.state, { angularDamping: false }),
    ignored = stepDocking(s.state, { angularDamping: true, brake: true });
  assert.deepEqual(normal, ignored);
}

// A finite interface volume: misses pass by; high-speed fly-throughs cannot tunnel.
{
  let s = state([0, 2, 0], [0, -1000, 0]);
  s = stepDocking(s, {}, 0.02);
  assert.equal(s.status, 'collision');
  assert(s.time < 0.02);
  assert(s.contactMetrics.speed > 999);
  near(s.position[1], 0.35);
  for (const [speed, limit, result] of [
    [0.5, 0.2, 'collision'],
    [0.5, 1, 'docked'],
  ]) {
    let s = state([0, 0.36, 0], [0, -speed, 0], limit);
    s = setDockingAttitude(s, [0, 0, 4]);
    for (let i = 0; i < 10 && s.status === 'flying'; i++) s = stepDocking(s);
    assert.equal(s.status, result);
    assert.equal(s.contactMetrics.captureChecks.angle, true);
    near(s.contactMetrics.captureLimits.captureSpeed, limit);
    assert(s.impactState.rules.assistanceEnabled === false);
  }
  let side = state([0.31, 0, 0], [-1, 0, 0], 2);
  side = stepDocking(side);
  assert.equal(side.status, 'collision');
  assert.equal(side.contactMetrics.captureChecks.lateralSpeed, false);
  const manualContact = (angle, limit) => {
    const training = free();
    training.setContactAngle(limit);
    training.state = setDockingAttitude(
      { ...training.state, position: [0.2, 0.351, 0], velocity: [0, -0.1, 0] },
      [0, angle, 0]
    );
    training.advance(0.1);
    return training.state;
  };
  assert.equal(manualContact(4.8, 5).status, 'docked');
  assert.equal(manualContact(4.8, 2).status, 'collision');
  assert.equal(manualContact(30, 5).contactMetrics.captureChecks.angle, false);
  assert.throws(() => free().setContactAngle(35));
  let miss = state([1, 2, 0], [0, -1000, 0], 2);
  miss = stepDocking(miss);
  assert.equal(miss.status, 'flying');
  const m = dockingMetrics(state([0, 0.35, 0], [0, -0.5, 0], 0.5));
  assert.equal(m.captureChecks.speed, true, 'At the configured maximum is allowed');
  assert.equal(
    dockingMetrics(state([0, 0.35, 0], [0.4, -0.4, 0], 0.5)).captureChecks.speed,
    false,
    'Check total relative speed, including lateral drift'
  );
}

// Assistance respects a reduced contact-speed setting, and still completes capture.
{
  const s = new DockingTraining('alignment', { contactSpeed: 0.02 });
  s.setMode('approach');
  for (let i = 0; i < 3000 && !s.finished; i++) {
    s.advance(0.2);
    if (s.guidance().canRelease) s.releaseGate();
  }
  assert.equal(s.state.status, 'docked');
  assert(s.state.contactMetrics.speed <= 0.02);
  assert.equal(s.setContactSpeed(1), false, 'Finished contact conditions are immutable');
}

// Exports and replay samples retain the settings active at each moment.
{
  const recorder = new DockingRecorder();
  const s = new DockingTraining('alignment', {
    onEvent: (e) => recorder.event(e),
    onStep: (s, c) => recorder.sample(s, c),
  });
  s.advance(0.2);
  s.setAssistance(false);
  s.setContactSpeed(0.7);
  s.setContactAngle(2.5);
  s.advance(0.2);
  const exported = JSON.parse(recorder.exportJSON()),
    first = exported.samples[0],
    last = exported.samples.at(-1);
  assert.equal(first.rules.assistanceEnabled, true);
  near(first.rules.contactSpeed, 0.15);
  assert.equal(last.rules.assistanceEnabled, false);
  near(last.rules.contactSpeed, 0.7);
  near(last.rules.contactAngle, 2.5);
  near(last.context.contactAngle, 2.5);
  assert(exported.events.some((e) => e.type === 'contact-angle'));
  assert.equal(last.context.command.angularDamping, false);
  assert(exported.events.some((e) => e.type === 'contact-speed'));
}
console.log(
  'Assistance toggle, unconstrained manual motion, finite-port sweep, adjustable impact limit, safe assisted creep and replay settings passed'
);
