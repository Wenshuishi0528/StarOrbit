import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createUniverseStellarLayer } from '../src/universe-stellar.js';
import {
  buildStellarQuery,
  parseStellarPage,
  stellarSightline,
  findGaiaId,
  unpackStellarCatalog,
} from '../src/universe-stellar-catalog.js';

const base = 5012345678901234561n;
const tick = () => new Promise((done) => setTimeout(done, 0));
function camera() {
  const c = new THREE.PerspectiveCamera(60, 2, 0.01, 100000);
  c.updateProjectionMatrix();
  c.updateMatrixWorld();
  return c;
}
const csvHead = 'source_id,ra,dec,parallax,phot_g_mean_mag,bp_rp';
test('Gaia CSV preserves 64-bit identities, measured distances and missing colours', () => {
  const rows = parseStellarPage(
    csvHead + '\n' + base + ',90,0,100,12,\n' + (base + 1n) + ',0,90,10,4,0.59'
  ).rows;
  assert.equal(rows[0].id, base);
  assert.ok(Math.abs(rows[0].xyz[1] - 32.61563777) < 1e-6);
  assert.equal(rows[0].color, 99);
  assert.throws(() => parseStellarPage(csvHead + '\n' + base + ',90,0,-5,12,1'));
  assert.match(buildStellarQuery(75, 20, base), /source_id>5012345678901234561 ORDER BY source_id/);
  assert.throws(() => buildStellarQuery(NaN, 45));
  const c = camera();
  assert.equal(stellarSightline({ centerLy: [0, 90, 0], camera: c }).ra, 90);
  assert.equal(stellarSightline({ centerLy: [0, 0, 0], camera: c }).dec, -90);
});
test('exact and partial identity searches, crossmatches, default detail, picking and paginated cone', async () => {
  let time = 0,
    fetchCount = 0,
    loads = 0;
  const ids = new BigUint64Array([base, base + 1n, base + 2n]);
  const data = {
    ids,
    xyz: new Float32Array([0, 0, -10, 15, 0, -8, 30, 0, -8]),
    photometry: new Float32Array([5, 0.1, 17, 0.5, 18, 1.3]),
    hipIds: new BigUint64Array([base + 2n]),
  };
  const calls = [];
  const layer = createUniverseStellarLayer({
    now: () => time,
    loadOffline: async () => {
      loads++;
      return data;
    },
    fetchPage: async (ra, dec, cursor) => {
      calls.push([ra, dec, cursor]);
      fetchCount++;
      return fetchCount === 1
        ? {
            rows: [
              { id: base, xyz: [0, 0, -10], g: 5, color: 0.1 },
              { id: base + 9n, xyz: [7, 3, -30], g: 14, color: 1 },
            ],
            more: true,
          }
        : { rows: [{ id: base + 10n, xyz: [7, 3.5, -30], g: 14, color: 1 }], more: false };
    },
  });
  const view = {
    eye: new THREE.Vector3(),
    camera: camera(),
    centerLy: [0, 0, 0],
    distanceLy: 1,
    width: 800,
    height: 400,
    opacity: 1,
    enabled: true,
    online: true,
    full: true,
  };
  await layer.preloadForQuery('M31');
  assert.equal(loads, 0);
  await layer.preloadForQuery('Gaia DR3 ' + base);
  assert.equal(loads, 1);
  assert.equal(layer.search('5012345').length, 3);
  assert.equal(layer.getObject('gaia:' + base).id, 'gaia:' + base);
  layer.update(view);
  assert.equal(layer.group.children[0].geometry.drawRange.count, 2);
  assert.equal(layer.pick(400, 200).object.id, 'gaia:' + base);
  assert.equal(layer.pick(400, 200).score, 0);
  assert.ok(layer.projectCandidates(4).length > 0);
  time = 800;
  layer.update(view);
  await tick();
  layer.update(view);
  assert.equal(calls[0][1], -90);
  assert.equal(layer.status().onlineCount, 2);
  assert.equal(layer.group.children[1].geometry.attributes.position.count, 1);
  assert.equal(layer.status().onlineCanLoadMore, true);
  assert.equal(layer.loadMore(), true);
  await tick();
  assert.equal(calls[1][2], base + 9n);
  assert.equal(layer.status().onlineCount, 3);
  assert.equal(layer.loadMore(), false);
  layer.update({ ...view, enabled: false });
  assert.equal(layer.pick(400, 200), null);
  assert.equal(layer.status().onlineCount, 0);
  layer.update({ ...view, distanceLy: 300000 });
  assert.equal(layer.status().onlineState, 'outside');
  layer.dispose();
});
test('the bundled catalogue is ordered, physically valid, and crossmatched', async () => {
  const { default: source } = await import('../assets/universe/stellar-gaia.json', {
    with: { type: 'json' },
  });
  const data = unpackStellarCatalog(source);
  assert.ok(data.ids.length > 60000 && data.hipIds.length > 10000 && source.overlap > 0);
  for (let i = 0; i < data.ids.length; i++) {
    assert.ok(i === 0 || data.ids[i - 1] < data.ids[i]);
    assert.ok(Math.hypot(...data.xyz.subarray(i * 3, i * 3 + 3)) > 0);
  }
  assert.equal(findGaiaId(data.ids, data.ids[17]), 17);
});

test('changing focus cancels the old sky query without losing the current field', async () => {
  const pending = [];
  let clock = 0;
  const layer = createUniverseStellarLayer({
    loadOffline: async () => ({
      ids: new BigUint64Array(),
      xyz: new Float32Array(),
      photometry: new Float32Array(),
    }),
    now: () => clock,
    fetchPage: (ra, dec, cursor, signal) =>
      new Promise((resolve) => pending.push({ ra, dec, signal, resolve })),
  });
  const view = {
    eye: new THREE.Vector3(),
    camera: camera(),
    centerLy: [1, 0, 0],
    distanceLy: 1,
    width: 800,
    height: 400,
    enabled: true,
    online: true,
  };
  layer.update(view);
  clock = 700;
  layer.update(view);
  assert.equal(pending.length, 1);
  const next = { ...view, centerLy: [0, 1, 0] };
  layer.update(next);
  assert.equal(pending[0].signal.aborted, true);
  clock += 700;
  layer.update(next);
  assert.equal(pending[1].ra, 90);
  pending[1].resolve({ rows: [{ id: base + 7n, xyz: [0, 2, 0], g: 14, color: 0.5 }], more: false });
  await tick();
  pending[0].resolve({ rows: [{ id: base, xyz: [1, 0, 0], g: 13, color: 0 }], more: false });
  await tick();
  assert.equal(layer.status().onlineCount, 1);
  assert.ok(layer.getObject('gaia:' + (base + 7n)));
  assert.equal(layer.getObject('gaia:' + base), null);
  layer.dispose();
});
