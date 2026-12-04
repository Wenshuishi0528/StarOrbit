import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { angleDistance, createArmKinematics, frameError } from '../src/station-arm-kinematics.js';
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
const installationDirections = {
  right: [1, 0, 0],
  up: [0, 0, 1],
  forward: [0, 1, 0],
  pitch: [1, 0, 0],
  yaw: [0, 0, 1],
  roll: [0, 1, 0],
};
function jog(w, id, axis, fine = false, options = {}, sign = 1) {
  const tool = w.ops.tool(id),
    camera = tool.wrist,
    dt = 0.08,
    delta = new Vector3(
      ...(options.referenceBasis ? installationDirections : directions)[axis]
    ).multiplyScalar(sign);
  const p = camera.getWorldPosition(new Vector3()),
    r = camera.getWorldQuaternion(new Quaternion());
  const movingId = options.driveGroup === 'large' ? id : tool.armId;
  const before = [...w.task(movingId).angles],
    outcome = w.ops.jogTool(id, { [axis]: sign }, dt, { fine, ...options });
  assert(
    outcome.ok && outcome.moved,
    id + ' ' + axis + ' ' + outcome.reason + ' ' + outcome.blocker?.name
  );
  const basis = options.referenceBasis || r;
  const moved = camera
    .getWorldPosition(new Vector3())
    .sub(p)
    .applyQuaternion(basis.clone().invert())
    .divideScalar(VIEW_UNITS_PER_METRE);
  const turned = basis
    .clone()
    .invert()
    .multiply(camera.getWorldQuaternion(new Quaternion()))
    .multiply(r.clone().invert())
    .multiply(basis);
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
    angleDistance(before, w.task(movingId).angles) > 0.0001,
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
  const weak = (q) => forward([0.0004 * q[0]]),
    slow = servoStep(weak, [{ min: -90, max: 90 }], [0], { right: 1 }, 0.08);
  assert(slow.moved && slow.angles[0] > 0 && slow.angles[0] <= 35 * 0.08);
  const oblique = (q) => {
    const m = forward(q);
    m.elements[13] = m.elements[12] * 0.2;
    return m;
  };
  assert.equal(
    servoStep(oblique, joint, [0], { right: 1 }, 0.08).reason,
    'singular-pose',
    'An unreachable axis must not drift sideways'
  );
}
function verifyLimitedWentianDrive(world, wt) {
  for (const [axis, sign, count] of [
    ['pitch', 1, 12],
    ['up', -1, 10],
  ]) {
    const w = world({}, false);
    w.act(wt, 'deploy');
    const camera = w.ops.tool(wt).wrist,
      rig = w.rigs.get(wt);
    let travel = 0;
    for (let i = 0; i < count; i++) {
      const q = w.task(wt).angles.slice(),
        origin = camera.getWorldPosition(new Vector3()),
        before = camera.getWorldQuaternion(new Quaternion());
      const move = w.ops.jogTool(wt, { [axis]: sign }, 0.08);
      assert(move.moved, 'Wentian ' + axis + ' frame ' + i + ' rejected: ' + move.reason);
      assert(
        w
          .task(wt)
          .angles.every(
            (v, j) =>
              v >= rig.joints[j].min &&
              v <= rig.joints[j].max &&
              Math.abs(v - q[j]) <= 35 * 0.08 + 1e-8
          )
      );
      const local = before.clone().invert();
      const translation = camera
        .getWorldPosition(new Vector3())
        .sub(origin)
        .applyQuaternion(local)
        .divideScalar(VIEW_UNITS_PER_METRE);
      const turn = local.multiply(camera.getWorldQuaternion(new Quaternion()));
      if (axis === 'pitch') {
        const radians = 2 * Math.atan2(turn.x * Math.sign(turn.w), Math.abs(turn.w));
        assert(radians > 0 && translation.length() < 0.0001);
        assert(Math.hypot(turn.y, turn.z) < 0.00002);
        travel += radians;
      } else {
        assert(translation.y < 0 && Math.hypot(translation.x, translation.z) < 0.00002);
        assert(turn.angleTo(new Quaternion()) < 0.0001);
        travel -= translation.y;
      }
    }
    assert(travel > (axis === 'pitch' ? Math.PI / 30 : 0.07));
    assert(w.ops.jogTool(wt, { [axis]: -sign }, 0.08).moved, 'Reverse away from the boundary');
  }
}
function verifyCaptureControl({ world, th, wt, go, confirmHome }) {
  const site = (w, id, key) => w.ops.sites(id).find((s) => s.id === key).object;
  // Use the real seven joints, brackets and collision checks to enter the
  // capture envelope with a deliberate transverse offset and clock error.
  function approach(w, id, frame, metres, degrees) {
    const rig = w.rigs.get(id),
      task = w.task(id),
      state = w.ops.state(id),
      anchor = site(w, id, state.base),
      kin = createArmKinematics(rig);
    frame.updateWorldMatrix(true, false);
    const target = frame.matrixWorld
      .clone()
      .multiply(
        new Matrix4().makeTranslation(
          0.011 * VIEW_UNITS_PER_METRE,
          0,
          metres * VIEW_UNITS_PER_METRE
        )
      )
      .multiply(new Matrix4().makeRotationZ((degrees * Math.PI) / 180));
    const q = kin.solve(kin.localGoal(target, anchor.matrixWorld, 'shoulder'), task.angles, {
      limit: 1,
      seeds: 0,
    })[0];
    assert(q && task.move(q), 'Physical approach to ' + frame.name + ': ' + task.blockedBy);
  }
  let w = world({}, false);
  const berth = th + ':TH_RESOURCE';
  assert.equal(w.ops.capture(th, berth).reason, 'needs-deploy');
  w.act(th, 'deploy');
  const away = w.task(th).angles.slice();
  assert.equal(w.ops.capture(th, berth).reason, 'outside-capture-window');
  assert.deepEqual(w.task(th).angles, away);
  go(w, th, berth);
  w.act(th, 'release');
  assert.equal(w.ops.capture(th, berth).reason, 'needs-deploy');
  w.act(th, 'unberth');
  const frame = site(w, th, berth);
  approach(w, th, frame, 0.065, 3.5);
  assert(!w.ops.captureProbe(th, berth, 2).inside);
  assert(w.ops.captureProbe(th, berth, 5).inside);
  const ref = frame.getWorldQuaternion(new Quaternion());
  assert(
    !w.ops.jogTool(th, { up: 1 }, 0.04, { capture: true, targetId: berth, referenceBasis: ref })
      .captured
  );
  const outcome = w.ops.jogTool(th, { up: -1 }, 0.04, {
    capture: true,
    targetId: berth,
    referenceBasis: ref,
  });
  assert(outcome.captured && w.ops.busy && !w.ops.state(th).contact);
  w.ops.tick(0.24);
  w.ops.stop();
  w = world(w.save(), false);
  assert(w.ops.state(th).paused);
  w.ops.resume();
  w.finish();
  assert.equal(w.ops.state(th).contact, berth);
  assert(w.ops.metrics(th, berth).metres < 0.001);
  w.act(th, 'park');
  confirmHome(w, th);

  w = world({}, true);
  w.act(th, 'unberth');
  const task = w.task(th),
    camera = th + ':camera';
  for (const q of task.plan(w.rigs.get(th).poses.rack)) assert(task.move(q));
  approach(w, th, task.fixtures.rack, 0.032, 2);
  assert(!task.capture());
  assert(w.ops.capture(th, camera, 5).captured && task.payloadAt === 'rack');
  w.finish();
  assert.equal(task.payloadAt, 'held');
  for (const q of task.plan(w.rigs.get(th).poses.A)) assert(task.move(q));
  approach(w, th, task.fixtures.A, 0.03, 2);
  assert(w.ops.capture(th, camera, 5).captured);
  w.finish();
  assert.equal(task.payloadAt, 'A');
  assert(!w.ops.capture(th, camera, 5).ok, 'The just-deposited camera must not be captured again');
  // Crossing the capture boundary rearms the physical fixture even if
  // assistance was switched off while the pilot withdrew.
  approach(w, th, task.fixtures.A, 0.15, 2);
  approach(w, th, task.fixtures.A, 0.03, 2);
  assert(w.ops.capture(th, camera, 5).captured);
  w.finish();
  assert.equal(task.payloadAt, 'held');

  w = world({}, false);
  w.act(th, 'assemble', wt);
  const native = wt + ':home-base',
    base = site(w, wt, native);
  const opts = {
    capture: true,
    targetId: native,
    referenceBasis: base.getWorldQuaternion(new Quaternion()),
  };
  assert(!w.ops.captureProbe(th, native).inside);
  let joined = null;
  for (let i = 0; !joined?.captured && i < 25; i++) {
    joined = w.ops.jogTool(th, { up: -1 }, 0.08, opts);
    assert(joined.ok, joined.reason);
  }
  assert(joined?.captured && w.ops.busy);
  w.finish();
  assert.equal(w.ops.state(wt).contact, native);
  assert(w.ops.metrics(wt, native).aligned && w.ops.pairMetrics(th, wt).aligned);
  assert(w.ops.parkAll().ok);
  w.finish();
  confirmHome(w, th);
  confirmHome(w, wt);
}
export function verifyWristAndStow({ world, confirmHome, couple, go, th, wt, remote }) {
  verifyCaptureControl({ world, th, wt, go, confirmHome });
  safeStopSolver();
  verifyLimitedWentianDrive(world, wt);
  let w = world({}, false);
  const permanent = ['CSS_COUPLER', 'CSS_SITE_TH_RESOURCE', 'ARM_WT_HOME_BASE'].map((name) =>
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
      // The 5.3 m-wide flight outline crosses this pose at -45 degrees.
      const crossingAngle = -Math.PI / 4;
      w.wings[th].right.rotation.y = crossingAngle;
      w.station.updateMatrixWorld(true);
      const before = w.task(id).angles.slice(),
        outcome = w.ops.jogTool(id, { right: 1 }, 0.08);
      assert.equal(outcome.reason, 'obstructed');
      assert(w.wings[th].right.getObjectByName(outcome.blocker.name)?.isMesh);
      assert.deepEqual(w.task(id).angles, before);
      assert.equal(w.wings[th].right.rotation.y, crossingAngle);
      w.wings[th].right.rotation.y = 0;
      w.station.updateMatrixWorld(true);
    }
    w.act(id, 'park');
    confirmHome(w, id);
  }

  w = world({}, false);
  go(w, th, 'TH:TH_RESOURCE');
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

  // Full program, pause/resume across both locking phases, and independently
  // command all six axes of the optical centre using each control group.
  w = world({}, false);
  assert(w.ops.command(th, 'assemble', wt).ok);
  while (w.ops.busy && w.ops.state(th).coupler !== 'large') w.ops.tick(0.5);
  assert(w.ops.busy && w.ops.state(th).coupler === 'large');
  w.ops.stop();
  w = world(w.save(), false);
  assert(w.ops.state(th).paused);
  w.ops.resume();
  w.finish();
  assert(w.ops.state(th).combined && !w.ops.tool(th).needsDeploy);
  const referenceBasis = new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 1.17);
  for (const driveGroup of ['large', 'small', 'both']) {
    for (const basis of [undefined, referenceBasis]) {
      const opts = { driveGroup, referenceBasis: basis };
      const fixed = driveGroup === 'small' ? th : driveGroup === 'large' ? wt : null;
      const start = fixed ? w.task(fixed).angles.slice() : null;
      for (const axis of Object.keys(directions)) {
        jog(w, th, axis, true, opts, 1);
        jog(w, th, axis, true, opts, -1);
      }
      if (fixed) assert.deepEqual(w.task(fixed).angles, start);
      assert(w.ops.pairMetrics(th, wt).aligned);
    }
  }
  const legacy = w.save();
  delete legacy.operations.layout;
  legacy[th].payloadAt = 'A';
  legacy[th].pan = 29;
  const updated = world(legacy, false);
  confirmHome(updated, th);
  confirmHome(updated, wt);
  assert.equal(updated.ops.state(th).coupler, 'rack');
  assert.equal(updated.ops.state(th).reason, 'layout-updated');
  assert.equal(updated.task(th).payloadAt, 'A');
  assert.equal(updated.task(th).pan, 29);
  assert(w.ops.parkAll().ok);
  w.finish();
  confirmHome(w, th);
  confirmHome(w, wt);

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
