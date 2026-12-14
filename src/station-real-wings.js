import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { VIEW_UNITS_PER_METRE as units } from './missions.js';

// Dimensions in metres in the wing tracking frame. +Z is the active face.
// Match the Shenzhou-16 fly-around configuration. The lab's two inboard
// cassette edges are about 17% of the complete span apart in that view.
// Local origin is the existing beta axis, 0.7 m outboard of the alpha axis.
const core = { start: 1, tip: 12.6, half: 2.65, inner: 0.416, folds: 24 };
const lab = {
  start: (55 * 0.17) / 2 - 0.7,
  tip: 55 / 2 - 0.7,
  half: 3,
  inner: 0.51,
  folds: 46,
  split: 35,
};
const silver = 0xbfbcb3,
  white = 0xe2e1dc,
  pale = 0xd2d1c9,
  steel = 0x8d9296,
  graphite = 0x42434a,
  seal = 0x2a282a,
  tape = 0x8d4e34,
  copper = 0xbd8049;
const sides = [-1, 1];

// One repeat per pleat. Contacts, solder bridges, the outer insulation
// and traces on the back are part of the same atlas for GLB portability.
function membraneTexture() {
  const w = 1504,
    h = 288,
    pixels = new Uint8Array(w * h * 8);
  const colours = [
    [130, 64, 37],
    [149, 86, 45],
    [211, 169, 111],
    [173, 151, 128],
    [57, 38, 39],
    [148, 132, 115],
    [151, 130, 113],
    [119, 68, 40],
    [77, 41, 39],
    [93, 54, 44],
  ];
  for (let face = 0; face < 2; face++)
    for (let y = 0; y < h; y++) {
      const dy = Math.min(y, h - y - 1),
        v = (y - 12) % 44,
        row = Math.floor((y - 12) / 44);
      for (let x = 0; x < w; x++) {
        const dx = Math.min(x, w - x - 1),
          u = (x - 32) % 48,
          col = Math.floor((x - 32) / 48);
        const trace = u === 13 || u === 34,
          interconnect = u === 12 || u === 13 || u === 34 || u === 35;
        const chamfer = Math.min(u, 47 - u) + Math.min(v, 43 - v) < 5;
        let index = -1;
        if (dy < 12 || dx < 32) {
          index = dx === 6 || dx === 19 || dy === 9 ? 1 : 0;
          if (dy < 6) index = (x + 16) % 96 < 9 ? 3 : 4;
          if (dy < 2 && dx > 32 && !face) index = 3;
          if (dx < 14 && Math.abs(y - h / 2) < 7) index = 2;
        } else if (face) {
          index = u === 0 || v === 0 || chamfer ? 9 : 8;
          if (col % 5 === 0 && u < 3) index = 7;
          if (trace && v < 5) index = 1;
        } else if (u === 0 || v === 0 || chamfer) {
          index = interconnect ? 3 : 4;
        } else if (interconnect && (v <= 3 || v >= 40)) index = 5;
        else if (col % 5 === 0 && u <= 2) index = 6;
        const p = ((face * h + y) * w + x) * 4;
        if (index >= 0) {
          const rgb = colours[index];
          pixels[p] = rgb[0];
          pixels[p + 1] = rgb[1];
          pixels[p + 2] = rgb[2];
        } else {
          const tone = (col * 17 + row * 3) % 11,
            glint = trace ? 21 : 0;
          pixels[p] = 21 + tone + glint;
          pixels[p + 1] = 27 + ((tone * 5) % 9) + glint;
          pixels[p + 2] = 58 + tone + glint;
        }
        pixels[p + 3] = 255;
      }
    }
  const t = new DataTexture(pixels, w, h * 2);
  t.name = 'CSS • photovoltaic cells and polyimide';
  t.colorSpace = SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function geometry(vertices, indices) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Batch the entire articulated section into a single vertex-coloured mesh.
// Keep the joint interfaces separate so both tracking axes still animate.
function hardware() {
  const p = [],
    indices = [],
    rgb = [],
    box = new BoxGeometry(),
    tubes = new Map();
  const up = new Vector3(0, 1, 0),
    q = new Quaternion(),
    v = new Vector3(),
    c = new Color();
  function part(primitive, from, to, w, d, tint) {
    const a = new Vector3(...from),
      b = new Vector3(...to);
    const scale = new Vector3(w, b.distanceTo(a), d);
    q.setFromUnitVectors(up, v.subVectors(b, a).normalize());
    a.lerp(b, 0.5);
    c.setHex(tint);
    const base = p.length / 3,
      pos = primitive.attributes.position;
    for (let j = 0; j < pos.count; j++) {
      v.fromBufferAttribute(pos, j).multiply(scale).applyQuaternion(q).add(a);
      p.push(v.x, v.y, v.z);
      rgb.push(c.r, c.g, c.b);
    }
    for (const i of primitive.index.array) indices.push(i + base);
  }
  function beam(a, b, w, d, hue) {
    part(box, a, b, w, d, hue);
  }
  function block(x, y, z, w, l, h, hue) {
    beam([x, y - l / 2, z], [x, y + l / 2, z], w, h, hue);
  }
  function rod(a, b, r, hue, n = r > 0.08 ? 32 : r > 0.025 ? 16 : 8) {
    if (!tubes.has(n)) tubes.set(n, new CylinderGeometry(1, 1, 1, n));
    part(tubes.get(n), a, b, r, r, hue);
  }
  function finish(group, material) {
    const g = geometry(p, indices);
    g.setAttribute('color', new Float32BufferAttribute(rgb, 3));
    const mesh = new Mesh(g, material);
    group.add(mesh);
    return mesh;
  }
  return { beam, block, rod, finish };
}

function blanketGeometry(spec) {
  const { start, tip, half, inner, folds, split } = spec;
  const first = start + 0.32,
    last = tip - (spec === lab ? 0.56 : 0.47),
    step = (last - first - (split ? 0.21 : 0)) / folds;
  const cross = split ? first + split * step + 0.105 : 0;
  const p = [],
    uv = [],
    tint = [],
    indices = [];
  // Fold seams have independent normals. The interpolated bow vanishes at
  // the tension lines. Front and back have opposite winding with no z fighting.
  const cols = 8;
  for (const side of sides)
    for (let fold = 0; fold < folds; fold++) {
      const y0 = first + fold * step + (split && fold >= split ? 0.21 : 0);
      const shade = 1 - ((fold * 37) % 11) * 0.009;
      for (let back = 0; back < 2; back++) {
        const base = p.length / 3;
        for (let j = 0; j <= 2; j++)
          for (let i = 0; i <= cols; i++) {
            const u = i / cols,
              v = j / 2;
            const x = side * inner + (side > 0 ? u : u - 1) * (half - inner - 0.035);
            const z =
              (fold % 2 ? 1 : -1) * (v - 0.5) * 0.005 +
              0.009 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
            // Separate the two skins in ray tracers that show back faces.
            p.push(x, y0 + v * step, z + (back ? -0.0004 : 0.0004));
            uv.push(0.0005 + u * 0.999, back * 0.5 + 0.005 + v * 0.49);
            tint.push(shade, shade, shade);
            if (!j || !i) continue;
            const a = base + (j - 1) * (cols + 1) + i - 1,
              b = a + cols + 1;
            if (back) indices.push(a, b, a + 1, a + 1, b, b + 1);
            else indices.push(a, a + 1, b, a + 1, b + 1, b);
          }
      }
    }
  const g = geometry(p, indices);
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new Float32BufferAttribute(tint, 3));
  return { g, first, last, cross, step };
}

