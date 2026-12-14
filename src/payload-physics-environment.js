import { AU, SUN_RADIUS, EARTH_RADIUS, cross, dot, norm, sub, unit } from './orbit.js';
import { ecefToGeodetic } from './ground-world-math.js';
import { cutoffRigidity, decimalYear, magneticField } from './payload-physics-magnetic.js';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const SIGMA = 5.670374419e-8;
const DEG = Math.PI / 180,
  KB = 1.380649e-23,
  OXYGEN_MASS = 15.999 * 1.6605390666e-27,
  SPIN = 7.292115e-5,
  MICRO_G = 9.80665e-6,
  MU = 398600.4418;
const UV_SHARE = (0.0802 * 1321.48) / 1361; // SOLAR_ISS 200–400 nm, NASA GSFC
const local = (basis, v) => basis.map((axis) => dot(axis, v));
const globalVector = (basis, v) =>
  [0, 1, 2].map((i) => basis[0][i] * v[0] + basis[1][i] * v[1] + basis[2][i] * v[2]);

// Modified Harris–Priester at mean solar activity. Table 3.8, Montenbruck & Gill,
// Satellite Orbits, doi:10.1007/978-3-642-58351-3 (data attributed to Long et al.).
// Geodetic height [km], minimum and maximum neutral mass densities [kg/m³].
// prettier-ignore
const hp = [
  [100,4.974e-7,4.974e-7], [120,2.490e-8,2.490e-8],
  [130,8.377e-9,8.710e-9], [140,3.899e-9,4.059e-9], [150,2.122e-9,2.215e-9],
  [160,1.263e-9,1.344e-9], [170,8.008e-10,8.758e-10], [180,5.283e-10,6.010e-10],
  [190,3.617e-10,4.297e-10], [200,2.557e-10,3.162e-10], [210,1.839e-10,2.396e-10],
  [220,1.341e-10,1.853e-10], [230,9.949e-11,1.455e-10], [240,7.488e-11,1.157e-10],
  [250,5.709e-11,9.308e-11], [260,4.403e-11,7.555e-11], [270,3.430e-11,6.182e-11],
  [280,2.697e-11,5.095e-11], [290,2.139e-11,4.226e-11], [300,1.708e-11,3.526e-11],
  [320,1.099e-11,2.511e-11], [340,7.214e-12,1.819e-11], [360,4.824e-12,1.337e-11],
  [380,3.274e-12,9.955e-12], [400,2.249e-12,7.492e-12], [420,1.558e-12,5.684e-12],
  [440,1.091e-12,4.355e-12], [460,7.701e-13,3.362e-12], [480,5.474e-13,2.612e-12],
  [500,3.916e-13,2.042e-12], [520,2.819e-13,1.605e-12], [540,2.042e-13,1.267e-12],
  [560,1.488e-13,1.005e-12], [580,1.092e-13,7.997e-13], [600,8.070e-14,6.390e-13],
  [620,6.012e-14,5.123e-13], [640,4.519e-14,4.121e-13], [660,3.430e-14,3.325e-13],
  [680,2.632e-14,2.691e-13], [700,2.043e-14,2.185e-13], [720,1.607e-14,1.779e-13],
  [740,1.281e-14,1.452e-13], [760,1.036e-14,1.190e-13], [780,8.496e-15,9.776e-14],
  [800,7.069e-15,8.059e-14], [840,4.680e-15,5.741e-14], [880,3.200e-15,4.210e-14],
  [920,2.210e-15,3.130e-14], [960,1.560e-15,2.360e-14], [1000,1.150e-15,1.810e-14],
];

// Keep this experiment kernel independent of the professional propagator.
// Input height is WGS84 ellipsoidal km; all directions are in the same frame.
export function neutralDensity(height, zenith, sun, pole) {
  if (!(height >= 100 && height <= 1000)) return null;
  let lo = 0,
    hi = hp.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (height < hp[m][0]) hi = m;
    else lo = m;
  }
  const [h, a, b] = hp[lo],
    [H, A, B] = hp[hi],
    f = (height - h) / (H - h);
  const min = a * (A / a) ** f,
    max = b * (B / b) ** f;
  const cos = Math.sqrt(3) / 2;
  const bulge =
    cos * dot(zenith, sun) +
    0.5 * dot(zenith, cross(pole, sun)) +
    (1 - cos) * dot(zenith, pole) * dot(sun, pole);
  return min + (max - min) * clamp(0.5 + 0.5 * bulge) ** 2;
}

