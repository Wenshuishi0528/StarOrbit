// Configurable teaching instruments. Chassis dimensions and camera frames
// are SI, like the field solver. The rendered module frame is 5 units/m.
import { Color, Group } from 'three';
import { VIEW_UNITS_PER_METRE as U } from './missions.js';
import { pvSize, couponSize } from './payload-physics-settings.js';
import { parts, release, signs } from './payload-model-parts.js';
export { payloadSites } from './station-lab-platforms.js';
export { makeAirlock } from './payload-model-airlock.js';

function chassis(b, w, d, h, deck, type) {
  const { box, disk, rod, hose, ring, blanket } = b;
  const height = deck - 0.071;
  // Active plate, isolation layer, electronics, thermal straps and a
  // keyed cover. The moving latch and blind-mate connectors stay below.
  box('steel', 0, 0, 0.009, 0.316, 0.316, 0.018, 0.004);
  box('dark', 0, 0, 0.022, 0.293, 0.293, 0.01);
  box('alloy', 0, 0, 0.036, w - 0.012, d - 0.012, 0.018, 0.005);
  box('white', 0, 0, 0.045 + height / 2, w - 0.026, d - 0.026, height, 0.009);
  box('graphite', 0, 0, deck - 0.021, w - 0.018, d - 0.018, 0.01);
  box('silver', 0, 0, deck - 0.011, w, d, 0.018, 0.005);
  box('white', 0, 0, deck - 0.002, w - 0.027, d - 0.027, 0.004, 0.002);
  for (const s of signs) {
    const x = s * (w / 2 - 0.024);
    for (const t of signs) {
      const y = t * (d / 2 - 0.024);
      box('alloy', x, y, 0.045 + height / 2, 0.032, 0.032, height, 0.004);
      disk('steel', x, y, deck, 0.008, 0.006, 6);
      disk('dark', x, y, deck + 0.003, 0.003, 0.002, 6);
    }
    // White heat spreaders, recessed fins and insulated feeds.
    box('steel', s * (w / 2 - 0.012), 0, 0.045 + height / 2, 0.004, d - 0.102, height * 0.77);
    for (let j = -4; j <= 4; j++)
      box(
        'silver',
        s * (w / 2 - 0.007),
        (j * (d - 0.12)) / 9,
        0.045 + height / 2,
        0.012,
        0.011,
        height * 0.7
      );
    const z = 0.045 + height * 0.52;
    rod('bronze', [0.105 * s, -d / 2 + 0.016, z], [0.105 * s, -d / 2 + 0.006, z], 0.015, 12);
    hose(
      'wire',
      [
        [0.105 * s, -d / 2 + 0.008, z],
        [0.085 * s, -d / 2 + 0.006, z - 0.006],
        [0.075 * s, -d / 2 + 0.006, z - 0.018],
        [0.059 * s, -d / 2 + 0.013, z - 0.018],
      ],
      0.004
    );
    box('alloy', 0.059 * s, -d / 2 + 0.01, z - 0.018, 0.017, 0.012, 0.019);
    const film = ['camera', 'particle', 'infrared', 'sun'].includes(type) ? 'foil' : 'silver';
    const panelWidth = (w - 0.11) / 2;
    const center = s * (panelWidth / 2 + 0.009);
    box('grey', center, d / 2 - 0.011, z, panelWidth, 0.007, height * 0.84);
    blanket(film, center, d / 2 - 0.007, z, panelWidth - 0.01, height * 0.84 - 0.01, -Math.PI / 2);
    for (const t of signs) {
      box(
        'alloy',
        center + t * (panelWidth / 2 - 0.011),
        d / 2 - 0.005,
        z,
        0.014,
        0.006,
        height * 0.112
      );
      if (s === 1)
        box('silver', 0, -d / 2 + 0.012, z + t * height * 0.412, w - 0.089, 0.006, 0.005);
    }
    const strap = s * (w / 2 - 0.058);
    box('silver', strap, -d / 2 + 0.011, z, 0.018, 0.008, height * 0.89);
    for (const t of signs)
      rod(
        'steel',
        [strap, -d / 2 + 0.007, z + t * height * 0.327],
        [strap, -d / 2 + 0.004, z + t * height * 0.327],
        0.005,
        6
      );
    const tile = w / 2 - 0.145;
    blanket(film, s * (0.085 + tile / 2), d * 0.298, deck + 0.0005, tile, d * 0.23);
    box('blue', x, 0.019, deck + 0.001, 0.011, 0.055, 0.004);
  }
  // Tracking target and index mark on the face toward the optical axis.
  box('dark', 0, -d / 2 + 0.011, 0.045 + height / 2, 0.083, 0.007, 0.051);
  for (const s of signs)
    box('ceramic', s * 0.011, -d / 2 + 0.007, 0.045 + height / 2 + s * 0.011, 0.022, 0.002, 0.022);
  box('red', 0.031, -d / 2 + 0.007, 0.045 + height / 2, 0.006, 0.002, 0.033);
  // Raised target adapter. Leave the entire rim clear for the wrist.
  const y = 0.28 * d;
  disk('steel', 0, y, deck + 0.009, 0.069, 0.018);
  disk('white', 0, y, (h + deck - 0.064) / 2, 0.059, h - deck - 0.094, 12, 0.044);
  for (const s of signs)
    for (const t of signs) {
      rod('alloy', [s * 0.069, y + t * 0.051, deck], [s * 0.029, y + t * 0.031, h - 0.08], 0.006);
      disk('steel', s * 0.069, y + t * 0.051, deck + 0.007, 0.01, 0.013, 8);
    }
  disk('alloy', 0, y, h - 0.069, 0.051, 0.027);
  disk('graphite', 0, y, h - 0.052, 0.044, 0.01);
  disk('silver', 0, y, h - 0.042, 0.059, 0.011, 32);
  disk('dark', 0, y, h - 0.03, 0.043, 0.017, 32);
  disk('alloy', 0, y, h - 0.014, 0.061, 0.017, 32);
  disk('dark', 0, y, h - 0.005, 0.038, 0.004, 32);
  ring('silver', 0, y, h - 0.005, 0.054, 0.005);
  disk('foil', 0, y, h - 0.002, 0.012, 0.004);
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    disk('steel', 0.046 * Math.cos(a), y + 0.046 * Math.sin(a), h - 0.004, 0.004, 0.005, 6);
  }
  return [0, y, h];
}

