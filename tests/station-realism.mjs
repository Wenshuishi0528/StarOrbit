import { exposures, resourceSites } from '../src/station-lab-platforms.js';
import { setFlightNumber } from '../src/station-lettering.js';
import { cleanFlightNumbers, presetNumbers } from '../src/station-flight-numbers.js';
import { createStationTransposition } from '../src/station-transposition.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { installFlexibleWings } from '../src/station-flexible-wings.js';
import { createStationAppearance } from '../src/station-realism.js';
import { bindDockFaces } from '../src/station-dock-state.js';
import { createFreeFlightAssembly } from '../src/free-flight-assembly.js';
import { SolarTracker } from '../src/solar.js';

const read = (name) => readFile(new URL('../assets/' + name, import.meta.url));
const raw = await read('station.glb'),
  meta = JSON.parse(await read('model.json'));
const { scene } = await new GLTFLoader().parseAsync(
  raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
  ''
);
installFlexibleWings(scene);
const originals = [];
scene.traverse((o) => {
  if (o.isMesh) originals.push([o, o.geometry, o.material, o.visible]);
});
const groups = {},
  rig = {};
for (const type in meta.modules) {
  const module = (groups[type] = scene.getObjectByName('module_' + type));
  rig[type] = {
    left: module.getObjectByName('pitch_' + type + '_L'),
    right: module.getObjectByName('pitch_' + type + '_R'),
    roll: module.getObjectByName('roll_' + type),
  };
}
const tracker = new SolarTracker({ model: scene, groups, rig });
function sample() {
  tracker.rebuild();
  return [
    tracker.meshes.length,
    ...Object.values(tracker.wings).flatMap((pair) => pair.map((w) => [w.area, w.samples.length])),
  ];
}
const initial = sample();
const deckCounts = (type) => Object.values(exposures[type]).map((rows) => rows.join('').length);
assert.deepEqual(deckCounts('WT'), [9, 5]);
assert.deepEqual(deckCounts('MT'), [8, 8, 8]);
assert.equal(resourceSites.WT.length, 8);
assert.equal(resourceSites.MT.length, 3);
const appearance = createStationAppearance(scene, meta);
const ships = [groups.SZ.clone(), groups.SZ.clone()];
const mark = (s) => s.getObjectByName('Flight_marking');
setFlightNumber(ships[0], 'SZ', 23);
setFlightNumber(ships[1], 'SZ', 19);
setFlightNumber(groups.TZ, 'TZ', 6);
assert.equal(mark(groups.TZ), undefined);
assert.equal(groups.TZ.userData.flightNumber, undefined);
assert.equal(mark(ships[1]).userData.marking, 'SZ-19');
assert.equal(mark(ships[0]).userData.marking, 'SZ-23');
assert.equal(mark(groups.SZ).children.length, 0);
for (const n of [1, 580, 649, 37]) setFlightNumber(ships[0], 'SZ', n);
assert.equal(mark(ships[0]).children.length, 5);
appearance.set(ships[0], false);
assert(!mark(ships[0]).visible);
appearance.set(ships[0], true);
assert(mark(ships[0]).visible);
setFlightNumber(ships[0], 'SZ', null);
assert.equal(mark(ships[0]).children.length, 0);
assert.equal(ships[0].userData.flightNumber, undefined);
assert.equal(ships[1].userData.flightNumber, 19);
assert.deepEqual(
  cleanFlightNumbers(assemblyPresetSlots('flyby'), { ...presetNumbers('full'), TH_AFT: 4 }),
  { TH_FORWARD: 17 }
);
assert.deepEqual(sample(), initial);
for (const [, samples] of initial.slice(1)) assert.equal(samples, 8);
let added = 0,
  ports = 0,
  wings = 0;
