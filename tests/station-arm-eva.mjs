import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { readArmRig, createArmExercise, stationObstacles } from '../src/station-arm-rig.js';
import { createStationArmOperations } from '../src/station-arm-operations.js';
import { frameError } from '../src/station-arm-kinematics.js';

const bytes = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  ''
);
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
function station(slots) {
  const model = new Group(),
    groups = {},
    rigs = new Map(),
    tasks = new Map();
  const assembly = describeAssembly(slots),
    poses = placementMatrices(meta, assembly);
  for (const { id, type } of assembly.instances) {
    const group = scene.getObjectByName('module_' + type).clone(true);
    model.add(group);
    poses.get(id).decompose(group.position, group.quaternion, group.scale);
    const rig = readArmRig(group, type);
    if (rig) rigs.set(id, rig);
    groups[id] = group;
  }
  model.updateMatrixWorld(true);
  const obstacles = stationObstacles(groups, {});
  function task(id) {
    if (!tasks.has(id)) tasks.set(id, createArmExercise(rigs.get(id), null, obstacles));
    return tasks.get(id);
  }
  const ops = createStationArmOperations({ groups, rigs, exercise: task });
  function finish(result) {
    assert(result.ok, [result.reason, result.blocker?.name].join(' '));
    for (let i = 0; ops.busy && i < 2200; i++) ops.tick(0.35);
    assert(!ops.busy && !ops.reason, [ops.reason, ops.blocker?.name].join(' '));
  }
  return { ops, task, finish, rigs, groups, model };
}

const w = station(assemblyPresetSlots('full')),
  { ops, task, finish, rigs } = w;
const th = 'TH',
  wt = 'TH_WENTIAN',
  small = rigs.get(wt);
assert.equal(ops.evaEnd('missing'), null);
assert.equal(ops.evaEnd('TH_MENGTIAN'), null);
assert.equal(ops.evaEnd(th).kind, 'TH');
const initial = ops.evaEnd(wt),
  nativeLarge = [...task(th).angles];
assert(initial.available && initial.needsDeploy && !initial.ready);
assert.equal(initial.tip, small.tip);
assert.deepEqual(initial.armIds, [wt]);

// Follow the normal camera workbench: initially only the axial release is
// requested. Both wings, hulls and the independent large arm remain present.
ops.setTraining(wt, true);
finish(ops.command(wt, 'unberth'));
const cameraPath = task(wt).plan(small.poses.rack);
assert(cameraPath);
for (const waypoint of cameraPath) assert(task(wt).move(waypoint));
assert(task(wt).capture());
assert(ops.evaEnd(wt).busy && !ops.evaEnd(wt).available);
assert.equal(ops.prepareEva(wt).reason, 'arm-busy');
assert.equal(task(wt).updateGrip(0.25), false);
assert.equal(task(wt).payloadAt, 'rack');
assert.equal(task(wt).updateGrip(0.5), true);
assert.equal(ops.evaEnd(wt).reason, 'payload-held');
finish(ops.command(wt, 'park'));
assert.equal(task(wt).payloadAt, 'A');
ops.setTraining(wt, false);

const prep = ops.prepareEva(wt);
assert(ops.evaEnd(wt).busy);
finish(prep);
assert(ops.evaEnd(wt).ready);
assert.equal(ops.evaEnd(wt).workingEnd, 'wrist');
function drive(id) {
  const end = ops.evaEnd(id),
    old = end.tip.getWorldPosition(new Vector3());
  const result = ops.driveEva(id, { forward: -1 }, 0.08);
  assert(result.ok && result.moved, result.reason);
  assert.deepEqual(result.armIds, end.armIds);
  assert(end.tip.getWorldPosition(new Vector3()).distanceTo(old) > 0.02);
  const moved = end.tip.matrixWorld.clone();
  let callbacks = 0;
  const stopped = ops.driveEva(id, { forward: -1 }, 0.08, {
    payloadObstruction(before, after) {
      assert(frameError(before, moved).metres < 1e-6 && frameError(before, after).metres > 0.004);
      callbacks++;
      return end.tip;
    },
  });
  assert.equal(callbacks, 1);
  assert.equal(stopped.reason, 'obstructed');
  assert(!stopped.moved && end.tip.matrixWorld.equals(moved));
}
drive(wt);
assert.deepEqual(task(th).angles, nativeLarge);
finish(ops.command(wt, 'park'));
const berth = wt + ':WT_DORSAL';
finish(ops.command(wt, 'grapple', berth));
assert.equal(ops.evaEnd(wt).reason, 'end-occupied');
assert.equal(ops.prepareEva(wt).reason, 'end-occupied');
finish(ops.command(wt, 'step'));
assert.equal(ops.evaEnd(wt).tip, small.baseTip);
finish(ops.prepareEva(wt));
drive(wt);
assert.equal(ops.state(wt).base, berth);
assert.deepEqual(task(th).angles, nativeLarge);
finish(ops.command(wt, 'park'));
assert(ops.state(wt).atHome && ops.state(th).atHome);

finish(ops.command(th, 'combine', wt));
assert.equal(ops.evaEnd(th).reason, 'end-occupied');
assert(ops.evaEnd(wt).available);
finish(ops.command(th, 'assemble', wt));
const joined = ops.evaEnd(wt);
assert(joined.ready && joined.combined);
assert.equal(joined.kind, 'WT');
assert.equal(joined.tip, small.baseTip);
assert.deepEqual(joined.armIds, [th, wt]);
assert.equal(ops.evaEnd(th).id, wt);
assert.equal(ops.evaEnd(th).tip, joined.tip);
const bigStart = task(th).angles.slice(),
  smallStart = task(wt).angles.slice();