function exposure(b, w, d, base, y) {
  const { box, disk, blanket } = b;
  // +Y row first, matching the thermal model's white / black / bare Al /
  // Kapton sequence. Each face is independently addressable in heat view.
  const tones = [0xf6f4ea, 0x181b1e, 0xb9c4cd, 0xd39c40];
  const [sw, sd] = couponSize(w, d),
    dx = sw + 0.024,
    dy = sd + 0.018;
  box('graphite', 0, y, base + 0.009, 2 * dx + 0.014, 2 * dy + 0.014, 0.018, 0.005);
  for (let i = 0; i < 4; i++) {
    const x = ((i % 2) - 0.5) * dx,
      cy = y + (i < 2 ? 0.5 : -0.5) * dy;
    box('silver', x, cy, base + 0.021, dx - 0.006, dy - 0.006, 0.009, 0.003);
    const sample = [tones[i], 'sample' + i];
    box(sample, x, cy, base + 0.027, sw, sd, 0.008, 0.002);
    if (i === 3) blanket(sample, x, cy, base + 0.0311, dx - 0.026, dy - 0.02);
    for (const s of signs)
      for (const t of signs) {
        disk(
          'steel',
          x + s * (dx / 2 - 0.012),
          cy + t * (dy / 2 - 0.009),
          base + 0.03,
          0.005,
          0.008,
          6
        );
      }
  }
  return base + 0.031;
}

