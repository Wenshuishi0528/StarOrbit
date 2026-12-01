import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { createArmExercise, readArmRig, stationObstacles } from '../src/station-arm-rig.js';
import { createStationArmOperations } from '../src/station-arm-operations.js';
import {
  advanceCameraGuide,
  chooseCameraDestination,
  readCameraGuide,
} from '../src/station-arm-camera-guide.js';

const bytes = await readFile(new URL('../assets/station.glb', import.meta.url));
const source = (
  await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    ''
  )
).scene;
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const assembly = describeAssembly(assemblyPresetSlots('full'));
const poses = placementMatrices(meta, assembly);

function station(id, saved) {
  const root = new Group(),
    groups = {},
    rigs = new Map(),
    exercises = new Map();
  for (const slot of assembly.instances) {
    const module = source.getObjectByName('module_' + slot.type).clone(true);
    poses.get(slot.id).decompose(module.position, module.quaternion, module.scale);
    root.add(module);
    groups[slot.id] = module;
    const rig = readArmRig(module, slot.type);
    if (rig) rigs.set(slot.id, rig);
  }
  root.updateMatrixWorld(true);
  const colliders = stationObstacles(groups, {});
  function exercise(key) {
    if (!exercises.has(key))
      exercises.set(key, createArmExercise(rigs.get(key), saved?.tasks[key], colliders));
    return exercises.get(key);
  }
  const ops = createStationArmOperations({ groups, rigs, exercise, saved: saved?.operations });
  const task = exercise(id);
  const context = () => ({ task, state: ops.state(id), tool: ops.tool(id) });
  const view = () => readCameraGuide(context());
  const handlers = {
    enable: () => ops.setTraining(id, true),
    park: () => ops.command(id, 'park'),
    unberth: () => ops.command(id, 'unberth'),
    operate: () => ops.command(id, 'camera'),
    align(goal, tolerance) {
      assert.equal(goal, task.rig.poses[task.targetKey()]);
      const path = task.plan(goal, tolerance);
      if (!path || !path.every((q) => task.move(q)))
        return { ok: false, reason: 'obstructed', blocker: task.blockedMesh };
      return true;
    },
  };
  function next(phase) {
    assert.equal(view().action, phase);
    const result = advanceCameraGuide(context(), handlers);
    assert(result.ok, [phase, result.reason, result.blocker?.name].join(' '));
  }
  function finish() {
    for (let i = 0; ops.busy && i < 1800; i++) ops.tick(0.3);
    assert(!ops.busy && !ops.reason, [ops.reason, ops.blocker?.name].join(' '));
  }
  function save() {
    return JSON.parse(
      JSON.stringify({
        operations: ops.snapshot(),
        tasks: Object.fromEntries([...exercises].map(([key, ex]) => [key, ex.snapshot()])),
      })
    );
  }
  return { root, groups, task, ops, context, handlers, view, next, finish, save };
}

for (const id of ['TH', 'TH_WENTIAN']) {
  let w = station(id);
  assert(!w.task.kit && !w.task.teaching);
  assert.equal(w.view().phase, 'enable');
  assert(chooseCameraDestination(w.context(), 'B').ok);
  assert.equal(chooseCameraDestination(w.context(), 'rack').ok, false);
  assert(!w.task.kit, 'Selecting a seat should not install the training hardware');
  assert.equal(readCameraGuide({ ...w.context(), active: false }).action, null);
  w.next('enable');
  w.next('unberth');
  assert.equal(w.view().phase, 'working');
  w.finish();
  if (id === 'TH_WENTIAN') {
    const wing = w.groups.TH.getObjectByName('pitch_TH_R');
    wing.rotation.y = -Math.PI / 4;
    w.root.updateMatrixWorld(true);
    const before = [...w.task.angles];
    const blocked = advanceCameraGuide(w.context(), w.handlers);
    assert.equal(blocked.reason, 'obstructed');
    assert.equal(wing.getObjectByName(blocked.blocker.name), blocked.blocker);
    assert.deepEqual(w.task.angles, before);
    assert.equal(w.task.payloadAt, 'rack');
    wing.rotation.y = 0;
    w.root.updateMatrixWorld(true);
  }
  w.next('align-source');
  assert(w.task.metrics().seated);
  // Assisted alignment alone must never close the cables. A small angular
  // offset lies inside the coarse capture window but still requires seating.
  if (id === 'TH') {
    const q = [...w.task.angles];
    q[6] += 1;
    assert(w.task.move(q));
    assert(w.task.metrics().aligned && !w.task.metrics().seated);
    w.next('align-source');
  }
  assert.equal(w.task.payloadAt, 'rack');
  w.next('pick-up');
  w.ops.tick(0.15);
  assert.equal(w.view().action, null);
  assert(!chooseCameraDestination(w.context(), 'A').ok);
  assert(w.ops.stop());
  assert.equal(w.view().phase, 'paused');
  if (id === 'TH') {
    const progress = w.task.transfer.progress;
    w = station(id, w.save());
    assert.equal(w.view().phase, 'paused');
    assert.equal(w.task.transfer.progress, progress);
    assert.equal(w.task.destination, 'B');
  }
  assert(w.ops.resume());
  w.finish();
  assert.equal(w.task.payloadAt, 'held');
  if (!w.task.teaching) w.next('enable');
  w.next('align-destination');
  assert(w.task.metrics().seated);
  w.next('install');
  assert.equal(w.task.payloadAt, 'held');
  assert.equal(w.view().phase, 'working');
  w.finish();
  assert.equal(w.view().phase, 'complete');
  assert.equal(w.task.payload.object.parent, w.task.fixtures.B);
  assert.equal(advanceCameraGuide(w.context(), w.handlers).ok, false);
  assert(chooseCameraDestination(w.context(), 'A').ok);
  w.next('pick-up');
  w.finish();
  w.next('align-destination');
  w.next('install');
  w.finish();
  assert.equal(w.task.payload.object.parent, w.task.fixtures.A);
  if (id === 'TH') {
    assert(w.ops.command(id, 'grapple', 'TH:TH_RESOURCE').ok);
    w.finish();
    assert(w.ops.command(id, 'step').ok);
    w.finish();
    assert.equal(w.ops.state(id).workingEnd, 'shoulder');
    assert(chooseCameraDestination(w.context(), 'B').ok);
    w.next('return-base');
    w.finish();
    assert.equal(w.ops.state(id).workingEnd, 'wrist');
    assert(w.ops.state(id).atHome);
    assert.equal(w.task.payloadAt, 'A');
    assert.equal(w.view().phase, 'unberth');
  }
}
console.log(
  'Guided camera work on both real arms passed, including seat changes, wing obstruction, support transfer and restore during capture.'
);
