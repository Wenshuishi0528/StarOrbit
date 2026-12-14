import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Matrix4, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { installFlexibleWings } from '../src/station-flexible-wings.js';
import { createStationAppearance } from '../src/station-realism.js';
import { frameError, angleDistance } from '../src/station-arm-kinematics.js';
import { VIEW_UNITS_PER_METRE as U } from '../src/missions.js';
import { makeAirlock, makePayload, payloadSites, disposePayload } from '../src/payload-model.js';
import { catalog } from '../src/payload-catalog.js';
import { planPayloadArm } from '../src/payload-arm.js';

const bytes = await readFile(new URL('../assets/station.glb', import.meta.url));
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  ''
);
installFlexibleWings(scene);
createStationAppearance(scene, meta);
const assembly = describeAssembly(assemblyPresetSlots('full'));
const placements = placementMatrices(meta, assembly, undefined, true);
const api = { groups: {}, types: {}, model: new Group() },
  sites = new Map();
for (const { id, type } of assembly.instances) {
  const group = scene.getObjectByName('module_' + type).clone();
  api.groups[id] = group;
  api.types[id] = type;
  placements.get(id).decompose(group.position, group.quaternion, group.scale);
  api.model.add(group);
  group.updateWorldMatrix(true, true);
  for (const s of payloadSites(type))
    sites.set(s.id, { ...s, type, owner: id, world: group.matrixWorld.clone().multiply(s.matrix) });
}
assert.equal(sites.size, 52);
const mt = api.groups.TH_MENGTIAN,
  door = makeAirlock(mt);
const air = {
  type: 'airlock',
  owner: 'TH_MENGTIAN',
  id: 'airlock',
  world: mt.matrixWorld.clone().multiply(door.frame),
};
assert.ok(frameError(door.frame, door.pose(1)).aligned);
const solar = makePayload(catalog.solar);
api.model.add(solar);
const base = sites.get('MT-fixed-3-2'),
  relay = sites.get('WT-zenith-3-3');
const original = api.groups.TH_WENTIAN.getObjectByName('ARM_WT_MOBILE');
const idleTip = original.getObjectByName('ARM_WT_TIP'),
  idle = idleTip.matrixWorld.clone();
const plan = (a, b, obstacles = [], spec = catalog.solar) =>
  planPayloadArm({
    api,
    fromSite: a,
    toSite: b,
    from: a.world,
    to: b.world,
    payload: solar,
    spec,
    obstacles,
  });
