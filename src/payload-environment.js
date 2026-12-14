// The worker receives only oriented boxes and capped cylinders in metres.
// Origins stay fixed in the station frame throughout a run, so transform them once.
function transform(m, p, w) {
  const [x, y, z] = p;
  return [
    m[0] * x + m[4] * y + m[8] * z + w * m[12],
    m[1] * x + m[5] * y + m[9] * z + w * m[13],
    m[2] * x + m[6] * y + m[10] * z + w * m[14],
  ];
}
export function hitsSolid(s, p, d) {
  let near = 0.0004,
    far = Infinity;
  for (let j = 0; j < (s.r ? 1 : 3); j++) {
    const a = s.lo[j] - p[j],
      b = s.hi[j] - p[j],
      v = d[j];
    if (Math.abs(v) < 1e-10) {
      if (a > 0 || b < 0) return false;
      continue;
    }
    const t = a / v,
      u = b / v;
    near = Math.max(near, Math.min(t, u));
    far = Math.min(far, Math.max(t, u));
    if (far < near) return false;
  }
  if (!s.r) return true;
  const a = d[1] * d[1] + d[2] * d[2],
    b = p[1] * d[1] + p[2] * d[2],
    c = p[1] * p[1] + p[2] * p[2] - s.r * s.r;
  if (a < 1e-18) return c <= 0;
  const disc = b * b - a * c;
  if (disc < 0) return false;
  const h = Math.sqrt(disc);
  return (-b + h) / a >= near && (-b - h) / a <= far;
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function illuminationModel({ solids, panels, instruments }) {
  const origins = (entry) =>
    entry.points.map((p) => solids.map((s) => (s.id === entry.id ? null : transform(s.m, p, 1))));
  const directions = (d) => solids.map((s) => transform(s.m, d, 0));
  function clear(p, d) {
    for (let i = 0; i < solids.length; i++) if (p[i] && hitsSolid(solids[i], p[i], d[i])) return 0;
    return 1;
  }
  const fraction = (ps, d) => ps.reduce((sum, p) => sum + clear(p, d), 0) / ps.length;
  const arrays = panels.map((p) => ({ ...p, origins: origins(p) }));
  const area = arrays.reduce((n, p) => n + p.area, 0) || 1;
  const devices = instruments.map((p) => {
    const ps = origins(p);
    const view = p.cone.reduce((s, v) => s + clear(ps[0], directions(v)), 0) / p.cone.length;
    return { ...p, origins: ps, view };
  });
  return (q) => {
    const sun = q.sunLocal,
      dir = directions(sun),
      sites = {};
    let generation = 0;
    for (const panel of arrays) {
      const cos = dot(panel.normal, sun);
      if (cos > 0 && q.illumination > 0)
        generation += cos * panel.area * fraction(panel.origins, dir);
    }
    for (const p of devices) sites[p.id] = { view: p.view, visibility: fraction(p.origins, dir) };
    return { generation: Math.min(1, generation / area) * q.illumination, sites };
  };
}
