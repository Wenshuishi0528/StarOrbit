import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { assertFlagInlay } from './station-flag-inlay.js';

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
const flagPanel = doc.nodes[id('MT_Working_white_cover_1_1')];
assertFlagInlay(doc, raw, bin, flagPanel, local(flagPanel));
// Measure the mating circles against the module frames used for assembly.
// Handles and petal outlines extend asymmetrically beyond the circular faces.
const metadata = JSON.parse(fs.readFileSync(new URL('../assets/model.json', import.meta.url)));
for (const [type, module] of Object.entries(metadata.modules)) {
  const host = roots.find((node) => node.name === 'module_' + type);
  for (const [port, rows] of Object.entries(module.ports)) {
    const cap = doc.nodes[id('UD_CAP_' + port)];
    assert(host.children.includes(id(cap.name)));
    const frame = new Matrix4().set(...rows.flat());
    const window = bounds(cap, frame.invert(), 'UD05_blue_recessed_window');
    assert(!window.isEmpty(), port);
    const centre = window.getCenter(new Vector3());
    close(Math.hypot(centre.x, centre.y), 0, 1e-4, port + ' centre');
    close(window.max.z - window.min.z, 0, 1e-4, port + ' face tilt');
  }
}
for (const [site, hull, material, normalZ] of [
  ['TH_BARREL', 'Small_cylinder', 'Thermal_white', 1],
  ['WT_FORE', 'UD_FIXED_UNION_WT', 'WT01_silver_grey', -1],
  ['MT_FORE', 'UD_FIXED_UNION_MT', 'WT01_silver_grey', -1],
]) {
  const type = site.slice(0, 2);
  const work = doc.nodes[id('WORKSITES_' + type)];
  const seat = doc.nodes[id('CSS_SITE_' + site)];
  assert(work.children.includes(id(seat.name)));
  const frame = local(work).multiply(local(seat));
  const face = new Vector3().setFromMatrixPosition(frame);
  const normal = new Vector3(0, 0, 1).transformDirection(frame);
  const shell = bounds(doc.nodes[id(hull)], I, material);
  assert(!shell.isEmpty(), hull);
  close(face.y, shell.getCenter(new Vector3()).y, 1e-4, site + ' hull meridian');
  close(normal.distanceTo(new Vector3(0, 0, normalZ)), 0, 1e-5, site + ' outward axis');
  assert(normalZ > 0 ? face.z > shell.max.z : face.z < shell.min.z, site + ' sits outside');
  if (site === 'TH_BARREL') {
    const dish = bounds(doc.nodes[id('Small_cabin_parabolic_antenna')]);
    close(face.y, dish.getCenter(new Vector3()).y, 1e-4, site + ' antenna centreline');
    assert(face.x < dish.min.x, 'Zenith adapter lies ahead of the antenna');
  }
}
const flank = doc.nodes[id('CSS_SITE_WT_NODE_FLANK')];
const flankFrame = local(doc.nodes[id('WORKSITES_WT')]).multiply(local(flank));
const flankCentre = new Vector3().setFromMatrixPosition(flankFrame);
close(flankCentre.x, 18.5, 1e-4, 'Original nodeward Wentian cover station');
close(flankCentre.z, 0, 1e-4, 'Wentian flank meridian');
close(
  new Vector3(0, 0, 1).transformDirection(flankFrame).distanceTo(new Vector3(0, 1, 0)),
  0,
  1e-5,
  'Wentian starboard normal'
);
assert.equal(flank.extras.placementBasis, 'user-reconstruction');
assert(doc.nodes.some((node) => node.name === 'WT_V24_WORKING_CIRCULAR_CAP_MIDDLE'));
assert(!doc.nodes.some((node) => node.name === 'WT_V24_WORKING_CIRCULAR_CAP_FORE'));
const tianhe = roots.find((root) => root.name === 'module_TH');
const wingTips = [];
for (const [side, sign] of [
  ['L', -1],
  ['R', 1],
]) {
  const pivot = doc.nodes[id('pitch_TH_' + side)];
  const panel = doc.nodes[id('CORE_WING_' + sign + '_PRINT_CANDIDATE')];
  assert(pivot.children.includes(id(panel.name)));
  const panelBounds = bounds(panel, local(pivot));
  const tip = sign < 0 ? panelBounds.min.y : panelBounds.max.y;
  close(
    (sign * (tip - pivot.translation[1])) / 5,
    12.6,
    0.002,
    side + ' Tianhe bearing datum to tip m'
  );
  close(panelBounds.getSize(new Vector3()).x / 5, 5.3, 0.002, side + ' Tianhe structural width m');
  const sleeve = doc.nodes[id('TH_BETA_fixed_' + side)];
  const tongue = doc.nodes[id('TH_BETA_output_' + side)];
  assert(pivot.children.includes(id(tongue.name)), side + ' Tianhe tongue follows its beta shaft');
  const alongShaft = new Matrix4().makeRotationX(Math.PI / 2);
  const cylinder = doc.nodes[id('Small_cylinder')];
  const outerFace = (node, x, z) => {
    const hits = verticalHits(node, x, -z, alongShaft);
    assert(hits.length, side + ' Tianhe socket has a material wall');
    return sign < 0 ? -hits[0].z : hits.at(-1).z;
  };
  close(
    outerFace(cylinder, 28.2, 0.24),
    4.15,
    0.02,
    side + ' pocket in the original pressure wall'
  );
  close(outerFace(sleeve, 28.2, 0.24), 4.435, 0.02, side + ' sleeve floor');
  for (const [x, z] of [
    [29.22, 0.05],
    [28.03, 1.46],
    [26.64, -0.18],
  ]) {
    close(outerFace(sleeve, x, z), 6.7, 0.015, side + ' coplanar recessed bearing face');
  }
  const fixedSize = bounds(sleeve);
  assert((sign < 0 ? -fixedSize.min.y : fixedSize.max.y) < 6.73, side + ' buried outer envelope');
  const tongueFrame = local(pivot).multiply(local(tongue));
  for (const span of [6.97, 8.6, 11.8]) {
    const bar = verticalHits(tongue, 28.12, sign * span, tongueFrame);
    assert.equal(bar.length, 2, side + ' continuous wing spar');
    close(bar[1].z - bar[0].z, 1.36, 0.04, side + ' straight inboard spar depth');
    assert.equal(
      verticalHits(tongue, 29.3, sign * span, tongueFrame).length,
      0,
      side + ' spar flank'
    );
  }
  wingTips.push(tip);
}
close((wingTips[1] - wingTips[0]) / 5, 28.4, 0.002, 'Tianhe deployed tip-to-tip span m');
const exterior = descendants(tianhe);
const gyros = exterior.filter((node) => node.extras?.equipment === 'exteriorControlMomentGyro');
assert.equal(gyros.length, 6);
assert(
  !exterior.some((node) => /^CMG_\d\d_/.test(node.name)),
  'Legacy cones overlap the new gyros'
);
const centres = gyros.map((unit) => {
  const parts = descendants(unit);
  for (const name of ['_HOUSING', '_SADDLE'])
    assert(parts.some((p) => p.name === unit.name + name && Number.isInteger(p.mesh)));
  return new Vector3().setFromMatrixPosition(local(unit));
});
assert.equal(centres.filter((p) => p.z > 0).length, 5);
assert(
  centres.some((p) => p.y > 0 && p.z < 0),
  'Isolated gyro on the Wentian flank'
);
const crown = doc.nodes[id('TH_CMG_04')];
const cradle = doc.nodes[id('TH_CMG_04_SADDLE')];
const housing = doc.nodes[id('TH_CMG_04_HOUSING')];
const crownPosition = new Vector3().setFromMatrixPosition(local(crown));
// Inspect the cradle radially, in millimetres relative to the transverse gyro.
const meridian = new Matrix4()
  .makeRotationX(Math.atan2(crownPosition.y, crownPosition.z))
  .multiply(local(crown))
  .setPosition(0, 0, 0)
  .multiply(local(cradle));
