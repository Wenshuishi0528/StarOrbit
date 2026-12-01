import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BoxGeometry, Group, Matrix4, Mesh, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { meshBoundsTree } from '../src/mesh-bounds-tree.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { createArmExercise, readArmRig, stationObstacles } from '../src/station-arm-rig.js';

const bytes = await readFile(process.argv[2] ?? new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  ''
);
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const assembly = describeAssembly(assemblyPresetSlots('full'));
const placements = placementMatrices(meta, assembly);
const station = new Group(),
  modules = {},
  wings = {};
for (const { id, type } of assembly.instances) {
  const module = scene.getObjectByName('module_' + type).clone(true);
  placements.get(id).decompose(module.position, module.quaternion, module.scale);
  modules[id] = module;
  wings[id] = {
    left: module.getObjectByName('pitch_' + type + '_L'),
    right: module.getObjectByName('pitch_' + type + '_R'),
  };
  station.add(module);
}
station.updateMatrixWorld(true);
// The GLB reuses this shell's index accessor for other, differently shaped
// meshes. Building their obstacle trees must preserve the original ordering.
const shellIndices = modules.TH_WENTIAN.getObjectByName('WT_Resource_tapered_column').geometry.index
  .array;
const originalShellIndices = shellIndices.slice();
const colliders = stationObstacles(modules, wings);
assert(colliders.length > 0);
assert.deepEqual(shellIndices, originalShellIndices);
const local = (node) => node.getWorldPosition(new Vector3());
const close = (actual, expected, label, tolerance = 1e-6) =>
  assert(Math.abs(actual - expected) <= tolerance, label + ' (' + actual + ' vs ' + expected + ')');
