import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { geodeticToECEF } from '../src/ground-world-math.js';
import { EARTH_RADIUS, snapshot } from '../src/orbit.js';
import { runExperiment } from '../src/payload-physics.js';
import { catalog, payloadSpec, sources } from '../src/payload-physics-settings.js';
import {
  atomicOxygen,
  earthRays,
  earthView,
  neutralDensity,
} from '../src/payload-physics-environment.js';
import { decimalYear, magneticField } from '../src/payload-physics-magnetic.js';

const close = (actual, expected, tol = 1e-9) =>
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tol,
    String(actual) + ' differs from ' + expected + ' by more than ' + tol
  );
const orbit = JSON.parse(readFileSync(new URL('./reference/css-20261109.json', import.meta.url)));
const start = orbit.rows[0][0];
const atStart = snapshot(orbit, start);
const replay = (motion) =>
  runExperiment({
    orbit,
    start,
    duration: 2,
    step: 1,
    payloads: [{ id: 'P1', type: 'vibration', period: 1 }],
    motion,
  }).results.P1.channels[0].truth;
const original = replay();
const excited = replay({ delay: 1, rows: [[0.1, 10, 9.80665e-5]] });
close(excited[0], original[0]);
close(excited[1], Math.hypot(original[1], 10));
close(excited[2], original[2]);
const nadir = [0, 0, -1],
  up = [0, 0, 1],
  forward = [1, 0, 0];
function run(payloads, options = {}, geometry) {
  return runExperiment({ orbit, start, step: 10, duration: 60, payloads, ...options }, geometry);
}
const item = (type, options = {}) => ({ id: type, type, noise: 0, period: 10, ...options });
const channel = (data, key) => data.channels.find((c) => c.key === key);
const first = (data, key) => channel(data, key).truth[0];

// Official NCEI WMM2025_TestValues.txt, with the test points converted to
// ECEF and the field rotated back into WGS84 north/east/down axes here.
const rad = Math.PI / 180;
for (const [year, h, latitude, longitude, X, Y, Z, F] of [
  [2025, 28, 89, -121, -255.388723, -1482.460628, 56194.288771, 56214.419888],
  [2026.5, 14, -33, -114, 23393.133584, 7653.110952, -23854.293436, 34275.882505],
  [2029.5, 77, -18, 138, 31751.49758, 2472.257962, -34817.395113, 47186.021876],
]) {
  const r = geodeticToECEF({ latitude, longitude, height: h * 1000 }).map((x) => x / 1000);
  const [x, y, z] = magneticField(r, year);
  const t = x * Math.cos(longitude * rad) + y * Math.sin(longitude * rad);
  close(-t * Math.sin(latitude * rad) + z * Math.cos(latitude * rad), X, 0.001);
  close(-x * Math.sin(longitude * rad) + y * Math.cos(longitude * rad), Y, 0.001);
  close(-t * Math.cos(latitude * rad) - z * Math.sin(latitude * rad), Z, 0.001);
  close(Math.hypot(x, y, z), F, 0.001);
}
assert.ok(magneticField([0, 0, 6771], 2026).every(Number.isFinite));
close(decimalYear(Date.UTC(2028, 6, 2)), 2028.5);
const radius = EARTH_RADIUS + 400;
const day = earthRays(radius, up);
const v = earthView(day, nadir);
close(v.thermal, (EARTH_RADIUS / radius) ** 2);
assert.ok(v.reflected > 0.97 * v.thermal && v.reflected < v.thermal);
close(earthView(earthRays(radius, nadir), nadir).reflected, 0);
close(earthView(day, up).thermal, 0);
const side = earthView(day, forward).thermal;
assert.ok(side > 0 && side < v.thermal);
const bulge = [Math.sqrt(3) / 2, 0.5, 0];
close(neutralDensity(400, bulge, forward, up), 7.492e-12, 1e-24);
close(
  neutralDensity(
    400,
    bulge.map((x) => -x),
    forward,
    up
  ),
  2.249e-12,
  1e-24
);
close(neutralDensity(410, bulge, forward, up), Math.sqrt(7.492e-12 * 5.684e-12), 1e-24);
assert.equal(neutralDensity(99, bulge, forward, up), null);
assert.equal(neutralDensity(1001, bulge, forward, up), null);
assert.ok(atomicOxygen(4e-12, 7600) > 8e13);
assert.ok(atomicOxygen(4e-12, -7600) < 1);
assert.ok(atomicOxygen(4e-12, 0) > 0);