// Three continuous longerons, a transverse triangle at each station,
// and two diagonals converging at the outboard spine. The centre of the truss
// stays open through the intermediate blanket divider. Section, pitch
// and ferrule dimensions are visual estimates, in metres.
function mastSection(spec) {
  const half = spec === lab ? 0.193 : 0.176;
  const height = Math.sqrt(3) * half;
  const top = height * 0.44;
  return [
    [-half, top],
    [half, top],
    [0, top - height],
  ];
}

function mast(group, material, spec, { cross }) {
  const members = hardware();
  const { rod } = members;
  const corners = mastSection(spec);
  const first = spec.start + 0.18,
    last = spec.tip - 0.079;
  const at = (k, y) => [corners[k % 3][0], y, corners[k % 3][1]];
  const planes = [first];
  for (const end of cross ? [cross, last] : [last]) {
    const from = planes.at(-1);
    const n = Math.round((end - from) / 0.33);
    for (let j = 1; j <= n; j++) planes.push(from + ((end - from) * j) / n);
  }
  for (let k = 0; k < 3; k++) {
    const colour = k === 2 ? 0xc5c4be : 0x939aa2;
    rod(at(k, first - 0.104), at(k, last + 0.024), 0.011, colour, 10);
    for (const [j, y] of planes.entries()) {
      const end = j === 0 || j === planes.length - 1;
      const collar = end || Math.abs(y - cross) < 0.00001;
      const length = collar ? 0.032 : 0.012;
      rod(at(k, y - length), at(k, y + length), collar ? 0.024 : 0.015, collar ? pale : steel, 8);
      rod(at(k, y), at(k + 1, y), collar ? 0.014 : 0.0032, collar ? silver : 0x686b72, 6);
      if (!j) continue;
      if (k !== 2) {
        // In plan view each pair points towards its own tip, including the mirrored wing.
        rod(at(k, planes[j - 1]), at(2, y), 0.0068, 0xa8aaab, 6);
      } else {
        rod(at(j % 2, planes[j - 1]), at(1 - (j % 2), y), 0.0021, 0x686d73, 5);
      }
    }
  }
  // Keep a selectable part in Blender. Left/right meshes share the same geometry.
  members.finish(group, material).geometry.name = 'Triangular_mast';
}

function cassette({ block, rod }, spec, { first, last, cross, step }) {
  const { start, tip, half, inner, folds, split } = spec;

  // The close Tianhe camera view shows a narrow comb of flex contacts
  // behind the folded leading edge, with restraint fittings at intervals.
  for (const side of sides) {
    const span = half - 0.035 - inner,
      count = Math.round(span / 0.052);
    block(side * (inner + span / 2), start + 0.207, -0.044, span, 0.038, 0.049, graphite);
    for (let n = 0; n < count; n++) {
      const x = side * (inner + span * ((n + 0.5) / count));
      block(x, start + 0.213, -0.044, 0.022, 0.055, 0.061, n % 6 === 1 ? pale : 0xb17b54);
    }
    for (const t of [0.13, 0.5, 0.87]) {
      const x = side * (inner + span * t);
      block(x, start + 0.067, -0.101, 0.151, 0.087, 0.034, steel);
      rod([x, start + 0.072, -0.105], [x, start + 0.072, -0.13], 0.037, graphite);
      rod([x, start + 0.072, -0.13], [x, start + 0.072, -0.137], 0.025, silver);
    }
  }
  // Seat all three chords on the terminal crosshead. Retain the gap
  // between the blankets instead of closing it with a rectangular plug.
  const section = mastSection(spec);
  const terminal = tip - 0.078;
  function crosshead(y, tipEnd) {
    for (const s of sides) {
      const mid = (s * (half + 0.251)) / 2;
      block(
        mid,
        y,
        0,
        half - 0.251,
        tipEnd ? 0.113 : 0.081,
        tipEnd ? 0.137 : 0.068,
        tipEnd ? pale : steel
      );
      const chord = section[s < 0 ? 0 : 1];
      const joint = [s * 0.303, y, 0];
      block(...joint, 0.111, 0.127, 0.124, steel);
      for (const [x, z] of [chord, section[2]]) rod(joint, [x, y, z], tipEnd ? 0.018 : 0.011, pale);
      if (!tipEnd) {
        for (const d of sides) {
          block(mid, y + d * 0.048, 0, half - 0.251, 0.023, 0.108, pale);
          rod([chord[0], y + d * 0.331, chord[1]], [s * 0.453, y, 0], 0.012, silver);
        }
      }
    }
  }
  crosshead(terminal, true);
  if (cross) crosshead(cross, false);
  for (const s of sides) {
    const outer = half - 0.035,
      span = outer - inner,
      mid = s * (inner + span / 2);
    block(mid, start + 0.071, 0, span + 0.062, 0.136, 0.146, silver);
    block(mid, start + 0.112, 0, span + 0.07, 0.151, 0.187, white);
    block(mid, start + 0.105, 0.096, span, 0.067, 0.009, steel);
    block(mid, start + 0.108, 0.103, span, 0.037, 0.008, copper);
    block(mid, tip - 0.058, 0, span, 0.074, 0.154, silver);
    block(mid, tip - 0.063, 0.081, span, 0.036, 0.01, tape);
    block(mid, (first + start + 0.185) / 2, 0, span, first - start - 0.185, 0.008, tape);
    // The blanket terminates short of the crosshead. Keep the open strip visible.
    block(mid, last + 0.018, 0, span, 0.042, 0.012, tape);
    block(mid, last + 0.042, 0, span, 0.018, 0.028, silver);
    // Narrow straps and cleats straddle the cassette at the two ends.
    for (let j = 0; j < 6; j++) {
      const x = s * (inner + span * (0.025 + 0.19 * j));
      for (const end of [false, true]) {
        const at = end ? tip - 0.061 : start + 0.094;
        block(
          x,
          at,
          0,
          0.051,
          end ? 0.122 : 0.179,
          end ? 0.166 : 0.203,
          j === 1 || j === 4 ? steel : pale
        );
        block(x, at, 0, 0.024, 0.075, end ? 0.18 : 0.223, graphite);
        if (end) {
          block(x, last + 0.049, 0, 0.067, 0.04, 0.046, steel);
          rod([x, last + 0.05, 0], [x, tip - 0.103, 0], 0.0048, pale, 6);
        } else block(x, first - 0.07, 0, 0.028, 0.143, 0.025, silver);
        rod([x - 0.04, end ? last : first, 0], [x + 0.04, end ? last : first, 0], 0.016, silver);
      }
      if (cross) block(x, cross, 0, 0.032, 0.21, 0.096, pale);
    }
    for (const ax of [inner, outer]) {
      const x = s * (ax === inner ? inner - 0.009 : outer + 0.009);
      block(x, (start + last + 0.04) / 2, 0, 0.018, last + 0.04 - start, 0.015, tape);
      const line = x + (ax === inner ? -1 : 1) * s * 0.019;
      // Tension guides connect the two boxes, not the mast. Anchor each
      // line to the terminal rails and carry it through alternate folds.
      rod([line, start + 0.114, 0], [line, tip - 0.063, 0], 0.004, silver, 6);
      for (const y of [start + 0.114, tip - 0.063]) {
        block(x, y, 0, 0.089, 0.073, 0.104, pale);
        rod([x - 0.045, y, 0], [x + 0.045, y, 0], 0.033, steel, 12);
        const towardsTip = y < first ? 1 : -1;
        rod([line, y, 0], [line, y + towardsTip * 0.128, 0], 0.014, graphite, 8);
        rod([line, y + towardsTip * 0.1, 0], [line, y + towardsTip * 0.14, 0], 0.017, silver, 8);
      }
      for (let j = 1; j < folds; j += 2) {
        const at = first + step * j + (split && j >= split ? 0.21 : 0);
        block(x, at, 0, 0.052, 0.019, 0.022, j % 4 === 1 ? silver : copper);
      }
    }
    if (cross)
      for (const dir of sides) {
        block(mid, cross + dir * 0.082, 0, span, 0.045, 0.017, tape);
      }
  }
}

