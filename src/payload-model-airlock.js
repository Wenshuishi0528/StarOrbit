// CMSE, Nov 2022 (51360 and 51364): two square doors, 90° turn,
// depressurisation before the electric hatch opens, then radial extension.
// CN107416230A describes a sliding hatch on the inside of the barrel.
// Dimensions beyond the existing ~1.2 m opening and timings are illustrative.
import { Float32BufferAttribute, Group, Matrix4 } from 'three';
import { parts, release, signs } from './payload-model-parts.js';

const axis = 52,
  reach = 13.8,
  quarter = Math.PI / 2;
const orientation = new Matrix4().makeRotationX(quarter);
function node(parent, name) {
  const g = new Group();
  g.name = 'Transfer ' + name;
  g.userData.stationDetail = g.userData.solarDisplay = true;
  parent.add(g);
  return g;
}

// The print-derived shells include two internal endcaps at the join
// and one rectangular face behind the closed outer door. Open these only on
// this instance. Never alter shared index buffers or their collision trees.
function passage(geometry, x) {
  const { position: p } = geometry.attributes,
    indices = geometry.index.array,
    remaining = [];
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    if (tri.every((k) => Math.abs(p.getX(k) - x) < 0.001)) {
      const misses = signs.some(
        (s) => tri.every((k) => s * p.getY(k) > 3.5) || tri.every((k) => s * p.getZ(k) > 3.5)
      );
      if (!misses) continue;
    }
    remaining.push(...tri);
  }
  return remaining;
}
function aperture(module) {
  const hidden = [];
  const barrel = module.getObjectByName('Cone022');
  const original = barrel?.geometry;
  const cabin = module.getObjectByName('UD_FIXED_UNION_MT_FLUSH_V15001_1');
  const closed = cabin?.geometry;
  let cut, open;
  if (original?.index) {
    const { position } = original.attributes;
    const indices = passage(original, 42),
      remaining = [],
      corners = [];
    for (let i = 0; i < indices.length; i += 3) {
      const tri = [indices[i], indices[i + 1], indices[i + 2]];
      if (tri.every((k) => Math.abs(position.getY(k) + 8.5) < 0.001)) corners.push(...tri);
      else remaining.push(...tri);
    }
    const outer = [...new Set(corners)];
    if (corners.length === 6 && outer.length === 4) {
      // Add four vertices at the jamb. Interpolate the original panel's
      // UV and normal attributes so the MLI continues right up to the seal.
      const angle = (i) => Math.atan2(position.getZ(i), position.getX(i) - axis);
      outer.sort((i, j) => angle(i) - angle(j));
      const first = position.count;
      cut = original.clone();
      for (const [name, attr] of Object.entries(original.attributes)) {
        const data = new Float32Array((first + 4) * attr.itemSize);
        for (let j = 0; j < attr.itemSize; j++) {
          const read = (i) => attr.getComponent(i, j);
          for (let i = 0; i < first; i++) data[i * attr.itemSize + j] = read(i);
          for (let i = 0; i < 4; i++) {
            const k = outer[i],
              across = outer[i ^ 1],
              up = outer[3 - i];
            const dx = position.getX(k) - axis,
              z = position.getZ(k);
            const u = (Math.sign(dx) * 3 - dx) / (position.getX(across) - position.getX(k));
            const v = (Math.sign(z) * 3 - z) / (position.getZ(up) - z);
            data[(first + i) * attr.itemSize + j] =
              read(k) + (read(across) - read(k)) * u + (read(up) - read(k)) * v;
          }
        }
        cut.setAttribute(name, new Float32BufferAttribute(data, attr.itemSize));
      }
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        remaining.push(outer[i], outer[j], first + j, outer[i], first + j, first + i);
      }
      cut.setIndex(remaining);
      barrel.geometry = cut;
      if (closed?.index) {
        open = closed.clone();
        open.setIndex(passage(closed, 42.02));
        cabin.geometry = open;
      }
    }
  }
  module.traverse((o) => {
    if (o.isMesh && o.visible && o.name.startsWith('MT_Cargo_')) {
      hidden.push(o);
      o.visible = false;
    }
  });
  return () => {
    for (const o of hidden) o.visible = true;
    if (cut) {
      if (barrel.geometry === cut) barrel.geometry = original;
      cut.dispose();
    }
    if (open) {
      if (cabin.geometry === open) cabin.geometry = closed;
      open.dispose();
    }
  };
}