// Gauss-Legendre quadrature in cos(theta), uniform azimuth. A patch of
// solid angle dΩ contributes max(n·ray,0) dΩ/π to a flat receiver. Use the
// local solar zenith at the ray/sphere intersection for shortwave radiance.
const rings = [
  [-0.9602898564975363, 0.1012285362903763],
  [-0.7966664774136267, 0.2223810344533745],
  [-0.525532409916329, 0.3137066458778873],
  [-0.1834346424956498, 0.362683783378362],
  [0.1834346424956498, 0.362683783378362],
  [0.525532409916329, 0.3137066458778873],
  [0.7966664774136267, 0.2223810344533745],
  [0.9602898564975363, 0.1012285362903763],
];
const azimuths = Array.from({ length: 32 }, (_, i) => {
  const a = (2 * Math.PI * (i + 0.5)) / 32;
  return [Math.cos(a), Math.sin(a)];
});

export function earthRays(radius, sunLocal) {
  const r = radius / EARTH_RADIUS,
    edge = Math.sqrt(Math.max(0, 1 - 1 / r ** 2));
  const rays = new Float64Array(4 * rings.length * azimuths.length);
  let i = 0;
  for (const [u, w] of rings) {
    const z = -(edge + (1 - edge) * (u + 1) * 0.5),
      xy = Math.sqrt(1 - z * z);
    const t = -r * z - Math.sqrt(Math.max(0, 1 - (r * xy) ** 2)),
      weight = ((1 - edge) * w) / azimuths.length;
    for (const [a, b] of azimuths) {
      const x = xy * a,
        y = xy * b;
      rays[i++] = weight * x;
      rays[i++] = weight * y;
      rays[i++] = weight * z;
      rays[i++] = Math.max(
        0,
        r * sunLocal[2] + t * (x * sunLocal[0] + y * sunLocal[1] + z * sunLocal[2])
      );
    }
  }
  return rays;
}

export function earthView(rays, [x, y, z]) {
  let thermal = 0,
    reflected = 0;
  for (let i = 0; i < rays.length; i += 4) {
    const w = Math.max(0, x * rays[i] + y * rays[i + 1] + z * rays[i + 2]);
    thermal += w;
    reflected += w * rays[i + 3];
  }
  return { thermal, reflected };
}

function plasma(height, sunZ, activity) {
  if (height < 150 || height > 800) return {};
  const daylight = clamp(0.5 + 0.5 * sunZ),
    z = (height - 300) / 55;
  const plasma = activity * (1e5 + 9e5 * daylight ** 2) * Math.exp(0.5 * (1 - z - Math.exp(-z)));
  const electron = 900 + 1100 * daylight;
  const debye =
    plasma > 0
      ? 1000 * Math.sqrt((8.8541878128e-12 * KB * electron) / (plasma * 1e6 * 1.602176634e-19 ** 2))
      : null;
  return { plasma, electron, debye };
}

export function orbitEnvironment(q, config, needsField) {
  const radius = norm(q.position),
    distance = norm(sub(q.sun, q.position));
  const solar = 1361 * (AU / distance) ** 2,
    pole = q.earthAxes[2];
  const ecef = local(q.earthAxes, q.position),
    height = ecefToGeodetic(ecef.map((x) => x * 1000)).height / 1000;
  const year = decimalYear(q.t);
  const fields = {};
  if (needsField && year >= 2025 && year < 2030 && height >= -1 && height <= 850) {
    const B = magneticField(ecef, year);
    const [bx, by, bz] = local(q.basis, globalVector(q.earthAxes, B)).map((x) => x / 1000);
    const rigidity = cutoffRigidity(ecef, year);
    // Illustrative detector. Integrate a power-law rigidity spectrum above
    // the cutoff with a smooth low-rigidity rollover. No trapped particles.
    const rate = 100 * config.activity * (1 + rigidity / 2) ** -1.7;
    Object.assign(fields, { magnetic: norm(B) / 1000, bx, by, bz, rigidity, rate });
  }
  const rho = neutralDensity(height, q.basis[2], unit(q.sun), pole);
  const density = rho === null ? null : rho * config.densityScale;
  const ram = local(
    q.basis,
    sub(
      q.velocity,
      cross(pole, q.position).map((x) => SPIN * x)
    )
  ).map((x) => 1000 * x);
  const drag = density === null ? null : (0.5 * density * dot(ram, ram) * 2.2 * 0.002) / MICRO_G;
  const orbitalRate = norm(cross(q.position, q.velocity)) / radius ** 2;
  const spin = local(q.basis, pole).map((x) => SPIN * x);
  return {
    q,
    radius,
    solar,
    distance,
    ram,
    density,
    drag,
    fields,
    orbitalRate,
    spin,
    ionosphere: plasma(height, q.sunLocal[2], config.activity),
    rays: earthRays(radius, q.sunLocal),
  };
}

