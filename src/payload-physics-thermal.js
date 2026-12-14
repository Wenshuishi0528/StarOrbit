import { clamp, SIGMA } from './payload-physics-environment.js';
import { couponSize, pvSize } from './payload-physics-settings.js';

const pvArea = pvSize[0] * pvSize[1];

const K = 273.15;
const CP = 900; // J kg⁻¹ K⁻¹, aluminium-equivalent lumped heat capacity
const DISCHARGE = 0.92,
  CHARGE = 0.94;
const coupons = [
  // shortwave absorptance, longwave emittance, conductance per m² to tray
  [0.19, 0.88, 3], // white paint
  [0.95, 0.88, 3], // black paint
  [0.17, 0.06, 3], // bare aluminium
  [0.36, 0.64, 0.12], // Kapton outer layer above multilayer insulation
];

function node(parent, T, capacity, conductance, area, alpha, epsilon, sides = 0) {
  return {
    parent,
    T,
    capacity,
    conductance,
    area,
    alpha,
    epsilon,
    radiatingArea: area + sides,
    rad: SIGMA * epsilon * (area + sides),
    absorbed: 0,
    diagonal: 0,
    rhs: 0,
    trial: T,
  };
}

export function createNetwork(payloads, config) {
  const mount = node(null, K + config.mountC, 120000, 25, 0, 0, 0);
  const nodes = [mount];
  const devices = payloads.map((p, index) => {
    const area = p.width * p.depth,
      material = p.type === 'material';
    const [w, h] = couponSize(p.width, p.depth);
    const specimen = material ? w * h : 0;
    // 8 mm Al-equivalent substrate beneath each finish. Reserve enough
    // structural mass for the electronics even on a rescaled carrier.
    const specimenMass = material
      ? Math.min(0.15 * p.mass, Math.max(1e-6, specimen * 0.008 * 2700))
      : 0;
    const shell = node(
      mount,
      K + p.initialC,
      CP * (p.mass - 4 * specimenMass),
      p.conductance,
      area - 4 * specimen,
      p.alpha,
      p.epsilon,
      2 * (p.width + p.depth) * p.height
    );
    const plates = material
      ? coupons.map(([a, e, k]) =>
          node(shell, shell.T, CP * specimenMass, specimen * k, specimen, a, e)
        )
      : [];
    nodes.push(shell, ...plates);
    return {
      p,
      index,
      shell,
      plates,
      hot: false,
      shed: false,
      status: null,
      converted: 0,
      cellGain: 0,
      efficiency: 0,
      electrical: 0,
      fluence: 0,
      dose: 0,
      counts: 0,
    };
  });
  const order = devices.slice().sort((a, b) => b.p.priority - a.p.priority || a.index - b.index);
  return {
    mount,
    nodes,
    devices,
    order,
    config,
    energy: config.capacityWh * config.soc,
    power: 0,
    load: 0,
  };
}

function dispatch(net, sites, generation) {
  const { config } = net;
  let power = config.peakWatts * generation;
  for (const d of net.devices) {
    const p = d.p,
      T = d.shell.T - K;
    if (T >= p.limitC) d.hot = true;
    else if (T <= p.limitC - 5) d.hot = false;
    if (p.type === 'solar') {
      const site = sites[d.index];
      // The converter can operate before the measurement electronics boot.
      // Never convert more than the cells' absorbed shortwave power.
      d.efficiency = clamp(p.efficiency * (1 - 0.0035 * (T - 25)), 0, p.alpha);
      d.cellGain = p.on && !d.hot ? Math.min(pvArea, d.shell.area) * d.efficiency : 0;
      d.converted = d.cellGain * (site.irradiance + site.albedo);
      power += d.converted;
    }
  }
  let load = net.energy > 0 ? config.baseWatts : Math.min(config.baseWatts, power);
  for (const d of net.order) {
    const p = d.p;
    // After undervoltage, do not chatter at successive time steps. Restart
    // when sunlight suffices or at 3% reserve. Never brown out half a device.
    if (load + p.watts <= power || (net.energy > 0 && net.energy >= 0.03 * config.capacityWh))
      d.shed = false;
    else if (net.energy <= 0) d.shed = true;
    d.status = !p.on ? 'off' : d.hot ? 'hot' : d.shed ? 'power' : null;
    d.electrical = d.status ? 0 : p.watts;
    load += d.electrical;
  }
  net.power = power;
  net.load = load;
}

function absorb(net, sites) {
  for (const d of net.devices) {
    const site = sites[d.index],
      s = d.shell;
    const direct = site.irradiance + site.albedo;
    s.absorbed =
      s.alpha * (s.area * direct + site.sideSolar) +
      s.epsilon * (s.area * site.earthIR + site.sideIR) +
      d.electrical -
      d.converted;
    for (const a of d.plates) a.absorbed = a.area * (a.alpha * direct + a.epsilon * site.earthIR);
  }
}

