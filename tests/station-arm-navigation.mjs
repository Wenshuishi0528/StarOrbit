import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { readArmRig, createArmExercise, stationObstacles } from '../src/station-arm-rig.js';
import { createStationArmOperations } from '../src/station-arm-operations.js';
import { SolarTracker } from '../src/solar.js';
import {
  createArmKinematics,
  frameError,
  angleDistance,
  jointLimitViolation,
} from '../src/station-arm-kinematics.js';
import { pairedSweep } from '../src/station-arm-pair.js';
import { VIEW_UNITS_PER_METRE } from '../src/missions.js';
import { verifyWristAndStow } from './station-arm-wrist-checks.js';
import { verifyCoordinatedWing } from './station-arm-solar-checks.js';
import { verifySiteChains } from './station-arm-site-chains.js';
import { verifyZenithDeparture } from './station-arm-zenith-checks.js';

const bytes = await readFile(process.argv[2] || new URL('../assets/station.glb', import.meta.url));
const { scene: source } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  ''
);
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const assembly = describeAssembly(assemblyPresetSlots('full')),
  placements = placementMatrices(meta, assembly);
const th = 'TH',
  wt = 'TH_WENTIAN',
  mt = 'TH_MENGTIAN',
  remote = mt + ':MT_MID';
const copy = (v) => JSON.parse(JSON.stringify(v));
const position = (node) => node.getWorldPosition(new Vector3());