// A low saddle stays on Tianhe. The two cheeks carry the transverse
// raising hinge. Its outboard face supports the single-axis tracker.
function coreSeat({ rod, block, beam }) {
  const flange = (a, b, r, c) => rod([0, a, 0], [0, b, 0], r, c);
  flange(-0.39, -0.247, 0.331, pale);
  flange(-0.247, -0.224, 0.307, steel);
  flange(-0.224, -0.197, 0.283, white);
  bolts(rod, -0.198, 0.25, 10, 0.012);
  block(0, -0.17, 0, 0.357, 0.061, 0.406, silver);
  rod([0, -0.123, -0.229], [0, -0.123, 0.229], 0.079, steel);
  block(0, -0.111, 0, 0.218, 0.157, 0.214, pale);
  for (const s of sides) {
    block(0, -0.137, 0.165 * s, 0.22, 0.119, 0.057, white);
    for (const q of sides)
      beam([q * 0.13, -0.19, s * 0.164], [q * 0.064, -0.082, s * 0.164], 0.039, 0.061, silver);
    rod([0, -0.122, 0.193 * s], [0, -0.122, 0.232 * s], 0.082, pale);
    rod([0, -0.122, 0.232 * s], [0, -0.122, 0.254 * s], 0.049, steel);
    rod([0, -0.122, 0.254 * s], [0, -0.122, 0.258 * s], 0.034, silver, 10);
    block(0.137 * s, -0.105, 0.035, 0.055, 0.087, 0.098, graphite);
    rod([0.134 * s, -0.105, -0.016], [0.134 * s, -0.105, -0.146], 0.016, silver);
  }
  flange(-0.058, -0.034, 0.152, white);
  flange(-0.034, -0.019, 0.166, steel);
  flange(-0.019, -0.002, 0.152, seal);
}
function bolts(rod, y, r, n, d) {
  for (let i = 0; i < n; i++) {
    const angle = (i * Math.PI * 2) / n;
    const x = r * Math.cos(angle),
      z = r * Math.sin(angle);
    rod([x, y, z], [x, y + d, z], d, steel, 6);
  }
}

// White quilted equipment jackets. Fold the margin of each face around
// the edges. The quilt shares the hull's weave, normal and roughness maps.
// All covers that move together are batched into one draw call.
function insulatedCases(group, material) {
  const p = [],
    indices = [],
    uv = [];
  function cover(x, y, z, w, l, h, r = 0.035) {
    const half = [w / 2, l / 2, h / 2];
    const counts = half.map((a) => Math.min(17, Math.max(5, Math.round(a * 13))));
    const box = new BoxGeometry(w, l, h, ...counts);
    const { position, normal } = box.attributes;
    const base = p.length / 3;
    for (let i = 0; i < position.count; i++) {
      const a = [position.getX(i), position.getY(i), position.getZ(i)];
      const n = [normal.getX(i), normal.getY(i), normal.getZ(i)];
      const axis = n.findIndex((v) => v !== 0);
      const u = a[(axis + 1) % 3],
        v = a[(axis + 2) % 3];
      uv.push(u + x * 0.3, v + y * 0.4);
      const bump = 0.0027 * Math.sin(a[0] * 28 + a[1] * 5) * Math.cos(a[1] * 42 - a[2] * 6);
      for (let j = 0; j < 3; j++) {
        const f = Math.abs(a[j]) / half[j];
        a[j] = Math.sign(a[j]) * half[j] * Math.sin((f * Math.PI) / 2);
      }
      const inner = a.map((v, j) => Math.sign(v) * Math.min(Math.abs(v), half[j] - r));
      const d = a.map((v, j) => v - inner[j]);
      const scale = (r + bump) / Math.hypot(...d);
      for (let j = 0; j < 3; j++) a[j] = inner[j] + d[j] * scale;
      p.push(x + a[0], y + a[1], z + a[2]);
    }
    for (const k of box.index.array) indices.push(base + k);
  }
  function finish() {
    const g = geometry(p, indices);
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    group.add(new Mesh(g, material));
  }
  return { cover, finish };
}

