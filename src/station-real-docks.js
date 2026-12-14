import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  TubeGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  realDockReach,
  extendedRing,
  seatedRing,
  strutBase,
  upperPin,
} from './station-port-profile.js';

// Flight finish only. Mounting frames are supplied by the assembly; +Z is outboard.
// The render assemblies close at visually estimated planes, independent of the print gaps.
// Dimensions here are drawing units, five per metre, not a specification for hardware.
const tau = 2 * Math.PI;
const metal = 0,
  cloth = 1,
  rubber = 2;
const finishes = [
  ['Satin metal', 0.62, 0.355],
  ['Thermal textile', 0.06, 0.765],
  ['Seals and inserts', 0.18, 0.53],
].map(
  ([name, metalness, roughness]) =>
    new MeshStandardMaterial({
      name: 'CSS docking · ' + name,
      vertexColors: true,
      metalness,
      roughness,
    })
);
const bright = 0xd7dbda,
  alloy = 0xb5baba,
  iron = 0x788087,
  dark = 0x3f474f,
  black = 0x202426;
const ivory = 0xe2e0d6,
  seam = 0xbdbab1,
  silver = 0xc3c4c3;
const unitBox = new BoxGeometry();
const circles = new Map();
const polar = (a, r, z) => [Math.cos(a) * r, Math.sin(a) * r, z];
const spin = (a, r, z) => new Matrix4().makeRotationZ(a).setPosition(...polar(a, r, z));
const pitch = (a) => new Matrix4().makeRotationY(a);
const local = (x, y, z) => new Matrix4().makeTranslation(x, y, z);
const place = (m, x, y, z) => m.clone().multiply(local(x, y, z));

