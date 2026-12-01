import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BoxGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { acceleratedRaycast } from 'three-mesh-bvh';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { createArmExercise, readArmRig, stationObstacles } from '../src/station-arm-rig.js';
import { createStationArmOperations } from '../src/station-arm-operations.js';
import { armCaptureWindow } from '../src/station-arm-capture.js';
import {
  armCaptureGuidance,
  clearArmSightline,
  nearestArmCapture,
} from '../src/station-arm-guidance.js';

Mesh.prototype.raycast = acceleratedRaycast;
const bytes = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  ''
);
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const graph = describeAssembly(assemblyPresetSlots('full'));
const poses = placementMatrices(meta, graph),
  root = new Group(),
  groups = {},
  rigs = new Map(),
  tasks = new Map();
for (const { id, type } of graph.instances) {
  const group = scene.getObjectByName('module_' + type).clone(true);
  root.add(group);
  poses.get(id).decompose(group.position, group.quaternion, group.scale);
  groups[id] = group;
  const rig = readArmRig(group, type);
  if (rig) rigs.set(id, rig);
}
root.updateMatrixWorld(true);
const physical = stationObstacles(groups, {});
function exercise(id) {
  if (!tasks.has(id)) tasks.set(id, createArmExercise(rigs.get(id), null, physical));
  return tasks.get(id);
}
const ops = createStationArmOperations({ groups, rigs, exercise });
const th = 'TH',
  wt = 'TH_WENTIAN';
ops.state(th);
ops.state(wt);
function finish(action) {
  assert(action.ok, action.reason);
  for (let i = 0; ops.busy && i < 2500; i++) ops.tick(0.35);
  assert(!ops.busy && !ops.reason, [ops.reason, ops.blocker?.name].join(' '));
}
function meshList() {
  const meshes = [];
  root.traverseVisible((object) => {
    if (object.isMesh) meshes.push(object);
  });
  return meshes;
}
function nearest(id) {
  const family = rigs.get(ops.tool(id).armId).type === 'TH' ? 'large' : 'small';
  return nearestArmCapture(ops, id, family, undefined, meshList());
}
function backAway(id, site) {
  finish(ops.command(id, 'grapple', site));
  assert.equal(nearest(id).reason, 'end-occupied');
  finish(ops.command(id, 'release'));
  finish(ops.command(id, 'unberth'));
}
function verifyOpticalAxes(end, family) {
  const eye = end.wrist.getWorldQuaternion(new Quaternion());
  const active = end.tip.getWorldQuaternion(new Quaternion());
  const face = new Group();
  end.tip.getWorldPosition(face.position);
  for (const [axis, values] of Object.entries({
    pitch: [1, 0, 0],
    yaw: [0, 1, 0],
    roll: [0, 0, -1],
  })) {
    for (const degrees of [-14, 14]) {
      const turn = new Quaternion().setFromAxisAngle(
        new Vector3(...values),
        MathUtils.degToRad(degrees)
      );
      face.quaternion.copy(eye).multiply(turn).multiply(eye.clone().invert()).multiply(active);
      const probe = armCaptureWindow(end.tip, face, family);
      const guide = armCaptureGuidance(end, face, probe);
      assert(
        Math.abs(guide.turn[axis] - degrees) < 1e-5,
        [axis, JSON.stringify(guide.turn)].join(' ')
      );
      assert(
        Object.entries(guide.turn).every(([key, delta]) => key === axis || Math.abs(delta) < 1e-5)
      );
    }
  }
  face.quaternion.copy(active);
  face.position.add(new Vector3(0, 0, 0.3).applyQuaternion(active));
  const behind = armCaptureWindow(end.tip, face, family);
  assert(behind.axialMetres < 0 && armCaptureGuidance(end, face, behind).behind);
  // With the pad laterally outside the ring and only 10 mm ahead of it,
  // the first suggested translation must clear the rim along +Z.
  end.tip.getWorldPosition(face.position);
  face.position.sub(new Vector3(1, 0, 0.05).applyQuaternion(active));
  const outsideRim = armCaptureWindow(end.tip, face, family);
  const { move } = armCaptureGuidance(end, face, outsideRim);
  const inWorld = new Vector3(move.right, move.up, -move.forward).normalize().applyQuaternion(eye);
  assert(inWorld.dot(new Vector3(0, 0, 1).applyQuaternion(active)) > 0.999999);
}
function checkApproach(id, expected) {
  const end = ops.tool(id),
    result = nearest(id);
  verifyOpticalAxes(end, rigs.get(end.armId).type === 'TH' ? 'large' : 'small');
  assert.equal(result.site?.id, expected, [result.reason, result.site?.id].join(' '));
  const initial = ops.captureProbe(id, expected);
  assert(!initial.inside && !ops.busy);
  let probe = initial;
  for (let i = 0; i < 100 && !probe.inside; i++) {
    const guide = armCaptureGuidance(end, result.site.object, probe);
    const correction = guide.turn || guide.move;
    assert(correction && !guide.behind);
    const [axis, value] = Object.entries(correction).sort(
      (a, b) => Math.abs(b[1]) - Math.abs(a[1])
    )[0];
    const step = ops.jogTool(id, { [axis]: Math.sign(value) }, 0.08, { capture: false });
    assert(
      step.ok && step.moved && !step.captured,
      [axis, step.reason, step.blocker?.name].join(' ')
    );
    assert(!ops.busy, 'A guidance read must never initiate capture');
    probe = ops.captureProbe(id, expected);
  }
  assert(probe.inside, JSON.stringify(probe));
  const directions = armCaptureGuidance(end, result.site.object, probe);
  assert.equal(directions.move, null);
  assert.equal(directions.turn, null);
  assert(!ops.state(id).contact);
  return result.site;
}