scene.traverse((o) => {
  if (o.userData.realPort) ports++;
  if (o.userData.realOnly && /_(array|membrane)$/.test(o.name)) wings++;
  if (!o.isMesh || !o.userData.stationDetail) return;
  added++;
  assert(o.userData.solarDisplay);
  const g = o.geometry;
  for (const a of Object.values(g.attributes)) assert(a.array.every(Number.isFinite), o.name);
  if (g.index)
    assert(
      g.index.array.every((v) => v < g.attributes.position.count),
      o.name
    );
});
assert.equal(ports, 10);
assert.equal(wings, 12);
// Measure rendered geometry, not just layout constants. Reject even a
// fourth hidden-looking rail running between the two flexible blankets.
for (const type of ['TH', 'WT', 'MT'])
  for (const side of ['L', 'R']) {
    const name = type + '_' + side + '_membrane_';
    const mast = groups[type].getObjectByName(name + 'Triangular_mast');
    const section = groups[type].getObjectByName(name + 'Triangular_guide');
    assert(mast && section);
    const {
      index,
      attributes: { position: p },
    } = mast.geometry;
    const rails = [];
    for (let i = 0; i < index.count; i += 3) {
      const tri = [0, 1, 2].map((j) => new Vector3().fromBufferAttribute(p, index.getX(i + j)));
      const box = new Box3().setFromPoints(tri);
      if (box.max.y - box.min.y < 10) continue;
      const pt = box.getCenter(new Vector3());
      pt.y = 0;
      const existing = rails.find((v) => v.distanceTo(pt) < 0.05);
      if (!existing) rails.push(pt);
    }
    assert.equal(rails.length, 3, name);
    assert.equal(rails.filter((v) => v.z > 0).length, 2);
    for (const [i, v] of rails.entries()) {
      const edge = v.distanceTo(rails[(i + 1) % 3]);
      assert(Math.abs(edge - (type === 'TH' ? 0.352 : 0.386)) < 0.024);
    }
    const cells = groups[type].getObjectByName(name + 'CSS_solar_film');
    cells.geometry.computeBoundingBox();
    mast.geometry.computeBoundingBox();
    assert(mast.geometry.boundingBox.max.y - cells.geometry.boundingBox.max.y > 0.38);
  }
for (const side of ['L', 'R']) {
  const wing = groups.XT.getObjectByName('XT_' + side + '_array');
  const cells = wing.getObjectByName(wing.name + '_CSS_rigid_cells');
  const p = cells.geometry.attributes.position;
  // At any pitch there must be no blanket, frame or backplane in the two missing corners.
  assert.equal(p.count, 16);
  const plates = [];
  for (let i = 0; i < p.count; i += 4) {
    const x = (p.getX(i) + p.getX(i + 2)) * 0.5;
    plates.push([Math.round(x / 2.17) || 0, p.getY(i) > 6 ? 1 : 0]);
  }
  assert.deepEqual(plates, [
    [-1, 0],
    [0, 0],
    [1, 0],
    [0, 1],
  ]);
  for (const mesh of wing.children) {
    const q = mesh.geometry.attributes.position;
    for (let i = 0; i < q.count; i++) if (q.getY(i) > 6.68) assert(Math.abs(q.getX(i)) < 1.1);
  }
}
assert.deepEqual(exposures.WT.windward, ['111', '1', '1']);
assert.equal(resourceSites.WT.length + deckCounts('WT').reduce((a, b) => a + b, 0), 22);
const oldRim = groups.SZ.getObjectByName('SZ_Orbital_lower_round_hatch_rim');
assert(oldRim.userData.printOnly && !oldRim.material.visible);
// The entry cover is closed, with an opaque central surface above the quilt.
const lid = groups.SZ.getObjectByName('SZ hull white').geometry.attributes.position;
assert(
  Array.from({ length: lid.count }, (_, i) => i).some(
    (i) => Math.hypot(lid.getX(i) - 10.292, lid.getY(i)) < 0.01 && lid.getZ(i) < -5.8
  )
);