function surround(b) {
  const { box, disk, arc } = b;
  // Deep jambs, curved runners, seals and fixed keepers for the four
  // latches already present on the station's detailed skin.
  for (const s of signs) {
    box('steel', s * 3.19, 0, 8.24, 0.38, 6.48, 1.55);
    box('graphite', 0, s * 3.19, 8.58, 6.11, 0.37, 0.9);
    box('alloy', s * 2.926, 0, 8.94, 0.144, 5.85, 0.16);
    box('silver', 0, s * 2.926, 8.94, 5.8, 0.144, 0.16);
    box('dark', s * 2.82, 0, 8.84, 0.072, 5.65, 0.1);
    box('dark', 0, s * 2.82, 8.84, 5.58, 0.072, 0.1);
    arc('steel', s * 3.33, 0.57, 6.31, 0.19, 14.15, 0.2);
    arc('silver', s * 3.24, 0.57, 6.39, 0.114, 14.36, 0.089);
    box('steel', s * 3.28, 0, 7.02, 0.17, 0.82, 1.34);
    for (const t of signs) {
      box('grey', s * 2.58, t * 2.49, 8.95, 0.73, 0.96, 0.16, 0.04);
      disk('steel', s * 2.36, t * 2.17, 9.035, 0.045, 0.042, 6);
    }
    // The axial passage to the working cabin enters at -X.
    box('grey', -7.65, s * 4.67, 0, 0.29, 3.08, 13.45);
    box('grey', -7.65, 0, s * 4.96, 0.29, 6.31, 3.64);
    box('steel', -7.47, s * 3.18, 0, 0.23, 0.23, 6.58);
    box('steel', -7.47, 0, s * 3.18, 0.23, 6.58, 0.23);
    box('dark', 0, s > 0 ? 7.11 : -6.24, 0, 15.5, 0.13, 13.57);
    for (let j = 0; j < 3; j++) {
      const z = 1.88 * j;
      if (s < 0) box('steel', 0, s * 5.87, z, 15.06, 0.18, 0.24);
      for (const t of signs) box('graphite', t * 5.5, s * 5.99, z, 0.36, 0.43, 0.48);
    }
    box('alloy', s * 5.84, -3.04, 5.78, 0.16, 5.9, 0.13);
    box('grey', s * 5.84, -2.7, 4.55, 0.31, 1.61, 2.44);
  }
  box('dark', 7.64, 0, 0, 0.16, 12.5, 13.57);
  box('dark', 0, 0, -6.68, 15.6, 12.5, 0.17);
}

function outerPanel(g) {
  const b = parts(g),
    { arc } = b;
  arc('alloy', 0, 0, 8.12, 5.99, 6.76, 0.19);
  arc('dark', 0, 0, 8.25, 5.97, 6.63, 0.09);
  arc('white', 0, 0, 8.38, 5.94, 6.43, 0.21);
  for (const s of signs) {
    arc('silver', s * 2.61, 0, 8.51, 0.157, 5.85, 0.109);
    arc('grey', 0, s * 0.323, 8.51, 5.29, 0.151, 0.105);
    arc('alloy', s * 2.46, 0, 8.58, 0.42, 1.43, 0.15);
    arc('steel', s * 2.46, 0, 8.68, 0.144, 1.02, 0.073);
    for (let i = -2; i <= 2; i++) arc('steel', s * 2.61, i * 0.139, 8.59, 0.085, 0.085, 0.056);
  }
  b.finish();
}

function innerPanel(g) {
  const b = parts(g),
    { box, rod } = b;
  box('white', 0, 0, 3.15, 0.34, 6.18, 6.24, 0.14);
  for (const s of signs) {
    box('steel', 0.18, s * 2.83, 3.15, 0.09, 0.14, 5.72);
    box('steel', 0.18, 0, 3.15 + s * 2.83, 0.09, 5.81, 0.14);
    rod('alloy', [0.22, s * 0.56, 3.15], [0.52, s * 0.56, 3.15], 0.066);
  }
  rod('blue', [0.52, -0.58, 3.15], [0.52, 0.58, 3.15], 0.084);
  rod('steel', [0.15, 1.49, 3.15], [0.25, 1.49, 3.15], 0.78, 32);
  rod('glass', [0.246, 1.49, 3.15], [0.26, 1.49, 3.15], 0.642, 32);
  b.finish();
}

