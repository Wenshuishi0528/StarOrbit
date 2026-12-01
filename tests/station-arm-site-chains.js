import assert from 'node:assert/strict';
import { armPath } from '../src/station-arm-path.js';

function assertLatched(w, id, site) {
  const state = w.ops.state(id);
  const error = w.ops.metrics(id, site);
  assert.equal(state.contact, site);
  assert.equal(w.ops.snapshot().arms[id].grips[state.workingEnd], 1);
  assert(error.metres < 0.001 && error.degrees < 0.1, site + ' ' + JSON.stringify(error));
}

function verifyThinHardware(w, th) {
  const arm = { rig: w.rigs.get(th), task: w.task(th) };
  // These short parts of a recorded sweep had clear endpoints. The
  // Shenzhou fin and the Wentian locating pin sit between the old samples.
  const edges = [
    {
      mesh: 'SZ_Orbital_lower_forward_triangular_blade_1',
      from: [-6.07599, 15.66657, -7.70961, 11.82313, -16.21307, 13.37111, -1.76998],
      to: [-6.43765, 16.59907, -8.0442, 12.27825, -17.05383, 14.16704, -1.87534],
    },
    {
      mesh: 'CSS_WT_FORE_PIN_rod',
      from: [3.47701, 84.66203, 18.75798, -124.89149, -70.58927, -93.66853, 86.14236],
      to: [2.84676, 85.38712, 18.82599, -125.87749, -70.94269, -93.58903, 86.924],
    },
  ];
  for (const wing of Object.values(w.wings[th])) wing.rotation.y = (93.272 * Math.PI) / 180;
  w.station.updateMatrixWorld(true);
  for (const { mesh, from, to } of edges) {
    assert.equal(arm.task.probe(from, from), null);
    assert.equal(arm.task.probe(to, to), null);
    assert.equal(arm.task.probe(from, to)?.name, mesh);
    const result = armPath(arm, to, [], from);
    if (result.path) {
      assert(result.path.length > 1);
      for (const [index, q] of result.path.entries())
        assert.equal(arm.task.probe(index ? result.path[index - 1] : from, q, 0.06), null);
    } else assert.equal(result.reason, 'obstructed');
  }
}

export function verifySiteChains({ world, th, wt, mt, confirmHome }) {
  verifyThinHardware(world({}, false), th);
  const gateway = mt + ':MT_MID';
  const aft = mt + ':MT_AFT_SMALL';
  const dorsal = mt + ':MT_DORSAL';
  const wentianMid = wt + ':WT_MID';
  const resource = th + ':TH_RESOURCE';
  const wentianFore = wt + ':WT_FORE';
  let w = world({}, false);
  function grapple(id, site) {
    assert(w.ops.inspect(id, site).ok, id + ' cannot select ' + site);
    w.act(id, 'grapple', site);
    assertLatched(w, id, site);
  }

  // Reach the flush mount at the old nodeward cover, then use it as the support.
  const flank = wt + ':WT_NODE_FLANK';
  grapple(th, flank);
  assert.equal(w.ops.state(th).base, wentianFore);
  w.act(th, 'step');
  assert.equal(w.ops.state(th).base, flank);
  w.act(th, 'park');
  confirmHome(w, th);

  // Save while the two arms carry the free end toward Mengtian. A restored
  // paused program must keep both joint vectors and the physical coupling.
  assert.equal(w.ops.inspect(wt, gateway).ferry?.owner, th);
  assert(w.ops.command(wt, 'grapple', aft).ok);
  for (let i = 0; i < 350 && !w.ops.state(wt).combined && w.ops.busy; i++) w.ops.tick(0.2);
  assert(w.ops.state(wt).combined);
  w.ops.tick(0.12);
  assert.equal(w.ops.state(wt).contact, null);
  assert(w.ops.stop());
  assert(w.ops.command(wt, 'queue-site', dorsal).ok);
  const saved = w.save();
  w = world(saved, false);
  assert(w.ops.state(wt).paused);
  assert.equal(w.ops.state(wt).autoTarget, aft);
  assert.equal(w.ops.state(wt).queuedTarget, dorsal);
  assert.equal(w.ops.tick(0.45), false);
  for (const id of [th, wt]) assert.deepEqual(w.task(id).angles, saved[id].angles);
  assert(w.ops.pairMetrics(th, wt).aligned);
  assert(w.ops.command(wt, 'queue-site', aft).ok);
  assert.equal(w.ops.state(wt).queuedTarget, null);
  assert(w.ops.command(wt, 'queue-site', gateway).ok);
  assert(w.ops.state(wt).paused);
  assert(w.ops.resume());
  w.finish();
  assertLatched(w, wt, gateway);
  assert(w.ops.state(wt).combined);

  // A double-supported combined arm can deposit the small arm on its current
  // grip before reaching a different surface fixture in a single command.
  grapple(wt, aft);
  assert.equal(w.ops.state(wt).combined, false);
  assert.equal(w.ops.state(wt).base, gateway);
  assert.equal(w.ops.state(th).coupler, 'rack');
  w = world(w.save(), false);
  assertLatched(w, wt, aft);
  grapple(wt, dorsal);
  grapple(wt, wentianMid);
  assert.equal(w.ops.state(wt).base, wt + ':WT_AFT');
  w.act(wt, 'park');
  confirmHome(w, wt);
  confirmHome(w, th);

  // Keep both grips on Tianhe while selecting Wentian. Swap ends there,
  // reload with just the new support, and request the original site again.
  grapple(th, resource);
  w = world(w.save(), false);
  assertLatched(w, th, resource);
  grapple(th, wentianFore);
  w.act(th, 'step');
  assert.equal(w.ops.state(th).base, wentianFore);
  assert.equal(w.ops.state(th).contact, null);
  w = world(w.save(), false);
  grapple(th, resource);
  w.act(th, 'park');
  confirmHome(w, th);

  // Interrupt the first coordinated withdrawal just outside capture range.
  // Its angular displacement is small across 14 joints, but the grippers
  // must still return to their meeting pose before one lets go.
  assert(w.ops.command(wt, 'grapple', aft).ok);
  assert(w.ops.command(wt, 'queue-site', dorsal).ok);
  for (let i = 0; i < 350 && w.ops.snapshot().job?.motion?.kind !== 'paired'; i++) w.ops.tick(0.15);
  assert.equal(w.ops.snapshot().job?.motion?.kind, 'paired');
  w.ops.tick(0.03);
  assert(w.ops.metrics(wt, wt + ':home-base').metres > 0.002);
  assert(w.ops.parkAll().ok);
  assert(!w.ops.state(wt).autoTarget);
  assert(!w.ops.command(wt, 'queue-site', dorsal).ok);
  w = world(w.save(), false);
  w.finish();
  confirmHome(w, wt);
  confirmHome(w, th);

  // v1.87 stores the requested berth in the last contact step. The work
  // panel can expose the restored destination and cancel a new redirect.
  w = world({}, false);
  assert(w.ops.command(th, 'grapple', resource).ok);
  assert(w.ops.stop());
  const legacy = w.save();
  legacy.operations.layout = 2;
  delete legacy.operations.job.destination;
  w = world(legacy, false);
  assert.equal(w.ops.state(th).autoTarget, resource);
  assert(w.ops.command(th, 'queue-site', wentianFore).ok);
  assert(w.ops.command(th, 'queue-site', resource).ok);
  assert.equal(w.ops.state(th).queuedTarget, null);
  assert(w.ops.resume());
  w.finish();
  assertLatched(w, th, resource);
}
