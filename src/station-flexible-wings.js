import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { VIEW_UNITS_PER_METRE as units } from './missions.js';

// One fold on each side of the membrane. The two UV islands include
// padding. Mipmaps average cell contacts, traces and hinge lines at range.
function blanketMap() {
  const w = 1024,
    h = 224,
    bytes = new Uint8Array(w * h * 8);
  for (let side = 0; side < 2; side++) {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const x = Math.min(i, w - 1 - i),
          y = Math.min(j, h - 1 - j);
        const col = (i - 32) / 32,
          row = (j - 10) / 17;
        const u = (i - 32) % 32,
          v = (j - 10) % 17;
        let c;
        if (x < 32 || y < 10) {
          c = side ? [155, 83, 42] : [135, 67, 38];
          if (x === 12 || x === 22) c = [203, 128, 64];
          if (y < 7) c = side ? [78, 42, 34] : [172, 144, 123];
          if (y < 10 && i % 128 > 56 && i % 128 < 72) c = [190, 163, 118];
          if (x < 16 && Math.abs(j - h / 2) < 4) c = [209, 198, 170];
        } else if (side) {
          // Faint cell footprints under the dark amber backing.
          c = u === 0 || v === 0 ? [100, 55, 41] : [80, 41, 41];
          if (u === 1 && Math.floor(col) % 5 === 0) c = [167, 98, 46];
        } else if (Math.min((i - 32) % 192, 192 - ((i - 32) % 192)) < 2) {
          c = [133, 121, 118];
        } else if (!u || !v || u + v < 4 || 32 - u + v < 4) {
          c = !v && (u === 9 || u === 23) ? [190, 168, 131] : [74, 44, 43];
        } else {
          const variation = (Math.floor(col) * 17 + Math.floor(row) * 3) % 7;
          const contact = u === 9 || u === 23 ? 14 : 0;
          c = [22 + variation + contact, 29 + contact, 62 + variation + contact];
        }
        const offset = ((h * side + j) * w + i) * 4;
        bytes.set(c, offset);
        bytes[offset + 3] = 255;
      }
  }
  const map = new DataTexture(bytes, w, 2 * h);
  map.colorSpace = SRGBColorSpace;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

function geometry(vertices, indices, attr, values, size) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  g.setAttribute(attr, new Float32BufferAttribute(values, size));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Merge the mast, end beams and tension cords into a single draw call.
function framework() {
  const box = new BoxGeometry(),
    vertices = [],
    colours = [],
    indices = [];
  const axis = new Vector3(0, 1, 0),
    point = new Vector3(),
    q = new Quaternion();
  function beam(from, to, width, depth, hex) {
    const a = new Vector3(...from),
      b = new Vector3(...to);
    const scale = new Vector3(width, b.distanceTo(a), depth);
    q.setFromUnitVectors(axis, point.subVectors(b, a).normalize());
    a.lerp(b, 0.5);
    const offset = vertices.length / 3,
      c = new Color(hex);
    for (let i = 0; i < box.attributes.position.count; i++) {
      point
        .fromBufferAttribute(box.attributes.position, i)
        .multiply(scale)
        .applyQuaternion(q)
        .add(a);
      vertices.push(point.x, point.y, point.z);
      colours.push(c.r, c.g, c.b);
    }
    for (const n of box.index.array) indices.push(n + offset);
  }
  return { beam, finish: () => geometry(vertices, indices, 'color', colours, 3) };
}

