import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { Group, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { meshBoundsTree } from '../src/mesh-bounds-tree.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../src/assembly.js';
import { VIEW_UNITS_PER_METRE } from '../src/missions.js';
import {
  hatchLocations,
  nativeFrameToMetres,
  createEvaObstacles,
} from '../src/station-eva-environment.js';
import { articulateEvaHatch } from '../src/station-eva-hatch.js';
import { createEvaActor } from '../src/station-eva-actor.js';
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
    prepareEva: (id) => operations.prepareEva(id),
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
  session.command('release-rail');
  session.tick(12);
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
  session.command('release-rail');
  until((s) => s.mode === 'free');
  assert(!session.command('pair').ok);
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
  finishWork('TH', 'deploy');
}
assert(!operations.busy && !operations.reason);
const worn = createEvaActor(suit, live);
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
  const obstacles = createEvaObstacles(live, have, smallHatch);
  obstacles.updateEquipment(worn.restraint);
  const pilot = createEvaMotion({
    hatchFrame: () => nativeFrameToMetres(live, smallHatch.module, smallHatch.pose),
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
    payloadObstruction(before, after) {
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
  assert(jog.moved, workingEnd + ' ' + jog.reason);
  feet = worn.placeRestraint(tip(), 1, end.kind);
  obstacles.refresh();
  obstacles.updateEquipment(worn.restraint);
  assert(pilot.step(0.05).position.distanceTo(prior) > 0.012);
  advance('leave-foot', 'free');
  advance('return', 'inside');
  worn.placeRestraint(null);
  assert(!live.getObjectByName('EVA_WT_REMOVABLE_SHOE'));
}
worn.placeRestraint(null);
finishWork('TH', 'park');
assert(operations.evaEnd(wt).needsDeploy);
finishWork(wt, 'deploy');
verifySmallRide(wt, 'wrist', false);
finishWork(wt, 'park');
finishWork(wt, 'grapple', wt + ':WT_AFT');
finishWork(wt, 'step');
finishWork(wt, 'deploy');
verifySmallRide(wt, 'shoulder', false);
finishWork(wt, 'park');
finishWork('TH', 'assemble', wt);
verifySmallRide('TH', 'shoulder', true);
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
crew.dispose();
assert(!model.getObjectByName('StationEvaCrew'));
console.log(
  'Real hatch reversals, interrupted EVA deployments, hull sweeps, drift and return passed. Crew rode the Tianhe wrist, both independent Wentian ends, and the coupled arm with its removable collar.'
);