// Mean positive normal component of a drifting Maxwellian at 1000 K.
// Abramowitz & Stegun 7.1.26 for erf; a shaded ram surface is still exposed
// to the thermal tail. Oxygen mass fraction is an explicit scenario assumption.
export function atomicOxygen(density, velocity) {
  if (density === null) return null;
  const sigma = Math.sqrt((KB * 1000) / OXYGEN_MASS),
    x = velocity / (Math.SQRT2 * sigma);
  const t = 1 / (1 + 0.3275911 * Math.abs(x)),
    e = Math.exp(-x * x);
  const erfc =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
    e;
  const probability = x < 0 ? 0.5 * erfc : 1 - 0.5 * erfc;
  return (
    (((0.8 * density) / OXYGEN_MASS) *
      Math.max(0, velocity * probability + (sigma * e) / Math.sqrt(2 * Math.PI))) /
    1e4
  );
}

function direction(v, fallback) {
  if (v?.length !== 3 || !v.every(Number.isFinite)) return fallback;
  const d = norm(v);
  return d > 1e-10 ? v.map((x) => x / d) : fallback;
}

export function siteEnvironment(env, p, site, config) {
  const normal = direction(site?.normal, p.normal);
  const visibility = Number.isFinite(site?.visibility) ? clamp(site.visibility) : 1;
  const view = Number.isFinite(site?.view) ? clamp(site.view) : 1;
  const cosine = clamp(dot(normal, env.q.sunLocal), -1, 1);
  const irradiance = env.solar * env.q.illumination * visibility * Math.max(0, cosine);
  const { thermal, reflected } = earthView(env.rays, normal);
  const albedo = env.solar * config.albedo * reflected,
    earthIR = config.earthIR * thermal;
  const uv = UV_SHARE * irradiance;
  const oxygen = atomicOxygen(env.density, dot(env.ram, normal));
  // The two opposite sides of a rectangular enclosure have summed
  // projected area A*abs(n·ray). Roll is defined by the LVLH zenith.
  const reference = Math.abs(normal[2]) < 0.9999 ? [0, 0, 1] : [0, 1, 0];
  const across =
    p.across && Math.abs(dot(normal, p.across)) < 1e-6 ? p.across : unit(cross(normal, reference));
  const along = cross(normal, across);
  const u = across.map((v) => v * p.depth * p.height),
    v = along.map((x) => x * p.width * p.height);
  const rays = env.rays;
  let diffuse = 0,
    longwave = 0;
  for (let i = 0; i < rays.length; i += 4) {
    const a =
      Math.abs(rays[i] * u[0] + rays[i + 1] * u[1] + rays[i + 2] * u[2]) +
      Math.abs(rays[i] * v[0] + rays[i + 1] * v[1] + rays[i + 2] * v[2]);
    diffuse += a * rays[i + 3];
    longwave += a;
  }
  const sideSun =
    visibility *
    env.q.illumination *
    (Math.abs(dot(u, env.q.sunLocal)) + Math.abs(dot(v, env.q.sunLocal)));
  const sideSolar = env.solar * (sideSun + diffuse * config.albedo),
    sideIR = config.earthIR * longwave;
  return {
    normal,
    visibility,
    view,
    cosine,
    irradiance,
    albedo,
    earthIR,
    sideSolar,
    sideIR,
    uv,
    oxygen,
    rate: env.fields.rate,
  };
}