// Stamp into a mesh per BRDF instead of making one object per fastener.
// Paths drawn in a spinning frame use local X radial, Y tangential, Z axial.
function batch() {
  const parts = finishes.map(() => ({ positions: [], normals: [], colors: [], indices: [] }));
  const textileUV = [];
  const p = new Vector3(),
    n = new Vector3(),
    color = new Color();
  function vertex(part, point, normal, gain = 1) {
    part.positions.push(point.x, point.y, point.z);
    part.normals.push(normal.x, normal.y, normal.z);
    part.colors.push(color.r * gain, color.g * gain, color.b * gain);
    if (part === parts[cloth]) {
      const { x, y, z } = point;
      textileUV.push((x + 0.37 * y - 0.21 * z) / 7.7, (y + 0.68 * z - 0.13 * x) / 7.7);
    }
  }
  function stamp(mat, c, g, frame) {
    const part = parts[mat],
      start = part.positions.length / 3;
    const { position, normal } = g.attributes;
    color.setHex(c);
    // All scaled primitives have axis-aligned normals or radial normals with
    // identical local transverse scales. Frames never contain a reflection.
    for (let i = 0; i < position.count; ++i)
      vertex(
        part,
        p.fromBufferAttribute(position, i).applyMatrix4(frame),
        n.fromBufferAttribute(normal, i).transformDirection(frame),
        g.attributes.cavity?.getX(i)
      );
    if (g.index) {
      for (const j of g.index.array) part.indices.push(start + j);
    } else {
      for (let j = 0; j < position.count; j++) part.indices.push(start + j);
    }
  }
  function box(mat, c, m, w, h, d) {
    stamp(mat, c, unitBox, m.clone().scale(p.set(w, h, d)));
  }
  function cap(mat, c, m, r, d, sides = 12) {
    if (!circles.has(sides))
      circles.set(sides, new CylinderGeometry(1, 1, 1, sides).rotateX(Math.PI / 2));
    stamp(mat, c, circles.get(sides), m.clone().scale(p.set(r, r, d)));
  }
  function wire(mat, c, path, r, steps = 24) {
    const curve = new CatmullRomCurve3(path.map((pt) => new Vector3(...pt)));
    stamp(mat, c, new TubeGeometry(curve, steps, r, 7), new Matrix4());
  }
  // A lathe profile runs up the outside then inward across the rim.
  function turn(mat, c, profile, slices = 96, from = 0, arc = tau) {
    const part = parts[mat];
    color.setHex(c);
    for (let j = 1; j < profile.length; j++) {
      const [r0, z0, gain0] = profile[j - 1],
        [r1, z1, gain1] = profile[j];
      const d = Math.hypot(r1 - r0, z1 - z0);
      for (let i = 0; i <= slices; i++) {
        const a = from + (arc * i) / slices,
          x = Math.cos(a),
          y = Math.sin(a);
        n.set((x * (z1 - z0)) / d, (y * (z1 - z0)) / d, (r0 - r1) / d);
        const k = part.positions.length / 3;
        vertex(part, p.set(x * r0, y * r0, z0), n, gain0);
        vertex(part, p.set(x * r1, y * r1, z1), n, gain1);
        if (i < slices) part.indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
  }
  function lip(mat, c, r, z, w, d, slices = 96) {
    const b = Math.min(w * 0.21, d * 0.31, 0.028);
    turn(
      mat,
      c,
      [
        [r - w, z],
        [r - b, z],
        [r, z + b],
        [r, z + d - b],
        [r - b, z + d],
        [r - w, z + d],
        [r - w, z],
      ],
      slices
    );
  }
  function finish(name) {
    const root = new Group();
    root.name = name;
    parts.forEach(({ positions, normals, colors, indices }, k) => {
      if (!positions.length) return;
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
      geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
      if (k === cloth) geometry.setAttribute('uv', new Float32BufferAttribute(textileUV, 2));
      geometry.setIndex(indices);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const mesh = new Mesh(geometry, finishes[k]);
      mesh.name = name + '_' + ['Hardware', 'Insulation', 'Inserts'][k];
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
    });
    return root;
  }
  return { box, cap, wire, turn, lip, stamp, finish };
}

// Observed from the approaching spacecraft, the forward port has a short
// cantilevered cross to camera right and round dark fittings nearby. Their
// size and offset are estimated from the CNSA forward-port frame (2025-03-19).
function forwardFittings(b) {
  nodeServiceBoxes(b);
  // The small dark face just above the right shoulder is also part of the
  // source shell. Carry its outline forward with a shallow bezel and lugs.
  const upper = new Matrix4()
    .makeBasis(
      new Vector3(0.658, 0, -0.753),
      new Vector3(-0.462, 0.791, -0.403),
      new Vector3(0.588, 0.602, 0.513)
    )
    .setPosition(4.216, 4.325, -3.323);
  b.stamp(cloth, ivory, new RoundedBoxGeometry(1.31, 0.867, 0.58, 2, 0.057), upper);
  b.box(metal, alloy, place(upper, 0, 0, 0.302), 1.239, 0.798, 0.068);
  b.box(rubber, 0x3d474e, place(upper, 0, 0, 0.341), 0.927, 0.568, 0.048);
  b.box(metal, 0x566069, place(upper, 0, 0, 0.365), 0.766, 0.407, 0.032);
  for (const s of [-1, 1])
    for (const t of [-1, 1]) {
      b.cap(metal, iron, place(upper, s * 0.544, t * 0.303, 0.343), 0.042, 0.068, 8);
    }
  loom(
    b,
    [
      [3.862, 4.051, -2.947],
      [3.72, 3.83, -2.632],
      [3.385, 3.73, -2.26],
      [2.946, 3.64, -1.883],
      [2.623, 3.747, -1.368],
      [2.38, 3.792, -0.818],
      [2.215, 3.678, -0.495],
    ],
    [-0.082, 0.042, -0.035],
    0.076,
    0x9f9e97
  );
  // Shenzhou 19 side footage resolves the axial taper hidden by the
  // white cross in the approach view. It belongs to the fixed shell and
  // terminates beside the joint after capture, clear of the visiting hull.
  const angle = -0.382;
  const f = spin(angle, 4.34, -1.312);
  b.box(cloth, ivory, f, 0.4, 0.481, 0.479);
  b.box(metal, dark, place(f, 0.193, 0, 0), 0.086, 0.42, 0.417);
  const beam = place(f, 0.966, 0, -0.473).multiply(pitch(0.464));
  b.box(metal, iron, beam, 2.038, 0.188, 0.141);
  for (const s of [-1, 1]) {
    b.box(metal, silver, place(beam, 0, s * 0.099, 0), 2.046, 0.031, 0.224);
    b.cap(metal, alloy, place(f, 0.185, s * 0.131, 0.222), 0.043, 0.05, 8);
  }
  const [x, y] = polar(angle, 6.216, 0);
  const base = local(x, y, -2.192);
  b.cap(metal, dark, base, 0.423, 0.188, 32);
  b.cap(metal, black, place(base, 0, 0, 0.126), 0.316, 0.134, 28);
  b.stamp(metal, 0x3b4148, new TorusGeometry(0.936, 0.032, 6, 72), base);
  b.stamp(metal, 0x222529, new TorusGeometry(0.688, 0.027, 6, 60), base);
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    const spoke = base.clone().multiply(spin(a, 0.646, 0));
    b.box(metal, 0x35373c, spoke, 0.605, 0.056, 0.075);
    if (i % 3 === 0) b.cap(metal, iron, place(spoke, 0.196, 0, 0.027), 0.04, 0.048, 8);
  }
  const rod = new CylinderGeometry(0.05, 0.273, 2.546, 32).rotateX(Math.PI / 2);
  b.stamp(rubber, 0x1a1f25, rod, local(x, y, -0.748));
  b.cap(metal, black, local(x, y, 0.511), 0.078, 0.053, 14);
  const tip = local(x, y, 0.55);
  b.box(metal, black, tip, 0.137, 0.803, 0.032);
  b.box(cloth, 0xfcfbf5, place(tip, 0, 0, 0.018), 0.136, 0.796, 0.011);
  for (const k of [-1, 1]) {
    b.box(metal, black, place(tip, k * 0.232, 0, 0), 0.331, 0.139, 0.032);
    b.box(cloth, 0xfcfbf5, place(tip, k * 0.232, 0, 0.018), 0.33, 0.136, 0.011);
  }
  // Low cylindrical bosses, metal bezels and recessed centres.
  for (const a of [-0.834, 0.017, 0.815]) {
    const m = spin(a, 4.857, -0.618);
    b.box(cloth, ivory, place(m, -0.17, 0, -0.15), 0.82, 0.724, 1.39);
    b.cap(cloth, 0xd8d9d7, m, 0.473, 1.043, 24);
    b.cap(metal, 0x787d84, place(m, 0, 0, 0.51), 0.493, 0.125, 24);
    b.cap(rubber, 0x565b68, place(m, 0, 0, 0.571), 0.434, 0.037, 24);
    b.cap(metal, dark, place(m, 0, 0, 0.592), 0.095, 0.046);
    b.cap(metal, 0x232833, place(m, 0, 0, 0.617), 0.073, 0.021);
    for (let i = 0; i < 6; i++) {
      const [tx, ty] = polar((i * tau) / 6, 0.461, 0);
      b.cap(metal, bright, place(m, tx, ty, 0.579), 0.021, 0.022, 6);
    }
  }
}

// The two fixed junction boxes are present on the print shell. Keep that
// shape intact underneath the fabric jackets. Their transforms below are
// measured in the forward-port frame, with +Z out of the connector.
function nodeServiceBoxes(b) {
  for (const s of [-1, 1]) {
    const right = s > 0;
    const w = right ? 1.3 : 1.7,
      h = right ? 0.9 : 1.05;
    const x = new Vector3(0.731, 0, -s * 0.682).normalize();
    const z = new Vector3(s * 0.59, -0.503, 0.633).normalize();
    const y = new Vector3().crossVectors(z, x).normalize();
    const frame = new Matrix4().makeBasis(x, y, z).setPosition(s * 4.184, -3.571, -2.51);
    b.stamp(cloth, ivory, new RoundedBoxGeometry(w + 0.14, h + 0.14, 0.76, 2, 0.085), frame);
    const cover = place(frame, 0, 0, 0.402);
    b.stamp(metal, alloy, new RoundedBoxGeometry(w + 0.032, h + 0.036, 0.114, 1, 0.047), cover);
    b.box(rubber, iron, place(cover, 0, 0, 0.065), w - 0.114, h - 0.119, 0.034);
    b.box(cloth, 0xe4e0cf, place(cover, 0, 0, 0.087), w - 0.177, h - 0.18, 0.034);
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const screw = place(cover, i * (w * 0.5 - 0.15), j * (h * 0.5 - 0.145), 0.11);
        b.cap(metal, iron, screw, 0.051, 0.034, 8);
        b.cap(metal, bright, place(screw, 0, 0, 0.016), 0.033, 0.028, 6);
      }
    if (!right) {
      // Perforated face visible below and to the left of the approach axis.
      for (let row = -1; row <= 1; row++)
        for (let col = -2; col <= 2; col++) {
          const f = place(cover, 0.223 * col + 0.045 * (row % 2), 0.229 * row, 0.11);
          b.cap(metal, 0x8f9089, f, 0.083, 0.022, 6);
          b.cap(rubber, 0x53565b, place(f, 0, 0, 0.01), 0.062, 0.02, 6);
        }
    } else {
      for (const i of [-1, 1]) {
        const seat = place(cover, i * 0.234, 0, 0.103);
        b.box(metal, iron, seat, 0.316, 0.486, 0.084);
        b.box(rubber, dark, place(seat, 0, 0, 0.051), 0.253, 0.355, 0.046);
        for (const d of [-1, 1])
          b.cap(metal, silver, place(seat, 0, d * 0.087, 0.08), 0.063, 0.042, 8);
      }
    }
    const corner = (x, y, z) => [x * s, y, z];
    // Short jacketed runs from the boxes to the front flange. The routing
    // in the shadowed gaps is approximate. Anchor each run at both ends.
    const line = [
      corner(3.96, -3.3, -1.909),
      corner(3.77, -3.153, -1.52),
      corner(3.66, -3.132, -0.89),
      corner(3.54, -3.184, -0.357),
      corner(3.214, -3.257, -0.082),
      corner(2.76, -3.475, 0.105),
      corner(2.531, -3.442, 0.195),
    ];
    if (right)
      line.splice(
        1,
        6,
        [3.57, -3.53, -1.61],
        [2.6, -4.04, -1.271],
        [2.349, -4.055, -0.793],
        [2.217, -3.997, -0.442],
        [2.09, -3.958, -0.197],
        [2.017, -3.776, -0.134]
      );
    loom(b, line, [0.057 * s, 0.068, 0], 0.073, 0xadaba2);
    const lower = [
      corner(4.09, -3.958, -2.602),
      corner(4.004, -4.329, -2.957),
      corner(3.91, -4.724, -3.296),
      corner(3.886, -5.378, -4.126),
      corner(3.955, -6.15, -4.673),
      corner(3.772, -6.78, -4.543),
      corner(3.568, -7.061, -4.682),
    ];
    loom(b, lower, [-0.048 * s, 0, 0.082], 0.082, 0xb5b1a1);
    // The return into the adjacent module collar tucks behind a fabric cuff.
    const side = [
      corner(4.72, -3.36, -2.855),
      corner(5.12, -3.186, -3.042),
      corner(5.586, -3.15, -3.383),
      corner(6.086, -3.18, -3.741),
      corner(6.46, -3.38, -3.933),
      corner(6.7, -3.388, -4.106),
      corner(6.967, -3.21, -4.256),
    ];
    loom(b, side, [0.035 * s, -0.073, 0.052], 0.078, 0x999d9d);
  }
}

