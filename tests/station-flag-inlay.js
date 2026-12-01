import assert from 'node:assert/strict';
import { Vector3 } from 'three';

// Look through the whole cover, including its white material. At every sample
// there must be exactly one front-facing finish on the pressure-module side.
export function assertFlagInlay(doc, raw, bin, panel, matrix) {
  assert.equal(panel.extras.surfaceMarking, 'nationalFlagInlay');
  assert(!doc.nodes.some((n) => n.name === 'CSS_MT_FLAG_HULL_MARKING'));
  const outward = new Vector3(0, -0.892, 0.452).normalize();
  const up = new Vector3(0, outward.z, -outward.y);
  const samples = [];
  for (let y = -1; y <= 20; y++) {
    for (let x = -1; x <= 30; x++) {
      samples.push({ x: x + 0.419, y: y + 0.327, ink: x >= 0 && x < 30 && y >= 0 && y < 20 });
    }
  }
  for (const [x, y] of [
    [5, 15],
    [10, 18],
    [12, 16],
    [12, 13],
    [10, 11],
  ])
    samples.push({ x: x + 0.017, y: y + 0.013, color: 'yellow', ink: true });
  for (const s of samples) s.hits = [];
  const cross = (x, y, a, b) => x * b - y * a;
  for (const part of doc.meshes[panel.mesh].primitives) {
    const mat = doc.materials[part.material].name;
    const color = mat.includes('painted_flag_red')
      ? 'red'
      : mat.includes('painted_flag_yellow')
        ? 'yellow'
        : 'white';
    const positions = doc.accessors[part.attributes.POSITION];
    const view = doc.bufferViews[positions.bufferView];
    const base = bin + (view.byteOffset || 0) + (positions.byteOffset || 0);
    const points = Array.from({ length: positions.count }, (_, i) => {
      const off = base + i * (view.byteStride || 12);
      const p = new Vector3(
        raw.readFloatLE(off),
        raw.readFloatLE(off + 4),
        raw.readFloatLE(off + 8)
      ).applyMatrix4(matrix);
      return [(p.x - 21.05) / 0.08 + 15, p.dot(up) / 0.08 + 10];
    });
    const indices = doc.accessors[part.indices];
    const width = { 5121: 1, 5123: 2, 5125: 4 }[indices.componentType];
    const start =
      bin + (doc.bufferViews[indices.bufferView].byteOffset || 0) + (indices.byteOffset || 0);
    const get = (i) => points[raw.readUIntLE(start + i * width, width)];
    for (let i = 0; i < indices.count; i += 3) {
      const [a, b, c] = [get(i), get(i + 1), get(i + 2)];
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        ex = c[0] - a[0],
        ey = c[1] - a[1];
      const area = cross(dx, dy, ex, ey);
      if (area <= 1e-8) continue;
      for (const s of samples) {
        const u = cross(s.x - a[0], s.y - a[1], ex, ey);
        const v = cross(dx, dy, s.x - a[0], s.y - a[1]);
        if (u > 1e-8 && v > 1e-8 && u + v < area - 1e-8) s.hits.push(color);
      }
    }
  }
  for (const s of samples) {
    assert.equal(
      s.hits.length,
      1,
      `MT cover at (${s.x}, ${s.y}) has ${s.hits.length} visible layers`
    );
    assert.equal(s.hits[0] !== 'white', s.ink);
    if (s.color) assert.equal(s.hits[0], s.color);
  }
}