function world(saved = {}, training = true, liveSolar = false) {
  const station = new Group(),
    groups = {},
    wings = {},
    rigs = new Map(),
    tasks = new Map();
  let colliders = [];
  function add(id) {
    const { type } = assembly.instances.find((i) => i.id === id),
      module = source.getObjectByName('module_' + type).clone(true);
    groups[id] = module;
    station.add(module);
    placements.get(id).decompose(module.position, module.quaternion, module.scale);
    wings[id] = {
      left: module.getObjectByName('pitch_' + type + '_L'),
      right: module.getObjectByName('pitch_' + type + '_R'),
    };
    const rig = readArmRig(module, type);
    if (rig) rigs.set(id, rig);
  }
  function geometry() {
    station.updateMatrixWorld(true);
    colliders = stationObstacles(groups, wings);
    for (const t of tasks.values()) t.setObstacles(colliders);
  }
  for (const { id } of assembly.instances) add(id);
  geometry();
  const task = (id) => {
    if (!tasks.has(id)) tasks.set(id, createArmExercise(rigs.get(id), saved[id], colliders));
    return tasks.get(id);
  };
  const tracker = liveSolar
    ? new SolarTracker({
        groups,
        rig: wings,
        model: station,
        state: {
          angles: Object.fromEntries(
            Object.keys(groups).map((id) => [id, { roll: 0, left: 0, right: 0 }])
          ),
        },
      })
    : null;
  tracker?.rebuild();
  const ops = createStationArmOperations({
    groups,
    rigs,
    exercise: task,
    saved: saved.operations,
    wingDrive: tracker && ((...args) => tracker.armWing(...args)),
    wingTracking: () => !!tracker,
  });
  if (tracker) tracker.trackArmWing = ops.trackWing;
  ops.state(th);
  ops.state(wt);
  if (training) {
    ops.setTraining(th, true);
    ops.setTraining(wt, true);
  }
  function finish() {
    let t = 0;
    while (ops.busy && t++ < 1800) ops.tick(0.4);
    assert(!ops.busy, 'Program must terminate');
    assert(!ops.reason, (ops.reason || '') + ' ' + (ops.blocker?.name || ''));
  }
  function act(id, verb, target) {
    const result = ops.command(id, verb, target);
    assert(result.ok, [id, verb, target, result.reason, result.blocker?.name].join(' '));
    finish();
  }
  function save() {
    return copy({
      operations: ops.snapshot(),
      ...Object.fromEntries([...tasks].map(([id, t]) => [id, t.snapshot()])),
    });
  }
  function remove(id) {
    groups[id].removeFromParent();
    delete groups[id];
    delete wings[id];
    rigs.delete(id);
    tasks.delete(id);
    geometry();
    ops.rebuild();
  }
  function reinstall(id) {
    add(id);
    geometry();
    ops.rebuild();
  }
  return { station, groups, wings, rigs, task, ops, act, finish, save, remove, reinstall, tracker };
}
function confirmHome(w, id) {
  const { ops, rigs } = w,
    rig = rigs.get(id),
    state = ops.state(id);
  assert.equal(state.atHome, true, id + ' must return to its native two physical berths');
  assert.equal(state.base, id + ':home-base');
  assert.equal(state.workingEnd, 'wrist');
  assert.equal(state.berthLocked, true);
  assert.deepEqual(ops.snapshot().arms[id].grips, { shoulder: 1, wrist: 1 });
  for (const [node, key] of [
    [rig.baseTip, state.home],
    [rig.tip, state.park],
  ]) {
    const seat = ops.sites(id).find((s) => s.id === key).object;
    node.updateWorldMatrix(true, false);
    seat.updateWorldMatrix(true, false);
    const measured = frameError(node.matrixWorld, seat.matrixWorld);
    assert(measured.metres < 0.0008 && measured.degrees < 0.1, JSON.stringify(measured));
  }
}
function couple(w) {
  const { ops, act, rigs } = w;
  const large = rigs.get(th),
    c = large.root.getObjectByName('CSS_COUPLER'),
    small = rigs.get(wt).mobile;
  act(th, 'combine', wt);
  assert.equal(ops.state(th).coupler, 'large');
  assert(!ops.state(wt).combined);
  assert.equal(c.parent, large.tip);
  assert(ops.pairMetrics(th, wt).metres > 1);
  act(th, 'combine', wt);
  assert(ops.state(wt).combined);
  assert.equal(ops.state(wt).workingEnd, 'shoulder');
  assert(ops.pairMetrics(th, wt).aligned);
  assert.equal(rigs.get(wt).mobile, small);
  assert.equal(c.parent, large.tip);
  const all = [];
  w.station.traverse((n) => {
    if (n.name === 'CSS_COUPLER' || n.name === 'ARM_WT_MOBILE') all.push(n);
  });
  assert.equal(all.length, 2);
}
function jog(w, id, j, d) {
  const task = w.task(id),
    angles = task.angles.slice();
  angles[j] += d;
  assert(task.move(angles), 'Joint move ' + id + ' ' + j + ' blocked by ' + task.blockedBy);
}
function go(w, id, target) {
  w.act(id, 'grapple', target);
  assert(w.ops.metrics(id, target).aligned);
  assert.equal(w.ops.state(id).contact, target);
}

function verifySupports(w, id) {
  const hull = [];
  function visit(node) {
    if (!node.visible || /^(ARM_|CSS_|StationArm|pitch_|roll_)/.test(node.name)) return;
    if (node.isMesh) hull.push(node);
    for (const child of node.children) visit(child);
  }
  visit(w.groups[id]);
  for (const [key, frame] of Object.entries(w.task(id).fixtures)) {
    frame.updateWorldMatrix(true, true);
    const feet = [];
    frame.traverse((node) => {
      if (node.userData.mountingFoot) feet.push(node);
    });
    assert.equal(feet.length, 4);
    for (const foot of feet) {
      const bounds = foot.geometry.boundingBox,
        normal = new Vector3(0, 0, 1).transformDirection(foot.matrixWorld);
      const ray = new Raycaster();
      ray.firstHitOnly = true;
      ray.far = VIEW_UNITS_PER_METRE;
      ray.ray.direction.copy(normal).negate();
      for (const x of [bounds.min.x, 0, bounds.max.x])
        for (const y of [bounds.min.y, 0, bounds.max.y]) {
          const point = foot.localToWorld(new Vector3(x, y, bounds.min.z));
          ray.ray.origin.copy(point).addScaledVector(normal, 0.3 * VIEW_UNITS_PER_METRE);
          const hit = ray.intersectObjects(hull, false)[0];
          assert(
            hit && Math.abs(hit.distance / VIEW_UNITS_PER_METRE - 0.3) < 0.001,
            id +
              ' ' +
              key +
              ' camera foot height at ' +
              [x, y] +
              ' on ' +
              hit?.object.name +
              ' = ' +
              (hit?.distance / VIEW_UNITS_PER_METRE - 0.3) +
              ' m'
          );
        }
    }
  }
}