function camera(env, site, p) {
  const { normal, view } = site,
    { radius, q, solar, orbitalRate, spin } = env;
  const r = radius / EARTH_RADIUS,
    limb = Math.asin(1 / r),
    theta = Math.acos(clamp(-normal[2], -1, 1));
  if (theta > limb) return { reason: 'miss' };
  if (view <= 0) return { reason: 'blocked' };
  // A meridional slice of an equidistant lens. Clip edge rays at the
  // apparent limb and use the angle spanned at Earth's centre.
  const surfaceAngle = (angle) => {
    const a = clamp(angle, -limb, limb);
    return Math.asin(clamp(r * Math.sin(a), -1, 1)) - a;
  };
  const half = (p.fov * DEG) / 2,
    pixel = (2 * half) / p.pixels;
  const swath = EARTH_RADIUS * (surfaceAngle(theta + half) - surfaceAngle(theta - half));
  const gsd =
    1000 * EARTH_RADIUS * (surfaceAngle(theta + pixel / 2) - surfaceAngle(theta - pixel / 2));
  const slant =
    radius * Math.cos(theta) -
    Math.sqrt(Math.max(0, EARTH_RADIUS ** 2 - (radius * Math.sin(theta)) ** 2));
  const ground = [slant * normal[0], slant * normal[1], slant * normal[2] + radius];
  const sunAngle = Math.max(0, dot(ground, q.sunLocal) / EARTH_RADIUS);
  // Lambertian target, 18% reflectance, f/4, optical transmission 0.8.
  const exposure = (solar * sunAngle * 0.18 * 0.8 * view * p.exposure) / (4 * 4 ** 2);
  const speed = cross(sub([0, orbitalRate, 0], spin), ground);
  const smear =
    (Math.sqrt(Math.max(0, dot(speed, speed) - dot(speed, normal) ** 2)) * p.exposure) /
    (slant * pixel);
  return { swath, gsd, slant, exposure, smear };
}

// Projected area overlap in the tangent plane for small apparent solar discs.
function visibleDisc(angle, half, radius) {
  if (angle >= half + radius) return 0;
  if (angle <= Math.abs(half - radius)) return Math.min(1, (half / radius) ** 2);
  const a = Math.acos(clamp((angle ** 2 + radius ** 2 - half ** 2) / (2 * angle * radius), -1, 1));
  const b = Math.acos(clamp((angle ** 2 + half ** 2 - radius ** 2) / (2 * angle * half), -1, 1));
  return clamp(
    (radius ** 2 * (a - Math.sin(a) * Math.cos(a)) + half ** 2 * (b - Math.sin(b) * Math.cos(b))) /
      (Math.PI * radius ** 2)
  );
}

function sunMeter(env, site, p) {
  const a = Math.acos(site.cosine),
    radius = Math.asin(SUN_RADIUS / env.distance);
  const accepted = visibleDisc(a, (p.fov * DEG) / 2, radius);
  const reason =
    !accepted || !env.q.illumination ? 'miss' : !site.visibility || !site.view ? 'blocked' : null;
  return {
    incidence: a / DEG,
    diameter: (120 * radius) / DEG,
    sunFlux: site.irradiance * accepted * site.view,
    reason,
  };
}

function accelerometer(env, p, config, load) {
  const [, y, z] = p.position;
  const gradient = ((MU / env.radius ** 3) * Math.hypot(y, 3 * z)) / MICRO_G;
  const drag = env.drag;
  // Orthogonal structural and equipment vibration bands, averaged over
  // their cycles. No aliasing of fictitious high-frequency samples.
  const dynamic =
    config.vibration * Math.hypot(0.6, 0.035 * Math.sqrt(load), 0.05 * Math.sqrt(p.watts));
  const acceleration =
    drag === null ? null : Math.hypot(gradient, drag, dynamic, (env.armRms || 0) / MICRO_G);
  return { acceleration, gradient, drag };
}

export function instrumentFields(env, site, p, config, load) {
  switch (p.type) {
    case 'magnetic':
    case 'particle':
      return env.fields;
    case 'plasma':
      return env.ionosphere;
    case 'camera':
      return camera(env, site, p);
    case 'sun':
      return sunMeter(env, site, p);
    case 'infrared': {
      const earthIR = site.earthIR * site.view;
      return {
        earthIR,
        brightness: (earthIR / SIGMA + 3 ** 4) ** 0.25,
        reason: site.view > 0 ? null : 'blocked',
      };
    }
    case 'vibration':
      return accelerometer(env, p, config, load);
    case 'attitude': {
      const [x, y, z] = globalVector(env.q.basis, site.normal);
      return {
        ra: (Math.atan2(y, x) / DEG + 360) % 360,
        dec: Math.asin(clamp(z, -1, 1)) / DEG,
        omega: env.orbitalRate / DEG,
      };
    }
    case 'custom':
      if (p.source === 'acceleration') return accelerometer(env, p, config, load);
      if (p.source === 'magnetic') return env.fields;
  }
  return {};
}