function platform(g) {
  const b = parts(g),
    { box, disk, rod } = b;
  box('white', 0, 0, -0.59, 4.34, 3.76, 0.48, 0.073);
  box('steel', 0, 0, -0.353, 3.96, 3.38, 0.059);
  box('alloy', 0, 0, -0.282, 3.82, 3.22, 0.117, 0.04);
  box('graphite', 0, 0, -0.18, 2.23, 2.23, 0.098);
  box('silver', 0, 0, -0.09, 1.98, 1.98, 0.118, 0.04);
  disk('steel', 0, 0, -0.024, 0.757, 0.048);
  for (const s of signs) {
    box('bronze', s * 1.69, 0, -0.205, 0.13, 2.46, 0.075);
    box('grey', 0, s * 1.8, -0.309, 3.93, 0.107, 0.16);
    for (const t of signs) {
      box('dark', 1.885 * s, 1.71 * t, -0.451, 0.56, 0.32, 0.46, 0.04);
      disk('alloy', 1.885 * s, 1.71 * t, -0.203, 0.094, 0.079, 8);
      disk('steel', 0.85 * s, 0.85 * t, -0.019, 0.071, 0.038, 8);
      rod('alloy', [s * 0.91, t * 0.67, -1.61], [s * 1.59, t * 1.28, -0.79], 0.083);
    }
  }
  b.finish();
}

function mechanism(g) {
  const b = parts(g),
    { box, rod, disk } = b;
  box('steel', 0, 0, -0.33, 3.48, 3.04, 2.84, 0.21);
  for (const s of signs) {
    rod('grey', [0, 1.48 * s, 0], [0, 2.15 * s, 0], 1.26, 24);
    rod('alloy', [0, 2.16 * s, 0], [0, 2.41 * s, 0], 0.94, 24);
    disk('silver', s * 1.23, 0, 1.37, 0.36, 0.65);
  }
  b.finish();
  return [0, 1, 2, 3].map((index) => {
    const track = node(g, 'rail ' + index);
    const k = parts(track),
      span = 1.41 - index * 0.17;
    k.box('graphite', 0, 0, -2.05, span * 1.36, span * 1.35, 4.1, 0.032);
    for (const s of signs)
      for (const t of signs) {
        k.box(
          index % 2 ? 'silver' : 'alloy',
          s * span * 0.68,
          t * span * 0.68,
          -2.03,
          0.163,
          0.163,
          4.04,
          0.025
        );
        if (t > 0) {
          k.box('steel', s * span * 0.68, 0, -0.108, 0.232, span * 1.58, 0.22);
          k.box('grey', 0, s * span * 0.68, -0.108, span * 1.45, 0.224, 0.209);
        }
      }
    return k.finish();
  });
}

function ramp(progress, from, to) {
  const t = Math.max(0, Math.min(1, (progress - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

export function makeAirlock(moduleMT) {
  const root = node(moduleMT, 'airlock');
  root.position.set(axis, 0, 0);
  root.rotation.x = quarter;
  const b = parts(root);
  const restore = aperture(moduleMT);
  surround(b);
  b.finish();
  const outer = node(root, 'electric hatch'),
    inner = node(root, 'inner hatch');
  inner.position.set(-7.84, 0, -3.15);
  outerPanel(outer);
  innerPanel(inner);
  const swivel = node(root, 'turret');
  const tracks = mechanism(swivel);
  const carriage = node(swivel, 'platform');
  platform(carriage);
  const frame = orientation.clone().setPosition(axis, -reach, 0);
  const origin = new Matrix4().makeTranslation(axis, 0, 0).multiply(orientation);
  function pose(progress) {
    const p = Number.isFinite(progress) ? progress : 0;
    // The same continuous path runs in reverse on retrieval. Two doors
    // are never open simultaneously. No pressurisation dynamics implied.
    const distance = 2.55 + 8.15 * (1 - ramp(p, 0, 0.13)) + (reach - 2.55) * ramp(p, 0.64, 1);
    swivel.rotation.y = -quarter * (1 - ramp(p, 0.13, 0.255));
    inner.rotation.y = -quarter * (1 - ramp(p, 0.255, 0.37));
    // Release the panel from its seal before it follows the inside
    // runners. The outside shell flattens at Z=7.2 below the fixed deck.
    const lift = 1.82 * ramp(p, 0.43, 0.48),
      slide = 1.11 * ramp(p, 0.48, 0.64);
    outer.rotation.x = -slide;
    outer.position.set(0, -lift * Math.sin(slide), -lift * Math.cos(slide));
    carriage.position.z = distance;
    tracks.forEach((track, i) => {
      track.position.z = ((distance - 0.83) * (i + 1)) / tracks.length;
    });
    if (p >= 1) return frame.clone();
    return origin
      .clone()
      .multiply(new Matrix4().makeRotationY(swivel.rotation.y))
      .multiply(new Matrix4().makeTranslation(0, 0, distance));
  }
  pose(0);
  let disposed = false;
  return {
    frame,
    pose,
    dispose() {
      if (disposed) return;
      disposed = true;
      restore();
      release(root);
    },
  };
}
