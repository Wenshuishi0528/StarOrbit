import { Group, Matrix4, Vector3, MathUtils } from 'three';
import {
  createArmKinematics,
  frameError,
  relativeFrame,
  zeroAngles,
  angleDistance,
} from './station-arm-kinematics.js';
import {
  ARM_SWEEP_DEGREES,
  reachFrame,
  armPath,
  withdraw,
  capturePath,
} from './station-arm-path.js';
import { combinedKinematics, pairedSweep, pairRoute } from './station-arm-pair.js';
import { pickupPath } from './station-arm-pickup.js';
import { bindTianheTerminal, terminalPhases } from './station-arm-terminal.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { servoStep } from './station-arm-servo.js';
import { armCaptureWindow } from './station-arm-capture.js';
import { deploymentPoses } from './station-arm-rig.js';
import { createArmWingDrive, wingDelta } from './station-arm-solar.js';
import { createArmWorkWings } from './station-arm-work-wings.js';
import { createArmSolarControl } from './station-arm-solar-control.js';
import { inZenithWorkspace, planZenith } from './station-arm-zenith.js';
import { SOLAR_WING_DEGREES_PER_SECOND } from './orbit.js';

const family = (type) => (type === 'TH' ? 'large' : 'small');
const siteLayout = 3;
const otherEnd = (end) => (end === 'shoulder' ? 'wrist' : 'shoulder');
const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const regularPose = (q) => Array.isArray(q) && q.length === 7 && q.every(Number.isFinite);
const okay = () => ({ ok: true, reason: null, blocker: null });
const fail = (reason, blocker = null) => ({ ok: false, reason, blocker });
const position = (m) => new Vector3().setFromMatrixPosition(m);
// The boot frame faces +Z with -X to the rider's right. Express it in the
// wrist pilot's optical convention, keeping the pivot between the two soles.
const helmetAxes = new Matrix4().makeRotationY(Math.PI);
function riderFrame(offset) {
  return offset
    .clone()
    .setPosition(position(offset).multiplyScalar(VIEW_UNITS_PER_METRE))
    .multiply(helmetAxes);
}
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

// Keep independent v1.85–1.87 work where its saved frames still move together.
// Wentian's two home berths moved with its arm, relative to other fixtures.
function armsUsingOldFixtures(saved, rigs, arms) {
  const affected = new Set();
  const links = [];
  function usesOldFixture(value, smallArm) {
    if (typeof value === 'string')
      return (
        /:(TH_BARREL|WT_FORE|MT_FORE)$/.test(value) ||
        (smallArm &&
          value.includes(':') &&
          !['home-base', 'home-park', 'camera'].some((site) => value === smallArm + ':' + site))
      );
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value) && typeof value[0] === 'number') return false;
    return Object.values(value).some((entry) => usesOldFixture(entry, smallArm));
  }
  function register(record, participants, movedFrame = false) {
    const ids = participants.filter(Boolean);
    const smallArm = ids.find((id) => rigs.get(id)?.type === 'WT');
    if (movedFrame || usesOldFixture(record, smallArm)) for (const id of ids) affected.add(id);
    if (ids.length > 1) links.push(ids);
  }
  for (const [id, arm] of Object.entries(saved.arms || {}))
    register(
      arm,
      [id, arm.carrierHome?.owner],
      rigs.get(id)?.type === 'WT' && !!arms.get(id)?.task.transfer
    );
  for (const [id, coupler] of Object.entries(saved.couplers || {}))
    register(
      coupler,
      [id, coupler.partner, coupler.delivered],
      !!(coupler.partner || coupler.last)
    );
  if (saved.job) {
    const steps = saved.job.steps || [];
    // The teaching camera's three mounting frames stayed on the hull.
    const oldCameraJob = steps.some(
      (step) =>
        rigs.get(step.arm)?.type === 'WT' &&
        (step.kind === 'capture-camera' ||
          step.kind === 'stow-camera' ||
          (step.kind === 'capture-align' && !step.physicalSite))
    );
    register(
      saved.job,
      [saved.job.owner, ...steps.flatMap((step) => [step.arm, step.owner, step.peer])],
      oldCameraJob
    );
  }
  // Both ends of a shared load or an interrupted joint operation must recover together.
  let size;
  do {
    size = affected.size;
    for (const ids of links)
      if (ids.some((id) => affected.has(id))) for (const id of ids) affected.add(id);
  } while (size !== affected.size);
  return affected;
}

