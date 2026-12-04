import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from '../src/missions.js';
import { frameError } from '../src/station-arm-kinematics.js';

export function verifyZenithDeparture({ world, confirmHome, th, wt, mt }) {
  const summit = th + ':TH_BARREL';
  const underside = mt + ':MT_FORE';
  let w = world({}, false);
  assert.equal(w.ops.command(wt, 'zenith').reason, 'large-required');
  w.act(th, 'grapple', summit);
  assert.equal(w.ops.state(th).base, underside);
  assert.equal(w.ops.state(th).contact, summit);
  assert.equal(w.ops.state(th).workingEnd, 'shoulder');
  assert.equal(w.ops.state(th).zenithReady, false);
  const locked = w.save();

  // An unsuccessful preflight must leave the original two physical locks and pose intact.
  const task = w.task(th),
    probe = task.probe;
  try {
    task.probe = () => ({ name: 'test obstruction' });
    assert.equal(w.ops.command(th, 'zenith').reason, 'zenith-path-blocked');
    assert.deepEqual(w.save().operations.arms[th], locked.operations.arms[th]);
    assert.deepEqual(task.angles, locked[th].angles);
  } finally {
    task.probe = probe;
  }
  w = world(locked, false);
  assert(w.ops.command(th, 'zenith').ok);
  for (let i = 0; i < 300 && w.ops.state(th).phase !== 'raising-to-zenith' && w.ops.busy; i++)
    w.ops.tick(0.12);
  assert.equal(w.ops.state(th).phase, 'raising-to-zenith');
  assert.equal(w.ops.state(th).base, summit);
  assert.equal(w.ops.state(th).contact, null);
  w.ops.tick(0.08);
  assert(w.ops.stop());
  const paused = w.save();
  w = world(paused, false);
  assert(w.ops.state(th).paused && w.ops.state(th).zenithRunning);
  assert.equal(w.ops.tick(0.3), false);
  assert.deepEqual(w.task(th).angles, paused[th].angles);
  assert(w.ops.resume());
  w.finish();

  function verifyWorkingArm() {
    const state = w.ops.state(th),
      rig = w.rigs.get(th),
      tool = w.ops.tool(th);
    assert.equal(state.base, summit);
    assert.equal(state.contact, null);
    assert(state.zenithReady && !state.zenithRunning && tool.canMove && !tool.needsDeploy);
    const support = tool.workingEnd === 'wrist' ? rig.baseTip : rig.tip;
    const fixture = w.ops.sites(th).find((site) => site.id === summit).object;
    support.updateWorldMatrix(true, false);
    fixture.updateWorldMatrix(true, false);
    assert(frameError(support.matrixWorld, fixture.matrixWorld).aligned);
    const height = (node) =>
      fixture.worldToLocal(node.getWorldPosition(new Vector3())).z / VIEW_UNITS_PER_METRE;
    assert(height(rig.joints[3].node) > 1.49, 'Elbow must clear the zenith face');
    assert(height(tool.tip) > 1.49, 'Free terminal must reach open space above the zenith face');
    const fixed = support.getWorldPosition(new Vector3());
    const before = tool.tip.getWorldPosition(new Vector3());
    for (const axis of ['right', 'up', 'forward', 'yaw']) {
      const step = w.ops.jogTool(th, { [axis]: 1 }, 0.08, { capture: false });
      assert(step.ok && step.moved, 'Free-end motion on ' + axis + ': ' + step.reason);
    }
    assert(tool.tip.getWorldPosition(new Vector3()).distanceTo(before) > 0.005);
    assert(support.getWorldPosition(new Vector3()).distanceTo(fixed) < 1e-5);
  }
  verifyWorkingArm();
  w.act(th, 'park');
  confirmHome(w, th);

  // One command from the native two-berth stow must include both the walk and the fly-out.
  w.act(th, 'zenith');
  verifyWorkingArm();
  verifyLivePickup(world(w.save(), false, true), th, confirmHome);
  w.act(th, 'park');
  confirmHome(w, th);

  // The operator may already have made Tianhe the support and relocked the
  // departing wrist. Retain that support when releasing the far end again.
  w = world(locked, false);
  w.act(th, 'step');
  w.act(th, 'grapple', underside);
  assert.equal(w.ops.state(th).base, summit);
  assert.equal(w.ops.state(th).contact, underside);
  assert(w.ops.command(th, 'zenith').ok);
  for (let i = 0; i < 1000 && w.ops.state(th).phase !== 'raising-to-zenith' && w.ops.busy; i++)
    w.ops.tick(0.16);
  assert.equal(w.ops.state(th).phase, 'raising-to-zenith');
  w.ops.tick(0.18);
  w.act(th, 'park');
  confirmHome(w, th);
  assert.equal(w.ops.state(th).wingAssist, null);
  verifyWristSupportedWork(world, th, summit, underside);
  verifySingleWing(world, locked, th);
}