assert.equal(nearest(th).reason, 'needs-deploy');
const largeSite = th + ':TH_RESOURCE',
  smallSite = wt + ':WT_DORSAL';
backAway(th, largeSite);
const visible = nearest(th);
assert.equal(visible.site?.id, largeSite);
const eye = ops.tool(th).wrist.getWorldPosition(new Vector3());
const opaque = new Mesh(new BoxGeometry(0.12, 0.12, 0.12), new MeshBasicMaterial());
opaque.position.copy(eye).lerp(visible.site.object.getWorldPosition(new Vector3()), 0.35);
opaque.updateMatrixWorld(true);
assert(
  !clearArmSightline(ops.tool(th), visible.site, [opaque]),
  'An intervening surface blocks the candidate'
);
assert.notEqual(nearestArmCapture(ops, th, 'large', 5, [opaque]).site?.id, largeSite);
opaque.visible = false;
assert(clearArmSightline(ops.tool(th), visible.site, [opaque]));
opaque.geometry.dispose();
opaque.material.dispose();
// Introduce a real pilot yaw, then let the signed rotation instructions
// close both orientation and translation with the normal collision checks.
for (let i = 0; i < 7; i++) {
  const jog = ops.jogTool(th, { yaw: 1 }, 0.08, { capture: false });
  assert(jog.ok && jog.moved);
}
assert(ops.captureProbe(th, largeSite, 5).tiltDegrees > 5);
checkApproach(th, largeSite);
finish(ops.command(th, 'park'));
backAway(wt, smallSite);
checkApproach(wt, smallSite);
finish(ops.command(wt, 'park'));

finish(ops.command(wt, 'grapple', smallSite));
finish(ops.command(wt, 'step'));
assert.equal(ops.tool(wt).wrist, rigs.get(wt).baseCamera);
finish(ops.command(wt, 'unberth'));
checkApproach(wt, wt + ':home-base');
finish(ops.command(wt, 'park'));

finish(ops.command(th, 'assemble', wt));
assert(ops.tool(th).combined);
assert.equal(ops.tool(th).tip, rigs.get(wt).baseTip);
assert.equal(nearest(th).site?.id, nearest(wt).site?.id);
checkApproach(th, wt + ':home-base');
finish(ops.parkAll());
console.log(
  'Wrist guidance reached the capture window with real large, small, reversed and combined ends. Occluded targets were skipped.'
);
