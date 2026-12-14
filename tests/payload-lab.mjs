import assert from 'node:assert/strict';
import { readLab, makeDevice, payloadSpec, validateDevices } from '../src/payload-catalog.js';
import { compatible, captureExperiment, siteKey } from '../src/payload-snapshot.js';
import { illuminationModel } from '../src/payload-environment.js';
import { payloadSites } from '../src/station-lab-platforms.js';
import { canEnterStationWork } from '../src/station-work-entry.js';
import { Group, BoxGeometry, Mesh, MeshBasicMaterial, Matrix4 } from 'three';

const slots = { TH_MENGTIAN: 'MT', TH_WENTIAN: 'WT', 'TH_FORWARD/TH_WENTIAN': 'WT' };
const sites = new Map();
for (const [owner, type] of Object.entries(slots))
  for (const s of payloadSites(type)) {
    const site = { ...s, world: s.matrix.clone(), owner, type };
    sites.set(siteKey(site), site);
  }
const fixed = sites.get('TH_MENGTIAN@MT-fixed-3-2');
const a = makeDevice('material', fixed, []),
  b = makeDevice('custom', sites.get('TH_MENGTIAN@MT-fixed-3-1'), [a]);
assert.equal(a.on, false);
assert.equal(b.id, 'P2');
b.on = true;
b.watts = 120;
const lab = readLab(null, slots);
lab.devices = [a, b];
lab.notes = '夜侧，试片 4';
const round = () => readLab(JSON.parse(JSON.stringify(lab)), slots, true);
assert.deepEqual(round(), lab);
assert.deepEqual(validateDevices([a], { TH_MENGTIAN: 'WT' }), []);
assert.equal(compatible(sites, [a], fixed, b), 'occupied');
assert.equal(compatible(sites, [a], fixed, a), '');
assert.equal(compatible(sites, [b], fixed, a), '');
for (const input of [
  [a, a],
  [b, { ...a, id: b.id }],
  [{ ...a, type: 'constructor' }],
  [{ ...a, id: '__proto__' }],
  [{ ...a, owner: 'toString' }],
  [{ ...a, on: 1 }],
  [{ ...a, period: 0 }],
  [{ ...a, site: 'MT-fixed-2-3' }],
  [{ ...b, watts: 121 }],
  [{ ...a, noise: Infinity }],
  [{ ...b, source: '<script>' }],
]) {
  assert.throws(() => readLab({ ...lab, devices: input }, slots, true));
}
assert.throws(() => readLab({ ...lab, notes: 'x'.repeat(4001) }, slots, true));
assert.throws(() => readLab({ ...lab, config: { soc: 2 } }, slots, true));
const group = new Group(),
  panel = new Mesh(new BoxGeometry(2, 3, 0.006), new MeshBasicMaterial());
panel.material.name = 'CSS_solar_film';
panel.position.set(-20, 0, 0);
group.add(panel);
const api = { groups: { TH_MENGTIAN: group }, types: { TH_MENGTIAN: 'MT' }, model: group };
const { geometry, payloads } = captureExperiment(
  api,
  sites,
  new Map([[a.id, { userData: { sensor: [0, 0, payloadSpec(a).height * 5] } }]]),
  [a]
);
assert.equal(payloads[0].normal[2], 1);
assert.equal(geometry.panels.length, 2);
assert.equal(illuminationModel(geometry)({ sunLocal: [0, 0, 1], illumination: 0 }).generation, 0);
const s = { ...fixed, world: new Matrix4().copy(fixed.world), id: 'overlap' };
assert.equal(compatible(sites, [a], s, b), 'overlap');
for (const active of ['stationArms', 'eva', 'freeFlight', 'stationTransposition']) {
  assert.equal(canEnterStationWork({ payloadLab: { active: true } }, active), false);
  assert.equal(canEnterStationWork({ [active]: { opening: true } }, 'payloadLab'), false);
}
console.log('Payload manifest, relocation, interlocks and geometric snapshot passed');
