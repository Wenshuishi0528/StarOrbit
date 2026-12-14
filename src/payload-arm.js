import { Group, Matrix4, MathUtils, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE as U } from './missions.js';
import { readArmRig, putArmPose } from './station-arm-rig.js';
import { createArmKinematics, relativeFrame, angleDistance } from './station-arm-kinematics.js';
import { terminalPhases } from './station-arm-terminal.js';
import { stationClearance } from './payload-arm-clearance.js';
import { mountChain, lift, corridor, follow, guidePoses } from './payload-arm-route.js';
import { trajectory, telemetry, interpolate } from './payload-arm-motion.js';

const { clamp, degToRad } = MathUtils;
const xyz = (m) => new Vector3().setFromMatrixPosition(m);
// Nested assemblies repeat names. Prefer this task's core and modules over
// the first worksite with the same name on another branch of the station.
function localGroups(api, fromSite, toSite) {
  const parent = (id) => (id?.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'TH');
  const owner = fromSite.owner || toSite.owner,
    core = parent(owner);
  const keys = Object.keys(api.groups);
  return [
    ...new Set([owner, toSite.owner, core, ...keys.filter((id) => parent(id) === core), ...keys]),
  ].filter((id) => api.groups[id]?.visible);
}
const position = (o, m) => {
  m.decompose(o.position, o.quaternion, o.scale);
  o.updateMatrix();
};
function armOf(group, type) {
  const source = group?.getObjectByName('ARM_' + type);
  if (!source) return null;
  const holder = new Group();
  holder.add(source.clone());
  const rig = readArmRig(holder, type);
  if (!rig) return null;
  const kin = createArmKinematics(rig);
  // Only the mobile subtree is animated. Fixed adapters remain on the host
  // module, and the station's own controller never receives simulated angles.
  rig.root = rig.mobile;
  return {
    rig,
    kin,
    supportEnd: 'shoulder',
    original: source.getObjectByName('ARM_' + type + '_MOBILE'),
  };
}
function makeCoupler(group) {
  const original = group?.getObjectByName('CSS_COUPLER');
  if (!original) return null;
  const clone = original.clone(),
    large = clone.getObjectByName('CSS_COUPLER_LARGE'),
    small = clone.getObjectByName('CSS_COUPLER_SMALL');
  if (!large || !small) return null;
  return {
    original,
    clone,
    smallFromLarge: relativeFrame(large, small),
    bodyFromLarge: relativeFrame(large, clone),
  };
}
function chooseRoute(
  { api, from, to, fromSite, toSite, payload, spec, obstacles = [] },
  large,
  small,
  coupler,
  station
) {
  const reverse =
    toSite.type === 'airlock' ||
    (fromSite.type !== 'airlock' && toSite.deck === 'zenith' && fromSite.deck !== 'zenith');
  const [a, b] = reverse ? [to, from] : [from, to],
    [source, target] = reverse ? [toSite, fromSite] : [fromSite, toSite];
  const wt = source.type === 'WT',
    cross = wt !== (target.type === 'WT');
  const relay = cross && (wt ? source : target).deck !== 'zenith';
  if (relay) return { ok: false, reason: 'arm-relay' };
  const detect = stationClearance(
    api,
    obstacles.filter((o) => o !== payload),
    spec
  );
  const grip = new Matrix4().makeRotationZ(Math.PI).setPosition(...payload.userData.grip),
    invGrip = grip.clone().invert();
  const goals = corridor(a, b, station, grip),
    start = a.clone().multiply(grip),
    end = b.clone().multiply(grip);
  const lookup = (name) =>
    localGroups(api, fromSite, toSite)
      .map((id) => api.groups[id].getObjectByName(name))
      .find(Boolean);
  const candidates = [];
  if (!cross && source.type !== 'airlock' && source.deck === target.deck) {
    const local = wt
      ? ['ARM_WT_HOME_BASE', 'CSS_SITE_WT_DORSAL', 'CSS_SITE_WT_AFT']
      : ['CSS_SITE_MT_AFT_SMALL', 'CSS_SITE_MT_MID'];
    for (const name of local) {
      const anchor = lookup(name);
      if (!anchor) continue;
      if (goals.some((m) => xyz(m).distanceTo(xyz(anchor.matrixWorld)) > U * 5.15)) continue;
      const localGoal = small.kin.localGoal(goals[0], anchor.matrixWorld, 'shoulder');
      const seeds = small.kin.solve(localGoal, small.rig.poses.transit, { limit: 4, seeds: 20 });
      if (seeds.length) candidates.push({ name, anchor, seeds, combined: false });
    }
  }
  const base = cross ? 'TH_BARREL' : wt ? 'WT_NODE_FLANK' : 'MT_FLAG',
    anchor = lookup('CSS_SITE_' + base);
  if (large && coupler && anchor)
    candidates.push({ name: base, anchor, seeds: guidePoses(base), combined: true });
  if (!candidates.length) return { ok: false, reason: 'arm-missing' };
  let blocker;
  for (const { name, anchor, seeds, combined } of candidates) {
    const chain = mountChain(combined ? large : null, small, coupler, anchor.matrixWorld.clone());
    let clearance;
    const check = (q) => {
      const frames = chain.frames(q);
      const hit = detect(frames, frames.at(-1).clone().multiply(invGrip));
      if (hit.gap < 0.001) blocker = hit.blocker;
      clearance = Math.min(clearance, hit.gap);
      return hit;
    };
    for (const seed of seeds) {
      clearance = Infinity;
      const plan = follow(chain, start, end, goals, seed, check);
      if (!plan) continue;
      if (reverse) {
        [plan.out, plan.into] = [plan.into.reverse(), plan.out.reverse()];
        plan.path.reverse();
      }
      const move = trajectory(plan, lift, chain, invGrip, spec);
      // Sweep the interpolant itself so jumping through the timeline never
      // lets the arm skip a thin panel or a neighbouring instrument.
      let clear = true;
      for (const part of [plan.out, plan.path, plan.into]) {
        for (let i = 1; i < part.length && clear; i++) {
          const a = part[i - 1],
            b = part[i],
            n = Math.ceil(angleDistance(a, b) / 0.8);
          for (let k = 1; k < n; k++) {
            if (check(interpolate(part, (i - 1 + k / n) / (part.length - 1))).gap < 0.001) {
              clear = false;
              break;
            }
          }
        }
        if (!clear) break;
      }
      if (clear)
        return {
          ok: true,
          chain,
          grip,
          invGrip,
          move,
          check,
          clearance,
          mode: combined ? 'combined' : 'small',
          base: name,
        };
    }
  }
  return { ok: false, reason: blocker ? 'arm-blocked' : 'arm-unreachable', blocker };
}

