import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { angleDistance, frameError } from '../src/station-arm-kinematics.js';
import { servoStep } from '../src/station-arm-servo.js';
import { VIEW_UNITS_PER_METRE } from '../src/missions.js';

const directions = {
  right: [1, 0, 0],
  up: [0, 1, 0],
  forward: [0, 0, -1],
  pitch: [1, 0, 0],
  yaw: [0, 1, 0],
  roll: [0, 0, -1],
};
function jog(w, id, axis, fine = false) {
  const tool = w.ops.tool(id),
    camera = tool.wrist,
    dt = 0.08,
    delta = new Vector3(...directions[axis]);
  const p = camera.getWorldPosition(new Vector3()),
    r = camera.getWorldQuaternion(new Quaternion());
  const before = [...w.task(tool.armId).angles],
    outcome = w.ops.jogTool(id, { [axis]: 1 }, dt, { fine });
  assert(
    outcome.ok && outcome.moved,
    id + ' ' + axis + ' ' + outcome.reason + ' ' + outcome.blocker?.name
  );
  const moved = camera
    .getWorldPosition(new Vector3())
    .sub(p)
    .applyQuaternion(r.clone().invert())
    .divideScalar(VIEW_UNITS_PER_METRE);
  const turned = r.invert().multiply(camera.getWorldQuaternion(new Quaternion()));
  const scale = fine ? 0.2 : 1;
  const spatial = ['right', 'up', 'forward'].includes(axis);
  const expectedTurn = spatial
    ? new Quaternion()
    : new Quaternion().setFromAxisAngle(delta, ((14 * Math.PI) / 180) * dt * scale);
  const expectedDisplacement = spatial ? delta.multiplyScalar(0.22 * dt * scale) : new Vector3();
  assert(
    moved.distanceTo(expectedDisplacement) < 0.0005,
    id + ' ' + axis + ' optical displacement ' + moved.toArray()
  );
  assert(turned.angleTo(expectedTurn) < 0.0009, id + ' ' + axis + ' optical rotation');
  assert(
    angleDistance(before, w.task(tool.armId).angles) > 0.0001,
    'Real joint angles must drive the image'
  );
}
function sceneTeaching(station) {
  const names = [];
  station.traverse((n) => {
    if (n.name === 'StationArmExercise' || n.name === 'StationArmCameraPayload') names.push(n.name);
  });
  return names;
}
function safeStopSolver() {
  const forward = (q) => new Matrix4().makeTranslation(q[0] * VIEW_UNITS_PER_METRE, 0, 0);
  const joint = [{ min: -1, max: 1 }];
  assert.equal(servoStep(forward, joint, [1], { right: 1 }, 0.08).reason, 'joint-limit');
  assert.equal(servoStep(forward, joint, [0.3], { up: 1 }, 0.08).reason, 'singular-pose');
  assert(
    servoStep(forward, joint, [1], { right: -1 }, 0.08).moved,
    'A joint on its stop can back away'
  );
}
export function verifyWristAndStow({ world, confirmHome, couple, go, th, wt, remote }) {
  safeStopSolver();
  let w = world({}, false);
  const permanent = ['CSS_COUPLER', 'CSS_SITE_TH_NODE', 'ARM_WT_HOME_BASE'].map((name) =>
    w.station.getObjectByName(name)
  );
  assert(permanent.every(Boolean));
  for (const id of [th, wt]) {
    const task = w.task(id);
    assert.equal(task.kit, null);
    assert.equal(task.payload, null);
    assert.equal(task.furniture().length, 0);
    assert(w.ops.state(id).berthLocked);
    assert.deepEqual(w.ops.snapshot().arms[id].grips, { shoulder: 1, wrist: 1 });
    assert(w.ops.tool(id).needsDeploy);
    assert.equal(w.ops.jogTool(id, { forward: 1 }, 0.08).reason, 'needs-deploy');
  }
  assert.deepEqual(sceneTeaching(w.station), []);
  w.ops.setTraining(th, true);
  const camera = w.task(th).payload.object,
    originalFrame = w.task(th).fixtures.A.matrixWorld.clone();
  assert(camera.parent);
  assert.deepEqual(Object.keys(w.task(th).fixtures), ['rack', 'A', 'B']);
  assert(w.task(th).furniture().length > 0 && w.task(wt).kit === null);
  w.ops.hideTraining();
  assert.deepEqual(sceneTeaching(w.station), []);
  assert.equal(w.task(th).furniture().length, 0);
  w.ops.setTraining(th, true);
  assert.equal(w.task(th).payload.object, camera);
  w.ops.hideTraining();
  for (const p of permanent) assert.equal(w.station.getObjectByName(p.name), p);
  assert(w.ops.command(th, 'unberth').ok);
  w.ops.tick(0.46);
  const partial = w.save();
  assert(
    partial.operations.arms[th].grips.wrist > 0 && partial.operations.arms[th].grips.wrist < 1
  );
  assert.equal(partial.operations.arms[th].berthLocked, true);
  assert.deepEqual(w.task(th).angles, Array(7).fill(0));
  w = world(partial, false);
  assert.equal(w.ops.snapshot().arms[th].grips.wrist, partial.operations.arms[th].grips.wrist);
  assert(w.ops.parkAll().ok);
  w.finish();
  confirmHome(w, th);

  for (const id of [th, wt]) {
    w.act(id, 'deploy');
    assert(!w.ops.tool(id).needsDeploy);
    const base = w.rigs.get(id).baseTip,
      origin = base.matrixWorld.clone(),
      q = w.task(id).angles.slice();
    assert.equal(w.ops.jogTool(id, { right: 1 }, 0.08, { paused: true }).reason, 'paused');
    assert(!w.ops.jogTool(id, { right: 1 }, 0).moved && !w.ops.jogTool(id, {}, 0.08).moved);
    assert.deepEqual(w.task(id).angles, q);
    for (const key of Object.keys(directions)) jog(w, id, key);
    jog(w, id, 'right', true);
    for (let frame = 0; frame < 6; frame++) jog(w, id, 'up');
    assert(frameError(origin, base.matrixWorld).metres < 0.000001);
    if (id === wt) {
      w.wings[th].right.rotation.y = -Math.PI / 4;
      w.station.updateMatrixWorld(true);
      const before = w.task(id).angles.slice(),
        outcome = w.ops.jogTool(id, { right: 1 }, 0.08);
      assert.equal(outcome.reason, 'obstructed');
      assert(w.wings[th].right.getObjectByName(outcome.blocker.name)?.isMesh);
      assert.deepEqual(w.task(id).angles, before);
      assert.equal(w.wings[th].right.rotation.y, -Math.PI / 4);
      w.wings[th].right.rotation.y = 0;
      w.station.updateMatrixWorld(true);
    }
    w.act(id, 'park');
    confirmHome(w, id);
  }

  w = world({}, false);
  go(w, th, 'TH:TH_BARREL');
  assert.equal(w.ops.jogTool(th, { up: 1 }, 0.08).reason, 'end-occupied');
  w.act(th, 'step');
  assert.equal(w.ops.tool(th).wrist, w.rigs.get(th).baseCamera);
  assert.equal(w.task(th).kit, null);
  const armPose = w.rigs.get(th).mobile.matrixWorld.clone();
  w.ops.setTraining(th, true);
  assert(frameError(originalFrame, w.task(th).fixtures.A.matrixWorld).metres < 1e-7);
  assert(frameError(armPose, w.rigs.get(th).mobile.matrixWorld).metres < 1e-7);
  w.ops.hideTraining();
  w.act(th, 'deploy');
  const support = w.rigs.get(th).tip.matrixWorld.clone();
  for (const key of Object.keys(directions)) jog(w, th, key);
  assert(frameError(support, w.rigs.get(th).tip.matrixWorld).metres < 1e-7);
  assert(w.ops.parkAll().ok);
  w.finish();
  confirmHome(w, th);

  w = world({}, false);
  couple(w);
  const small = w.rigs.get(wt).mobile;
  assert.equal(w.ops.tool(th).wrist, w.rigs.get(wt).baseCamera);
  assert.equal(w.ops.tool(wt).wrist, w.ops.tool(th).wrist);
  w.act(th, 'deploy');
  const beforeLarge = w.task(th).angles.slice(),
    beforeSmall = w.task(wt).angles.slice();
  for (const [i, key] of Object.keys(directions).entries()) jog(w, i % 2 ? th : wt, key);
  assert(
    angleDistance(beforeLarge, w.task(th).angles) > 0.01 &&
      angleDistance(beforeSmall, w.task(wt).angles) > 0.01
  );
  assert.equal(w.rigs.get(wt).mobile, small);
  assert(w.ops.pairMetrics(th, wt).aligned);
  assert(w.ops.command(wt, 'grapple', remote).ok);
  for (let i = 0; i < 23; i++) w.ops.tick(0.2);
  w.ops.stop();
  w = world(w.save(), false);
  assert(w.ops.state(th).paused);
  assert(w.ops.parkAll().ok);
  w.finish();
  confirmHome(w, th);
  confirmHome(w, wt);
  assert.equal(w.ops.state(th).coupler, 'rack');

  for (const state of ['closing', 'held', 'opening']) {
    w = world({}, false);
    const rig = w.rigs.get(th),
      task = w.task(th);
    w.ops.setTraining(th, true);
    w.act(th, 'unberth');
    for (const q of task.plan(rig.poses.rack)) assert(task.move(q));
    assert(task.capture());
    task.updateGrip(state === 'closing' ? 0.61 : 2);
    if (state === 'opening') {
      for (const q of task.plan(rig.poses.A)) assert(task.move(q));
      assert(task.capture());
      task.updateGrip(0.55);
    }
    const saved = w.save();
    w = world(saved, false);
    assert.equal(w.task(th).kit, null);
    assert.deepEqual(sceneTeaching(w.station), []);
    assert(w.ops.parkAll().ok);
    for (let t = 0; t < 6; t++) w.ops.tick(0.15);
    w.ops.stop();
    w = world(w.save(), false);
    w.ops.resume();
    w.finish();
    assert.equal(w.task(th).payloadAt, 'A');
    assert.deepEqual(sceneTeaching(w.station), []);
    confirmHome(w, th);
    confirmHome(w, wt);
    w.ops.setTraining(th, true);
    assert.equal(w.task(th).payload.object.parent, w.task(th).fixtures.A);
  }
}
