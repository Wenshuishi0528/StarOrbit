// Collision proxies in metres. Sample the actual FK path against short finite
// cylinders, articulated wing boxes, exposed decks and neighbouring payloads.
// These bounds deliberately do not represent every latch, harness or antenna.
import { Box3, Matrix4, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { VIEW_UNITS_PER_METRE as U } from './missions.js';

const vec = (...v) => new Vector3(...v);
const invFrame = (node) => {
  const matrix = node.matrixWorld.clone();
  matrix.setPosition(vec().setFromMatrixPosition(matrix).divideScalar(U));
  return matrix.invert();
};
function localBounds(node) {
  const inv = node.matrixWorld.clone().invert(),
    box = new Box3(),
    child = new Box3(),
    relative = new Matrix4();
  node.traverseVisible((o) => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    child.copy(o.geometry.boundingBox).applyMatrix4(relative.multiplyMatrices(inv, o.matrixWorld));
    box.union(child);
  });
  box.min.divideScalar(U);
  box.max.divideScalar(U);
  return box;
}
export function keepOut(api, obstacles = []) {
  const solids = [];
  for (const [id, group] of Object.entries(api.groups)) {
    if (!group.visible || id === 'freeXT') continue;
    const t = api.types[id],
      inverse = invFrame(group),
      name = { MT: '梦天', WT: '问天', TH: '天和', SZ: '神舟', TZ: '天舟' }[t] || t;
    const barrel = (lo, hi, r) => solids.push({ name: name + '舱体', inverse, lo, hi, r });
    const box = (a, b, suffix) =>
      solids.push({ name: name + suffix, inverse, box: new Box3(vec(...a), vec(...b)) });
    if (t === 'MT' || t === 'WT') {
      barrel(0.25, 1.5, 1.55);
      barrel(1.5, 8.3, 2.18);
      barrel(8.3, 9.2, t === 'MT' ? 2.12 : 1.97);
      barrel(9.2, 12.15, t === 'WT' ? 1.39 : 1.5);
      barrel(12.15, 14.35, 1.27);
      barrel(14.35, 16.5, 1.16);
      if (t === 'MT') {
        for (const s of [1, -1])
          box([9.16, -2.98, s * 1.84 - 0.13], [11.64, -0.98, s * 1.84 + 0.13], '展开平台');
        box([9.16, -0.75, 1.38], [11.64, 0.75, 1.56], '固定平台');
        box([9.16, 1.1, -1.05], [11.64, 1.89, 1.05], '舱壁');
        box([9.16, 1.1, -0.5], [11.64, 2.06, 0.5], '舱壁');
      } else box([9.7, -1.29, -1.29], [12.18, 1.42, 1.42], '暴露平台');
    } else if (t === 'TH') {
      barrel(-1.1, 6.72, 1.45);
      barrel(6.72, 14.61, 2.2);
      box([3.93, -0.63, 1.42], [5.25, 0.63, 2.25], '天线');
    } else if (t === 'SZ' || t === 'TZ' || t === 'XT') {
      barrel(0.18, t === 'SZ' ? 8.4 : 10.6, t === 'SZ' ? 1.41 : 1.78);
    }
    for (const side of ['L', 'R']) {
      const wing = group.getObjectByName('pitch_' + t + '_' + side);
      if (!wing?.visible) continue;
      const bounds = localBounds(wing);
      if (!bounds.isEmpty())
        solids.push({
          name: name + '太阳翼',
          wing: wing.name,
          inverse: invFrame(wing),
          box: bounds,
        });
    }
  }
  for (const item of obstacles) {
    item.updateWorldMatrix(true, true);
    const box = localBounds(item);
    if (!box.isEmpty()) solids.push({ name: '已装载荷', inverse: invFrame(item), box });
  }
  return solids;
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const A = vec(),
  B = vec(),
  C = vec();
// Closest points of two finite link centrelines, including parallel links.
function separation(p, q, r, s) {
  const u = A.subVectors(q, p),
    v = B.subVectors(s, r),
    w = C.subVectors(p, r);
  const a = u.lengthSq(),
    b = u.dot(v),
    c = v.lengthSq(),
    d = u.dot(w),
    e = v.dot(w);
  const det = a * c - b * b;
  let t = det > 1e-12 ? clamp((b * e - c * d) / det, 0, 1) : 0;
  const y = clamp((b * t + e) / (c || 1), 0, 1);
  t = clamp((b * y - d) / (a || 1), 0, 1);
  return w.addScaledVector(u, t).addScaledVector(v, -y).length();
}
const edgeDistance = (x, a, b) => Math.max(a - x, x - b);
function signedGap(s, x, y, z) {
  const box = s.box;
  if (box) {
    const { min: a, max: b } = box;
    return Math.max(
      edgeDistance(x, a.x, b.x),
      edgeDistance(y, a.y, b.y),
      edgeDistance(z, a.z, b.z)
    );
  }
  return Math.max(edgeDistance(x, s.lo, s.hi), Math.sqrt(y * y + z * z) - s.r);
}

export function stationClearance(api, obstacles, spec) {
  const solids = keepOut(api, obstacles);
  const refs = [],
    samples = [],
    source = [],
    start = vec(),
    end = vec(),
    p = vec(),
    center = vec(),
    local = new Matrix4();
  const { width, depth, height } = spec;
  const radius = Math.hypot(width, depth, height) / 2;
  const oriented = new OBB(vec(), vec(width / 2, depth / 2, height / 2));
  const points = [];
  for (const x of [-0.5, 0, 0.5])
    for (const y of [-0.5, 0, 0.5])
      for (const z of [0, 0.5, 1]) points.push(vec(x * width, y * depth, z * height));
  return (frames, cargo) => {
    // The return boom is offset sideways from the elbow bearing by 610 /
    // 387 mm. A diagonal chord between bearing centres cuts the corner and
    // can miss an entire pressure-shell intersection at the elbow.
    const pair = frames.length > 10;
    let n = 0;
    const next = (i) => {
      samples[n] ??= vec();
      source[n] = i;
      return (refs[n++] ??= vec());
    };
    for (let i = 0; i < frames.length; i++) {
      const big = pair && i < 9,
        j = pair ? i % 9 : i,
        m = frames[i];
      next(i).setFromMatrixPosition(m).divideScalar(U);
      if (j === 1)
        next(i)
          .set(0, 0, U * (big ? 0.312 : 0.446))
          .applyMatrix4(m)
          .divideScalar(U);
      if (j === 4)
        next(i)
          .set(0, U * (big ? 0.61 : 0.387), 0)
          .applyMatrix4(m)
          .divideScalar(U);
      if (j === 6)
        next(i)
          .set(-U * (big ? 0.55 : 0.43), 0, 0)
          .applyMatrix4(m)
          .divideScalar(U);
    }
    const size = (i) => (pair && source[i] < 9 ? (source[i] >= 7 ? 0.25 : 0.16) : 0.125);
    let gap = Infinity,
      blocker;
    const check = (value, name) => {
      if (value < gap) {
        gap = value;
        blocker = name;
      }
    };
    for (let i = 1; i < n - 1; i++) {
      for (let j = i + 3; j < n - 1; j++) {
        if (source[j] - source[i] < 3) continue;
        const d = separation(refs[i], refs[i + 1], refs[j], refs[j + 1]) - size(i) - size(j);
        check(d, '机械臂自碰');
      }
    }
    if (cargo)
      center
        .set(0, 0, (height * U) / 2)
        .applyMatrix4(cargo)
        .divideScalar(U);
    for (const s of solids) {
      for (let i = 1; i < n; i++) samples[i].copy(refs[i]).applyMatrix4(s.inverse);
      for (let i = 1; i < n - 1; i++) {
        const a = samples[i],
          b = samples[i + 1];
        const limit = Math.min(0.5, gap) + size(i);
        if (s.box) {
          const { min, max } = s.box;
          if (
            Math.min(a.x, b.x) > max.x + limit ||
            Math.max(a.x, b.x) < min.x - limit ||
            Math.min(a.y, b.y) > max.y + limit ||
            Math.max(a.y, b.y) < min.y - limit ||
            Math.min(a.z, b.z) > max.z + limit ||
            Math.max(a.z, b.z) < min.z - limit
          )
            continue;
        } else if (
          Math.min(a.x, b.x) > s.hi + limit ||
          Math.max(a.x, b.x) < s.lo - limit ||
          Math.min(a.y, b.y) > s.r + limit ||
          Math.max(a.y, b.y) < -s.r - limit ||
          Math.min(a.z, b.z) > s.r + limit ||
          Math.max(a.z, b.z) < -s.r - limit
        )
          continue;
        const steps = Math.ceil(a.distanceTo(b) / 0.095) || 1;
        for (let k = 0; k <= steps; k++) {
          p.lerpVectors(a, b, k / steps);
          check(signedGap(s, p.x, p.y, p.z) - size(i), s.name);
        }
      }
      if (cargo) {
        p.copy(center).applyMatrix4(s.inverse);
        if (signedGap(s, p.x, p.y, p.z) - radius >= gap) continue;
        local
          .copy(cargo)
          .setPosition(start.setFromMatrixPosition(cargo).divideScalar(U))
          .premultiply(s.inverse);
        if (s.box) {
          // The payload transform is its seating plane, not its box centre.
          oriented.center.copy(p);
          oriented.rotation.setFromMatrix4(local);
          if (oriented.intersectsBox3(s.box)) check(-0.001, s.name);
        }
        for (const x of points) {
          p.copy(x).applyMatrix4(local);
          check(signedGap(s, p.x, p.y, p.z), s.name);
        }
      }
    }
    if (cargo) {
      local.copy(cargo).setPosition(start.setFromMatrixPosition(cargo).divideScalar(U)).invert();
      for (let i = 1; i < n - 3; i++) {
        start.copy(refs[i]).applyMatrix4(local);
        end.copy(refs[i + 1]).applyMatrix4(local);
        const steps = Math.ceil(start.distanceTo(end) / 0.1);
        for (let k = 0; k <= steps; k++) {
          p.lerpVectors(start, end, k / (steps || 1));
          check(
            Math.max(
              Math.abs(p.x) - width / 2,
              Math.abs(p.y) - depth / 2,
              edgeDistance(p.z, 0, height)
            ) - size(i),
            '臂杆与载荷'
          );
        }
      }
    }
    return { gap, blocker };
  };
}