function opticalHead(b, type, d, y, base, top) {
  const { box, disk, ring } = b;
  const [r, lens, filter, n] = {
    camera: [0.238 * d, 'glass', 'alloy', 3],
    infrared: [0.211 * d, 'germanium', 'bronze', 5],
    sun: [0.176 * d, 'filter', 'foil', 2],
    attitude: [0.156 * d, 'glass', 'steel', 1],
  }[type];
  const z0 = base + 0.035;
  disk('steel', 0, y, base + 0.01, r + 0.011, 0.02, 32);
  disk('silver', 0, y, base + 0.026, r + 0.004, 0.018, 32);
  const length = top - z0;
  disk(
    type === 'attitude' ? 'graphite' : 'white',
    0,
    y,
    z0 + length / 2,
    r * 0.93,
    length,
    32,
    r * 0.89
  );
  // Focusing collars, an anti-glare rim and stepped pupil stops.
  for (let i = 0; i < n; i++)
    disk(
      i === 0 ? filter : 'steel',
      0,
      y,
      z0 + length * (0.13 + (0.51 * i) / n),
      r * 0.98,
      0.009,
      32
    );
  disk('graphite', 0, y, top - 0.008, r, 0.016, 40);
  disk('black', 0, y, top, r * 0.94, 0.004, 40);
  ring(filter, 0, y, top + 0.001, r * 0.947, 0.004, 40);
  for (let i = 0; i < 3; i++) ring('dark', 0, y, top + 0.002, r * (0.825 - 0.088 * i), 0.002);
  disk('iris', 0, y, top + 0.003, r * 0.59, 0.003, 32);
  disk(lens, 0, y, top + 0.005, r * 0.51, 0.003, 32);
  disk('iris', 0, y, top + 0.007, r * 0.26, 0.002, 32);
  ring('mirror', 0, y, top + 0.007, r * 0.49, 0.001);
  if (type === 'sun' || type === 'attitude') {
    // Auxiliary acquisition scope alongside the main head.
    const x = -r - 0.045;
    box('grey', x + r * 0.42, y, base + 0.025, 0.084, 0.059, 0.05, 0.005);
    disk('steel', x, y, base + length * 0.38, 0.027, length * 0.76);
    disk('black', x, y, base + length * 0.76, 0.026, 0.009);
    disk('mirror', x, y, base + length * 0.76 + 0.005, 0.015, 0.003);
  }
  return top + 0.008;
}

