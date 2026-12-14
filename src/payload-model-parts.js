// Stamp small fittings into indexed meshes by surface finish. All buffers and
// materials handed to a caller belong to that instance, including test coupons.
import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Matrix3,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const finishes = {
  white: [0xebeae2],
  ceramic: [0xf9f7ec],
  grey: [0x9caab2],
  dark: [0x273441],
  black: [0x111a22],
  red: [0xc34c33],
  blue: [0x246c91],
  cell: [0x182954, 'optical'],
  wire: [0xb49e7e],
  alloy: [0xbac1c2, 'metal'],
  silver: [0xe5e9eb, 'metal'],
  steel: [0x66717a, 'metal'],
  bronze: [0xbd7f42, 'metal'],
  foil: [0xe0af58, 'metal'],
  graphite: [0x3b4249, 'metal'],
  glass: [0x165976, 'optical'],
  filter: [0x624998, 'optical'],
  germanium: [0x633d2b, 'optical'],
  mirror: [0x9fdddf, 'optical'],
  iris: [0x091526, 'optical'],
};
const cube = new BoxGeometry();
const up = new Vector3(0, 1, 0);
const vec = (v) => new Vector3(...v);
const translate = (x, y, z) => new Matrix4().makeTranslation(x, y, z);
export const signs = [-1, 1];

export function parts(group, scale = 1) {
  const batches = new Map();
  const normal = new Matrix3(),
    v = new Vector3(),
    c = new Color();
  function add(finish, geometry, transform) {
    const [tone, key = 'coat'] = Array.isArray(finish) ? finish : finishes[finish];
    if (!batches.has(key)) batches.set(key, { position: [], normal: [], color: [], index: [] });
    const batch = batches.get(key),
      offset = batch.position.length / 3;
    const a = geometry.attributes;
    c.set(tone);
    normal.getNormalMatrix(transform);
    for (let i = 0; i < a.position.count; i++) {
      v.fromBufferAttribute(a.position, i).applyMatrix4(transform).multiplyScalar(scale);
      batch.position.push(v.x, v.y, v.z);
      v.fromBufferAttribute(a.normal, i).applyNormalMatrix(normal);
      batch.normal.push(v.x, v.y, v.z);
      batch.color.push(c.r, c.g, c.b);
    }
    if (geometry.index) for (const i of geometry.index.array) batch.index.push(i + offset);
    else for (let i = 0; i < a.position.count; i++) batch.index.push(i + offset);
  }
  function finish() {
    for (const [key, batch] of batches) {
      const geometry = new BufferGeometry();
      for (const k of ['position', 'normal', 'color'])
        geometry.setAttribute(k, new Float32BufferAttribute(batch[k], 3));
      geometry.setIndex(batch.index);
      const [roughness, metalness] =
        key === 'metal' || key === 'sample2' || key === 'sample3'
          ? [0.38, 0.58]
          : key === 'optical'
            ? [0.11, 0.45]
            : [0.72, 0.08];
      const mat = new MeshStandardMaterial({ roughness, metalness, vertexColors: true });
      mat.name = key;
      const mesh = new Mesh(geometry, mat);
      mesh.name = group.name + ' ' + key;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.stationDetail = mesh.userData.solarDisplay = true;
      group.add(mesh);
    }
    batches.clear();
    return group;
  }
  function box(f, x, y, z, w, d, h, round = 0) {
    if (round) add(f, new RoundedBoxGeometry(w, d, h, 1, round), translate(x, y, z));
    else add(f, cube, new Matrix4().makeScale(w, d, h).setPosition(x, y, z));
  }
  function arc(f, x, a, r, w, span, h) {
    const g = new BoxGeometry(w, span, h, 1, Math.max(1, Math.ceil(span / 0.24)), 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const angle = a + p.getY(i) / r,
        radius = r + p.getZ(i);
      p.setXYZ(i, p.getX(i) + x, Math.sin(angle) * radius, Math.cos(angle) * radius);
    }
    g.computeVertexNormals();
    add(f, g, new Matrix4());
  }
  // Stretched, unpainted blanket patches with a shallow centre rise and
  // attached edges. Baked geometry keeps these legible with grazing light.
  function blanket(f, x, y, z, w, h, a = 0) {
    const g = new PlaneGeometry(w, h, 15, 10);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = (2 * p.getX(i)) / w,
        v = (2 * p.getY(i)) / h;
      const fold =
        Math.sin(13 * u + 6 * v + 21 * x + Math.cos(9 * v)) +
        0.72 * Math.sin(9 * v - 18 * u) +
        0.45 * Math.cos(14 * v + 22 * u);
      p.setZ(i, (1 - Math.max(Math.abs(u), Math.abs(v)) ** 6) * (0.0019 + 0.00078 * fold));
    }
    g.computeVertexNormals();
    add(f, g, new Matrix4().makeRotationX(a).setPosition(x, y, z));
  }
  function disk(f, x, y, z, r, h, n = 24, top = r) {
    add(
      f,
      new CylinderGeometry(top, r, h, n),
      new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, y, z)
    );
  }
  function ring(f, x, y, z, r, t, n = 32) {
    add(f, new TorusGeometry(r, t, 6, n), translate(x, y, z));
  }
  function ball(f, x, y, z, r) {
    add(f, new SphereGeometry(r, 20, 12), translate(x, y, z));
  }
  function rod(f, a, b, r, n = 8) {
    const p = vec(a),
      q = vec(b),
      dir = q.clone().sub(p);
    const geometry = new CylinderGeometry(r, r, dir.length(), n);
    const rotation = new Quaternion().setFromUnitVectors(up, dir.normalize());
    add(
      f,
      geometry,
      new Matrix4().makeRotationFromQuaternion(rotation).setPosition(p.lerp(q, 0.5))
    );
  }
  function hose(f, path, r) {
    const curve = new CatmullRomCurve3(path.map(vec), false, 'catmullrom', 0.4);
    add(f, new TubeGeometry(curve, 4 * (path.length - 1), r, 6, false), new Matrix4());
  }
  return { box, arc, blanket, disk, ring, ball, rod, hose, finish };
}

export function release(group) {
  group.removeFromParent();
  group.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    o.material.dispose();
  });
  group.clear();
}