// Walking includes both directions of the same seven joints. An installed
// camera and all fixture bases stay with their original module.
let w = world({ TH: { type: 'TH', payloadAt: 'A', destination: 'A', angles: Array(7).fill(0) } });
{
  const large = { rig: w.rigs.get(th), task: w.task(th) };
  const small = { rig: w.rigs.get(wt), task: w.task(wt) };
  assert.deepEqual(
    [2, 4].map((i) => [large.rig.joints[i].min, large.rig.joints[i].max]),
    [
      [-150, 150],
      [-150, 150],
    ]
  );
  assert.deepEqual(
    [2, 4].map((i) => [small.rig.joints[i].min, small.rig.joints[i].max]),
    [
      [-145, 140],
      [-145, 145],
    ]
  );
  const original = large.task.angles.slice(),
    smallOriginal = small.task.angles.slice();
  const outside = original.slice();
  outside[4] += 360; // Same tool frame, different physical shaft winding.
  const kin = createArmKinematics(large.rig),
    goal = kin.forward(original);
  assert(frameError(kin.forward(outside), goal).aligned);
  assert.equal(large.task.probe(original, outside), large.rig.joints[4].node);
  assert.equal(large.task.applyCoordinatedPose(outside), false);
  assert.equal(
    pairedSweep(
      large,
      small,
      [...original, ...smallOriginal],
      [...outside, ...smallOriginal],
      true
    ),
    large.rig.joints[4].node
  );
  const solutions = kin.solve(goal, outside, { limit: 2, seeds: 0 });
  assert(solutions.length && solutions.every((q) => !jointLimitViolation(large.rig.joints, q)));
  assert.deepEqual(large.task.angles, original);
  assert.deepEqual(small.task.angles, smallOriginal);
}
confirmHome(w, th);
confirmHome(w, wt);
verifySupports(w, th);
verifySupports(w, wt);
const camera = position(w.task(th).payload.object),
  fig = w.task(th).fixtures.A,
  originalFixture = position(fig);
assert.equal(w.ops.inspect(wt, 'TH:TH_BARREL').reason, 'wrong-interface');
assert.equal(w.ops.inspect(wt, remote, { walk: false }).reason, 'out-of-reach');
assert.deepEqual(w.ops.inspect(wt, remote).ferry, { owner: th, site: remote });
go(w, th, 'TH:TH_RESOURCE');
w.act(th, 'step');
assert.equal(w.ops.state(th).workingEnd, 'shoulder');
assert(!w.ops.state(th).cameraAvailable);
const anchor = position(w.rigs.get(th).tip);
jog(w, th, 3, 0.1);
assert(position(w.rigs.get(th).tip).distanceTo(anchor) < 1e-5);
jog(w, th, 3, -0.1);
go(w, th, th + ':home-base');
w.act(th, 'step');
assert.equal(w.ops.state(th).workingEnd, 'wrist');
w.act(th, 'park');
go(w, th, wt + ':WT_FORE');
w.act(th, 'release');
// Retrace earlier approaches even if the working end released an intermediate
// station and grabbed a different module from the same support.
go(w, th, mt + ':MT_FORE');
w.act(th, 'step');
assert.equal(w.ops.state(th).base, mt + ':MT_FORE');
assert(!w.ops.state(th).atHome);
assert(position(w.task(th).payload.object).distanceTo(camera) < 1e-8);
assert(position(fig).distanceTo(originalFixture) < 1e-8);
const guest = w.save();
w.act(th, 'park');
confirmHome(w, th);
assert.equal(w.task(th).payloadAt, 'A');
go(w, wt, wt + ':WT_AFT');
w.act(wt, 'step');
go(w, wt, wt + ':WT_MID');
w.act(wt, 'step');
w.act(wt, 'park');
confirmHome(w, wt);