// Only this base stays on the resource module. In the Shenzhou-16 view
// the lower flange overhangs its supports and is slightly wider than the
// box on top. No launch restraint cage remains around the deployed drive.
function labBearing({ rod, block, beam }) {
  const ring = (a, b, r, c) => rod([a, 0, 0], [b, 0, 0], r, c, 48);
  ring(-0.965, -0.9, 0.613, pale);
  ring(-0.9, -0.728, 0.413, steel);
  for (let j = 0; j < 8; j++) {
    const a = ((j + 0.5) * Math.PI) / 4;
    const y = Math.sin(a),
      z = Math.cos(a);
    beam([-0.912, y * 0.489, z * 0.489], [-0.756, y * 0.735, z * 0.735], 0.12, 0.084, pale);
    rod([-0.909, y * 0.381, z * 0.381], [-0.75, y * 0.66, z * 0.66], 0.033, silver);
  }
  // Pair of canted feet and the short fixed harness just below the
  // overhanging alpha flange. They stay on the tapered resource shell.
  for (const s of sides) {
    for (const t of sides) {
      const y = s * 0.428,
        z = t * 0.617;
      beam([-1.157, y, z], [-0.786, y * 0.73, z * 0.91], 0.062, 0.059, pale);
      beam([-1.123, y, z], [-0.846, y * 1.08, z * 0.435], 0.036, 0.034, silver);
      block(-1.128, y, z, 0.078, 0.13, 0.09, steel);
      rod([-1.116, y - 0.073, z], [-1.116, y + 0.073, z], 0.036, white);
      rod([-0.836, y * 0.72, z * 0.88], [-0.751, y * 0.72, z * 0.88], 0.077, steel);
    }
    for (const d of [-0.032, 0.032]) {
      const run = [
        [-1.44, d, s * 0.991],
        [-1.288, d, s * 0.951],
        [-1.122, d, s * 0.847],
        [-1.01, d, s * 0.726],
        [-0.902, d, s * 0.622],
        [-0.828, d, s * 0.423],
      ];
      for (let i = 1; i < run.length; i++) rod(run[i - 1], run[i], 0.018, d < 0 ? white : steel);
    }
    block(-1.146, 0, s * 0.845, 0.043, 0.143, 0.069, pale);
  }
  ring(-0.767, -0.719, 0.76, silver);
  ring(-0.719, -0.605, 0.845, white);
  ring(-0.605, -0.572, 0.853, silver);
  ring(-0.572, -0.545, 0.741, graphite);
  for (let j = 0; j < 28; j++) {
    const a = (j * Math.PI) / 14;
    const y = 0.805 * Math.sin(a),
      z = 0.805 * Math.cos(a);
    rod([-0.579, y, z], [-0.559, y, z], 0.013, steel, 6);
  }
  for (const s of sides) {
    block(-0.658, s * 0.827, 0.028, 0.087, 0.052, 0.136, pale);
    block(-0.652, s * 0.855, 0.028, 0.038, 0.012, 0.067, steel);
  }
}

// Model the visible enclosures and harness runs, not the unseen gearing.
// Roll is about X. The upper, narrower service box and both beta-axis
// supports turn with the main housing rather than with either wing.
function labBridge({ rod, block, beam }, group, jacket) {
  const { cover, finish } = insulatedCases(group, jacket);
  rod([-0.544, 0, 0], [-0.493, 0, 0], 0.733, pale, 48);
  rod([-0.493, 0, 0], [-0.426, 0, 0], 0.601, steel, 48);
  block(-0.429, 0, 0, 0.081, 1.311, 0.936, silver);
  cover(-0.097, 0.031, 0, 0.747, 1.217, 0.937, 0.047);
  cover(-0.082, -0.538, 0.065, 0.664, 0.213, 0.842, 0.031);
  block(0.277, 0.028, 0, 0.038, 1.112, 0.853, steel);
  block(0.312, 0.019, 0, 0.047, 0.592, 0.743, graphite);
  cover(0.614, 0.017, 0.03, 0.576, 0.597, 0.688, 0.044);
  cover(0.559, 0.451, 0.025, 0.323, 0.248, 0.482, 0.031);
  cover(0.546, -0.431, 0.025, 0.329, 0.24, 0.446, 0.028);
  for (const s of sides) {
    const wheel = (a, b, r, c) => rod([0, a * s, 0], [0, b * s, 0], r, c, 32);
    wheel(0.575, 0.656, 0.294, steel);
    wheel(0.656, 0.688, 0.308, pale);
    wheel(0.688, 0.7, 0.262, graphite);
    block(0.468, 0.586 * s, 0.014, 0.196, 0.037, 0.353, steel);
    block(0.493, 0.622 * s, 0.014, 0.154, 0.047, 0.276, pale);
    for (const f of sides) {
      block(-0.298, s * 0.619, 0.351 * f, 0.256, 0.057, 0.084, silver);
      beam([-0.39, s * 0.6, 0.351 * f], [-0.163, s * 0.575, 0.438 * f], 0.073, 0.061, pale);
      block(0.009, 0.246 * s, 0.47 * f, 0.453, 0.022, 0.016, pale);
      block(0.576, 0.037, 0.03 + 0.344 * f, 0.37, 0.018, 0.011, silver);
      // Cable loops are visible outside both shoulders of the small box.
      const path = [
        [0.699, 0.491],
        [0.684, 0.594],
        [0.602, 0.687],
        [0.446, 0.749],
        [0.277, 0.746],
        [0.168, 0.651],
      ];
      for (let k = 1; k < path.length; k++) {
        const point = ([x, y]) => [x, s * y, 0.221 * f];
        rod(point(path[k - 1]), point(path[k]), 0.026, f === 1 ? white : silver);
      }
      block(0.699, s * 0.496, 0.221 * f, 0.071, 0.094, 0.077, steel);
      block(0.437, s * 0.749, 0.221 * f, 0.044, 0.067, 0.07, steel);
    }
    block(0.305, s * 0.351, 0.04, 0.044, 0.055, 0.61, silver);
    block(-0.172, s * 0.626, -0.03, 0.132, 0.068, 0.305, pale);
  }
  // The service side has a narrow continuous rail next to the main cover.
  block(-0.101, -0.381, 0.475, 0.627, 0.029, 0.024, graphite);
  block(-0.1, -0.41, 0.485, 0.692, 0.037, 0.043, pale);
  block(0.027, -0.496, 0.495, 0.218, 0.113, 0.059, silver);
  for (const t of [-0.084, 0.003, 0.089]) {
    rod([t, -0.496, 0.517], [t, -0.496, 0.574], 0.026, steel);
    rod([t, -0.496, 0.574], [t, -0.496, 0.593], 0.019, graphite);
  }
  finish();
}

