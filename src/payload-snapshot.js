import { Box3, Vector3, Matrix4 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { keepOut } from './payload-arm-clearance.js';
import { maximumInstruments, payloadSpec } from './payload-catalog.js';

const v = (...args) => new Vector3(...args);
const metreMatrix = (m) =>
  new Matrix4().extractRotation(m).setPosition(v().setFromMatrixPosition(m).multiplyScalar(0.2));
const base = (m, x, y, z) => v(x, y, z).applyMatrix4(m).toArray();
const face = (m) => v(0, 0, 1).transformDirection(m).toArray();
const envelope = (p) =>
  new Box3(v(-p.width / 2, -p.depth / 2, 0), v(p.width / 2, p.depth / 2, p.height));
const volume = (p, m) => {
  const b = new OBB().fromBox3(envelope(p));
  const frame = metreMatrix(m);
  b.center.applyMatrix4(frame);
  b.rotation.setFromMatrix4(frame);
  return b;
};
export const siteKey = (s) => s.owner + '@' + (s.site || s.id);

export function compatible(sites, devices, target, device) {
  if (!target) return 'noSite';
  const others = devices.filter((p) => p.id !== device.id);
  if (others.length >= maximumInstruments) return 'capacity';
  const p = payloadSpec(device),
    box = volume(p, target.world);
  let mass = p.mass,
    watts = p.watts;
  for (const other of others) {
    if (siteKey(other) === siteKey(target)) return 'occupied';
    const s = sites.get(siteKey(other)),
      spec = payloadSpec(other);
    if (!s) continue;
    if (box.intersectsOBB(volume(spec, s.world))) return 'overlap';
    if (s.owner === target.owner && s.deck === target.deck) {
      mass += spec.mass;
      watts += spec.watts;
    }
  }
  if (mass > 220 || watts > 360) return 'rating';
  return '';
}
function sheet(mesh, side) {
  // Split the visible membrane at its central extensible mast.
  const attr = mesh.geometry.getAttribute('position'),
    box = new Box3(),
    pt = v();
  for (let i = 0; i < attr.count; i++)
    if (attr.getX(i) * side > 0) box.expandByPoint(pt.fromBufferAttribute(attr, i));
  return box;
}
export function captureExperiment(api, sites, models, devices) {
  api.model.updateMatrixWorld(true);
  const panels = [],
    instruments = [],
    solids = [];
  const add = (id, m, box) =>
    solids.push({
      id,
      m: m.clone().invert().elements,
      lo: box.min.toArray(),
      hi: box.max.toArray(),
    });
  for (const s of keepOut(api)) {
    if (s.wing) {
      const type = s.wing.split('_')[1];
      if (['TH', 'MT', 'WT'].includes(type)) continue;
    }
    const m = s.inverse.elements;
    solids.push(
      s.box
        ? { m, lo: s.box.min.toArray(), hi: s.box.max.toArray() }
        : { m, lo: [s.lo], hi: [s.hi], r: s.r }
    );
  }
  for (const [owner, g] of Object.entries(api.groups)) {
    g.traverseVisible((o) => {
      if (!o.isMesh || o.material.name !== 'CSS_solar_film') return;
      const m = metreMatrix(o.matrixWorld);
      for (const sign of [-1, 1]) {
        const box = sheet(o, sign),
          id = owner + '/' + o.name + '/' + sign;
        const { min: a, max: b } = box;
        const points = [];
        for (const x of [0.22, 0.78])
          for (const y of [0.125, 0.375, 0.625, 0.875])
            points.push(base(m, a.x + (b.x - a.x) * x, a.y + (b.y - a.y) * y, b.z + 0.005));
        panels.push({ id, points, area: (b.x - a.x) * (b.y - a.y), normal: face(m) });
        add(id, m, box);
      }
    });
  }
  const payloads = devices.map((d) => {
    const spec = payloadSpec(d);
    const site = sites.get(siteKey(d)),
      m = metreMatrix(site.world),
      id = d.id;
    const sensor = v().fromArray(models.get(id).userData.sensor).multiplyScalar(0.2);
    const point = (x, y) => base(m, sensor.x + x, sensor.y + y, sensor.z + 0.003);
    const points = [point(0, 0)],
      cone = [face(m)];
    for (const x of [-1, 1])
      for (const y of [-1, 1]) points.push(point(x * 0.21 * spec.width, y * 0.21 * spec.depth));
    for (const f of [0.45, 0.9])
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4,
          r = (f * spec.fov * Math.PI) / 360;
        cone.push(
          v(Math.cos(a) * Math.sin(r), Math.sin(a) * Math.sin(r), Math.cos(r))
            .transformDirection(m)
            .toArray()
        );
      }
    add(id, m, envelope(spec));
    instruments.push({ id, points, cone });
    return {
      ...spec,
      normal: face(m),
      position: points[0],
      across: v(1, 0, 0).transformDirection(m).toArray(),
    };
  });
  return { geometry: { solids, panels, instruments }, payloads };
}