// A module may be deleted or replaced under the same assembly identifier.
w = world(guest);
w.remove(mt);
confirmHome(w, th);
assert(!w.ops.sites(th).some((s) => s.moduleId === mt));
assert.equal(w.ops.state(th).reason, 'support-removed');
w.reinstall(mt);
assert(w.ops.sites(th).some((s) => s.id === remote));
w.act(th, 'park');
confirmHome(w, th);

w = world({ TH: { type: 'TH', payloadAt: 'held', angles: [...w.rigs.get(th).poses.rack] } });
assert.equal(w.ops.command(th, 'combine', wt).reason, 'payload-held');
assert.equal(w.ops.command(th, 'grapple', 'TH:TH_RESOURCE').reason, 'payload-held');
assert.equal(w.task(th).payload.object.parent, w.rigs.get(th).tip);
w.act(th, 'park');
confirmHome(w, th);
assert(['A', 'B'].includes(w.task(th).payloadAt));

// v1.84 saved the Wentian rack pose relative to tilted shoulder/wrist
// bearings. Recover a held camera even without the original outbound trace.
{
  const legacy = w.save();
  legacy.operations.layout = 1;
  const rack = w.rigs.get(wt).poses.rack;
  legacy[wt] = {
    type: 'WT',
    angles: rack.map((q, i) => q + [0, 11, 0, 0, 0, 47, 0][i]),
    payloadAt: 'held',
    pan: 41,
    tilt: 16,
  };
  w = world(legacy, false);
  assert.deepEqual(w.task(wt).angles, rack);
  assert.equal(w.task(wt).pan, 41);
  w = world(w.save(), false);
  assert.deepEqual(w.task(wt).angles, rack);
  assert.equal(w.task(wt).payloadAt, 'held');
  w.act(wt, 'park');
  confirmHome(w, wt);
  assert(['A', 'B'].includes(w.task(wt).payloadAt));
}

// A v1.87 wrist latched off-centre cannot resume its old two-point support.
// The separate Wentian arm can retain its unlocked wrist and installed camera.
{
  const previous = world({ [wt]: { type: 'WT', payloadAt: 'B', pan: 26 } }, false);
  previous.act(wt, 'unberth');
  go(previous, th, wt + ':WT_FORE');
  const old = previous.save();
  old.operations.layout = 2;
  old[th].angles = [1.490012, 83.296888, 19.609576, -130.635996, -68.97519, -96.703119, 88.511591];
  const updated = world(old, false);
  confirmHome(updated, th);
  assert.equal(updated.ops.state(th).reason, 'layout-updated');
  assert.equal(updated.ops.state(wt).berthLocked, false);
  assert.deepEqual(updated.task(wt).angles, previous.task(wt).angles);
  assert.equal(updated.task(wt).payloadAt, 'B');
  assert.equal(updated.task(wt).pan, 26);

  go(updated, wt, wt + ':WT_AFT');
  const oldSmall = updated.save();
  oldSmall.operations.layout = 2;
  const restoredSmall = world(oldSmall, false);
  confirmHome(restoredSmall, wt);
  assert.equal(restoredSmall.task(wt).payloadAt, 'B');
}

w = world();
w.wings[th].right.rotation.y = -Math.PI / 4;
w.station.updateMatrixWorld(true);
assert.equal(w.task(wt).plan(w.rigs.get(wt).poses.rack), null);
assert(
  w.wings[th].right.getObjectByName(w.task(wt).blockedBy)?.isMesh,
  'The obstruction belongs to the rotated Tianhe wing'
);
assert.equal(w.wings[th].right.rotation.y, -Math.PI / 4);
w.wings[th].right.rotation.y = 0;
w.station.updateMatrixWorld(true);
assert(w.task(wt).plan(w.rigs.get(wt).poses.rack), 'Retracted right panel opens a real route');

