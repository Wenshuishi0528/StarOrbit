import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { illuminationModel, hitsSolid } from '../src/payload-environment.js';
import { csv, seriesFor, stats } from '../src/payload-data.js';
import { runExperiment } from '../src/payload-physics.js';

const ex = [1, 0, 0],
  ey = [0, 1, 0],
  ez = [0, 0, 1],
  origin = [0, 0, 0];
const box = { lo: [-1, -1, -1], hi: [1, 1, 1] };
const tube = { lo: [-1], hi: [1], r: 1 };
for (const shape of [box, tube]) {
  assert.equal(hitsSolid(shape, [-2, 0, 0], ex), true); // cap
  assert.equal(hitsSolid(shape, [0, -2, 0], ey), true);
  assert.equal(hitsSolid(shape, origin, ey), true);
  assert.equal(hitsSolid(shape, [1, 0, 0], ex), false); // reject self-hits
  assert.equal(hitsSolid(shape, [0, 2, 0], ey), false);
  assert.equal(hitsSolid(shape, [-2, 2, 0], ex), false);
  assert.equal(hitsSolid(shape, [-2, 0, 0], ey), false);
  assert.equal(hitsSolid(shape, [0, 1, 0], ez), shape === box);
}
assert.equal(hitsSolid(box, [-3, 0.9, 0.9], ex), true);
assert.equal(hitsSolid(tube, [-3, 0.9, 0.9], ex), false);
assert.equal(hitsSolid(tube, [0, -2, 1], ey), true);
assert.equal(hitsSolid(tube, [-3, 1.5, 0], [1, -1, 0]), true);
assert.equal(hitsSolid(tube, [-3, 1.5, 0], [1, 1, 0]), false);

// Ray transforms use column-major inverse matrices. Only the origins
// translate. The second panel faces away but still contributes to area.
const inverse = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1];
const points = [origin, [3, 0, 0]];
const geometry = {
  solids: [
    { ...box, m: inverse(0, 0, 3) },
    { ...box, id: 'P1', m: inverse(3, 0, 3) },
  ],
  panels: [
    { id: 'P1', points, normal: ez, area: 3 },
    { id: 'B', points, normal: [0, 0, -1], area: 1 },
  ],
  instruments: [
    { id: 'P1', points, cone: [ex, ey, ez] },
    { id: 'P2', points, cone: [ez] },
  ],
};
const model = illuminationModel(geometry);
const frame = (sunLocal, illumination = 1) => model({ sunLocal, illumination });
assert.deepEqual(frame(ez), {
  generation: 3 / 8,
  sites: { P1: { visibility: 0.5, view: 2 / 3 }, P2: { visibility: 0, view: 0 } },
});
assert.equal(frame(ez, 0.2).generation, (0.2 * 3) / 8);
assert.equal(frame(ez, 0).generation, 0);
assert.equal(frame([0, 0, -1]).generation, 0.25);
assert.equal(frame(ex).generation, 0);
assert.equal(frame(ex).sites.P1.visibility, 1);
assert.equal(frame([0.6, 0, 0.8]).generation, (0.8 * 3) / 4);
const rotated = illuminationModel({
  // Local x of the cylinder is world z and local y is world x.
  solids: [{ ...tube, m: [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, -3, 0, 0, 1] }],
  panels: [],
  instruments: [{ id: 'x', points: [origin], cone: [ez] }],
});
assert.deepEqual(rotated({ sunLocal: ez, illumination: 1 }), {
  generation: 0,
  sites: { x: { visibility: 0, view: 0 } },
});
assert.equal(rotated({ sunLocal: ex, illumination: 1 }).sites.x.visibility, 1);

const orbit = JSON.parse(readFileSync(new URL('./reference/css-20261109.json', import.meta.url)));
const job = {
  start: orbit.rows[0][0],
  duration: 20,
  step: 10,
  payloads: [
    {
      id: 'P1',
      site: 'S1',
      type: 'temperature',
      width: 0.5,
      initialC: 30,
      period: 20,
      bias: 2,
      noise: 0,
      gain: 2,
      offset: -1,
    },
    { id: 'P2', site: 'S2', type: 'infrared', on: false },
  ],
};
const run = { job, result: runExperiment({ ...job, orbit }, model) };
const { result } = run;
const samples = result.results.P1;
const ch = samples.channels[0];
assert.equal(seriesFor(run, 'missing', 'temperature'), undefined);
assert.equal(seriesFor(run, 'P1', 'unknown'), undefined);
assert.equal(seriesFor(run, 'P1', 'toString'), undefined);
assert.equal(seriesFor(run, 'P1', 'temperature').channel, ch);
assert.equal(seriesFor(run, 'P1', 'temperature').values[0], 63);
assert.equal(seriesFor(run, 'P1', 'temperature', 'raw').values[0], 32);
assert.equal(seriesFor(run, 'P1', 'temperature', 'truth').values[0], 30);
assert.equal(seriesFor(run, 'P1', 'temperature').values[1], null);
assert.equal(seriesFor(run, 'P1', 'expansion').unit, 'mm');
assert.ok(Math.abs(seriesFor(run, 'P1', 'expansion').values[0] - 0.115) < 1e-12);
for (const [key, values] of Object.entries({
  body: samples.temperature,
  netHeat: samples.heat,
  light: samples.irradiance,
  clear: samples.visibility,
  fovClear: samples.view,
  generation: result.power,
  load: result.load,
  energy: result.energy,
  sunlight: result.sun,
}))
  assert.deepEqual(seriesFor(run, 'P1', key).values, values);
assert.deepEqual(stats([null, NaN, -4, 4, 6, Infinity, -Infinity]), {
  n: 3,
  min: -4,
  max: 6,
  mean: 2,
});
assert.deepEqual(stats([null, NaN]), { n: 0, min: null, max: null, mean: null });
assert.equal(stats(seriesFor(run, 'P1', 'temperature').values).n, 2);
assert.equal(stats(seriesFor(run, 'P2', 'earthIR').values).n, 0);

const text = csv(run);
assert.ok(text.startsWith('\uFEFFutc,'));
assert.ok(text.endsWith('\r\n'));
assert.doesNotMatch(text, /null|NaN|undefined/);
const [header, ...rows] = text
  .slice(1)
  .trimEnd()
  .split('\r\n')
  .map((r) => r.split(','));
assert.equal(rows.length, 3);
assert.equal(new Set(header).size, header.length);
for (const row of rows) assert.equal(row.length, header.length);
const field = (i, key) => rows[i][header.indexOf(key)];
assert.equal(field(0, 'utc'), new Date(job.start).toISOString());
assert.equal(field(0, 'P1_temperature_S1_temperature_cal_°C'), '63');
assert.equal(field(1, 'P1_temperature_S1_temperature_raw_°C'), '');
assert.ok(field(1, 'P1_temperature_S1_temperature_truth_°C'));
assert.equal(field(1, 'P2_infrared_S2_status'), 'off');
assert.equal(field(1, 'P2_infrared_S2_earthIR_cal_W/m²'), '');
assert.equal(+field(0, 'load_W'), result.load[0]);
console.log('Payload visibility, view cones, series, calibration statistics and CSV passed.');
