import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';

const raw = fs.readFileSync(process.env.STATION_GLTF || 'assets/station.glb');
const header = raw.readUInt32LE(12);
const doc = JSON.parse(raw.subarray(20, 20 + header).toString('utf8'));
const bin = 28 + header;
const roots = doc.scenes[doc.scene ?? 0].nodes.map((i) => doc.nodes[i]);
assert.equal(roots.length, 6);
assert.equal(new Set(roots.map((x) => x.name)).size, 6);
assert.equal(
  doc.nodes.filter((n) => n.name === 'module_XT').length,
  1,
  'No dormant telescope duplicate'
);
const xt = roots.find((x) => x.name === 'module_XT');
const id = (name) => doc.nodes.findIndex((x) => x.name === name);
const descendants = (node) =>
  (node.children || []).flatMap((i) => [doc.nodes[i], ...descendants(doc.nodes[i])]);
for (const [code, restored] of [
  ['TH', 'TH_V21_SMALL_DEVICE_1'],
  ['WT', 'WT_V24_WORKING_LOW_CASE_FORE_A'],
  ['MT', 'MT_V25_EDGE_SERVICE_CLOSED_FACE'],
]) {
  const root = roots.find((x) => x.name === 'module_' + code);
  const matching = descendants(root).filter((n) => n.name === restored && Number.isInteger(n.mesh));
  assert.equal(matching.length, 1, code + ' restored hull detail');
}
const xtParts = descendants(xt).map((n) => n.name);
for (const legacy of [
  'XT_V28_COVER_CROSS_SEAM_0',
  'XT_equipment_side_panel_0_-1',
  'XT_museum_shallow_hatch_0',
  'XT_open_aperture_lid',
])
  assert(!xtParts.includes(legacy), 'Replaced legacy geometry still in scene: ' + legacy);
for (const fitted of [
  'optical_thermal_blankets',
  'optical_service_bays',
  'platform_service_panels',
  'stray_light_vanes',
  'off_axis_primary',
  'aperture_door',
  'service_handrails',
])
  assert(xtParts.includes('CSST_' + fitted), fitted);