// Serialise halfway through a real lock. The action resumes from its displayed
// intermediate position; ownership does not change until the operation ends.
assert(w.ops.command(th, 'grapple', 'TH:TH_RESOURCE').ok);
let steps = 0;
while (w.ops.snapshot().job?.phase !== 'locking' && steps++ < 600) w.ops.tick(0.4);
w.ops.tick(0.32);
w.ops.stop();
let saved = w.save(),
  fraction = saved.operations.arms[th].grips.wrist;
assert(fraction > 0 && fraction < 1);
saved.operations.layout = 2; // This suspended operation uses the unchanged resource berth.
w = world(saved);
assert(w.ops.state(th).paused);
assert.equal(w.ops.snapshot().arms[th].grips.wrist, fraction);
assert.equal(w.ops.tick(0.5), false);
assert.equal(w.ops.state(th).contact, null);
w.ops.resume();
w.finish();
w.act(th, 'park');
confirmHome(w, th);

couple(w);
const original = w.rigs.get(wt).mobile,
  end = w.rigs.get(wt).baseTip,
  pre = position(original),
  free = position(end);
jog(w, th, 0, 0.8);
assert(position(original).distanceTo(pre) > 0.005);
assert(w.ops.pairMetrics(th, wt).aligned);
jog(w, wt, 3, 0.6);
assert(position(end).distanceTo(free) > 0.005);
assert(w.ops.pairMetrics(th, wt).aligned);
const joined = w.save();
const oldCoupling = copy(joined);
oldCoupling.operations.layout = 2;
const recoveredPair = world(oldCoupling, false);
confirmHome(recoveredPair, th);
confirmHome(recoveredPair, wt);
assert.equal(recoveredPair.ops.state(th).coupler, 'rack');
w = world(joined);
assert(w.ops.state(wt).combined);
assert(w.ops.pairMetrics(th, wt).aligned);
go(w, wt, remote);
assert(w.ops.metrics(wt, remote).metres < 0.0007);
assert(w.ops.metrics(wt, remote).degrees < 0.05);
const q = w.task(th).angles.slice();
q[1] += 0.1;
assert(!w.task(th).move(q));
assert(w.ops.state(wt).canRelease);
const double = w.save();
w.act(wt, 'release');
w.act(th, 'separate', wt);
w.act(th, 'park');
w.act(wt, 'park');
confirmHome(w, wt);
confirmHome(w, th);

w = world(double, false);
w.act(th, 'separate', wt);
go(w, th, 'TH:TH_RESOURCE');
w.act(th, 'step');
assert.equal(w.ops.state(th).base, 'TH:TH_RESOURCE');
w = world(w.save(), false);
assert(w.ops.parkAll().ok);
w.finish();
confirmHome(w, wt);
confirmHome(w, th);

w = world(double);
w.act(th, 'separate', wt);
assert.equal(w.ops.state(wt).base, remote);
assert(!w.ops.state(wt).combined);
assert.equal(w.ops.state(th).coupler, 'rack');
assert(w.ops.snapshot().arms[wt].carrierHome);
jog(w, wt, 3, 0.4);
w = world(w.save());
w.act(wt, 'park');
confirmHome(w, wt);
confirmHome(w, th);