function wingMeshes(width, length, gap, lab, materials) {
  const structure = framework(),
    beam = structure.beam;
  const alloy = 0xc3b9a9,
    dark = 0x635954,
    copper = 0xa96437;
  const half = width / 2,
    inner = gap / 2;
  const vertices = [],
    uv = [],
    indices = [];
  // Per wing, 92 lab or 48 core panels, split across two blankets.
  const folds = lab ? 46 : 24;
  // The experimental wings have an intermediate deployment beam near
  // the outer quarter. It sits between folds, not over the cells.
  const divider = lab ? folds - 11 : -1;
  const y = (j) => 0.39 + (j * (length - 0.78 - (lab ? 0.31 : 0))) / folds;
  const cross = (at, w, d, c) => beam([-half, at, 0], [half, at, 0], w, d, c);
  for (const at of [0.09, length - 0.09]) {
    cross(at, 0.16, 0.21, alloy);
    for (const sign of [-1, 1])
      beam([sign * inner, at, 0.112], [sign * (half - 0.04), at, 0.112], 0.12, 0.021, copper);
  }
  if (lab) cross(y(divider) + 0.155, 0.31, 0.17, 0xa7a5ac);

  // Two-sided folds share a physical surface. Opposite winding, with
  // backface culling, avoids depth fighting even at grazing angles.
  for (const [x0, x1] of [
    [-half + 0.026, -inner],
    [inner, half - 0.026],
  ]) {
    for (const x of [x0, x1]) beam([x, 0.16, 0], [x, length - 0.16, 0], 0.023, 0.025, copper);
    // Amber end tabs, silver bus connectors and intermittent hold-down fittings.
    for (const end of [0, 1]) {
      const yy = (t) => (end ? length - t : t);
      beam([x0, yy(0.28), 0], [x1, yy(0.28), 0], 0.22, 0.009, 0x945331);
      for (let k = 0; k < 4; k++) {
        const x = x0 + (0.05 + 0.3 * k) * (x1 - x0);
        beam([x, yy(0.028), 0], [x, yy(0.153), 0], 0.066, 0.269, alloy);
        beam([x, yy(0.158), 0], [x, yy(0.32), 0], 0.023, 0.015, 0xbd8754);
      }
    }
    for (let j = 0; j < folds; j++) {
      const extra = lab && j >= divider ? 0.31 : 0;
      const y0 = y(j) + extra,
        y1 = y(j + 1) + extra;
      const z = j % 2 ? -0.003 : 0.003;
      for (let s = 0; s < 2; s++) {
        const n = vertices.length / 3;
        vertices.push(x0, y0, z, x1, y0, z, x1, y1, -z, x0, y1, -z);
        const lo = s * 0.5 + 0.009,
          hi = lo + 0.482;
        uv.push(0, lo, 1, lo, 1, hi, 0, hi);
        for (const k of s ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) indices.push(n + k);
      }
    }
  }
  // Open lattice between the two blankets, with a narrow harness.
  const corners = [
    [-0.16, -0.14],
    [0.16, -0.14],
    [0.16, 0.14],
    [-0.16, 0.14],
  ];
  const bays = Math.round(length / 0.52);
  const at = (k, j) => [corners[k % 4][0], 0.09 + (j * (length - 0.18)) / bays, corners[k % 4][1]];
  for (let k = 0; k < 4; k++) {
    beam(at(k, 0), at(k, bays), 0.03, 0.03, alloy);
    for (let j = 0; j < bays; j++) {
      beam(at(k, j), at(k + 1, j), 0.02, 0.02, alloy);
      beam(at(k, j), at(k + 1, j + 1), 0.013, 0.013, dark);
      beam(at(k, j + 1), at(k + 1, j), 0.009, 0.009, alloy);
    }
  }
  beam([0, 0.09, -0.11], [0, length - 0.09, -0.11], 0.075, 0.03, 0x866452);
  return [
    new Mesh(geometry(vertices, indices, 'uv', uv, 2), materials.sheet),
    new Mesh(structure.finish(), materials.mast),
  ];
}

// Preserve the print GLB and its conservative collision and solar sampling
// meshes. Only their materials are hidden, never a shared hull material.
export function installFlexibleWings(model) {
  let materials;
  const hidden = new Map(),
    designs = new Map();
  for (const type of ['TH', 'WT', 'MT'])
    for (const side of ['L', 'R']) {
      const pivot = model.getObjectByName('pitch_' + type + '_' + side);
      if (!pivot || pivot.userData.flexibleWing) continue;
      const lab = type !== 'TH';
      const parts = [];
      pivot.traverse((o) => {
        if (o.isMesh) parts.push(o);
      });
      const find = (name) => parts.find((o) => o.material?.name === name);
      const cells = find(lab ? 'WT01_solar_blue' : 'Solar_blue_display_only');
      const frame = find(lab ? 'WT01_wing_edge' : 'Structural_silver');
      const spar = lab && find('Lab_charcoal');
      if (!frame || !cells || (lab && !spar)) continue;
      materials ??= {
        sheet: new MeshStandardMaterial({
          name: 'CSS_flexible_blanket',
          map: blanketMap(),
          roughness: 0.53,
          metalness: 0.21,
        }),
        mast: new MeshStandardMaterial({
          name: 'CSS_deployment_mast',
          vertexColors: true,
          roughness: 0.64,
          metalness: 0.26,
        }),
      };
      const g = frame.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const { min, max } = g.boundingBox;
      for (const part of [cells, frame, spar].filter(Boolean)) {
        if (!hidden.has(part.material)) {
          const proxy = part.material.clone();
          proxy.visible = false;
          hidden.set(part.material, proxy);
        }
        part.material = hidden.get(part.material);
      }
      const width = (max.x - min.x) / units,
        length = (max.y - min.y) / units;
      const key = [lab, width.toFixed(4), length.toFixed(4)].join(':');
      if (!designs.has(key))
        designs.set(key, wingMeshes(width, length, lab ? 1 : 0.85, lab, materials));
      for (const template of designs.get(key)) {
        const mesh = template.clone();
        mesh.scale.setScalar(units);
        mesh.rotation.z = side === 'L' ? Math.PI : 0;
        mesh.position.set((max.x + min.x) / 2, side === 'L' ? max.y : min.y, 0);
        mesh.userData.solarDisplay = true;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.name = type + '_' + side + '_' + mesh.material.name;
        frame.add(mesh);
      }
      pivot.userData.flexibleWing = true;
    }
}