function wireState(terminal) {
  return terminal.wires.map((wire) =>
    ['SNARE_25', 'SNARE_50', 'SNARE_75', 'SNARED'].map(
      (name) => wire.morphTargetInfluences[wire.morphTargetDictionary[name]]
    )
  );
}
function pinGeometry(adapter) {
  const pin = adapter.getObjectByName('ARM_TH_ADAPTER_PIN');
  assert(pin);
  let result;
  pin.traverse((node) => {
    if (node.isMesh) result ??= node.geometry;
  });
  assert(result);
  return result;
}
function meshes(object) {
  const list = [];
  object.traverse((node) => {
    if (node.isMesh) list.push(node);
  });
  return list;
}
function verifyPinClearance(task, rig) {
  const pin = meshes(task.payload.adapter.getObjectByName('ARM_TH_ADAPTER_PIN'));
  const solids = ['ARM_TH_FACE', 'ARM_TH_wrist_terminal'].flatMap((name) =>
    meshes(rig.root.getObjectByName(name))
  );
  const inverse = new Matrix4(),
    intoShell = new Matrix4();
  for (const shell of solids) {
    meshBoundsTree(shell.geometry);
    inverse.copy(shell.matrixWorld).invert();
    for (const shaft of pin)
      assert(
        !shell.geometry.boundsTree.intersectsGeometry(
          shaft.geometry,
          intoShell.multiplyMatrices(inverse, shaft.matrixWorld)
        ),
        'The captured pin must enter the hollow drum without penetrating ' + shell.name
      );
  }
}
function surfaceGap(first, second) {
  let gap = Infinity;
  const inverse = new Matrix4(),
    transform = new Matrix4();
  for (const part of meshes(first)) {
    meshBoundsTree(part.geometry);
    inverse.copy(part.matrixWorld).invert();
    for (const mate of meshes(second)) {
      meshBoundsTree(mate.geometry);
      const hit = part.geometry.boundsTree.closestPointToGeometry(
        mate.geometry,
        transform.multiplyMatrices(inverse, mate.matrixWorld)
      );
      if (hit) gap = Math.min(gap, hit.distance);
    }
  }
  return gap;
}
function verifyRollerContacts(task, rig) {
  rig.root.updateWorldMatrix(true, true);
  for (const [i, carrier] of rig.terminal.locks.entries()) {
    const socket = task.payload.adapter.getObjectByName('ARM_TH_ADAPTER_LOCK_' + (i + 1));
    for (const side of ['LEFT', 'RIGHT']) {
      const name = carrier.name + '_' + side;
      const roller = carrier.getObjectByName(name + '_roller');
      assert(roller, 'Missing articulated roller ' + name);
      const gap = surfaceGap(roller, socket);
      assert(
        gap <= 0.008,
        name + ' must bear against its socket; measured gap = ' + (gap * 200).toFixed(2) + ' mm'
      );
    }
  }
}
function wireRadii(rig, wireZ) {
  rig.root.updateWorldMatrix(true, true);
  const toTip = rig.tip.matrixWorld.clone().invert(),
    vector = new Vector3();
  return rig.terminal.wires.map((wire) => {
    const transform = new Matrix4().multiplyMatrices(toTip, wire.matrixWorld);
    let result = Infinity;
    for (let i = 0; i < wire.geometry.attributes.position.count; i++) {
      wire.getVertexPosition(i, vector).applyMatrix4(transform);
      if (Math.abs(vector.z - wireZ) <= 0.13)
        result = Math.min(result, Math.hypot(vector.x, vector.y));
    }
    return result;
  });
}
function verifyOpticalTarget(task, rig) {
  const { wrist } = rig,
    target = task.opticalTarget();
  assert.equal(target, task.payload.adapter.getObjectByName('ARM_TH_ADAPTER_TARGET'));
  const point = local(target),
    offset = task.payload.adapter.worldToLocal(point.clone());
  close(offset.x, -1.325, '265 mm radial optical offset', 0.015);
  close(offset.y, 0.3, '60 mm tangential optical offset', 0.015);
  const targetInEye = wrist.worldToLocal(point.clone());
  assert(targetInEye.z < 0);
  close(
    Math.hypot(targetInEye.x, targetInEye.y),
    0,
    'Left eye must look down the actual target axis',
    0.025
  );
  const origin = local(wrist);
  // Inspect the raised axial stud AND each of the four ring marks. A pinhole
  // that only exposes the center would still leave this optical target unreadable.
  const spots = [
    point,
    ...[-0.36, -0.121, 0.121, 0.36].map((y) => target.localToWorld(new Vector3(0.083, y, 0))),
  ];
  for (const spot of spots) {
    const toTarget = spot.clone().sub(origin);
    const ray = new Raycaster(
      origin,
      toTarget.clone().normalize(),
      0.014,
      toTarget.length() + 0.02
    );
    ray.firstHitOnly = true;
    const face = ray.intersectObject(target, true)[0];
    assert(face, 'The optical measurement should strike a real fiducial');
    ray.far = face.distance - 0.008;
    const nearest = ray.intersectObject(station, true)[0];
    assert(!nearest, 'Physical obstruction in the wrist sightline: ' + nearest?.object.name);
  }
}
function verifyRimCollision(task, rig) {
  const payload = task.payload,
    surface = new Vector3(),
    point = new Vector3();
  const inverse = rig.tip.matrixWorld.clone().invert(),
    transform = new Matrix4();
  let radius = 0;
  payload.adapter.traverse((mesh) => {
    if (!mesh.isMesh) return;
    transform.multiplyMatrices(inverse, mesh.matrixWorld);
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, point).applyMatrix4(transform);
      const r = Math.hypot(point.x, point.y);
      if (point.z < -0.2 && r > radius) {
        surface.copy(point);
        radius = r;
      }
    }
  });
  assert(radius > 1.3, 'The station camera must carry the wide real passive interface');
  const obstacle = new Mesh(new BoxGeometry(0.13, 0.13, 0.13));
  obstacle.position.copy(rig.tip.localToWorld(surface));
  station.add(obstacle);
  obstacle.updateMatrixWorld(true);
  meshBoundsTree(obstacle.geometry);
  colliders.push(obstacle);
  assert.equal(
    task.move([...task.angles]),
    false,
    'Even a contact just on the flange rim must stop motion'
  );
  assert(task.blockedMesh === obstacle, 'The flange touched ' + task.blockedMesh?.name);
  colliders.pop();
  obstacle.removeFromParent();
  obstacle.geometry.dispose();
}
function pauseAndRestore(task, rig) {
  const saved = task.snapshot(),
    before = local(task.payload.object);
  const sourceGeometry = pinGeometry(rig.terminal.source);
  let disposed = false;
  const record = () => {
    disposed = true;
  };
  sourceGeometry.addEventListener('dispose', record);
  task.dispose();
  sourceGeometry.removeEventListener('dispose', record);
  assert.equal(disposed, false, 'Replacing a camera must retain the station adapter buffers');
  const resumed = createArmExercise(rig, saved, colliders);
  resumed.setTraining(true);
  assert.deepEqual(resumed.snapshot(), saved);
  close(
    local(resumed.payload.object).distanceTo(before),
    0,
    'Reload must preserve the drawn position'
  );
  return resumed;
}
function verifyCapture(task, rig) {
  const terminal = rig.terminal;
  assert(terminal, 'The Tianhe flight asset must carry its cable, draw-in and lock rig');
  const open = terminal.carriage.position.clone(),
    ring = terminal.twistRing.quaternion.clone();
  const locks = terminal.locks.map((lock) => lock.position.clone());
  assert.equal(terminal.rollers.length, 8, 'Each of the four locks must articulate two rollers');
  const folded = terminal.rollers.map(({ node }) => node.quaternion.clone());
  const pickup = local(task.payload.object);
  const { wireOpenZ, capturePinGrooveZ, capturePinRadius } = rig.root.userData.terminalInterface;
  close(
    capturePinGrooveZ - terminal.stroke,
    wireOpenZ,
    'Open draw carriage is level with the pin working region',
    0.015
  );
  const openRadii = wireRadii(rig, wireOpenZ);
  verifyOpticalTarget(task, rig);
  const from = task.fixtures.rack;
  assert.equal(pinGeometry(task.payload.adapter), pinGeometry(terminal.source));
  assert.deepEqual(task.transfer, { from: 'rack', to: 'held', progress: 0 });
  assert.equal(task.payload.object.parent, from);
  close(task.payload.object.position.z, -terminal.stroke, 'The free shaft starts one stroke short');
  assert.equal(task.capture(), false, 'A running terminal cannot start another capture');
  assert.equal(task.move(rig.poses.A), false);
  assert.equal(task.plan(rig.poses.B), null);
  // The passive pin remains on its support until all three cables have closed.
  assert.equal(task.updateGrip(0.35), false);
  assert.equal(task.transferPhase, '绳索捕获');
  const partial = wireState(terminal);
  assert(partial.length >= 3 && partial.every((k) => k.some((v) => v > 0 && v < 1)));
  assert(terminal.twistRing.quaternion.angleTo(ring) > 0.01);
  close(terminal.carriage.position.distanceTo(open), 0, 'Cable closure cannot pull prematurely');
  close(
    local(task.payload.object).distanceTo(pickup),
    0,
    'A soft-capturing payload stays on its seat'
  );
  task = pauseAndRestore(task, rig);
  assert.deepEqual(
    wireState(terminal),
    partial,
    'Reload must preserve all interpolated cable shapes'
  );
  task.updateGrip(0.53);
  assert.equal(task.transferPhase, '牵引适配器');
  assert(wireState(terminal).every((k) => k[3] === 1));
  const draw = terminal.carriage.position.z - open.z;
  assert(draw > 0 && draw < terminal.stroke && task.payload.object.parent === rig.tip);
  close(
    task.payload.object.position.z,
    draw - terminal.stroke,
    'Captured shaft and carriage translate together'
  );
  assert(terminal.locks.every((lock, index) => lock.position.distanceTo(locks[index]) < 1e-6));
  const capturedRadii = wireRadii(rig, wireOpenZ + draw);
  capturedRadii.forEach((radius, index) => {
    assert(radius < openRadii[index] - 0.1, 'The authored cable must close onto the shaft');
    close(radius, capturePinRadius, 'Cable surface must contact the actual pin', 0.005);
  });
  task = pauseAndRestore(task, rig);
  task.updateGrip(0.4);
  assert.equal(task.transferPhase, '机械锁紧');
  close(
    terminal.carriage.position.z - open.z,
    terminal.stroke,
    'Draw-in must finish before locking'
  );
  close(task.payload.object.position.length(), 0, 'The hard mating faces now coincide');
  for (const [i, lock] of terminal.locks.entries()) {
    const travel = new Vector3(...lock.userData.closure).length();
    assert(lock.position.distanceTo(locks[i]) > 0 && lock.position.distanceTo(locks[i]) < travel);
  }
  assert.equal(
    task.payloadAt,
    'rack',
    'A partially locked load is still unavailable for transport'
  );
  const lockPosition = terminal.locks.map((node) => node.position.clone());
  task = pauseAndRestore(task, rig);
  terminal.locks.forEach((node, i) =>
    close(node.position.distanceTo(lockPosition[i]), 0, 'Reload must also preserve partial locking')
  );
  terminal.rollers.forEach(({ node }, i) =>
    close(node.quaternion.angleTo(folded[i]), 0, 'Do not spread before inserting the lock', 1e-6)
  );
  task.updateGrip(0.12);
  for (const [i, roller] of terminal.rollers.entries()) {
    const spread = roller.node.quaternion.angleTo(folded[i]);
    assert(
      spread > 0 && spread < Math.abs(roller.radians),
      'Roller must pivot progressively inside its own slot'
    );
  }
  const partialRoll = terminal.rollers.map(({ node }) => node.quaternion.clone());
  task = pauseAndRestore(task, rig);
  terminal.rollers.forEach(({ node }, i) =>
    close(node.quaternion.angleTo(partialRoll[i]), 0, 'Preserve spread on reload', 1e-6)
  );
  assert.equal(task.updateGrip(0.4), true);
  assert.equal(task.transfer, null);
  assert.equal(task.payloadAt, 'held');
  for (const [i, lock] of terminal.locks.entries())
    close(
      lock.position.distanceTo(locks[i]),
      new Vector3(...lock.userData.closure).length(),
      'Full lock travel'
    );
  // Pre-existing saves only recorded ownership. A held load must restore in
  // the same hard-captured state even if its source file predated this rig.
  task = pauseAndRestore(task, rig);
  assert(wireState(terminal).every((k) => k[3] === 1) && task.payload.object.parent === rig.tip);
  verifyPinClearance(task, rig);
  verifyRollerContacts(task, rig);
  verifyRimCollision(task, rig);
  return task;
}

