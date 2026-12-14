// Exterior fittings in the native station.glb frame (5 model units / metre).
// Only the render layer uses these meshes. Picking still uses the original
// handhold and hatch geometry. Surface details are dimensioned visually.
import * as THREE from 'three';
import { airlockPlatforms, mengtianDecks, resourceMounts } from './station-lab-platforms.js';

const { PI, sin, cos, ceil } = Math;
const rad = PI / 180;
const signs = [-1, 1];
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const polar = (x, a, r) => vec(x, r * cos(a * rad), r * sin(a * rad));
const circle = (r, a, z) => vec(r * cos(a * rad), r * sin(a * rad), z);
const unitBox = new THREE.BoxGeometry();
const axis = vec(0, 1, 0);
const long = vec(1, 0, 0);
const bolts = new Map();

// A local frame's +Z points out of the skin, +X along the vehicle.
// Batch directly into indexed buffers. There is no scene node per fastener.
function builder(kit) {
  const batches = new Map();
  let frame = new THREE.Matrix4();
  const p = vec(),
    n = vec(),
    normal = new THREE.Matrix3(),
    transform = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const append = (key, g, m) => {
    const mat = kit[key];
    if (!mat) throw new Error('Missing hull material ' + key);
    if (!batches.has(mat))
      batches.set(mat, { key, positions: [], normals: [], uv: [], indices: [] });
    const batch = batches.get(mat);
    const t = m ? transform.multiplyMatrices(frame, m) : frame;
    const offset = batch.positions.length / 3;
    normal.getNormalMatrix(t);
    const { position, normal: vn, uv } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(t);
      n.fromBufferAttribute(vn, i).applyNormalMatrix(normal);
      batch.positions.push(p.x, p.y, p.z);
      batch.normals.push(n.x, n.y, n.z);
      batch.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    }
    if (g.index) for (const i of g.index.array) batch.indices.push(i + offset);
    else for (let i = 0; i < position.count; i++) batch.indices.push(i + offset);
  };
  const at = (origin, rotation, draw) => {
    const old = frame;
    frame = old.clone().multiply(rotation.setPosition(origin));
    draw();
    frame = old;
  };
  const skin = (x, a, r, draw) =>
    at(polar(x, a, r), new THREE.Matrix4().makeRotationX(a * rad - PI / 2), draw);
  const rot = (x, y, z, a, draw) =>
    at(vec(x, y, z), new THREE.Matrix4().makeRotationZ(a * rad), draw);
  const box = (k, x, y, z, l, w, h) =>
    append(k, unitBox, new THREE.Matrix4().makeScale(l, w, h).setPosition(x, y, z));
  const rod = (k, a, b, r, sides = 8) => {
    if (!bolts.has(sides)) bolts.set(sides, new THREE.CylinderGeometry(1, 1, 1, sides));
    const d = b.clone().sub(a),
      len = d.length();
    if (len < 1e-5) return;
    quat.setFromUnitVectors(axis, d.normalize());
    append(
      k,
      bolts.get(sides),
      new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), quat, vec(r, len, r))
    );
  };
  const pin = (k, x, y, z, r, h = 0.06, sides = 6) =>
    rod(k, vec(x, y, z - h / 2), vec(x, y, z + h / 2), r, sides);
  const ring = (k, x, y, z, r, t, count = 36) =>
    append(
      k,
      new THREE.TorusGeometry(r, t, 6, count),
      new THREE.Matrix4().makeTranslation(x, y, z)
    );
  const cable = (k, points, r = 0.06) => {
    const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.36);
    append(k, new THREE.TubeGeometry(curve, 3 * (points.length - 1), r, 6, false));
  };
  const band = (k, x, r, w, h = 0.04) => {
    const path = [
      [r - h * 2, -w / 2],
      [r, -w / 2],
      [r, w / 2],
      [r - h * 2, w / 2],
    ].map(([a, b]) => new THREE.Vector2(a, b));
    append(
      k,
      new THREE.LatheGeometry(path, 96),
      new THREE.Matrix4().makeRotationZ(-PI / 2).setPosition(x, 0, 0)
    );
  };
  // A curved patch or emblem follows the actual radius, including on the
  // oblique surfaces. Positive local Y is towards the decreasing hull angle.
  const patch = (k, x, a, r, points) => {
    const positions = [],
      normals = [],
      uv = [];
    const xy = points.map(([u, v]) => {
      const t = a * rad - v / r;
      positions.push(x + u, r * cos(t), r * sin(t));
      normals.push(0, cos(t), sin(t));
      uv.push(u, v);
      return new THREE.Vector2(u, v);
    });
    const g = new THREE.BufferGeometry();
    for (const [key, array, stride] of [
      ['position', positions, 3],
      ['normal', normals, 3],
      ['uv', uv, 2],
    ])
      g.setAttribute(key, new THREE.Float32BufferAttribute(array, stride));
    g.setIndex(THREE.ShapeUtils.triangulateShape(xy, []).flat());
    append(k, g);
  };
  // Thin continuous insulation over the segmented, print-derived cone.
  const wrap = (x1, r1, x2, r2) => {
    const g = new THREE.CylinderGeometry(r2 + 0.039, r1 + 0.039, x2 - x1, 120, 1, true);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 6);
    append(
      'blanket',
      g,
      new THREE.Matrix4().makeRotationZ(-PI / 2).setPosition((x1 + x2) / 2, 0, 0)
    );
  };
  const turned = (key, profile) => {
    const path = profile.map(([r, z]) => new THREE.Vector2(r, z));
    append(key, new THREE.LatheGeometry(path, 40), new THREE.Matrix4().makeRotationX(PI / 2));
  };
  const finish = (type) => {
    const root = new THREE.Group();
    root.name = 'Orbital hull ' + type;
    for (const [material, { key, positions, normals, uv, indices }] of batches) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(indices);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, material);
      mesh.name = type + ' hull ' + key;
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
    }
    return root;
  };
  return {
    at,
    skin,
    rot,
    box,
    rod,
    pin,
    ring,
    cable,
    band,
    patch,
    wrap,
    turned,
    finish,
    stamp: append,
  };
}

function handrail(b, length, z = 0.62, foot = 0, color = 'gold') {
  const { box, rod, pin } = b;
  const l = length / 2 - 0.13;
  const sections = ceil(length / 4.7);
  rod(color, vec(-l, 0, z), vec(l, 0, z), 0.087, 10);
  for (let j = 0; j <= sections; j++) {
    const x = -l + (2 * l * j) / sections;
    box('edge', x, 0, foot + 0.03, 0.34, 0.42, 0.15);
    box('white', x, 0, foot + 0.12, 0.28, 0.33, 0.11);
    rod('aluminium', vec(x, 0, foot + 0.13), vec(x, 0, z), 0.074);
    rod('steel', vec(x - 0.126, 0, z), vec(x + 0.126, 0, z), 0.108);
    for (const s of signs) pin('steel', x, s * 0.126, foot + 0.18, 0.032, 0.04);
  }
}

function replaceReliefs(module, type, b) {
  module.updateWorldMatrix(true, true);
  const inv = module.matrixWorld.clone().invert();
  module.traverse((o) => {
    if (!o.isMesh) return;
    if (
      /^(WT_Airlock_source_visible_mount_pad|WT_V02_WINDWARD_PAYLOAD_|MT_Upper_fixed_internal_adapter|Upper_fold_lid_arc_CLOSED|WT_Resource_antenna_bowl|MT_V02_RESOURCE_DISH_SINGLE_SOLID)/.test(
        o.name
      ) ||
      o.name === 'MT_V02_forward_utility_shallow_socket' ||
      o.name === 'SZ_Orbital_lower_round_hatch_rim' ||
      o.name === 'WT_Working_white_cover_2_1_V24_mesh001_1' ||
      /^SZ_Orbital_sparse_attached_run/.test(o.name)
    ) {
      o.userData.printOnly = true;
      return;
    }
    if (/^(SZ_Forward_measurement|TZ_V27_DOCKING_SENSOR)_(main_|small_)/i.test(o.name)) {
      o.userData.printOnly = true;
      return;
    }
    if (
      type === 'TH' &&
      /^(TH_EVA_HATCH_FLARED_GUARD_|AFT_CORNER_OUTLET_\d+_aft_cup_|Thermal_seam_approx|Dish_feed|EVA_handhold_attached_relief)/i.test(
        o.name
      )
    ) {
      o.userData.printOnly = true;
      return;
    }
    if (
      !/^(Attached_handrail_relief|WT_EVA_adjacent_handhold|WT_V\d+_attached_handhold_relief|MT_V\d+_attached_handrail_web|SZ_Orbital_attached_short_handle_|TZ_short_attached_handrail_)/i.test(
        o.name
      )
    )
      return;
    const tr = inv.clone().multiply(o.matrixWorld);
    const pos = o.geometry.attributes.position,
      bounds = new THREE.Box3(),
      p = vec();
    for (let i = 0; i < pos.count; i++)
      bounds.expandByPoint(p.fromBufferAttribute(pos, i).applyMatrix4(tr));
    const c = bounds.getCenter(vec()),
      u = /^WT_EVA/i.test(o.name) ? axis : long;
    const w = vec(0, u === axis ? 0 : c.y, c.z).normalize();
    const v = w.clone().cross(u);
    let top = -Infinity,
      bottom = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const d = p.fromBufferAttribute(pos, i).applyMatrix4(tr).sub(c).dot(w);
      top = Math.max(top, d);
      bottom = Math.min(bottom, d);
    }
    o.userData.printOnly = true;
    b.at(c, new THREE.Matrix4().makeBasis(u, v, w), () =>
      handrail(b, bounds.getSize(vec()).dot(u), top - 0.087, bottom)
    );
  });
}

// National marking on a 30 × 20 grid. All four small stars point at
// the large one's centre. The Mengtian source already has its own flag.
function flag(b, x, a, r, width = 2.4) {
  const d = (cos(a * rad) > 0 ? -width : width) / 30;
  for (let j = 0; j < 10; j++) {
    const v = (2 * j - 10) * d;
    b.patch('red', x, a, r + 0.028, [
      [-15 * d, v],
      [15 * d, v],
      [15 * d, v + 2 * d],
      [-15 * d, v + 2 * d],
    ]);
  }
  for (const [u, v, size] of [
    [5, 5, 3],
    [10, 2, 1],
    [12, 4, 1],
    [12, 7, 1],
    [10, 9, 1],
  ]) {
    const theta = size === 3 ? PI / 2 : Math.atan2(v - 5, 5 - u);
    b.patch(
      'yellow',
      x,
      a,
      r + 0.045,
      Array.from({ length: 10 }, (_, i) => {
        const t = theta + (i * PI) / 5,
          distance = size * (i % 2 ? 0.382 : 1);
        return [(u - 15 + distance * cos(t)) * d, (10 - v + distance * sin(t)) * d];
      })
    );
  }
}