for (let i = 0; i < 4; i++) assert(xtParts.includes('XT_V28_INSET_RCS_FLOOR_' + i));
const close = (a, b, eps, label) => assert(Math.abs(a - b) < eps, label + ': ' + a + ' vs ' + b);
const I = new Matrix4();
function local(obj) {
  if (obj.matrix) return new Matrix4().fromArray(obj.matrix);
  return new Matrix4().compose(
    new Vector3().fromArray(obj.translation || [0, 0, 0]),
    new Quaternion().fromArray(obj.rotation || [0, 0, 0, 1]),
    new Vector3().fromArray(obj.scale || [1, 1, 1])
  );
}
function bounds(node, parent = I, material) {
  const result = new Box3(),
    m = parent.clone().multiply(local(node)),
    v = new Vector3();
  const mesh = doc.meshes[node.mesh];
  for (const p of mesh?.primitives || []) {
    if (material && doc.materials[p.material]?.name !== material) continue;
    const a = doc.accessors[p.attributes.POSITION],
      view = doc.bufferViews[a.bufferView];
    assert.equal(a.componentType, 5126);
    for (let i = 0; i < a.count; i++) {
      const o = bin + (view.byteOffset || 0) + (a.byteOffset || 0) + i * (view.byteStride || 12);
      v.set(raw.readFloatLE(o), raw.readFloatLE(o + 4), raw.readFloatLE(o + 8)).applyMatrix4(m);
      result.expandByPoint(v);
    }
  }
  for (const child of node.children || []) result.union(bounds(doc.nodes[child], m, material));
  return result;
}
const wings = [];
for (const code of ['WT', 'MT']) {
  const roll = doc.nodes[id('roll_' + code)];
  const turntable = doc.nodes[id(code + '_Flight_wing_turntable')];
  assert(
    roll.children.includes(id(turntable.name)),
    code + ' housing rotates about the common axis'
  );
  const size = bounds(turntable, local(roll), 'Lab_ivory').getSize(new Vector3());
  for (const [axis, mm] of Object.entries({ x: 6.18, y: 8.24, z: 6.28 })) {
    close(size[axis], mm, 0.01, code + ' turntable ' + axis + ' in print mm');
  }
}
for (const [side, sign] of [
  ['L', -1],
  ['R', 1],
]) {
  const pivot = doc.nodes[id('pitch_XT_' + side)],
    wing = doc.nodes[id('XT_SOLAR_WING_' + sign)];
  const rotor = doc.nodes[id('CSST_wing_rotor_' + side)],
    stator = doc.nodes[id('CSST_wing_stator_' + side)];
  const [edgeX, edgeY] = side === 'L' ? [24.062, -12.341] : [20.006, 14.241];
  const edgeHits = verticalHits(wing, edgeX, edgeY);
  assert.equal(edgeHits.length, 2, side + ' yoke edge must have only two surfaces');
  assert(edgeHits[0].z < 0 && edgeHits[1].z > 0, side + ' yoke must enclose its center plane');
  assert(pivot.children.includes(id(rotor.name)) && pivot.children.includes(id(wing.name)));
  assert(!descendants(pivot).includes(stator), 'Fixed saddle rotates with the wing');
  const frame = local(pivot),
    cells = bounds(wing, frame, 'XT02_solar_blue');
  close((cells.max.x - cells.min.x) / 5, 6.5, 0.002, 'Solar panel stack m');
  close(((sign === 1 ? cells.min.y : -cells.max.y) * 2) / 5, 9.258, 0.01, 'Inboard cell edges m');
  close((pivot.translation[0] - 4.12) / 5, 3.64, 0.002, 'Pivot to platform skirt m');
  wings.push(bounds(wing, frame));
  const fixed = bounds(stator),
    fixedOut = sign === 1 ? fixed.max.y : -fixed.min.y;
  for (let deg = 0; deg < 360; deg += 15) {
    const rotation = frame.clone().multiply(new Matrix4().makeRotationY((deg * Math.PI) / 180));
    const moving = bounds(wing, rotation),
      turntable = bounds(rotor, rotation);
    const wingIn = sign === 1 ? moving.min.y : -moving.max.y,
      hubIn = sign === 1 ? turntable.min.y : -turntable.max.y;
    assert(
      wingIn > fixedOut + 0.5,
      'Yoke intersects the stationary housing at ' + side + ' ' + deg
    );
    assert(hubIn >= fixedOut - 0.025 && hubIn <= fixedOut + 0.09, 'Disconnected bearing races');
  }
}
close((wings[1].max.y - wings[0].min.y) / 5, 23.614, 0.001, 'Full deployed wingspan m');
const aperture = bounds(doc.nodes[id('XT_offset_aperture_edge')]),
  shell = bounds(doc.nodes[id('XT_asymmetric_optical_housing')]);
