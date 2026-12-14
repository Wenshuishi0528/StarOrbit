import { norm, snapshot, validTime } from './orbit.js';
import {
  busRanges,
  catalog,
  fieldRanges,
  maximumInstruments,
  sources,
} from './payload-physics-settings.js';
import {
  clamp,
  instrumentFields,
  orbitEnvironment,
  siteEnvironment,
} from './payload-physics-environment.js';
import {
  advanceNetwork,
  createNetwork,
  sampleNetwork,
  shellData,
} from './payload-physics-thermal.js';

const groups = {
  material: ['white', 'black', 'aluminum', 'mli'],
  solar: ['solarPower', 'efficiency', 'irradiance'],
  temperature: ['temperature', 'heat', 'mount'],
  magnetic: ['magnetic', 'bx', 'by', 'bz'],
  camera: ['swath', 'gsd', 'slant', 'exposure', 'smear'],
  vibration: ['acceleration', 'gradient', 'drag'],
  oxygen: ['oxygen', 'fluence', 'density'],
  particle: ['rate', 'counts', 'rigidity'],
  plasma: ['plasma', 'electron', 'debye'],
  uv: ['uv', 'dose'],
  infrared: ['earthIR', 'brightness'],
  sun: ['sunFlux', 'incidence', 'diameter'],
  attitude: ['ra', 'dec', 'omega'],
};

const units = {
  white: '°C',
  black: '°C',
  aluminum: '°C',
  mli: '°C',
  solarPower: 'W',
  efficiency: '%',
  irradiance: 'W/m²',
  albedo: 'W/m²',
  temperature: '°C',
  heat: 'W/m²',
  mount: '°C',
  magnetic: 'µT',
  bx: 'µT',
  by: 'µT',
  bz: 'µT',
  swath: 'km',
  gsd: 'm/px',
  slant: 'km',
  exposure: 'J/m²',
  smear: 'px',
  acceleration: 'µg',
  gradient: 'µg',
  drag: 'µg',
  oxygen: 'atoms/cm²/s',
  fluence: 'atoms/cm²',
  density: 'kg/m³',
  rate: 's⁻¹',
  counts: 'count',
  rigidity: 'GV',
  plasma: 'cm⁻³',
  electron: 'K',
  debye: 'mm',
  uv: 'W/m²',
  dose: 'J/m²',
  earthIR: 'W/m²',
  brightness: 'K',
  sunFlux: 'W/m²',
  incidence: '°',
  diameter: '′',
  ra: '°',
  dec: '°',
  omega: '°/s',
};

function limit(value, [def, min, max]) {
  if (value === undefined) return def;
  if (!Number.isFinite(value)) throw new RangeError('Invalid payload parameter');
  return clamp(value, min, max);
}

function settings(input, ranges) {
  const out = {};
  for (const [k, r] of Object.entries(ranges)) out[k] = limit(input[k], r);
  return out;
}

const simulationRanges = {
  ...fieldRanges,
  watts: [25, 0, 1e5],
  mass: [20, 0.01, 10000],
  width: [0.4, 0.01, 10],
  depth: [0.4, 0.01, 10],
  height: [0.4, 0.01, 10],
};

function vec(v, asDirection = false) {
  if (v?.length !== 3 || !v.every(Number.isFinite)) throw new RangeError('Invalid payload frame');
  const length = norm(v);
  if (!Number.isFinite(length) || (asDirection && length < 1e-10))
    throw new RangeError('Invalid payload vector');
  return asDirection ? v.map((x) => x / length) : v;
}

function device(input, config, step) {
  const { id, type, source = 'irradiance' } = input;
  if (typeof id !== 'string' || !id || !Object.hasOwn(catalog, type) || !sources.includes(source))
    throw new RangeError('Invalid payload');
  const p = settings({ ...catalog[type], ...input }, simulationRanges);
  p.normal = vec(input.normal ?? [0, 0, 1], true);
  p.position = vec(input.position ?? [0, 0, 0]);
  if (input.across) p.across = vec(input.across, true);
  p.period = step * Math.ceil(p.period / step);
  p.pixels = Math.round(p.pixels);
  let seed = (limit(input.seed ?? config.seed, busRanges.seed) ^ 0x811c9dc5) >>> 0;
  for (let k = 0; k < id.length; k++) seed = Math.imul(seed ^ id.charCodeAt(k), 16777619);
  return { ...p, id, type, source, seed, on: input.on !== false };
}

