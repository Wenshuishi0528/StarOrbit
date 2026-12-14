// Teaching hardware in SI units. These are configurable simulation defaults,
// independent of the symbols in the published platform layout.
const hardware = [
  ['material', 0.51, 0.42, 0.35, 32, 18, 0.12],
  ['solar', 0.36, 0.34, 0.4, 14, 8, 0.04],
  ['temperature', 0.38, 0.34, 0.35, 12, 5, 0.1],
  ['magnetic', 0.38, 0.36, 0.5, 16, 15, 0.025],
  ['camera', 0.46, 0.4, 0.55, 41, 85, 0.02],
  ['vibration', 0.36, 0.34, 0.34, 11, 7, 0.005],
  ['oxygen', 0.39, 0.35, 0.42, 18, 16, 0],
  ['particle', 0.46, 0.4, 0.5, 38, 42, 0.2],
  ['plasma', 0.46, 0.39, 0.46, 28, 31, 0],
  ['uv', 0.39, 0.35, 0.39, 19, 21, 0.08],
  ['infrared', 0.42, 0.4, 0.5, 27, 33, 0.25],
  ['sun', 0.43, 0.36, 0.53, 25, 34, 0.35, 120],
  ['attitude', 0.4, 0.35, 0.4, 16, 18, 0.005],
  ['custom', 0.42, 0.36, 0.4, 20, 25, 0],
];
export const catalog = Object.fromEntries(
  hardware.map(([type, width, depth, height, mass, watts, noise, fov = 24]) => [
    type,
    { type, width, depth, height, mass, watts, noise, fov },
  ])
);
export const sources = [
  'irradiance',
  'temperature',
  'heat',
  'albedo',
  'earthIR',
  'density',
  'magnetic',
  'acceleration',
  'uv',
];
export const fieldRanges = {
  period: [5, 1, 86400],
  priority: [50, 0, 100],
  bias: [0, -1e30, 1e30],
  noise: [0, 0, 1e30],
  gain: [1, -1e6, 1e6],
  offset: [0, -1e30, 1e30],
  initialC: [20, -150, 150],
  limitC: [85, -100, 250],
  alpha: [0.32, 0, 1],
  epsilon: [0.82, 0.01, 1],
  conductance: [1.5, 0, 100],
  fov: [24, 0.1, 180],
  exposure: [0.001, 0.000001, 60],
  pixels: [2048, 1, 1e6],
  efficiency: [0.28, 0, 1],
  watts: [25, 0, 120],
  mass: [20, 1, 55],
};
export const busRanges = {
  peakWatts: [1200, 0, 1e6],
  baseWatts: [120, 0, 1e6],
  capacityWh: [1200, 0, 1e6],
  soc: [0.8, 0, 1],
  mountC: [20, -100, 100],
  albedo: [0.3, 0, 1],
  earthIR: [237, 0, 500],
  densityScale: [1, 0.01, 100],
  vibration: [1, 0, 100],
  activity: [1, 0, 100],
  seed: [42, 0, 4294967295],
};
export function parameters(ranges, values = {}) {
  const out = {};
  for (const [key, [def, low, high]] of Object.entries(ranges)) {
    const n = values[key] === undefined ? def : values[key];
    if (
      !Number.isFinite(n) ||
      n < low ||
      n > high ||
      (['seed', 'pixels'].includes(key) && !Number.isInteger(n))
    )
      throw Error('Invalid experiment parameter ' + key);
    out[key] = n;
  }
  return out;
}
export function payloadSpec(p) {
  return { ...catalog[p.type], ...parameters(fieldRanges, { ...catalog[p.type], ...p }), ...p };
}

export const maximumInstruments = 16;

// Active faces in payload-model.js. Exclude the carrier, grab target and rim.
export const pvSize = [0.3, 0.156];
export function couponSize(width, depth) {
  return [Math.max(0, 0.4 * width - 0.024), Math.max(0, 0.259 * depth - 0.018)];
}
