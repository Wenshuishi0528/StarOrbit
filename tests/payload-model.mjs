import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, BoxGeometry, Group, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { catalog, couponSize } from '../src/payload-physics-settings.js';
import {
  disposePayload,
  makeAirlock,
  makePayload,
  paintPayload,
  payloadSites,
} from '../src/payload-model.js';
import { installFlexibleWings } from '../src/station-flexible-wings.js';
import { createStationAppearance } from '../src/station-realism.js';
import { meshBoundsTree } from '../src/mesh-bounds-tree.js';

const near = (a, b, eps = 1e-5) =>
  assert.ok(Math.abs(a - b) < eps, `${a} is not within ${eps} of ${b}`);
const xyz = (m) => new Vector3().setFromMatrixPosition(m);
const forward = (m) => new Vector3(0, 0, 1).transformDirection(m);
function rigid(m) {
  near(m.determinant(), 1);
  for (const i of [0, 1, 2]) near(new Vector3().setFromMatrixColumn(m, i).length(), 1);
}
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const ray = new Raycaster();
const root = new Group();
assert.equal(Object.keys(catalog).length, 14);
for (const spec of Object.values(catalog)) {
  const g = makePayload(spec);
  root.add(g);
  root.updateMatrixWorld(true);
  const { grip, sensor, size } = g.userData;
  const [w, d, h] = [spec.width * 5, spec.depth * 5, spec.height * 5];
  const b = new Box3().setFromObject(g);
  near(b.min.distanceTo(v(-w / 2, -d / 2, 0)), 0);
  near(b.max.distanceTo(v(w / 2, d / 2, h)), 0);
  near(v(...size).distanceTo(b.getSize(v())), 0);
  near(v(...grip).distanceTo(v(0, 0.28 * d, h)), 0);
  assert.ok(sensor[1] < 0 && sensor[2] > 0 && sensor[2] < h);
  // Verify the grasp transform against a real surface, not just the AABB.
  ray.set(v(0, grip[1], h + 1), v(0, 0, -1));
  ray.far = 1.1;
  near(ray.intersectObject(g)[0].distance, 1);
  const batches = g.children.length;
  assert.ok(batches <= 6);
  for (const child of g.children) {
    assert.ok(child.isMesh && child.geometry.index.count > 0);
    for (const attr of Object.values(child.geometry.attributes))
      assert.ok(attr.array.every(Number.isFinite));
  }
  const finishes = g.children.map((o) => o.material);
  for (const [field, max] of [
    ['irradiance', 1400],
    ['heat', 1000],
    ['visibility', 1],
  ]) {
    paintPayload(g, field, { [field]: 0 });
    const before = finishes[0].emissive.clone();
    assert.notEqual(before.getHex(), 0);
    paintPayload(g, field, { [field]: max });
    assert.ok(!before.equals(finishes[0].emissive));
  }
  paintPayload(g, 'temperature', { temperature: 0, plates: [-80, -30, 20, 120] });
  if (spec.type === 'material') {
    const samples = g.children.filter((o) => o.material.name.startsWith('sample'));
    const [cw, cd] = couponSize(spec.width, spec.depth);
    assert.equal(samples.length, 4);
    assert.equal(new Set(samples.map((o) => o.material.emissive.getHex())).size, 4);
    for (const child of samples) {
      const dim = new Box3().setFromObject(child).getSize(v());
      near(dim.x, cw * 5);
      near(dim.y, cd * 5);
    }
  }
  paintPayload(g, 'normal');
  assert.ok(
    finishes.every(
      (mat) => mat.emissive.getHex() === 0 && mat.color.getHex() === 0xffffff && mat.toneMapped
    )
  );
  let disposed = 0;
  for (const obj of [...finishes, ...g.children.map((o) => o.geometry)])
    obj.addEventListener('dispose', () => disposed++);
  disposePayload(g);
  assert.equal(disposed, batches * 2);
  assert.equal(root.children.length, 0);
}

const read = (name) => readFile(new URL('../assets/' + name, import.meta.url));
const bin = await read('station.glb');
const { scene } = await new GLTFLoader().parseAsync(
  bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
  ''
);
installFlexibleWings(scene);
createStationAppearance(scene, JSON.parse(await read('model.json')));
const modules = {};
const maxDimension = (key) => 5 * Math.max(...Object.values(catalog).map((s) => s[key]));
const volume = (height) => {
  const g = new BoxGeometry(maxDimension('width'), maxDimension('depth'), height);
  g.translate(0, 0, height / 2 + 0.003);
  g.computeBoundingBox();
  meshBoundsTree(g);
  return g;
};
const swept = volume(maxDimension('height') + 3.85),
  cargo = volume(maxDimension('height'));