const point = (m) => new Vector3().setFromMatrixPosition(m);
const distance = (a, b) => point(a).distanceTo(point(b)) / U;
const ok = (job) => assert.ok(job.ok, job.reason + ' ' + job.blocker);
function exercise(a, b) {
  const job = plan(a, b);
  ok(job);
  assert.equal(original.visible, false);
  assert.ok(job.seconds > 0 && Number.isFinite(job.seconds));
  assert.ok(job.clearance >= 0.001);
  const root = api.model.getObjectByName('PayloadArmTransfer'),
    tip = root.getObjectByName('ARM_WT_TIP');
  const worksite = api.model.getObjectByName('CSS_SITE_' + job.base);
  if (job.mode === 'combined') {
    assert.ok(
      frameError(worksite.matrixWorld, root.getObjectByName('ARM_TH_BASE_TIP').matrixWorld).aligned
    );
    assert.ok(
      frameError(
        root.getObjectByName('ARM_TH_TIP').matrixWorld,
        root.getObjectByName('CSS_COUPLER_LARGE').matrixWorld
      ).aligned
    );
    assert.ok(
      frameError(
        root.getObjectByName('ARM_WT_BASE_TIP').matrixWorld,
        root.getObjectByName('CSS_COUPLER_SMALL').matrixWorld
      ).aligned
    );
  }
  const grip = new Matrix4().makeRotationZ(Math.PI).setPosition(...solar.userData.grip);
  const extremes = { speed: 0, torque: 0, vibration: 0 };
  let prev;
  for (let i = 0; i <= 400; i++) {
    const state = job.pose(i / 400);
    assert.ok(!state.blocked);
    assert.ok(state.wrist.elements.every(Number.isFinite));
    for (const k in extremes) extremes[k] = Math.max(extremes[k], state[k]);
    if (i <= 48) assert.ok(frameError(state.matrix, a.world).aligned);
    if (i >= 48)
      assert.ok(frameError(tip.matrixWorld, state.matrix.clone().multiply(grip)).aligned);
    if (prev) {
      assert.ok(angleDistance(prev.angles, state.angles) < 17);
      assert.ok(distance(state.matrix, prev.matrix) < 0.4);
    }
    prev = state;
  }
  for (const k in extremes) assert.ok(Number.isFinite(extremes[k]) && extremes[k] > 0, k);
  assert.ok(frameError(prev.matrix, b.world).aligned);
  const trim = job.pose(0.86, { x: 8, y: -5, z: 3, roll: 2 });
  assert.equal(trim.blocked, false);
  const target = b.world
    .clone()
    .multiply(
      new Matrix4().makeRotationZ(Math.PI / 90).setPosition(0.008 * U, -0.005 * U, 0.103 * U)
    );
  assert.ok(frameError(trim.matrix, target).aligned);
  assert.equal(job.pose(1, { z: -10 }).blocked, true);
  assert.ok(frameError(job.pose(1).matrix, b.world).aligned);
  const captured = tip.matrixWorld.clone();
  assert.ok(frameError(job.pose(1, { release: 1 }).matrix, b.world).aligned);
  assert.ok(Math.abs(distance(tip.matrixWorld, captured) - 0.26) < 0.002);
  job.dispose();
  job.dispose();
  assert.equal(api.model.getObjectByName('PayloadArmTransfer'), undefined);
  assert.ok(original.visible && idle.equals(idleTip.matrixWorld));
  return job;
}
exercise(air, base);
exercise(base, air);
exercise(air, relay);
exercise(relay, sites.get('WT-resource-8-1'));
assert.equal(exercise(sites.get('MT-lower-3-2'), sites.get('MT-lower-3-1')).mode, 'small');
assert.equal(plan(air, sites.get('WT-resource-8-1')).reason, 'arm-relay');
assert.equal(plan(air, sites.get('MT-wall-2-1')).reason, 'arm-blocked');

// Insert an occupied volume midway through the lift, away from either seat.
const obstacle = makePayload(catalog.camera);
api.model.add(obstacle);
air.world
  .clone()
  .multiply(new Matrix4().makeTranslation(0, 0, 0.59 * U))
  .decompose(obstacle.position, obstacle.quaternion, obstacle.scale);
assert.equal(plan(air, base, [obstacle]).reason, 'arm-blocked');
assert.equal(original.visible, true);
disposePayload(obstacle);
obstacle.removeFromParent();
const heavier = plan(air, base, [], { ...catalog.solar, mass: 50 }),
  heavyTime = heavier.seconds;
ok(heavier);
heavier.dispose();
const light = plan(air, base);
assert.ok(heavyTime > light.seconds);
light.dispose();

// The wing is at a different angle here. Each route is planned on the actual
// geometry; only the open-approach orientation makes MT-wall-2-1 available.
for (const side of ['L', 'R'])
  api.groups.TH.getObjectByName('pitch_TH_' + side).rotation.y = Math.PI / 2;
for (const s of sites.values()) {
  const start = s.type === 'WT' && s.deck !== 'zenith' ? relay : air;
  const job = plan(start, s);
  ok(job);
  const end = job.pose(1);
  assert.ok(!end.blocked && frameError(end.matrix, s.world).aligned, s.id);
  job.dispose();
}
disposePayload(solar);
door.dispose();
console.log(
  'Payload arm: 52 real seats with transfer via Wentian, two supports, capture, manual trim, release and obstruction checks passed.'
);
