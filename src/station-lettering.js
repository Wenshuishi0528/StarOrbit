import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import { validFlightNumber } from './station-flight-numbers.js';

// A small stroke alphabet projects onto the actual vehicle without relying
// on OS fonts, canvas text, a zipped font or an external image in the GLB.
const outlines = {
  S: '53,94 42,100 11,100 0,89 0,66 10,56 44,46 54,36 54,13 42,0 10,0 0,7',
  Z: '0,100 54,100 0,0 54,0',
  '-': '9,49 45,49',
  0: '0,22 0,78 6,92 17,100 37,100 48,92 54,78 54,22 48,8 37,0 17,0 6,8 0,22',
  1: '9,80 31,100 31,0',
  2: '0,81 7,94 18,100 37,100 49,93 54,81 54,70 48,59 0,7 0,0 54,0',
  3: '0,91 13,100 38,100 51,89 51,65 41,54 18,54|39,54 54,43 54,14 40,0 12,0 0,8',
  4: '43,0 43,100 0,37 0,30 56,30',
  5: '53,100 4,100 2,56 13,61 39,61 53,50 53,14 40,0 13,0 0,10',
  6: '51,92 40,100 19,100 6,89 0,67 0,20 8,6 19,0 37,0 51,11 54,26 51,45 39,56 18,56 0,43',
  7: '0,100 54,100 15,0',
  8: '16,53 3,65 3,87 15,100 39,100 51,87 51,65 38,53 16,53 0,39 0,14 13,0 41,0 54,14 54,39 38,53',
  9: '4,8 15,0 34,0 47,11 54,33 54,80 46,94 35,100 17,100 3,89 0,74 3,55 15,44 36,44 54,57',
};
const ink = new MeshStandardMaterial({ name: 'SZ · ink', color: 0x1d2129, roughness: 0.81 });
// Cache glyphs by angular position. No cache entry per flight or clone.
const glyphs = new Map();
function glyph(char, index) {
  const key = char + '@' + index;
  if (glyphs.has(key)) return glyphs.get(key);
  const p = [],
    indices = [];
  function project(u, v, a) {
    u += index * 0.774 - 0.27;
    // Black legends on the rounded orbital-module shoulder.
    const h = v * 0.675 + 0.064;
    const x = 2.157 + 0.619 * h;
    const r = 4.825 + 1.21 * h - 0.479 * h * h;
    a += u * 10.55;
    a *= Math.PI / 180;
    p.push(x, r * Math.cos(a), r * Math.sin(a));
  }
  for (const a of [27, 153]) {
    for (const stroke of outlines[char].split('|')) {
      const path = stroke.split(' ').map((s) => s.split(',').map((n) => Number(n) / 100));
      for (let j = 1; j < path.length; j++) {
        const [x, y] = path[j - 1],
          [u, v] = path[j],
          len = Math.hypot(u - x, v - y);
        const dx = (0.061 * (u - x)) / len,
          dy = (0.061 * (v - y)) / len;
        const steps = Math.max(2, Math.ceil(len * 9));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps,
            k = p.length / 3;
          const px = x + (u - x) * t + dx * (2 * t - 1),
            py = y + (v - y) * t + dy * (2 * t - 1);
          project(px + dy, py - dx, a);
          project(px - dy, py + dx, a);
          if (i) indices.push(k - 2, k, k + 1, k - 2, k + 1, k - 1);
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(p, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  glyphs.set(key, geometry);
  return geometry;
}
const groupName = 'Flight_marking';
export function installLettering(module, type) {
  if (type !== 'SZ') return;
  const group = new Group();
  group.name = groupName;
  group.userData.realOnly = true;
  module.add(group);
}
export function setFlightNumber(module, type, number) {
  if (type !== 'SZ') return;
  const group = module.getObjectByName(groupName);
  if (!group) return;
  const text = validFlightNumber(number) ? type + '-' + number : '';
  if (group.userData.marking === text) return;
  group.userData.marking = text;
  if (text) module.userData.flightNumber = number;
  else delete module.userData.flightNumber;
  group.clear();
  for (let i = 0; i < text.length; i++) {
    const mesh = new Mesh(glyph(text[i], i - (text.length - 1) / 2), ink);
    mesh.userData.solarDisplay = mesh.userData.stationDetail = true;
    mesh.name = text + '_' + i;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}