function verifyRelease(task, rig, to) {
  const { carriage, locks, stroke } = rig.terminal;
  const closed = carriage.position.clone(),
    locked = locks.map((lock) => lock.position.clone());
  task.updateGrip(0.24);
  assert.equal(task.transferPhase, '解除机械锁紧');
  close(carriage.position.distanceTo(closed), 0, 'The seated pin is retained while unlocking');
  assert(locks.every((lock, i) => lock.position.distanceTo(locked[i]) > 0));
  task.updateGrip(0.53);
  assert.equal(task.transferPhase, '送回安装座');
  assert(carriage.position.z < closed.z && carriage.position.z > closed.z - stroke);
  task = pauseAndRestore(task, rig);
  task.updateGrip(0.3);
  assert.equal(task.transferPhase, '释放捕获索');
  assert.equal(
    task.payload.object.parent,
    task.fixtures[to],
    'A released shaft rests on the physical support'
  );
  close(task.payload.object.position.z, -stroke, 'Passive adapter parks at its capture plane');
  assert.equal(task.payloadAt, 'held');
  assert.equal(task.updateGrip(1), true);
  assert.equal(task.payloadAt, to);
  assert(wireState(rig.terminal).every((k) => k.every((v) => v === 0)));
  return task;
}
function verifyWentianStroke(task, rig) {
  const { from, to } = task.transfer,
    closing = to === 'held',
    fixture = closing ? task.fixtures[from] : rig.tip;
  assert.equal(task.payload.object.parent, fixture);
  assert.equal(task.updateGrip(0.26), false);
  assert.equal(task.capture(), false);
  assert.equal(task.move(rig.poses.transit), false);
  assert.equal(task.payloadAt, from);
  assert.equal(task.payload.object.parent, fixture);
  for (const { node, origin, shift } of rig.grips)
    close(
      node.position.distanceTo(origin.clone().addScaledVector(shift, closing ? 0.4 : 0.6)),
      0,
      'Three fingertips follow their real guided stroke.'
    );
  const saved = task.snapshot();
  task.dispose();
  task = createArmExercise(rig, saved, colliders);
  task.setTraining(true);
  assert.deepEqual(task.snapshot(), saved);
  assert.equal(task.updateGrip(0.4), true);
  assert.equal(task.payloadAt, to);
  rig.root.updateWorldMatrix(true, true);
  for (const [i, { node }] of rig.grips.entries()) {
    const pin = task.payload.adapter.getObjectByName('ARM_WT_ADAPTER_LOCK_' + (i + 1));
    const gap = surfaceGap(node, pin);
    assert(
      closing ? gap < 0.0005 : gap > 0.025,
      'Three real WT jaws must seat on, or clear, their pins: ' + gap
    );
  }
  return task;
}
for (const [id, type] of [
  ['TH', 'TH'],
  ['TH_WENTIAN', 'WT'],
]) {
  const rig = readArmRig(modules[id], type);
  let task = createArmExercise(rig, null, colliders);
  task.setTraining(true);
  const moveTo = (name) => {
    const before = [...task.angles];
    const path = task.plan(rig.poses[name]);
    assert.deepEqual(
      task.angles,
      before,
      'Planning must leave the visible scene in its current pose'
    );
    assert(path, type + ' has no clear path to ' + name);
    for (const waypoint of path)
      assert(task.move(waypoint), type + ' ' + name + ' blocked by ' + task.blockedBy);
  };
  assert.equal(task.capture(), false, 'Capture requires real alignment');
  moveTo('rack');
  if (type === 'TH') {
    const offset = [...task.angles];
    offset[6] += 1;
    assert(task.move(offset));
    assert(task.metrics().aligned && !task.metrics().seated);
    assert.equal(task.capture(), false, 'The cable cannot close on an off-axis pin');
    moveTo('rack');
  }
  assert(task.metrics().aligned && task.capture());
  if (type === 'TH') task = verifyCapture(task, rig);
  else task = verifyWentianStroke(task, rig);
  assert.equal(task.payload.object.parent, rig.tip);
  for (const to of ['A', 'B']) {
    task.setDestination(to);
    moveTo('transit');
    assert.equal(task.capture(), false, 'Releasing in free space must fail');
    moveTo(to);
    assert(task.metrics().aligned && task.capture());
    if (type === 'TH') task = verifyRelease(task, rig, to);
    else task = verifyWentianStroke(task, rig);
    assert.equal(task.payload.object.parent, task.fixtures[to]);
    const installed = local(task.payload.object);
    moveTo('transit');
    assert(
      local(task.payload.object).distanceTo(installed) < 1e-6,
      'The mounted camera must remain on its host'
    );
    if (to === 'A') {
      moveTo('A');
      assert(task.capture());
      assert.equal(task.updateGrip(2), true);
    }
  }
  task.point(36, 22);
  const saved = task.snapshot();
  task.dispose();
  const restored = createArmExercise(rig, saved, colliders);
  restored.setTraining(true);
  assert.equal(restored.payloadAt, 'B');
  assert.equal(restored.pan, 36);
  assert.equal(restored.tilt, 22);
  assert(restored.payload.object.parent === restored.fixtures.B);
  const previousPose = restored.angles.slice();
  restored.reset();
  assert.equal(restored.payloadAt, 'rack');
  assert.deepEqual(restored.angles, previousPose);
  // Put a solid obstacle across one moving link. An attempted slider step
  // must stop and leave the joints at the last reachable pose.
  const obstacle = new Mesh(new BoxGeometry(1, 1, 1));
  obstacle.position.copy(local(rig.joints[3].node).lerp(local(rig.joints[4].node), 0.5));
  station.add(obstacle);
  obstacle.updateMatrixWorld(true);
  meshBoundsTree(obstacle.geometry);
  colliders.push(obstacle);
  const before = [...restored.angles],
    next = [...before];
  next[0] += 0.5;
  assert.equal(restored.move(next), false);
  assert.deepEqual(restored.angles, before);
  colliders.pop();
  station.remove(obstacle);
  obstacle.geometry.dispose();
  restored.dispose();
}
console.log(
  'Tianhe and Wentian capture, install at two mounts, resume and stop at a real obstruction.'
);