close(aperture.max.x / 5, 14.097, 0.002, 'Front edge at the drawing datum');
close((aperture.max.x - 25.37) / 5, 9.023, 0.002, 'Optical section m');
close((25.37 - 4.12) / 5, 4.25, 0.002, 'Interface to platform skirt m');
close((shell.max.y - shell.min.y) / 5, 4.5, 0.002, 'Optical housing width m');
const primary = bounds(doc.nodes[id('CSST_off_axis_primary')]);
close((primary.max.y - primary.min.y) / 5, 2, 0.002, 'Primary clear aperture m');
function verticalHits(node, x, y) {
  const hits = [];
  for (const p of doc.meshes[node.mesh].primitives) {
    const a = doc.accessors[p.attributes.POSITION];
    const v = doc.bufferViews[a.bufferView];
    const coords = bin + (v.byteOffset || 0) + (a.byteOffset || 0);
    const index = doc.accessors[p.indices];
    const view = doc.bufferViews[index.bufferView];
    const indices = bin + (view.byteOffset || 0) + (index.byteOffset || 0);
    const bytes = { 5121: 1, 5123: 2, 5125: 4 }[index.componentType];
    const point = (i) => {
      const j = coords + raw.readUIntLE(indices + i * bytes, bytes) * (v.byteStride || 12);
      return new Vector3(raw.readFloatLE(j), raw.readFloatLE(j + 4), raw.readFloatLE(j + 8));
    };
    for (let i = 0; i < index.count; i += 3) {
      const a = point(i);
      const b = point(i + 1).sub(a);
      const c = point(i + 2).sub(a);
      const area = b.x * c.y - b.y * c.x;
      if (Math.abs(area) < 1e-8) continue;
      const u = ((x - a.x) * c.y - (y - a.y) * c.x) / area;
      const t = (b.x * (y - a.y) - b.y * (x - a.x)) / area;
      if (u >= -1e-6 && t >= -1e-6 && u + t <= 1 + 1e-6) {
        hits.push({ z: a.z + u * b.z + t * c.z, material: doc.materials[p.material].name });
      }
    }
  }
  return hits.sort((a, b) => a.z - b.z);
}
for (const [code, seam] of [
  ['SZ', 6.85],
  ['TZ', 7.44],
]) {
  const body = doc.nodes[id('SURFACE_' + code)];
  assert(body, code + ' native service-module fittings');
  for (const [side, sign] of [
    ['L', -1],
    ['R', 1],
  ]) {
    const pivot = doc.nodes[id('pitch_' + code + '_' + side)];
    const socket = doc.nodes[id(code + '_wing_stator_' + side)];
    const output = doc.nodes[id(code + '_wing_rotor_' + side)];
    const wing = doc.nodes[id(code + '_SOLAR_WING_' + sign)];
    if (code === 'TZ') {
      const localWing = doc.nodes[id(wing.name)];
      for (const dx of [-2.22, 2.22]) {
        const pocket = verticalHits(localWing, 43.25 + dx, sign * 10.65);
        assert.equal(pocket.length, 0, 'Tianzhou wing yoke must be open through both faces');
      }
      for (const y of [16.4, 24.75, 33.1]) {
        for (const dx of [-5.1, 5.1]) {
          const cells = verticalHits(localWing, 43.25 + dx, y * sign);
          assert(cells.length >= 2 && cells.every((h) => h.material === 'TZ02_solar_blue'));
          close(cells.at(-1).z - cells[0].z, 1.22, 0.01, 'Two-sided rigid photovoltaic panel');
        }
      }
      const kit = bounds(wing, local(pivot));
      close(((sign > 0 ? kit.max.y : -kit.min.y) * 2) / 5, 14.919, 0.001, 'Tianzhou full span m');
    }
    assert(body.children.includes(id(socket.name)));
    assert(pivot.children.includes(id(output.name)) && pivot.children.includes(id(wing.name)));
    const fixed = bounds(socket);
    close(sign > 0 ? fixed.max.y : -fixed.min.y, seam, 0.01, 'Housing face in print mm');
    for (const deg of [0, 45, 90, 135, 180, 270]) {
      const rotation = local(pivot).multiply(new Matrix4().makeRotationY((deg * Math.PI) / 180));
      const tongue = bounds(output, rotation);
      const panel = bounds(wing, rotation);
      const start = sign > 0 ? tongue.min.y : -tongue.max.y;
      const end = sign > 0 ? tongue.max.y : -tongue.min.y;
      const inboard = sign > 0 ? panel.min.y : -panel.max.y;
      close(start - seam, 0.02, 0.005, code + ' joint seam');
      assert(inboard > seam + 0.4 && end - inboard > 0.12, code + ' yoke engagement');
    }
  }
}
console.log(
  'Station exteriors, dimensioned CSST assembly and independent Shenzhou/Tianzhou wing joints passed.'
);