function sensor(b, type, w, d, h, base, y) {
  const { box, disk, ring, ball, rod, hose } = b;
  const top = h - 0.056,
    length = top - base;
  switch (type) {
    case 'material':
      return exposure(b, w, d, base, y);
    case 'camera':
    case 'sun':
    case 'attitude':
    case 'infrared':
      return opticalHead(b, type, d, y, base, top);
    case 'solar': {
      // Six by three bonded cells with busbars and a guarded perimeter.
      const [width, depth] = pvSize,
        dx = width / 6,
        dy = depth / 3;
      for (const s of signs)
        for (const t of signs) {
          disk('alloy', s * 0.132, y + t * 0.067, base + length / 2, 0.009, length, 10);
        }
      box('silver', 0, y, top - 0.009, width + 0.026, depth + 0.022, 0.018, 0.005);
      box('bronze', 0, y, top, width + 0.009, depth + 0.01, 0.004);
      for (let i = 0; i < 6; i++)
        for (let j = -1; j <= 1; j++) {
          const x = (i - 2.5) * dx,
            cy = y + j * dy;
          box('cell', x, cy, top + 0.004, dx - 0.002, dy - 0.002, 0.005);
          for (const s of signs)
            box('alloy', x + s * 0.015, cy, top + 0.007, 0.0011, dy - 0.002, 0.001);
        }
      return top + 0.007;
    }
    case 'uv': {
      disk('alloy', 0, y, base + length * 0.31, 0.083, length * 0.62, 24, 0.067);
      disk('graphite', 0, y, base + length * 0.6, 0.072, 0.015, 32);
      disk('ceramic', 0, y, base + length * 0.74, 0.086, length * 0.2, 32);
      ring('steel', 0, y, base + length * 0.84, 0.079, 0.003);
      for (const x of [-0.04, 0, 0.04]) {
        disk('dark', x, y, top - length * 0.08, 0.019, length * 0.16, 16);
        disk(x === 0 ? 'filter' : 'glass', x, y, top, 0.014, 0.003, 16);
        ring('silver', x, y, top, 0.015, 0.002, 16);
      }
      return top + 0.002;
    }
    case 'temperature': {
      // Insulated stand-offs keep the thermometry target off the electronics.
      for (const s of signs) {
        for (const t of signs)
          disk('ceramic', s * 0.082, y + t * 0.05, (base + top) / 2, 0.01, length, 10);
        hose(
          'bronze',
          [
            [s * 0.1, y + 0.08, base],
            [s * 0.105, y + 0.069, base + 0.027],
            [s * 0.1, y + 0.051, top - 0.012],
            [s * 0.083, y + 0.04, top],
          ],
          0.003
        );
      }
      box('steel', 0, y, top - 0.01, 0.205, 0.127, 0.02, 0.005);
      box('ceramic', 0, y, top, 0.196, 0.119, 0.006, 0.003);
      for (let i = -2; i <= 2; i++) {
        box('bronze', 0, y + 0.014 * i, top + 0.004, 0.135, 0.003, 0.002);
        if (i < 2)
          box(
            'bronze',
            i % 2 ? 0.066 : -0.066,
            y + 0.014 * i + 0.007,
            top + 0.004,
            0.003,
            0.014,
            0.002
          );
      }
      return top + 0.005;
    }
    case 'magnetic': {
      // Non-magnetic mast and orthogonal sensing coils.
      disk('alloy', 0, y, base + 0.013, 0.073, 0.026, 12);
      disk('ceramic', 0, y, base + length / 2, 0.03, length - 0.025, 12, 0.018);
      const z = top - 0.05;
      box('white', 0, y, z, 0.099, 0.099, 0.099, 0.012);
      for (const s of signs) {
        rod('bronze', [s * 0.052, y - 0.035, z], [s * 0.052, y + 0.035, z], 0.02, 12);
        rod('foil', [-0.035, y + s * 0.051, z], [0.035, y + s * 0.051, z], 0.019, 12);
        disk('bronze', s * 0.034, y, z, 0.017, 0.107, 12);
      }
      hose(
        'wire',
        [
          [0.044, y, base],
          [0.031, y, base + 0.05],
          [0.026, y, z - 0.045],
          [0.038, y, z],
        ],
        0.005
      );
      return z;
    }
    case 'vibration': {
      disk('graphite', 0, y, base + 0.015, 0.094, 0.03, 12);
      const n = length - 0.037;
      box('alloy', 0, y, base + 0.03 + n / 2, 0.125, 0.125, n, 0.008);
      for (const s of signs) {
        rod('dark', [0, y + s * 0.061, top - 0.04], [0, y + s * 0.073, top - 0.04], 0.026, 12);
        rod('steel', [s * 0.061, y, top - 0.04], [s * 0.075, y, top - 0.04], 0.026, 12);
        disk('silver', s * 0.048, y + 0.045, top - 0.007, 0.007, 0.01, 6);
      }
      disk('steel', 0, y, top - 0.004, 0.034, 0.009);
      disk('foil', 0, y, top + 0.002, 0.023, 0.007);
      return base + 0.03 + n / 2;
    }
    case 'oxygen': {
      // Witness coupons and an exposed/reference pair of quartz crystals.
      box('alloy', 0, y, base + length * 0.38, 0.24, 0.147, length * 0.76, 0.009);
      for (const x of [-0.057, 0.057]) {
        disk('steel', x, y, base + length * 0.88, 0.049, 0.24 * length);
        disk(x < 0 ? 'foil' : 'silver', x, y, top, 0.041, 0.006);
        ring('graphite', x, y, top + 0.003, 0.04, 0.003, 20);
        disk(x < 0 ? 'germanium' : 'ceramic', x, y, top + 0.004, 0.021, 0.004);
      }
      return top + 0.006;
    }
    case 'particle': {
      // Stacked detector telescope and an entrance collimator.
      disk('silver', 0, y, base + length / 2, 0.094, length, 12, 0.075);
      for (let i = 0; i < 6; i++)
        disk(
          i % 2 ? 'graphite' : 'foil',
          0,
          y,
          base + length * (0.12 + i * 0.14),
          0.1 - i * 0.003,
          0.012,
          12
        );
      disk('black', 0, y, top, 0.073, 0.009, 24);
      for (let i = -4; i <= 4; i++) {
        const t = i * 0.014,
          span = 2 * Math.sqrt(0.066 ** 2 - t * t);
        box('silver', 0, y + t, top + 0.009, span, 0.002, 0.01);
        box('silver', t, y, top + 0.009, 0.002, span, 0.01);
      }
      ring('steel', 0, y, top + 0.01, 0.071, 0.005);
      return top + 0.014;
    }
    case 'plasma': {
      disk('steel', 0, y, base + 0.014, 0.083, 0.028, 12);
      disk('foil', 0, y, base + 0.037, 0.064, 0.022, 16);
      for (const s of [-1, 0, 1]) {
        const x = s * w * 0.329,
          z = top - 0.027 - Math.abs(s) * 0.031;
        rod('ceramic', [s * 0.03, y, base + 0.037], [x, y, z], 0.009, 10);
        ball(s === 0 ? 'silver' : 'foil', x, y, z, 0.027);
      }
      return top;
    }
    default: {
      box('silver', 0, y, base + length / 2, 0.211, 0.14, length, 0.008);
      box('dark', 0, y, top, 0.186, 0.117, 0.012, 0.004);
      for (let i = -1; i <= 1; i++) {
        box('grey', i * 0.056, y, top + 0.007, 0.05, 0.104, 0.01);
        disk(['filter', 'glass', 'germanium'][i + 1], i * 0.056, y, top + 0.013, 0.018, 0.006);
      }
      return top + 0.016;
    }
  }
}