function loom(b, path, offset, radius, tone) {
  const normal = new Vector3(...offset).normalize();
  for (const s of [-1, 1]) {
    const wire = path.map((point) => point.map((v, i) => v + s * offset[i] * 0.857));
    b.wire(cloth, s < 0 ? tone : 0xd3d1c2, wire, radius, 22);
  }
  for (const i of [0, 1, 3, 5, 6]) {
    const frame = new Matrix4();
    const axis = new Vector3(...path[Math.min(i + 1, 6)])
      .sub(new Vector3(...path[Math.max(i - 1, 0)]))
      .normalize();
    const cross = new Vector3().crossVectors(axis, normal).normalize();
    frame.makeBasis(axis, new Vector3().crossVectors(cross, axis), cross).setPosition(...path[i]);
    if (i === 0 || i === 6) {
      const sign = i === 0 ? 1 : -1;
      b.stamp(cloth, ivory, new RoundedBoxGeometry(0.398, 0.507, 0.355, 1, 0.05), frame);
      b.box(metal, iron, place(frame, sign * 0.212, 0, 0), 0.054, 0.427, 0.273);
      b.box(metal, silver, place(frame, sign * 0.256, 0, 0), 0.06, 0.38, 0.211);
      continue;
    }
    b.stamp(
      metal,
      i === 3 ? iron : silver,
      new RoundedBoxGeometry(0.106, 0.369, 0.225, 1, 0.064),
      frame
    );
  }
}