// Complete CSS orbit. Every instrument must produce at least one reading.
// Sensor-independent physical states remain available at every grid point.
const job = Object.keys(catalog).map((type) =>
  item(type, {
    normal: ['infrared', 'camera'].includes(type) ? nadir : type === 'oxygen' ? forward : up,
    period: 30,
    position: [0, 1, 3],
  })
);
assert.equal(payloadSpec({ type: 'sun' }).fov, 120);
assert.equal(payloadSpec({ type: 'camera' }).fov, 24);
const r = run(job, { duration: 5600 });
assert.equal(r.times.length, 561);
assert.ok(r.sun.includes(0) && r.sun.includes(1));
assert.ok(r.energy.every((x) => x >= 0 && x <= 1200));
assert.ok(r.events.every((e, i, all) => i === 0 || e.t >= all[i - 1].t));
for (const [id, data] of Object.entries(r.results)) {
  for (const sequence of [
    data.temperature,
    data.heat,
    data.irradiance,
    data.visibility,
    data.view,
    ...data.plates,
  ]) {
    assert.equal(sequence.length, r.times.length);
    assert.ok(sequence.every(Number.isFinite));
  }
  for (const c of data.channels) {
    assert.ok(c.unit && c.key);
    assert.ok(c.raw.some(Number.isFinite), id + ' / ' + c.key);
    for (const sequence of [c.truth, c.raw, c.cal]) {
      assert.equal(sequence.length, r.times.length);
      assert.ok(sequence.every((x) => x === null || Number.isFinite(x)));
    }
    c.raw.forEach((x, i) => {
      if (i % 3 !== 0 || data.status[i] !== 'ok') assert.equal(x, null);
      else close(x, c.truth[i]);
    });
  }
}
const {
  material,
  magnetic,
  camera,
  solar,
  infrared,
  sun,
  particle,
  oxygen,
  plasma,
  uv,
  vibration,
  attitude,
} = r.results;
assert.equal(material.plates.length, 4);
assert.deepEqual(
  material.plates,
  material.channels.map((c) => c.truth)
);
assert.ok(material.plates[1][100] > material.plates[0][100] + 10);
assert.ok(Math.max(...material.plates[2]) > Math.max(...material.plates[3]));
assert.ok(sun.status.includes('ok') && sun.status.includes('miss'));
close(
  first(magnetic, 'magnetic'),
  Math.hypot(...['bx', 'by', 'bz'].map((k) => first(magnetic, k)))
);
assert.ok(first(magnetic, 'magnetic') > 15 && first(magnetic, 'magnetic') < 60);
close(first(camera, 'slant'), atStart.altitude);
close(first(camera, 'gsd'), (atStart.altitude * 1000 * 24 * rad) / 2048, 1e-4);
assert.ok(first(camera, 'swath') > 150 && first(camera, 'swath') < 180);
close(first(infrared, 'earthIR'), 237 * (EARTH_RADIUS / (EARTH_RADIUS + atStart.altitude)) ** 2);
assert.ok(first(vibration, 'acceleration') > first(vibration, 'gradient'));
assert.ok(first(attitude, 'omega') > 0.06 && first(attitude, 'omega') < 0.07);
assert.ok(first(plasma, 'debye') > 0);
assert.ok(first(particle, 'rigidity') > 0);
for (const [data, rate, sum] of [
  [oxygen, 'oxygen', 'fluence'],
  [uv, 'uv', 'dose'],
  [particle, 'rate', 'counts'],
]) {
  const a = channel(data, rate).truth,
    b = channel(data, sum).truth;
  close(b[0], 0);
  for (let i = 1; i < a.length; i++) {
    const expected = b[i - 1] + 5 * (a[i - 1] + a[i]);
    close(b[i], expected, 1e-12 * Math.max(1, expected));
  }
}
for (let i = 0; i < r.times.length; i++) {
  if (!r.sun[i]) {
    close(solar.irradiance[i], 0);
    close(channel(uv, 'uv').truth[i], 0);
  }
  close(r.power[i], 1200 * r.sun[i] + channel(solar, 'solarPower').truth[i]);
}
assert.ok(r.power.some((x) => x > 1200));
const sourcesResult = run(sources.map((source) => item('custom', { source, id: source }))).results;
for (const s of sources) {
  assert.equal(sourcesResult[s].channels.length, 1);
  assert.ok(Number.isFinite(first(sourcesResult[s], s)));
}