function verifySingleWing(world, locked, th) {
  let w = world(locked, false);
  const { left, right } = w.wings[th];
  left.rotation.y = (75 * Math.PI) / 180;
  right.rotation.y = (-15 * Math.PI) / 180;
  w.station.updateMatrixWorld(true);
  const task = w.task(th),
    probe = task.probe;
  // Simulate a wider right wing at the departure. At neutral, verify the
  // actual station and full lift with the left wing still at 75 degrees.
  task.probe = (...args) => (Math.abs(right.rotation.y) > 0.01 ? right : probe(...args));
  assert(w.ops.command(th, 'zenith').ok);
  task.probe = probe;
  assert.equal(w.ops.state(th).wingAssist?.side, 'right');
  w.ops.tick(0.3);
  assert(right.rotation.y > (-15 * Math.PI) / 180);
  assert(w.ops.stop());
  w = world(w.save(), false);
  assert.equal(w.ops.state(th).wingAssist.side, 'right');
  assert(w.ops.resume());
  w.finish();
  assert(w.ops.state(th).zenithReady);
  assert.equal(w.wings[th].right.rotation.y, 0);
  assert.equal(w.wings[th].left.rotation.y, left.rotation.y);
  w.act(th, 'park');
  assert(Math.abs(w.wings[th].right.rotation.y - (-15 * Math.PI) / 180) < 1e-6);
  assert.equal(w.wings[th].left.rotation.y, left.rotation.y);
}

function verifyLivePickup(w, th, confirmHome) {
  const { ops, tracker } = w;
  assert(ops.state(th).zenithReady);
  const historical = ops.state(th).wingAssist;
  assert(historical, 'The original ascent needed a different wing angle');
  for (const [left, right, mounting] of [
    [100, -100, 'side'],
    [-176, 45, 'axial'],
  ]) {
    tracker.targets[th] = { roll: 0, left, right };
    tracker.advance(100);
    const live = { ...tracker.api.state.angles[th] };
    assert.equal(live.left, left);
    assert.equal(live.right, right);
    const before = w.task(th).angles.slice();
    // Ask for terminal clearance, as if the footplate or arrival were blocked.
    const blocked = () => w.task(th).angles.every((v, i) => Math.abs(v - before[i]) < 0.01);
    assert(ops.prepareEva(th, mounting, blocked).ok);
    ops.tick(0.1);
    assert.notDeepEqual(w.task(th).angles, before, 'Start moving without waiting for the wings');
    w.finish();
    assert(ops.evaEnd(th).ready);
    assert.deepEqual(tracker.api.state.angles[th], live);
    assert.deepEqual(ops.state(th).wingAssist, historical, 'Keep the saved corridor for descent');
  }
  w.act(th, 'park');
  confirmHome(w, th);
}

function verifyWristSupportedWork(world, th, summit, underside) {
  const saved = world({}, false).save();
  // In this inverse-kinematic solution the shoulder is locked to MT_FORE and
  // the wrist to TH_BARREL. Check both real faces before exercising the save.
  saved[th].angles = [
    -79.44431176, 36.14512598, 136.62282131, 132.35332541, -88.97591999, 36.14512604, 85.55580625,
  ];
  Object.assign(saved.operations.arms[th], {
    base: underside,
    contact: summit,
    departure: null,
    supportEnd: 'shoulder',
    berthLocked: false,
    grips: { shoulder: 1, wrist: 1 },
  });
  const w = world(saved, false),
    arm = w.rigs.get(th),
    task = w.task(th);
  w.wings[th].left.rotation.y = (75 * Math.PI) / 180;
  w.wings[th].left.updateWorldMatrix(true, true);
  function fit(end, id) {
    const face = w.ops.sites(th).find((site) => site.id === id).object;
    face.updateWorldMatrix(true, false);
    end.updateWorldMatrix(true, false);
    return frameError(end.matrixWorld, face.matrixWorld);
  }
  assert(fit(arm.tip, summit).aligned && fit(arm.baseTip, underside).aligned);
  assert.equal(task.probe(task.angles, task.angles), null);
  w.act(th, 'zenith');
  assert.equal(w.ops.state(th).workingEnd, 'shoulder');
  assert(w.ops.state(th).zenithReady && fit(arm.tip, summit).aligned);
  for (const axis of ['right', 'up', 'forward', 'pitch', 'roll', 'yaw'])
    for (const sign of [-1, 1]) {
      const result = w.ops.jogTool(th, { [axis]: sign }, 0.12, { capture: false });
      assert(result.ok && result.moved, 'Reverse-end jog ' + sign + ' ' + axis);
      assert(fit(arm.tip, summit).aligned);
    }
  // Drive the real free shoulder clear of the marked work corridor by hand,
  // then recover from this unrecorded posture with the wrist still attached.
  const offsets = [6, 0, 0, 8, 0, 0, 28];
  assert(task.move(task.angles.map((angle, i) => angle + offsets[i])));
  assert.equal(w.ops.state(th).zenithReady, false);
  w.act(th, 'zenith');
  assert(w.ops.state(th).zenithReady && fit(arm.tip, summit).aligned);
}