for (const type of ['MT', 'WT']) {
  const mod = (modules[type] = scene.getObjectByName('module_' + type));
  mod.removeFromParent();
  mod.position.set(0, 0, 0);
  mod.rotation.set(0, 0, 0);
  mod.scale.setScalar(1);
  mod.updateMatrixWorld(true);
  const sites = payloadSites(type);
  assert.equal(sites.length, type === 'WT' ? 22 : 30);
  assert.equal(new Set(sites.map((s) => s.id)).size, sites.length);
  const rendered = [];
  mod.traverseVisible((o) => {
    if (o.isMesh && o.material.visible) rendered.push(o);
  });
  const fixed = rendered.map((o) => ({
    o,
    bounds: new Box3().setFromObject(o),
    inverse: o.matrixWorld.clone().invert(),
  }));
  for (const { id, deck, row, col, matrix, kind } of sites) {
    assert.equal(id, [type, deck, row, col].join('-'));
    assert.ok(row >= 1 && col >= 1 && (kind === 1 || kind === 2));
    rigid(matrix);
    const p = xyz(matrix),
      out = forward(matrix);
    assert.ok(v(0, p.y, p.z).dot(out) > 5);
    // Every named frame must land precisely on the seat of a rendered
    // receiver, including the mirrored lower deck and the tapered aft bays.
    const open = type === 'MT' && !['resource', 'wall'].includes(deck);
    const r = kind === 1 ? 0.82 : 0.98;
    const contact = open ? v(0.689 * r, 0, 0.25) : v(0.841 * r, 0.831 * r, 0.25);
    ray.set(contact.applyMatrix4(matrix), out.negate());
    ray.far = 0.4;
    const hit = ray.intersectObjects(rendered, false)[0];
    assert.ok(hit, id);
    near(hit.distance, 0.25);
    assert.equal(hit.object.name, type + ' hull ' + (open ? 'aluminium' : 'steel'));
    // The largest catalogue envelope must pass the whole receiver and
    // clear neighbouring hardware, in particular the WT reflector rim.
    const window = swept.boundingBox.clone().applyMatrix4(matrix);
    for (const { o, bounds, inverse } of fixed) {
      if (!window.intersectsBox(bounds)) continue;
      assert.ok(
        !meshBoundsTree(o.geometry).intersectsGeometry(swept, inverse.clone().multiply(matrix)),
        id + ' intersects ' + o.name
      );
    }
  }
  const original = sites[0].matrix.clone();
  sites[0].matrix.identity();
  assert.ok(payloadSites(type)[0].matrix.equals(original));
}
assert.equal(payloadSites('TH').length, 0);

// One articulated instance must not punch holes in its shared template.
const mt = modules.MT,
  other = mt.clone();
const barrel = mt.getObjectByName('Cone022'),
  original = barrel.geometry;
const cabin = mt.getObjectByName('UD_FIXED_UNION_MT_FLUSH_V15001_1'),
  closed = cabin.geometry;
const visible = mt.getObjectByName('MT_Cargo_closed_square_door');
const before = mt.children.length;
const airlock = makeAirlock(mt);
assert.notEqual(barrel.geometry, original);
assert.equal(other.getObjectByName('Cone022').geometry, original);
assert.equal(visible.visible, false);
const outer = mt.getObjectByName('Transfer electric hatch');
const inner = mt.getObjectByName('Transfer inner hatch');
const tray = mt.getObjectByName('Transfer platform');
const assembly = mt.getObjectByName('Transfer airlock'),
  envelope = new Box3();
assert.equal(forward(airlock.pose(0)).x, -1);
let prev;
for (let i = 0; i <= 100; i++) {
  const matrix = airlock.pose(i / 100);
  mt.updateMatrixWorld(true);
  rigid(matrix);
  assert.ok(
    !inner.rotation.y || (!outer.rotation.x && !outer.position.z),
    'airlock doors interlocked'
  );
  envelope.setFromObject(assembly, true);
  assert.ok(
    envelope.min.z > -7.2 && envelope.max.z < 7.2,
    'moving door and rails stay inside the shell below both decks'
  );
  matrix.elements.forEach((x, j) => near(x, tray.matrixWorld.elements[j]));
  for (const shell of [barrel, cabin]) {
    const local = shell.matrixWorld.clone().invert().multiply(matrix);
    assert.ok(
      !meshBoundsTree(shell.geometry).intersectsGeometry(cargo, local),
      'tray passes through the open passage'
    );
  }
  if (prev) assert.ok(xyz(matrix).distanceTo(prev) < 1.1);
  prev = xyz(matrix);
}
assert.ok(airlock.pose(1).equals(airlock.frame));
near(xyz(airlock.frame).distanceTo(v(52, -13.8, 0)), 0);
near(forward(airlock.frame).distanceTo(v(0, -1, 0)), 0);
for (const [p, first] of [
  [0, 'electric hatch'],
  [0.64, 'platform'],
  [1, 'platform'],
]) {
  airlock.pose(p);
  mt.updateMatrixWorld(true);
  const rendered = [];
  mt.traverseVisible((o) => {
    if (o.isMesh && o.material.visible) rendered.push(o);
  });
  ray.set(v(52, -20, 0), v(0, 1, 0));
  ray.far = 20;
  const hit = ray.intersectObjects(rendered, false)[0];
  assert.ok(hit.object.name.startsWith('Transfer ' + first));
  near(hit.point.y, p === 1 ? -13.8 : p === 0 ? -8.485 : -2.55, 0.01);
}
airlock.dispose();
assert.equal(mt.children.length, before);
assert.equal(barrel.geometry, original);
assert.equal(cabin.geometry, closed);
assert.equal(visible.visible, true);
console.log(
  'Checked 14 payload models, field colours, 52 physical attachment frames and Mengtian airlock.'
);