// Backward Euler on a tree with exact parent/child heat cancellation. At
// each Newton iteration linearise σT⁴, eliminate leaves first (Schur
// complements), then back-substitute from the shared mounting plate.
function integrateHeat(net, dt) {
  const { nodes, config } = net;
  for (const n of nodes) n.trial = n.T;
  for (let k = 0; k < 24; k++) {
    for (const n of nodes) {
      const derivative = 4 * n.rad * n.trial ** 3;
      n.diagonal = n.capacity / dt + n.conductance + derivative;
      n.rhs = (n.capacity / dt) * n.T + n.absorbed + 0.75 * derivative * n.trial + n.rad * 3 ** 4;
    }
    for (let i = nodes.length - 1; i > 0; i--) {
      const n = nodes[i],
        g = n.conductance;
      n.parent.diagonal += g - (g * g) / n.diagonal;
      n.parent.rhs += (g * n.rhs) / n.diagonal;
    }
    let correction = 0;
    for (const n of nodes) {
      const parent = n.parent ? n.parent.trial : config.mountC + K;
      const T = (n.rhs + n.conductance * parent) / n.diagonal;
      correction = Math.max(correction, Math.abs(n.trial - T));
      n.trial = T;
    }
    if (correction < 1e-7) break;
  }
  for (const n of nodes) n.T = n.trial;
}

export function shellData(net, d) {
  const { shell: s, plates } = d;
  const watts =
    s.absorbed -
    s.rad * (s.T ** 4 - 3 ** 4) +
    s.conductance * (net.mount.T - s.T) +
    plates.reduce((v, p) => v + p.conductance * (p.T - s.T), 0);
  return {
    temperature: s.T - K,
    mount: net.mount.T - K,
    heat: watts / s.radiatingArea,
    efficiency: d.efficiency * 100,
    solarPower: d.converted,
    plates: plates.map((a) => a.T - K),
  };
}

export function sampleNetwork(net, frame) {
  dispatch(net, frame.sites, frame.generation);
  absorb(net, frame.sites);
}

const interpolate = (a, b, f) => a + (b - a) * f;
const integrands = ['irradiance', 'albedo', 'earthIR', 'sideSolar', 'sideIR'];

function midpoint(mids, from, to, f) {
  for (let i = 0; i < mids.length; i++) {
    const a = from.sites[i],
      b = to.sites[i],
      m = mids[i];
    for (const k of integrands) m[k] = interpolate(a[k], b[k], f);
  }
}

// For a fixed thermal state, generation is linear between visibility
// samples. Split at a current reversal (different efficiencies on either
// side) or at the first root of E + P₀ t + ½ P' t² = 0.
function batteryStep(net, from, to, dt, h) {
  if (net.energy <= 0) return h;
  let change = (to.generation - from.generation) * net.config.peakWatts;
  for (const d of net.devices) {
    if (!d.cellGain) continue;
    const a = from.sites[d.index],
      b = to.sites[d.index];
    change += d.cellGain * (b.irradiance - a.irradiance + b.albedo - a.albedo);
  }
  const slope = change / dt;
  const p0 = net.power - net.load - 0.5 * h * slope;
  const reversal = -p0 / slope;
  if (reversal > 1e-8 && reversal < h) h = reversal;
  const available = 3600 * net.energy * DISCHARGE;
  if (p0 <= 0 && -(p0 + 0.5 * h * slope) * h >= available) {
    const discriminant = Math.max(0, p0 * p0 - 2 * slope * available);
    h = Math.min(h, (2 * available) / (Math.sqrt(discriminant) - p0));
  }
  return h;
}

export function advanceNetwork(net, from, to, dt, notify) {
  const { capacityWh } = net.config;
  const mids = net.devices.map(() => ({}));
  // Passive exposure continues through power cuts. A gap outside a model's
  // valid domain makes the integral unknown, never a measured zero.
  for (const d of net.devices) {
    const a = from.sites[d.index],
      b = to.sites[d.index];
    d.dose += 0.5 * dt * (a.uv + b.uv);
    if (a.oxygen === null || b.oxygen === null) d.fluence = null;
    else if (d.fluence !== null) d.fluence += 0.5 * dt * (a.oxygen + b.oxygen);
    if (a.rate == null || b.rate == null) d.counts = null;
  }
  let elapsed = 0;
  while (elapsed < dt - 1e-9) {
    // Midpoint forcing interpolated between the actual visibility samples.
    // Subdivide at battery depletion so the unpowered remainder cools.
    const trial = Math.min(4, dt - elapsed);
    const f = (elapsed + 0.5 * trial) / dt;
    midpoint(mids, from, to, f);
    dispatch(net, mids, interpolate(from.generation, to.generation, f));
    const h = batteryStep(net, from, to, dt, trial);
    if (h < trial) {
      const corrected = (elapsed + 0.5 * h) / dt;
      midpoint(mids, from, to, corrected);
      net.power = net.config.peakWatts * interpolate(from.generation, to.generation, corrected);
      for (const d of net.devices) {
        const site = mids[d.index];
        d.converted = d.cellGain * (site.irradiance + site.albedo);
        net.power += d.converted;
      }
    }
    const netWatts = net.power - net.load;
    const intoCell = netWatts >= 0 ? netWatts * CHARGE : netWatts / DISCHARGE;
    absorb(net, mids);
    for (const d of net.devices) {
      // Electronic counters accumulate expected counts only while powered.
      if (!d.status && d.counts !== null) {
        const a = from.sites[d.index],
          b = to.sites[d.index];
        d.counts += h * interpolate(a.rate, b.rate, (elapsed + 0.5 * h) / dt);
      }
      notify(d, elapsed);
    }
    integrateHeat(net, h);
    net.energy = clamp(net.energy + (intoCell * h) / 3600, 0, capacityWh);
    if (net.energy < 1e-10) net.energy = 0;
    elapsed += h;
  }
}