// Narrow rail seams and their mounting studs. Leave the faces of the
// broad white debris shields largely clear as in the 2023 flyaround.
function armour(b, xs, r, angles = [0, 90, 180, 270]) {
  const { skin, pin, box, band } = b;
  const x1 = xs[0],
    x2 = xs.at(-1);
  for (const x of xs) {
    band('edge', x, r + 0.025, 0.088, 0.23);
    if (x === x1 || x === x2) band('pale', x + (x === x1 ? 0.1 : -0.1), r + 0.053, 0.12);
  }
  for (const a of angles) {
    skin((x1 + x2) / 2, a, r, () => {
      box('edge', 0, 0, -0.16, x2 - x1, 0.22, 0.37);
      box('pale', 0, 0, 0.048, x2 - x1, 0.082, 0.037);
      for (const x of xs) box('aluminium', x - (x1 + x2) / 2, 0, 0.079, 0.26, 0.32, 0.062);
    });
    for (const s of signs)
      skin(0, a + s * 2.4, r, () => {
        for (let j = 1; j < xs.length; j++) {
          const n = ceil((xs[j] - xs[j - 1]) / 2.05);
          for (let i = 0; i <= n; i++)
            pin(
              'edge',
              xs[j - 1] + 0.3 + ((xs[j] - xs[j - 1] - 0.6) * i) / n,
              0,
              0.01,
              0.063,
              0.065
            );
        }
      });
    for (let j = 1; j <= 6; j++)
      skin(0, a + (90 * j) / 7, r, () => {
        for (const x of xs)
          for (const s of signs)
            if (x + s * 0.25 > x1 && x + s * 0.25 < x2)
              pin('edge', x + s * 0.25, 0, 0.01, 0.054, 0.065);
      });
  }
}

function aperture(b, r, z, count = 16) {
  const { ring, pin, rot, box } = b;
  ring('aluminium', 0, 0, z, r, 0.079, 56);
  ring('steel', 0, 0, z + 0.012, r - 0.23, 0.05, 56);
  for (let j = 0; j < count; j++)
    rot(0, 0, z, (360 * (j + 0.5)) / count, () => {
      pin('steel', r - 0.125, 0, 0.015, 0.068, 0.081);
      if (j % 4 === 0) box('white', r + 0.04, 0, 0.049, 0.34, 0.27, 0.135);
    });
}

function shoulder(b, x1, r1, x2, r2, angles, spacing = 0.155) {
  const { skin, cable, box } = b;
  const length = x2 - x1;
  for (const a of angles)
    skin(x1, a, r1, () => {
      for (const s of signs) {
        const pts = [0, 0.09, 0.25, 0.72, 0.91, 1].map((t, i) =>
          vec(
            length * t,
            (s * spacing) / 2 + (i === 2 ? 0.15 : 0),
            (r2 - r1) * t + [0, 0.15, 0.19, 0.19, 0.15, 0][i]
          )
        );
        cable(s < 0 ? 'cable' : 'aluminium', pts, spacing * 0.405);
      }
      for (const t of [0.34, 0.73]) {
        b.at(
          vec(length * t, t < 0.5 ? 0.12 : 0, (r2 - r1) * t + 0.1),
          new THREE.Matrix4().makeRotationY(-Math.atan2(r2 - r1, length)),
          () => {
            box('edge', 0, 0, 0, 0.23, spacing * 2.7, 0.33);
            box('white', 0, 0, 0.157, 0.14, spacing * 2.45, 0.06);
          }
        );
      }
    });
}

// Three-strut suspended feed and a thin rolled lip on the reflector.
// The model already provides the dish shell and its supporting pedestal.
function feed(b, x, z, r) {
  b.rot(x, 0, z, 0, () => {
    b.ring('edge', 0, 0, 0, r - 0.045, 0.052, 64);
    for (const a of [0, 120, 240]) {
      const foot = circle(r * 0.95, a, -0.06);
      b.rod('aluminium', foot, circle(0.14, a, r * 0.46), 0.055);
      b.pin('steel', foot.x, foot.y, -0.05, 0.109, 0.19);
    }
    b.pin('seal', 0, 0, r * 0.415, 0.228, 0.36, 20);
    b.pin('gold', 0, 0, r * 0.356, 0.235, 0.063, 20);
    b.pin('aluminium', 0, 0, r * 0.492, 0.19, 0.14, 20);
    b.pin('white', 0, 0, r * 0.525, 0.154, 0.084, 20);
  });
}

function housing(b, w, h, z = 0) {
  const { box, pin } = b;
  box('edge', 0, 0, z, w, h, 0.14);
  box('enamel', 0, 0, z + 0.116, w - 0.075, h - 0.075, 0.138);
  for (const sx of signs)
    for (const sy of signs)
      pin('steel', sx * (w / 2 - 0.145), sy * (h / 2 - 0.145), z + 0.18, 0.049, 0.04);
}

function camera(b) {
  const { box, pin, rot } = b;
  pin('aluminium', 0, 0, 0.13, 0.455, 0.43, 20);
  pin('seal', 0, 0, 0.35, 0.33, 0.14, 20);
  pin('enamel', 0, 0, 0.49, 0.39, 0.24, 20);
  for (const s of signs) box('white', 0, s * 0.323, 0.78, 0.36, 0.125, 0.65);
  b.at(vec(0, 0, 0.942), new THREE.Matrix4().makeRotationY(-1.29), () => {
    rot(0, 0, 0, 0, () => housing(b, 0.7, 0.6, -0.24));
    box('white', 0, 0, 0.04, 0.68, 0.5, 0.53);
    pin('edge', 0, 0, 0.33, 0.235, 0.18, 16);
    pin('seal', 0, 0, 0.44, 0.19, 0.11, 16);
    pin('glass', 0, 0, 0.499, 0.15, 0.02, 16);
  });
}