drive(wt);
assert.notDeepEqual(task(th).angles, bigStart);
assert.notDeepEqual(task(wt).angles, smallStart);
assert(ops.pairMetrics(th, wt).aligned);
finish(ops.parkAll());
assert(ops.state(wt).atHome && ops.state(th).atHome);
assert(!ops.evaEnd(wt).combined && !ops.evaEnd(th).combined);

// The same hardware also works when an additional Wentian is assembled on
// another port. Look it up by instance ID, independently of its slot name.
const alternate = station({ TH_FORWARD: 'WT', TH_WENTIAN: 'WT' });
const forward = alternate.ops.evaEnd('TH_FORWARD'),
  side = alternate.ops.evaEnd(wt);
assert.equal(forward.kind, 'WT');
assert.equal(forward.id, 'TH_FORWARD');
assert.notEqual(forward.tip, side.tip);
assert.deepEqual(forward.armIds, ['TH_FORWARD']);
const untouched = alternate.task(wt).angles.slice();
alternate.finish(alternate.ops.prepareEva(forward.id));
assert(alternate.ops.driveEva(forward.id, { forward: -1 }, 0.08).moved);
assert.deepEqual(alternate.task(wt).angles, untouched);

// Both terminal faces of a stowed peer are occupied. A combined arm can
// reach the second Wentian's parking berth in this two-laboratory layout.
const mirrored = station({ TH_WENTIAN: 'WT', TH_MENGTIAN: 'WT' });
const peer = 'TH_MENGTIAN',
  peerPark = peer + ':home-park';
assert.equal(mirrored.ops.inspect(wt, peerPark).reason, 'occupied');
mirrored.finish(mirrored.ops.command(th, 'assemble', wt));
assert.equal(mirrored.ops.command(wt, 'grapple', peerPark).reason, 'occupied');
assert(!mirrored.ops.captureTargets(th).some((s) => s.id === peerPark));
mirrored.finish(mirrored.ops.command(peer, 'unberth'));
assert(mirrored.ops.captureTargets(th).some((s) => s.id === peerPark));
assert.equal(mirrored.ops.inspect(wt, peer + ':home-base').reason, 'occupied');

// Actual UTC tracking configuration recorded as the independent small arm
// was requested. Angles are roll and the two local array pitches in degrees.
function trackedWings(station, offset) {
  const nodes = [];
  for (const [id, type, roll, pitch] of [
    [th, 'TH', 0, 125.969 + offset],
    [wt, 'WT', 125.969 + offset, -10.64 + offset],
    ['TH_MENGTIAN', 'MT', -125.969 - offset, 10.64 - offset],
    ['TH_FORWARD', 'SZ', 0, -125.969 - offset],
    ['TH_LOWER', 'SZ', 0, 144.031 - offset],
  ]) {
    const g = station.groups[id];
    for (const [name, axis, degrees] of [
      ['roll_' + type, 'x', roll],
      ['pitch_' + type + '_L', 'y', pitch],
      ['pitch_' + type + '_R', 'y', pitch],
    ]) {
      const part = g.getObjectByName(name);
      if (!part) continue;
      part.rotation[axis] = (degrees * Math.PI) / 180;
      nodes.push(part);
    }
  }
  station.model.updateMatrixWorld(true);
  return nodes;
}
for (const offset of [-16, -8, 0, 8, 16]) {
  const live = station(assemblyPresetSlots('full'));
  const wings = trackedWings(live, offset);
  const angles = wings.map((n) => n.quaternion.toArray());
  const otherArm = live.task(th).angles.slice();
  const initialTip = live.rigs.get(wt).tip.getWorldPosition(new Vector3());
  assert(!live.task(wt).obstruction());
  live.finish(live.ops.prepareEva(wt));
  assert(!live.task(wt).obstruction());
  const deployed = live.ops.evaEnd(wt);
  assert(deployed.ready && deployed.tip.getWorldPosition(new Vector3()).distanceTo(initialTip) > 5);
  assert(live.ops.driveEva(wt, { forward: -1 }, 0.08).moved);
  assert.deepEqual(
    wings.map((n) => n.quaternion.toArray()),
    angles
  );
  assert.deepEqual(live.task(th).angles, otherArm);
  live.finish(live.ops.command(wt, 'park'));
  assert(live.ops.state(wt).atHome);
}
// Rotating a real wing *after* the ordinary neutral deployment can place the
// panel through an existing arm link. Neither preparation nor a new route is
// allowed to lift the occupied link out through the panel.
const crossing = station(assemblyPresetSlots('full'));
crossing.finish(crossing.ops.prepareEva(wt));
const openArm = crossing.task(wt).angles.slice();
const neutralPoses = crossing.rigs.get(wt).poses;
// The narrower Tianhe array leaves the normal transit pose clear at zero pitch.
assert(openArm.every((q, i) => Math.abs(q - neutralPoses.transit[i]) < 0.00001));
assert(crossing.ops.evaEnd(wt).ready && !crossing.task(wt).obstruction());
trackedWings(crossing, 0);
const blocked = crossing.ops.prepareEva(wt);
assert.equal(blocked.reason, 'obstructed');
assert.match(blocked.blocker.name, /CORE_WING/);
assert.equal(crossing.ops.command(wt, 'deploy').reason, 'obstructed');
assert.deepEqual(crossing.task(wt).angles, openArm);
console.log(
  'Real Wentian wrist and shoulder, camera jaws, load interlocks, seven-axis riding, combined fourteen-axis riding and reberthing passed.'
);
