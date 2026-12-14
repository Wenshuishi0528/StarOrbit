// Shan et al., Chinese Journal of Space Science 44 (2024), Fig. 8.
// Unrolled diagrams: WT reads aft to forward. MT reads forward to aft.
// The table describes provisions, not a manifest of installed experiments.
// 1 and 2 retain the paper's symbols, without inferring working interfaces.
import { Matrix4, PlaneGeometry, Vector3 } from 'three';

export const exposures = {
  WT: { zenith: ['222', '211', '122'], windward: ['111', '1', '1'] },
  MT: { fixed: ['222', '11', '222'], upper: ['221', '22', '221'], lower: ['122', '21', '222'] },
};
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const sides = [-1, 1];

// Native station.glb coordinates, 5 units/m. Keep the frame builder and
// the experiment placement tool on the same set of measured transforms.
function skin(x, a, radius) {
  const rad = (a * Math.PI) / 180;
  return new Matrix4()
    .makeRotationX(rad - Math.PI / 2)
    .setPosition(x, radius * Math.cos(rad), radius * Math.sin(rad));
}
function at(b, frame, draw) {
  b.at(v().setFromMatrixPosition(frame), frame.clone(), draw);
}
const decks = {
  WT: {
    zenith: [skin(54.7, 90, 7.02).multiply(new Matrix4().makeRotationZ(Math.PI)), 4, 3.99],
    windward: [skin(54.7, 0, 7.01), 4, 4.08],
  },
  MT: {
    fixed: [new Matrix4().makeTranslation(52, 0, 7.604), 3.963, 2.401],
    upper: [skin(52, 90, 0).multiply(new Matrix4().makeTranslation(0, -9.87, 9.411)), 3.976, 2.565],
    lower: [skin(52, -90, 0).multiply(new Matrix4().makeTranslation(0, 9.87, 9.411)), 3.976, 2.565],
  },
};
const wall = [skin(49.04, 22, 10.47), skin(49.04, 0, 10.47), skin(54.96, -22, 10.47)];
function cells(type, name, visit) {
  const [, dx, dy] = decks[type][name];
  const windward = name === 'windward';
  exposures[type][name].forEach((line, j) => {
    const pitch = windward ? dx : (3 * dx) / line.length;
    const k = windward || name === 'lower' ? j : 2 - j;
    for (let i = 0; i < line.length; i++) {
      const x = (windward ? 1 - i : i - (line.length - 1) / 2) * pitch;
      visit(Number(line[i]), j + 1, i + 1, x, (k - 1) * dy, windward ? 0 : 0.03, pitch, 3 * k + i);
    }
  });
}

function resourceFrame(wt, x, a) {
  const slope = 0.85 / (wt ? 15.5 : 11.9);
  const r = 6.65 - (x - (wt ? 61 : 65)) * slope;
  return skin(x, a, r).multiply(new Matrix4().makeRotationY(Math.atan(slope)));
}
const resourceHeight = 0.251;
// +Z outboard. The seating plane is tangent to the top of the corner
// fasteners on covered receivers or the two side jaws on open receivers.
export function payloadSites(type) {
  if (type !== 'MT' && type !== 'WT') return [];
  const sites = [];
  function add(deck, row, col, kind, frame, x = 0, y = 0, z = 0, covered = true) {
    const top = covered ? 0.417 + 0.078 / 2 : 0.425 + 0.269 / 2;
    const matrix = frame.clone().multiply(new Matrix4().makeTranslation(x, y, z + top));
    sites.push({ id: [type, deck, row, col].join('-'), deck, row, col, kind, matrix });
  }
  const wt = type === 'WT';
  for (const [name, [frame]] of Object.entries(decks[type])) {
    cells(type, name, (kind, row, col, x, y, z) => add(name, row, col, kind, frame, x, y, z, wt));
  }
  if (!wt) wall.forEach((frame, j) => add('wall', j + 1, 1, 1, frame));
  resourceSites[type].forEach(([x, a, kind], j) =>
    add('resource', j + 1, 1, kind, resourceFrame(wt, x, a), 0, 0, resourceHeight)
  );
  return sites;
}

