import { Group, Matrix4, Vector3, MathUtils } from 'three';
import {
  createArmKinematics,
  frameError,
  relativeFrame,
  zeroAngles,
  angleDistance,
} from './station-arm-kinematics.js';
import { reachFrame, armPath, withdraw } from './station-arm-path.js';
import { combinedKinematics, pairedSweep, pairRoute } from './station-arm-pair.js';
import { bindTianheTerminal, terminalPhases } from './station-arm-terminal.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { servoStep } from './station-arm-servo.js';

const family = (type) => (type === 'TH' ? 'large' : 'small');
const otherEnd = (end) => (end === 'shoulder' ? 'wrist' : 'shoulder');
const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const regularPose = (q) => Array.isArray(q) && q.length === 7 && q.every(Number.isFinite);
const okay = () => ({ ok: true, reason: null, blocker: null });
const fail = (reason, blocker = null) => ({ ok: false, reason, blocker });
const position = (m) => new Vector3().setFromMatrixPosition(m);
const world = (o) => {
  o.updateWorldMatrix(true, false);
  return o.matrixWorld;
};
const setMatrix = (o, m) => {
  m.decompose(o.position, o.quaternion, o.scale);
  o.updateMatrix();
};
const reach = (arm, site, options = {}) => ({ kind: 'reach', arm, site, ...options });
const joints = (arm, q) => ({ kind: 'joints', arm, q: [...q] });
const grip = (arm, end, value) => ({ kind: 'grip', arm, end, value });
const event = (action, fields) => ({ kind: 'event', action, ...fields });

function gripDriver(rig, end) {
  const terminal =
    end === 'wrist' ? rig.terminal : rig.type === 'TH' ? bindTianheTerminal(rig.root, true) : null;
  if (terminal) return (value) => terminal.apply(terminalPhases(value));
  const prefix = 'ARM_' + rig.type + (end === 'wrist' ? '_GRIP_' : '_BASE_GRIP_');
  const jaws = [1, 2, 3]
    .map((i) => rig.root.getObjectByName(prefix + i))
    .filter((n) => Array.isArray(n?.userData.closure))
    .map((n) => {
      const shift = new Vector3(...n.userData.closure);
      const rest = Array.isArray(n.userData.restPosition)
        ? new Vector3(...n.userData.restPosition)
        : n.position.clone().addScaledVector(shift, -(n.userData.restClosure || 0));
      return { n, shift, rest };
    });
  return (value) => {
    for (const { n, shift, rest } of jaws) n.position.copy(rest).addScaledVector(shift, value);
  };
}

function homeFrame(rig, end, kin) {
  const name = 'ARM_' + rig.type + (end === 'shoulder' ? '_HOME_BASE' : '_HOME_PARK');
  const authored = rig.group.getObjectByName(name);
  if (authored) return authored;
  const frame = new Group();
  frame.name = name;
  rig.root.add(frame);
  setMatrix(
    frame,
    rig.mobile.matrix.clone().multiply(end === 'shoulder' ? kin.base : kin.forward(zeroAngles()))
  );
  return frame;
}

