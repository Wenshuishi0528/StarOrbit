import assert from 'node:assert/strict';
import { BoxGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { SolarTracker } from '../src/solar.js';
import { createArmWingDrive } from '../src/station-arm-solar.js';

function outboardVertex(wing) {
  const edge = new Vector3(),
    point = new Vector3();
  let farthest = -1;
  wing.updateWorldMatrix(true, true);
  wing.traverse((part) => {
    if (!part.isMesh) return;
    const positions = part.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(part.matrixWorld);
      wing.worldToLocal(point);
      const radiusSq = point.x ** 2 + point.z ** 2;
      if (radiusSq > farthest) {
        farthest = radiusSq;
        edge.copy(point);
      }
    }
  });
  return edge;
}

function verifyReverseArc() {
  const core = new Group(),
    pivot = new Group(),
    visitor = new Group();
  pivot.name = 'pitch_TH_L';
  const blade = new Mesh(new BoxGeometry(0.35, 1, 0.35), new MeshBasicMaterial());
  blade.position.x = 5;
  pivot.add(blade);
  core.add(pivot);
  const stop = blade.clone();
  visitor.add(stop);
  pivot.rotation.y = MathUtils.degToRad(24);
  blade.getWorldPosition(stop.position);
  pivot.rotation.y = 0;
  const drive = createArmWingDrive({ core, visitor }),
    arms = new Map(),
    route = {};
  let angle = 0;
  for (let i = 0; i < 16 && angle !== 45; i++) {
    const move = drive.stepToward('core', 'left', angle, 45, 27, arms, route);
    assert(!move.hit);
    if (i === 0) assert.equal(move.angle, -27);
    assert.equal(drive.sweep('core', angle, move.angle, arms), null);
    angle = move.angle;
    drive.set('core', angle);
  }
  assert.equal(angle, 45);
}