// The shaft leaves the side of the rotating housing through a fork,
// then steps down to a flat beam before entering the deployment case.
// This is the narrow inboard half of each support in the fly-around.
function labSupport({ rod, block, beam }, end) {
  const hub = (a, b, r, c) => rod([0, a, 0], [0, b, 0], r, c);
  hub(0.002, 0.056, 0.227, silver);
  hub(0.056, 0.09, 0.245, white);
  hub(0.09, 0.125, 0.185, steel);
  bolts(rod, 0.05, 0.21, 10, 0.012);
  for (const s of sides) {
    block(0.169 * s, 0.142, 0, 0.063, 0.167, 0.168, silver);
    beam([0.175 * s, 0.18, 0], [0.081 * s, 0.43, 0], 0.058, 0.12, pale);
    rod([0.169 * s, 0.18, -0.105], [0.169 * s, 0.18, 0.105], 0.045, steel);
    rod([0.169 * s, 0.18, 0.105], [0.169 * s, 0.18, 0.117], 0.025, pale);
  }
  block(0, (end + 0.114) / 2, 0, 0.149, end - 0.114, 0.137, silver);
  for (const s of sides) {
    block(0.082 * s, (end + 0.121) / 2, 0, 0.022, end - 0.121, 0.156, pale);
    block(0, (end + 0.114) / 2, 0.069 * s, 0.056, end - 0.114, 0.012, graphite);
    rod([0.048, 0.126, 0.075 * s], [0.048, end, 0.075 * s], 0.009, steel);
  }
  for (const y of [0.43, 0.83, 1.32, end - 0.136]) {
    block(0, y, 0, 0.196, 0.074, 0.161, steel);
    block(0, y + 0.004, 0, 0.204, 0.042, 0.172, white);
  }
  for (const s of sides) {
    block(0.129 * s, end - 0.065, 0, 0.068, 0.137, 0.218, steel);
    beam([0.094 * s, end - 0.242, 0], [0.23 * s, end, 0.008], 0.044, 0.103, pale);
  }
}

// Wrap the guide around the very same three longitudinal chords as the
// mast. The round corners continue into the rolled lip and recessed mouth.
// Sweep in the +Y direction on the outside and return down the inside.
function deploymentSleeve(group, material, section, base, lip) {
  const vertices = [],
    indices = [],
    uv = [];
  const ring = [];
  for (const [i, [x, z]] of section.entries()) {
    const phi = ((210 - 120 * i) * Math.PI) / 180;
    for (let j = 0; j <= 8; j++) {
      const a = phi - (j * Math.PI) / 12;
      ring.push([x, z, Math.cos(a), Math.sin(a)]);
    }
    const [u, w] = section[(i + 1) % 3];
    const a = phi - (2 * Math.PI) / 3;
    for (let j = 1; j < 11; j++)
      ring.push([x + ((u - x) * j) / 11, z + ((w - z) * j) / 11, Math.cos(a), Math.sin(a)]);
  }
  const rows = [
    [base, 0.043],
    [base + 0.007, 0.065],
    [base + 0.029, 0.076],
  ];
  const steps = Math.ceil((lip - base) / 0.064);
  for (let i = 1; i < steps; i++)
    rows.push([base + 0.029 + ((lip - base - 0.068) * i) / steps, 0.076]);
  rows.push(
    [lip - 0.039, 0.076],
    [lip - 0.024, 0.073],
    [lip - 0.015, 0.079],
    [lip - 0.002, 0.079],
    [lip + 0.01, 0.069],
    [lip + 0.012, 0.046],
    [lip + 0.004, 0.034],
    [lip - 0.012, 0.032],
    [lip - 0.094, 0.032]
  );
  const n = ring.length;
  for (const [j, [y, r]] of rows.entries()) {
    for (const [i, [x, z, nx, nz]] of ring.entries()) {
      const f = y - base,
        angle = (2 * Math.PI * i) / n;
      const gather =
        0.0039 * Math.sin(angle * 6 + f * 18) * Math.cos(f * 39 + angle * 9) +
        0.0018 * Math.cos(f * 33 - angle * 14);
      const d = r + (r === 0.076 ? gather : 0);
      vertices.push(x + nx * d, y, z + nz * d);
      uv.push((i * 2) / n, f);
      if (!j) continue;
      const a = (j - 1) * n + i,
        b = (j - 1) * n + ((i + 1) % n);
      indices.push(a, b, b + n, a, b + n, a + n);
    }
  }
  for (const [row, flip] of [
    [0, true],
    [rows.length - 1, false],
  ]) {
    const start = row * n;
    const idx = vertices.length / 3;
    vertices.push(0, rows[row][0], 0);
    uv.push(1, 0);
    for (let i = 0; i < n; i++) {
      const a = start + i,
        b = start + ((i + 1) % n);
      indices.push(idx, flip ? b : a, flip ? a : b);
    }
  }
  const shell = geometry(vertices, indices);
  shell.name = 'Triangular_guide';
  shell.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  group.add(new Mesh(shell, material));
}