// A flexible insulating cover laced to a frame. Relax the centre, gather
// the corners and tuck down the perimeter, including in the clay view.
function quilt(b, w, h, seed) {
  const g = new PlaneGeometry(w, h, 18, 16);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = (2 * p.getX(i)) / w,
      t = (2 * p.getY(i)) / h;
    const edge = Math.max(Math.abs(u), Math.abs(t));
    const f =
      Math.sin(11 * u + 5 * t + seed + Math.sin(t * 5)) * 0.036 +
      Math.sin(14 * t - 9 * u + seed * 3) * 0.028 +
      Math.cos(6 * u + t * 3) * 0.041;
    const pinch = Math.sin(21 * Math.atan2(t, u) + seed) * edge ** 3 * 0.071;
    p.setZ(i, 0.026 + (0.15 + f + pinch) * (1 - edge ** 7));
  }
  g.computeVertexNormals();
  b.stamp('foil', g);
}

// Small dark covers on WT and exposed flanged seats on MT in the fly-around.
// These are relief surfaces estimated from oblique views, not working locks.
function point(b, type, cover) {
  const r = type === 2 ? 0.98 : 0.82;
  b.box('edge', 0, 0, 0.124, 2 * r, 2 * r, 0.296);
  b.box('aluminium', 0, 0, 0.272, 1.98 * r, 1.98 * r, 0.068);
  if (cover) {
    b.box('recessed', 0, 0, 0.326, 1.82 * r, 1.82 * r, 0.064);
    b.box('seal', 0, 0, 0.36, 1.6 * r, 1.6 * r, 0.032);
    for (const s of sides) {
      b.box('steel', s * 0.837 * r, 0, 0.369, 0.045, 1.42 * r, 0.055);
      b.box('edge', 0, s * 0.837 * r, 0.369, 1.42 * r, 0.045, 0.055);
    }
  } else {
    b.pin('steel', 0, 0, 0.339, r * 0.612, 0.112, 12);
    b.pin('pale', 0, 0, 0.401, r * 0.457, 0.117, 12);
    b.pin('seal', 0, 0, 0.462, r * 0.323, 0.042, 16);
    for (const s of sides) {
      b.box('aluminium', 0.689 * r * s, 0, 0.425, 0.18, 0.36, 0.269);
      b.pin('gold', 0.1 * s, 0, 0.483, 0.047, 0.036);
    }
  }
  for (const s of sides)
    for (const t of sides) {
      const x = s * 0.841 * r,
        y = t * 0.831 * r;
      b.box('pale', x, y, 0.332, 0.235, 0.23, 0.115);
      b.pin('steel', x, y, 0.417, 0.073, 0.078);
    }
}

function deck(b, type, name) {
  const [, dx, dy] = decks[type][name];
  const w = dx * 3,
    h = dy * 3;
  b.box('edge', 0, 0, -0.042, w, h, 0.14);
  for (const s of sides) {
    b.box('aluminium', 0, (s * h) / 2, 0.076, w, 0.148, 0.155);
    b.box('aluminium', (s * w) / 2, 0, 0.076, 0.148, h, 0.155);
    for (let i = -2; i <= 2; i++) b.pin('steel', (w * i) / 5, (s * h) / 2, 0.177, 0.056, 0.057);
    b.box('pale', 0, s * dy * 0.5, 0.054, w, 0.09, 0.091);
  }
  cells(type, name, (kind, row, col, x, y, z, pitch, seed) => {
    b.rot(x, y, z, 0, () => {
      quilt(b, pitch - 0.044, dy - 0.054, seed);
      point(b, kind, type === 'WT');
    });
  });
}

