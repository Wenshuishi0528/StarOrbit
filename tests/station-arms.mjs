import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MathUtils, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VIEW_UNITS_PER_METRE } from '../src/missions.js';

const buffer = await readFile(process.argv[2] ?? new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  ''
);
function descendsFrom(object, ancestor) {
  for (let current = object.parent; current; current = current.parent)
    if (current === ancestor) return true;
  return false;
}
const angleTo = (first, second) =>
  first.getWorldQuaternion(new Quaternion()).angleTo(second.getWorldQuaternion(new Quaternion()));
const world = (node) => node.getWorldPosition(new Vector3());

for (const [type, fullLength] of [
  ['TH', 10.37],
  ['WT', 5.6],
]) {
  const prefix = 'ARM_' + type;
  const module = scene.getObjectByName('module_' + type);
  const rig = module.getObjectByName(prefix);
  assert.equal(rig.userData.armRig, type);
  const clone = module.clone(true);
  const copy = clone.getObjectByName(prefix);
  clone.updateMatrixWorld(true);
  const joints = Array.from({ length: 7 }, (_, index) =>
    copy.getObjectByName(prefix + '_J' + (index + 1))
  );
  const tip = copy.getObjectByName(prefix + '_TIP');
  const lens = copy.getObjectByName(prefix + '_WRIST_CAMERA');
  const sourceTip = rig.getObjectByName(tip.name);
  // Compare in module coordinates, independent of how a second copy docks.
  const still = module.clone(true);
  still.updateMatrixWorld(true);
  const stillTip = still.getObjectByName(tip.name);
  const rest = joints.map((joint) => joint.quaternion.clone());
  const originalSourcePose = sourceTip.getWorldQuaternion(new Quaternion());
  assert(descendsFrom(tip, joints[6]));
  assert(descendsFrom(lens, joints[5]));
  module.traverse((node) =>
    assert(!/TH_V10_ARM|WT_V03_SMALL_ARM_STOWED_SINGLE_SOLID/.test(node.name), node.name)
  );
  for (const [i, joint] of joints.entries()) {
    const parent = i ? joints[i - 1] : copy;
    assert(descendsFrom(joint, parent), joint.name);
    const { axis, minDeg, maxDeg } = joint.userData;
    assert.equal(axis.length, 3);
    const local = new Vector3(...axis);
    assert(Math.abs(local.length() - 1) < 1e-6, joint.name);
    assert(minDeg < 0 && maxDeg > 0, joint.name);
    const upstream = world(parent);
    const step = MathUtils.degToRad(Math.min(5, maxDeg));
    joint.quaternion.multiply(new Quaternion().setFromAxisAngle(local, step));
    clone.updateMatrixWorld(true);
    assert(world(parent).distanceTo(upstream) < 1e-8);
    assert(Math.abs(angleTo(tip, stillTip) - step) < 1e-6, joint.name + ' must rotate its tool');
    joint.quaternion.copy(rest[i]);
  }
  assert(originalSourcePose.angleTo(sourceTip.getWorldQuaternion(new Quaternion())) < 1e-6);

  const positions = {};
  for (const name of ['rack', 'A', 'B', 'transit']) {
    const pose = copy.userData.taskPoses[name];
    assert.equal(pose.length, 7);
    for (const [i, value] of pose.entries()) {
      const { axis, minDeg, maxDeg } = joints[i].userData;
      assert(Number.isFinite(value) && value >= minDeg && value <= maxDeg, type + ' ' + name);
      joints[i].quaternion
        .copy(rest[i])
        .multiply(
          new Quaternion().setFromAxisAngle(new Vector3(...axis), MathUtils.degToRad(value))
        );
    }
    clone.updateMatrixWorld(true);
    positions[name] = world(tip);
    const reach = positions[name].distanceTo(world(copy)) / VIEW_UNITS_PER_METRE;
    assert(reach <= fullLength + 0.45, type + ' target exceeds physical arm length: ' + reach);
  }
  for (const [a, b] of [
    ['rack', 'A'],
    ['rack', 'B'],
    ['A', 'B'],
  ])
    assert(
      positions[a].distanceTo(positions[b]) / VIEW_UNITS_PER_METRE > 0.2,
      type + ' ' + a + ' ' + b
    );
}
console.log(
  'Both station arms retain their seven moving joints, distinct reachable work sites and independent module copies.'
);