// Both flights in Wang et al., Fig. 8 show the lattice coming directly
// out of an insulated deployment canister. Tianhe mounts it at the hinge.
// Wentian has a further straight support between it and the drive.
// The positions and dimensions of individual fittings are estimates.
function yoke(parts, spec, group, jacket) {
  const { rod, beam, block } = parts;
  const { start, inner } = spec;
  const long = spec === lab;
  const inboard = long ? 1.897 : 0.135;
  const lip = start + 0.153;
  const length = lip - inboard;
  const section = mastSection(spec);
  const half = section[1][0] + 0.076;
  const railZ = section[1][1];
  const ridgeZ = section[2][1];
  if (long) labSupport(parts, inboard);
  else {
    const coupling = (a, b, r, c) => rod([0, a, 0], [0, b, 0], r, c);
    coupling(0, 0.031, 0.16, silver);
    coupling(0.031, 0.052, 0.133, graphite);
    coupling(0.052, 0.113, 0.163, pale);
    coupling(0.113, inboard + 0.012, 0.191, steel);
    bolts(rod, 0.137, 0.166, 10, 0.01);
    for (const s of sides) {
      block(0.172 * s, 0.119, 0, 0.074, 0.081, 0.252, silver);
      rod([s * 0.165, 0.103, -0.138], [s * 0.165, 0.103, 0.138], 0.041, graphite);
      rod([s * 0.165, 0.103, 0.138], [s * 0.165, 0.103, 0.151], 0.031, pale);
    }
  }

  deploymentSleeve(group, jacket, section, inboard, lip);
  for (let k = 0; k < 3; k++) {
    const [x, z] = section[k],
      [u, w] = section[(k + 1) % 3];
    rod([x, inboard + 0.008, z], [u, inboard + 0.008, w], 0.031, steel);
    rod([x, lip - 0.091, z], [x, lip + 0.026, z], 0.027, graphite, 12);
    rod([x, lip + 0.013, z], [x, lip + 0.029, z], 0.024, silver, 12);
  }
  for (const s of sides) {
    // Rails follow the broad solar side of the sleeve. The bracket feet
    // sit on the sloping faces instead of hanging from the empty corners.
    const shoulder = s * (half - 0.014);
    rod([shoulder, inboard + 0.034, railZ], [shoulder, lip - 0.028, railZ], 0.013, pale);
    const seats = long ? [0.125, 0.492, 0.835] : [0.164, 0.614];
    let last;
    for (const f of seats) {
      const t = inboard + length * f;
      const bracket = s * (half - 0.025);
      block(s * (half - 0.053), t, railZ - 0.051, 0.132, 0.119, 0.156, steel);
      block(bracket, t, railZ - 0.042, 0.084, 0.095, 0.113, pale);
      rod([bracket, t, railZ - 0.052], [bracket + s * 0.099, t, railZ - 0.052], 0.033, silver);
      rod(
        [bracket + s * 0.095, t, railZ - 0.052],
        [bracket + s * 0.115, t, railZ - 0.052],
        0.023,
        graphite,
        8
      );
      for (const d of sides)
        rod(
          [bracket, t + d * 0.034, railZ - 0.013],
          [bracket + s * 0.049, t + d * 0.034, railZ - 0.013],
          0.009,
          steel,
          6
        );
      const p = [s * (half - 0.058), t, railZ - 0.129];
      if (last) {
        const q = [s * (half - 0.071), (last[1] + t) / 2, railZ - 0.157];
        rod(last, q, 0.008, silver);
        rod(q, p, 0.008, silver);
      }
      last = p;
      block(p[0], t, p[2], 0.049, 0.042, 0.051, graphite);
    }
    // Short pinned ears attach the separate lateral blanket boxes.
    const t = start + 0.071,
      offset = half + 0.055;
    block(s * (half - 0.055), t, railZ - 0.091, 0.138, 0.148, 0.253, steel);
    for (const q of sides) {
      block(s * (half + 0.003), t, 0.035 + q * 0.095, 0.153, 0.127, 0.038, pale);
      rod([s * offset, t, 0.035 + q * 0.09], [s * offset, t, 0.035 + q * 0.137], 0.037, steel, 12);
      rod([s * offset, t, 0.035 + q * 0.136], [s * offset, t, 0.035 + q * 0.146], 0.023, pale, 8);
      beam(
        [s * offset, t, 0.035 + q * 0.069],
        [s * (inner + 0.014), t + 0.039, q * 0.065],
        0.041,
        0.052,
        silver
      );
    }
    rod([s * offset, t, -0.068], [s * offset, t, 0.142], 0.03, steel);
    block(s * (inner + 0.016), t + 0.015, 0, 0.081, 0.165, 0.201, white);
    rod(
      [s * (half - 0.068), t - 0.029, -0.022],
      [s * (inner + 0.072), t + 0.016, -0.09],
      0.011,
      white
    );
    const wire = [s * 0.025, inboard + 0.078, ridgeZ - 0.062];
    rod([s * 0.077, inboard + 0.025, ridgeZ + 0.012], wire, 0.012, silver);
    rod(wire, [s * 0.035, lip - 0.093, ridgeZ - 0.065], 0.009, white);
    for (const f of [0.1, 0.56, 0.89])
      block(s * 0.03, inboard + length * f, ridgeZ - 0.061, 0.043, 0.034, 0.027, steel);
  }
}

// Keep the flight assemblies and their sampling cells at the original span
// and pivot stations. Tianzhou has three semi-rigid bays, Shenzhou has four
// rigid bays, Xuntian has three inboard leaves and a single outboard continuation.
const ships = {
  TZ: {
    // The 14.919 m tip-to-tip dimension includes the 2.8 m service module.
    // Three 1.67 m pitches per side leave 1.0495 m for the root assembly.
    start: 1.0495,
    tip: 6.0595,
    half: 1.5,
    columns: 1,
    rows: 3,
    seat: 0.084,
    neck: 0.181,
    foot: 1.455,
    depth: 0.0105,
  },
  SZ: {
    start: 0.78,
    tip: 7.18,
    half: 0.81,
    columns: 1,
    rows: 4,
    seat: 0.046,
    neck: 0.165,
    foot: 0.775,
    depth: 0.018,
  },
  XT: {
    start: 2.979,
    tip: 10.157,
    half: 3.25,
    columns: 3,
    rows: 2,
    seat: 0.104,
    neck: 0.343,
    foot: 0.988,
    depth: 0.019,
  },
};