export function airlockPlatforms(b) {
  // The WT airlock has two *different* flight decks. +Z is zenith, +Y is
  // windward in its authored frame. Mirror along the axis for the WT chart.
  at(b, decks.WT.zenith[0], () => deck(b, 'WT', 'zenith'));
  at(b, decks.WT.windward[0], () => {
    // CSS science resource handbook §6.3, Fig. 6.1. The IV quadrant's
    // short leg is on the resource side, its full row next to III.
    // One continuous thermal cover approximates the non-adapter area.
    b.rot(-2, 2.04, 0, 0, () => quilt(b, 7.94, 8.076, 16));
    cells('WT', 'windward', (kind, row, col, x, y, z, pitch, seed) => {
      b.rot(x, y, z, 0, () => {
        quilt(b, 3.93, 4, 1 + seed);
        point(b, kind, true);
      });
    });
    for (let j = 0; j < 3; j++) {
      const y = (j - 1) * decks.WT.windward[2];
      b.box('aluminium', j === 2 ? 4 : 0, y - 2.025, 0.072, j === 2 ? 4.16 : 12.22, 0.108, 0.16);
    }
    b.box('edge', 2, 2.04, 0.065, 0.105, 8.12, 0.135);
    b.box('aluminium', 0, 6.12, 0.072, 12.22, 0.108, 0.16);
    for (const s of sides) {
      b.box('edge', s * 6.06, 0, 0.108, 0.18, 12.37, 0.236);
      for (let i = -2; i <= 2; i++) b.pin('steel', s * 6.06, 2.7 * i, 0.247, 0.07, 0.08);
    }
  });
  // Paired cable loops bridge the neighbouring planes at the common edge.
  for (const x of [49.76, 54.65, 59.29]) {
    for (const s of sides) {
      const u = x + s * 0.108;
      b.cable(
        'cable',
        [v(u, 5.68, 7.17), v(u, 6.54, 7.55), v(u, 7.4, 7.33), v(u, 7.56, 6.65), v(u, 7.12, 5.7)],
        0.083
      );
    }
    for (const a of [0, 90])
      b.skin(x, a, 7.19, () => b.box('steel', 0, a === 0 ? -5.815 : 5.815, 0, 0.602, 0.22, 0.207));
  }
}

// Curved deployed shell, with its straight stiffeners on the chord. The
// launch/print lid includes cast-on pads in the wrong positions. Replace
// the entire lid here to keep those protrusions out of the flight surface.
function arc(b, cy) {
  const width = 9.86;
  for (let j = 0; j < 24; j++) {
    const r = 10.36;
    const angle = ((j - 11.5) * 0.994) / 24;
    const dy = r * Math.sin(angle),
      z = 18.85 - r * Math.cos(angle);
    b.at(v(0, cy + dy, z), new Matrix4().makeRotationX(angle), () => {
      b.box('blanket', 0, 0, 0, 12.49, 0.441, 0.272);
      if (j % 4 === 0) b.box('edge', 0, 0, -0.14, 12.41, 0.045, 0.041);
    });
  }
  for (const s of sides) {
    b.box('aluminium', 0, cy + s * width * 0.5, 9.721, 12.45, 0.171, 0.288);
    b.box('steel', 0, cy + s * 3.73, 9.294, 12.44, 0.196, 0.224);
    for (const x of [-5.89, -1.97, 1.97, 5.89]) {
      if (s > 0) b.box('aluminium', x, cy, 9.05, 0.16, 7.55, 0.47);
      b.rod('edge', v(x, cy + s * 3.63, 9.22), v(x, cy + s * 4.84, 9.79), 0.094);
    }
  }
}

export function mengtianDecks(b) {
  // Three separate wall mounts around the back of the barrel in Fig. 8b.
  for (const frame of wall) at(b, frame, () => point(b, 1, true));
  for (const [name, [frame]] of Object.entries(decks.MT)) {
    if (name !== 'fixed') {
      const side = name === 'upper' ? 1 : -1;
      b.skin(frame.elements[12], 90 * side, 0, () => arc(b, side * frame.elements[13]));
    }
    at(b, frame, () => deck(b, 'MT', name));
  }
}

// Curved resource sections in the same figure, clocked from the airlock
// door. The sheet gives grouping; coordinates on the taper are estimates.
export const resourceSites = {
  WT: [
    // Keep the full insertion corridor between the WT airlock platform
    // and the rim of the adjacent reflector at X=67.13, azimuth 53°.
    [62.45, 54, 1],
    [63.4, 268, 2],
    [63.4, 292, 1],
    [67.85, 249, 2],
    [67.85, 270, 2],
    [67.85, 291, 2],
    [72.16, 254, 1],
    [72.16, 276, 1],
  ],
  MT: [
    [67.1, 249, 1],
    [70.89, 253, 1],
    [70.89, 282, 1],
  ],
};
export function resourceMounts(b, wt) {
  for (const [x, a, type] of resourceSites[wt ? 'WT' : 'MT']) {
    at(b, resourceFrame(wt, x, a), () => {
      const w = type === 2 ? 2.21 : 1.99;
      b.box('edge', 0, 0, 0.057, w, w, 0.413);
      for (const s of sides) b.box('white', s * w * 0.472, 0, 0.188, 0.137, w, 0.284);
      b.rot(0, 0, resourceHeight, 0, () => point(b, type, true));
    });
  }
}