// Geometry callback supplies the already-eclipsed array factor and aperture
// visibility separately. Orientation, field of view and shutter are independent.
const optics = run(
  [
    item('sun', { normal: atStart.sunLocal }),
    item('sun', { id: 'hidden', normal: atStart.sunLocal }),
    item('sun', { id: 'narrow', normal: atStart.sunLocal, fov: 0.1 }),
    item('camera', { normal: nadir }),
    item('camera', { normal: up, id: 'sky' }),
    item('camera', { normal: nadir, id: 'blocked' }),
    item('camera', { normal: nadir, id: 'slow', exposure: 0.002 }),
    item('custom', { id: 'full' }),
    item('custom', { id: 'half' }),
    item('custom', { id: 'dark' }),
  ],
  {},
  (q) => ({
    generation: 0.25,
    sites: {
      half: { normal: q.sunLocal, visibility: 0.5 },
      full: { normal: q.sunLocal },
      dark: { visibility: 0 },
      hidden: { visibility: 0 },
      blocked: { view: 0 },
    },
  })
);
const o = optics.results;
assert.equal(optics.power[0], 300);
assert.equal(o.sun.status[0], 'ok');
assert.equal(o.hidden.status[0], 'blocked');
assert.equal(o.hidden.channels[0].raw[0], null);
assert.equal(o.sky.status[0], 'miss');
assert.equal(o.sky.channels[0].truth[0], null);
assert.equal(o.blocked.status[0], 'blocked');
assert.ok(first(o.narrow, 'sunFlux') < 0.1 * first(o.sun, 'sunFlux'));
assert.ok(first(o.camera, 'exposure') > 0);
close(first(o.slow, 'exposure'), 2 * first(o.camera, 'exposure'));
close(first(o.slow, 'smear'), 2 * first(o.camera, 'smear'));
close(o.half.irradiance[0], o.full.irradiance[0] * 0.5);
close(o.dark.irradiance[0], 0);
const cells = run([
  item('solar', { id: 'cold', initialC: -10 }),
  item('solar', { id: 'warm', initialC: 55 }),
]).results;
assert.ok(first(cells.cold, 'solarPower') > first(cells.warm, 'solarPower'));
close(
  first(cells.warm, 'solarPower'),
  (first(cells.warm, 'irradiance') * 0.3 * 0.156 * first(cells.warm, 'efficiency')) / 100
);

// Shared bus: exact Wh under constant loads, depletion in the middle of a
// 60-second output interval, load priority without storage, and recovery.
const silent = { baseWatts: 0, peakWatts: 0, capacityWh: 1, soc: 1 };
const load = item('temperature', { watts: 100 });
const empty = run([load], { step: 60, config: silent });
assert.deepEqual(empty.energy, [1, 0]);
assert.deepEqual(empty.load, [100, 0]);
assert.deepEqual(empty.events, [{ id: 'temperature', code: 'power', t: start + 33120 }]);
assert.equal(empty.results.temperature.channels[0].raw[1], null);
const ramp = (peakWatts, capacityWh) =>
  run(
    [load],
    { duration: 4, step: 4, config: { baseWatts: 0, peakWatts, capacityWh, soc: 0.8 } },
    (_, s) => ({ generation: s / 4 })
  );
// Reversal at 2 s, with 100 J on either side of the zero crossing.
close(ramp(200, 1).energy[1], 0.8 + (100 * 0.94 - 100 / 0.92) / 3600);
const firstCut = ramp(100, 0.01).events[0];
assert.equal(firstCut.code, 'power');
const crossing = (100 - Math.sqrt(100 ** 2 - 2 * 25 * 0.008 * 3600 * 0.92)) / 25;
assert.equal(firstCut.t, start + Math.round(1000 * crossing));
const charged = run(
  [load],
  { duration: 20, config: { baseWatts: 0, peakWatts: 200, capacityWh: 10, soc: 0.5 } },
  () => ({ generation: 1 })
);
close(charged.energy.at(-1), 5 + (100 * 0.94 * 20) / 3600);
const discharged = run([load], { duration: 20, config: { ...silent, capacityWh: 5 } });
close(discharged.energy.at(-1), 5 - (100 * 20) / (3600 * 0.92));
const limit = run(
  [
    item('particle', { watts: 80, priority: 5 }),
    item('temperature', { watts: 90, priority: 95 }),
    item('uv', { on: false, priority: 100 }),
  ],
  { config: { ...silent, capacityWh: 0, peakWatts: 200 } },
  (_, s) => ({ generation: s < 30 ? 0.5 : 1 })
);
assert.equal(limit.results.temperature.status[0], 'ok');
assert.equal(limit.results.particle.status[0], 'power');
assert.equal(limit.results.particle.status.at(-1), 'ok');
assert.equal(limit.results.uv.status[0], 'off');
assert.equal(limit.load[0], 90);
assert.equal(limit.load.at(-1), 170);
assert.equal(channel(limit.results.particle, 'counts').truth[1], 0);
assert.ok(channel(limit.results.uv, 'dose').truth.at(-1) > 0);

