import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { laboratoryRelocation } from '../src/assembly.js';
import { relocateArmMemory, relocationArmBusy } from '../src/station-arm-relocation.js';
import { createStationTransposition } from '../src/station-transposition.js';

const raw = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
  ''
);
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const templates = Object.fromEntries(
  Object.keys(meta.modules).map((k) => [k, scene.getObjectByName('module_' + k)])
);
const open = (options) => createStationTransposition({ ...options, meta, templates });
function finish(s) {
  for (const stage of ['capture', 'unlock', 'transfer', 'dock', 'release']) {
    assert.equal(s.state.next, stage);
    assert(s.command('next').ok);
    assert(!s.command('next').ok);
    s.update(0.15);
    assert.equal(s.state.phase, stage);
    if (stage === 'unlock') assert(!s.state.frontLocked && s.state.carrierLocked);
    if (stage === 'release') assert(s.state.sideLocked && s.state.carrierLocked);
    const pose = s.viewFrame().moving.clone();
    assert(s.command('pause').ok);
    s.update(80);
    assert(s.viewFrame().moving.equals(pose));
    assert(s.command('resume').ok);
    s.update(60);
    assert.notEqual(s.state.phase, 'blocked', String(s.state.blocker));
    if (stage === 'capture') assert(s.state.frontLocked && s.state.carrierLocked);
    if (stage === 'transfer')
      assert(!s.state.frontLocked && !s.state.sideLocked && s.state.carrierLocked);
  }
  assert.equal(s.state.phase, 'complete');
  assert(s.state.sideLocked && !s.state.carrierLocked && !s.state.frontLocked);
}
for (const type of ['WT', 'MT'])
  for (const method of ['dedicated', 'large']) {
    const s = open({ type, method });
    const first = s.viewFrame().moving.clone();
    assert(!s.command('commit').ok);
    finish(s);
    assert(s.viewFrame().moving.distanceTo(first) > 40);
    assert(!s.state.canCommit);
    assert(s.command('reset').ok);
    assert(s.viewFrame().moving.distanceTo(first) < 0.00001);
    s.dispose();
    assert(!s.command('next').ok);
  }
const core = 'TH_AFT',
  from = core + '/TH_FORWARD',
  to = core + '/TH_WENTIAN';
const slots = { TH_AFT: 'TH', [from]: 'WT', TH_MENGTIAN: 'MT' };
const route = laboratoryRelocation(slots, core, 'WT');
assert(route.ok);
assert.equal(route.slots[from], '');
assert.equal(route.slots[to], 'WT');
assert.equal(route.slots.TH_MENGTIAN, 'MT');
assert.equal(slots[from], 'WT');
assert.equal(laboratoryRelocation({ ...slots, [to]: 'SZ' }, core, 'WT').reason, 'side-occupied');
assert.equal(laboratoryRelocation(slots, 'TH', 'MT').reason, 'wrong-forward-module');
const state = {
  slots: { TH_FORWARD: 'WT' },
  angles: { TH_FORWARD: { roll: 12, left: 3, right: 5 } },
  showXT: false,
};
let commits = 0;
const sim = {
  api: {
    state,
    commitStationTransposition({ coreId, type }) {
      commits++;
      const result = laboratoryRelocation(state.slots, coreId, type);
      state.slots = result.slots;
      return result;
    },
  },
};
const current = open({ type: 'WT', source: 'current', sim });
finish(current);
assert(current.state.canCommit);
state.angles.TH_FORWARD.roll = 14;
assert.equal(current.state.commitReason, 'station-changed');
assert.equal(current.command('commit').reason, 'station-changed');
assert.equal(commits, 0);
state.angles.TH_FORWARD.roll = 12;
assert(current.command('commit').ok);
assert(!current.state.canCommit);
assert.equal(current.command('commit').reason, 'committed');
assert.equal(commits, 1);
assert.equal(state.slots.TH_WENTIAN, 'WT');
current.dispose();

// A nominally valid graph can start with two actual solar surfaces crossing.
// Historical preview must not silently write that path into a live layout.
const mtState = { slots: { TH_FORWARD: 'MT', TH_WENTIAN: 'WT' } };
const live = {
  api: {
    state: mtState,
    commitStationTransposition() {
      throw Error('interference');
    },
  },
};
const blocked = open({ source: 'current', type: 'MT', sim: live });
assert.equal(blocked.state.reason, 'obstruction');
assert(blocked.state.blocker.some((s) => s.includes('SOLAR_WING')));
assert.equal(blocked.state.blockerInstance, 'TH_WENTIAN');
assert(!blocked.command('next').ok);
blocked.dispose();
for (const method of ['dedicated', 'large']) {
  const historical = open({ type: 'MT', method, sim: live });
  finish(historical);
  const rejected = historical.command('commit');
  assert.equal(rejected.reason, 'obstruction');
  assert.equal(rejected.blockerInstance, 'TH_WENTIAN');
  assert(!historical.state.canCommit);
  assert.equal(historical.state.commitReason, 'obstruction');
  assert.deepEqual(historical.command('commit'), rejected);
  assert.equal(mtState.slots.TH_FORWARD, 'MT');
  mtState.angles = { TH_WENTIAN: { roll: 45 } };
  assert.equal(historical.state.commitReason, 'station-changed');
  assert(historical.command('reset').ok);
  finish(historical);
  assert(historical.state.canCommit);
  delete mtState.angles;
  historical.dispose();
}

// The reverse order can also bring the real wings into contact. Keep the
// obstructing side instance even when both labs belong to a second core.
const reverse = {
  slots: { TH_AFT: 'TH', [from]: 'WT', [core + '/TH_MENGTIAN']: 'MT' },
  angles: {},
};
for (const method of ['dedicated', 'large']) {
  const mission = open({
    type: 'WT',
    coreId: core,
    method,
    source: 'current',
    sim: { api: { state: reverse } },
  });
  assert.equal(mission.state.reason, 'obstruction');
  assert.equal(mission.state.blockerInstance, core + '/TH_MENGTIAN');
  assert(mission.state.blocker[0].startsWith('WT_SOLAR_WING'));
  assert(mission.state.blocker[1].startsWith('MT_SOLAR_WING'));
  reverse.angles[core + '/TH_MENGTIAN'] = { roll: 45 };
  assert(mission.command('reset').ok);
  finish(mission);
  assert(mission.state.canCommit);
  mission.dispose();
  assert(!mission.state.canCommit);
  delete reverse.angles[core + '/TH_MENGTIAN'];
}

const memory = {
  [from]: { type: 'WT', angles: [1, 2, 3] },
  [to]: { type: 'WT', stale: true },
  $operations: {
    arms: { TH: { supportTrail: [from + ':WT_FORE'] }, [from]: { base: from + ':home-base' } },
    couplers: {},
    job: null,
  },
};
assert(relocationArmBusy(memory.$operations, 'TH', from));
const moved = relocateArmMemory(memory, from, to);
assert.deepEqual(moved[to], memory[from]);
assert.equal(moved[from], undefined);
assert.deepEqual(moved.$operations.arms.TH.supportTrail, [to + ':WT_FORE']);
assert.equal(moved.$operations.arms[to].base, to + ':home-base');
assert(memory[from] && memory[to].stale);
console.log(
  'WT/MT four relocation paths; full-size mesh obstruction, lock ordering, pause, replay, stale and atomic write-back, nested graph and arm memory passed.'
);