// A single continuous insulation surface follows the two-stage shoulder.
// Each station gives axial position, nominal radius and local wrinkle size.
// The smoothly turned edge and gathered seam are geometry, not printed bands.
function blanket(profile, sides, panels, phase) {
  const pos = [],
    cavity = [],
    ix = [];
  for (let j = 0; j < profile.length; j++) {
    const [z, r, weight = 1, gain = 1] = profile[j];
    const t = j / (profile.length - 1);
    for (let i = 0; i < sides; i++) {
      const a = (tau * i) / sides;
      const delta = Math.abs(Math.sin(panels * (a - phase) * 0.5));
      const fold =
        Math.sin(17 * a + 4 * t + Math.cos(a * 6 + phase)) +
        0.65 * Math.sin(36 * a + 9 * t) +
        0.4 * Math.sin(51 * a - 13 * t);
      const seamValley = Math.exp(-delta * 3.3);
      const radius =
        r + weight * (0.013 * fold + 0.011 * Math.sin(6 * a - 12 * t) - 0.035 * seamValley);
      const h = z + 0.013 * weight * Math.sin(11 * a + 8 * t);
      pos.push(...polar(a, radius, h));
      cavity.push(gain * (1 - 0.2 * seamValley));
      if (j === 0) continue;
      const k = (j - 1) * sides + i,
        q = (j - 1) * sides + ((i + 1) % sides);
      ix.push(k, q, k + sides, k + sides, q, q + sides);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('cavity', new Float32BufferAttribute(cavity, 1));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

function stem(b, material, color, p, q, r, sides = 10) {
  const u = new Vector3(...p),
    v = new Vector3(...q);
  const m = new Matrix4().lookAt(v, u, new Vector3(0, 0, 1));
  m.setPosition(u.clone().lerp(v, 0.5));
  b.cap(material, color, m, r, u.distanceTo(v), sides);
}

function coveredDrum(b, angle, radius, end, depth) {
  // Both fabric-covered projections are adjacent, with radial axes. The
  // Shenzhou 8 hardware photograph establishes their shape, not dimensions
  // or purpose on the later vehicles.
  const f = spin(angle, 3.941, end - 0.8).multiply(pitch(Math.PI / 2));
  const stations = [
    [-0.21, radius * 0.84, 0, 0.7],
    [0.055, radius * 0.951, 0.7, 0.76],
    [0.18, radius * 1.02, 0.8],
    [0.34, radius * 1.015, 0.88],
    [depth - 0.126, radius * 0.99, 0.87],
    [depth - 0.056, radius * 0.989, 0.87],
    [depth - 0.022, radius * 0.929, 0.69],
    [depth - 0.039, radius * 0.88, 0.4, 0.68],
    [depth - 0.023, radius * 0.832, 0.6, 0.92],
    [depth, radius * 0.72, 0.56],
    [depth + 0.019, radius * 0.56, 0.26],
    [depth + 0.033, radius * 0.32, 0.12],
    [depth + 0.04, 0.031, 0],
  ];
  b.stamp(cloth, 0xe0ded5, blanket(stations, 72, 4, angle), f);
  b.cap(cloth, ivory, place(f, 0, 0, depth + 0.02), 0.042, 0.05);
  b.cap(cloth, seam, place(f, 0, 0, 0.093), radius * 0.991, 0.093, 40);
  for (const s of [-1, 1]) {
    b.box(cloth, ivory, place(f, 0, s * radius * 0.98, 0.24), 0.173, 0.079, 0.21);
    b.cap(metal, iron, place(f, 0, s * radius * 0.978, 0.343), 0.038, 0.019, 8);
  }
}

function buildSkirt(style, end) {
  const b = batch();
  const node = style === 'node' || style === 'forward';
  const active = !node && style !== 'aft';
  const root = node ? -1.51 : -0.05;
  const radius = node ? 4.404 : style === 'SZ' ? 4.412 : style === 'lab' ? 4.311 : 4.353;
  const neck = node ? 4.39 : 3.927;
  const outer = node ? 4.343 : 4.168;
  const belt = node ? -0.355 : end - 0.986;
  const start = node ? -0.39 : belt - 0.07;
  // The original Shenzhou cutout extends beyond the foot of the collar.
  // Close it back to the rounded shoulder without exposing the print seat.
  if (active) {
    const lip = style === 'SZ' ? 4.824 : style === 'TZ' ? 4.925 : style === 'XT' ? 4.625 : 4.323;
    b.turn(
      cloth,
      ivory,
      [
        [lip, -0.051],
        [lip, 0.012],
        [lip - 0.055, 0.032],
        [radius - 0.076, 0.058, 0.78],
      ],
      144
    );
  }
  // The bare root of each vessel is flat; the node already includes a white
  // neck in its pressure-shell geometry. Keep this hidden under its own wrap.
  const taper = [
    [root, radius, 0.06, 0.72],
    [root + 0.055, radius + 0.024, 0.5],
    [root + 0.126, radius + 0.012, 0.67],
    [root + 0.179, radius - 0.01, 0.53],
    [(root + start) * 0.5, (radius + neck) * 0.5 + 0.021, 0.94],
    [start - 0.11, neck + 0.021, 0.75],
    [start - 0.026, neck + 0.012, 0.52, 0.79],
    [start + 0.041, neck, 0.12, 0.62],
  ];
  b.stamp(
    cloth,
    style === 'SZ' ? 0xc4c2b7 : 0xdad8d1,
    blanket(taper, 144, 8, 0.131),
    new Matrix4()
  );
  if (!node) b.lip(metal, iron, radius + 0.061, root + 0.103, 0.161, 0.051);
  // A soft folded shoulder continues almost to the mating plane. Only the
  // narrow edge of the metal flange is seen when the halves are pulled up.
  const face = end - 0.071;
  const jacket = [
    [start - 0.036, neck - 0.108, 0, 0.64],
    [start - 0.029, neck + 0.013, 0.22, 0.71],
    [start - 0.014, outer - 0.036, 0.35, 0.84],
    [start + 0.043, outer + 0.047, 0.63],
    [start + 0.127, outer + 0.072, 0.77],
    [start + 0.21, outer + 0.079, 0.88],
    [start + 0.306, outer + 0.066, 1],
    [(start + face) * 0.5, outer + 0.061, 0.98],
    [face - 0.231, outer + 0.051, 0.86],
    [face - 0.166, outer + 0.045, 0.88],
    [face - 0.092, outer + 0.011, 0.79],
    [face - 0.031, outer - 0.043, 0.63],
    [face, outer - 0.085, 0.42],
    [face + 0.016, 3.966, 0.29],
    [face - 0.011, 3.897, 0, 0.61],
  ];
  b.stamp(cloth, 0xe3e0d6, blanket(jacket, 192, 6, 0.071), new Matrix4());
  b.lip(cloth, 0xbdb9ad, outer + 0.022, start + 0.016, 0.166, 0.03);
  for (let i = 0; i < 6; i++) {
    const a = 0.071 + (i * tau) / 6;
    const f = spin(a, outer + 0.053, start + 0.058).multiply(pitch(1.51));
    b.stamp(cloth, 0xdfddcf, new RoundedBoxGeometry(0.29, 0.161, 0.059, 1, 0.021), f);
    b.cap(metal, 0xa5a49e, place(f, 0.036, 0, 0.031), 0.036, 0.029, 8);
    b.wire(
      cloth,
      seam,
      [
        polar(a, outer + 0.06, start + 0.12),
        polar(a, outer + 0.054, (start + face) * 0.5),
        polar(a, outer + 0.031, face - 0.113),
        polar(a, outer - 0.057, face - 0.03),
      ],
      0.018,
      9
    );
  }
  b.turn(
    metal,
    alloy,
    [
      [3.751, end - 0.218],
      [3.971, end - 0.157],
      [3.971, end - 0.064],
      [3.955, end - 0.054],
      [3.916, end - 0.054],
      [3.916, end - 0.027],
      [3.896, end - 0.021],
      [3.784, end - 0.021],
      [3.762, end - 0.055],
      [3.751, end - 0.218],
    ],
    128
  );
  b.lip(rubber, 0x303135, 3.858, end - 0.037, 0.126, 0.037, 128);
  if (active && style !== 'XT') {
    coveredDrum(b, (Math.PI * 102) / 180, 0.67, end, 1.027);
    coveredDrum(b, (Math.PI * 144) / 180, 0.558, end, 0.966);
  }
  if (style === 'forward') forwardFittings(b);
  return b.finish('Dock_' + style + '_sleeve');
}

function hatchPad(z) {
  const g = new BufferGeometry(),
    pos = [0, 0, z + 0.06],
    ix = [];
  const rings = 19,
    count = 90;
  for (let j = 1; j <= rings; j++) {
    const v = j / rings;
    for (let i = 0; i < count; i++) {
      const a = (tau * i) / count;
      const r = v * 1.72;
      const [x, y] = polar(a, r, 0);
      const fold = Math.sin(6.3 * x + 1.5 * Math.sin(y * 3.7) - y) + 0.6 * Math.sin(7 * y + 2 * x);
      const wrinkle = Math.sin(18 * a + v * 9 + Math.cos(3 * a)) + Math.sin(23 * a - v * 6.7);
      const edge = Math.max(0, (v - 0.89) / 0.11);
      const lift = 0.06 + 0.013 * fold + 0.012 * v ** 4 * wrinkle - 0.048 * edge;
      pos.push(x, y, z + lift);
      const k = (j - 1) * count + 1 + i;
      const n = (j - 1) * count + 1 + ((i + 1) % count);
      if (j > 1) ix.push(k - count, k, n, k - count, n, n - count);
      else ix.push(0, k, n);
    }
  }
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

// The guide is a thin inward-canted trapezoidal sheet standing on
// the leading rim. No solid wedges bridge the space behind the plate.
function petal(angle, z0, height) {
  const g = new BufferGeometry(),
    pos = [],
    ix = [];
  const sections = [
    // height fraction, circumferential half-angle, inside radius, thickness
    [0, 0.494, 3.116, 0.139],
    [0.048, 0.496, 3.078, 0.132],
    [0.116, 0.471, 3.015, 0.113],
    [0.503, 0.357, 2.64, 0.092],
    [0.885, 0.221, 2.251, 0.085],
    [0.966, 0.184, 2.169, 0.079],
    [0.99, 0.159, 2.147, 0.076],
    [1, 0.14, 2.141, 0.049],
  ];
  const cols = 16;
  function pt(j, u, s) {
    const [h, a, r, d] = sections[j];
    return polar(angle + a * (u * 2 - 1), r + s * d, z0 + height * h);
  }
  function grid(n, m, sample, reverse) {
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= n; i++) {
        pos.push(...sample(i / n, j));
        if (!i || !j) continue;
        const k = pos.length / 3 - 1;
        const a = k - n - 2,
          b = k - n - 1,
          c = k - 1;
        if (reverse) ix.push(a, c, b, b, c, k);
        else ix.push(a, b, c, b, k, c);
      }
  }
  for (const s of [0, 1]) {
    grid(cols, sections.length - 1, (u, j) => pt(j, u, s), !s);
    grid(1, sections.length - 1, (u, j) => pt(j, s, u), s);
    grid(cols, 1, (u, j) => pt(s * (sections.length - 1), u, j), s);
  }
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

function guideHardware(b, a, z, active) {
  b.stamp(metal, 0xd2d1c9, petal(a, z, 1.084), new Matrix4());
  // The hardware on the rear of the sloping blade terminates below the tip.
  const f = spin(a, 2.733, z + 0.318).multiply(pitch(-0.728));
  b.box(metal, iron, f, 0.145, 0.736, 0.732);
  b.box(metal, alloy, place(f, -0.099, 0, 0.006), 0.086, 0.697, 0.706);
  for (const s of [-1, 1]) {
    const hinge = place(f, -0.167, 0.181 * s, -0.062);
    b.box(metal, dark, hinge, 0.197, 0.137, 0.376);
    b.box(metal, bright, place(hinge, -0.073, 0, -0.102), 0.124, 0.067, 0.215);
    b.cap(
      metal,
      iron,
      place(hinge, -0.051, 0, -0.169).multiply(new Matrix4().makeRotationX(Math.PI / 2)),
      0.072,
      0.192
    );
    const foot = spin(a + s * 0.457, 3.194, z + 0.031);
    b.cap(metal, iron, foot, 0.044, 0.05, 8);
    b.cap(metal, bright, place(foot, 0, 0, 0.032), 0.027, 0.029, 6);
  }
  b.box(rubber, black, place(f, -0.139, 0, -0.056), 0.079, 0.162, 0.281);
  b.box(metal, active ? bright : iron, place(f, -0.204, 0, -0.04), 0.124, 0.101, 0.164);
  // Low receiver spanning the underside of the ring in the sector between
  // successive blades. It leaves the front edge of the ring unobstructed.
  const seat = spin(a + Math.PI / 3, 3.137, z - 0.157);
  b.box(metal, iron, seat, 0.237, 0.586, 0.136);
  b.box(metal, alloy, place(seat, 0.008, 0, 0.07), 0.204, 0.469, 0.079);
  for (const s of [-1, 1])
    b.cap(metal, dark, place(seat, 0.009, s * 0.169, 0.103), 0.044, 0.035, 8);
}

function suspendedRing(fixed, z, active) {
  const b = active ? batch() : fixed;
  const stays = active ? batch() : null;
  // In the Shenzhou hardware side view the ring is carried on three pairs
  // of oblique struts. The passive adapter nests close to its flange.
  const finish = active ? 0xb2b8bc : 0xbdbeb8;
  b.turn(
    metal,
    finish,
    [
      [3.099, z - 0.154],
      [3.286, z - 0.154],
      [3.32, z - 0.13],
      [3.32, z - 0.035],
      [3.307, z - 0.003],
      [3.28, z + 0.008],
      [3.145, z + 0.008],
      [3.102, z - 0.011],
      [3.09, z - 0.094],
      [3.099, z - 0.154],
    ],
    144
  );
  b.lip(metal, bright, 3.329, z - 0.064, 0.034, 0.036, 144);
  b.lip(metal, iron, 3.292, z - 0.183, 0.171, 0.036, 144);
  for (let i = 0; i < 3; ++i) {
    const a = (tau * i) / 3;
    guideHardware(b, a, z, active);
    for (const s of [-1, 1]) {
      const a0 = a + Math.PI / 3 + s * 0.189,
        a1 = a + Math.PI / 3 + s * 0.423;
      const shoe = spin(a0, 3.136, active ? -0.298 : -0.574);
      fixed.cap(metal, iron, shoe, 0.219, 0.326, 16);
      fixed.cap(metal, alloy, place(shoe, 0, 0, 0.139), 0.187, 0.163, 16);
      fixed.cap(rubber, 0x373c40, place(shoe, 0, 0, 0.218), 0.152, 0.061, 16);
      const joint = spin(a1, 3.183, z - upperPin);
      b.box(metal, iron, joint, 0.208, 0.293, 0.145);
      const low = new Vector3(...polar(a0, 3.134, strutBase));
      const top = new Vector3(...polar(a1, 3.18, z - upperPin));
      const pt = (t) => low.clone().lerp(top, t).toArray();
      if (active) {
        stem(stays, metal, alloy, pt(0), pt(1), 0.065);
        stem(stays, metal, bright, pt(0.047), pt(0.36), 0.092);
        stem(stays, metal, iron, pt(0.343), pt(0.384), 0.099);
        stem(stays, metal, silver, pt(0.86), pt(0.977), 0.087);
        stem(stays, metal, iron, pt(0.838), pt(0.866), 0.098);
      } else {
        b.box(metal, iron, spin(a1, 3.18, -0.357), 0.238, 0.343, 0.363);
      }
      // The circular outline reads as one thin continuous seating surface.
      for (let j = 0; j < 3; j++) {
        const fastener = spin(a + s * (0.57 + j * 0.179), 3.197, z + 0.006);
        b.cap(metal, iron, fastener, 0.032, 0.026, 8);
        b.cap(metal, alloy, place(fastener, 0, 0, 0.016), 0.021, 0.017, 6);
      }
    }
  }
  if (!active) return null;
  return [b.finish('Capture_ring'), stays.finish('Capture_struts')];
}

// Work in the mating plane. A single translation registers every variant
// against its own backing shell, including the module-specific Tianhe seats.
function buildFace(kind) {
  const b = batch(),
    active = kind !== 'passive';
  const z = active ? extendedRing : seatedRing;
  const back = -2.48;
  // The camera looks through a broad, stepped bowl before reaching the
  // much smaller pressure hatch. The 0.8 m passage is not the outer rim.
  b.cap(cloth, 0xbebdb5, local(0, 0, back), 2.111, 0.173, 96);
  b.stamp(cloth, active ? 0xbdbab1 : 0xe4e2db, hatchPad(back + 0.12), new Matrix4());
  b.turn(cloth, active ? 0xb8b6b0 : 0xdedbd2, [
    [2.08, back + 0.011, 0.52],
    [2.016, back + 0.113, 0.72],
    [1.764, back + 0.187, 0.94],
    [1.718, back + 0.153, 0.94],
    [1.669, back + 0.164, 0.83],
  ]);
  b.lip(metal, iron, 2.067, back + 0.113, 0.093, 0.096);
  if (kind === 'shenzhou') {
    // Dark centre visible in the CMSA Shenzhou 17 approach frame.
    b.cap(metal, iron, local(0, 0, back + 0.176), 0.548, 0.094, 56);
    b.cap(rubber, 0x1a1b1d, local(0, 0, back + 0.218), 0.508, 0.036, 56);
    b.cap(metal, 0x111d27, local(0, 0, back + 0.239), 0.452, 0.023, 56);
    b.lip(metal, 0x646668, 0.494, back + 0.232, 0.053, 0.032, 56);
  }
  b.turn(metal, 0x9da3a1, [
    [2.179, -0.852, 0.73],
    [2.051, -1.158, 0.87],
    [2.029, back + 0.359, 0.58],
    [1.998, back + 0.184, 0.42],
    [1.965, back + 0.14, 0.34],
  ]);
  b.lip(metal, alloy, 2.181, -1.073, 0.159, 0.164, 112);
  // The silhouette behind the ring is a shallow annular cavity, with a
  // recessed centre and cloth-covered pads in the gaps between the joints.
  b.turn(
    cloth,
    0xcacac1,
    [
      [3.594, -0.196, 0.57],
      [3.532, -0.413, 0.71],
      [3.25, -0.556, 0.81],
      [2.906, -0.684, 0.88],
      [2.413, -0.891, 0.97],
      [2.128, -0.963, 0.65],
      [2.046, -1.11, 0.58],
    ],
    128
  );
  for (let i = 0; i < 6; i++) {
    const a = (i * tau) / 6;
    const pad = spin(a, 2.714, -0.641).multiply(pitch(-0.37));
    b.stamp(cloth, 0xdedcd2, new RoundedBoxGeometry(0.964, 1.05, 0.294, 2, 0.117), pad);
    const f = spin(a, 2.857, -0.439).multiply(pitch(-0.348));
    b.stamp(metal, iron, new RoundedBoxGeometry(0.502, 0.379, 0.227, 1, 0.061), f);
    b.cap(metal, alloy, place(f, 0, 0, 0.144), 0.147, 0.118, 16);
    b.cap(metal, dark, place(f, 0, 0, 0.196), 0.113, 0.067, 14);
    b.cap(metal, silver, place(f, 0, 0, 0.234), 0.067, 0.046, 10);
    for (const s of [-1, 1]) {
      const a0 = a + s * 0.283;
      const p = spin(a0, 2.835, -0.583).multiply(pitch(-0.383));
      b.cap(metal, 0x868981, p, 0.207, 0.119, 16);
      b.cap(rubber, dark, place(p, 0, 0, 0.05), 0.172, 0.081, 16);
      b.cap(metal, alloy, place(p, 0, 0, 0.108), 0.116, 0.137, 12);
      b.cap(metal, iron, place(p, 0, 0, 0.187), 0.081, 0.047, 8);
      b.box(metal, alloy, place(p, 0.223, 0, 0.081), 0.163, 0.223, 0.296);
      b.cap(metal, dark, place(p, 0.223, 0, 0.236), 0.062, 0.024, 8);
    }
  }

  // Slim fixed flange. Six close pairs of dark pockets lie OUTSIDE the
  // contact tracks. Its inner wall retreats under the suspended ring.
  b.turn(
    metal,
    0xaaaead,
    [
      [3.901, -0.143],
      [3.909, -0.034],
      [3.895, 0.01],
      [3.677, 0.01],
      [3.628, -0.011],
      [3.449, -0.011],
      [3.401, -0.037],
      [3.392, -0.29, 0.68],
      [3.351, -0.407, 0.56],
      [3.26, -0.602, 0.41],
    ],
    144
  );
  b.lip(metal, bright, 3.687, 0.002, 0.23, 0.032, 144);
  for (const r of [3.64, 3.529])
    b.lip(active ? rubber : metal, active ? 0x414442 : 0x8c9294, r, 0.03, 0.023, 0.014, 144);
  for (let i = 0; i < 6; i++) {
    const a = (i * tau) / 6;
    for (const s of [-1, 1]) {
      const f = spin(a + s * 0.162, 3.781, 0.014);
      b.stamp(metal, iron, new RoundedBoxGeometry(0.152, 0.709, 0.035, 1, 0.014), f);
      b.box(rubber, 0x242729, place(f, 0, 0, 0.021), 0.105, 0.591, 0.024);
      b.box(metal, 0x595e5f, place(f, -0.014, s * 0.101, 0.037), 0.063, 0.263, 0.024);
      for (const q of [-1, 1]) b.cap(metal, silver, place(f, 0, q * 0.321, 0.031), 0.025, 0.018, 8);
      const t = spin(a + s * 0.397, 3.831, 0.018);
      b.cap(metal, iron, t, 0.058, 0.043, 12);
      b.cap(metal, bright, place(t, 0, 0, 0.019), 0.035, 0.038, 6);
    }
    const seat = spin(a + Math.PI / 6, 3.789, 0.009);
    b.cap(metal, alloy, seat, 0.097, 0.057, 14);
    b.cap(metal, dark, place(seat, 0, 0, 0.036), 0.068, 0.022, 14);
    if (active) b.cap(metal, bright, place(seat, 0, 0, 0.092), 0.054, 0.145, 14);
  }
  const moving = suspendedRing(b, z, active);
  const face = b.finish('Dock_' + kind + '_face');
  if (moving) face.add(...moving);
  face.userData.freeFace = true;
  return face;
}

const sleeves = new Map(),
  faces = new Map();
const textiles = new WeakMap();
function addSurfaceFinish(dock, source) {
  // Reuse the hull's periodic fabric maps on the flexible covers. Leave the
  // metal and inserts untextured, with their own reflectance and roughness.
  if (!textiles.has(source)) {
    const textile = finishes[cloth].clone();
    textile.map = source.map;
    textile.roughnessMap = source.roughnessMap;
    textile.normalMap = source.normalMap;
    textile.normalScale.setScalar(0.64);
    textiles.set(source, textile);
  }
  const material = textiles.get(source);
  dock.traverse((o) => {
    if (o.material === finishes[cloth]) o.material = material;
  });
}
export function createRealDock(type, portName, kit) {
  const active = type !== 'TH';
  const style = active
    ? type === 'WT' || type === 'MT'
      ? 'lab'
      : type
    : portName === 'TH_AFT'
      ? 'aft'
      : portName === 'TH_FORWARD'
        ? 'forward'
        : 'node';
  const reach = realDockReach(type, portName);
  const kind = !active ? 'passive' : style === 'SZ' ? 'shenzhou' : 'active';
  if (!sleeves.has(style)) sleeves.set(style, buildSkirt(style, reach));
  if (!faces.has(kind)) faces.set(kind, buildFace(kind));
  const dock = new Group();
  dock.name = 'OrbitalDock_' + portName;
  const face = faces.get(kind).clone();
  face.position.z = reach;
  // The service telescope's existing connector frame has opposite roll.
  if (type === 'XT') face.rotation.z = Math.PI;
  dock.add(sleeves.get(style).clone(), face);
  if (kit?.blanket) addSurfaceFinish(dock, kit.blanket);
  return dock;
}
