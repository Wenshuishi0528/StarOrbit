import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, FrontSide } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { installFlexibleWings } from '../src/station-flexible-wings.js';
import { collisionEnvelope } from '../src/station-arm-rig.js';
import { SolarTracker } from '../src/solar.js';

const b = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
  ''
);
const groups = {},
  rig = {},
  model = new Group();
const panels = { TH: 48, WT: 92, MT: 92 };
const sharedMaterials = new Map();
for (const type of [...Object.keys(panels), 'SZ', 'TZ', 'XT']) {
  const left = scene.getObjectByName('pitch_' + type + '_L');
  const right = scene.getObjectByName('pitch_' + type + '_R');
  if (!panels[type] && !left) continue;
  assert(left && right);
  rig[type] = { left, right };
  groups[type] = new Group().add(left, right);
  model.add(groups[type]);
}
model.traverse((m) => {
  if (m.isMesh) sharedMaterials.set(m.material, m.material.visible);
});
const solar = new SolarTracker({ groups, rig, model });
solar.rebuild();
const before = solar.wings,
  occluders = solar.meshes;
const parts = collisionEnvelope(model).parts;
installFlexibleWings(model);
installFlexibleWings(model);
solar.rebuild();
assert.deepEqual(solar.meshes, occluders);
assert.deepEqual(collisionEnvelope(model).parts, parts);
assert.deepEqual(solar.wings, before);
for (const [mat, visible] of sharedMaterials) assert.equal(mat.visible, visible);
const textures = new Set();
for (const [type, wings] of Object.entries(solar.wings)) {
  for (const { root, area, samples } of wings) {
    const display = [];
    root.traverse((m) => {
      if (m.userData.solarDisplay) display.push(m);
    });
    if (!panels[type]) {
      assert.equal(display.length, 0);
      continue;
    }
    assert(area > 0 && samples.length === 8);
    assert(samples.every(({ mesh }) => mesh.visible && !mesh.material.visible));
    assert.equal(display.length, 2);
    const [sheet, mast] = display;
    assert(sheet.material.visible && mast.material.visible);
    assert.equal(sheet.material.side, FrontSide);
    textures.add(sheet.material.map);
    const { position, normal, uv } = sheet.geometry.attributes;
    assert.equal(position.count, panels[type] * 8);
    for (let i = 0; i < position.count; i += 8) {
      assert(normal.getZ(i) > 0.99 && normal.getZ(i + 4) < -0.99);
      assert(uv.getY(i) < 0.5 && uv.getY(i + 4) > 0.5);
    }
    assert.equal(root.clone().getObjectByName(sheet.name).geometry, sheet.geometry);
  }
}
assert.equal(textures.size, 1);
console.log(
  'Six CSS flexible wings, two faces, original solar sampling and collision proxies verified.'
);
