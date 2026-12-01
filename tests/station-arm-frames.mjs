import assert from 'node:assert/strict';
import { armCaptureLimits, armCaptureWindow } from '../src/station-arm-capture.js';
import { readFile } from 'node:fs/promises';
import { Group, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  armAdapterFrame,
  armCaptureFrame,
  armCoordinatesMetres,
  armInstallationFrame,
  armReferenceBasis,
} from '../src/station-arm-frames.js';
import { readArmRig } from '../src/station-arm-rig.js';

const asset = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  asset.buffer.slice(asset.byteOffset, asset.byteOffset + asset.byteLength),
  ''
);
const assembly = new Group();
assembly.add(scene);
assembly.rotation.set(0.51, -0.37, 1.14);
assembly.position.set(141, -70, 26);
assembly.scale.setScalar(2.5);
const position = (node) => node.getWorldPosition(new Vector3());
const axis = (frame, column) => new Vector3().setFromMatrixColumn(frame, column);
function near(a, b, message) {
  assert(a.distanceTo(b) < 0.00001, message + ' ' + a.toArray() + ' / ' + b.toArray());
}

for (const type of ['TH', 'WT']) {
  const module = scene.getObjectByName('module_' + type);
  const rig = readArmRig(module, type);
  const family = type === 'TH' ? 'large' : 'small';
  const base = module.getObjectByName('ARM_' + type + '_HOME_BASE');
  const frame = armInstallationFrame(rig);
  const y = new Vector3(type === 'TH' ? -1 : 1, 0, 0).transformDirection(module.matrixWorld);
  near(axis(frame, 1), y, 'Installation +Y follows its own host longitudinal axis');
  near(
    axis(frame, 2),
    new Vector3(0, 0, 1).transformDirection(base.matrixWorld),
    'Installation +Z points out of its mounting face'
  );
  assert(Math.abs(frame.determinant() - 1) < 1e-6);
  near(new Vector3(0, 1, 0).applyQuaternion(armReferenceBasis(rig)), y, 'Jog basis');
  near(armCoordinatesMetres(frame, position(base), 2.5), new Vector3(), 'Installation origin');
  near(
    armCoordinatesMetres(frame, position(base).addScaledVector(y, 12.5), 2.5),
    new Vector3(0, 1, 0),
    'Metres after assembly translation, rotation and scaling'
  );

  for (const [face, tip, wrist] of [
    [base, rig.baseTip, rig.baseCamera],
    [module.getObjectByName('ARM_' + type + '_HOME_PARK'), rig.tip, rig.wrist],
  ]) {
    const active = armCaptureFrame({ tip, wrist });
    const passive = armAdapterFrame({ object: face, family });
    near(
      axis(active, 0),
      new Vector3(0, 0, -1).transformDirection(tip.matrixWorld),
      '501 outward approach'
    );
    const angle = new Quaternion()
      .setFromRotationMatrix(active)
      .angleTo(new Quaternion().setFromRotationMatrix(passive));
    assert(angle < 0.0001, 'Optical clocking at either captured end');
    near(
      armCoordinatesMetres(passive, position(tip), 2.5),
      new Vector3(type === 'WT' ? 0.0005 : 0, 0, 0),
      '503 offset / 502 centre'
    );
  }
  rig.mobile.position.add(new Vector3(5, 2, -4));
  assert(armInstallationFrame(rig).equals(frame), 'Walking must never move the launch reference');
}
assert.equal(armInstallationFrame(null), null);
assert.equal(armAdapterFrame({ object: new Group(), family: 'small' }), null);
// Exercise measured tolerance in the target's own coordinates under a parent transform.
const socket = new Group();
socket.position.set(32, -4, 19);
socket.rotation.set(0.7, -1.1, 0.9);
socket.scale.setScalar(2.4);
const tip = new Group();
socket.add(tip);
function approach(family, x, y, z, tilt, roll, degrees) {
  tip.position.set(5 * x, 5 * y, 5 * z);
  tip.rotation.set((tilt * Math.PI) / 180, 0, (roll * Math.PI) / 180, 'XYZ');
  return armCaptureWindow(tip, socket, family, degrees);
}
for (const family of ['large', 'small']) {
  const limits = armCaptureLimits(family);
  const { degrees, lateralMetres, axialMetres } = limits;
  assert(
    approach(family, lateralMetres, 0, axialMetres, degrees, -degrees).inside,
    'Simultaneous tilt, roll and offsets'
  );
  assert(
    !approach(family, lateralMetres * 0.8, lateralMetres * 0.8, 0, 0, 0).inside,
    'Radial envelope is circular'
  );
  assert(!approach(family, 0, 0, -0.003, 0, 0).inside, 'Behind fixture');
  assert(!approach(family, 0, 0, axialMetres + 0.001, 0, 0).inside, 'Outside approach distance');
  assert(!approach(family, 0, 0, 0, degrees + 0.1, 0).inside);
  assert(!approach(family, 0, 0, 0, 0, -degrees - 0.1).inside);
  assert(!approach(family, 0, 0, 0, 179, 0).inside, 'Opposite face');
  const valid = approach(family, 0, 0, 0.01, 0, -2);
  assert.equal(armCaptureWindow(tip.matrixWorld, socket.matrixWorld, family).inside, valid.inside);
  assert(Math.abs(valid.axialMetres - 0.01) < 1e-8);
  assert.equal(armCaptureLimits(family, -200).degrees, limits.minDegrees);
  assert.equal(armCaptureLimits(family, 200).degrees, limits.maxDegrees);
}
assert.equal(armCaptureWindow(null, socket, 'small').inside, false);
console.log(
  'Checked GB/T 42042 frames 114, 206, 501, 502 and 503 with installed flight-model interfaces.'
);