export function verifyCoordinatedWing(world, th, confirmHome) {
  verifyReverseArc();
  const wt = 'TH_WENTIAN',
    mt = 'TH_MENGTIAN';
  // Run the real tracker and arm controller on the same joints. Mission time
  // can keep advancing with a paused route or with both grippers latched.
  let live = world({}, false, true);
  const sun = (w, left, right, seconds) => {
    w.tracker.targets[th] = { roll: 0, left, right };
    w.tracker.advance(seconds);
    return ['left', 'right'].map((side) => w.tracker.api.state.angles[th][side]);
  };
  assert.deepEqual(sun(live, 36, 40, 20), [36, 40]);
  assert(live.ops.command(th, 'grapple', mt + ':MT_FORE').ok);
  live.ops.tick(1);
  assert(live.ops.stop());
  assert.equal(live.tracker.heldAngle(th), undefined);
  const frozenArm = live.task(th).angles.slice();
  assert.deepEqual(sun(live, 100, 100, 2), [39, 43]);
  assert.deepEqual(live.task(th).angles, frozenArm);
  const interruptedLive = live.save();
  live = world(interruptedLive, false, true);
  assert.deepEqual(sun(live, 100, 100, 0), [39, 43]);
  live.ops.resume();
  const trafficVisitor = new Group();
  const tip = outboardVertex(live.wings[th].right);
  const wing = createArmWingDrive(live.groups);
  const temporary = new Mesh(new BoxGeometry(0.35, 0.35, 0.35), new MeshBasicMaterial());
  trafficVisitor.add(temporary);
  wing.preview(
    th,
    37,
    () =>
      temporary.position.copy(live.station.worldToLocal(live.wings[th].right.localToWorld(tip))),
    'right'
  );
  live.station.add(trafficVisitor);
  live.groups.trafficVisitor = trafficVisitor;
  live.ops.tick(1);
  assert.deepEqual(live.task(th).angles, frozenArm);
  const [clearSide, blockedSide] = sun(live, 100, 100, 2);
  assert.equal(clearSide, 36);
  assert(blockedSide >= 40 && blockedSide <= 43);
  live.ops.tick(1);
  assert.equal(live.ops.state(th).phase, 'waiting-wing-clearance');
  assert.deepEqual(live.task(th).angles, frozenArm);
  trafficVisitor.removeFromParent();
  delete live.groups.trafficVisitor;
  live.finish();
  assert.deepEqual(
    ['left', 'right'].map((side) => live.tracker.heldAngle(th, side)),
    [undefined, undefined]
  );
  assert.equal(live.ops.state(th).contact, mt + ':MT_FORE');
  assert.deepEqual(sun(live, 30, 34, 3), [9, 9]);
  live.act(th, 'grapple', mt + ':MT_FLAG');
  assert.equal(live.ops.state(th).base, mt + ':MT_FORE');
  assert.deepEqual(sun(live, 57, 68, 1), [3, 3]);
  live.act(th, 'park');
  confirmHome(live, th);
  assert.deepEqual(sun(live, 57, 68, 30), [57, 68]);
  assert(!live.ops.snapshot().workWings);
  // At 100° both short wings admit the rack pickup, but the subsequent
  // small-arm approach is blocked. Reserve clearance before either arm
  // leaves home, including if tracking advances while the job is paused.
  const pairing = world({}, false, true);
  assert.deepEqual(sun(pairing, 100, 100, 40), [100, 100]);
  assert(pairing.ops.command(th, 'assemble', wt).ok);
  assert.equal(pairing.ops.state(th).phase, 'clearing-work-wings');
  pairing.ops.tick(2);
  assert(pairing.ops.stop());
  assert.deepEqual(sun(pairing, 120, 120, 3), [103, 103]);
  pairing.ops.resume();
  pairing.finish();
  assert(pairing.ops.evaEnd(wt).ready && pairing.ops.pairMetrics(th, wt).aligned);
  assert.equal(pairing.tracker.heldAngle(th), undefined);
  sun(pairing, 120, 120, 5);
  pairing.act(th, 'separate');
  assert(!pairing.ops.evaEnd(wt).combined);
  assert(pairing.ops.parkAll().ok);
  pairing.finish();
  confirmHome(pairing, th);
  confirmHome(pairing, wt);
  assert(!pairing.ops.snapshot().workWings);
  assert.deepEqual(sun(pairing, 120, 120, 45), [120, 120]);
  const deployed = {
    [th]: [0, 93.27, 93.27],
    [wt]: [93.27, -11.16, -11.16],
    [mt]: [-93.27, 11.16, 11.16],
  };
  function inSunlight(saved = {}) {
    const w = world(saved, false);
    for (const [id, [roll, left, right]] of Object.entries(deployed)) {
      if (saved.operations?.workWings?.[id]) continue;
      const wing = w.wings[id];
      if (id !== th) wing.left.parent.rotation.x = MathUtils.degToRad(roll);
      wing.left.rotation.y = MathUtils.degToRad(left);
      wing.right.rotation.y = MathUtils.degToRad(right);
    }
    w.station.updateMatrixWorld(true);
    return w;
  }
  // These angles were captured from the normal desktop entry with tracking
  // enabled. Each Tianhe wing blocks a different leg of the surface walk.
  let tracked = inSunlight();
  assert(tracked.ops.command(th, 'grapple', mt + ':MT_FORE').ok);
  assert.equal(tracked.ops.state(th).phase, 'clearing-work-wings');
  tracked.ops.tick(0.4);
  const angle = tracked.wings[th].right.rotation.y;
  assert(angle < MathUtils.degToRad(93.27) && angle > 0);
  assert.equal(tracked.wings[th].left.rotation.y, angle);
  assert(tracked.ops.stop());
  const halted = tracked.save();
  tracked = inSunlight(halted);
  assert.equal(tracked.wings[th].right.rotation.y, angle);
  assert.equal(tracked.ops.tick(1), false);
  tracked.ops.resume();
  tracked.finish();
  assert.equal(tracked.ops.state(th).contact, mt + ':MT_FORE');
  tracked.act(th, 'grapple', mt + ':MT_FLAG');
  assert.equal(tracked.ops.state(th).base, mt + ':MT_FORE');
  assert.equal(tracked.ops.state(th).contact, mt + ':MT_FLAG');
  assert.equal(tracked.wings[th].right.rotation.y, 0);
  assert.equal(tracked.wings[wt].left.parent.rotation.x, MathUtils.degToRad(93.27));
  tracked.act(th, 'park');
  assert(Math.abs(tracked.wings[th].right.rotation.y - MathUtils.degToRad(93.27)) < 1e-10);
  assert(!tracked.ops.snapshot().workWings);
  tracked = inSunlight(halted);
  tracked.act(th, 'park');
  confirmHome(tracked, th);
  assert(!tracked.ops.snapshot().workWings);
  tracked = inSunlight(halted);
  assert(tracked.ops.command(th, 'queue-site', wt + ':WT_NODE_FLANK').ok);
  tracked.ops.resume();
  tracked.finish();
  assert.equal(tracked.ops.state(th).base, wt + ':WT_FORE');
  assert.equal(tracked.ops.state(th).contact, wt + ':WT_NODE_FLANK');
  tracked = inSunlight(halted);
  assert(tracked.ops.command(th, 'queue-site', th + ':home-base').ok);
  tracked.ops.resume();
  tracked.finish();
  assert(!tracked.ops.snapshot().workWings);
  tracked = inSunlight();
  assert(tracked.ops.command(th, 'grapple', wt + ':WT_FORE').ok);
  tracked.ops.tick(0.4);
  tracked.remove(wt);
  assert(tracked.ops.restoringWorkWings);
  for (let i = 0; i < 100 && tracked.ops.busy; i++) tracked.ops.tick(0.4);
  assert(!tracked.ops.snapshot().workWings);
  assert.equal(tracked.ops.reason, 'support-removed');

  function isolated(save = {}) {
    const core = world(save, false);
    for (const id of Object.keys(core.groups)) if (id !== th) core.remove(id);
    return core;
  }
  let w = isolated();
  const zenith = th + ':TH_BARREL';
  assert.deepEqual(w.ops.inspect(th, zenith).walkVia, [
    th + ':home-park',
    th + ':TH_RESOURCE',
    th + ':home-base',
  ]);
  assert(w.ops.command(th, 'grapple', zenith).ok);
  for (let i = 0; i < 1500 && w.ops.state(th).phase !== 'clearing-solar-wing'; i++) w.ops.tick(0.4);
  assert.equal(w.ops.state(th).phase, 'clearing-solar-wing');
  w.ops.tick(0.4);
  const partialWing = w.wings[th].left.rotation.y;
  assert(partialWing > 0 && partialWing < Math.PI / 2);
  w.ops.stop();
  const interrupted = w.save();
  w = isolated(interrupted);
  assert.equal(w.wings[th].left.rotation.y, partialWing);
  assert.equal(w.ops.tick(1), false);
  w.ops.resume();
  w.finish();
  assert.equal(w.ops.state(th).contact, zenith);
  assert.equal(w.wings[th].left.rotation.y, Math.PI / 2);
  assert.equal(w.wings[th].right.rotation.y, 0);
  assert.equal(w.ops.state(th).base, th + ':home-base');
  assert.equal(w.ops.state(th).workingEnd, 'shoulder');
  assert(w.ops.metrics(th, zenith).metres < 0.001);
  w.act(th, 'step');
  w.act(th, 'park');
  confirmHome(w, th);
  assert.equal(w.wings[th].left.rotation.y, 0);
  assert.equal(w.ops.state(th).wingAssist, null);
  const cancel = isolated(interrupted);
  cancel.act(th, 'park');
  confirmHome(cancel, th);
  assert.equal(cancel.wings[th].left.rotation.y, 0);

  const alreadyClear = isolated();
  alreadyClear.wings[th].left.rotation.y = Math.PI / 2;
  alreadyClear.station.updateMatrixWorld(true);
  alreadyClear.act(th, 'grapple', zenith);
  assert.equal(alreadyClear.ops.state(th).wingAssist, null);
  alreadyClear.act(th, 'park');
  assert.equal(alreadyClear.wings[th].left.rotation.y, Math.PI / 2);
  // A visiting object enters the swept volume after the program has started.
  const blocked = isolated(interrupted);
  blocked.ops.resume();
  const left = blocked.wings[th].left,
    visitor = new Group();
  const mesh = new Mesh(new BoxGeometry(0.6, 0.6, 0.6), new MeshBasicMaterial());
  mesh.name = 'Test visiting spacecraft';
  visitor.add(mesh);
  blocked.station.add(visitor);
  blocked.groups.visitor = visitor;
  // Pick a real outboard vertex and put the visitor there at 24 degrees.
  const edge = outboardVertex(left);
  const prior = left.rotation.y;
  left.rotation.y = MathUtils.degToRad(24);
  left.updateWorldMatrix(true, true);
  mesh.position.copy(blocked.station.worldToLocal(left.localToWorld(edge)));
  left.rotation.y = prior;
  blocked.station.updateMatrixWorld(true);
  for (let i = 0; i < 120 && blocked.ops.busy; i++) blocked.ops.tick(0.4);
  assert.equal(blocked.ops.state(th).reason, 'solar-wing-obstructed');
  assert.equal(blocked.ops.state(th).blocker, mesh);
  assert(left.rotation.y > prior && left.rotation.y < MathUtils.degToRad(24));
  visitor.removeFromParent();
  delete blocked.groups.visitor;
  blocked.act(th, 'grapple', zenith);
  blocked.act(th, 'park');
  confirmHome(blocked, th);
  assert.equal(left.rotation.y, 0);

  const angles = { roll: 0, left: 0, right: 0 };
  const tracker = new SolarTracker({
    state: { angles: { [th]: angles } },
    rig: blocked.wings,
    groups: blocked.groups,
    model: blocked.station,
    types: { [th]: 'TH' },
  });
  tracker.rebuild();
  tracker.targets[th] = { roll: 0, left: -45, right: 30 };
  tracker.armWing(th, 34);
  tracker.advance(20, true);
  assert.equal(angles.left, 34);
  assert.equal(angles.right, 30);
  assert.equal(left.rotation.y, MathUtils.degToRad(34));
  tracker.armWing(th, null);
  tracker.advance(20, true);
  assert.equal(angles.left, -45);

  const right = blocked.wings[th].right;
  const drive = createArmWingDrive(blocked.groups, (...args) => tracker.armWing(...args));
  drive.set(th, -17, 'left');
  drive.set(th, 8, 'right');
  tracker.advance(20, true);
  assert.deepEqual([angles.left, angles.right], [-17, 8]);
  drive.set(th, null, 'left');
  tracker.advance(20, true);
  assert.deepEqual([angles.left, angles.right], [-45, 8]);
  assert.equal(right.rotation.y, MathUtils.degToRad(8));
  assert.equal(tracker.heldAngle(th, 'right'), 8);

  // The visitor touches only the middle of the right wing's sweep.
  const rightEdge = outboardVertex(right);
  const rightBefore = right.rotation.y;
  drive.preview(
    th,
    24,
    () => {
      mesh.position.copy(blocked.station.worldToLocal(right.localToWorld(rightEdge)));
    },
    'right'
  );
  blocked.station.add(visitor);
  blocked.groups.visitor = visitor;
  const arms = new Map([[th, { rig: blocked.rigs.get(th), task: blocked.task(th) }]]);
  assert.equal(drive.sweep(th, 0, 0, arms, 'right'), null);
  assert.equal(drive.sweep(th, 45, 45, arms, 'right'), null);
  assert.equal(drive.sweep(th, 0, 45, arms, 'right'), mesh);
  const route = {};
  const limit = drive.stepToward(th, 'right', 0, 24, 100, arms, route);
  assert.equal(limit.hit, mesh);
  assert(limit.angle > 0 && limit.angle < 24);
  assert.equal(drive.sweep(th, 0, limit.angle, arms, 'right'), null);
  assert.equal(drive.stepToward(th, 'left', 0, 24, 6, arms, {}).angle, 6);
  assert.equal(right.rotation.y, rightBefore);
  assert.equal(left.rotation.y, MathUtils.degToRad(-45));
  visitor.removeFromParent();
  delete blocked.groups.visitor;
  assert.throws(
    () =>
      drive.preview(
        th,
        18,
        () => {
          throw new Error('interrupted preview');
        },
        'right'
      ),
    /interrupted preview/
  );
  assert.equal(right.rotation.y, rightBefore);
  assert.equal(drive.sweep(th, 0, 45, arms, 'right'), null);
  assert.equal(drive.stepToward(th, 'right', limit.angle, 24, 100, arms, route).angle, 24);
  drive.set(th, null, 'right');
  tracker.advance(20, true);
  assert.equal(angles.right, 30);

  drive.set(th, 12, 'right');
  drive.set(th, -18, 'left');
  tracker.solve([1, 0, 0], false);
  tracker.advance(20, true);
  assert.deepEqual([angles.left, angles.right], [-18, 12]);
  const liveTarget = tracker.references[th].right;
  assert.equal(tracker.targets[th].right, liveTarget);
  drive.set(th, null, 'right');
  tracker.advance(20, true);
  assert.equal(angles.right, liveTarget);
  assert.equal(angles.left, -18);
  blocked.remove(th);
  blocked.reinstall(th);
  tracker.rebuild();
  assert.equal(tracker.heldAngle(th, 'left'), undefined);
}