for (const [x, opening, brace] of [
  [2.35, -0.23, -0.83],
  [2.65, -0.28, -0.92],
]) {
  assert.equal(verticalHits(cradle, x, opening, meridian).length, 0, 'Open crown brace window');
  for (const y of [brace, 0.52]) {
    const faces = verticalHits(cradle, x, y, meridian);
    assert.equal(faces.length, 2, 'Material on both sides of the crown window');
    assert(faces[1].z - faces[0].z > 0.4, 'Crown brace thickness');
  }
}
// Probe along the common shaft at its centre, then a parallel line through the drum.
const shaftFrame = new Matrix4().makeRotationY(-Math.PI / 2).multiply(local(housing));
const shaft = verticalHits(housing, 0.31, 0.068, shaftFrame);
const drum = verticalHits(housing, 0.31, 0.47, shaftFrame);
assert.equal(shaft.length, 2, 'Closed transverse gyro drive and bearing');
assert.equal(drum.length, 2, 'Closed transverse gyro drum');
const driveLength = drum[0].z - shaft[0].z;
const bearingLength = shaft[1].z - drum[1].z;
assert(bearingLength > 0.15 && driveLength > bearingLength + 0.15, 'Distinct opposing shaft caps');
const capCentre = verticalHits(housing, 0.121, 0.064, local(housing));
const capEdge = verticalHits(housing, 1.2, 0.064, local(housing));
assert.equal(capCentre.length, 2, 'Closed crown cap centre');
assert.equal(capEdge.length, 2, 'Closed crown cap edge');
const backRise = capEdge[0].z - capCentre[0].z;
assert(backRise > 0.09 && backRise < 0.35, 'Shallow curved crown back cover');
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
function verticalHits(node, x, y, frame = I) {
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
      return new Vector3(
        raw.readFloatLE(j),
        raw.readFloatLE(j + 4),
        raw.readFloatLE(j + 8)
      ).applyMatrix4(frame);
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