export function planPayloadArm(options) {
  const { api, from, to, spec } = options;
  const model = api.model || api.modelRoot;
  model.updateWorldMatrix(true, true);
  const group = (type) =>
    api.groups[
      localGroups(api, options.fromSite, options.toSite).find((id) => api.types[id] === type)
    ];
  const th = group('TH'),
    small = armOf(group('WT'), 'WT');
  if (!small || !th) return { ok: false, reason: 'arm-missing' };
  const large = armOf(th, 'TH'),
    coupler = makeCoupler(th);
  const station = th.matrixWorld.clone().multiply(new Matrix4().makeRotationZ(Math.PI));
  const job = chooseRoute(options, large, small, coupler, station);
  if (!job.ok) return job;
  const { chain, grip, invGrip, move, mode, check } = job;
  const stats = telemetry(move, chain, invGrip, spec);
  const work = new Group(),
    hidden = new Map(),
    combined = mode === 'combined';
  work.name = 'PayloadArmTransfer';
  const substitute = (original, replacement) => {
    if (original) {
      hidden.set(original, original.visible);
      original.visible = false;
    }
    work.add(replacement);
  };
  substitute(small.original, small.rig.mobile);
  if (combined) {
    substitute(large.original, large.rig.mobile);
    substitute(coupler.original, coupler.clone);
    large.rig.terminal?.apply(terminalPhases(1));
  }
  model.add(work);
  work.updateWorldMatrix(true, false);
  const inv = work.matrixWorld.clone().invert();
  const apply = (node, m) => position(node, m.clone().premultiply(inv));
  let closed = false;
  function pose(fraction, trim = {}) {
    if (closed) return null;
    const t = clamp(fraction, 0, 1),
      release = t === 1 ? clamp(trim.release || 0, 0, 1) : 0,
      jaw = MathUtils.smoothstep(t, 0.09, 0.12) * (1 - MathUtils.smoothstep(release, 0, 0.25));
    let { q } = move.at(t, release),
      blocked = false;
    // Refine the final few centimetres at the actual manual XYZ and roll,
    // testing the translated payload as well as the wrist and elbow.
    if (t >= 0.86 && !release) {
      const x = clamp(trim.x || 0, -20, 20),
        y = clamp(trim.y || 0, -20, 20),
        z = clamp(trim.z || 0, -20, 20),
        roll = clamp(trim.roll || 0, -5, 5);
      const dz = 0.1 * (1 - MathUtils.smootherstep(t, 0.86, 1)) + z / 1000;
      const target = to
        .clone()
        .multiply(
          new Matrix4()
            .makeRotationZ(degToRad(roll))
            .setPosition((U * x) / 1000, (U * y) / 1000, U * dz)
        )
        .multiply(grip);
      const aligned = dz >= 0 && chain.solve(target, q);
      if (aligned && angleDistance(aligned, q) < 12 && check(aligned).gap >= 0.001) q = aligned;
      else blocked = true;
    }
    let mobile = chain.base;
    if (combined) {
      const big = q.slice(0, 7);
      apply(large.rig.mobile, mobile);
      putArmPose(large.rig, big);
      const wrist = large.rig.tip.matrixWorld;
      apply(coupler.clone, wrist.clone().multiply(coupler.bodyFromLarge));
      mobile = small.kin.mobileWorld(
        null,
        wrist.clone().multiply(coupler.smallFromLarge),
        'shoulder'
      );
    }
    apply(small.rig.mobile, mobile);
    for (const { node, origin, shift } of small.rig.grips)
      node.position.copy(origin).addScaledVector(shift, jaw);
    putArmPose(small.rig, q.slice(-7));
    work.updateWorldMatrix(false, true);
    const matrix =
      t <= 0.12
        ? from.clone()
        : release
          ? to.clone()
          : small.rig.tip.matrixWorld.clone().multiply(invGrip);
    // A virtual inspection view offset from the wrist camera. Its physical
    // pinhole is so close that a 38° viewer would only show a sensor face.
    const lens = small.rig.wrist.matrixWorld,
      eye = new Vector3(0.62 * U, 0.49 * U, 0.31 * U).applyMatrix4(lens);
    const aim = new Vector3(0, 0, 0.4 * spec.height * U).applyMatrix4(matrix);
    const wrist = new Matrix4()
      .lookAt(eye, aim, new Vector3(0, 0, 1).transformDirection(matrix))
      .setPosition(eye);
    return {
      matrix,
      wrist,
      mode,
      blocked,
      clearance: job.clearance,
      angles: q,
      ...stats.at(t, release),
    };
  }
  function dispose() {
    if (closed) return;
    closed = true;
    work.removeFromParent();
    for (const [node, visible] of hidden) node.visible = visible;
  }
  pose(0);
  return {
    ok: true,
    mode,
    base: job.base,
    seconds: move.seconds,
    profile: stats.profile,
    clearance: job.clearance,
    pose,
    dispose,
  };
}
