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

function deck(b, rows, dx, dy, wt) {
  const w = dx * 3,
    h = dy * 3;
  b.box('edge', 0, 0, -0.042, w, h, 0.14);
  for (const s of sides) {
    b.box('aluminium', 0, (s * h) / 2, 0.076, w, 0.148, 0.155);
    b.box('aluminium', (s * w) / 2, 0, 0.076, 0.148, h, 0.155);
    for (let i = -2; i <= 2; i++) b.pin('steel', (w * i) / 5, (s * h) / 2, 0.177, 0.056, 0.057);
    b.box('pale', 0, s * dy * 0.5, 0.054, w, 0.09, 0.091);
  }
  for (const [j, row] of rows.entries()) {
    const pitch = w / row.length,
      y = (j - 1) * dy;
    for (let i = 0; i < row.length; i++) {
      const x = (i - (row.length - 1) / 2) * pitch;
      b.rot(x, y, 0.03, 0, () => {
        quilt(b, pitch - 0.044, dy - 0.054, 3 * j + i);
        point(b, Number(row[i]), wt);
      });
    }
  }
}

export function airlockPlatforms(b) {
  // The WT airlock has two *different* flight decks. +Z is zenith, +Y is
  // windward in its authored frame. Mirror along the axis for the WT chart.
  b.skin(54.7, 90, 7.02, () =>
    b.rot(0, 0, 0, 180, () => deck(b, exposures.WT.zenith.toReversed(), 4, 3.99, true))
  );
  b.skin(54.7, 0, 7.01, () => {
    // CSS science resource handbook §6.3, Fig. 6.1. The IV quadrant's
    // short leg is on the resource side, its full row next to III.
    // One continuous thermal cover approximates the non-adapter area.
    b.rot(-2, 2.04, 0, 0, () => quilt(b, 7.94, 8.076, 16));
    for (const [j, row] of exposures.WT.windward.entries()) {
      const y = (j - 1) * 4.08;
      for (let i = 0; i < row.length; i++) {
        b.rot((1 - i) * 4, y, 0, 0, () => {
          quilt(b, 3.93, 4, 1 + 3 * j + i);
          point(b, Number(row[i]), true);
        });
      }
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
  for (const [x, a] of [
    [49.04, 22],
    [49.04, 0],
    [54.96, -22],
  ]) {
    b.skin(x, a, 10.47, () => point(b, 1, true));
  }
  b.rot(52, 0, 7.604, 0, () => deck(b, exposures.MT.fixed.toReversed(), 3.963, 2.401, false));
  for (const side of sides)
    b.skin(52, 90 * side, 0, () => {
      const cy = -side * 9.87;
      arc(b, cy);
      b.rot(0, cy, 9.411, 0, () =>
        deck(
          b,
          side === 1 ? exposures.MT.upper.toReversed() : exposures.MT.lower,
          3.976,
          2.565,
          false
        )
      );
    });
}

// Curved resource sections in the same figure, clocked from the airlock
// door. The sheet gives grouping; coordinates on the taper are estimates.
export const resourceSites = {
  WT: [
    [63.2, 54, 1],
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
  const slope = 0.85 / (wt ? 15.5 : 11.9);
  for (const [x, a, type] of resourceSites[wt ? 'WT' : 'MT']) {
    const r = 6.65 - (x - (wt ? 61 : 65)) * slope;
    b.skin(x, a, r, () =>
      b.at(v(), new Matrix4().makeRotationY(Math.atan(slope)), () => {
        const w = type === 2 ? 2.21 : 1.99;
        b.box('edge', 0, 0, 0.057, w, w, 0.413);
        for (const s of sides) b.box('white', s * w * 0.472, 0, 0.188, 0.137, w, 0.284);
        b.rot(0, 0, 0.251, 0, () => point(b, type, true));
      })
    );
  }
}