export function createStationArmOperations({ groups, rigs, exercise, saved }) {
  const arms = new Map(),
    sites = new Map(),
    couplers = new Map(),
    removedArms = new Set();
  let job = null,
    restored = false,
    driving = false,
    lastReason = null,
    lastBlocker = null;
  const find = (id) => sites.get(id);
  const effector = (a) =>
    a.supportEnd === 'shoulder'
      ? { workingEnd: 'wrist', tip: a.rig.tip, wrist: a.rig.wrist }
      : { workingEnd: 'shoulder', tip: a.rig.baseTip, wrist: a.rig.baseCamera };
  const held = (a) => a.task.payloadAt === 'held' || !!a.task.transfer;
  const coupleFor = (id) => [...couplers.values()].find((c) => c.owner === id || c.partner === id);
  function place(a, angles) {
    const anchor = find(a.base);
    if (!anchor) return;
    const m = a.kin.mobileWorld(angles, world(anchor.object), a.supportEnd);
    setMatrix(a.rig.mobile, world(a.rig.mobile.parent).clone().invert().multiply(m));
  }
  function follow(a) {
    const c = couplers.get(a.id),
      small = arms.get(c?.partner);
    if (!small || c.stage !== 'both') return;
    place(small, small.task.angles);
    small.rig.mobile.updateWorldMatrix(true, true);
  }
  function setGrip(a, end, value) {
    a.grips[end] = value;
    a.drivers[end](value);
    if (end === 'wrist') a.task.setStructuralWrist(value);
    a.rig.mobile.updateWorldMatrix(true, true);
  }
  function armsObstruct(a) {
    for (const b of arms.values()) {
      if (a === b || !b.task) continue;
      const large = a.rig.type === 'TH' ? a : b,
        small = large === a ? b : a,
        c = couplers.get(large.id);
      let mate = null;
      if (c && c.stage !== 'rack' && small.rig.type === 'WT') {
        const end =
          c.stage === 'both' && c.partner === small.id
            ? small.supportEnd
            : otherEnd(small.supportEnd);
        const face = end === 'wrist' ? small.rig.tip : small.rig.baseTip;
        const d = frameError(world(face), world(c.small));
        if (d.metres < 0.38 && d.degrees < 24)
          mate = end === 'wrist' ? small.rig.joints[6].node : small.rig.mobile;
      }
      const hit = a.task.hitsArm(
        b.task,
        (one, two) =>
          !!mate && ((one === c.object && two === mate) || (two === c.object && one === mate))
      );
      if (hit) return hit;
    }
    const c = couplers.get(a.id),
      small = arms.get(c?.partner);
    return c?.stage === 'both' ? small?.task.obstruction(false) || null : null;
  }
  function registerSite(id, moduleId, object, iface, kind, label) {
    if (!object) return;
    sites.set(id, { id, moduleId, object, family: iface, kind, label });
  }
  function addArm(id) {
    if (arms.has(id)) return arms.get(id);
    const rig = rigs.get(id);
    if (!rig) return null;
    const kin = createArmKinematics(rig),
      home = id + ':home-base',
      park = id + ':home-park';
    registerSite(home, id, homeFrame(rig, 'shoulder', kin), family(rig.type), 'home', '初始基座');
    registerSite(park, id, homeFrame(rig, 'wrist', kin), family(rig.type), 'park', '初始停泊位');
    const a = {
      id,
      rig,
      kin,
      home,
      park,
      base: home,
      supportEnd: 'shoulder',
      contact: null,
      departure: park,
      berthLocked: false,
      history: [],
      supportTrail: [],
      grips: { shoulder: 1, wrist: 0 },
      drivers: { shoulder: gripDriver(rig, 'shoulder'), wrist: gripDriver(rig, 'wrist') },
    };
    arms.set(id, a);
    a.task = exercise(id);
    a.effector = () => effector(a);
    rig.place = (q) => place(a, q);
    rig.follow = () => follow(a);
    rig.canMove = () =>
      driving ||
      (!job &&
        !a.berthLocked &&
        !a.contact &&
        !(coupleFor(id)?.stage === 'both' && arms.get(coupleFor(id).partner)?.contact));
    rig.extraObstruction = () => armsObstruct(a);
    rig.recordManualMove = (from, to) => {
      if (job || angleDistance(from, to) < 1e-7) return;
      const c = coupleFor(a.id);
      if (c?.stage === 'both') {
        const large = arms.get(c.owner),
          small = arms.get(c.partner);
        const pair = (q) =>
          a === large ? [...q, ...small.task.angles] : [...large.task.angles, ...q];
        small.pairTrail ||= { site: null, trail: [[...c.last.large, ...c.last.small]] };
        recordMotion(small.pairTrail.trail, pair(from), pair(to));
      } else recordMotion(a.supportTrail, from, to);
    };
    rig.cameraOwnsWrist = () =>
      a.supportEnd === 'shoulder' &&
      !a.contact &&
      !a.berthLocked &&
      coupleFor(id)?.stage !== 'both' &&
      couplers.get(id)?.stage !== 'large';
    rig.exerciseHardware = () =>
      Array.from(arms.values()).flatMap((b) => b.task?.furniture() || []);
    if (removedArms.delete(id)) {
      a.task.reset();
      a.task.applyCoordinatedPose(zeroAngles());
    }
    setGrip(a, 'shoulder', 1);
    a.berthLocked = !held(a) && angleDistance(a.task.angles, zeroAngles()) < 0.012;
    if (!held(a)) setGrip(a, 'wrist', Number(a.berthLocked));
    return a;
  }
  function addCoupler(id, module) {
    if (couplers.has(id)) return;
    const object = module.getObjectByName('CSS_COUPLER'),
      large = object?.getObjectByName('CSS_COUPLER_LARGE'),
      small = object?.getObjectByName('CSS_COUPLER_SMALL');
    if (!object || !large || !small) return;
    const parent = object.parent,
      local = object.matrix.clone(),
      rack = new Group();
    rack.name = 'StationArmCouplerRackFrame';
    parent.add(rack);
    setMatrix(rack, relativeFrame(parent, large));
    const c = {
      owner: id,
      object,
      large,
      small,
      rack,
      parent,
      local,
      largeInBody: relativeFrame(object, large),
      smallFromLarge: relativeFrame(large, small),
      stage: 'rack',
      partner: null,
      last: null,
    };
    c.rackId = id + ':coupler-rack';
    c.smallId = id + ':coupler-small';
    registerSite(c.rackId, id, rack, 'large', 'coupler', '组合转接件挂架');
    registerSite(c.smallId, id, small, 'small', 'coupler', '转接件小臂端');
    couplers.set(id, c);
  }
  function fixCoupler(c, heldByArm) {
    const a = arms.get(c.owner);
    if (!a) return;
    if (heldByArm) {
      effector(a).tip.add(c.object);
      setMatrix(c.object, c.largeInBody.clone().invert());
    } else {
      c.parent.add(c.object);
      setMatrix(c.object, c.local);
    }
    c.object.updateWorldMatrix(true, true);
    a.task.setExternalLoad(heldByArm ? c.object : null);
  }
  function restore() {
    if (restored) return;
    restored = true;
    if (saved?.version !== 1) return;
    let invalidSupport = false;
    for (const [id, s] of Object.entries(saved.arms || {})) {
      const a = addArm(id);
      if (!a) continue;
      if (!find(s.base) || !['shoulder', 'wrist'].includes(s.supportEnd)) {
        atNativeSupport(a);
        invalidSupport = true;
        continue;
      }
      a.base = s.base;
      a.supportEnd = s.supportEnd;
      a.departure = find(s.departure) ? s.departure : null;
      a.approach = copy(s.approach) || null;
      a.pairTrail = copy(s.pairTrail) || null;
      a.carrierHome = copy(s.carrierHome) || null;
      a.contact = find(s.contact) ? s.contact : null;
      a.history = (s.history || []).filter(
        (h) => find(h.base) && regularPose(h.q) && ['wrist', 'shoulder'].includes(h.end)
      );
      a.supportTrail = (s.supportTrail || []).filter(regularPose);
      // Native berths from older saves occupied the wrist socket with an open
      // terminal. Preserve an in-progress release; lock only a verified idle berth.
      a.berthLocked =
        typeof s.berthLocked === 'boolean'
          ? s.berthLocked
          : !saved.job &&
            !held(a) &&
            a.base === a.home &&
            a.departure === a.park &&
            angleDistance(a.task.angles, zeroAngles()) < 0.012;
      for (const end of ['shoulder', 'wrist'])
        if (Number.isFinite(s.grips?.[end]) && (!held(a) || end !== 'wrist'))
          setGrip(a, end, MathUtils.clamp(s.grips[end], 0, 1));
      if (a.berthLocked && s.berthLocked === undefined) setGrip(a, 'wrist', 1);
      place(a, a.task.angles);
      a.rig.mobile.updateWorldMatrix(true, true);
    }
    for (const [id, s] of Object.entries(saved.couplers || {})) {
      const c = couplers.get(id);
      if (!c || !['large', 'both'].includes(s.stage)) continue;
      addArm(id);
      if (s.stage === 'both' && !addArm(s.partner)) continue;
      c.stage = s.stage;
      c.partner = s.partner;
      c.last = copy(s.last);
      c.outbound = copy(s.outbound);
      c.inbound = copy(s.inbound);
      c.delivered = s.delivered || null;
      fixCoupler(c, true);
      if (c.stage === 'both') follow(arms.get(id));
    }
    for (const a of arms.values()) {
      const anchor = find(a.base),
        pair = coupleFor(a.id),
        memo = a.carrierHome;
      if (
        (anchor?.kind === 'coupler' && !(pair?.stage === 'both' && pair.partner === a.id)) ||
        (memo && (!couplers.has(memo.owner) || !find(memo.remote) || !find(memo.prior?.base)))
      ) {
        atNativeSupport(a);
        invalidSupport = true;
      }
    }
    if (invalidSupport) {
      lastReason = 'support-removed';
      return;
    }
    if (
      saved.job?.steps?.length &&
      arms.has(saved.job.owner) &&
      saved.job.steps.every(
        (s) =>
          (!s.arm || arms.has(s.arm)) && (!s.site || find(s.site)) && (!s.peer || arms.has(s.peer))
      )
    )
      job = copy(saved.job);
  }
  function atNativeSupport(a) {
    a.base = a.home;
    a.supportEnd = 'shoulder';
    a.contact = null;
    a.history = [];
    a.supportTrail = [];
    a.carrierHome = a.approach = a.pairTrail = null;
    a.departure = a.park;
    a.berthLocked = !held(a);
    a.task.applyCoordinatedPose(zeroAngles());
    setGrip(a, 'shoulder', 1);
    if (!held(a)) setGrip(a, 'wrist', 1);
  }
  function abandonCoupling(c) {
    const large = arms.get(c.owner),
      small = arms.get(c.partner);
    if (large) {
      fixCoupler(c, false);
      if (!held(large)) setGrip(large, otherEnd(large.supportEnd), 0);
    }
    c.stage = 'rack';
    c.partner = null;
    c.last = null;
    c.delivered = null;
    c.outbound = c.inbound = null;
    if (small && groups[small.id] === small.rig.group) atNativeSupport(small);
  }
  function rebuild() {
    const invalidSites = new Set(),
      removed = new Set();
    let interrupted = false;
    for (const [key, site] of sites) {
      let n = site.object;
      while (n && n !== groups[site.moduleId]) n = n.parent;
      if (!n || !groups[site.moduleId]?.visible) {
        invalidSites.add(key);
        sites.delete(key);
      }
    }
    for (const [id, a] of [...arms])
      if (rigs.get(id) !== a.rig || groups[id] !== a.rig.group) {
        removed.add(id);
        removedArms.add(id);
        if (job?.steps.some((s) => s.arm === id || s.peer === id) || job?.owner === id) {
          job = null;
          interrupted = true;
        }
        for (const c of couplers.values())
          if (c.partner === id || c.owner === id) {
            if (c.stage !== 'rack') interrupted = true;
            abandonCoupling(c);
          }
        const c = couplers.get(id);
        if (c) {
          fixCoupler(c, false);
          c.rack.removeFromParent();
          couplers.delete(id);
        }
        arms.delete(id);
        for (const [key, site] of sites) if (site.moduleId === id) sites.delete(key);
      }
    for (const [id, module] of Object.entries(groups)) {
      if (!module.visible) continue;
      module.traverse((node) => {
        const d = node.userData;
        if (!d.stationWorksite) return;
        const sid = d.siteId || node.name;
        registerSite(
          id + ':' + sid,
          id,
          node,
          d.interfaceFamily,
          d.purpose || 'grapple',
          d.labelZh || d.nameZh || d.label || sid
        );
      });
      if (rigs.get(id)?.type === 'TH') addCoupler(id, module);
    }
    for (const [key, site] of sites) if (!groups[site.moduleId]?.visible) sites.delete(key);
    for (const a of arms.values()) {
      const missing =
        invalidSites.has(a.base) ||
        !find(a.base) ||
        (a.contact && (invalidSites.has(a.contact) || !find(a.contact))) ||
        a.history.some((h) => invalidSites.has(h.base) || !find(h.base)) ||
        (a.carrierHome &&
          (removed.has(a.carrierHome.owner) ||
            !find(a.carrierHome.remote) ||
            !find(a.carrierHome.prior.base)));
      if (!missing) continue;
      const c = coupleFor(a.id);
      if (c && c.stage !== 'rack') abandonCoupling(c);
      atNativeSupport(a);
      interrupted = true;
    }
    if (
      interrupted ||
      job?.steps.some(
        (s) =>
          (s.site && (!find(s.site) || invalidSites.has(s.site))) ||
          removed.has(s.peer) ||
          removed.has(s.owner)
      )
    ) {
      job = null;
      lastReason = 'support-removed';
      lastBlocker = null;
      for (const a of arms.values()) {
        if (coupleFor(a.id)?.stage === 'both') continue;
        setGrip(a, a.supportEnd, 1);
        if (!held(a))
          setGrip(
            a,
            otherEnd(a.supportEnd),
            a.contact || a.berthLocked || couplers.get(a.id)?.stage === 'large' ? 1 : 0
          );
      }
    }
    // Restore only after all static sites (including other modules and both
    // sides of the coupler) have been registered.
    if (rigs.size) {
      for (const id of Object.keys(saved?.arms || {})) if (rigs.has(id)) addArm(id);
      restore();
    }
  }
  function inspect(id, targetId) {
    const a = addArm(id),
      site = find(targetId);
    if (!a) return fail('no-arm');
    if (!site) return fail('no-site');
    if (site.family !== family(a.rig.type)) return fail('wrong-interface');
    if (site.id === a.base) return fail('current-base');
    if ([...arms.values()].some((o) => o !== a && (o.base === site.id || o.contact === site.id)))
      return fail('occupied');
    const c = coupleFor(id),
      combinedPartner = c?.stage === 'both' && c.partner === id;
    const anchor = find(combinedPartner ? arms.get(c.owner).base : a.base);
    const reach = combinedPartner ? 16.7 : a.rig.type === 'TH' ? 10.75 : 5.85;
    if (
      anchor &&
      position(world(anchor.object)).distanceTo(position(world(site.object))) >
        reach * VIEW_UNITS_PER_METRE
    )
      return fail('out-of-reach');
    return okay();
  }
  function metrics(id, targetId) {
    const a = addArm(id),
      site = find(targetId);
    return a && site ? frameError(world(effector(a).tip), world(site.object)) : null;
  }
  function pairMetrics(id, peer) {
    const large = addArm(id),
      c = couplers.get(id);
    if (!large || !c) return null;
    if (c.stage === 'rack') return frameError(world(effector(large).tip), world(c.large));
    const small = addArm(c.partner || peer);
    if (!small) return null;
    const tip =
      c.stage === 'both'
        ? small.supportEnd === 'wrist'
          ? small.rig.tip
          : small.rig.baseTip
        : effector(small).tip;
    return frameError(world(tip), world(c.small));
  }
  function state(id) {
    const a = addArm(id);
    if (!a)
      return {
        base: null,
        contact: null,
        atHome: false,
        combined: false,
        partner: null,
        phase: 'idle',
        busy: false,
        workingEnd: 'wrist',
        reason: 'no-arm',
        cameraAvailable: false,
      };
    const c = coupleFor(id),
      combined = c?.stage === 'both',
      linked = combined || (c?.stage === 'large' && c.owner === id);
    const isHome =
      a.base === a.home &&
      a.berthLocked &&
      a.supportEnd === 'shoulder' &&
      angleDistance(a.task.angles, zeroAngles()) < 0.02 &&
      metrics(id, a.park)?.aligned;
    return {
      base: a.base,
      contact: a.contact,
      atHome: !!isHome,
      berthLocked: a.berthLocked,
      combined,
      partner: combined ? (id === c.owner ? c.partner : c.owner) : null,
      phase: job?.phase || 'idle',
      busy: !!job,
      paused: !!job?.paused,
      workingEnd: otherEnd(a.supportEnd),
      reason: lastReason,
      blocker: lastBlocker,
      canRelease: !!a.contact && !job,
      canStep: !!a.contact && !linked && !job,
      cameraAvailable:
        a.base === a.home && a.supportEnd === 'shoulder' && !a.contact && !linked && !job,
      coupler: c?.stage || 'rack',
      home: a.home,
      park: a.park,
    };
  }
  function tool(id) {
    const selected = addArm(id);
    if (!selected) return null;
    const c = coupleFor(id),
      combined = c?.stage === 'both';
    const a = combined ? addArm(c.partner) : selected;
    if (!a) return null;
    const end = effector(a),
      dock = find(a.departure);
    const needsDeploy = !!dock && frameError(world(end.tip), world(dock.object)).aligned;
    return {
      armId: a.id,
      ...end,
      combined,
      needsDeploy,
      canMove: !job && !a.contact && !a.task.transfer && !needsDeploy,
    };
  }
  function recordMotion(trail, from, to) {
    if (!trail.length || angleDistance(trail.at(-1), from) > 0.005) trail.push(from.slice());
    if (angleDistance(trail.at(-1), to) < 1e-6) return;
    if (trail.length > 1) {
      const old = trail.at(-2),
        middle = trail.at(-1),
        d = to.map((q, i) => q - old[i]);
      const length = d.reduce((sum, v) => sum + v * v, 0);
      const t = length ? d.reduce((sum, v, i) => sum + v * (middle[i] - old[i]), 0) / length : -1;
      // Keep changes of direction. A slowly curving servo path can replace its
      // last sample only while all seven (or fourteen) joints lie on the chord.
      if (
        t >= 0 &&
        t <= 1 &&
        angleDistance(old, to) < 7 &&
        middle.every((q, i) => Math.abs(q - old[i] - t * d[i]) < 0.01)
      ) {
        trail[trail.length - 1] = to.slice();
        return;
      }
    }
    trail.push(to.slice());
  }
  function endStop(arm, before, after) {
    const faces = [...sites.values()]
      .filter((s) => s.family === family(arm.rig.type) && s.id !== arm.base && s.kind !== 'coupler')
      .map((s) => s.object);
    if (arm.task.teaching) faces.push(...Object.values(arm.task.fixtures));
    const radius = (arm.rig.type === 'TH' ? 0.29 : 0.15) * VIEW_UNITS_PER_METRE;
    for (const face of faces) {
      const inverse = world(face).clone().invert();
      const first = inverse.clone().multiply(before),
        last = inverse.multiply(after);
      const point = position(last);
      if (Math.hypot(point.x, point.y) > radius || Math.abs(point.z) > 0.06 * VIEW_UNITS_PER_METRE)
        continue;
      // Interlocking socket meshes admit the designed seating corridor. A
      // manually driven hard face may approach zero but cannot pass through it.
      if (
        point.z < -0.0008 * VIEW_UNITS_PER_METRE &&
        point.z < position(first).z - 1e-6 &&
        frameError(world(face), after).degrees < 8
      )
        return face;
    }
    return null;
  }
  function jogTool(id, axes, seconds, options = {}) {
    const target = tool(id);
    if (!target) return { ...fail('no-arm'), moved: false };
    const a = arms.get(target.armId),
      who = { armId: a.id, moved: false };
    if (options.paused || job?.paused) return { ...fail('paused'), ...who };
    if (job || a.task.transfer) return { ...fail('busy'), ...who };
    if (a.contact) return { ...fail('end-occupied'), ...who };
    if (target.needsDeploy) return { ...fail('needs-deploy'), ...who };
    const c = coupleFor(id),
      large = target.combined ? arms.get(c.owner) : null;
    const anchor = find(large ? large.base : a.base);
    if (!anchor) return { ...fail('support-removed'), ...who };
    const support = world(anchor.object),
      optics = relativeFrame(target.tip, target.wrist);
    const chain = large ? combinedKinematics(large, a, c, support) : null;
    const forward = (q) => {
      if (chain) return chain.forward(q).multiply(optics);
      return a.kin
        .mobileWorld(q, support, a.supportEnd)
        .multiply(a.supportEnd === 'shoulder' ? a.kin.forward(q) : a.kin.base)
        .multiply(optics);
    };
    const start = large ? [...large.task.angles, ...a.task.angles] : a.task.angles;
    const joints = large ? [...large.rig.joints, ...a.rig.joints] : a.rig.joints;
    const step = servoStep(forward, joints, start, axes, seconds, options.fine);
    if (!step.moved) return { ...(step.reason ? fail(step.reason) : okay()), ...who };
    const targetTip = forward(step.angles).multiply(optics.clone().invert());
    const stop = endStop(a, world(target.tip), targetTip);
    if (stop) return { ...fail('obstructed', stop), ...who };
    let hit = null;
    if (large) hit = pairedSweep(large, a, start, step.angles, true);
    else if (!a.task.move(step.angles)) hit = a.task.blockedMesh;
    const reached = large ? [...large.task.angles, ...a.task.angles] : a.task.angles;
    who.moved = angleDistance(start, reached) > 1e-6;
    if (who.moved) {
      if (large) {
        a.pairTrail ||= { site: null, trail: [[...c.last.large, ...c.last.small]] };
        recordMotion(a.pairTrail.trail, start, reached);
      }
    }
    return { ...(hit ? fail('obstructed', hit) : okay()), ...who };
  }

  function rendezvous(c, large, small) {
    const bigBase = world(find(large.base).object),
      smallBase = world(find(small.base).object);
    const bigStart = large.task.angles,
      departure = find(small.departure);
    const rackAligned = frameError(world(effector(large).tip), world(c.rack)).aligned;
    const extraction = rackAligned
      ? withdraw(large, world(c.rack), bigBase, bigStart, 0.32)
      : { path: [] };
    if (!extraction.path) return extraction;
    const afterRack = extraction.path.at(-1) || bigStart;
    // Plan the second arm in the world pose where the first will actually
    // present the coupler. Checking both independently at the rack can accept
    // a branch that later crosses the large arm or the fixed rack guide.
    function tryMeeting(bigAngles, smallAngles) {
      const big = armPath(large, bigAngles, [], afterRack);
      if (!big.path) return big;
      const bigPath = [...extraction.path, ...big.path];
      try {
        large.task.applyCoordinatedPose(bigAngles);
        const little = reachFrame(small, world(c.small), smallBase, {
          exact: smallAngles,
          departure: departure ? world(departure.object) : null,
        });
        return little.path ? { big: bigPath, small: little.path } : little;
      } finally {
        large.task.applyCoordinatedPose(bigStart);
      }
    }
    const bigHint = large.rig.poses.rendezvous,
      smallHint = small.rig.poses.rendezvous;
    if (regularPose(bigHint) && regularPose(smallHint)) {
      const measured = tryMeeting(bigHint, smallHint);
      if (measured.big) return measured;
    }
    const here = reachFrame(small, world(c.small), smallBase);
    if (here.path && !rackAligned) return { big: [], small: here.path };
    const seeds = [small.task.angles, ...Object.values(small.rig.poses).filter(regularPose)];
    // The elbow and shoulder must actually extend into the shared work volume.
    // Sample the existing seven-joint chain, retain its end orientation, and
    // solve the other arm against the rigid adapter's two measured faces.
    let seed = 21351;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 1250; i++)
      seeds.push(
        small.rig.joints.map((j, index) => {
          if ((index === 1 || index === 5 || index === 6) && i < 400) return 0;
          return j.min + random() * (j.max - j.min);
        })
      );
    const invPair = c.smallFromLarge.clone().invert(),
      source = position(bigBase);
    const candidates = [];
    for (const q of seeds) {
      const mobile = small.kin.mobileWorld(q, smallBase, small.supportEnd);
      const wrist = mobile.multiply(
        small.supportEnd === 'shoulder' ? small.kin.forward(q) : small.kin.base.clone()
      );
      const goal = wrist.multiply(invPair);
      const dist = position(goal).distanceTo(source) / VIEW_UNITS_PER_METRE;
      if (dist < 10.55)
        candidates.push({ q, goal, score: dist + angleDistance(small.task.angles, q) * 0.002 });
    }
    candidates.sort((a, b) => a.score - b.score);
    for (const item of candidates.slice(0, 36)) {
      const local = large.kin.localGoal(item.goal, bigBase, large.supportEnd);
      for (const goal of large.kin.solve(local, bigHint || bigStart, { limit: 3, seeds: 7 })) {
        const result = tryMeeting(goal, item.q);
        if (result.big) return result;
      }
    }
    return { reason: candidates.length ? 'rendezvous-blocked' : 'no-overlap' };
  }
  function switchSupport(a, site, end) {
    a.departure = a.base;
    a.base = site;
    a.supportEnd = end;
    a.berthLocked = false;
    a.contact = null;
    a.supportTrail = [];
    place(a, a.task.angles);
    a.rig.mobile.updateWorldMatrix(true, true);
    follow(a);
  }
  function execute(step) {
    const a = arms.get(step.arm),
      c = couplers.get(step.owner);
    switch (step.action) {
      case 'contact':
        if (!metrics(step.arm, step.site)?.aligned) return fail('not-aligned');
        if (job.pairCapture?.arm === a.id && job.pairCapture.site === step.site) {
          a.pairTrail = { site: step.site, trail: job.pairCapture.trail };
          job.pairCapture = null;
        } else if (a.approach?.site === step.site)
          for (const p of a.approach.trail) {
            if (!a.supportTrail.length || angleDistance(a.supportTrail.at(-1), p) > 0.005)
              a.supportTrail.push(p.slice());
          }
        a.contact = step.site;
        a.departure = null;
        break;
      case 'aligned':
        if (!metrics(step.arm, step.site)?.aligned) return fail('not-aligned');
        break;
      case 'release':
        a.departure = a.contact;
        a.contact = null;
        break;
      case 'step':
        a.history.push({
          base: a.base,
          end: a.supportEnd,
          q: [...a.task.angles],
          trail: copy(a.supportTrail.length ? a.supportTrail : a.approach?.trail) || [],
        });
        switchSupport(a, a.contact, otherEnd(a.supportEnd));
        break;
      case 'back':
        switchSupport(a, step.site, step.end);
        a.history.pop();
        break;
      case 'replay-step':
        if (!metrics(a.id, step.site)?.aligned) return fail('not-aligned');
        a.history.push(copy(step.previous));
        switchSupport(a, step.site, otherEnd(step.previous.end));
        break;
      case 'park':
        if (!metrics(step.arm, a.park)?.aligned || a.base !== a.home) return fail('not-aligned');
        if (a.grips.wrist < 0.999) {
          // Old saved return programs ended as soon as the face reached its
          // berth. Finish the physical lock before publishing the parked state.
          job.steps.splice(job.i + 1, 0, grip(a.id, 'wrist', 1), event('park', { arm: a.id }));
          break;
        }
        a.berthLocked = true;
        a.departure = a.park;
        a.supportTrail = [];
        break;
      case 'unlocked':
        a.berthLocked = false;
        break;
      case 'finish-home':
        job.steps.splice(job.i + 1, 0, ...parkingSteps(a));
        break;
      case 'park-arm': {
        if (state(a.id).atHome && !held(a)) break;
        const c = coupleFor(a.id),
          large =
            c?.stage === 'both' || (c?.stage === 'large' && c.owner === a.id)
              ? arms.get(c.owner)
              : null;
        let actions;
        if (large) actions = separationSteps(large, c, true);
        else {
          if (a.base !== a.home && !a.history.length && !a.carrierHome)
            return fail('home-route-missing');
          actions = [
            ...(held(a) ? [{ kind: 'stow-camera', arm: a.id }] : []),
            ...(a.carrierHome ? [event('prepare-recall', { arm: a.id })] : []),
            event('finish-home', { arm: a.id }),
          ];
        }
        job.steps.splice(job.i + 1, 0, ...actions);
        break;
      }
      case 'prepare-recall': {
        const memo = a.carrierHome,
          carrier = arms.get(memo?.owner),
          c = couplers.get(memo?.owner);
        if (!carrier || !c) return fail('carrier-unavailable');
        const id = carrier.id,
          route = [];
        if (held(carrier)) route.push({ kind: 'stow-camera', arm: id });
        if (c.stage === 'both' || (c.stage === 'large' && carrier.base !== memo.bigBase))
          route.push(...separationSteps(carrier, c, true), event('prepare-recall', { arm: a.id }));
        else if (carrier.contact)
          route.push(
            grip(id, otherEnd(carrier.supportEnd), 0),
            event('release', { arm: id }),
            event('prepare-recall', { arm: a.id })
          );
        else if (carrier.base !== memo.bigBase) {
          if (memo.bigBase !== carrier.home && !memo.bigHistory?.length)
            return fail('carrier-unavailable');
          route.push(...parkingSteps(carrier));
          for (const [i, h] of (memo.bigHistory || []).entries()) {
            const site = memo.bigHistory[i + 1]?.base || memo.bigBase;
            route.push(
              ...(h.trail || []).map((q) => joints(id, q)),
              reach(id, site, { exact: h.q }),
              event('aligned', { arm: id, site }),
              grip(id, otherEnd(h.end), 1),
              grip(id, h.end, 0),
              event('replay-step', { arm: id, site, previous: h })
            );
          }
        }
        job.steps.splice(job.i + 1, 0, ...route);
        break;
      }
      case 'deployed':
        a.departure = null;
        if (step.owner) {
          a.pairTrail ||= { site: null, trail: [] };
          for (const q of step.trail)
            if (!a.pairTrail.trail.length || angleDistance(q, a.pairTrail.trail.at(-1)) > 0.005)
              a.pairTrail.trail.push(q.slice());
        } else
          for (const q of step.trail)
            if (!a.supportTrail.length || angleDistance(q, a.supportTrail.at(-1)) > 0.005)
              a.supportTrail.push(q.slice());
        break;
      case 'take':
        if (!metrics(step.arm, c.rackId)?.aligned) return fail('not-aligned');
        c.stage = 'large';
        a.departure = c.rackId;
        fixCoupler(c, true);
        break;
      case 'replace':
        if (!metrics(step.arm, c.rackId)?.aligned) return fail('not-aligned');
        c.stage = 'rack';
        c.partner = null;
        c.last = null;
        c.delivered = null;
        c.outbound = c.inbound = null;
        a.departure = c.rackId;
        fixCoupler(c, false);
        break;
      case 'join': {
        const small = arms.get(step.peer);
        if (!frameError(world(effector(small).tip), world(c.small)).aligned)
          return fail('not-aligned');
        c.last = {
          base: small.base,
          end: small.supportEnd,
          large: [...a.task.angles],
          small: [...small.task.angles],
          history: copy(small.history),
          outbound: copy(c.outbound),
          inbound: copy(c.inbound),
        };
        small.pairTrail = null;
        c.partner = small.id;
        c.stage = 'both';
        switchSupport(small, c.smallId, otherEnd(small.supportEnd));
        break;
      }
      case 'recall-join': {
        const small = arms.get(step.peer),
          memo = small.carrierHome;
        if (!frameError(world(effector(small).tip), world(c.small)).aligned)
          return fail('not-aligned');
        c.last = copy(memo.prior);
        c.partner = small.id;
        c.stage = 'both';
        switchSupport(small, c.smallId, otherEnd(small.supportEnd));
        break;
      }
      case 'separate': {
        const small = arms.get(step.peer),
          s = c.last;
        const target = step.site || s.base;
        if (!metrics(small.id, target)?.aligned) return fail('not-aligned');
        if (target !== s.base) {
          small.carrierHome = {
            owner: c.owner,
            bigBase: a.base,
            bigHistory: copy(a.history),
            remote: target,
            prior: copy(s),
            remoteBig: [...a.task.angles],
            remoteSmall: [...small.task.angles],
            path: copy(small.pairTrail?.trail) || [
              [...s.large, ...s.small],
              [...a.task.angles, ...small.task.angles],
            ],
          };
          c.delivered = small.id;
        } else small.carrierHome = null;
        switchSupport(small, target, otherEnd(small.supportEnd));
        small.history = target === s.base ? copy(s.history) : [];
        c.partner = null;
        c.stage = 'large';
        break;
      }
    }
    return okay();
  }
  function runEventQueue() {
    while (job && !job.motion) {
      const s = job.steps[job.i];
      if (!s) {
        job = null;
        return okay();
      }
      if (s.kind === 'event') {
        const result = execute(s);
        if (!result.ok) return result;
        job.i++;
        if (
          [
            'contact',
            'release',
            'step',
            'back',
            'take',
            'replace',
            'join',
            'separate',
            'recall-join',
            'unlocked',
          ].includes(s.action)
        ) {
          job.trace = [];
          if (job.parkRequest) {
            const ids = job.parkRequest;
            job = null;
            return startParking(ids);
          }
        }
        continue;
      }
      const a = arms.get(s.arm);
      if (!a) return fail('no-arm');
      if (a.berthLocked && ['reach', 'joints', 'paired', 'pair-joints'].includes(s.kind)) {
        // The planner may probe candidate poses while seated. Actual motion
        // starts only after the terminal has completed the release stroke.
        if (!(s.kind === 'reach' && s.site === a.park && state(a.id).atHome)) {
          job.steps.splice(job.i, 0, grip(a.id, 'wrist', 0), event('unlocked', { arm: a.id }));
          continue;
        }
      }
      if (s.kind === 'stow-camera') {
        if (!held(a)) {
          a.task.setServicing(false);
          job.i++;
          continue;
        }
        a.task.setServicing(true);
        if (a.task.transfer) {
          job.phase = 'securing-camera';
          job.motion = { kind: 'camera-transfer' };
          break;
        }
        let selected = null,
          blocked = null;
        for (const dest of [a.task.destination, a.task.destination === 'A' ? 'B' : 'A']) {
          const route = a.task.plan(a.rig.poses[dest]);
          if (route) {
            selected = { dest, route };
            break;
          }
          blocked = a.task.blockedMesh || blocked;
        }
        if (!selected) return fail(blocked ? 'obstructed' : 'pose-unreachable', blocked);
        a.task.setDestination(selected.dest);
        job.phase = 'securing-camera';
        if (selected.route.length) {
          job.motion = {
            kind: 'move',
            from: a.task.angles.slice(),
            path: selected.route,
            t: 0,
            repeat: true,
          };
          break;
        }
        if (!a.task.capture()) return fail('not-aligned');
        if (a.task.transfer) {
          job.motion = { kind: 'camera-transfer' };
          break;
        }
        continue;
      }
      if (s.kind === 'grip') {
        job.phase = s.value ? 'locking' : 'releasing';
        job.motion = { kind: 'grip', from: a.grips[s.end], to: s.value, t: 0 };
        break;
      }
      if (s.kind === 'paired' || s.kind === 'pair-joints') {
        const large = arms.get(s.owner),
          c = couplers.get(s.owner),
          target = find(s.site);
        if (!large || !c || (!target && s.kind === 'paired')) return fail('no-site');
        const start = [...large.task.angles, ...a.task.angles];
        let planned;
        if (s.kind === 'pair-joints') {
          const blocker = pairedSweep(large, a, start, s.q);
          planned = blocker
            ? { reason: 'obstructed', blocker }
            : { path: angleDistance(start, s.q) > 0.01 ? [s.q] : [] };
        } else {
          const kin = combinedKinematics(large, a, c, world(find(large.base).object));
          planned = pairRoute(
            large,
            a,
            kin,
            world(target.object),
            c.last && [...c.last.large, ...c.last.small],
            target.object.userData.coordinatedPath
          );
          if (planned.path) {
            const prior = a.pairTrail?.trail || [[...c.last.large, ...c.last.small]];
            job.pairCapture = {
              arm: a.id,
              site: s.site,
              trail: [
                ...prior.map((q) => q.slice()),
                ...(angleDistance(prior.at(-1), start) > 0.001 ? [start] : []),
                ...planned.path.map((q) => q.slice()),
              ],
            };
          }
        }
        if (!planned.path) return fail(planned.reason, planned.blocker);
        if (!planned.path.length) {
          job.i++;
          continue;
        }
        job.phase = job.verb === 'park' || job.verb === 'park-all' ? 'returning' : 'approaching';
        job.motion = { kind: 'paired', from: start, path: planned.path, t: 0 };
        rememberSegment(s);
        break;
      }
      let planned;
      if (s.kind === 'reach') {
        const target = find(s.site);
        if (!target) return fail('no-site');
        const source = find(a.base);
        const from =
            source.kind === 'home'
              ? 'home-base'
              : source.object.userData.siteId || a.base.split(':').at(-1),
          data = target.object.userData;
        const departure = find(a.departure);
        const hint =
          s.preferred ||
          data.preferredAngles?.[from] ||
          (s.site === couplers.get(a.id)?.rackId ? a.rig.poses.couplerRack : null);
        let via = data.approachRoutes?.[from];
        if (s.site === a.park && !via && departure)
          via = departure.object.userData.approachRoutes?.['home-base']?.slice().reverse();
        planned = reachFrame(a, world(target.object), world(source.object), {
          preferred: hint,
          via,
          exact: s.exact,
          departure: departure ? world(departure.object) : null,
        });
        if (planned.path && job.verb === 'grapple')
          a.approach = {
            site: s.site,
            trail: [[...a.task.angles], ...planned.path.map((q) => q.slice())],
          };
        const c = couplers.get(a.id),
          recipient = arms.get(c?.delivered);
        if (planned.path && recipient?.carrierHome && s.site === c.rackId)
          recipient.carrierHome.toRack = [
            [...a.task.angles],
            ...planned.path.map((q) => q.slice()),
          ];
      } else planned = armPath(a, s.q);
      if (!planned.path) return fail(planned.reason, planned.blocker);
      if (!planned.path.length) {
        job.i++;
        continue;
      }
      job.phase =
        job.verb === 'park' || job.verb === 'park-all'
          ? 'returning'
          : job.verb === 'combine'
            ? 'rendezvous'
            : job.verb === 'separate'
              ? 'returning-partner'
              : 'approaching';
      job.motion = { kind: 'move', from: [...a.task.angles], path: planned.path, t: 0 };
      rememberSegment(s);
      break;
    }
    return okay();
  }
  function rejected(result) {
    // Keep only the path actually travelled before an obstacle. A future
    // return must not start by visiting the unreachable end of a planned path.
    for (const trace of job?.trace || []) {
      const a = arms.get(trace.arm);
      if (!a) continue;
      if (trace.kind === 'pair-joints') {
        a.pairTrail ||= { site: null, trail: [] };
        const trail = a.pairTrail.trail;
        if (!trail.length || angleDistance(trail.at(-1), trace.q) > 0.005)
          trail.push(trace.q.slice());
      } else if (!a.supportTrail.length || angleDistance(a.supportTrail.at(-1), trace.q) > 0.005)
        a.supportTrail.push(trace.q.slice());
    }
    for (const a of arms.values()) a.task.setServicing(false);
    job = null;
    lastReason = result.reason;
    lastBlocker = result.blocker || null;
    return result;
  }
  function begin(id, verb, steps) {
    lastReason = lastBlocker = null;
    job = {
      owner: id,
      verb,
      phase: 'approaching',
      steps,
      i: 0,
      motion: null,
      paused: false,
      trace: [],
    };
    const result = runEventQueue();
    return result.ok ? result : rejected(result);
  }
  function parkingSteps(a) {
    const id = a.id,
      q = [];
    let end = a.supportEnd;
    if (a.contact) q.push(grip(id, otherEnd(end), 0), event('release', { arm: id }));
    const trace = a.supportTrail.length
      ? a.supportTrail
      : a.contact && a.approach?.site === a.contact
        ? a.approach.trail
        : [];
    for (const p of trace.slice().reverse()) q.push(joints(id, p));
    for (const old of [...a.history].reverse()) {
      q.push(
        reach(id, old.base, { preferred: old.q, exact: old.q }),
        grip(id, otherEnd(end), 1),
        grip(id, end, 0),
        event('back', { arm: id, site: old.base, end: old.end })
      );
      q.push(
        ...(old.trail || [])
          .slice(0, -1)
          .reverse()
          .map((p) => joints(id, p))
      );
      end = old.end;
    }
    if (a.carrierHome) return [...q, ...recallSteps(a, end)];
    q.push(
      reach(id, a.park, { exact: zeroAngles() }),
      event('aligned', { arm: id, site: a.park }),
      grip(id, 'wrist', 1),
      event('park', { arm: id })
    );
    return q;
  }
  function recallSteps(small, end) {
    const memo = small.carrierHome,
      large = arms.get(memo.owner),
      id = large.id,
      peer = small.id,
      c = couplers.get(id),
      which = otherEnd(large.supportEnd);
    // After delivery an operator can use the small arm at its new station.
    // Recover its documented meeting pose while the remote base is still locked.
    const q = [joints(peer, memo.remoteSmall)];
    if (c.stage === 'rack') {
      const exact = memo.toRack?.at(-1);
      q.push(
        reach(id, c.rackId, { preferred: exact, exact }),
        grip(id, which, 1),
        event('take', { arm: id, owner: id })
      );
    }
    q.push(
      ...(memo.toRack || [memo.remoteBig])
        .slice()
        .reverse()
        .map((p) => joints(id, p)),
      event('aligned', { arm: peer, site: c.smallId }),
      grip(peer, otherEnd(end), 1),
      grip(peer, end, 0),
      event('recall-join', { arm: id, owner: id, peer })
    );
    q.push(
      ...memo.path
        .slice()
        .reverse()
        .map((p) => ({ kind: 'pair-joints', arm: peer, owner: id, q: p }))
    );
    q.push(
      { kind: 'pair-joints', arm: peer, owner: id, q: [...memo.prior.large, ...memo.prior.small] },
      event('aligned', { arm: peer, site: memo.prior.base }),
      grip(peer, memo.prior.end, 1),
      grip(peer, otherEnd(memo.prior.end), 0),
      event('separate', { arm: id, owner: id, peer, site: memo.prior.base }),
      ...(memo.prior.inbound || [])
        .slice()
        .reverse()
        .map((p) => joints(peer, p)),
      ...(memo.prior.outbound || [])
        .slice()
        .reverse()
        .map((p) => joints(id, p)),
      reach(id, c.rackId),
      grip(id, which, 0),
      event('replace', { arm: id, owner: id }),
      event('finish-home', { arm: peer }),
      event('finish-home', { arm: id })
    );
    return q;
  }
  function separationSteps(large, c, returnHome) {
    const id = large.id,
      which = otherEnd(large.supportEnd),
      small = arms.get(c.partner),
      steps = [];
    if (c.stage === 'both') {
      const prior = c.last,
        peer = small.id,
        sw = otherEnd(small.supportEnd);
      const deposit = returnHome ? null : small.contact,
        site = deposit || prior.base;
      if (returnHome && small.contact)
        steps.push(grip(peer, sw, 0), event('release', { arm: peer }));
      if (!deposit) {
        for (const q of (small.pairTrail?.trail || []).slice().reverse())
          steps.push({ kind: 'pair-joints', arm: peer, owner: id, q });
        steps.push(
          { kind: 'pair-joints', arm: peer, owner: id, q: [...prior.large, ...prior.small] },
          event('aligned', { arm: peer, site }),
          grip(peer, sw, 1)
        );
      }
      steps.push(
        grip(peer, small.supportEnd, 0),
        event('separate', { arm: id, owner: id, peer, site })
      );
      if (site === prior.base) {
        for (const q of (prior.inbound || []).slice().reverse()) steps.push(joints(peer, q));
        for (const q of (prior.outbound || []).slice().reverse()) steps.push(joints(id, q));
      }
    }
    steps.push(reach(id, c.rackId), grip(id, which, 0), event('replace', { arm: id, owner: id }));
    if (returnHome) {
      if (small) steps.push(event('finish-home', { arm: small.id }));
      steps.push(event('finish-home', { arm: id }));
    }
    return steps;
  }
  function rememberSegment(step) {
    if (!job || job.verb === 'park' || job.verb === 'park-all') return;
    const from = job.motion.from;
    const undo =
      job.motion.kind === 'paired'
        ? { kind: 'pair-joints', arm: step.arm, owner: step.owner, q: from.slice() }
        : joints(step.arm, from);
    (job.trace ||= []).push(undo);
  }
  function startParking(ids) {
    for (const id of rigs.keys()) addArm(id);
    const subjects = ids.filter((id) => arms.has(id));
    if (!subjects.length) return fail('no-arm');
    subjects.sort((l, r) => Number(!!arms.get(r).carrierHome) - Number(!!arms.get(l).carrierHome));
    if (job && (job.verb === 'park' || job.verb === 'park-all')) {
      job.paused = false;
      for (const id of subjects)
        if (!job.steps.some((s) => s.action === 'park-arm' && s.arm === id))
          job.steps.push(event('park-arm', { arm: id }));
      return okay();
    }
    if (job?.motion?.kind === 'grip') {
      // Finish the lock/release transaction before changing its physical owner.
      job.parkRequest = subjects;
      job.paused = false;
      return okay();
    }
    const reverse = job ? (job.trace || []).slice().reverse() : [];
    // A legacy in-flight save may predate the per-segment return trace.
    if (job?.motion?.from?.length && !reverse.length) {
      const s = job.steps[job.i],
        q = job.motion.from;
      reverse.push(
        q.length === 14
          ? { kind: 'pair-joints', arm: s.arm, owner: s.owner, q: q.slice() }
          : joints(s.arm, q)
      );
    }
    return begin(subjects[0], subjects.length > 1 ? 'park-all' : 'park', [
      ...reverse,
      ...subjects.map((arm) => event('park-arm', { arm })),
    ]);
  }
  function deploy(a, unberthOnly = false) {
    const c = coupleFor(a.id);
    if (c?.stage === 'both') {
      const large = arms.get(c.owner),
        small = arms.get(c.partner),
        dock = find(small.departure);
      if (small.contact) return fail('end-occupied');
      if (!dock || !metrics(small.id, dock.id).aligned) return okay();
      const solver = combinedKinematics(large, small, c, world(find(large.base).object));
      const start = [...large.task.angles, ...small.task.angles],
        path = [];
      let prior = start;
      for (let i = 1; i <= 4; i++) {
        const target = world(dock.object)
          .clone()
          .multiply(new Matrix4().makeTranslation(0, 0, i * 0.045 * VIEW_UNITS_PER_METRE));
        const next = solver.solve(target, prior, 1)[0];
        if (!next || angleDistance(next, prior) > 20) return fail('pose-unreachable');
        const hit = pairedSweep(large, small, prior, next);
        if (hit) return fail('obstructed', hit);
        path.push(next);
        prior = next;
      }
      return begin(a.id, 'deploy', [
        ...path.map((q) => ({ kind: 'pair-joints', arm: small.id, owner: large.id, q })),
        event('deployed', { arm: small.id, owner: large.id, trail: [start, ...path] }),
      ]);
    }
    if (a.contact) return fail('end-occupied');
    const source = world(find(a.base).object),
      dock = find(a.departure),
      start = a.task.angles;
    const docked = dock && metrics(a.id, dock.id).aligned;
    const departure = docked
      ? withdraw(a, world(dock.object), source, start, a.rig.type === 'TH' ? 0.32 : 0.18)
      : { path: [] };
    if (!departure.path) return fail(departure.reason, departure.blocker);
    if (unberthOnly || a.base !== a.home || a.supportEnd !== 'shoulder') {
      if (!departure.path.length) return okay();
      return begin(a.id, 'deploy', [
        ...departure.path.map((p) => joints(a.id, p)),
        event('deployed', { arm: a.id, trail: [start, ...departure.path] }),
      ]);
    }
    const from = departure.path.at(-1) || start;
    let blocker = null;
    const { transit, rendezvous } = a.rig.poses;
    const openPoses = [transit];
    if (regularPose(rendezvous))
      openPoses.push(transit.map((q, j) => q * 0.65 + rendezvous[j] * 0.35));
    for (const goal of openPoses) {
      const safe = armPath(a, goal, [], from);
      if (!safe.path) {
        blocker = safe.blocker;
        continue;
      }
      const trail = [...departure.path, ...safe.path];
      return begin(a.id, 'deploy', [
        ...trail.map((p) => joints(a.id, p)),
        event('deployed', { arm: a.id, trail: [start, ...trail] }),
      ]);
    }
    return fail(blocker ? 'obstructed' : 'pose-unreachable', blocker);
  }
  function command(id, verb, targetId) {
    const a = addArm(id);
    if (!a) return fail('no-arm');
    for (const key of rigs.keys()) addArm(key);
    if (verb === 'park') return startParking([id]);
    if (job) return fail(job.paused ? 'paused' : 'busy');
    if (held(a)) return fail('payload-held');
    if (verb === 'deploy' || verb === 'unberth') return deploy(a, verb === 'unberth');
    const which = otherEnd(a.supportEnd),
      c = coupleFor(id),
      busy = c?.stage === 'both' || (c?.stage === 'large' && c.owner === id);
    const S = (name, data = {}) => event(name, { arm: id, ...data });
    if (verb === 'grapple') {
      if (a.contact || (busy && c.owner === id)) return fail('end-occupied');
      const status = inspect(id, targetId);
      if (!status.ok) return status;
      const go =
        c?.stage === 'both' && c.partner === id
          ? { kind: 'paired', arm: id, owner: c.owner, site: targetId }
          : reach(id, targetId);
      return begin(id, verb, [
        go,
        S('aligned', { site: targetId }),
        grip(id, which, 1),
        S('contact', { site: targetId }),
      ]);
    }
    if (verb === 'release') {
      if (!a.contact) return fail('no-contact');
      return begin(id, verb, [grip(id, which, 0), S('release')]);
    }
    if (verb === 'step') {
      if (!a.contact) return fail('double-support-required');
      if (busy) return fail('separate-first');
      return begin(id, verb, [grip(id, a.supportEnd, 0), S('step')]);
    }
    if (!['combine', 'separate'].includes(verb)) return fail('unknown-command');
    if (a.rig.type !== 'TH') return fail('large-required');
    const equipment = couplers.get(id);
    if (!equipment) return fail('no-coupler');
    const donor = equipment.stage === 'both' ? equipment.partner : targetId;
    const small = donor ? addArm(donor) : null;
    if (verb === 'combine') {
      if (!small || small.rig.type !== 'WT') return fail('small-required');
      if (held(small)) return fail('payload-held');
      if (a.contact || small.contact) return fail('end-occupied');
      if (equipment.stage === 'both' || coupleFor(small.id)?.stage === 'both')
        return fail('already-combined');
      if (
        position(world(find(a.base).object)).distanceTo(position(world(find(small.base).object))) >
        16.6 * VIEW_UNITS_PER_METRE
      )
        return fail('no-overlap');
      if (equipment.stage === 'rack')
        return begin(id, verb, [
          reach(id, equipment.rackId),
          grip(id, which, 1),
          S('take', { owner: id }),
        ]);
      const route = rendezvous(equipment, a, small);
      if (!route.big) return fail(route.reason, route.blocker);
      equipment.outbound = [[...a.task.angles], ...route.big.map((q) => q.slice())];
      equipment.inbound = [[...small.task.angles], ...route.small.map((q) => q.slice())];
      const sw = otherEnd(small.supportEnd);
      return begin(id, verb, [
        ...route.big.map((q) => joints(id, q)),
        ...route.small.map((q) => joints(small.id, q)),
        event('aligned', { arm: small.id, site: equipment.smallId }),
        grip(small.id, sw, 1),
        grip(small.id, small.supportEnd, 0),
        S('join', { owner: id, peer: small.id }),
      ]);
    }
    if (equipment.stage === 'rack') return fail('not-combined');
    return begin(id, verb, separationSteps(a, equipment, false));
  }
  function tick(dt) {
    if (!job || job.paused || !(dt > 0)) return false;
    const result = runEventQueue();
    if (!result.ok) {
      rejected(result);
      return true;
    }
    if (!job) return true;
    const motion = job.motion,
      step = job.steps[job.i],
      a = arms.get(step.arm);
    if (step.kind === 'stow-camera') a.task.setServicing(true);
    if (motion.kind === 'camera-transfer') {
      if (a.task.transfer) a.task.updateGrip(dt);
      if (!a.task.transfer) {
        job.motion = null;
        const r = runEventQueue();
        if (!r.ok) rejected(r);
      }
      return true;
    }
    const duration =
      motion.kind === 'grip'
        ? a.rig.type === 'TH'
          ? 1.45
          : 0.65
        : Math.max(0.22, angleDistance(motion.from, motion.path[0]) / 55);
    motion.t = Math.min(1, motion.t + dt / duration);
    const t = motion.t * motion.t * (3 - 2 * motion.t);
    if (motion.kind === 'grip')
      setGrip(a, step.end, motion.from + (motion.to - motion.from) * motion.t);
    else {
      const q = motion.from.map((n, i) => n + (motion.path[0][i] - n) * t);
      if (motion.kind === 'paired') {
        const large = arms.get(step.owner);
        const at = [...large.task.angles, ...a.task.angles];
        const hit = pairedSweep(large, a, at, q, true);
        if (hit) {
          rejected(fail('obstructed', hit));
          return true;
        }
      } else {
        driving = true;
        let ok;
        try {
          ok = a.task.move(q);
        } finally {
          driving = false;
        }
        if (!ok) {
          rejected(fail('obstructed', a.task.blockedMesh));
          return true;
        }
      }
    }
    if (motion.t === 1) {
      if (motion.kind !== 'grip' && motion.path.length > 1) {
        motion.path.shift();
        motion.from =
          motion.kind === 'paired'
            ? [...arms.get(step.owner).task.angles, ...a.task.angles]
            : [...a.task.angles];
        motion.t = 0;
        rememberSegment(step);
      } else {
        if (!motion.repeat) job.i++;
        job.motion = null;
        const outcome = runEventQueue();
        if (!outcome.ok) rejected(outcome);
      }
    }
    return true;
  }
  function snapshot() {
    return {
      version: 1,
      arms: Object.fromEntries(
        [...arms].map(([id, a]) => [
          id,
          {
            base: a.base,
            contact: a.contact,
            departure: a.departure,
            approach: copy(a.approach),
            pairTrail: copy(a.pairTrail),
            carrierHome: copy(a.carrierHome),
            supportEnd: a.supportEnd,
            berthLocked: a.berthLocked,
            history: copy(a.history),
            supportTrail: copy(a.supportTrail),
            grips: { ...a.grips },
          },
        ])
      ),
      couplers: Object.fromEntries(
        [...couplers]
          .filter(([, c]) => c.stage !== 'rack')
          .map(([id, c]) => [
            id,
            {
              stage: c.stage,
              partner: c.partner,
              last: copy(c.last),
              outbound: copy(c.outbound),
              inbound: copy(c.inbound),
              delivered: c.delivered,
            },
          ])
      ),
      job: copy(job),
    };
  }
  rebuild();
  return {
    state,
    tool,
    jogTool,
    parkAll() {
      return startParking([...rigs.keys()]);
    },
    training(id) {
      return !!arms.get(id)?.task.teaching;
    },
    setTraining(id, value) {
      const a = addArm(id);
      if (!a) return false;
      a.task.setTraining(!!value);
      return a.task.teaching;
    },
    hideTraining() {
      for (const a of arms.values()) {
        a.task.setServicing(false);
        a.task.setTraining(false);
      }
    },
    command(id, verb, target) {
      const result = command(id, verb, target);
      if (!job && !result.ok) {
        lastReason = result.reason;
        lastBlocker = result.blocker || null;
      }
      return result;
    },
    inspect,
    metrics,
    pairMetrics,
    tick,
    snapshot,
    rebuild,
    sites(id) {
      addArm(id);
      return [...sites.values()].filter((s) => s.kind !== 'coupler');
    },
    effector(id) {
      const a = addArm(id);
      return a ? effector(a) : null;
    },
    stop() {
      if (!job) return false;
      job.paused = true;
      return true;
    },
    resume() {
      if (!job) return false;
      job.paused = false;
      return true;
    },
    get busy() {
      return !!job;
    },
    get reason() {
      return lastReason;
    },
    get blocker() {
      return lastBlocker;
    },
  };
}
