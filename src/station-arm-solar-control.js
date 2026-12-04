import { SOLAR_WING_DEGREES_PER_SECOND } from './orbit.js';
import { wingDelta } from './station-arm-solar.js';

const sides = ['left', 'right'];
const valid = (n) => Number.isFinite(n) && Math.abs(n) <= 180.001;

// The route remembers the geometry it was planned in. Motor ownership lasts
// only while that route is actually advancing.
export function createArmSolarControl(drive, arms, armCore, workAngle) {
  const motors = new Map(),
    trackingRoutes = new Map(),
    jogUntil = new Map();
  let prepared = null,
    staging = null,
    waiting = false,
    remaining = 0;
  function motor(core, side, angle) {
    let held = motors.get(core);
    if (!held) motors.set(core, (held = new Set()));
    if (angle === null) held.delete(side);
    else held.add(side);
    return drive.set(core, angle, side);
  }
  function release() {
    for (const [core, held] of motors)
      for (const side of held) {
        drive.set(core, null, side);
        trackingRoutes.delete(core + ':' + side + ':sun');
        trackingRoutes.delete(core + ':' + side + ':work');
      }
    motors.clear();
    staging = prepared = null;
    waiting = false;
    remaining = 0;
  }
  function set(job, core, degrees, side = 'left') {
    if (degrees !== null && job?.wingCorridor?.[core]) job.wingCorridor[core][side] = degrees;
    return motor(core, side, degrees);
  }
  function remember(job) {
    // Deployment (including EVA presentation) and assisted capture have
    // already swept their paths in the live geometry. An arm already on
    // the zenith socket also plans from there, without retracing the walk.
    // Keep the old corridor for that return walk, not these local motions.
    // A resumed job still has its own explicit wingCorridor.
    const local =
      ['deploy', 'capture', 'release', 'step'].includes(job.verb) ||
      (job.verb === 'zenith' && !job.steps.length);
    const cores = new Set(
      [job.owner, ...job.steps.map((s) => s.arm)]
        .map((id) => arms.get(id))
        .filter(Boolean)
        .map(armCore)
    );
    const corridor = {};
    for (const core of cores) {
      if (!sides.every((side) => drive.available(core, side))) continue;
      corridor[core] = {};
      for (const side of sides) {
        const saved = job.wingCorridor?.[core]?.[side];
        corridor[core][side] = valid(saved)
          ? saved
          : ((local ? undefined : workAngle(core, side)) ?? drive.read(core, side));
      }
    }
    job.wingCorridor = corridor;
  }
  function prepare(job, seconds) {
    if (prepared === job) return { ready: true };
    if (staging !== job) {
      release();
      remember(job);
      staging = job;
      for (const core of Object.keys(job.wingCorridor))
        for (const side of sides) motor(core, side, drive.read(core, side));
    }
    remaining = 0;
    waiting = false;
    let moved = false;
    for (const [core, axes] of Object.entries(job.wingCorridor)) {
      for (const side of sides) {
        const from = drive.read(core, side);
        if (from === null) return { missing: true };
        const target = axes[side];
        if (Math.abs(wingDelta(from, target)) < 1e-6) continue;
        const route = routeFor(core, side, 'work');
        const next = drive.stepToward(
          core,
          side,
          from,
          target,
          seconds * SOLAR_WING_DEGREES_PER_SECOND,
          arms,
          route
        );
        if (next.angle !== from) {
          motor(core, side, next.angle);
          moved = true;
        }
        if (next.hit) waiting = true;
        remaining = Math.max(remaining, Math.abs(wingDelta(next.angle, target)));
      }
    }
    if (!waiting && remaining < 1e-6) {
      prepared = job;
      staging = null;
    }
    return { ready: prepared === job, moved };
  }
  function routeFor(core, side, purpose) {
    const jointKey = core + ':' + side + ':' + purpose;
    if (!trackingRoutes.has(jointKey)) trackingRoutes.set(jointKey, {});
    return trackingRoutes.get(jointKey);
  }
  function track(core, side, from, target, budget, job) {
    if (!drive.available(core, side)) return;
    if (performance.now() < (jogUntil.get(core) ?? 0)) return from;
    if (!job?.wingCorridor?.[core] && ![...arms.values()].some((a) => !a.berthLocked)) return;
    return drive.stepToward(core, side, from, target, budget, arms, routeFor(core, side, 'sun'))
      .angle;
  }
  return {
    set,
    prepare,
    track,
    release,
    get waiting() {
      return waiting;
    },
    remaining: (job) => (job && job === staging ? Math.ceil(remaining) : null),
    manual: (core) => jogUntil.set(core, performance.now() + 160),
    snapshot(cores) {
      return Object.fromEntries(
        [...cores]
          .filter((core) => drive.available(core, 'left'))
          .map((core) => [
            core,
            Object.fromEntries(sides.map((side) => [side, drive.read(core, side)])),
          ])
      );
    },
    restore(poses) {
      for (const [core, angles] of Object.entries(poses || {}))
        for (const side of sides)
          if (valid(angles?.[side]) && drive.available(core, side)) motor(core, side, angles[side]);
    },
  };
}
