import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { Box3, Group, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { meshBoundsTree } from '../src/mesh-bounds-tree.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { VIEW_UNITS_PER_METRE } from '../src/missions.js';
import { depthStepAtDistance } from '../src/space-camera-depth.js';
import {
  hatchLocations,
  nativeFrameToMetres,
  createEvaObstacles,
} from '../src/station-eva-environment.js';
import { articulateEvaHatch } from '../src/station-eva-hatch.js';
import { createEvaActor } from '../src/station-eva-actor.js';
import { createHandrails } from '../src/station-eva-handrails.js';
import { hatchGrip } from '../src/station-eva-grip.js';
import { EVA_JETS, evaPodCenter } from '../src/station-eva-rcs.js';
import { createArmExercise, readArmRig, stationObstacles } from '../src/station-arm-rig.js';
import { createStationArmOperations } from '../src/station-arm-operations.js';
import { createEvaMotion } from '../src/station-eva-motion.js';
import { createEvaSession } from '../src/station-eva.js';
async function load(path) {
  const b = await readFile(new URL(path, import.meta.url));
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
}
const station = await load('../assets/station.glb'),
  suit = await load('../assets/spacecraft/feitian-eva.glb');
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const model = new Group(),
  groups = {},
  types = {};
model.position.set(83, -16, 11);
model.rotation.set(0.3, -0.7, 0.1);
const layout = describeAssembly({
    ...assemblyPresetSlots('full'),
    TH_AFT: 'TH',
    'TH_AFT/TH_LOWER': 'SZ',
  }),
  poses = placementMatrices(meta, layout);
for (const row of layout.instances) {
  const group = station.scene.getObjectByName('module_' + row.type).clone(true);
  model.add(group);
  poses.get(row.id).decompose(group.position, group.quaternion, group.scale);
  groups[row.id] = group;
  types[row.id] = row.type;
}
model.updateMatrixWorld(true);
const sites = hatchLocations(groups, types);
assert.equal(sites[0].type, 'TH');
assert.equal(sites.filter((s) => s.type === 'SZ').length, 3);
const crew = createEvaActor(suit, model);
assert(!model.getObjectByName('EVA_FOOT_RESTRAINT'));
for (const site of sites) {
  const env = createEvaObstacles(model, groups, site),
    door = articulateEvaHatch(site);
  const hatch = () => nativeFrameToMetres(model, site.module, site.pose);
  const original = site.door.matrix.clone();
  const closed = site.door.material;
  // Test the moving leaf itself, not just its pivot or the hatch frame.
  // In the native module mesh, Tianhe exits at +Z, Wentian/Shenzhou at -Z.
  const leaf = site.type === 'SZ' ? site.module.getObjectByName('SZ_EVA_DOOR') : site.door;
  leaf.geometry.computeBoundingBox();
  const centre = () =>
    site.module.worldToLocal(leaf.localToWorld(leaf.geometry.boundingBox.getCenter(new Vector3())));
  const rest = centre(),
    rotation = leaf.getWorldQuaternion(new Quaternion());
  for (const t of [0.1, 0.5, 1, 0.5, 0]) {
    door.set(t);
    const delta = centre().sub(rest).divideScalar(VIEW_UNITS_PER_METRE);
    if (!t) assert(delta.length() < 1e-7, site.id + ' must reseat its leaf');
    else {
      assert((site.type === 'TH' ? -delta.z : delta.z) > 0.05, site.id + ' must open inward');
      if (t === 1) {
        assert(Math.hypot(delta.x, delta.y) > 0.4, site.id + ' must swing to the side');
        const angle = rotation.angleTo(leaf.getWorldQuaternion(new Quaternion()));
        if (site.type === 'SZ') assert(Math.abs(angle - (100 * Math.PI) / 180) < 1e-7);
        else assert(angle >= Math.PI / 2);
      }
    }
  }
  door.set(1);
  if (site.type !== 'SZ') assert(!original.equals(site.door.matrix));
  const motion = createEvaMotion({ hatchFrame: hatch, sweep: env.sweep });
  const cabin = motion.state().position;
  assert(motion.command('exit').ok);
  const midPassage = motion.step(1.5);
  assert(midPassage.position.distanceTo(cabin) > 0.2);
  assert(motion.command('return').ok, site.id + ' mid-egress Home');
  assert(motion.state().position.equals(midPassage.position));
  const reversed = motion.step(12);
  assert.equal(reversed.mode, 'inside', site.id + ' ' + reversed.reason);
  assert(reversed.position.distanceTo(cabin) < 1e-6);
  assert(motion.command('exit').ok);
  const outside = motion.step(12);
  assert.equal(outside.mode, 'free', site.id + ' ' + outside.reason);
  crew.update(outside, 0.25);
  assert(crew.suit.visible);
  assert(!model.getObjectByName('EVA_FOOT_RESTRAINT'));
  assert(outside.position.distanceTo(new Vector3().setFromMatrixPosition(hatch())) < 1);
  motion.step(1, { right: 1 });
  motion.step(1);
  assert(motion.command('return').ok);
  const home = motion.step(50);
  assert.equal(home.mode, 'inside', site.id + ' ' + home.reason);
  crew.update(home, 0.3);
  assert(!crew.suit.visible);
  door.dispose();
  assert(site.door.matrix.elements.every((v, i) => Math.abs(v - original.elements[i]) < 1e-7));
  assert.equal(site.door.material, closed);
  assert(!model.getObjectByName('StationEvaAirlockInterior'));
}
// Exercise the original seven-axis arm and the flight-size, removable
// restraint. Start at each real opening of the default T configuration.
const live = new Group(),
  have = {},
  kinds = {},
  actual = describeAssembly(assemblyPresetSlots('full'));
const placements = placementMatrices(meta, actual),
  rigs = new Map(),
  exercises = new Map();
for (const row of actual.instances) {
  const g = station.scene.getObjectByName('module_' + row.type).clone(true);
  live.add(g);
  placements.get(row.id).decompose(g.position, g.quaternion, g.scale);
  have[row.id] = g;
  kinds[row.id] = row.type;
  const r = readArmRig(g, row.type);
  if (r) rigs.set(row.id, r);
}
live.updateMatrixWorld(true);
const colliders = stationObstacles(have, {});
const armSetup = {
  groups: have,
  rigs,
  exercise(id) {
    if (!exercises.has(id)) exercises.set(id, createArmExercise(rigs.get(id), null, colliders));
    return exercises.get(id);
  },
};
let operations = createStationArmOperations(armSetup);
operations.state('TH');
// End a sortie from the real Wentian hatch while the Tianhe arm is unfolding.
// The failed manual ingress may not cancel the installation request. A
// successful Home cancels the accessory, then saves the finished arm motion.
{
  const controls = () => ({ target: new Vector3(), update() {}, stopMotion() {}, enabled: true });
  const savedArm = [];
  const cabinHatch = hatchLocations(have, kinds).find((h) => h.id === 'TH_WENTIAN');
  const workspace = {
    evaEnd: (id) => operations.evaEnd(id),
    guardEva: (fn) => operations.guardEva(fn),
    prepareEva: (...args) => operations.prepareEva(...args),
    driveEva: (...args) => operations.driveEva(...args),
    pairEva: (large, small, separate) =>
      operations.command(large, separate ? 'separate' : 'assemble', small),
    pauseEvaPair: (pause) => (pause ? operations.stop() : operations.resume()),
    evaPairState: (id) => operations.state(id),
    tickEva: (dt) => operations.tick(dt),
    saveEva: () => savedArm.push(operations.busy),
  };
  const camera = new PerspectiveCamera(),
    mainControls = controls();
  const session = createEvaSession(
    {
      api: {
        model: live,
        groups: have,
        types: kinds,
        rig: {},
        tags: {},
        scene: new Group(),
        state: { slots: actual.slots },
        camera,
        controls: mainControls,
        resize() {},
      },
      capabilities: { assembly: true },
      tracker: {
        occluders: Object.fromEntries(
          Object.entries(have).map(([id, group]) => [id, { box: new Box3().setFromObject(group) }])
        ),
      },
      stationArms: { loadEva: async () => workspace },
      view: 'follow',
      setView() {},
      spaceCamera: camera.clone(),
      orbitControls: controls(),
      update() {},
      render() {},
    },
    () => {}
  );
  const packed = gzipSync(
    await readFile(new URL('../assets/spacecraft/feitian-eva.glb', import.meta.url))
  );
  globalThis.document = {
    getElementById: () => ({
      textContent: JSON.stringify({ feitianEva: packed.toString('base64') }),
    }),
  };
  try {
    assert(await session.open('TH_WENTIAN'));
  } finally {
    delete globalThis.document;
  }
  assert(session.command('exit').ok);
  session.tick(1.3);
  session.view('helmet');
  assert(session.close().ok);
  assert.equal(session.read().mode, 'entering');
  session.tick(12);
  const hatchTarget = new Vector3(0, 0.18, 0)
    .applyMatrix4(nativeFrameToMetres(live, cabinHatch.module, cabinHatch.pose))
    .multiplyScalar(VIEW_UNITS_PER_METRE);
  assert(mainControls.target.distanceTo(live.localToWorld(hatchTarget)) < 1e-5);
  session.tick(0.6);
  assert(!session.active);
  assert.deepEqual(session.read().hatches, []);

  assert(await session.open('TH_WENTIAN'));
  assert(session.selectSupport('TH').ok);
  assert(session.command('exit').ok);
  session.tick(15);
  assert.equal(session.read().mode, 'holding');
  assert(!session.command('toggle-door').ok);
  assert(session.command('toggle-lamp').ok);
  session.view('helmet');
  assert(live.getObjectByName('EvaHelmetLight').visible);
  assert(!live.getObjectByName('EVA_SUIT').visible);
  assert.equal(camera.near, 0.025, 'Keep nearby handholds visible in the helmet camera');
  session.view('follow');
  // The metal tube must not flash through the outer insulation when
  // orbiting the actual station at the maximum EVA zoom distance.
  const closeEye = camera.position.clone();
  for (const metres of [50, 100, 250]) {
    camera.position.copy(mainControls.target);
    camera.position.z += metres * VIEW_UNITS_PER_METRE;
    session.tick(0.01);
    const boom = rigs.get('TH').root.getObjectByName('ARM_TH_boom_A_2');
    const range = camera.position.distanceTo(
      new Box3().setFromObject(boom).getCenter(new Vector3())
    );
    assert(range < camera.far && range > camera.near);
    assert(depthStepAtDistance(range, camera.near, camera.far) / VIEW_UNITS_PER_METRE < 0.0005);
  }
  camera.position.copy(closeEye);
  session.command('release-rail');
  session.tick(12);
  // A piloted station can move in the orbit scene while the suit and
  // camera remain at rest relative to the actual host module.
  const eye = live.worldToLocal(camera.position.clone());
  const aim = live.worldToLocal(mainControls.target.clone());
  live.position.set(81, -19, 5);
  live.rotation.set(-0.3, 0.41, 0.8);
  session.tick(0.1);
  assert(eye.distanceTo(live.worldToLocal(camera.position.clone())) < 1e-7);
  assert(aim.distanceTo(live.worldToLocal(mainControls.target.clone())) < 1e-7);
  live.position.set(0, 0, 0);
  live.rotation.set(0, 0, 0);
  session.tick(0.1);
  assert(session.command('toggle-door').ok);
  session.tick(1);
  assert.equal(session.read().hatchAmount, 0);
  session.input({ up: 1 });
  session.tick(0.9);
  session.input({});
  assert(session.command('install-foot').ok);
  assert(operations.busy);
  assert.equal(session.command('enter').reason, 'hatch-out-of-range');
  assert(session.read().installing);
  assert(session.close().ok);
  assert(!session.read().installing);
  session.tick(20);
  assert.equal(session.read().mode, 'inside');
  assert(operations.busy && !savedArm.length);
  for (let i = 0; i < 300 && session.active; i++) session.tick(0.25);
  assert(!session.active);
  assert.deepEqual(savedArm, [false]);
  assert(!live.getObjectByName('EVA_FOOT_RESTRAINT'));

  finishWork('TH', 'park');
  assert(await session.open('TH_WENTIAN'));
  assert(session.selectSupport('TH').ok);
  assert(session.command('exit').ok);
  session.tick(12);
  session.command('release-rail');
  session.tick(12);
  assert(session.command('install-foot').ok);
  session.tick(0.1);
  session.abortForAssembly();
  assert(!session.active && operations.busy);
  const stored = JSON.parse(JSON.stringify(operations.snapshot()));
  stored.job.paused = true;
  operations = createStationArmOperations({ ...armSetup, saved: stored });
  assert(await session.open('TH_WENTIAN'));
  assert(!session.read().armMoving, 'An explicitly paused arm must stay paused');
  session.close();
  operations.resume();
  assert(await session.open('TH_WENTIAN'));
  assert(session.read().armMoving && session.read().supportId === 'TH');
  for (let i = 0; i < 300 && operations.busy; i++) session.tick(0.25);
  assert(!operations.busy && !session.read().armMoving);
  assert(!session.read().footInstalled && !session.read().installing);
  assert.deepEqual(savedArm, [false, true, false]);
  session.close();

  finishWork('TH', 'park');
  assert(operations.command('TH', 'deploy').ok);
  assert(await session.open('TH_WENTIAN'));
  assert(!session.read().armMoving, 'A manual arm-workbench job belongs to that workbench');
  session.tick(20);
  assert(operations.busy);
  session.close();
  for (let i = 0; i < 300 && operations.busy; i++) operations.tick(0.25);
  // Default Tianhe sortie, including all workbench/session ownership changes.
  // The support is the real small-arm tip after joining, even if TH was selected.
  finishWork('TH', 'park');
  assert(await session.open());
  assert.equal(session.read().hatchId, 'TH');
  assert(session.command('pair').ok);
  assert(!session.command('exit').ok && !session.selectHatch('TH_WENTIAN').ok);
  assert(session.command('pause-pair').ok);
  session.tick(1);
  assert(session.read().pairing.paused);
  assert(session.command('pause-pair').ok);
  function until(predicate) {
    for (let i = 0; i < 2400; i++) {
      const s = session.read();
      assert(!s.reason, s.reason);
      if (predicate(s)) return s;
      session.tick(0.3);
    }
    assert.fail(JSON.stringify(session.read()));
  }
  assert.equal(until((s) => !s.pairing).supportId, 'TH_WENTIAN');
  assert(session.command('exit').ok);
  until((s) => s.mode === 'holding');
  assert(session.read().canApproach && session.read().canSelectSupport);
  assert(session.command('pickup-current').ok);
  assert(session.command('pickup-hatch').ok);
  const hatch = hatchLocations(have, kinds).find((h) => h.id === 'TH');
  const hover = new Vector3(0, 0.72, 0).applyMatrix4(
    nativeFrameToMetres(live, hatch.module, hatch.pose)
  );
  const pickupRange = () =>
    new Vector3()
      .setFromMatrixPosition(
        nativeFrameToMetres(live, operations.evaEnd('TH_WENTIAN').tip).multiply(
          crew.offsetFor('WT')
        )
      )
      .distanceTo(hover);
  const beforePickup = pickupRange();
  assert(!session.command('pair').ok);
  assert(session.command('install-foot').ok);
  until((s) => {
    assert.equal(s.mode, 'holding');
    if (s.armMoving) assert(!live.getObjectByName('EVA_FOOT_RESTRAINT'));
    return s.footInstalled;
  });
  assert(pickupRange() < beforePickup - 0.3);
  assert(session.command('approach-foot').ok);
  until((s) => s.canLock);
  assert(session.command('dock-foot').ok);
  const locked = until((s) => s.canRide);
  assert(!session.command('remove-foot').ok);
  session.input({ armRoll: 1, group: 'both' });
  session.tick(0.05);
  session.input({});
  const turned = session.read();
  assert(turned.canRide && !turned.reason && !turned.rcs);
  assert(
    new Vector3()
      .fromArray(turned.hatchVector)
      .distanceTo(new Vector3().fromArray(locked.hatchVector)) < 0.001
  );
  assert(Math.hypot(...turned.angularVelocity) > 0.1);
  assert(session.command('leave-foot').ok);
  assert(!session.command('remove-foot').ok);
  until((s) => s.canRemoveFoot);
  assert(session.command('remove-foot').ok);
  assert(session.command('return').ok);
  until((s) => s.mode === 'inside');
  session.tick(1);
  assert(session.command('pair').ok);
  assert.equal(until((s) => !s.pairing).supports.length, 2);
  session.close();
  finishWork('TH', 'park');
  finishWork('TH_WENTIAN', 'park');
  // A complete non-propulsive sortie. Keep the boots locked throughout the
  // reverse joint sweep and stop at the same pickup pose before dismounting.
  assert(await session.open());
  assert(session.selectSupport('TH').ok);
  assert(session.command('exit').ok);
  const withoutJets = (condition) =>
    until((s) => {
      assert(!s.rcs && !s.thrusters && !s.backpack, 'rail transfer must not deploy the pack');
      return condition(s);
    });
  withoutJets((s) => s.mode === 'holding');
  assert.equal(operations.evaEnd('TH').zenithLocked, false);
  assert(session.command('pickup-current').ok);
  for (const verb of ['climb-foot', 'approach-foot', 'install-foot']) {
    assert.equal(session.command(verb).reason, 'zenith-required');
    assert(!session.read().installing && !session.read().canLock && !operations.busy);
    assert.equal(session.read().mode, 'holding');
  }
  assert(session.command('pickup-hatch').ok);
  assert(session.command('climb-foot').ok);
  assert(session.read().changingBase);
  withoutJets((s) => {
    if (!s.zenithLocked || s.armMoving) {
      assert(!live.getObjectByName('EVA_FOOT_RESTRAINT'));
      assert.equal(s.mode, 'holding');
    }
    return s.mode === 'climbing';
  });
  const picked = operations.evaEnd('TH');
  assert(picked.zenithLocked && operations.state('TH').base === 'TH:TH_BARREL');
  for (const node of [picked.elbow, picked.tip]) {
    const relative = nativeFrameToMetres(live, hatch.module, hatch.pose)
      .invert()
      .multiply(nativeFrameToMetres(live, node));
    assert(relative.elements[13] > 0, 'arm must reach from above the core');
  }
  assert(session.command('brake').ok);
  const stopped = session.read().climbProgress;
  session.tick(1);
  assert.equal(session.read().climbProgress, stopped);
  assert(session.command('resume-climb').ok);
  withoutJets((s) => s.mode === 'ready-foot');
  assert(session.command('dock-foot').ok);
  const boardingPose = session.read().quaternion;
  session.input({ armRoll: 1 });
  session.tick(0.08);
  session.input({});
  assert.notDeepEqual(session.read().quaternion, boardingPose);
  assert(session.command('toggle-door').ok);
  session.tick(1);
  assert(session.command('climb-home').ok);
  assert(session.read().retracing && session.read().mode === 'on-foot');
  assert(!session.command('leave-foot').ok);
  assert(session.command('brake').ok);
  assert(!session.read().retracing && session.read().canRide);
  assert(session.command('return').ok);
  const arrived = withoutJets((s) => s.mode === 'climbing');
  assert(arrived.climbHome && !arrived.shut);
  assert(
    new Quaternion()
      .fromArray(boardingPose)
      .angleTo(new Quaternion().fromArray(arrived.quaternion)) < 1e-5
  );
  withoutJets((s) => s.mode === 'inside');
  session.tick(1);
  session.close();
  finishWork('TH', 'park');
  finishWork('TH', 'deploy');
}
assert(!operations.busy && !operations.reason);
const worn = createEvaActor(suit, live);
// Use the physical roll joint and hand-eye camera to define "forward".
// Check both support choices, including the original shoulder after joining.
function checkFacing(rig, tip, feet) {
  const wrist = tip === rig.tip;
  const joint = rig.joints[wrist ? 6 : 0].node;
  const camera = wrist ? rig.wrist : rig.baseCamera;
  const front = tip
    .getWorldPosition(new Vector3())
    .sub(joint.getWorldPosition(new Vector3()))
    .normalize();
  const rider = new Vector3(0, 0, 1).transformDirection(feet).transformDirection(live.matrixWorld);
  camera.updateWorldMatrix(true, false);
  const optical = new Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
  assert(rider.dot(front) > 0.99999 && rider.dot(optical) > 0.99999, tip.name);
}
for (const id of ['TH', 'TH_WENTIAN']) {
  const rig = rigs.get(id);
  for (const tip of [rig.tip, rig.baseTip])
    checkFacing(rig, tip, nativeFrameToMetres(live, tip).multiply(worn.offsetFor(rig.type)));
}
const liveTip = operations.tool('TH').tip;
const foot = () => nativeFrameToMetres(live, liveTip).multiply(worn.offset);
worn.placeRestraint(nativeFrameToMetres(live, liveTip), 1);
for (const site of hatchLocations(have, kinds)) {
  const obstacles = createEvaObstacles(live, have, site);
  obstacles.updateEquipment(worn.restraint);
  const pilot = createEvaMotion({
    hatchFrame: () => nativeFrameToMetres(live, site.module, site.pose),
    footFrame: foot,
    sweep: obstacles.sweep,
  });
  function approachFoot() {
    assert(pilot.command('exit').ok);
    pilot.step(12);
    assert(pilot.command('approach-foot').ok, site.id);
    for (let i = 0; i < 700 && pilot.state().mode === 'approaching-foot'; i++) pilot.step(0.25);
    assert.equal(pilot.state().mode, 'free', site.id);
    assert(pilot.state().lockReady, site.id);
  }
  function returnToCabin() {
    assert(pilot.command('return').ok);
    for (let i = 0; i < 700 && pilot.state().mode !== 'inside'; i++) pilot.step(0.25);
    assert.equal(pilot.state().mode, 'inside', site.id + ' ' + pilot.state().reason);
  }
  approachFoot();
  if (site.type === 'WT') {
    // The pilot may decide to turn back while still 7 cm above the real
    // boot restraints, before locking them.
    returnToCabin();
    approachFoot();
  }
  assert(pilot.command('dock-foot').ok);
  pilot.step(5);
  assert.equal(pilot.state().mode, 'on-foot', site.id);
  assert(pilot.state().position.distanceTo(new Vector3().setFromMatrixPosition(foot())) < 0.001);
  if (site.type === 'WT') {
    const before = pilot.state().position;
    assert(operations.jogTool('TH', { forward: -1 }, 0.08).moved);
    obstacles.refresh();
    worn.placeRestraint(nativeFrameToMetres(live, liveTip), 1);
    obstacles.updateEquipment(worn.restraint);
    pilot.step(0.05);
    assert(pilot.state().position.distanceTo(before) > 0.004);
    assert(pilot.command('leave-foot').ok);
    assert.equal(pilot.step(0.05).mode, 'free');
  }
  returnToCabin();
}
const wt = 'TH_WENTIAN';
const smallHatch = hatchLocations(have, kinds).find((site) => site.type === 'WT');
function finishWork(id, command, site) {
  assert(operations.command(id, command, site).ok, command);
  for (let i = 0; i < 2400 && operations.busy; i++) operations.tick(0.35);
  assert(!operations.busy && !operations.reason, command + ' ' + operations.reason);
}
function verifySmallRide(id, workingEnd, combined) {
  const end = operations.evaEnd(id);
  assert(end.ready && end.kind === 'WT' && end.id === wt);
  assert.equal(end.workingEnd, workingEnd);
  assert.equal(end.combined, combined);
  const small = rigs.get(wt);
  assert.equal(end.tip, workingEnd === 'wrist' ? small.tip : small.baseTip);
  const prefix = workingEnd === 'wrist' ? 'ARM_WT_' : 'ARM_WT_BASE_';
  const head = small.root.getObjectByName(prefix + 'FACE');
  const hardParts = [];
  for (const root of [
    head,
    ...[1, 2, 3].map((n) => small.root.getObjectByName(prefix + 'GRIP_' + n)),
  ])
    root.traverse((o) => {
      if (o.isMesh) hardParts.push(o);
    });
  let feet;
  const tip = () => nativeFrameToMetres(live, end.tip);
  let gap = Infinity;
  for (let i = 0; i <= 8; i++) {
    feet = worn.placeRestraint(tip(), i / 8, end.kind);
    live.updateMatrixWorld(true);
    const collar = worn.restraint.getObjectByName('EVA_WT_COLLAR');
    assert(collar, 'The temporary shoe is installed only on the small end');
    meshBoundsTree(collar.geometry);
    const inverse = collar.matrixWorld.clone().invert();
    for (const part of hardParts) {
      meshBoundsTree(part.geometry);
      const toBand = inverse.clone().multiply(part.matrixWorld);
      assert(
        !collar.geometry.boundsTree.intersectsGeometry(part.geometry, toBand),
        'Open jaws and housing must admit the sleeve ' + part.name
      );
      if (i === 8) {
        const nearest = collar.geometry.boundsTree.closestPointToGeometry(
          part.geometry,
          toBand,
          {},
          undefined,
          0,
          0.002
        );
        if (nearest) gap = Math.min(gap, nearest.distance);
      }
    }
  }
  assert(gap > 0.0001 && gap < 0.001, 'The sleeve must fit the real metal ring on either free end');
  assert(feet.equals(tip().multiply(worn.offsetFor('WT'))));
  verifyRide(id, end, feet, smallHatch);
}
function verifyRide(id, end, feet, site) {
  checkFacing(rigs.get(end.id), end.tip, feet);
  const obstacles = createEvaObstacles(live, have, site);
  obstacles.updateEquipment(worn.restraint);
  const pilot = createEvaMotion({
    hatchFrame: () => nativeFrameToMetres(live, site.module, site.pose),
    footFrame: () => feet,
    sweep: obstacles.sweep,
  });
  function advance(command, mode) {
    assert(pilot.command(command).ok, command);
    for (let i = 0; i < 700 && pilot.state().mode !== mode; i++) pilot.step(0.25);
    assert.equal(pilot.state().mode, mode, command + ' ' + pilot.state().reason);
  }
  advance('exit', 'free');
  advance('approach-foot', 'free');
  assert(pilot.state().lockReady);
  advance('dock-foot', 'on-foot');
  const prior = pilot.state().position;
  const jog = operations.driveEva(id, { forward: -1 }, 0.08, {
    bootOffset: worn.offsetFor(end.kind),
    payloadObstruction(before, after) {
      obstacles.refresh();
      const relativeFeet = (m) => {
        const p = new Vector3().setFromMatrixPosition(m).multiplyScalar(0.2);
        return new Matrix4().extractRotation(m).setPosition(p).multiply(worn.offsetFor(end.kind));
      };
      const a = relativeFeet(before),
        b = relativeFeet(after);
      for (const [part, y, r] of [
        ['boots', 0.29, 0.22],
        ['body', 0.89, 0.34],
        ['helmet', 1.47, 0.29],
      ]) {
        const block = obstacles.sweep(
          new Vector3(0, y, 0).applyMatrix4(a),
          new Vector3(0, y, 0).applyMatrix4(b),
          r,
          { part, passage: 'foot' }
        );
        if (block) return block;
      }
      return null;
    },
  });
  assert(jog.moved, end.workingEnd + ' ' + jog.reason);
  feet = worn.placeRestraint(nativeFrameToMetres(live, end.tip), 1, end.kind);
  checkFacing(rigs.get(end.id), end.tip, feet);
  obstacles.refresh();
  obstacles.updateEquipment(worn.restraint);
  assert(pilot.step(0.05).position.distanceTo(prior) > 0.012);
  advance('leave-foot', 'free');
  advance('return', 'inside');
  worn.placeRestraint(null);
  assert(!live.getObjectByName('EVA_WT_REMOVABLE_SHOE'));
  verifyAxial(id);
}
// Seat the axial flange, ride and return on both independent ends and
// on the coupled arm. Check the real open jaws, locks and bearing faces.
function verifyAxial(id) {
  const site = hatchLocations(have, kinds)[0];
  const env = createEvaObstacles(live, have, site);
  const end = operations.evaEnd(id);
  const label = end.kind + ' ' + end.workingEnd + (end.combined ? ' pair' : '');
  const blocked = () => worn.boardingObstruction(end, 'axial', env);
  assert(operations.prepareEva(end.id, 'axial', blocked).ok, label);
  for (let i = 0; i < 500 && operations.busy; i++) operations.tick(0.25);
  assert(!operations.busy && !operations.reason && !blocked(), label);
  const terminal = rigs.get(end.id).root;
  const prefix = 'ARM_' + end.kind + (end.workingEnd === 'wrist' ? '_' : '_BASE_');
  const parts = [];
  for (const name of [
    'FACE',
    'DRAW',
    'SNARE_RING',
    'GRIP_1',
    'GRIP_2',
    'GRIP_3',
    'LOCK_1',
    'LOCK_2',
    'LOCK_3',
    'LOCK_4',
  ]) {
    terminal.getObjectByName(prefix + name)?.traverseVisible((node) => {
      if (node.isMesh) parts.push(node);
    });
  }
  const tip = nativeFrameToMetres(live, end.tip);
  let feet,
    gap = Infinity;
  for (const progress of [0, 0.55, 0.87, 1]) {
    feet = worn.placeRestraint(tip, progress, end.kind, 'axial');
    live.updateMatrixWorld(true);
    const adapter = worn.restraint.getObjectByName('EVA_AXIAL_ADAPTER');
    for (const plate of adapter.children) {
      const tree = meshBoundsTree(plate.geometry);
      for (const part of parts) {
        meshBoundsTree(part.geometry);
        const local = plate.matrixWorld.clone().invert().multiply(part.matrixWorld);
        assert(!tree.intersectsGeometry(part.geometry, local), label + ' ' + part.name);
        if (progress === 1 && plate.name === 'EVA_AXIAL_FLANGE') {
          const near = tree.closestPointToGeometry(part.geometry, local, {}, undefined, 0, 0.01);
          if (near) gap = Math.min(gap, near.distance);
        }
      }
    }
  }
  assert(gap > 0.0001 && gap < 0.001, label + ' axial face fit');
  const outward = new Vector3(0, 0, -1).transformDirection(tip);
  assert(new Vector3(0, 1, 0).transformDirection(feet).distanceTo(outward) < 1e-6);
  assert(Math.abs(new Vector3(0, 0, 1).transformDirection(feet).dot(outward)) < 1e-6);
  env.updateEquipment(worn.restraint);
  const pilot = createEvaMotion({
    hatchFrame: () => nativeFrameToMetres(live, site.module, site.pose),
    footFrame: () => feet,
    sweep: env.sweep,
  });
  for (const [action, mode] of [
    ['exit', 'free'],
    ['approach-foot', 'free'],
    ['dock-foot', 'on-foot'],
    ['return', 'inside'],
  ]) {
    assert(pilot.command(action).ok, label + ' ' + action);
    for (let i = 0; i < 700 && pilot.state().mode !== mode; i++) pilot.step(0.25);
    assert.equal(pilot.state().mode, mode, label + ' ' + action + ' ' + pilot.state().reason);
  }
  worn.placeRestraint(null);
  assert(!live.getObjectByName('EVA_AXIAL_ADAPTER'));
}
worn.placeRestraint(null);
verifyAxial('TH');
finishWork('TH', 'park');
// Exercise taught targets through the real motor queue and recheck the
// folded-pod route with the actual adapter installed, not a virtual tip.
function verifyPickup(id, hatchId, mounting) {
  const end = operations.evaEnd(id);
  const site = hatchLocations(have, kinds).find((s) => s.id === hatchId);
  const door = articulateEvaHatch(site);
  door.set(1);
  const env = createEvaObstacles(live, have, site);
  const rails = createHandrails(worn, live, have, site);
  const hatchFrame = () => nativeFrameToMetres(live, site.module, site.pose);
  const feet = () =>
    nativeFrameToMetres(live, end.tip).multiply(worn.offsetFor(end.kind, mounting));
  const pilot = createEvaMotion({
    hatchFrame,
    footFrame: feet,
    gripHeight: hatchGrip(worn, site.type, hatchFrame()).height,
    sweep: env.sweep,
  });
  const blocked = (arriving) =>
    worn.boardingObstruction(end, mounting, env, true) ||
    (arriving && !rails.planClimb(pilot.hatchGrip(), null, feet(), pilot.climbClear, env.sweep));
  const distance = () =>
    new Vector3()
      .setFromMatrixPosition(feet())
      .distanceTo(new Vector3().applyMatrix4(hatchFrame()));
  const result = operations.prepareEva(end.id, mounting, blocked, {
    hatchId,
    climb: true,
    distance,
  });
  assert(result.ok, result.reason);
  for (let i = 0; i < 2400 && operations.busy; i++) operations.tick(0.3);
  assert(!operations.busy && !operations.reason && distance() < 2.5);
  worn.placeRestraint(nativeFrameToMetres(live, end.tip), 1, end.kind, mounting);
  env.updateEquipment(worn.restraint);
  assert(!blocked(true), id + ' at ' + hatchId + ' ' + mounting);
  worn.placeRestraint(null);
  rails.dispose();
  door.dispose();
}
finishWork('TH', 'zenith');
verifyPickup('TH', 'TH', 'side');
finishWork('TH', 'park');
finishWork('TH', 'grapple', 'TH:TH_RESOURCE');
finishWork('TH', 'step');
finishWork('TH', 'deploy');
// Back off the shell before mounting the freed shoulder: the ordinary
// unberthing stroke makes room for the jaws but not a standing astronaut.
for (let i = 0; i < 32; i++) assert(operations.jogTool('TH', { forward: -1 }, 0.12).moved);
const reverseEnd = operations.evaEnd('TH');
assert.equal(reverseEnd.workingEnd, 'shoulder');
verifyRide(
  'TH',
  reverseEnd,
  worn.placeRestraint(nativeFrameToMetres(live, reverseEnd.tip), 1, 'TH'),
  hatchLocations(have, kinds)[0]
);
finishWork('TH', 'park');
assert(operations.evaEnd(wt).needsDeploy);
finishWork(wt, 'deploy');
verifySmallRide(wt, 'wrist', false);
verifyPickup(wt, wt, 'axial');
finishWork(wt, 'park');
finishWork(wt, 'grapple', wt + ':WT_AFT');
finishWork(wt, 'step');
finishWork(wt, 'deploy');
verifySmallRide(wt, 'shoulder', false);
finishWork(wt, 'park');
finishWork('TH', 'assemble', wt);
verifySmallRide('TH', 'shoulder', true);
verifyPickup('TH', 'TH', 'side');
worn.dispose();
const tip = new Matrix4().makeRotationX(0.5).setPosition(3, 4, 5);
const attached = crew.placeRestraint(tip, 1);
assert.equal(model.getObjectByName('EVA_FOOT_RESTRAINT'), crew.restraint);
assert(attached.equals(tip.clone().multiply(crew.offset)));
crew.placeRestraint(null);
assert(!model.getObjectByName('EVA_FOOT_RESTRAINT'));
// Measure the rendered model including latches and gloves, not just the
// body proxies. Use the rotated host to catch misplaced scale/pose origins.
{
  const pose = createEvaMotion({ hatchFrame: () => tip }).state();
  const plumes = crew.suit.getObjectByName('EVA_RCS_PLUMES');
  const p = new Vector3(),
    local = new Matrix4();
  for (const mode of ['exiting', 'entering']) {
    for (let sample = 0; sample <= 32; sample++) {
      crew.update({ ...pose, mode }, 0.25);
      crew.suit.updateWorldMatrix(true, true);
      const inverse = crew.suit.matrixWorld.clone().invert();
      let radiusSq = 0;
      crew.suit.traverseVisible((mesh) => {
        if (!mesh.isMesh) return;
        local.multiplyMatrices(inverse, mesh.matrixWorld);
        const vertices = mesh.geometry.attributes.position;
        for (let i = 0; i < vertices.count; i++) {
          p.fromBufferAttribute(vertices, i).applyMatrix4(local);
          radiusSq = Math.max(radiusSq, p.x * p.x + p.z * p.z);
        }
      });
      assert(Math.sqrt(radiusSq) < 0.425, 'Folded suit must clear the Tianhe hatch');
    }
  }
  const firing = { ...pose, mode: 'free', rcs: true, jets: EVA_JETS.map(() => 0.1) };
  for (const backpack of [0, 0.5, 1]) {
    crew.update({ ...firing, backpack }, 0.3);
    assert.equal(plumes.count, backpack === 1 ? EVA_JETS.length : 0);
    for (const side of [-1, 1]) {
      const pod = crew.suit.getObjectByName(side > 0 ? 'EVA_PACK_L' : 'EVA_PACK_R');
      assert(pod.position.distanceTo(evaPodCenter(side, backpack)) < 1e-7);
    }
  }
  crew.suit.updateWorldMatrix(true, true);
  const frame = crew.suit.matrixWorld.clone().invert();
  EVA_JETS.forEach(({ origin, exhaust }, i) => {
    const nozzle = crew.suit.getObjectByName('EVA_JET_' + String(i).padStart(2, '0'));
    local.multiplyMatrices(frame, nozzle.matrixWorld);
    assert(p.setFromMatrixPosition(local).distanceTo(origin) < 1e-6);
    assert(p.set(0, 1, 0).transformDirection(local).distanceTo(exhaust) < 1e-6);
    plumes.getMatrixAt(i, local);
    assert(p.setFromMatrixPosition(local).distanceTo(origin) < 1e-7);
    assert(p.set(0, 1, 0).transformDirection(local).distanceTo(exhaust) < 1e-7);
  });
  crew.update({ ...firing, backpack: 1, rcs: false }, 0.3);
  assert(!plumes.visible);
  crew.update({ ...firing, backpack: 1, mode: 'on-foot' }, 0.3);
  assert(!plumes.visible);
  for (const hand of ['L', 'R']) {
    const boot = crew.suit.getObjectByName('EVA_BOOT_' + hand);
    const original = suit.scene.getObjectByName(boot.name);
    assert(
      crew.suit
        .worldToLocal(boot.getWorldPosition(p))
        .distanceTo(original.getWorldPosition(new Vector3())) < 1e-6,
      'Soles stay at the measured restraint anchors'
    );
  }
}
// Handholds come from real station hardware. Validate the IK against
// the rendered glove on a rotated host, after applying the live animation.
for (const type of ['TH', 'WT']) {
  const site = sites.find((s) => s.type === type);
  const env = createEvaObstacles(model, groups, site);
  const door = articulateEvaHatch(site);
  door.set(1);
  const rails = createHandrails(crew, model, groups, site);
  const m = createEvaMotion({
    hatchFrame: () => nativeFrameToMetres(model, site.module, site.pose),
    sweep: env.sweep,
  });
  assert(m.command('exit').ok);
  const outside = m.step(15);
  assert.equal(
    rails.find(outside, () => false, env.sweep),
    null
  );
  const c = rails.find(outside, m.railClear, env.sweep);
  assert.equal(c?.id, site.id);
  assert(c.distance < 2.2);
  assert.match(c.name, type === 'TH' ? /FLARED_GUARD/ : /adjacent_handhold/);
  rails.pose(outside, c);
  const mark = crew.metres.getObjectByName('EVA_RAIL_TARGET');
  assert(mark.visible);
  assert(m.command('grab-rail', c).ok);
  const held = m.step(15);
  assert.equal(held.mode, 'on-rail');
  crew.update(held, 0.3);
  const glove = crew.suit.getObjectByName('EVA_HAND_' + c.hand);
  const rest = glove.quaternion.clone();
  rails.pose(held, c);
  assert(!mark.visible);
  const grip = new Vector3(c.hand === 'L' ? -0.04 : 0.04, -0.118, 0.023);
  crew.metres.worldToLocal(glove.localToWorld(grip));
  assert(grip.distanceTo(c.point) < 1e-6);
  const heldWrist = glove.quaternion.clone();
  rails.restore();
  assert(glove.quaternion.equals(rest));
  assert(m.command('release-rail').ok);
  rails.pose(m.state(), null, 0.1);
  assert(glove.quaternion.angleTo(rest) < heldWrist.angleTo(rest));
  assert(glove.quaternion.angleTo(rest) > 0.05, 'Wrist eases back when released');
  rails.restore();
  rails.pose(m.state(), null, 0.12);
  assert(glove.quaternion.equals(rest));
  assert(m.command('return').ok);
  assert.equal(m.step(45).mode, 'inside');

  const v = (...xyz) => new Vector3(...xyz);
  const feet =
    type === 'TH'
      ? new Matrix4()
          .makeBasis(v(0, 1, 0), v(1, 0, 0), v(0, 0, -1))
          .setPosition(-2.002, 0.212, 2.128)
          .premultiply(new Matrix4().makeRotationZ((-32 * Math.PI) / 180))
      : new Matrix4()
          .makeBasis(v(-1, 0, 0), v(0, -1, 0), v(0, 0, 1))
          .setPosition(-0.212, -10.887, -2.039);
  const hatch = nativeFrameToMetres(model, site.module, site.pose);
  const handles = hatchGrip(crew, type, hatch);
  const climber = createEvaMotion({
    hatchFrame: () => hatch,
    gripHeight: handles.height,
    footFrame: () => feet,
    sweep: env.sweep,
  });
  const plan = (end) =>
    rails.planClimb(climber.hatchGrip(), null, end, climber.climbClear, env.sweep);
  const route = plan(feet);
  assert(route && route.length >= 4, type + ' needs an exterior handhold before the plate');
  assert.equal(plan(feet.clone().setPosition(5, 6, 19)), null);
  assert(climber.command('exit').ok);
  assert.equal(climber.step(15).mode, 'holding');
  assert(climber.command('climb-foot', route).ok);
  let s;
  for (let i = 0; i < 1000; i++) {
    s = climber.step(0.05);
    assert(!s.rcs && !s.thrusters && !s.reason);
    rails.restore();
    crew.update(s, 0.05);
    rails.pose(s, null);
    const line = crew.metres.getObjectByName('EVA_CLIMB_TETHER');
    assert(line.visible && line.scale.y <= 1.66);
    if (s.mode === 'ready-foot') break;
  }
  assert(s.lockReady && s.mode === 'ready-foot');
  const target = route.at(-1);
  const hand = crew.suit.getObjectByName('EVA_HAND_' + target.hand);
  const pad = v(target.hand === 'L' ? -0.04 : 0.04, -0.118, 0.023);
  crew.metres.worldToLocal(hand.localToWorld(pad));
  assert(pad.distanceTo(target.point) < 1e-6, type + ' palm must stay on the real bar');
  assert(climber.command('dock-foot').ok);
  assert(climber.command('climb-home', route).ok);
  assert.equal(climber.step(45).mode, 'inside');
  rails.restore();
  handles.dispose();
  rails.dispose();
  assert(!crew.metres.getObjectByName('EVA_CLIMB_TETHER'));
  assert(!crew.metres.getObjectByName('EVA_RAIL_TARGET'));
  door.dispose();
}
crew.dispose();
assert(!model.getObjectByName('StationEvaCrew'));
console.log(
  'Real hatch reversals, interrupted EVA deployments, hull sweeps, drift and return passed. Crew rode the Tianhe wrist, both independent Wentian ends, and the coupled arm with its removable collar.'
);