// The two flight vehicles have a fixed stator in the source hull and a
// single-axis rotating fork. The stator faces are 88 and 50 mm outboard
// of the Tianzhou and Shenzhou pivot origins. Seat the inboard lip inside
// that face, leaving the original pitch centres and panel tips unchanged.
function visitingVehicleFork({ rod, block, beam }, spec) {
  const { seat, neck, start, foot } = spec;
  const cargo = spec === ships.TZ;
  const r = cargo ? 0.123 : 0.142;
  const boss = (a, b, radius, tint) => rod([0, a, 0], [0, b, 0], radius, tint);
  boss(seat, seat + 0.017, r * 1.48, steel);
  boss(seat + 0.017, seat + 0.029, r * 1.3, seal);
  boss(seat + 0.029, seat + 0.041, r * 1.39, silver);
  boss(seat + 0.041, neck - 0.017, r, pale);
  boss(neck - 0.017, neck, r * 1.08, steel);
  bolts(rod, seat + 0.041, r * 1.26, 12, 0.008);

  // Lei et al., Space 2023, Fig. 1 (doi:10.34133/space.0006) and CAST
  // illustrations show a separate crossbar short of the first panel.
  // End fittings and tube sizes below are visual estimates.
  const cross = start - (cargo ? 0.128 : 0.116);
  const spread = cargo ? 0.106 : 0.179;
  const frame = cargo ? pale : 0x696c70;
  const bearing = neck + 0.023;
  block(0, bearing, 0, spread * 2 + 0.026, 0.061, 0.108, silver);
  rod([-foot, cross, 0], [foot, cross, 0], cargo ? 0.019 : 0.017, frame);
  for (const s of sides) {
    const a = [s * spread, bearing, 0];
    const b = [s * foot, cross, 0];
    const point = (t) => a.map((v, i) => v * (1 - t) + b[i] * t);
    // Outward braces, short ferrules at each end and one cleat per brace.
    rod(a, b, cargo ? 0.019 : 0.015, frame);
    rod(a, point(0.065), 0.024, steel);
    rod(point(0.953), b, 0.023, silver);
    const lug = point(0.744);
    const tail = [lug[0] + s * 0.044, lug[1] - (cargo ? 0.096 : 0.051), 0];
    rod(point(0.721), point(0.766), 0.022, frame);
    rod(lug, tail, 0.013, frame);
    rod([tail[0], tail[1], -0.023], [tail[0], tail[1], 0.023], 0.012, silver);

    // Separate lugs reach the very corners of the first leaf, leaving
    // daylight between its leading edge and the transverse member.
    const x = s * foot;
    const edge = start + 0.011;
    const pivot = start - 0.036;
    block(x, cross, 0, 0.051, 0.046, 0.05, steel);
    beam(b, [x, pivot, 0], 0.029, 0.033, pale);
    for (const side of sides) {
      block(x + side * 0.019, (edge + pivot) / 2, 0, 0.012, edge - pivot, 0.044, silver);
    }
    rod([x - 0.029, pivot, 0], [x + 0.029, pivot, 0], 0.023, graphite);
    rod([x - 0.034, pivot, 0], [x + 0.034, pivot, 0], 0.012, pale);
    block(x - s * 0.022, edge, 0, 0.088, 0.037, 0.05, steel);
  }

  const middle = (bearing + cross) / 2;
  const run = cross - bearing;
  if (cargo) {
    // Narrow, open triangular yoke on the three-leaf semirigid wing.
    beam([0, bearing, 0], [0, cross, 0], 0.05, 0.037, white);
    block(0, middle, -0.023, 0.023, run, 0.009, steel);
    block(0, cross, 0, 0.091, 0.059, 0.057, silver);
    for (const t of [0.15, 0.74]) block(0, bearing + run * t, 0, 0.062, 0.025, 0.056, steel);
  } else {
    // Shenzhou-19 elbow-camera views show a broad, flattened centre
    // cover inside a dark fork. Both triangular voids remain open.
    const width = 0.454;
    block(0, middle, 0, width, run, 0.047, 0x999b9c);
    for (const s of sides) {
      block(0, middle, s * 0.025, width - 0.022, run - 0.019, 0.007, s < 0 ? pale : 0xa3a5a4);
      block(s * (width / 2 - 0.008), middle, 0, 0.017, run, 0.064, frame);
      for (const t of [0.061, 0.94]) {
        const x = s * (width / 2 - 0.029);
        const y = bearing + t * run;
        rod([x, y, -0.034], [x, y, 0.034], 0.009, steel, 6);
      }
    }
    block(0, cross, 0, width + 0.013, 0.024, 0.053, frame);
  }
}

function carrier(parts, spec) {
  if (spec !== ships.XT) return visitingVehicleFork(parts, spec);
  const { rod, block, beam } = parts;
  const { seat, neck, start, foot } = spec;
  const r = 0.18;
  const boss = (a, b, r, c) => rod([0, a, 0], [0, b, 0], r, c);
  boss(seat, seat + 0.025, r * 1.27, steel);
  boss(seat + 0.025, seat + 0.041, r * 1.13, seal);
  boss(seat + 0.041, seat + 0.061, r * 1.19, silver);
  boss(seat + 0.061, neck - 0.026, r, white);
  boss(neck - 0.026, neck, r * 1.089, silver);
  bolts(rod, neck - 0.006, r * 0.91, 10, 0.011);
  const span = start - neck;
  const spread = 0.148;
  block(0, neck + 0.026, 0, spread * 2 + 0.063, 0.057, 0.115, pale);
  for (const s of sides) {
    const a = [s * spread, neck + 0.021, 0],
      b = [s * foot, start + 0.033, 0];
    rod(a, b, 0.023, white);
    beam([a[0], a[1], -0.027], [b[0], b[1], -0.027], 0.02, 0.014, steel);
    rod(
      [s * (spread - 0.036), neck + 0.021, -0.05],
      [s * (foot - 0.071), start + 0.033, -0.038],
      0.008,
      copper
    );
    block(s * foot, start + 0.02, 0, 0.106, 0.071, 0.106, silver);
    rod(
      [s * (foot - 0.067), start + 0.019, 0],
      [s * (foot + 0.067), start + 0.019, 0],
      0.022,
      steel
    );
    const middle = neck + span * 0.51;
    const extent = (spread + foot) * 0.5;
    rod([0, middle, 0], [s * extent, middle, 0], 0.02, silver);
    rod([s * extent, middle, 0], [0, start + 0.025, 0], 0.018, pale);
    rod([s * foot, start + 0.021, 0], [s * (foot + 0.089), start + 0.021, 0], 0.036, pale);
  }
  // Cable tray connects the drive to the first panel's connector.
  block(0, (neck + start) / 2, 0, 0.063, span, 0.038, silver);
  block(0, (neck + start) / 2, 0.021, 0.021, span, 0.008, graphite);
  block(0, start + 0.021, 0, 0.204, 0.096, 0.111, pale);
}