// The cloth returns at the edges, under its own folded hem. Wrinkles are
// actually displaced vertices so they also catch highlights in the white
// inspection view and remain visible in a silhouette with no UVs.
function tailored(
  b,
  x1,
  r1,
  x2,
  r2,
  pieces,
  material = 'blanket',
  depth = 0.063,
  phase = 0,
  opening = null
) {
  const m = Math.max(8, ceil((x2 - x1) * 2.2)),
    n = Math.max(13, ceil(228 / pieces));
  for (let panel = 0; panel < pieces; panel++) {
    const p = [],
      uv = [],
      idx = [];
    for (let i = 0; i <= m; i++)
      for (let j = 0; j <= n; j++) {
        const u = i / m,
          v = j / n,
          theta = phase + ((panel + v) * 360) / pieces;
        const s = panel * 2.781 + u * 1.346;
        const t = 2 * PI * v;
        const gather = (1 - u) ** 4 + u ** 4;
        const wrinkles =
          0.3 * sin(3 * t + s + sin(4 * u)) +
          0.21 * sin(6 * t + 2 * s + 0.8 * cos(9 * u)) +
          gather * 0.47 * sin(4 * t + 4 * s) +
          0.36 * cos((2 * u - 1) * 4 + s + sin(t));
        const seam = i === 0 || i === m || j === 0 || j === n;
        const z = (seam ? 0.007 : depth * (1.25 + wrinkles)) + r1 + (r2 - r1) * u;
        p.push(...polar(x1 + (x2 - x1) * u, theta, z).toArray());
        uv.push(2 * u, panel + v);
        if (i * j > 0) {
          const k = i * (n + 1) + j;
          idx.push(k - n - 2, k - n - 1, k, k, k - 1, k - n - 2);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    b.stamp(material, g);
    const a = phase + (panel * 360) / pieces;
    const seam = (u, v) =>
      b.rod('edge', polar(u, a, r1 + 0.026), polar(v, a, r2 + 0.026), 0.042, 6);
    if (opening !== null && Math.abs(a - 270) < 25) {
      const dx = Math.sqrt(2.45 ** 2 - (r1 * cos(a * rad)) ** 2);
      seam(x1, opening - dx);
      seam(opening + dx, x2);
    } else seam(x1, x2);
  }
}

// Short runs laid across the curved wall. The route is given as axial
// distance, hull angle and distance from the axis, in the module frame.
function loom(b, route, count, radius = 0.052) {
  for (let i = 0; i < count; i++) {
    const offset = (i - (count - 1) * 0.5) * radius * 2.04;
    const points = route.map(([x, a, r]) => polar(x, a + offset / (rad * r), r));
    b.cable(i === 0 ? 'cable' : 'white', points, radius);
  }
  for (const j of [1, route.length - 2]) {
    const [x, a, r] = route[j];
    b.skin(x, a, r, () => {
      b.box('aluminium', 0, 0, -0.055, 0.17, count * radius * 2.38, 0.245);
      b.box('pale', 0, 0, 0.071, 0.118, count * radius * 2.45, 0.036);
    });
  }
}

// The six gyro covers are not coaxial. Preserve the rotations, especially
// the near-transverse fourth head, from the measured model. Only the old
// coarse print collar is covered, leaving each dome and saddle intact.
function gyroFittings(module, b) {
  const { box, rod, pin, ring, rot, cable } = b;
  const inv = module.matrixWorld.clone().invert();
  module.traverse((o) => {
    if (!/^TH_CMG_\d+_HOUSING$/.test(o.name)) return;
    const local = inv.clone().multiply(o.matrixWorld);
    const a = new THREE.Vector3().setFromMatrixPosition(local);
    for (const m of o.children) if (/_HOUSING_[234]$/.test(m.name)) m.userData.printOnly = true;
    b.at(a, local, () => {
      b.turned('blanket', [
        [1.2, -1.15],
        [1.53, -1.006],
        [1.64, -0.91],
        [1.693, -0.69],
        [1.71, -0.35],
        [1.69, -0.09],
        [1.63, 0.135],
        [1.546, 0.205],
        [1.475, 0.205],
      ]);
      ring('edge', 0, 0, 0.17, 1.57, 0.061, 48);
      ring('white', 0, 0, -0.77, 1.69, 0.051, 48);
      for (let i = 0; i < 20; i++)
        rot(0, 0, 0.191, 9 + i * 18, () => {
          pin('blue', 1.552, 0, 0.024, 0.046, 0.072);
          if (i % 4 !== 0) return;
          // The fabric is clamped between the bent metal ears. The clamps
          // sit behind the equator of the pale ceramic dome.
          box('steel', 1.711, 0, -0.543, 0.098, 0.503, 0.24);
          box('aluminium', 1.775, 0, -0.543, 0.052, 0.43, 0.19);
          for (const s of signs) {
            rod('recessed', vec(1.73, s * 0.14, -0.547), vec(1.825, s * 0.14, -0.547), 0.057, 6);
            rod('pale', vec(1.628, s * 0.18, -0.716), vec(1.691, s * 0.18, -0.255), 0.034);
          }
        });
      rot(0, 0, 0, 115, () => {
        box('white', 1.729, 0, -0.535, 0.321, 0.72, 0.79);
        box('steel', 1.906, 0, -0.548, 0.065, 0.641, 0.644);
        box('pale', 1.966, 0, -0.548, 0.121, 0.474, 0.502);
        for (const s of signs) {
          rod('gold', vec(1.986, s * 0.18, -0.54), vec(1.986, s * 0.35, -0.54), 0.105);
          rod('recessed', vec(2, 0, -0.54), vec(2.052, 0, -0.54), 0.095);
        }
        for (const s of signs)
          cable(
            'cable',
            [
              vec(1.94, s * 0.249, -0.63),
              vec(1.984, s * 0.282, -0.86),
              vec(1.74, s * 0.35, -1.22),
              vec(1.076, s * 0.545, -1.53),
              vec(0.454, s * 0.664, -1.62),
            ],
            0.047
          );
      });
      for (const s of signs)
        cable(
          'pale',
          [
            vec(1.19, s * 1.04, -0.24),
            vec(1.43, s * 1.025, -0.319),
            vec(1.67, s * 0.83, -0.664),
            vec(1.525, s * 0.68, -1.085),
            vec(0.96, s * 0.54, -1.25),
          ],
          0.05
        );
    });
  });
}

// Recessed access panel, with a lip, two captive latches and a split
// piano hinge. Used only where a cover is resolved in the photography.
function service(b, x, a, r, w, h, inset = false) {
  b.skin(x, a, r, () => {
    const { box, pin, rod } = b;
    box('edge', 0, 0, -0.032, w, h, 0.265);
    box('pale', 0, 0, 0.125, w - 0.076, h - 0.07, 0.082);
    if (inset) {
      box('recessed', 0, 0, 0.175, w - 0.275, h - 0.274, 0.056);
      box('foil', 0.02, 0, 0.213, w - 0.353, h - 0.367, 0.047);
    } else box('enamel', 0, 0, 0.166, w - 0.17, h - 0.152, 0.079);
    for (const s of signs) {
      const i = s * (w / 2 - 0.212);
      box('steel', i, h / 2 - 0.124, 0.181, 0.196, 0.265, 0.121);
      pin('recessed', i, h / 2 - 0.097, 0.246, 0.054, 0.043);
      rod('steel', vec(i - 0.145, -h / 2, 0.14), vec(i + 0.145, -h / 2, 0.14), 0.075);
      pin('steel', i, -h / 2 + 0.184, 0.224, 0.041, 0.067);
    }
  });
}

function roundCover(b, x, a, r, size, glazed) {
  b.skin(x, a, r, () => {
    b.pin('edge', 0, 0, -0.02, size + 0.136, 0.319, 36);
    b.pin('pale', 0, 0, 0.169, size, 0.132, 36);
    b.pin(glazed ? 'glass' : 'foil', 0, 0, 0.229, size * 0.73, 0.049, 40);
    b.ring('steel', 0, 0, 0.241, size * 0.76, 0.053, 44);
    for (let i = 0; i < 12; i++) {
      const p = circle(size * 0.906, i * 30, 0.27);
      b.pin('recessed', p.x, p.y, p.z, 0.053, 0.066);
    }
  });
}

// On the core's small cylinder the folded wings used paired pin seats
// with collars and short tethers. Only the seats stay on the wall after
// deployment. The long bars visible on the exhibit move with the array.
function coreWall(b) {
  const { skin, box, pin, rod, ring, cable, rot } = b;
  for (const a of [0, 180]) {
    for (const s of signs) {
      for (const x of [10.49, 17.27, 24.34]) {
        skin(x, a + s * 18.6, 7.19, () => {
          b.turned('blanket', [
            [0.55, -0.25],
            [0.5, 0.04],
            [0.436, 0.18],
            [0.384, 0.48],
            [0.321, 0.81],
            [0.283, 0.87],
            [0.159, 0.89],
          ]);
          pin('steel', 0, 0, 0.926, 0.238, 0.22, 20);
          pin('aluminium', 0, 0, 1.09, 0.154, 0.32, 16);
          pin('seal', 0, 0, 1.247, 0.084, 0.032, 16);
          ring('pale', 0, 0, 0.955, 0.234, 0.042, 16);
          for (const side of signs) box('aluminium', 0, side * 0.252, 0.969, 0.158, 0.17, 0.145);
          cable(
            'cable',
            [
              vec(0, 0.268, 0.99),
              vec(0.274, 0.343, 0.91),
              vec(0.343, 0.485, 0.38),
              vec(0.296, 0.74, 0.26),
              vec(0.267, 1, 0.14),
            ],
            0.034
          );
        });
      }
      skin(17.34, a + s * 27.75, 7.339, () => {
        for (const x of [-5.78, 0.16, 6.112])
          rot(x, 0, 0, 0, () => handrail(b, 5.521, 0.518, -0.048));
      });
    }
    // Small tiled reflector on the sloping transition alongside the node.
    for (let i = 0; i < 5; i++) {
      const u = 0.082 + i * 0.189;
      for (let j = 0; j < 7; j++) {
        const r = 4.8 + 2.2 * u;
        skin(5.5 + u * 2, a + 14 + (j - 3) * 5.6, r, () => {
          b.at(vec(), new THREE.Matrix4().makeRotationY(-Math.atan(1.1)), () => {
            box('recessed', 0, 0, 0.027, 0.561, r * 0.098, 0.084);
            box('steel', 0, 0, 0.067, 0.519, r * 0.092, 0.059);
            box('aluminium', -0.229, 0, 0.11, 0.036, r * 0.09, 0.043);
          });
        });
      }
    }
    for (const s of signs) {
      for (const x of [13.25, 22])
        skin(x, a + s * 8.42, 7.04, () => {
          box('enamel', 0, 0, 0.045, 0.84, 0.368, 0.185);
          for (let j = -1; j <= 1; j++) pin('recessed', 0.186 * j, 0, 0.148, 0.056, 0.047);
        });
    }
  }

  // Tied multi-line looms skirt the bulkheads and run into the gyro
  // saddles. Stagger their turns to match the side view of the shoulder.
  tailored(b, 33, 7.052, 38, 10.55, 12, 'blanket', 0.074, 10);
  for (const [a, q] of [
    [0, 6],
    [44, 4],
    [55, -3],
    [80, -2],
    [107, 4],
    [141, -4],
    [179, 6],
    [219, 5],
    [318, -3],
  ]) {
    loom(
      b,
      [
        [31.43, a - q, 7.12],
        [32.7, a - q * 0.76, 7.46],
        [33.96, a, 7.98],
        [35.08, a + q * 0.55, 8.81],
        [36.66, a + q, 9.9],
        [37.8, a + 0.3 * q, 10.682],
        [38.28, a, 10.65],
      ],
      3
    );
  }
  for (const a of [3, 178]) {
    b.skin(35.98, a, 9.86, () => {
      b.at(vec(), new THREE.Matrix4().makeRotationY(-0.611), () => {
        box('steel', 0, 0, 0.127, 1.36, 1.43, 0.392);
        box('white', 0, 0, 0.357, 1.185, 1.28, 0.132);
        box('aluminium', 0, 0, 0.49, 0.686, 0.69, 0.244);
        pin('seal', 0, 0, 0.634, 0.161, 0.053, 4);
        for (const j of [0, 90, 180, 270])
          rot(0, 0, 0.54, j, () => {
            rod('gold', vec(0.243, 0, 0), vec(0.546, 0, 0), 0.184);
            rod('steel', vec(0.47, 0, 0), vec(0.562, 0, 0), 0.143);
            pin('steel', 0.501, 0.506, -0.097, 0.069, 0.071);
          });
      });
    });
  }
  for (const [x, a, r, w, h, closed] of [
    [41, 90, 10.7, 2.4, 1.65, true],
    [45.56, 89, 10.7, 2, 1.49, false],
    [46.46, 76, 11.02, 1.33, 1.485, true],
    [48.08, 104, 10.7, 1.83, 1.11, true],
    [56.45, 85, 10.7, 1.52, 1.29, true],
    [56.46, 96, 10.7, 1.48, 1.34, true],
    [59.19, 77, 10.7, 1.12, 1.93, false],
    [58.9, 102, 10.7, 1.57, 1.09, true],
    [51.99, 126, 10.7, 2.39, 1.07, false],
    [55.17, 224, 10.7, 2.35, 1.03, false],
  ])
    service(b, x, a, r, w, h, closed);
  roundCover(b, 51.86, 83.5, 10.7, 0.85, false);
  roundCover(b, 51.86, 102, 10.7, 0.85, false);
  // Service strip directly behind the node, on the crown of the cylinder.
  for (const [x, a, w, h] of [
    [11.8, 73, 1.47, 1.12],
    [14.69, 106, 1.805, 1.338],
    [18.2, 76, 1.18, 1.363],
    [29.2, 96, 1.37, 1.3],
  ]) {
    service(b, x, a, 7.345, w, h, true);
  }
  for (const a of [81, 103]) {
    loom(
      b,
      [
        [6.1, a + 3, 5.52],
        [7.24, a, 7.075],
        [8.8, a - 1, 7.33],
        [12.3, a + 3, 7.445],
        [16.56, a + 2, 7.474],
        [18.42, a, 7.17],
      ],
      2
    );
  }
  // Main debris panel butt straps and the screwed face of the aft ring.
  for (const x of [38.22, 49.53, 62.28])
    for (let i = 0; i < 32; i++) {
      if (i % 8 === 0) continue;
      skin(x, i * 11.25, 10.714, () => {
        box('edge', 0, 0, 0.049, 0.526, 0.188, 0.097);
        for (const s of signs) pin('steel', s * 0.166, 0, 0.118, 0.062, 0.082);
      });
    }
  for (let i = 0; i < 64; i++)
    skin(73.15, i * 5.625, 10.93, () => pin('steel', 0, 0, 0.031, 0.087, 0.119));
  for (const a of [86, 94, 174, 186, 266, 274, 354, 6]) {
    skin(69.5, a, 10.37, () => {
      pin('steel', 0, 0, 0.148, 0.455, 0.48, 12);
      pin('recessed', 0, 0, 0.411, 0.308, 0.114, 12);
      ring('aluminium', 0, 0, 0.454, 0.352, 0.043, 16);
    });
  }
}

// Exterior service panels and blanket-covered support equipment on the
// two laboratories. Their plate positions are intentionally asymmetric.
function labWall(b, wt) {
  const { box, skin, rod, pin, rot } = b;
  const bays = wt
    ? [
        [14.62, 134, 10.71, 2.51, 1.26, true],
        [15.42, 52, 10.78, 2.51, 1.23, false],
        [20.89, 60, 10.83, 1.3, 1.17, true],
        [27.35, 74, 10.72, 3.36, 1.46, false],
        [29.87, 64, 10.79, 2.11, 1.17, true],
        [32.16, 70, 10.72, 1.64, 1.54, true],
        [35.43, 82, 10.71, 1.29, 1.06, true],
        [37.98, 106, 10.71, 2.41, 1.854, false],
        [33.52, 145, 10.714, 2.68, 1.18, false],
        [27.18, 174, 10.73, 2.72, 1.28, true],
        [18.47, 217, 10.75, 1.83, 1.41, true],
        [20.46, 318, 10.74, 3.41, 1.845, false],
      ]
    : [
        [10.85, 110, 10.71, 2.51, 1.19, true],
        [13.25, 94, 10.72, 3.37, 3.12, true],
        [18.26, 99, 10.72, 1.51, 1.27, true],
        [21.71, 99, 10.72, 1.21, 1.16, true],
        [29.65, 103, 10.71, 4.03, 3.71, true],
        [28.66, 115, 10.72, 3.45, 1.23, true],
        [32.86, 73, 10.72, 3.363, 2.57, true],
        [37.82, 99, 10.72, 4.32, 1.85, true],
        [36.49, 128, 10.76, 2.451, 1.484, false],
        [24.22, 176, 10.72, 2.15, 0.971, false],
        [27.7, 241, 10.74, 1.38, 1.47, true],
        [17.9, 298, 10.71, 2.32, 1.26, false],
      ];
  for (const a of bays) service(b, ...a);
  if (wt) {
    roundCover(b, 38.25, 104, 10.889, 0.849, true);
    roundCover(b, 37.99, 70, 10.735, 0.838, true);
    tailored(b, 40.57, 10.35, 48.29, 7.081, 14, 'blanket', 0.087, 7.5);
  } else {
    roundCover(b, 13.25, 94, 10.947, 1.19, true);
    tailored(b, 61.62, 10.27, 64.91, 6.782, 13, 'blanket', 0.076);
  }

  const joins = wt ? [10.24, 20.24, 30.68, 40.18] : [7.74, 18.86, 30.31, 41.78];
  for (const x of joins)
    for (let i = 0; i < 40; i++) {
      if (i % 10 === 0) continue;
      skin(x, i * 9, 10.714, () => {
        box('aluminium', 0, 0, 0.01, 0.503, 0.178, 0.177);
        for (const s of signs) pin('recessed', s * 0.168, 0, 0.097, 0.058, 0.075);
      });
    }
  for (const angle of wt ? [34, 62, 111, 121, 163] : [24, 58, 130, 153]) {
    for (const x of [joins[1] - 4.35, joins[2] + 3.77])
      skin(x, angle, 10.716, () => handrail(b, 3.164, 0.398, 0, 'pale'));
  }
  // Flight shoulder behind the docking mechanism, facing the core.
  const slope = Math.atan2(6.05, 3.3);
  for (const [a, w, h] of [
    [7, 1.387, 1.16],
    [45, 1.998, 1.65],
    [83, 1.523, 1.523],
    [129, 1.453, 1.164],
    [184, 1.661, 1.285],
    [227, 1.782, 1.243],
    [267, 1.364, 1.74],
    [312, 1.308, 1.044],
  ]) {
    skin(4.8, a, 8.18, () => {
      b.at(vec(), new THREE.Matrix4().makeRotationY(-slope), () => {
        housing(b, w, h, 0.059);
        if (a === 45 || a === 267) {
          pin('steel', 0, 0, 0.339, 0.453, 0.282, 16);
          pin('recessed', 0, 0, 0.469, 0.348, 0.092, 16);
        } else {
          box('foil', 0, 0, 0.27, w * 0.75, h * 0.734, 0.153);
          for (const s of signs) box('steel', 0, s * 0.38 * h, 0.297, 0.536, 0.11, 0.17);
        }
      });
    });
  }
  const x0 = wt ? 61.018 : 65.03,
    x1 = wt ? 76.451 : 76.88;
  tailored(b, x0, 6.66, x1, 5.817, 14, 'blanket', 0.104, 11);
  tailored(b, x1 + 0.13, 5.76, 80.83, 3.584, 10, 'white', 0.058, 18);
  const dr = (5.8 - 6.65) / (x1 - x0);
  for (const a of wt ? [89, 145, 225, 322] : [84, 146, 233, 315]) {
    const x = (x0 + x1) * 0.5;
    const r = 6.65 + (x - x0) * dr;
    loom(
      b,
      [
        [x0 - 0.018, a - 1, 6.772],
        [x0 + 0.98, a - 4, 6.932],
        [x - 1.3, a - 4, r + 0.409],
        [x + 1, a - 1, r + 0.269],
        [x1 - 1, a + 1, 6.144],
        [x1 + 0.23, a + 4, 5.65],
      ],
      3
    );
    skin(x, a, r, () => {
      b.at(vec(), new THREE.Matrix4().makeRotationY(-Math.atan(dr)), () => {
        box('white', 0, 0, 0.029, 2.42, 1.039, 0.481);
        box('aluminium', 0, 0, 0.291, 2.18, 0.932, 0.103);
        for (const s of signs) {
          pin('recessed', s * 0.504, 0, 0.344, 0.297, 0.141, 12);
          pin('foil', s * 0.504, 0, 0.416, 0.195, 0.085, 12);
        }
        for (const s of signs) rot(1.48 * s, 0.196, -0.044, 90, () => handrail(b, 1.63, 0.535));
      });
    });
  }
  for (const a of [14, 166, 194, 346]) {
    skin(78.88, a, 4.71, () => {
      b.at(vec(), new THREE.Matrix4().makeRotationY(0.517), () => {
        box('edge', 0, 0, 0.117, 2.82, 0.89, 0.236);
        for (const s of signs)
          rod('pale', vec(-1.317, s * 0.317, 0.219), vec(1.311, s * 0.317, 0.229), 0.092);
        for (let j = -2; j <= 2; j++) box('aluminium', j * 0.534, 0, 0.236, 0.441, 0.374, 0.089);
      });
    });
  }
}

// The blue mark and lettering sit on the actual cylinder. Keep the
// insignia separate from the weave so a GLB viewer can zoom into it.
function missionMark(b, x, a, r, scale = 1) {
  function decal(points) {
    b.patch(
      'blue',
      x,
      a,
      r + 0.058,
      points.map(([u, v]) => [scale * u, scale * v])
    );
  }
  for (const i of [-1, 1])
    for (const j of [0, 1]) {
      const u = i * 0.538 + 0.131 * j,
        v = 0.012 + j * 0.337;
      decal([
        [u - 0.24, v],
        [u + 0.133, v],
        [u + 0.247, v + 0.256],
        [u - 0.121, v + 0.256],
      ]);
    }
  decal([
    [-0.649, -0.811],
    [-0.124, 0.664],
    [-0.067, 0.719],
    [0.177, 0.715],
    [0.232, 0.644],
    [-0.017, -0.05],
    [-0.135, -0.215],
    [-0.123, -0.139],
    [-0.34, -0.491],
    [-0.241, -0.202],
    [-0.461, -0.579],
    [-0.435, -0.431],
  ]);
  const chars = [
    [
      [0.17, 0.225],
      [0.044, 0.225],
      [0, 0.186],
      [0, 0.051],
      [0.046, 0.014],
      [0.173, 0.014],
    ],
    [
      [0, 0.01],
      [0, 0.226],
      [0.105, 0.101],
      [0.209, 0.226],
      [0.209, 0.01],
    ],
    [
      [0.157, 0.223],
      [0.031, 0.223],
      [0.004, 0.193],
      [0.004, 0.149],
      [0.032, 0.123],
      [0.127, 0.123],
      [0.166, 0.084],
      [0.166, 0.042],
      [0.132, 0.009],
      [0, 0.009],
    ],
  ];
  chars.forEach((path, i) =>
    strokes(path, 0.041, (p) => decal(p.map(([x, y]) => [x + 0.244 * i - 0.03, y - 0.619])))
  );
}
function strokes(path, w, drawing) {
  for (let j = 1; j < path.length; j++) {
    const [x, y] = path[j - 1],
      [u, v] = path[j];
    const l = Math.hypot(u - x, v - y);
    const dx = ((u - x) * w * 0.5) / l,
      dy = ((v - y) * w * 0.5) / l;
    drawing([
      [x - dx + dy, y - dy - dx],
      [u + dx + dy, v + dy - dx],
      [u + dx - dy, v + dy + dx],
      [x - dx - dy, y - dy + dx],
    ]);
  }
}

function shipSkin(b, sz) {
  if (sz) {
    tailored(b, 3.385, 5.636, 13.26, 5.636, 12, 'blanket', 0.045, 14, szEntryX);
    for (const a of [8, 50, 131, 223, 307, 354]) {
      service(b, 4.166, a, 5.65, 1.116, 1.018, true);
      b.skin(12.48, a, 5.686, () => {
        b.box('aluminium', 0, 0, 0.065, 0.8, 0.74, 0.268);
        b.pin('steel', 0, 0, 0.265, 0.244, 0.215, 16);
        b.pin('recessed', 0, 0, 0.364, 0.156, 0.058, 12);
      });
    }
    for (const a of [33, 138, 211, 322]) {
      b.skin(29.91, a, 6.205, () => {
        b.box('white', 0, 0, 0.098, 1.344, 1.5, 0.48);
        for (const s of signs) {
          b.pin('aluminium', 0.16, s * 0.342, 0.482, 0.291, 0.372, 16);
          b.pin('recessed', 0.16, s * 0.342, 0.671, 0.204, 0.054, 16);
        }
      });
    }
    for (const x of [15.71, 26.54, 37.19, 41.44]) {
      const radius = x < 20 ? 3.898 : x < 30 ? 6.68 : x < 40 ? 6.329 : 6.921;
      for (let j = 0; j < 24; j++)
        b.skin(x, j * 15 + 7.5, radius, () => b.pin('steel', 0, 0, 0.032, 0.069, 0.107));
    }
  } else {
    tailored(b, 32.235, 8.38, 36.94, 7.081, 15, 'foil', 0.055, 9);
    for (const x of [6.624, 19.25, 20.038, 31.86])
      for (let i = 0; i < 32; i++) {
        b.skin(x, i * 11.25 + 5.62, 8.602, () => {
          b.box('aluminium', 0, 0, 0.021, 0.343, 0.151, 0.136);
          b.pin('steel', 0, 0, 0.109, 0.058, 0.074);
        });
      }
    for (const [x, a, w, h] of [
      [9.44, 71, 1.5, 1.24],
      [18.051, 164, 1.138, 1.263],
      [27.16, 29, 1.42, 0.962],
      [29.47, 146, 1.61, 1.242],
      [23.67, 218, 2.08, 1.36],
    ])
      service(b, x, a, 8.625, w, h, false);
    for (const a of [45, 109, 203, 314]) {
      loom(
        b,
        [
          [31.94, a, 8.59],
          [32.74, a - 2, 8.527],
          [34.3, a - 6, 8.091],
          [36.85, a - 4, 7.27],
          [38.36, a, 7.058],
        ],
        3
      );
    }
    for (const a of [74, 126, 219, 310]) {
      service(b, 40.88, a, 7.098, 2.03, 1.64, true);
      service(b, 49.78, a, 7.098, 2.81, 1.572, false);
    }
  }
}

function tianhe(b) {
  nodeGores(b);
  const { skin, box, pin, rot, ring, rod, cable, band } = b;
  // Keep the entire door volume inside the opening unobstructed so the
  // original hatch state and EVA picking geometry can continue to move.
  aperture(b, 2.63, 6.23, 20);
  for (const [z, r, t] of [
    [5.83, 2.81, 0.074],
    [6.59, 3.03, 0.064],
    [7.708, 3.34, 0.098],
  ])
    ring('aluminium', 0, 0, z, r, t, 72);
  for (const a of [-8, 8, 55, 112, 171, 189, 246, 302])
    rot(0, 0, 0, a, () => {
      box('edge', 2.735, 0, 5.53, 0.42, 0.32, 0.24);
      rod('white', vec(2.72, 0, 5.55), vec(3.34, 0, 7.71), 0.093);
      for (const [r, z] of [
        [2.81, 5.83],
        [3.03, 6.59],
        [3.34, 7.71],
      ])
        rod('steel', vec(r, -0.14, z), vec(r, 0.14, z), 0.116);
      for (const s of signs) pin('steel', 2.835, s * 0.096, 5.669, 0.047, 0.087);
    });
  for (const s of signs) {
    rot(0, s * 3.15, 5.46, 0, () => handrail(b, 3.4, 0.34, 0, 'aluminium'));
    // Harnesses follow the curved saddle between the node and the
    // pressurised cylinder. No run crosses a mating face.
    for (const d of [-0.1, 0.1])
      cable(
        d < 0 ? 'steel' : 'blanket',
        [
          vec(-3.3, s * 3.14, 4.73 + d),
          vec(-2.5, s * 3.58, 5.24 + d),
          vec(-0.1, s * 3.91, 5.53 + d),
          vec(2, s * 3.78, 5.25 + d),
          vec(3.83, s * 3.56, 4.35 + d),
          vec(4.92, s * 3.25, 3.5 + d),
          vec(5.52, s * 3.36, 3.55 + d),
          vec(7.19, s * 4.91, 4.99 + d),
          vec(8, s * 5.04, 5.07 + d),
          vec(8.56, s * 5.16, 5.05 + d),
        ],
        0.083
      );
    for (const x of [-2.25, 1.48]) box('aluminium', x, s * 3.76, 5.255, 0.23, 0.48, 0.48);
  }
  rot(3.68, 0.29, 5.425, 145, () => camera(b));
  band('aluminium', 7.5, 7.13, 0.24, 0.22);
  band('seal', 7.5, 7.14, 0.056);
  band('pale', 18.61, 7.063, 0.11);
  band('edge', 32.64, 7.064, 0.15);
  feed(b, 23, 9.485, 3);
  for (const a of [0, 180]) {
    for (const x of [13.25, 22])
      skin(x, a, 7.38, () => {
        ring('steel', 0, 0, 0.013, 1.15, 0.041);
        ring('aluminium', 0, 0, 0.021, 0.833, 0.063);
        for (let i = 0; i < 12; i++) {
          const p = circle(0.988, 15 + 30 * i, 0);
          pin('steel', p.x, p.y, 0.016, 0.05, 0.081);
        }
        for (const s of signs) box('white', 0.99, s * 0.66, 0.033, 0.29, 0.21, 0.14);
      });
    for (const s of signs) {
      const angle = a + s * 15;
      skin(0, angle, 7.04, () => {
        for (const [l, h] of [
          [8.21, 18.45],
          [18.74, 26.86],
          [29.37, 32.78],
        ]) {
          cable(
            'aluminium',
            [
              vec(l, 0, -0.08),
              vec(l + 0.26, 0, 0.114),
              vec((l + h) / 2, 0.077, 0.117),
              vec(h - 0.25, 0, 0.114),
              vec(h, 0, -0.08),
            ],
            0.067
          );
          for (let x = l + 0.56; x < h - 0.3; x += 2.45)
            box('pale', x, 0.039, 0.06, 0.14, 0.25, 0.29);
        }
      });
    }
  }
  for (const a of [23, 73, 107, 157, 203, 253, 287, 337]) {
    skin(0, a, 7.35, () => {
      for (const [l, h] of [
        [8.34, 18.16],
        [19.06, 31.45],
      ]) {
        box('pale', (l + h) / 2, 0, 0, h - l, 0.089, 0.055);
        for (let x = l + 0.275; x < h; x += 1.87) pin('edge', x, 0, 0.028, 0.066, 0.062);
      }
    });
  }
  for (const a of [88, 268]) {
    skin(13, a, 7, () => handrail(b, 4.15, 0.56, 0, 'aluminium'));
  }
  coreWall(b);
  shoulder(b, 33, 7, 38, 10.5, [18, 72, 108, 162, 198, 252, 288, 342]);
  armour(b, [38, 49.5, 62.5], 10.7);
  flag(b, 53.2, 151, 10.7);
  missionMark(b, 55.637, 151, 10.7);
  // Raised paired inspection covers above the shoulder transition.
  for (const a of [24.5, 155.5, 204.5, 335.5])
    for (const x of [43.5, 47]) {
      skin(x, a, 11.18, () => {
        for (const s of signs) {
          box('aluminium', 0, s * 0.676, 0, 1.95, 0.078, 0.16);
          for (const t of signs) pin('steel', t * 1.084, s * 0.62, 0.006, 0.062, 0.17);
        }
      });
    }
  for (const a of [70, 110])
    skin(56, a, 11.2, () => {
      for (const s of signs) box('steel', 0, s * 0.59, -0.03, 1.7, 0.08, 0.17);
    });
  band('pale', 62.7, 10.47, 0.16, 0.12);
  band('steel', 72.79, 10.51, 0.16, 0.12);
  for (const a of [0, 90, 180, 270]) {
    skin(0, a, 10.35, () => {
      for (const s of signs) {
        const y = s * 0.135;
        cable(
          s < 0 ? 'steel' : 'blanket',
          [
            vec(62.58, y, 0.32),
            vec(63.21, y, 0.2),
            vec(66, y, 0.172),
            vec(71, y, 0.155),
            vec(72.85, y, 0.24),
          ],
          0.1
        );
        for (const x of [63.51, 65.96, 68.48, 71.38]) box('pale', x, y, 0.112, 0.164, 0.28, 0.382);
        rot(67.75, s * 2.33, -0.31, 0, () => housing(b, 2.6, 1.43));
      }
    });
  }
}

// Common exterior payload attachment. A plated interface and four latches
// surround the insulated centre. Some seats have flush protective covers.
function wentian(b) {
  const { skin, rot, box, pin, ring } = b;
  flag(b, 36.83, 133.6, 10.7, 2.737);
  missionMark(b, 39.22, 133.6, 10.7, 1.082);
  skin(26.2, 0, 11.1, () => aperture(b, 1.41, 0, 12));
  shoulder(b, 40.51, 10.35, 48.4, 7, [9, 81, 99, 171, 189, 261, 279, 351]);
  skin(54.7, 270, 7, () => {
    aperture(b, 3.079, 0.543, 24);
    ring('white', 0, 0, 0.502, 3.2, 0.092, 64);
    for (const s of signs) {
      rot(0, s * 4.1, 0, 0, () => handrail(b, 4.56, 0.54));
      for (const t of signs) {
        rot(s * 4.62, t * 4.9, 0.016, 0, () => housing(b, 2.03, 1.62));
        rot(s * 2.46, t * 2.46, 0, s * t * 45, () => {
          box('edge', 0, 0, 0.19, 0.539, 0.58, 0.57);
          pin('aluminium', 0, 0, 0.514, 0.139, 0.094);
        });
      }
    }
    rot(-4.87, -5.15, 0.248, 0, () => camera(b));
  });
  airlockPlatforms(b);
  skin(54.7, 180, 7, () => {
    for (const s of signs) {
      for (const t of signs) {
        rot(2.839 * s, 3.06 * t, 0.015, 0, () => housing(b, 5.46, 5.87));
        for (let j = -2; j <= 2; j++)
          box('pale', 2.839 * s, 3.06 * t + j, 0.195, 4.93, 0.082, 0.047);
      }
      rot(0, s * 6.39, 0, 0, () => handrail(b, 10, 0.533, 0, 'aluminium'));
    }
  });
  labReflector(b, true);
}

function mengtian(b) {
  const { skin, rot, box, pin, rod, cable, ring } = b;
  skin(52, 180, 9.05, () => {
    for (const s of signs) {
      box('steel', s * 2.885, 0, 0.015, 0.079, 5.8, 0.09);
      box('steel', 0, s * 2.885, 0.015, 5.8, 0.079, 0.09);
      box('pale', 0, s * 3.25, 0.057, 6.21, 0.174, 0.156);
      for (let i = -2; i <= 2; i++) {
        pin('steel', 1.26 * i, s * 3.251, 0.15, 0.073, 0.083);
        pin('steel', s * 3.251, 1.26 * i, 0.039, 0.069, 0.138);
      }
      for (const t of signs)
        rot(s * 2.53, t * 2.37, 0, 0, () => {
          box('edge', 0, 0, 0.078, 0.511, 0.84, 0.181);
          rod('aluminium', vec(0, -0.292, 0.208), vec(0, 0.292, 0.208), 0.13);
          for (const side of signs) pin('steel', 0, side * 0.31, 0.172, 0.077, 0.217);
        });
      rot(s * 4.22, 0, -0.556, 90, () => handrail(b, 6.351, 0.661, 0, 'aluminium'));
    }
  });
  mengtianDecks(b);
  skin(52, 270, 7.86, () => ring('aluminium', 0, 0, 0, 0.732, 0.047));
  // The deployed arc plates are concave. Leave the two folding edges
  // free and put the supports on their central stiffener and hinge axis.
  for (const side of signs)
    skin(52, side * 90, 0, () => {
      rod('aluminium', vec(-6.32, -side * 5.28, 9.36), vec(6.32, -side * 5.28, 9.36), 0.163);
      for (const s of signs) {
        rot(s * 6.331, -side * 5.28, 9.31, 0, () => {
          rod('steel', vec(-0.402, 0, 0), vec(0.402, 0, 0), 0.321, 16);
          rod('white', vec(-0.235, 0, 0), vec(0.235, 0, 0), 0.359, 16);
        });
        cable(
          'cable',
          [
            vec(s * 6.33, -side * 3.7, 7.113),
            vec(s * 6.557, -side * 4.28, 8.629),
            vec(s * 6.736, -side * 5.316, 9.048),
            vec(s * 6.04, -side * 5.32, 9.548),
          ],
          0.092
        );
      }
    });
  for (const a of [0, 22, -22])
    skin(52, a, 10.35, () => {
      for (const s of signs) rot(s * 2.96, 0, -0.061, 0, () => housing(b, 5.53, 2.465));
    });
  shoulder(b, 61.5, 10.35, 65, 6.65, [0, 30, 110, 157, 205, 255, 330]);
  labReflector(b, false);
}

// Side members remain on the tapered bay after the two array boxes move
// away. Model the outlined rails and their three projecting seats only.
// CMS fly-around (2023-10-30), compared with Wang et al. Figs. 3 and 4.
// Their exact fastening and release mechanisms cannot be read from these views.
function resourceFrames(b, wt) {
  const { box, rod, skin, pin, cable } = b;
  const x0 = wt ? 64.48 : 65.46,
    x1 = 76.24;
  const length = x1 - x0;
  const slope = wt ? 0.128 : 0.151;
  const tilt = new THREE.Matrix4().makeRotationY(Math.atan(slope));
  for (const s of signs) {
    skin(x0, s === 1 ? 0 : 180, 7.524, () => {
      b.at(vec(), tilt, () => {
        for (const h of signs) {
          const y = h * 2.85;
          // Two separate raised edges. An air gap is visible through the braces.
          box('edge', length / 2, y, 0, length + 0.49, 0.63, 0.24);
          box('blanket', length / 2, y, 0.171, length + 0.54, 0.55, 0.165);
          for (const side of signs) {
            box('pale', length / 2, y + side * 0.28, 0.216, length + 0.61, 0.085, 0.139);
            rod(
              'aluminium',
              vec(0.27, y + side * 0.215, -0.059),
              vec(length / 2, y + side * 0.215, -1.381),
              0.119
            );
          }
          for (const x of [0, length * 0.486, length]) {
            const inset = 1.81 - 0.056 * x;
            box('steel', x, y, -inset, 0.861, 0.861, 0.32);
            box('white', x, y, -inset + 0.18, 0.694, 0.745, 0.213);
            for (const d of signs) {
              rod('pale', vec(x, y + 0.238 * d, -inset), vec(x, y + 0.158 * d, -0.06), 0.134);
              if (x + d * 2 > 0 && x + d * 2 < length)
                rod('white', vec(x, y, -inset + 0.12), vec(x + 2 * d, y, -0.105), 0.095);
            }
            box('aluminium', x, y, 0.126, 0.598, 0.842, 0.534);
            box('blanket', x, y, 0.436, 0.41, 0.629, 0.159);
            pin('steel', x, y, 0.643, 0.207, 0.293, 12);
            pin('white', x, y, 1.06, 0.132, 0.647, 12);
            pin('aluminium', x, y, 1.474, 0.196, 0.191, 12);
            pin('recessed', x, y, 1.574, 0.113, 0.017, 12);
          }
        }
        for (const x of [0, length * 0.486, length]) {
          rod('aluminium', vec(x, -2.8, 0.008), vec(x, 2.8, 0.008), 0.131);
          for (const h of signs)
            rod('edge', vec(x, h * 2.38, -0.017), vec(x, h * 1.386, -1.163), 0.117);
        }
        cable(
          'white',
          [
            vec(0.1, -2.71, 0.12),
            vec(1.1, -1.94, 0.06),
            vec(length * 0.49, -1.835, 0.201),
            vec(length * 0.93, -2.1, 0.109),
            vec(length, -2.594, 0.17),
          ],
          0.127
        );
      });
    });
  }
  // Follow the service harness on the opposite side of the reflector.
  const front = wt ? 62.87 : 65.59;
  loom(
    b,
    [
      [front, 106, 6.57],
      [front + 0.31, 107, 6.954],
      [front + 1.31, 124, 7.021],
      [front + 3.21, 128, 6.898],
      [73.83, 128, 6.761],
      [75.34, 122, 6.61],
      [76.61, 124, 5.61],
    ],
    4,
    0.075
  );
  const x = wt ? 66.87 : 69.81;
  skin(x, 116, 6.343, () => {
    housing(b, 3.72, 2.54, 0.005);
    box('foil', 0, 0, 0.31, 3.525, 2.429, 0.37);
    for (const h of signs) {
      box('pale', 1.127 * h, 0, 0.506, 0.14, 2.529, 0.224);
      for (const j of signs) pin('steel', 1.127 * h, j * 0.84, 0.634, 0.082, 0.054);
    }
    cable(
      'cable',
      [vec(0, 0.81, 0.5), vec(0, 1.52, 0.757), vec(1.492, 1.864, 0.517), vec(2.18, 1.74, -0.667)],
      0.123
    );
  });
  // The upper shoulder carries a short bundle between adjacent attachment points.
  loom(
    b,
    [
      [75.46, 75, 5.853],
      [75.939, 75, 6.214],
      [76.79, 79, 6.062],
      [77.221, 92, 5.879],
      [78.26, 104, 5.303],
      [79.708, 108, 4.65],
      [80.449, 97, 3.626],
    ],
    3,
    0.092
  );
}

function laboratory(b, type) {
  const { band, skin, box, rot, pin } = b;
  const wt = type === 'WT',
    start = wt ? 61 : 65,
    end = wt ? 76.5 : 76.9;
  const xs = wt ? [10, 20.25, 30.65, 40.5] : [7.5, 18.85, 30.3, 42];
  armour(b, xs, 10.7);
  // Visible rim on the laboratory shoulder, behind the docking hardware.
  b.wrap(2.7, 4.3, 6, 10.35);
  band('edge', 6.093, 10.39, 0.175, 0.162);
  band('pale', 6.31, 10.42, 0.164, 0.101);
  shoulder(b, 2.898, 4.68, 6.012, 10.35, [26, 64, 116, 154, 206, 244, 296, 334], 0.145);
  for (let i = 0; i < 24; i++)
    skin(6.68, i * 15, 10.35, () => {
      box('pale', 0, 0, 0.058, 0.515, 0.298, 0.162);
      pin('steel', 0, 0, 0.157, 0.068, 0.072);
    });
  // Equipment fasteners, paired lift points and guarded cable runs.
  for (const a of [86, 274])
    skin(0, a, 10.7, () => {
      for (let j = 1; j < xs.length; j++) {
        const left = xs[j - 1] + 0.66,
          right = xs[j] - 0.66;
        b.cable(
          'aluminium',
          [
            vec(left, 0, -0.03),
            vec(left + 0.34, 0, 0.108),
            vec(right - 0.34, 0.072, 0.108),
            vec(right, 0.072, -0.03),
          ],
          0.066
        );
        for (let x = left + 0.83; x < right; x += 2.24)
          box('white', x, 0.035, 0.088, 0.195, 0.306, 0.265);
      }
    });
  for (const a of wt ? [140, 220] : [34, 326]) {
    for (const x of [xs[1], xs[2]])
      skin(x, a, 10.7, () => rot(0, 0, 0, 90, () => handrail(b, 2.53, 0.541, 0, 'aluminium')));
  }
  if (wt) wentian(b);
  else mengtian(b);
  band('aluminium', start + 0.22, 6.705, 0.176, 0.122);
  band('edge', end - 0.18, 5.882, 0.245, 0.125);
  band('pale', end + 0.025, 5.864, 0.165, 0.135);
  const mid = (start + end) / 2;
  band('pale', mid, 6.281, 0.146, 0.119);
  for (const a of [28, 66, 117, 152, 207, 242, 299, 332]) {
    shoulder(b, start + 0.1, 6.65, end - 0.21, 5.826, [a], 0.115);
  }
  resourceMounts(b, wt);
  resourceFrames(b, wt);
  shoulder(b, end + 0.15, 5.76, 80.86, 3.58, [0, 90, 180, 270]);
}

// Visiting vehicles retain their own printed envelope and wing bearings.
// Closed crew entrance on the orbital module's -Z side. The external
// cover is visible on SZ-12 ground photos. Match the original envelope,
// not the diameter of the transfer tunnel or of an earlier EVA hatch.
const szEntryX = 10.292;
function crewEntry(b) {
  b.skin(szEntryX, 270, 0, () => {
    const n = 96;
    // Each ring is measured in the door plane. The skirt follows the
    // cylindrical hull, then blends into the flatter, padded door face.
    function surface(material, rows, centre = false) {
      const p = [],
        uv = [],
        index = [];
      if (centre) {
        p.push(0, 0, 5.892);
        uv.push(0, 0);
      }
      for (const [j, [r, z, bow, gather = 0]] of rows.entries()) {
        const start = p.length / 3;
        for (let i = 0; i < n; i++) {
          const a = (2 * PI * i) / n,
            x = r * cos(a),
            y = r * sin(a);
          const drape =
            (sin(7 * x + 2 * y + sin(4 * y)) + 0.6 * cos(8 * y - 3 * x) + 0.36 * sin(17 * a)) *
            gather;
          p.push(x, y, z - bow * (5.63 - Math.sqrt(5.63 ** 2 - y ** 2)) + drape);
          uv.push(x * 0.5, y * 0.5);
          const c = start + i,
            d = start + ((i + 1) % n);
          if (j) index.push(c - n, c, d, c - n, d, d - n);
          else if (centre) index.push(0, c, d);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(index);
      g.computeVertexNormals();
      b.stamp(material, g);
    }
    const cover = [];
    for (let j = 1; j <= 18; j++) {
      const f = j / 18;
      cover.push([2.067 * f, 5.892 - 0.042 * f * f, 0.615, 0.011 * f]);
    }
    surface(
      'white',
      [...cover, [2.107, 5.862, 0.64, 0.009], [2.139, 5.849, 0.642], [2.166, 5.791, 0.69]],
      true
    );
    surface('edge', [
      [2.166, 5.791, 0.69],
      [2.18, 5.771, 0.69],
      [2.207, 5.771, 0.69],
      [2.225, 5.822, 0.689],
    ]);
    surface('blanket', [
      [2.225, 5.822, 0.689],
      [2.246, 5.88, 0.7],
      [2.32, 5.892, 0.75, 0.009],
      [2.406, 5.842, 0.84, 0.013],
      [2.46, 5.764, 0.93, 0.009],
      [2.502, 5.617, 1],
    ]);
  });
  // The external run passes forward of the cover and curves away
  // along one side. No ground handling fixtures on the flight model.
  loom(
    b,
    [
      [8.12, 226, 5.628],
      [7.66, 233, 5.886],
      [7.43, 249, 5.842],
      [7.4, 268, 5.841],
      [7.4, 290, 5.864],
      [7.69, 300, 5.862],
      [8.71, 302, 5.843],
      [12.52, 303, 5.805],
      [13.25, 305, 5.611],
    ],
    2,
    0.058
  );
  for (const a of [250, 273, 294])
    b.skin(7.415, a, 5.749, () => b.box('pale', 0, 0, 0.037, 0.378, 0.16, 0.301));
}

function shenzhou(b) {
  const { skin, box, pin, band, ring, cable } = b;
  crewEntry(b);
  skin(10.71, 90, 5.82, () => ring('aluminium', 0, 0, 0, 0.648, 0.057));
  for (const a of [0, 180])
    skin(21.44, a, 6.415, () => {
      const y = a === 0 ? 0.331 : -0.331;
      ring('edge', 0, y, 0, 0.936, 0.061);
      ring('aluminium', 0, y, 0.027, 0.817, 0.043);
      for (let j = 0; j < 12; j++) {
        const p = circle(0.935, j * 30, 0);
        pin('steel', p.x, p.y + y, 0.061, 0.049, 0.102);
      }
    });
  for (const a of [15, 65, 114, 171, 219, 324]) {
    skin(0, a, 5.625, () => {
      box('pale', 8.289, 0, 0.01, 10.33, 0.098, 0.062);
      for (let i = 0; i < 6; i++) pin('edge', 3.69 + i * 1.84, 0, 0.031, 0.055, 0.062);
    });
  }
  for (const a of [164, 346])
    skin(0, a, 5.625, () => {
      cable(
        'steel',
        [
          vec(3.61, 0, -0.055),
          vec(4.4, 0.31, 0.14),
          vec(10.6, 0.244, 0.119),
          vec(13.33, 0.02, 0.113),
          vec(14.18, 0, -0.551),
        ],
        0.091
      );
      for (const x of [4.52, 7.98, 11.1]) box('pale', x, 0.281, 0.09, 0.147, 0.301, 0.277);
    });
  for (const [x, r] of [
    [3.25, 5.7],
    [13.37, 5.718],
    [15.55, 3.943],
    [26.69, 6.69],
    [37.12, 6.322],
    [41.47, 6.939],
  ])
    band('edge', x, r, 0.119, 0.172);
  for (let i = 0; i < 12; i++)
    skin(0, i * 30 + 15, 6.25, () => {
      box('pale', 38.49, 0, 0.02, 2.64, 0.119, 0.081);
      for (const x of [37.38, 39.56]) pin('steel', x, 0, 0.061, 0.055, 0.084);
    });
}

function tianzhou(b) {
  b.wrap(2.7, 5.58, 5.8, 8.366);
  const { skin, box, pin, band, rot } = b;
  for (const x of [6.6, 19.24, 20.05, 32]) band('pale', x, 8.594, 0.121, 0.159);
  for (const a of [0, 90, 180, 270]) {
    for (const s of signs) {
      skin(0, a + s * 10.556, 8.592, () => {
        for (const [u, v] of [
          [6.86, 18.952],
          [20.29, 31.74],
        ]) {
          box('edge', (u + v) / 2, 0, 0, v - u, 0.087, 0.07);
          for (let j = 0; j < 7; j++) pin('steel', u + ((v - u) * j) / 6, 0, 0.04, 0.053, 0.07);
        }
      });
    }
    for (const delta of [27, 45, 63])
      skin(0, a + delta, 8.59, () => {
        for (const [u, v] of [
          [6.86, 18.952],
          [20.29, 31.74],
        ])
          box('pale', (u + v) / 2, 0, 0.01, v - u, 0.067, 0.073);
      });
  }
  // Transport covers do not establish markings on the flight blanket.
  shoulder(b, 32.08, 8.379, 37.02, 7, [0, 45, 135, 180, 225, 315]);
  for (const x of [37.41, 44.83, 52.19]) band('pale', x, 7.103, 0.156, 0.152);
  for (const a of [29, 61, 119, 151, 209, 241, 299, 331]) {
    skin(0, a, 7, () => {
      for (const x of [41.25, 48.666]) rot(x, 0, -0.04, 0, () => housing(b, 5.981, 1.637));
      box('edge', 44.82, 1.193, 0.05, 14.62, 0.161, 0.12);
    });
  }
}

function xuntian(b) {
  // The telescope optical axis is offset 0.8 m above the service platform.
  b.rot(0, 0, 4, 0, () => {
    for (const x of [54.2, 61.99, 69.99]) b.band('aluminium', x, 6.649, 0.15, 0.089);
    for (let i = 0; i < 12; i++)
      b.skin(0, i * 30 + 15, 6.6, () => {
        b.box('pale', 62.06, 0, 0.009, 15.86, 0.123, 0.068);
        for (const x of [54.65, 58.21, 61.71, 66.17, 69.56])
          b.pin('edge', x, 0, 0.04, 0.063, 0.073);
      });
  });
  for (const x of [9, 17, 23])
    for (const a of [50, 135, 226, 314]) {
      b.skin(x, a, 8.325, () =>
        b.rot(0, 0, 0, 90, () => handrail(b, 1.95, 0.44, -0.166, 'aluminium'))
      );
    }
}

export function buildHullDetails(module, type, kit) {
  const b = builder(kit);
  replaceReliefs(module, type, b);
  if (type === 'WT' || type === 'TH') movingHatch(module, type, kit);
  if (type === 'SZ' || type === 'TZ') opticalHead(b, type === 'TZ');
  switch (type) {
    case 'TH':
      gyroFittings(module, b);
      tianhe(b);
      break;
    case 'WT':
    case 'MT':
      laboratory(b, type);
      labWall(b, type === 'WT');
      if (type === 'MT') missionMark(b, 23.36, 153.15, 10.7);
      transferBeam(module, type, kit);
      break;
    case 'SZ':
      shenzhou(b);
      shipSkin(b, true);
      break;
    case 'TZ':
      tianzhou(b);
      shipSkin(b, false);
      break;
    case 'XT':
      xuntian(b);
      break;
  }
  if (['TH', 'WT', 'MT'].includes(type)) aftFittings(b, type);
  return b.finish(type);
}

// Hatch fittings travel with the existing hinged leaf. These children have
// no mass or separate colliders. The printed grip remains the EVA landmark.
function movingHatch(module, type, kit) {
  const core = type === 'TH';
  const grip = module.getObjectByName(core ? 'EVA_HATCH_handle_APPROX' : 'WT_EVA_handle');
  if (!grip) return;
  grip.userData.printOnly = true;
  const b = builder(kit);
  const { skin, pin, ring, box, rot, rod } = b;
  skin(core ? 0 : 54.7, core ? 90 : 270, core ? 6.15 : 7.26, () => {
    const r = core ? 2.12 : 2.412;
    ring('edge', 0, 0, 0.029, r, 0.066, 48);
    ring('pale', 0, 0, 0.03, r - 0.12, 0.038, 48);
    for (let j = 0; j < 12; j++) {
      rot(0, 0, 0, j * 30, () => {
        pin('steel', r - 0.24, 0, 0.027, 0.057, 0.063);
        if (j % 3 === 0) {
          box('pale', r - 0.28, 0, 0.046, 0.322, 0.419, 0.109);
          pin('steel', r - 0.25, 0, 0.103, 0.093, 0.093);
        }
      });
    }
    handrail(b, core ? 2.5 : 2.2, core ? 0.29 : 0.334, -0.043, 'aluminium');
    for (const s of signs) {
      box('edge', s * 0.68, 0, 0.015, 0.445, 0.778, 0.06);
      box('pale', s * 0.68, 0, 0.048, 0.352, 0.68, 0.035);
      rod('white', vec(s * 0.439, 0, 0.314), vec(s * 0.77, 0, 0.314), 0.105);
    }
    pin('edge', 0, 0.914, 0.045, 0.383, 0.118, 32);
    pin('enamel', 0, 0.914, 0.113, 0.298, 0.078, 32);
    pin('steel', 0, 0.914, 0.17, 0.178, 0.079, 8);
  });
  const detail = b.finish(type + ' hatch');
  detail.userData.realOnly = true;
  detail.traverse((o) => {
    o.userData.movingHatchDetail = true;
  });
  detail.applyMatrix4(grip.matrixWorld.clone().invert().multiply(module.matrixWorld));
  grip.add(detail);
}

// Recessed optical faces at the fronts of the two visiting vehicles. The
// field-of-view hoods are part of the existing hull, in distinct positions.
function opticalHead(b, freighter) {
  const x = freighter ? 3.12 : 1.5,
    y = freighter ? -0.68 : -0.5,
    z = freighter ? 7.23 : 5.8;
  b.at(vec(x, y, z), new THREE.Matrix4().makeRotationY(-PI / 2), () => {
    const { pin, ring, rot } = b;
    const barrel = (u, v, offset, r, h) => {
      const n = r > 0.5 ? 48 : 24;
      pin('aluminium', u, v, offset - h / 2, r, h, n);
      pin('recessed', u, v, offset + 0.014, r * 0.866, 0.126, n);
      pin('glass', u, v, offset + 0.081, r * 0.79, 0.016, n);
      ring('steel', u, v, offset + 0.044, r * 0.922, 0.078 * r, n);
      ring('seal', u, v, offset + 0.069, r * 0.815, 0.046 * r, n);
    };
    barrel(0, 0, 0, 1.07, 0.559);
    barrel(0.35, 1.52, freighter ? -0.19 : -0.24, 0.36, 0.836);
    barrel(-0.32, 2.08, freighter ? -0.24 : -0.3, 0.43, 0.758);
    for (let i = 0; i < 12; i++)
      rot(0, 0, 0, i * 30, () => pin('pale', 0.972, 0, 0.114, 0.045, 0.051));
    ring('aluminium', 0, 0, -0.246, 1.055, 0.046, 48);
    ring('edge', 0, 0, -0.45, 1.068, 0.046, 48);
  });
}

// The short transposition beam lies across the cone. Its existing local +X
// runs from the shoulder to the wrist on both labs, despite mirrored stow
// angles. Follow that local frame so the new casing turns with its joint.
function transferBeam(module, type, kit) {
  const arm = module.getObjectByName('RELOC_' + type + '_SWING_ARM');
  if (!arm) return;
  const b = builder(kit);
  const { rot, pin, ring, box, rod, at } = b;
  for (const [x, z, r] of [
    [0, 1.34, 0.944],
    [11.23, 1.137, 0.735],
  ]) {
    rot(x, 0, z, 0, () => {
      pin('steel', 0, 0, 0.008, r, 0.092, 36);
      pin('recessed', 0, 0, 0.067, r * 0.86, 0.067, 36);
      pin('aluminium', 0, 0, 0.114, r * 0.57, 0.097, 32);
      pin('pale', 0, 0, 0.167, r * 0.41, 0.078, 32);
      ring('edge', 0, 0, 0.11, r * 0.746, 0.043);
      for (let i = 0; i < 8; i++)
        rot(0, 0, 0, i * 45, () => pin('pale', r * 0.715, 0, 0.144, 0.052, 0.097));
    });
  }
  at(vec(5.88, 0, 1.161), new THREE.Matrix4().makeRotationY(0.0138), () => {
    for (const s of signs) {
      rod('steel', vec(-4.235, s * 0.694, 0.008), vec(4.189, s * 0.694, 0.008), 0.075);
      for (const x of [-3.923, -1.44, 1.48, 3.98]) {
        box('edge', x, s * 0.665, 0.016, 0.157, 0.244, 0.176);
        pin('aluminium', x, s * 0.666, 0.124, 0.047, 0.069);
      }
    }
    // The long centre of the original beam is ceramic white.
    for (const x of [-2.78, 0, 2.78]) {
      box('edge', x, 0, 0.016, 2.66, 0.94, 0.069);
      box('foil', x, 0, 0.061, 2.55, 0.841, 0.042);
    }
  });
  const detail = b.finish(type + ' transfer arm');
  detail.userData.realOnly = true;
  arm.add(detail);
}

// Match the visible outlet lips to the axes already baked into the GLB.
// The four Tianhe housings rise at a 1:5 slope, while both laboratories
// have axial outlets on separate saddles.
function aftFittings(b, type) {
  const core = type === 'TH';
  const start = core ? 67.9 : type === 'WT' ? 77.7 : 77.6;
  const radius = core ? 10.55 : 5.65;
  for (const a of [45, 135, 225, 315])
    b.skin(start, a, radius, () => {
      const tilt = core ? Math.atan(0.2) : 0;
      b.at(
        vec(1.6 * cos(tilt), 0, 1.6 * sin(tilt) + (core ? 0.895 : 0)),
        new THREE.Matrix4().makeRotationY(PI / 2 - tilt),
        () => {
          if (core) {
            // The printed outlet is buried in the resource shell. Expose the lip
            // while retaining the mounting foot and the axis of the existing cup.
            b.turned('foil', [
              [0.49, -1.82],
              [0.59, -1.71],
              [0.61, -1.43],
              [0.67, -1.24],
              [0.88, -0.8],
              [1.235, -0.084],
              [1.254, 0],
              [1.156, 0],
            ]);
            b.turned('recessed', [
              [1.156, 0],
              [1.134, -0.087],
              [0.74, -0.79],
              [0.51, -1.264],
              [0.356, -1.31],
            ]);
            b.pin('seal', 0, 0, -1.34, 0.537, 0.111, 28);
            b.ring('steel', 0, 0, -0.06, 1.215, 0.063);
            b.ring('aluminium', 0, 0, 0.006, 1.194, 0.07);
            b.ring('gold', 0, 0, -1.265, 0.671, 0.072);
            b.ring('aluminium', 0, 0, -1.5, 0.62, 0.054);
            return;
          }
          const outer = 1;
          b.ring('steel', 0, 0, 0.012, outer - 0.037, 0.05);
          b.ring('aluminium', 0, 0, 0.019, outer - 0.12, 0.048);
          b.ring('recessed', 0, 0, 0.015, outer - 0.212, 0.065);
          // The dark inset retains a distinct throat rather than filling the cup.
          b.ring('seal', 0, 0, 0.008, outer - 0.32, 0.075);
        }
      );
      if (core) {
        b.box('aluminium', -0.259, 0, 0.402, 0.65, 1.35, 0.487);
        b.box('steel', -0.259, 0, 0.618, 0.754, 1.144, 0.183);
        for (const s of signs) {
          b.box('edge', -0.366, s * 1.174, 0.227, 2.41, 0.166, 0.107);
          for (const x of [-1.367, -0.38, 0.62]) b.pin('steel', x, s * 1.174, 0.303, 0.071, 0.098);
        }
        b.box('edge', -1.432, 0, 0.219, 0.13, 2.33, 0.121);
      }
    });
}

// Antennas in the two oblique fly-around photographs are off the
// centreline. Their exact instantaneous pointing is not recoverable.
function labReflector(b, wt) {
  const x = wt ? 67.13 : 69.34,
    a = wt ? 53 : 61,
    r = wt ? 2.95 : 2.67;
  b.skin(x, a, 6.19, () => {
    b.pin('edge', 0, 0, 0.171, 1.166, 0.69, 24);
    b.pin('steel', 0, 0, 0.551, 0.845, 0.38, 24);
    b.ring('aluminium', 0, 0, 0.659, 0.846, 0.067);
    for (const s of signs) {
      b.box('white', 0, s * 0.717, 1.105, 1.053, 0.292, 1.211);
      b.rod('steel', vec(0, s * 0.423, 1.57), vec(0, s * 0.96, 1.57), 0.333, 20);
      b.rod('aluminium', vec(0, s * 0.891, 1.57), vec(0, s * 0.983, 1.57), 0.19, 16);
    }
    b.cable(
      'cable',
      [
        vec(-0.9, -0.15, 0.093),
        vec(-1.12, -0.1, 0.947),
        vec(-0.92, -0.53, 1.49),
        vec(-0.274, -0.613, 1.463),
      ],
      0.089
    );
    b.at(
      vec(0, 0, 1.57),
      new THREE.Matrix4()
        .makeRotationX(wt ? -0.05 : -0.279)
        .multiply(new THREE.Matrix4().makeRotationY(wt ? -0.106 : -0.333)),
      () => {
        b.pin('foil', 0, 0, 0.24, 0.59, 0.947, 20);
        // Thin dished surface, with the visible interior facing local +Z.
        const profile = Array.from({ length: 17 }, (_, i) => [
          (i * r) / 16,
          0.625 + 0.255 * r * (i / 16) ** 2,
        ]);
        b.turned('blanket', [...profile.map(([x, z]) => [x, z - 0.078]), ...profile.reverse()]);
        for (let i = 0; i < 8; i++)
          b.rot(0, 0, 0, 45 * i, () => {
            for (let j = 3; j < 15; j++) {
              const p = (t) => vec((t * r) / 16, 0, 0.531 + 0.255 * r * (t / 16) ** 2);
              b.rod('pale', p(j), p(j + 1), 0.033);
            }
          });
        feed(b, 0, 0.62 + 0.255 * r, r);
      }
    );
  });
}

// Tailor the four narrow gores between the spherical node's circular
// flanges. Widen the shoulders towards the EVA hatch. Keep the returns
// inside the EVA and relocation clearances. See CASC node view and
// CMSE's 2021-08-20 EVA images; the museum unit has a different outfit.
function nodeGores(b) {
  for (const theta of [45, 135, 225, 315]) {
    const front = theta === 135 || theta === 225;
    const axisAt = (p, t = theta, r = 1) =>
      vec(r * sin(p * rad) * cos(t * rad), r * sin(p * rad) * sin(t * rad), r * cos(p * rad));
    const tangent = (p, t, draw) => {
      const n = axisAt(p, t);
      const y = vec(-sin(t * rad), cos(t * rad), 0);
      b.at(
        n.clone().multiplyScalar(7.024),
        new THREE.Matrix4().makeBasis(y.clone().cross(n), y, n),
        draw
      );
    };
    const pos = (p, f) => {
      const alpha = Math.acos(Math.min(0.966, 5.297 / (7 * sin(p * rad)))) / rad;
      return theta + f * (45 - alpha);
    };
    const g = new THREE.PlaneGeometry(2, 2, 14, 34);
    const attr = g.attributes.position;
    for (let i = 0; i < attr.count; i++) {
      const f = attr.getX(i),
        v = attr.getY(i),
        p = 90 + 51 * v;
      const a = pos(p, f);
      const hem = (1 - Math.abs(f) ** 4) * (1 - Math.abs(v) ** 6);
      const z =
        7.009 +
        hem *
          (0.047 +
            0.021 * sin(9 * v + theta + 5 * f) +
            0.014 * sin(14 * f + sin(11 * v)) +
            0.013 * cos(p * 0.9 + f * 4));
      const point = axisAt(p, a, z);
      attr.setXYZ(i, point.x, point.y, point.z);
    }
    // Plane local x increases in azimuth, local y in polar angle.
    const indices = g.index.array;
    for (let i = 0; i < indices.length; i += 3)
      [indices[i], indices[i + 1]] = [indices[i + 1], indices[i]];
    g.computeVertexNormals();
    b.stamp('blanket', g);
    for (const s of signs) {
      const seam = Array.from({ length: 35 }, (_, i) => {
        const p = 39 + i * 3;
        return axisAt(p, pos(p, s), 7.031);
      });
      b.cable('edge', seam, 0.041);
      for (const p of [52, 78, 102, 128])
        tangent(p, pos(p, s), () => {
          b.box('pale', 0, 0, 0.034, 0.228, 0.396, 0.103);
          b.pin('steel', 0, 0, 0.113, 0.061, 0.073);
        });
    }
    // The front pair flank the transfer-arm sockets. The rear pair have
    // a continuous cable chase into the small pressure barrel.
    const p = front ? 69 : 60;
    const t = theta + (theta < 180 ? -1 : 1) * (front ? 4 : 0);
    tangent(p, t, () => {
      handrail(b, front ? 1.64 : 2.2, 0.483, -0.008);
      for (const s of signs)
        b.box('blanket', s * (front ? 0.67 : 0.951), 0, -0.06, 0.416, 0.51, 0.185);
    });
    if (!front) {
      const sign = theta === 45 ? 1 : -1;
      for (const off of [-0.081, 0.081]) {
        const points = [122, 110, 97, 83, 72].map((p) =>
          axisAt(p, theta - sign * 2 + off * 9, 7.14)
        );
        points.push(
          vec(5.31, sign * (3.8 + off), 2.95),
          vec(5.95, sign * (4.53 + off), 2.989),
          vec(7.6, sign * (6.033 + off), 3.79)
        );
        b.cable('cable', points, 0.069);
      }
      for (const p of [82, 96, 110])
        tangent(p, theta - sign * 2, () => b.box('aluminium', 0, 0, 0.121, 0.151, 0.486, 0.219));
      tangent(121, theta - sign * 2, () => {
        b.box('edge', 0, 0, 0.079, 1.26, 0.992, 0.252);
        b.box('foil', 0, 0, 0.252, 1.178, 0.919, 0.205);
        b.pin('pale', 0, 0, 0.376, 0.419, 0.206, 20);
        b.pin('recessed', 0, 0, 0.498, 0.32, 0.058, 24);
        b.ring('steel', 0, 0, 0.526, 0.341, 0.039);
        b.pin('seal', 0, 0, 0.545, 0.208, 0.065, 16);
      });
    }
  }
}