// Stateless noise keyed by instrument and absolute UTC. Changing the order of
// payloads, skipping a blocked exposure, or changing the display step does
// not change a simultaneous reading from the same instrument.
function gaussian(seed, t) {
  let x = seed ^ (t >>> 0) ^ Math.imul(Math.floor(t / 4294967296), 0x9e3779b9);
  const draw = () => {
    x = (x + 0x6d2b79f5) | 0;
    let n = Math.imul(x ^ (x >>> 15), 1 | x);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return (((n ^ (n >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  return Math.sqrt(-2 * Math.log(draw())) * Math.cos(2 * Math.PI * draw());
}

function series(p) {
  const keys = p.type === 'custom' ? [p.source] : groups[p.type];
  const channels = keys.map((key) => ({ key, unit: units[key], truth: [], raw: [], cal: [] }));
  return {
    temperature: [],
    heat: [],
    irradiance: [],
    visibility: [],
    view: [],
    status: [],
    channels,
    plates: p.type === 'material' ? [[], [], [], []] : [],
  };
}

function transition(output, d, t, code) {
  if ((d.lastStatus ?? 'ok') !== code) output.events.push({ id: d.p.id, t, code });
  d.lastStatus = code;
}

function record(output, net, d, frame, t, elapsed) {
  const { env, sites } = frame,
    { p } = d,
    site = sites[d.index],
    data = output.results[p.id];
  const physical = shellData(net, d);
  const fields = instrumentFields(env, site, p, net.config, net.load);
  const [white, black, aluminum, mli] = physical.plates;
  const values = {
    ...physical,
    ...site,
    ...fields,
    white,
    black,
    aluminum,
    mli,
    density: env.density,
    dose: d.dose,
    fluence: site.oxygen === null ? null : d.fluence,
    counts: site.rate == null ? null : d.counts,
  };
  data.temperature.push(physical.temperature);
  data.heat.push(physical.heat);
  data.irradiance.push(site.irradiance);
  data.visibility.push(site.visibility);
  data.view.push(site.view);
  data.plates.forEach((plate, i) => plate.push(physical.plates[i]));
  d.optical = fields.reason || (!Number.isFinite(values[data.channels[0].key]) ? 'range' : null);
  const status = d.status || d.optical || 'ok';
  transition(output, d, t, status);
  data.status.push(status);
  const sampling = status === 'ok' && elapsed % p.period === 0;
  data.channels.forEach((channel, i) => {
    const v = values[channel.key],
      truth = Number.isFinite(v) ? v : null;
    let raw = null,
      cal = null;
    if (sampling && truth !== null) {
      raw = i === 0 ? truth + p.bias + p.noise * gaussian(p.seed, t) : truth;
      cal = i === 0 ? raw * p.gain + p.offset : truth;
    }
    channel.truth.push(truth);
    channel.raw.push(raw);
    channel.cal.push(cal);
  });
}

// Standard-edition payload experiment. All arrays use the same UTC-ms grid.
// Geometry is provided by the station worker; no renderer or DOM dependencies.
export function runExperiment(
  { orbit, start, duration, step, payloads, config = {}, motion },
  geometryAt
) {
  if (!orbit?.rows?.length || !validTime(start) || !validTime(start + duration * 1000))
    throw new RangeError('Invalid experiment orbit');
  if (
    !Number.isInteger(step) ||
    step < 1 ||
    step > 86400 ||
    !Number.isInteger(duration) ||
    duration < 0 ||
    duration > 86400 ||
    Math.ceil(duration / step) > 12000
  )
    throw new RangeError('Invalid experiment timeline');
  if (
    !Array.isArray(payloads) ||
    payloads.length > maximumInstruments ||
    new Set(payloads.map((p) => p.id)).size !== payloads.length
  )
    throw new RangeError('Invalid experiment manifest');
  const cfg = settings(config, busRanges);
  const specs = payloads.map((p) => device(p, cfg, step));
  const needsField = specs.some(
    (p) =>
      p.type === 'magnetic' ||
      p.type === 'particle' ||
      (p.type === 'custom' && p.source === 'magnetic')
  );
  const net = createNetwork(specs, cfg);
  const output = {
    times: [],
    power: [],
    load: [],
    energy: [],
    sun: [],
    events: [],
    results: Object.fromEntries(specs.map((p) => [p.id, series(p)])),
  };
  let previous;
  for (let i = 0; i <= Math.ceil(duration / step); i++) {
    const elapsed = Math.min(duration, i * step),
      t = start + 1000 * elapsed;
    const q = snapshot(orbit, t);
    if (!q || !(q.altitude > 0)) throw new RangeError('Orbit unavailable at requested time');
    const env = orbitEnvironment(q, cfg, needsField);
    env.armRms = motion?.rows[elapsed - motion.delay]?.[2] ?? 0;
    const g = geometryAt?.(q, elapsed);
    const generation = Number.isFinite(g?.generation) ? clamp(g.generation) : q.illumination;
    const sites = specs.map((p) => siteEnvironment(env, p, g?.sites?.[p.id], cfg));
    const frame = { env, sites, generation, t };
    if (previous) {
      advanceNetwork(net, previous, frame, (t - previous.t) / 1000, (d, seconds) => {
        const when = Math.round(previous.t + 1000 * seconds);
        transition(output, d, when, d.status || d.optical || 'ok');
      });
    }
    sampleNetwork(net, frame);
    output.times.push(t);
    output.power.push(net.power);
    output.load.push(net.load);
    output.energy.push(net.energy);
    output.sun.push(q.illumination);
    for (const d of net.devices) record(output, net, d, frame, t, elapsed);
    previous = frame;
  }
  return output;
}