function panelWing(parts, spec) {
  const { rod, block } = parts;
  const { start, tip, half, rows, columns, depth } = spec;
  const step = (tip - start + 0.022) / rows,
    width = (half * 2 + 0.012) / columns;
  const border = spec === ships.XT ? 0.039 : 0.032;
  const back = spec === ships.TZ ? 0x593e37 : spec === ships.SZ ? 0x4d5053 : 0xaba9a1;
  const p = [],
    uv = [],
    indices = [];
  const h = depth + 0.002;
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++) {
      // CSST Fig. 1 and the original XT planform: two lateral leaves
      // hinge off the centre panel, only the centre panel extends outward.
      if (spec === ships.XT && row === 1 && col !== 1) continue;
      const cx = -half - 0.006 + (col + 0.5) * width,
        cy = start - 0.011 + (row + 0.5) * step;
      const w = width - 0.012,
        l = step - 0.022;
      const x0 = cx - w / 2 + border,
        x1 = cx + w / 2 - border;
      const y0 = cy - l / 2 + border,
        y1 = cy + l / 2 - border;
      const i = p.length / 3;
      p.push(x0, y0, h, x1, y0, h, x1, y1, h, x0, y1, h);
      // Snap to whole cells at the edge while keeping ~1.12 m per UV period.
      const u = Math.round((x1 - x0) / 0.14) / 8,
        v = Math.round(((y1 - y0) * 12) / 1.12) / 12;
      uv.push(0, 0, u, 0, u, v, 0, v);
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
      if (spec === ships.XT && row === 0 && col === 1) {
        for (const side of sides) {
          const edge = (side * width) / 2;
          for (const offset of [-0.38, 0, 0.38]) {
            const y = cy + offset * l;
            block(edge, y, -depth, 0.154, 0.086, 0.044, steel);
            rod([edge, y - 0.102, -depth], [edge, y + 0.102, -depth], 0.021, pale);
            for (const sign of sides) {
              block(edge + sign * 0.047, y + sign * 0.057, -depth, 0.098, 0.052, 0.05, silver);
              rod([edge, y + sign * 0.059, -depth], [edge, y + sign * 0.097, -depth], 0.026, steel);
            }
          }
        }
      }
      // Tianzhou nominal plate thickness is 25 mm (Lei et al., p.8).
      const rear = spec === ships.TZ ? h : depth;
      block(cx, cy, (depth - rear) / 2, w - 0.009, l - 0.009, depth + rear, back);
      for (const s of sides) {
        const x = cx + (s * (w - border)) / 2,
          y = cy + (s * (l - border)) / 2;
        const rim = spec === ships.TZ ? 0.028 : depth * 2 + 0.019;
        const face = spec === ships.TZ ? 0.028 : depth * 2 + 0.016;
        block(x, cy, 0, border, l, rim, silver);
        block(cx, y, 0, w - 2 * border, border, face, pale);
        block(x, cy, rim / 2 + 0.0015, 0.008, l - 0.016, 0.004, graphite);
        // Hinges alternate between the faces at each panel break.
        const hingeHeight = (row % 2 ? 1 : -1) * depth;
        if (row) {
          for (const pos of [cx + s * w * 0.387, cx + s * w * 0.23]) {
            const joint = cy - step / 2;
            block(pos, joint, 0, 0.047, 0.132, 0.051, silver);
            rod([pos - 0.052, joint, hingeHeight], [pos + 0.052, joint, hingeHeight], 0.021, steel);
            rod([pos - 0.028, joint, hingeHeight], [pos + 0.028, joint, hingeHeight], 0.026, pale);
          }
        }
        for (const sign of sides) {
          const pos = [cx + s * w * 0.385, cy + sign * l * 0.345];
          rod([...pos, -h - 0.005], [...pos, h + 0.004], 0.018, steel);
          rod([...pos, h + 0.004], [...pos, h + 0.007], 0.011, pale);
        }
        block(cx + s * w * 0.375, cy, -h, 0.014, l - 0.024, 0.006, steel);
        block(cx + s * w * 0.375, cy - l * 0.4, -h - 0.007, 0.056, 0.089, 0.018, graphite);
      }
      if (spec === ships.TZ) {
        // The semi-rigid array is carried by a tensioned mesh instead of
        // Shenzhou's continuous composite substrate.
        for (let j = 1; j < 12; j++)
          block(cx + w * (j / 12 - 0.5), cy, -h, 0.006, l - 0.025, 0.006, 0x89685c);
        for (let j = 1; j < 6; j++)
          block(cx, cy + l * (j / 6 - 0.5), -h - 0.003, w - 0.026, 0.008, 0.006, 0x977b64);
      } else {
        for (const s of sides) block(cx, cy + s * l * 0.324, -h, w - 0.036, 0.012, 0.007, steel);
      }
      block(cx, cy, -h - 0.005, 0.034, l, 0.013, graphite);
      block(cx, cy, -h - 0.012, 0.014, l, 0.005, copper);
      block(cx, cy - l * 0.428, -h - 0.018, 0.157, 0.105, 0.053, steel);
      block(cx, cy - l * 0.428, -h - 0.047, 0.12, 0.093, 0.014, pale);
    }
  const g = geometry(p, indices);
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

// Mark visual substitutes only. The existing meshes, including hidden
// irradiance proxies, retain their geometry, hierarchy and visibility flags.
function printOnly(root) {
  root?.traverse((o) => {
    if (o.isMesh) o.userData.printOnly = true;
  });
}

function place(parent, template, name, side, origin) {
  const g = template.clone();
  g.name = name;
  if (origin) g.position.copy(origin);
  if (side === 'L') g.rotation.z = Math.PI;
  g.scale.setScalar(units);
  g.userData.realOnly = true;
  g.traverse((o) => {
    if (!o.isMesh) return;
    o.name = name + '_' + (o.geometry.name || o.material.name);
    o.userData.solarDisplay = true;
  });
  parent.add(g);
}

export function installRealWings(model, kit) {
  const assemblies = new Map();
  let structure, sheet;
  function template(key) {
    if (assemblies.has(key)) return assemblies.get(key);
    structure ??= new MeshStandardMaterial({
      name: 'CSS_solar_mechanism',
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.38,
    });
    const group = new Group(),
      parts = hardware();
    if (key === core || key === lab) {
      sheet ??= new MeshStandardMaterial({
        name: 'CSS_solar_film',
        map: membraneTexture(),
        vertexColors: true,
        roughness: 0.335,
        metalness: 0.38,
      });
      const blanket = blanketGeometry(key);
      group.add(new Mesh(blanket.g, sheet));
      mast(group, structure, key, blanket);
      cassette(parts, key, blanket);
      yoke(parts, key, group, kit?.blanket);
    } else if (typeof key === 'function') key(parts, group, kit?.blanket);
    else {
      carrier(parts, key);
      group.add(new Mesh(panelWing(parts, key), kit.cells));
    }
    parts.finish(group, structure);
    assemblies.set(key, group);
    return group;
  }
  for (const type of ['TH', 'WT', 'MT']) {
    const roll = model.getObjectByName('roll_' + type);
    const outboard = type !== 'TH';
    if (outboard) {
      if (!roll || roll.getObjectByName(type + '_alpha_bridge')) continue;
      printOnly(roll);
      printOnly(model.getObjectByName(type + '_Flight_wing_fixed_bearing'));
      place(roll.parent, template(labBearing), type + '_alpha_bearing', null, roll.position);
      place(roll, template(labBridge), type + '_alpha_bridge');
    }
    for (const side of ['L', 'R']) {
      const id = type + '_' + side;
      const pitch = model.getObjectByName('pitch_' + id);
      if (!pitch || pitch.getObjectByName(id + '_membrane')) continue;
      if (!outboard) {
        printOnly(pitch);
        printOnly(model.getObjectByName('TH_BETA_fixed_' + side));
        place(pitch.parent, template(coreSeat), id + '_beta_stator', side, pitch.position);
      }
      place(pitch, template(outboard ? lab : core), id + '_membrane', side);
    }
  }
  if (kit?.cells)
    for (const [type, spec] of Object.entries(ships)) {
      for (const side of ['L', 'R']) {
        const id = type + '_' + side;
        const pitch = model.getObjectByName('pitch_' + id);
        if (!pitch || pitch.getObjectByName(id + '_array')) continue;
        printOnly(pitch);
        place(pitch, template(spec), id + '_array', side);
      }
    }
}