w = world(double);
w.act(wt, 'park');
confirmHome(w, wt);
confirmHome(w, th);
assert.equal(w.ops.state(th).coupler, 'rack');
w.act(th, 'combine', wt);
w.act(th, 'park');
confirmHome(w, th);
w = world(joined);
w.remove(wt);
assert.equal(w.ops.state(th).coupler, 'rack');
w.act(th, 'park');
confirmHome(w, th);
w.reinstall(wt);
confirmHome(w, wt);
// The laboratory's underslung fixture supports approaches on both sides of the node.
for (const [target, via] of [
  [th + ':TH_BARREL', mt + ':MT_FORE'],
  [mt + ':MT_FLAG', mt + ':MT_FORE'],
  [wt + ':WT_NODE_FLANK', wt + ':WT_FORE'],
]) {
  w = world({}, false);
  assert.deepEqual(w.ops.inspect(th, target).walkVia, [via]);
  go(w, th, target);
  assert.equal(w.ops.state(th).base, via);
  const measured = w.ops.metrics(th, target);
  assert(measured.metres < 0.001 && measured.degrees < 0.1, JSON.stringify(measured));
  w.act(th, 'step');
  assert.equal(w.ops.state(th).base, target);
  w.act(th, 'park');
  confirmHome(w, th);
}
verifyCoordinatedWing(world, th, confirmHome);
// Closing the workbench hides the fixtures. It may interrupt assisted
// centering, a grip stroke, or a manually commanded camera handoff.
for (const id of [wt, th]) {
  w = world({}, false);
  w.ops.setTraining(id, true);
  w.act(id, 'unberth');
  for (const q of w.task(id).plan(w.rigs.get(id).poses.rack)) assert(w.task(id).move(q));
  const offset = w.task(id).angles.slice();
  offset[6] += 1.8;
  assert(w.task(id).move(offset));
  assert(!w.task(id).metrics().seated);
  assert(w.ops.capture(id, id + ':camera', 4).captured);
  assert.equal(w.ops.state(id).phase, 'centering');
  w.ops.tick(0.05);
  w = world(w.save(), false);
  for (let i = 0; i < 100 && !w.task(id).transfer; i++) w.ops.tick(0.04);
  assert.equal(w.task(id).transfer?.to, 'held');
  w.ops.tick(0.12);
  const partial = w.task(id).transfer.progress;
  assert(partial > 0 && partial < 1);
  assert.equal(w.ops.state(id === wt ? th : wt).transferPhase, w.task(id).transferPhase);
  w.ops.hideTraining();
  assert.equal(w.station.getObjectByName('StationArmExercise'), undefined);

  const midGrip = w.save(),
    returning = world(midGrip, false);
  if (id === wt) {
    const priorLayout = copy(midGrip);
    priorLayout.operations.layout = 2;
    const recovered = world(priorLayout, false);
    confirmHome(recovered, wt);
    assert.equal(recovered.task(wt).transfer, null);
    assert.equal(recovered.task(wt).payloadAt, 'rack');
    assert.equal(recovered.ops.snapshot().job, null);
  }
  assert(returning.ops.parkAll().ok);
  assert.equal(returning.task(id).transfer.progress, partial);
  returning.finish();
  assert.equal(returning.task(id).payloadAt, 'A');
  confirmHome(returning, id);
  assert.equal(returning.station.getObjectByName('StationArmExercise'), undefined);

  w.ops.stop();
  w = world(w.save(), false);
  w.ops.tick(0.5);
  assert.equal(w.task(id).transfer.progress, partial);
  w.ops.resume();
  w.finish();
  assert.equal(w.task(id).payloadAt, 'held');
  assert.equal(w.station.getObjectByName('StationArmCameraPayload'), undefined);
  w.ops.setTraining(id, true);
  assert.equal(w.task(id).payload.object.parent, w.rigs.get(id).tip);
  for (const q of w.task(id).plan(w.rigs.get(id).poses.A)) assert(w.task(id).move(q));
  assert(w.ops.command(id, 'camera').ok);
  w.ops.tick(0.12);
  const placement = w.save();
  w = world(placement, false);
  w.finish();
  assert.equal(w.task(id).payloadAt, 'A');
  w.ops.setTraining(id, true);
  assert.equal(w.task(id).payload.object.parent, w.task(id).fixtures.A);

  // Earlier manual handoffs stored the stroke directly on the arm.
  placement.operations.job = null;
  const legacy = world(placement, false).task(id);
  assert(legacy.updateGrip(2));
  assert.equal(legacy.payloadAt, 'A');
}
verifyWristAndStow({ world, confirmHome, couple, go, th, wt, remote });
verifySiteChains({ world, confirmHome, th, wt, mt });
verifyZenithDeparture({ world, confirmHome, th, wt, mt });
console.log(
  'Verified physical station walking, docking, wing obstruction, two-arm capture, cross-module handover, recovery and suspended programs.'
);