export function makePayload(spec) {
  const { type, width: w, depth: d, height: h } = spec;
  const group = new Group(),
    b = parts(group, U);
  group.name = 'Payload ' + type;
  const deck = h * (type === 'material' ? 0.667 : 0.51);
  const y = -0.164 * d;
  const grip = chassis(b, w, d, h, deck, type);
  const z = sensor(b, type, w, d, h, deck, y);
  group.userData = {
    size: [w * U, d * U, h * U],
    grip: grip.map((v) => v * U),
    sensor: [0, y * U, z * U],
    stationDetail: true,
    solarDisplay: true,
  };
  return b.finish();
}

const limits = {
  temperature: [-80, 120],
  irradiance: [0, 1400],
  heat: [-500, 1000],
  visibility: [0, 1],
};
const ramp = [0x3149ae, 0x189adb, 0x46e9cc, 0xffda6e, 0xfc6252].map((c) => new Color(c));
export function paintPayload(group, field, values = {}) {
  const range = Object.hasOwn(limits, field) && limits[field];
  for (const child of group.children) {
    if (!child.isMesh) continue;
    const mat = child.material,
      id = mat.name;
    const reading =
      field === 'temperature' && id.startsWith('sample')
        ? (values?.plates?.[+id.slice(-1)] ?? values?.temperature)
        : values?.[field];
    const frame =
      field === 'temperature' && values?.plates?.length === 4 && !id.startsWith('sample');
    const normal = frame || !range || !Number.isFinite(reading);
    if (mat.toneMapped !== normal) {
      mat.toneMapped = normal;
      mat.needsUpdate = true;
    }
    if (normal) {
      mat.color.setScalar(1);
      mat.emissive.setScalar(0);
      continue;
    }
    const t = 4 * Math.max(0, Math.min(1, (reading - range[0]) / (range[1] - range[0])));
    const i = Math.min(3, Math.floor(t));
    // Do not touch the original vertex colours. A little diffuse shading
    // remains so the operator can still identify the hardware in eclipse.
    mat.color.copy(ramp[i]).lerp(ramp[i + 1], t - i);
    mat.emissive.copy(mat.color).multiplyScalar(0.61);
    mat.color.multiplyScalar(0.42);
  }
}
export function disposePayload(group) {
  release(group);
}