const meshBox = (o) => {
  const b = new Box3();
  // Measure at the outer edge of each cassette. The centre strut
  // continues inboard all the way to the bearing.
  o.updateWorldMatrix(true, true);
  const p = new Vector3();
  o.traverseVisible((m) => {
    if (!m.isMesh || !m.material.visible) return;
    const vertices = m.geometry.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      p.fromBufferAttribute(vertices, i);
      if (Math.abs(p.x) > 2.5) b.expandByPoint(p.applyMatrix4(m.matrixWorld));
    }
  });
  return b;
};
for (const type of ['WT', 'MT']) {
  const left = meshBox(groups[type].getObjectByName(type + '_L_membrane'));
  const right = meshBox(groups[type].getObjectByName(type + '_R_membrane'));
  const span = right.max.y - left.min.y;
  assert(Math.abs(span / 5 - 55) < 0.03);
  assert(Math.abs((right.min.y - left.max.y) / span - 0.17) < 0.003);
}
for (const [o] of originals) if (o.userData.printOnly) assert(!o.material.visible);
appearance.set(scene, false);
for (const [o, g, m, v] of originals) {
  assert.equal(o.material, m);
  assert.equal(o.geometry, g);
  assert.equal(o.visible, v);
  if (!o.userData.solarDisplay) assert(o.geometry.boundsTree, o.name);
}
scene.traverseVisible((o) => assert(!o.userData.stationDetail));
assert.deepEqual(sample(), initial);
appearance.set(scene, true);
const slots = assemblyPresetSlots('flyby');
assert.deepEqual(slots, {
  TH_WENTIAN: 'WT',
  TH_MENGTIAN: 'MT',
  TH_FORWARD: 'SZ',
  TH_LOWER: '',
  TH_AFT: 'TZ',
});
const oldFlight = createFreeFlightAssembly(groups, meta, { slots }, appearance);
const stack = createFreeFlightAssembly(groups, meta, { slots, realistic: true }, appearance);
const forward = stack.definitions.find((s) => s.portId === 'TH_FORWARD');
const printForward = oldFlight.definitions.find((s) => s.portId === 'TH_FORWARD');
assert(Math.abs(forward.port[0] - 1.52) < 1e-5);
assert(Math.abs(printForward.port[0] - 2) < 1e-5);
assert(Math.abs(printForward.position[0] - forward.position[0] - 0.69) < 1e-5);
assert(groups.TH.userData.orbital);
for (const type of ['WT', 'MT'])
  for (const method of ['dedicated', 'large']) {
    const rehearsal = createStationTransposition({ templates: groups, meta, type, method });
    for (const phase of ['capture', 'unlock', 'transfer', 'dock', 'release']) {
      assert.equal(rehearsal.state.next, phase);
      assert(rehearsal.command('next').ok);
      rehearsal.update(60);
      assert.notEqual(rehearsal.state.phase, 'blocked', String(rehearsal.state.blocker));
    }
    assert.equal(rehearsal.state.phase, 'complete');
    rehearsal.dispose();
  }
const face = (group, key) =>
  group.getObjectByName('OrbitalDock_' + key).children.find((c) => c.userData.freeFace);
const core = stack.root.getObjectByName('flight:TH');
const ship = stack.root.getObjectByName('flight:TH_FORWARD');
const ring = face(core, 'TH_FORWARD'),
  mate = face(ship, 'SZ_INBOARD');
assert(face(core, 'TH_LOWER').visible);
assert(!ring.visible && !mate.visible);
ship.parent.position.x += 1;
stack.syncDocks();
assert(ring.visible && mate.visible);
const slider = mate.getObjectByName('Capture_ring');
assert.equal(slider.position.z, 0);
ship.parent.position.x -= 0.9;
stack.syncDocks();
assert(ring.visible && mate.visible && slider.position.z < -0.55);
assert.equal(slider.scale.z, 1);
const stays = mate.getObjectByName('Capture_struts');
assert(stays.scale.z > 0 && stays.scale.z < 1);
ship.parent.position.x -= 0.1;
stack.syncDocks();
assert(!ring.visible && !mate.visible);
const graph = describeAssembly({ TH_FORWARD: 'TH', 'TH_FORWARD/TH_FORWARD': 'WT', TH_AFT: 'XT' });
const matrices = placementMatrices(meta, graph, undefined, true),
  all = new Map(),
  root = new Group();
for (const { id, type } of graph.instances) {
  const g = groups[type].clone();
  matrices.get(id).decompose(g.position, g.quaternion, g.scale);
  root.add(g);
  all.set(id, g);
}
root.scale.setScalar(0.2);
root.position.copy(new Vector3(20, 40, 15));
const sync = bindDockFaces(all, graph);
const nested = all.get('TH_FORWARD');
assert(!face(nested, 'TH_AFT').visible && !face(all.get('TH_AFT'), 'XT_REAR').visible);
const lab = all.get('TH_FORWARD/TH_FORWARD');
assert(!face(lab, 'WT_INBOARD').visible && !face(nested, 'TH_FORWARD').visible);
const after = describeAssembly({ TH_FORWARD: 'TH', 'TH_FORWARD/TH_WENTIAN': 'WT', TH_AFT: 'XT' });
placementMatrices(meta, after, undefined, true)
  .get('TH_FORWARD/TH_WENTIAN')
  .decompose(lab.position, lab.quaternion, lab.scale);
sync();
assert(
  face(nested, 'TH_FORWARD').visible &&
    !face(nested, 'TH_WENTIAN').visible &&
    !face(lab, 'WT_INBOARD').visible
);
console.log('Station realism verified', { ports, wings, added, originals: originals.length });