export function createStationArmOperations({
  groups,
  rigs,
  exercise,
  saved,
  wingDrive,
  wingTracking = () => false,
}) {
  const arms = new Map(),
    sites = new Map(),
    couplers = new Map(),
    removedArms = new Set();
  const handoverPlans = new WeakMap();
  let job = null,
    restored = false,
    driving = false,
    lastReason = null,
    lastBlocker = null;
  const find = (id) => sites.get(id);
  const parentCore = (id) => (id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'TH');
  const armCore = (a) => (a.rig.type === 'TH' ? a.id : parentCore(a.id));
  const motors = createArmWingDrive(groups, wingDrive);
  const solarControl = createArmSolarControl(motors, arms, armCore, (core, side) => {
    const assist = arms.get(core)?.wingAssist;
    return assist?.side === side ? assist.current : workWings.angle(core, side);
  });
  const solarWing = {
    ...motors,
    set: (id, degrees, side) => solarControl.set(job, id, degrees, side),
  };
  const workWings = createArmWorkWings(solarWing, arms);
  function releaseIdleMotors() {
    if (!job || job.paused) solarControl.release();
  }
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
    a.rig.mobile.updateWorldMatrix(true, true);
  }
  let waitingCrew = null;
  function armsObstruct(a) {
    const crewHit = waitingCrew?.(a.task.collisionLinks());
    if (crewHit) return crewHit;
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
      solarControl.manual(armCore(a));
      const c = coupleFor(a.id);
      if (c?.stage === 'both') {
        const large = arms.get(c.owner),
          small = arms.get(c.partner);
        refreshCaptureGuard(small);
        const pair = (q) =>
          a === large ? [...q, ...small.task.angles] : [...large.task.angles, ...q];
        small.pairTrail ||= { site: null, trail: [[...c.last.large, ...c.last.small]] };
        recordMotion(small.pairTrail.trail, pair(from), pair(to));
      } else {
        refreshCaptureGuard(a);
        recordMotion(a.supportTrail, from, to);
        if (c?.stage === 'large' && c.owner === id && c.outbound)
          recordMotion(c.outbound, from, to);
      }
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
    if (saved.layout === siteLayout) {
      workWings.load(saved.workWings);
      for (const [id, record] of Object.entries(saved.arms || {})) {
        const wing = record.wingAssist;
        if (!wing || !solarWing.available(id, wing.side) || !['left', 'right'].includes(wing.side))
          continue;
        if (
          ![wing.original, wing.current, wing.target].every(
            (v) => Number.isFinite(v) && Math.abs(v) <= 180
          )
        )
          continue;
        const a = addArm(id);
        if (!a) continue;
        a.wingAssist = copy(wing);
        solarWing.set(id, wing.current, wing.side);
      }
      solarControl.restore(saved.wingPose);
    }
    const affected = saved.layout === 2 ? armsUsingOldFixtures(saved, rigs, arms) : null;
    if (saved.layout !== siteLayout) {
      // Earlier layouts also moved the native berths and the coupler rack.
      let relocated = affected
        ? affected.size > 0
        : !!saved.job || Object.keys(saved.couplers || {}).length > 0;
      for (const [id, s] of Object.entries(saved.arms || {})) {
        if (affected && !affected.has(id)) continue;
        const a = addArm(id);
        if (!a) continue;
        if (held(a) && !a.task.transfer && s.base === a.home && s.supportEnd === 'shoulder') {
          a.task.setServicing(true);
          const safe = !a.task.obstruction();
          a.task.setServicing(false);
          if (safe) {
            a.berthLocked = false;
            a.departure = null;
            continue;
          }
        }
        if (held(a)) a.task.recoverPayload();
        relocated ||= s.base !== a.home || !!s.contact || !s.berthLocked;
        atNativeSupport(a);
      }
      if (relocated) lastReason = 'layout-updated';
      if (!affected) return;
    }
    let invalidSupport = false;
    for (const [id, s] of Object.entries(saved.arms || {})) {
      if (affected?.has(id)) continue;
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
      a.captureGuard = typeof s.captureGuard === 'string' ? s.captureGuard : null;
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
      if (affected?.has(id)) continue;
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
      if (affected && !affected.has(a.id) && !a.berthLocked) {
        // The stow seats on Wentian and Tianhe’s external gyro housings changed.
        // Retain free poses only where the arm and any payload still clear them.
        a.task.setServicing(held(a));
        const obstruction = a.task.obstruction();
        a.task.setServicing(false);
        if (obstruction) {
          if (pair && pair.stage !== 'rack') abandonCoupling(pair);
          if (held(a)) a.task.recoverPayload();
          atNativeSupport(a);
          affected.add(a.id);
          lastReason = 'layout-updated';
        }
      }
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
      !affected?.has(saved.job.owner) &&
      arms.has(saved.job.owner) &&
      saved.job.steps.every(
        (s) =>
          (!s.arm || arms.has(s.arm)) && (!s.site || find(s.site)) && (!s.peer || arms.has(s.peer))
      )
    ) {
      job = copy(saved.job);
      // Older grab programs stored their destination in the final latch step.
      const last = job.steps.at(-1);
      if (
        job.verb === 'grapple' &&
        !job.destination &&
        last.action === 'contact' &&
        last.arm === job.owner
      )
        job.destination = last.site;
    }
  }
  function atNativeSupport(a) {
    a.base = a.home;
    a.supportEnd = 'shoulder';
    a.contact = null;
    a.captureGuard = null;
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
        if (a.wingAssist) solarWing.set(id, null, a.wingAssist.side);
        if (workWings.has(id)) workWings.release(id);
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
      const rig = rigs.get(id);
      if (rig) {
        const prefix = 'ARM_' + rig.type + '_HOME_';
        registerSite(
          id + ':home-base',
          id,
          module.getObjectByName(prefix + 'BASE'),
          family(rig.type),
          'home',
          '初始基座'
        );
        registerSite(
          id + ':home-park',
          id,
          module.getObjectByName(prefix + 'PARK'),
          family(rig.type),
          'park',
          '初始停泊位'
        );
        if (rig.type === 'TH') addCoupler(id, module);
      }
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
    if (job?.queuedSite && !find(job.queuedSite)) job.queuedSite = null;
    restoreIdleWings();
    releaseIdleMotors();
  }
  function walkingBerths(a, target, base = a.base, end = a.supportEnd, alternative = false) {
    const data = target?.object.userData;
    if (!data?.walkFromHome?.length) return [];
    const core = armCore(a);
    function resolve(hint) {
      return (
        find(a.id + ':' + hint) ||
        find(target.moduleId + ':' + hint) ||
        [...sites.values()].find(
          (s) =>
            s.object.userData.siteId === hint &&
            s.family === target.family &&
            parentCore(s.moduleId) === core
        )
      );
    }
    const others = Object.values(data.walkAlternatives || {});
    const routes = alternative ? [...others, data.walkFromHome] : [data.walkFromHome, ...others];
    for (const hints of routes) {
      const route = [a.home];
      let valid = true;
      for (const hint of hints) {
        const berth = resolve(hint);
        if (
          !berth ||
          berth.id === target.id ||
          berth.family !== target.family ||
          route.some((key, i) => key === berth.id && i % 2 === route.length % 2)
        ) {
          valid = false;
          break;
        }
        route.push(berth.id);
      }
      if (!valid) continue;
      // The fixed end matters even on a berth visited earlier in the same walk.
      const at = route.findIndex(
        (key, i) => key === base && end === (i % 2 ? 'wrist' : 'shoulder')
      );
      if (at < 0) continue;
      const remaining = route.slice(at + 1);
      if (remaining.every((key) => !occupiedByOther(a, find(key)))) return remaining;
    }
    return [];
  }
  function occupiedByOther(a, site) {
    // A stowed arm holds both of its home berths, even before its own
    // workbench has been opened. The wrist releases the park berth on unberthing.
    if (site.kind === 'home' || site.kind === 'park') addArm(site.moduleId);
    return [...arms.values()].some(
      (other) =>
        other !== a &&
        (other.base === site.id ||
          other.contact === site.id ||
          (other.berthLocked && other.park === site.id))
    );
  }
  function inspect(id, targetId, { walk = true, alternative = false } = {}) {
    const a = addArm(id),
      site = find(targetId);
    if (!a) return fail('no-arm');
    if (!site) return fail('no-site');
    if (site.family !== family(a.rig.type)) return fail('wrong-interface');
    if (site.id === a.base) return fail('current-base');
    if (occupiedByOther(a, site)) return fail('occupied');
    const c = coupleFor(id);
    const attached = c?.stage === 'both' && c.partner === id;
    const changeSupport = !!(walk && a.contact && a.contact !== targetId);
    const deposit = changeSupport && attached;
    const combined = attached && !deposit;
    const handover = changeSupport && !attached;
    const base = changeSupport ? a.contact : a.base;
    const end = changeSupport ? otherEnd(a.supportEnd) : a.supportEnd;
    const walkVia = walk && !combined ? walkingBerths(a, site, base, end, alternative) : [];
    const span = combined ? 16.7 : a.rig.type === 'TH' ? 10.75 : 5.85;
    const within = (source, dest, metres) =>
      position(world(find(source).object)).distanceTo(position(world(dest.object))) <=
      metres * VIEW_UNITS_PER_METRE;
    for (const berth of walkVia) if (occupiedByOther(a, find(berth))) return fail('occupied');
    const anchor = walkVia.at(-1) || (combined ? arms.get(c.owner).base : base);
    if (within(anchor, site, span)) return { ...okay(), walkVia, handover, deposit };
    if (!walk || combined) return fail('out-of-reach');
    // The 14-joint transport route is attached to the receiving fixture.
    // Check the actual assembled positions before proposing a carrier.
    const gateway = [...sites.values()].find(
      (s) => s.moduleId === site.moduleId && s.object.userData.coordinatedPath
    );
    if (a.rig.type === 'WT' && gateway && within(gateway.id, site, span)) {
      if (a.carrierHome?.remote === gateway.id)
        return { ...okay(), walkVia: [], returnVia: gateway.id };
      if (occupiedByOther(a, gateway)) return fail('occupied');
      let unavailable = false;
      for (const carrier of couplers.values()) {
        const large = addArm(carrier.owner);
        if (!large || !within(large.home, find(a.home), 16.6) || !within(large.home, gateway, 16.7))
          continue;
        if (held(large) || carrier.stage !== 'rack' || large.contact) {
          unavailable = true;
          continue;
        }
        return { ...okay(), walkVia: [], ferry: { owner: large.id, site: gateway.id } };
      }
      if (unavailable) return fail('carrier-occupied');
    }
    const native = walkingBerths(a, site, a.home, 'shoulder');
    if (
      (a.history.length || a.carrierHome || changeSupport) &&
      within(native.at(-1) || a.home, site, span)
    )
      return { ...okay(), walkVia: native, returnVia: a.home };
    return fail('out-of-reach');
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
  function zenithSite(a) {
    return a.rig.type === 'TH' ? find(a.id + ':TH_BARREL') : null;
  }
  function zenithReady(a, site) {
    return !!site && a.base === site.id && !a.contact && inZenithWorkspace(a, world(site.object));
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
    const zenith = zenithSite(a);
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
      zenithSite: zenith?.id || null,
      zenithReason: held(a)
        ? 'payload-held'
        : linked
          ? 'separate-first'
          : zenith && occupiedByOther(a, zenith)
            ? 'occupied'
            : null,
      zenithReady: !linked && !held(a) && zenithReady(a, zenith),
      zenithRunning: job?.owner === id && job.verb === 'zenith' && !job.parkRequest,
      partner: combined ? (id === c.owner ? c.partner : c.owner) : null,
      wingAssist: copy(a.wingAssist) || null,
      wingDegrees:
        solarControl.remaining(job) ??
        (job?.motion?.kind === 'work-wings'
          ? workWings.remaining(job.steps[job.i].core, job.steps[job.i].restore)
          : null),
      phase: solarControl.waiting
        ? 'waiting-wing-clearance'
        : solarControl.remaining(job) !== null
          ? 'clearing-work-wings'
          : job?.phase || 'idle',
      transferPhase:
        job?.phase === 'securing-camera' ? arms.get(job.steps[job.i]?.arm)?.task.transferPhase : '',
      busy: !!job,
      paused: !!job?.paused,
      workingEnd: otherEnd(a.supportEnd),
      autoTarget:
        job?.owner === id && job.verb === 'grapple' && !job.parkRequest ? job.destination : null,
      queuedTarget: job?.owner === id ? job.queuedSite : null,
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
  function evaEnd(id) {
    const end = tool(id);
    if (!end) return null;
    const arm = arms.get(end.armId),
      c = coupleFor(id);
    const members = end.combined ? [arms.get(c.owner), arm] : [arm];
    const busy = !!job || members.some((member) => !!member.task.transfer);
    const occupied =
      members.some((member) => !!member.contact) || (c?.stage === 'large' && c.owner === arm.id);
    const reason = busy
      ? 'arm-busy'
      : members.some(held)
        ? 'payload-held'
        : occupied
          ? 'end-occupied'
          : null;
    const needsDeploy = end.needsDeploy || arm.berthLocked;
    const zenith = zenithSite(arm);
    const fixed = arm.supportEnd === 'shoulder' ? arm.rig.baseTip : arm.rig.tip;
    const zenithLocked =
      !!zenith &&
      arm.base === zenith.id &&
      arm.grips[arm.supportEnd] >= 0.999 &&
      frameError(world(fixed), world(zenith.object)).aligned;
    return {
      id: arm.id,
      kind: arm.rig.type,
      armIds: members.map((member) => member.id),
      workingEnd: end.workingEnd,
      zenithLocked,
      changingBase: job?.verb === 'zenith' && job.owner === arm.id,
      elbow: arm.rig.joints[3].node,
      tip: end.tip,
      combined: end.combined,
      busy,
      deployingForEva:
        job?.evaDeployment === true && job.owner === arm.id && !job.paused && !job.parkRequest,
      available: !reason,
      reason,
      needsDeploy,
      ready: !reason && !needsDeploy && end.canMove,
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
  function nearbyTargets(a, targetId) {
    const list = [],
      c = coupleFor(a.id);
    if (
      (!targetId || targetId === a.id + ':camera') &&
      a.task.teaching &&
      state(a.id).cameraAvailable
    ) {
      const key = a.task.payloadAt === 'held' ? a.task.destination : a.task.payloadAt;
      const object = a.task.fixtures[key];
      if (object)
        list.push({ id: a.id + ':camera', moduleId: a.id, object, kind: 'camera', label: key });
    }
    if (held(a) || (c?.stage === 'large' && c.owner === a.id)) return list;
    const one = targetId && find(targetId);
    const candidates = targetId ? (one ? [one] : []) : sites.values();
    for (const site of candidates) {
      if (site.family !== family(a.rig.type) || !inspect(a.id, site.id, { walk: false }).ok)
        continue;
      if (site.kind === 'coupler') {
        const item = couplers.get(site.moduleId);
        if (item && item.stage === 'rack' && site.id === item.rackId && a.id === item.owner)
          list.push({ ...site, kind: 'rack', owner: item.owner });
        if (
          item &&
          item.stage === 'large' &&
          site.id === item.smallId &&
          !c &&
          !held(arms.get(item.owner))
        )
          list.push({ ...site, kind: 'mate', owner: item.owner });
      } else list.push(site);
    }
    return list;
  }
  function refreshCaptureGuard(a) {
    if (!a.captureGuard) return;
    const camera = a.id + ':camera:';
    const face = a.captureGuard.startsWith(camera)
      ? a.task.fixtures[a.captureGuard.slice(camera.length)]
      : find(a.captureGuard)?.object;
    if (!face || !armCaptureWindow(effector(a).tip, face, family(a.rig.type), 10).inside)
      a.captureGuard = null;
  }
  function captureProbe(id, targetId = null, degrees = 5) {
    const end = tool(id);
    if (!end) return { ...fail('no-arm'), inside: false };
    const a = arms.get(end.armId);
    const blocked = job
      ? job.paused
        ? 'paused'
        : 'busy'
      : a.task.transfer
        ? 'busy'
        : a.contact
          ? 'end-occupied'
          : end.needsDeploy || a.berthLocked
            ? 'needs-deploy'
            : null;
    if (blocked) return { ...fail(blocked), inside: false, targetId };
    refreshCaptureGuard(a);
    let best = null;
    for (const site of nearbyTargets(a, targetId)) {
      if (!targetId && (site.kind === 'home' || site.kind === 'park')) continue;
      const window = armCaptureWindow(end.tip, site.object, family(a.rig.type), degrees);
      const distance = Math.hypot(window.lateralMetres, window.axialMetres);
      const guard = site.kind === 'camera' ? site.id + ':' + site.label : site.id;
      const inside = window.inside && a.captureGuard !== guard;
      const probe = {
        ...window,
        ...okay(),
        inside,
        targetId: site.id,
        label: site.label,
        distance,
        reason: inside ? null : 'outside-capture-window',
      };
      if (!best || (inside && !best.inside) || (inside === best.inside && distance < best.distance))
        best = probe;
    }
    if (best) return best;
    const check = targetId && find(targetId) ? inspect(a.id, targetId) : null;
    return { ...fail(check && !check.ok ? check.reason : 'no-site'), inside: false, targetId };
  }
  function capture(id, targetId = null, degrees = 5) {
    const check = captureProbe(id, targetId, degrees);
    if (!check.inside) return fail(check.reason);
    const end = tool(id),
      a = arms.get(end.armId),
      target = nearbyTargets(a, check.targetId)[0],
      c = coupleFor(a.id),
      large = end.combined ? arms.get(c.owner) : null;
    const support = world(find(large ? large.base : a.base).object);
    const chain = large && combinedKinematics(large, a, c, support);
    const start = large ? [...large.task.angles, ...a.task.angles] : a.task.angles;
    const path = capturePath(
      world(end.tip),
      world(target.object),
      start,
      (frame, q) =>
        chain
          ? chain.solve(frame, q, 1)[0]
          : a.kin.solve(a.kin.localGoal(frame, support, a.supportEnd), q, {
              limit: 1,
              seeds: 0,
              precise: true,
            })[0],
      (from, to) => (large ? pairedSweep(large, a, from, to) : a.task.probe(from, to))
    );
    if (!path.path) return fail(path.reason, path.blocker);
    const which = otherEnd(a.supportEnd);
    const steps = [
      {
        kind: 'capture-align',
        arm: a.id,
        owner: large?.id,
        path: path.path,
        targetId: target.id,
        physicalSite: target.kind !== 'camera',
      },
    ];
    if (target.kind === 'camera') steps.push({ kind: 'capture-camera', arm: a.id });
    else {
      steps.push(event('aligned', { arm: a.id, site: target.id }), grip(a.id, which, 1));
      if (target.kind === 'rack') steps.push(event('take', { arm: a.id, owner: target.owner }));
      else if (target.kind === 'mate')
        steps.push(
          grip(a.id, a.supportEnd, 0),
          event('join', { arm: target.owner, owner: target.owner, peer: a.id, manual: true }),
          event('clear-pair', { arm: target.owner, owner: target.owner })
        );
      else steps.push(event('contact', { arm: a.id, site: target.id }));
    }
    const result = begin(a.id, 'capture', steps);
    if (result.ok)
      a.captureGuard = target.kind === 'camera' ? target.id + ':' + target.label : target.id;
    return { ...result, captured: result.ok, targetId: target.id };
  }
  function jogTool(id, axes, seconds, options = {}) {
    const target = tool(id);
    if (!target) return { ...fail('no-arm'), moved: false };
    const a = arms.get(target.armId),
      who = { armId: a.id, armIds: [a.id], moved: false };
    if (options.paused || job?.paused) return { ...fail('paused'), ...who };
    if (job || a.task.transfer) return { ...fail('busy'), ...who };
    if (a.contact) return { ...fail('end-occupied'), ...who };
    if (target.needsDeploy) return { ...fail('needs-deploy'), ...who };
    const c = coupleFor(id),
      large = target.combined ? arms.get(c.owner) : null;
    const anchor = find(large ? large.base : a.base);
    if (!anchor) return { ...fail('support-removed'), ...who };
    const support = world(anchor.object),
      pilot = options.bootOffset
        ? riderFrame(options.bootOffset)
        : relativeFrame(target.tip, target.wrist);
    const chain = large ? combinedKinematics(large, a, c, support) : null;
    const forward = (q) => {
      if (chain) return chain.forward(q).multiply(pilot);
      return a.kin
        .mobileWorld(q, support, a.supportEnd)
        .multiply(a.supportEnd === 'shoulder' ? a.kin.forward(q) : a.kin.base)
        .multiply(pilot);
    };
    const start = large ? [...large.task.angles, ...a.task.angles] : a.task.angles;
    let fullPose = (q) => q,
      moving = start,
      joints = a.rig.joints;
    if (large) {
      who.armIds = [large.id, a.id];
      if (options.driveGroup === 'small') {
        moving = a.task.angles;
        fullPose = (q) => [...large.task.angles, ...q];
        who.armIds = [a.id];
      } else if (options.driveGroup === 'large') {
        moving = large.task.angles;
        joints = large.rig.joints;
        fullPose = (q) => [...q, ...a.task.angles];
      } else joints = [...large.rig.joints, ...a.rig.joints];
    }
    // Follow the flown joint path backwards with the boots still locked.
    // Reuse the ordinary pilot collision checks below on every return step.
    function retrace() {
      const trail = options.rideTrail;
      if (!trail || !options.payloadObstruction || trail.length < 2)
        return { moved: false, reason: 'rail-route-unavailable' };
      const to = trail.at(-2);
      if (to.length !== start.length || angleDistance(start, trail.at(-1)) > 0.01)
        return { moved: false, reason: 'rail-route-unavailable' };
      const turn = angleDistance(start, to);
      const distance =
        position(forward(start)).distanceTo(position(forward(to))) / VIEW_UNITS_PER_METRE;
      const fraction = Math.min(
        1,
        Math.min(0.1, seconds) / Math.max(turn / 6, distance / 0.22, 1e-6)
      );
      return { moved: fraction > 0, angles: start.map((q, i) => q + (to[i] - q) * fraction) };
    }
    const step = options.retrace
      ? retrace()
      : servoStep(
          (q) => forward(fullPose(q)),
          joints,
          moving,
          axes,
          seconds,
          options.fine,
          options.referenceBasis,
          (q, frame, weight) => {
            const point = position(frame),
              scale = 1 / VIEW_UNITS_PER_METRE;
            if (!chain) return a.kin.jacobian(q, support, a.supportEnd, point, weight, scale);
            const cols = chain.jacobian(fullPose(q), point, weight, scale);
            if (options.driveGroup === 'small') return cols.slice(7);
            if (options.driveGroup === 'large') return cols.slice(0, 7);
            return cols;
          }
        );
    if (!step.moved) return { ...(step.reason ? fail(step.reason) : okay()), ...who };
    const goal = fullPose(step.angles);
    const targetTip = forward(goal).multiply(pilot.clone().invert());
    const before =
      options.capture === true ? captureProbe(id, options.targetId, options.captureDegrees) : null;
    const stop = endStop(a, world(target.tip), targetTip);
    // When a single key step would enter the hard stop from the front, start
    // the assisted stroke from the present legal position.
    if (stop && before?.inside && (before.targetId === options.targetId || !options.targetId)) {
      const candidate = nearbyTargets(a, before.targetId)[0];
      if (candidate?.object === stop)
        return { ...capture(id, before.targetId, options.captureDegrees), ...who };
    }
    if (stop) return { ...fail('obstructed', stop), ...who };
    // Test the rider against the actual candidate links before committing.
    // Include intermediate poses on longer steps and the chord the EVA body
    // will follow from its last rendered pose. A blocked rider step is atomic.
    const initialTip = options.payloadObstruction && world(target.tip).clone();
    const checkRider =
      initialTip &&
      ((k, n) => {
        if (k !== n && k % 4 !== 0) return null;
        return options.payloadObstruction(initialTip, world(target.tip));
      });
    let hit = null;
    if (large)
      hit = pairedSweep(
        large,
        a,
        start,
        goal,
        true,
        checkRider ? ARM_SWEEP_DEGREES : undefined,
        checkRider
      );
    else if (!a.task.move(goal, checkRider)) hit = a.task.blockedMesh;
    const reached = large ? [...large.task.angles, ...a.task.angles] : a.task.angles;
    who.moved = angleDistance(start, reached) > 1e-6;
    if (options.retrace) {
      const trail = options.rideTrail;
      if (angleDistance(reached, trail.at(-2)) < 1e-6) trail.pop();
      else trail[trail.length - 1] = reached.slice();
    } else if (who.moved && options.rideTrail) recordMotion(options.rideTrail, start, reached);
    if (large && who.moved) {
      solarControl.manual(armCore(large));
      refreshCaptureGuard(a);
      a.pairTrail ||= { site: null, trail: [[...c.last.large, ...c.last.small]] };
      recordMotion(a.pairTrail.trail, start, reached);
    }
    if (!hit && before && who.moved) {
      const after = captureProbe(id, options.targetId, options.captureDegrees);
      if (
        after.inside &&
        (after.targetId !== before.targetId ||
          !before.inside ||
          after.distance < before.distance - 1e-6 ||
          (after.distance <= before.distance + 0.00002 &&
            Math.max(after.tiltDegrees, after.rollDegrees) <
              Math.max(before.tiltDegrees, before.rollDegrees) - 0.002))
      )
        return { ...capture(id, after.targetId, options.captureDegrees), ...who };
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
          via: small.rig.root.userData.rendezvousApproach || [],
          departure: departure ? world(departure.object) : null,
        });
        return little.path ? { big: bigPath, small: little.path } : little;
      } finally {
        large.task.applyCoordinatedPose(bigStart);
      }
    }
    const bigHint = large.rig.poses.rendezvous,
      smallHint = small.rig.poses.rendezvous;
    const invPair = c.smallFromLarge.clone().invert();
    function carrierGoal(q) {
      return small.kin
        .mobileWorld(q, smallBase, small.supportEnd)
        .multiply(small.supportEnd === 'shoulder' ? small.kin.forward(q) : small.kin.base)
        .multiply(invPair);
    }
    if (regularPose(bigHint) && regularPose(smallHint)) {
      // Refit the large arm to the small arm's meeting pose in this assembly.
      // Native mount offsets or user-built module orientations can differ.
      const local = large.kin.localGoal(carrierGoal(smallHint), bigBase, large.supportEnd);
      for (const q of large.kin.solve(local, bigHint, { limit: 2, seeds: 0 })) {
        const measured = tryMeeting(q, smallHint);
        if (measured.big) return measured;
      }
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
    const source = position(bigBase);
    const candidates = [];
    for (const q of seeds) {
      const goal = carrierGoal(q);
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
  function previewSupport(a, candidate, inspectRoute) {
    const original = {
      base: a.base,
      supportEnd: a.supportEnd,
      contact: a.contact,
      departure: a.departure,
    };
    try {
      Object.assign(a, candidate);
      place(a, a.task.angles);
      a.rig.mobile.updateWorldMatrix(true, true);
      return inspectRoute();
    } finally {
      Object.assign(a, original);
      place(a, a.task.angles);
      a.rig.mobile.updateWorldMatrix(true, true);
    }
  }
  function zenithDeparture(a, site) {
    const handover = a.base !== site.id;
    const fixed = handover ? otherEnd(a.supportEnd) : a.supportEnd;
    if (
      a.grips[fixed] < 0.999 ||
      (handover && (a.contact !== site.id || !metrics(a.id, site.id)?.aligned))
    )
      return fail('not-aligned');
    const departure = handover ? a.base : a.contact || a.departure;
    const face = find(departure);
    const planned = previewSupport(
      a,
      { base: site.id, supportEnd: fixed, contact: null, departure },
      () => planZenith(a, world(site.object), face ? world(face.object) : null)
    );
    if (!planned.path) return fail('zenith-path-blocked', planned.blocker);
    const id = a.id,
      steps = [];
    if (handover) steps.push(grip(id, a.supportEnd, 0), event('step', { arm: id }));
    else if (a.contact) steps.push(grip(id, otherEnd(fixed), 0), event('release', { arm: id }));
    steps.push(
      ...planned.path.map((q) => ({ ...joints(id, q), zenith: true })),
      event('deployed', { arm: id, trail: [[...a.task.angles], ...planned.path] }),
      event('zenith-ready', { arm: id, site: site.id })
    );
    return { ...okay(), steps };
  }
  function execute(step) {
    const a = arms.get(step.arm),
      c = couplers.get(step.owner);
    switch (step.action) {
      case 'enter-zenith': {
        const site = find(step.site);
        if (!site) return fail('support-removed');
        const route = zenithDeparture(a, site);
        if (route.reason === 'zenith-path-blocked' && !step.triedBeta) {
          // The direct lift, calibrated passages and local detours all
          // failed. Try one wing at a time, shortest safe excursion first.
          // Do not commit a motor command without a complete verified lift.
          const options = [];
          for (const side of ['left', 'right']) {
            if (a.wingAssist && a.wingAssist.side !== side) continue;
            const here = solarWing.read(a.id, side);
            if (here === null) continue;
            for (const angle of [0, 75, -75]) {
              const travel = Math.abs(wingDelta(here, angle));
              if (travel >= 0.05) options.push({ side, here, angle, travel });
            }
          }
          options.sort((l, r) => l.travel - r.travel);
          for (const { side, here, angle } of options) {
            if (solarWing.sweep(a.id, here, angle, arms, side)) continue;
            if (!solarWing.preview(a.id, angle, () => zenithDeparture(a, site).ok, side)) continue;
            job.steps.splice(
              job.i + 1,
              0,
              { kind: 'solar-wing', arm: a.id, angle, side },
              { ...step, triedWings: true, triedBeta: true }
            );
            return okay();
          }
        }
        if (
          route.reason === 'zenith-path-blocked' &&
          !step.triedWings &&
          !a.wingAssist &&
          ['left', 'right'].some((side) => Math.abs(solarWing.read(a.id, side)) > 0.05)
        ) {
          // Keep the original supports while testing both panel positions. Turn
          // the wings only if their sweep and the subsequent arm route both clear.
          const opens = solarWing.preview(a.id, 0, () =>
            solarWing.preview(a.id, 0, () => zenithDeparture(a, site).ok, 'right')
          );
          if (opens && workWings.claim(a.id, wingTracking()) && !workWings.ready(a.id)) {
            job.steps.splice(
              job.i + 1,
              0,
              { kind: 'work-wings', arm: a.id, core: a.id },
              { ...step, triedWings: true }
            );
            break;
          }
        }
        if (!route.ok) return route;
        job.steps.splice(job.i + 1, 0, ...route.steps);
        break;
      }
      case 'zenith-ready':
        if (!zenithReady(a, find(step.site))) return fail('zenith-path-blocked');
        break;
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
      case 'request-site': {
        if (a.base === step.site || a.contact === step.site) break;
        const result = grappleSteps(a, step.site, step.retry !== false, step.alternative);
        if (!result.ok) return result;
        job.steps.splice(job.i + 1, 0, ...result.steps);
        break;
      }
      case 'deposit-small': {
        const large = arms.get(step.owner),
          equipment = couplers.get(step.owner);
        if (!large || equipment?.partner !== a.id || a.contact !== step.site)
          return fail('not-aligned');
        job.steps.splice(job.i + 1, 0, ...separationSteps(large, equipment, false));
        break;
      }
      case 'retraced':
        a.supportTrail = [];
        a.approach = null;
        break;
      case 'finish-home':
        job.steps.splice(job.i + 1, 0, ...parkingSteps(a));
        break;
      case 'park-arm': {
        if (state(a.id).atHome && !held(a)) {
          if (a.contact === a.park) {
            a.contact = null;
            a.departure = a.park;
          }
          break;
        }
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
        refreshCaptureGuard(a);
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
        c.outbound = [[...a.task.angles]];
        a.departure = c.rackId;
        fixCoupler(c, true);
        break;
      case 'prepare-rendezvous': {
        const small = arms.get(step.peer);
        if (!small || c.stage !== 'large') return fail('no-coupler');
        const route = rendezvous(c, a, small);
        if (!route.big) return fail(route.reason, route.blocker);
        c.outbound = [[...a.task.angles], ...route.big.map((q) => q.slice())];
        c.inbound = [[...small.task.angles], ...route.small.map((q) => q.slice())];
        const end = otherEnd(small.supportEnd);
        job.steps.splice(
          job.i + 1,
          0,
          ...route.big.map((q) => joints(a.id, q)),
          ...route.small.map((q) => joints(small.id, q)),
          event('aligned', { arm: small.id, site: c.smallId }),
          grip(small.id, end, 1),
          grip(small.id, small.supportEnd, 0),
          event('join', { arm: a.id, owner: a.id, peer: small.id })
        );
        break;
      }
      case 'clear-pair': {
        const departure = pairedDeparture(c);
        if (!departure.steps) return fail(departure.reason, departure.blocker);
        job.steps.splice(job.i + 1, 0, ...departure.steps);
        break;
      }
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
        if (step.manual)
          c.inbound = [...small.supportTrail.map((q) => q.slice()), [...small.task.angles]];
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
  function planReach(a, s, target) {
    const source = find(a.base);
    const preview = handoverPlans.get(s);
    if (preview) {
      handoverPlans.delete(s);
      const { start, path } = preview;
      const goal = a.kin.localGoal(world(target.object), world(source.object), a.supportEnd);
      // The opposite gripper is now open. Recheck the actual scene before using
      // the joint solution computed with both ends still attached.
      if (
        preview.base === a.base &&
        angleDistance(a.task.angles, start) < 1e-6 &&
        frameError(a.kin.forward(path.at(-1)), goal).aligned &&
        path.every((q, i) => !a.task.probe(i ? path[i - 1] : start, q))
      )
        return { path };
    }
    const from =
        source.kind === 'home' || source.kind === 'park'
          ? source.kind === 'home'
            ? 'home-base'
            : 'home-park'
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
    let planned = reachFrame(a, world(target.object), world(source.object), {
      preferred: hint,
      via,
      exact: s.exact,
      explore: s.explore,
      departure: departure ? world(departure.object) : null,
    });
    // A previously visited berth can face an obstacle on the route to
    // the next module. Retrace its confirmed approach before replanning,
    // keeping the same physical end fixed throughout.
    if (!planned.path && departure && a.approach?.site === departure.id && a.supportTrail.length) {
      const retreat = [],
        previous = a.approach.trail.slice().reverse();
      let from = a.task.angles;
      for (const q of previous) {
        if (angleDistance(from, q) < 0.005) continue;
        if (a.task.probe(from, q)) break;
        retreat.push(q);
        from = q;
      }
      if (retreat.length) {
        const retry = reachFrame(a, world(target.object), world(source.object), {
          preferred: hint,
          via,
          exact: s.exact,
          initial: from,
        });
        if (retry.path) planned = { path: [...retreat, ...retry.path] };
      }
    }
    return planned;
  }
  function clearWingForReach(a, step, target) {
    if (
      target.object.userData.siteId !== 'TH_BARREL' ||
      a.base !== a.home ||
      a.supportEnd !== 'wrist' ||
      !solarWing.available(a.id)
    )
      return false;
    const here = solarWing.read(a.id);
    const exact = target.object.userData.preferredAngles?.['home-base'];
    if (!regularPose(exact)) return false;
    const check = () => planReach(a, { ...step, exact, explore: false }, target).path;
    const sides = [90, -90].sort(
      (l, r) => Math.abs(wingDelta(here, l)) - Math.abs(wingDelta(here, r))
    );
    let retryFromHome = null;
    for (const angle of sides) {
      if (Math.abs(wingDelta(here, angle)) < 0.05) continue;
      // Replan in the same geometry and supported pose. A changed wing angle
      // must actually clear a complete approach before its drive is claimed.
      const opens = solarWing.preview(a.id, angle, check);
      if (!opens) continue;
      const move = { kind: 'solar-wing', arm: a.id, angle };
      if (!solarWing.sweep(a.id, here, angle, arms)) {
        job.steps.splice(job.i, 0, move);
        return true;
      }
      retryFromHome ??= move;
    }
    if (!retryFromHome) return false;
    // The deployed arm is in the panel's swept volume. Return along its
    // recorded trail, rotate at its two native berths, then approach again.
    job.steps.splice(
      job.i,
      job.steps.length,
      event('park-arm', { arm: a.id }),
      retryFromHome,
      event('request-site', { arm: a.id, site: target.id, retry: false })
    );
    return true;
  }
  function runEventQueue() {
    while (job && !job.motion) {
      const s = job.steps[job.i];
      if (!s) {
        // A berth approach may replace its remaining steps with a different
        // walking route. The requested work area still follows its final latch.
        if (job.verb === 'zenith' && !job.zenithPrepared && !job.parkRequest) {
          job.zenithPrepared = true;
          job.steps.push(event('enter-zenith', { arm: job.owner, site: job.destination }));
          continue;
        }
        const requested = job.parkRequest;
        const { owner, queuedSite, completionReason } = job;
        job = null;
        if (completionReason) lastReason = completionReason;
        if (requested) return startParking(requested);
        return queuedSite ? continueToSite(owner, queuedSite) : okay();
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
          // This contact was measured and the new gripper has completed its
          // stroke. Both ends are secure while we replace the remaining walk.
          if (s.action === 'contact' && s.arm === job.owner && job.queuedSite) {
            const { owner, queuedSite } = job;
            job = null;
            return continueToSite(owner, queuedSite);
          }
        }
        continue;
      }
      const a = arms.get(s.arm);
      if (!a) return fail('no-arm');
      if (s.kind === 'work-wings') {
        const busyArm =
          s.restore &&
          [...arms.values()].some((arm) => armCore(arm) === s.core && !state(arm.id).atHome);
        if (s.restore && !busyArm && wingTracking()) {
          workWings.release(s.core);
          job.i++;
          continue;
        }
        if (!workWings.has(s.core) || busyArm || (!s.restore && workWings.ready(s.core))) {
          job.i++;
          continue;
        }
        job.phase = s.restore ? 'restoring-work-wings' : 'clearing-work-wings';
        job.motion = { kind: 'work-wings' };
        break;
      }
      if (s.kind === 'solar-wing') {
        const side = (s.restore ? a.wingAssist?.side : s.side) || 'left';
        if (a.wingAssist && a.wingAssist.side !== side) return fail('solar-wing-obstructed');
        if (s.restore && a.wingAssist && wingTracking()) {
          a.wingAssist = null;
          solarWing.set(a.id, null, side);
          job.i++;
          continue;
        }
        if (s.restore && !a.wingAssist) {
          job.i++;
          continue;
        }
        if (!solarWing.available(a.id, side)) return fail('support-removed');
        const current = solarWing.read(a.id, side),
          target = s.restore ? a.wingAssist.original : s.angle;
        const hit = solarWing.sweep(a.id, current, target, arms, side);
        if (hit) return fail('solar-wing-obstructed', hit);
        a.wingAssist ??= { side, original: current, current, target };
        a.wingAssist.target = target;
        solarWing.set(a.id, current, side);
        job.phase = s.restore ? 'restoring-solar-wing' : 'clearing-solar-wing';
        job.motion = { kind: 'solar-wing', to: target };
        break;
      }
      if (s.kind === 'capture-align') {
        if (s.physicalSite && !find(s.targetId)) return fail('no-site');
        const paired = s.owner && arms.get(s.owner);
        const start = paired ? [...paired.task.angles, ...a.task.angles] : a.task.angles;
        const trail = [start.slice(), ...s.path.map((q) => q.slice())];
        if (paired) {
          job.pairCapture = {
            arm: a.id,
            site: s.targetId,
            trail: [...(a.pairTrail?.trail || [start]).map((q) => q.slice()), ...trail],
          };
        } else if (s.physicalSite) a.approach = { site: s.targetId, trail };
        if (!s.path.length) {
          job.i++;
          continue;
        }
        job.phase = 'centering';
        job.motion = {
          kind: paired ? 'paired' : 'move',
          from: start.slice(),
          path: copy(s.path),
          t: 0,
        };
        rememberSegment(s);
        break;
      }
      if (s.kind === 'capture-camera') {
        // A confirmed capture belongs to the arm even if its training kit is
        // hidden or a saved centering path resumes in the driving view.
        a.task.setServicing(true);
        if (!a.task.capture()) return fail('not-aligned');
        job.phase = 'securing-camera';
        if (a.task.transfer) {
          job.motion = { kind: 'camera-transfer' };
          break;
        }
        job.i++;
        continue;
      }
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
          // Across two arms, a fraction of a degree can already move the
          // free end outside the 2 mm capture window. Replay the final trim.
          planned = blocker
            ? { reason: 'obstructed', blocker }
            : { path: angleDistance(start, s.q) > 1e-6 ? [s.q] : [] };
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
        planned = planReach(a, s, target);
        if (!planned.path && clearWingForReach(a, s, target)) continue;
        const itinerary = s.retryTarget && find(s.retryTarget)?.object.userData;
        const primary = itinerary?.walkFromHome || [];
        // A failed direct reach from an unrelated berth leaves the primary
        // transfer available. Switch routes only when that transfer failed.
        const alternative =
          !!itinerary?.walkAlternatives &&
          ((a.base === a.home && primary.includes(target.object.userData.siteId)) ||
            primary.includes(find(a.base)?.object.userData.siteId));
        if (
          !planned.path &&
          s.retryTarget &&
          (a.history.length || a.supportTrail.length || a.carrierHome || alternative)
        ) {
          // A different supported end can approach the same physical port from
          // the other side. Retrace the measured route to its known origin once.
          job.steps.splice(job.i, job.steps.length, ...retrySteps(a, s.retryTarget, alternative));
          continue;
        }
        if (planned.path && (job.verb === 'grapple' || job.verb === 'zenith'))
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
      job.phase = s.zenith
        ? 'raising-to-zenith'
        : job.verb === 'park' || job.verb === 'park-all'
          ? 'returning'
          : job.verb === 'combine' || job.verb === 'assemble'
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
    solarControl.release();
    lastReason = result.reason;
    lastBlocker = result.blocker || null;
    return result;
  }
  function begin(id, verb, steps, destination) {
    const previous = job?.steps[job.i];
    if (previous?.arm) arms.get(previous.arm)?.task.setServicing(false);
    lastReason = lastBlocker = null;
    job = {
      owner: id,
      verb,
      ...(destination && { destination }),
      phase: 'approaching',
      steps,
      i: 0,
      motion: null,
      paused: false,
      trace: [],
    };
    if (!solarControl.prepare(job, 0).ready) return okay();
    const result = runEventQueue();
    releaseIdleMotors();
    return result.ok ? result : rejected(result);
  }
  function parkingSteps(a, remoteOnly = false) {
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
    if (a.carrierHome)
      return remoteOnly
        ? [...q, joints(id, a.carrierHome.remoteSmall), event('retraced', { arm: id })]
        : [...q, ...recallSteps(a, end)];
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
      for (const id of subjects) {
        if (!job.steps.some((s) => s.action === 'park-arm' && s.arm === id)) {
          job.steps.push(event('park-arm', { arm: id }));
          if (arms.get(id).wingAssist)
            job.steps.push({ kind: 'solar-wing', arm: id, restore: true });
          const core = armCore(arms.get(id));
          if (workWings.has(core))
            job.steps.push({ kind: 'work-wings', arm: id, core, restore: true });
        }
      }
      return okay();
    }
    if (job?.motion?.kind === 'grip' || job?.motion?.kind === 'camera-transfer') {
      // Finish the lock/release transaction before changing its physical owner.
      job.parkRequest = subjects;
      job.paused = false;
      return okay();
    }
    if (job?.motion?.kind === 'solar-wing') {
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
      ...subjects
        .filter((arm) => arms.get(arm)?.wingAssist)
        .map((arm) => ({ kind: 'solar-wing', arm, restore: true })),
      ...workWings
        .cores()
        .filter((core) => subjects.some((id) => armCore(arms.get(id)) === core))
        .map((core) => ({ kind: 'work-wings', arm: subjects[0], core, restore: true })),
    ]);
  }
  function pairedDeparture(c) {
    const large = arms.get(c.owner),
      small = arms.get(c.partner),
      dock = find(small.departure);
    if (small.contact) return fail('end-occupied');
    if (!dock || !metrics(small.id, dock.id).aligned) return { steps: [] };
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
    return {
      steps: [
        ...path.map((q) => ({ kind: 'pair-joints', arm: small.id, owner: large.id, q })),
        event('deployed', { arm: small.id, owner: large.id, trail: [start, ...path] }),
      ],
    };
  }
  function deploy(a, unberthOnly = false) {
    const c = coupleFor(a.id);
    const rootArm = c?.stage === 'both' ? arms.get(c.owner) : a;
    const initialHit = rootArm.task.probe(rootArm.task.angles, rootArm.task.angles);
    if (initialHit) return fail('obstructed', initialHit);
    if (c?.stage === 'both') {
      const departure = pairedDeparture(c);
      if (!departure.steps) return departure;
      return departure.steps.length ? begin(a.id, 'deploy', departure.steps) : okay();
    }
    if (a.contact) return fail('end-occupied');
    const source = world(find(a.base).object),
      dock = find(a.departure),
      start = a.task.angles;
    const docked = dock && metrics(a.id, dock.id).aligned;
    const departure = docked
      ? withdraw(a, world(dock.object), source, start, a.rig.type === 'TH' ? 0.32 : 0.14)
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
    for (const goal of deploymentPoses(a.rig)) {
      const occupied = a.task.probe(goal, goal);
      if (occupied) {
        blocker ||= occupied;
        continue;
      }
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
  // Search nearby poses on the current branch. If the hatch is out of
  // reach, retain a clear pickup pose or tilt the terminal off the berth.
  function presentForEva(end, mounting, blocked, pickup) {
    const a = arms.get(end.id),
      carrier = end.combined && arms.get(end.armIds[0]);
    const axes = end.workingEnd === 'wrist' ? [5, 4] : [1, 2];
    if (mounting !== 'axial') axes.unshift(end.workingEnd === 'wrist' ? 6 : 0);
    // After swapping Tianhe's ends the freed shoulder points directly
    // at the cylinder. Present it along the hull first: a shallow angle
    // can fit the standing crew but leave no entry from the node hatch.
    const angles =
      mounting === 'axial' && end.kind === 'TH' && end.workingEnd === 'shoulder'
        ? [75, 95, 55, 35, 20, 115]
        : [20, 35, 55, 75, 95, 115];
    const previous = a.task.angles;
    const full = (q) => (carrier ? [...carrier.task.angles, ...q] : q);
    const start = full(previous);
    // If the current pickup is already within reach, avoid repositioning
    // the whole arm for a negligible improvement at the hatch.
    if (pickup?.climb && pickup.distance() < 2.7 && !blocked(true)) return okay();
    const path = pickupPath(a, carrier, mounting, blocked, pickup);
    if (path) return deployPath(path);
    let goal;
    function clearPath(next) {
      if (!a.task.applyCoordinatedPose(next)) return false;
      const occupied = a.task.obstruction() || blocked(!!pickup);
      a.task.applyCoordinatedPose(previous);
      if (occupied) return false;
      return carrier
        ? !pairedSweep(carrier, a, start, full(next), false, ARM_SWEEP_DEGREES)
        : !a.task.probe(previous, next);
    }
    try {
      if (pickup) {
        const initial = pickup.distance(),
          candidates = [];
        function consider(q) {
          if (!a.task.applyCoordinatedPose(q)) return;
          const distance = pickup.distance();
          if (distance > 1.5 && distance < initial - 0.3) candidates.push({ q, distance });
        }
        for (let i = 0; i < previous.length; i++)
          for (const delta of [-45, -20, 20, 45]) {
            const q = previous.slice();
            q[i] += delta;
            consider(q);
            // Flex the elbow while slewing the supported shoulder to
            // reach over the hull instead of through its side.
            if (end.workingEnd === 'wrist' ? i < 3 : i > 3)
              for (const bend of [-35, 35]) {
                const flexed = q.slice();
                flexed[3] += bend;
                consider(flexed);
              }
          }
        a.task.applyCoordinatedPose(previous);
        candidates.sort((a, b) => a.distance - b.distance);
        let checked = 0;
        for (const { q } of candidates) {
          // Reject obviously blocked paths cheaply, then always run the
          // ordinary fine sweep on any path we might commit.
          if (a.task.probe(previous, q, 4)) continue;
          if (++checked > 8) break;
          if (!clearPath(q)) continue;
          goal = full(q);
          break;
        }
        if (!goal && !blocked(!!pickup.climb)) return okay();
        // Turning the wrist at a distant worksite cannot put a hatch
        // handhold in reach for a rail transfer.
        if (!goal && pickup.climb && initial > 5) return fail('foot-obstructed');
      }
      search: for (const angle of goal ? [] : angles) {
        for (const index of axes) {
          for (const sign of [1, -1]) {
            const next = previous.slice();
            next[index] += angle * sign;
            if (clearPath(next)) {
              goal = full(next);
              break search;
            }
          }
        }
      }
    } finally {
      a.task.applyCoordinatedPose(previous);
      blocked(); // Restore the EVA collision tree after the speculative poses.
    }
    return goal ? deployPath([goal]) : fail('foot-obstructed');
    function deployPath(route) {
      if (!route.length) return okay();
      const owner = carrier ? carrier.id : undefined;
      const res = begin(a.id, 'deploy', [
        ...route.map((q) =>
          carrier ? { kind: 'pair-joints', owner, arm: a.id, q } : joints(a.id, q)
        ),
        event('deployed', { owner, arm: a.id, trail: [start, ...route] }),
      ]);
      if (res.ok && job) job.evaDeployment = true;
      return res;
    }
  }
  function retrySteps(a, targetId, alternative = false) {
    const memo = a.carrierHome;
    const local = memo && find(memo.remote)?.moduleId === find(targetId)?.moduleId;
    return [
      ...(local ? parkingSteps(a, true) : [event('park-arm', { arm: a.id })]),
      event('request-site', { arm: a.id, site: targetId, retry: false, alternative }),
    ];
  }
  function grappleSteps(a, targetId, retry = true, alternative = false) {
    const id = a.id,
      c = coupleFor(id),
      paired = c?.stage === 'both';
    if (
      a.contact === targetId ||
      (c?.stage === 'large' && c.owner === id) ||
      (paired && c.owner === id)
    )
      return fail('end-occupied');
    const status = inspect(id, targetId, { alternative });
    if (!status.ok) return status;
    const S = (name, fields = {}) => event(name, { arm: id, ...fields });
    if (!job) {
      const core = armCore(a);
      // A pose that clears the near-side grip can trap the opposite elbow
      // after a handover. Set the wing position before selecting that pose.
      const withLab = [...sites.values()].some(
        (site) =>
          site.moduleId !== core &&
          parentCore(site.moduleId) === core &&
          ['WT_FORE', 'MT_FORE'].includes(site.object.userData.siteId)
      );
      if (
        withLab &&
        !arms.get(core)?.wingAssist &&
        workWings.claim(core, wingTracking()) &&
        !workWings.ready(core)
      )
        return {
          ...okay(),
          steps: [{ kind: 'work-wings', arm: id, core }, S('request-site', { site: targetId })],
        };
    }
    if (paired && a.contact)
      return {
        ...okay(),
        steps: [
          S('deposit-small', { site: a.contact, owner: c.owner }),
          S('request-site', { site: targetId }),
        ],
      };
    if (status.returnVia)
      return retry ? { ...okay(), steps: retrySteps(a, targetId) } : fail('out-of-reach');
    const steps = [];
    if (status.ferry) {
      const large = arms.get(status.ferry.owner),
        equipment = couplers.get(large.id);
      const gateway = status.ferry.site;
      if (!state(id).atHome || a.contact) steps.push(S('park-arm'));
      if (!state(large.id).atHome) steps.push(event('park-arm', { arm: large.id }));
      steps.push(
        reach(large.id, equipment.rackId),
        grip(large.id, 'wrist', 1),
        event('take', { arm: large.id, owner: large.id }),
        event('prepare-rendezvous', { arm: large.id, owner: large.id, peer: id }),
        event('clear-pair', { arm: large.id, owner: large.id }),
        S('request-site', { site: gateway, retry: false })
      );
      if (targetId !== gateway)
        steps.push(
          S('deposit-small', { site: gateway, owner: large.id }),
          S('request-site', { site: targetId, retry: false })
        );
      return { ...okay(), steps };
    }
    let working = otherEnd(a.supportEnd),
      preview;
    if (status.handover) {
      if (a.grips[working] < 0.999 || !metrics(id, a.contact)?.aligned) return fail('not-aligned');
      // Test with the new end fixed before releasing the original support.
      const next = status.walkVia[0] || targetId;
      const trial = previewSupport(
        a,
        { base: a.contact, supportEnd: working, departure: a.base },
        () => planReach(a, reach(id, next, { explore: true }), find(next))
      );
      if (!trial.path) {
        if (retry) return { ...okay(), steps: retrySteps(a, targetId) };
        return fail(trial.reason, trial.blocker);
      }
      if (trial.path.length)
        preview = { site: next, base: a.contact, start: [...a.task.angles], path: trial.path };
      steps.push(S('aligned', { site: a.contact }), grip(id, a.supportEnd, 0), S('step'));
      working = a.supportEnd;
    }
    const approach = (site) => {
      const step = reach(id, site, { explore: true, ...(retry && { retryTarget: targetId }) });
      if (preview?.site === site) {
        handoverPlans.set(step, preview);
        preview = null;
      }
      return step;
    };
    for (const [i, berth] of status.walkVia.entries()) {
      const alreadyLocked = i === 0 && berth === a.park && state(id).atHome;
      if (!alreadyLocked) steps.push(approach(berth));
      steps.push(S('aligned', { site: berth }));
      if (!alreadyLocked) steps.push(grip(id, working, 1));
      steps.push(S('contact', { site: berth }), grip(id, otherEnd(working), 0), S('step'));
      working = otherEnd(working);
    }
    steps.push(
      paired ? { kind: 'paired', arm: id, owner: c.owner, site: targetId } : approach(targetId),
      S('aligned', { site: targetId }),
      grip(id, working, 1),
      S('contact', { site: targetId })
    );
    return { ...okay(), steps };
  }
  function continueToSite(id, site) {
    const a = arms.get(id);
    if (site && (a.base === site || a.contact === site)) return restoreIdleWings();
    return command(id, 'grapple', site);
  }
  function restoreIdleWings() {
    if (job) return okay();
    const free = workWings
      .cores()
      .filter(
        (core) =>
          arms.has(core) &&
          [...arms.values()].every((a) => armCore(a) !== core || state(a.id).atHome)
      );
    if (!free.length) return okay();
    if (wingTracking()) {
      for (const core of free) workWings.release(core);
      return okay();
    }
    const reason = lastReason;
    const result = begin(
      free[0],
      'restore-wings',
      free.map((core) => ({ kind: 'work-wings', arm: core, core, restore: true }))
    );
    if (reason && result.ok && job) job.completionReason = reason;
    return result;
  }
  function command(id, verb, targetId) {
    const a = addArm(id);
    if (!a) return fail('no-arm');
    for (const key of rigs.keys()) addArm(key);
    if (verb === 'park') return startParking([id]);
    if (!job && verb === 'queue-site') return continueToSite(id, targetId);
    if (
      job &&
      verb === 'queue-site' &&
      job.verb === 'grapple' &&
      job.owner === id &&
      !job.parkRequest
    ) {
      const target = find(targetId);
      if (!target) return fail('no-site');
      if (target.family !== family(a.rig.type)) return fail('wrong-interface');
      if (occupiedByOther(a, target)) return fail('occupied');
      job.queuedSite = targetId === job.destination ? null : targetId;
      return okay();
    }
    if (job) return fail(job.paused ? 'paused' : 'busy');
    if (verb === 'camera') {
      if (a.task.transfer) return fail('busy');
      if (!a.task.teaching || !state(id).cameraAvailable) return fail('not-aligned');
      return begin(id, 'capture', [{ kind: 'capture-camera', arm: id }]);
    }
    if (held(a)) return fail('payload-held');
    if (verb === 'deploy' || verb === 'unberth') return deploy(a, verb === 'unberth');
    const which = otherEnd(a.supportEnd),
      c = coupleFor(id),
      busy = c?.stage === 'both' || (c?.stage === 'large' && c.owner === id);
    const S = (name, data = {}) => event(name, { arm: id, ...data });
    if (verb === 'zenith') {
      if (a.rig.type !== 'TH') return fail('large-required');
      if (busy) return fail('separate-first');
      const site = zenithSite(a);
      if (!site) return fail('no-site');
      if (occupiedByOther(a, site)) return fail('occupied');
      if (zenithReady(a, site)) return okay();
      const arrival =
        a.base === site.id || a.contact === site.id
          ? { ...okay(), steps: [] }
          : grappleSteps(a, site.id);
      return arrival.ok ? begin(id, verb, arrival.steps, site.id) : arrival;
    }
    if (verb === 'grapple') {
      const result = grappleSteps(a, targetId);
      return result.ok ? begin(id, verb, result.steps, targetId) : result;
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
    if (!['assemble', 'combine', 'separate'].includes(verb)) return fail('unknown-command');
    if (a.rig.type !== 'TH') return fail('large-required');
    const equipment = couplers.get(id);
    if (!equipment) return fail('no-coupler');
    const donor = equipment.stage === 'both' ? equipment.partner : targetId;
    const small = donor ? addArm(donor) : null;
    if (verb !== 'separate') {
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
      const steps = [];
      // A tracking angle can clear the adapter rack but block the small arm
      // during rendezvous. Establish the same swept wing corridor as a berth
      // transfer before either arm leaves home, while both wings can still
      // rotate. The normal job machinery also restores it on resume/retrace.
      const core = armCore(a);
      if (
        wingTracking() &&
        !arms.get(core)?.wingAssist &&
        workWings.claim(core, true) &&
        !workWings.ready(core)
      )
        steps.push({ kind: 'work-wings', arm: id, core });
      if (equipment.stage === 'rack')
        steps.push(reach(id, equipment.rackId), grip(id, which, 1), S('take', { owner: id }));
      if (verb === 'assemble' || equipment.stage === 'large')
        steps.push(S('prepare-rendezvous', { owner: id, peer: small.id }));
      if (verb === 'assemble') steps.push(S('clear-pair', { owner: id }));
      return begin(id, verb, steps);
    }
    if (equipment.stage === 'rack') return fail('not-combined');
    return begin(id, verb, separationSteps(a, equipment, false));
  }
  function tick(dt) {
    if (!job || job.paused || !(dt > 0)) return false;
    const clearance = solarControl.prepare(job, dt);
    if (!clearance.ready) {
      if (clearance.missing) rejected(fail('support-removed'));
      return true;
    }
    if (clearance.moved) return true;
    const result = runEventQueue();
    if (!result.ok) {
      rejected(result);
      return true;
    }
    if (!job || !job.motion) return true;
    const motion = job.motion,
      step = job.steps[job.i],
      a = arms.get(step.arm);
    if (
      step.restore &&
      wingTracking() &&
      (motion.kind === 'work-wings' || motion.kind === 'solar-wing')
    ) {
      job.motion = null;
      const outcome = runEventQueue();
      if (!outcome.ok) rejected(outcome);
      return true;
    }
    if (motion.kind === 'work-wings') {
      const move = workWings.advance(step.core, step.restore, dt);
      if (move.missing || move.hit) {
        rejected(fail(move.missing ? 'support-removed' : 'work-wings-obstructed', move.hit));
      } else if (move.done) {
        if (!step.restore && job.queuedSite) {
          const { owner, queuedSite } = job;
          job = null;
          const result = continueToSite(owner, queuedSite);
          if (!result.ok) rejected(result);
          return true;
        }
        job.motion = null;
        job.i++;
        const result = runEventQueue();
        if (!result.ok) rejected(result);
      }
      return true;
    }
    if (motion.kind === 'solar-wing') {
      const side = a?.wingAssist?.side;
      if (!a?.wingAssist || !solarWing.available(a.id, side)) {
        rejected(fail('support-removed'));
        return true;
      }
      const current = solarWing.read(a.id, side),
        delta = wingDelta(current, motion.to);
      const turn = Math.sign(delta) * Math.min(Math.abs(delta), dt * SOLAR_WING_DEGREES_PER_SECOND);
      const arrived = Math.abs(delta - turn) < 0.00001;
      const next = arrived ? motion.to : wingDelta(0, current + turn);
      const hit = solarWing.sweep(a.id, current, next, arms, side);
      if (hit) {
        rejected(fail('solar-wing-obstructed', hit));
        return true;
      }
      a.wingAssist.current = next;
      solarWing.set(a.id, next, side);
      if (arrived) {
        if (step.restore) {
          solarWing.set(a.id, workWings.has(a.id) ? a.wingAssist.original : null, side);
          a.wingAssist = null;
        }
        job.motion = null;
        job.i++;
        if (job.parkRequest) {
          const ids = job.parkRequest;
          job = null;
          const park = startParking(ids);
          if (!park.ok) rejected(park);
        } else {
          const result = runEventQueue();
          if (!result.ok) rejected(result);
        }
      }
      return true;
    }
    if (
      step.kind === 'stow-camera' ||
      motion.kind === 'camera-transfer' ||
      (step.kind === 'capture-align' && !step.physicalSite)
    )
      a.task.setServicing(true);
    if (motion.kind === 'camera-transfer') {
      if (a.task.transfer) a.task.updateGrip(dt);
      if (!a.task.transfer) {
        job.motion = null;
        if (step.kind === 'capture-camera') {
          a.task.setServicing(false);
          job.i++;
        }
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
        const hit = pairedSweep(
          large,
          a,
          at,
          q,
          true,
          job.evaDeployment ? ARM_SWEEP_DEGREES : undefined
        );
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
    const cores = new Set([
      ...workWings.cores(),
      ...Object.keys(job?.wingCorridor || {}),
      ...[...arms.values()].filter((a) => a.wingAssist).map((a) => a.id),
    ]);
    return {
      ...(cores.size && { wingPose: solarControl.snapshot(cores) }),
      version: 1,
      layout: siteLayout,
      ...(workWings.cores().length && { workWings: workWings.snapshot() }),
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
            ...(a.wingAssist ? { wingAssist: copy(a.wingAssist) } : {}),
            ...(a.captureGuard ? { captureGuard: a.captureGuard } : {}),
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
    evaEnd,
    guardEva(check) {
      waitingCrew = check;
    },
    prepareEva(id, mounting = 'side', blocked, pickup) {
      const end = evaEnd(id);
      if (!end?.available) return fail(end?.reason || 'no-arm');
      if (pickup?.zenith || end.needsDeploy) {
        const result = command(end.id, pickup?.zenith ? 'zenith' : 'deploy');
        if (result.ok && job) job.evaDeployment = true;
        return result;
      }
      const carrier = arms.get(end.armIds[0]);
      const hit = carrier.task.probe(carrier.task.angles, carrier.task.angles);
      if (hit) return fail('obstructed', hit);
      return blocked && (pickup || blocked())
        ? presentForEva(end, mounting, blocked, pickup)
        : okay();
    },
    driveEva(id, axes, dt, options = {}) {
      const end = evaEnd(id);
      if (!end?.ready)
        return { ...fail(end ? end.reason || 'needs-deploy' : 'no-arm'), moved: false };
      // A restraint occupies the working end. Suppress site capture and
      // keep the pilot frame at the rider even when only one member moves.
      return jogTool(end.id, axes, dt, {
        ...options,
        driveGroup: options.retrace ? 'both' : options.group || 'both',
        referenceBasis: undefined,
        capture: false,
      });
    },
    capture,
    captureProbe,
    prepareRelocation(id) {
      removedArms.delete(id);
    },
    captureTargets(id) {
      const end = tool(id);
      return end ? nearbyTargets(arms.get(end.armId)) : [];
    },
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
      releaseIdleMotors();
      if (!job && !result.ok) {
        lastReason = result.reason;
        lastBlocker = result.blocker || null;
      }
      return result;
    },
    inspect,
    metrics,
    pairMetrics,
    tick(dt) {
      try {
        return tick(dt);
      } finally {
        releaseIdleMotors();
      }
    },
    releaseWings: solarControl.release,
    trackWing: (core, side, from, target, budget) =>
      solarControl.track(core, side, from, target, budget, job),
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
      solarControl.release();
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
    get restoringWorkWings() {
      return job?.verb === 'restore-wings' && !job.paused;
    },
    get reason() {
      return lastReason;
    },
    get blocker() {
      return lastBlocker;
    },
  };
}