// A decoupled shell in the dark gives an independent first-law check on
// the implicit step. The second experiment can heat the first via the mount.
const isolated = item('temperature', {
  mass: 4,
  width: 0.3,
  depth: 0.4,
  height: 0.25,
  conductance: 0,
  alpha: 0,
});
const firstLaw = run([isolated], { duration: 1, step: 1, config: { earthIR: 0 } }).results
  .temperature;
close(
  4 * 900 * (firstLaw.temperature[1] - 20),
  firstLaw.heat[1] * (0.3 * 0.4 + 2 * 0.25 * (0.3 + 0.4)),
  1e-6
);
const coupled = (on) =>
  run(
    [
      item('temperature', { conductance: 10 }),
      item('temperature', { id: 'other', conductance: 10, on, watts: 100, mass: 2 }),
    ],
    { duration: 1200 }
  ).results.temperature;
assert.ok(coupled(true).temperature.at(-1) > coupled(false).temperature.at(-1));
const hot = run(
  [
    item('temperature', {
      limitC: 22,
      watts: 120,
      mass: 1,
      alpha: 0,
      epsilon: 0.1,
      conductance: 0,
    }),
    item('temperature', { id: 'cool', limitC: 32, initialC: 45, mass: 1 }),
  ],
  { duration: 180 }
);
assert.equal(hot.results.temperature.status[0], 'ok');
assert.ok(hot.results.temperature.status.includes('hot'));
assert.equal(hot.results.cool.status[0], 'hot');
const recovered = hot.results.cool.status.indexOf('ok');
assert.ok(recovered > 0 && hot.results.cool.temperature[recovered] <= 27);
const short = run([item('material')], { duration: 600, step: 1 });
const coarse = run([item('material')], { duration: 600, step: 20 });
for (let i = 0; i < 4; i++)
  close(short.results.material.plates[i].at(-1), coarse.results.material.plates[i].at(-1), 0.03);

// Calibration, seeded noise, endpoint scheduling and invalid-domain handling.
const meter = item('custom', { period: 15, bias: 3, offset: 1, gain: 2 });
const calibrated = run([meter], { duration: 45 });
const signal = calibrated.results.custom.channels[0];
assert.deepEqual(
  calibrated.times.map((t) => (t - start) / 1000),
  [0, 10, 20, 30, 40, 45]
);
assert.deepEqual(
  signal.raw.map((x) => x === null),
  [false, true, false, true, false, true]
);
close(signal.raw[0], signal.truth[0] + 3);
close(signal.cal[0], 2 * signal.raw[0] + 1);
const random = item('magnetic', { noise: 1, period: 10 });
const raw = (list, seed) => run(list, { config: { seed } }).results.magnetic.channels[0].raw;
assert.deepEqual(raw([random], 8), raw([item('camera'), random], 8));
assert.notDeepEqual(raw([random], 8), raw([random], 9));
const future = Date.UTC(2030, 0, 2);
const shifted = {
  ...orbit,
  rows: orbit.rows.slice(0, 10).map(([t, ...p]) => [future + t - start, ...p]),
};
const expired = run([item('magnetic'), item('particle')], {
  orbit: shifted,
  start: future,
  duration: 0,
});
for (const data of Object.values(expired.results)) {
  assert.equal(data.status[0], 'range');
  for (const c of data.channels) {
    assert.equal(c.truth[0], null);
    assert.equal(c.raw[0], null);
  }
}
assert.throws(() => run([meter, meter]), RangeError);
assert.throws(() => run([item('unknown')]), RangeError);
assert.throws(() => run([item('magnetic', { normal: [0, 0, 0] })]), RangeError);
assert.throws(() => run([meter], { duration: 12001, step: 1 }), RangeError);
assert.throws(() => run([meter], { duration: 86401, step: 60 }), RangeError);
assert.throws(() => run([meter], { config: { albedo: NaN } }), RangeError);
console.log(
  'Payload physics: WMM, atmosphere, radiometry, 14 instruments, sampling, thermal and power passed.'
);
