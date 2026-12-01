import { SOLAR_WING_DEGREES_PER_SECOND } from './orbit.js';
import { wingDelta } from './station-arm-solar.js';

const sides = ['left', 'right'];
const validAngle = (angle) => Number.isFinite(angle) && Math.abs(angle) <= 180.001;

// Hold the two short wings while the arms walk. A pose that clears one end
// on the first berth can otherwise trap the opposite end on the next berth.
export function createArmWorkWings(drive, arms) {
  const sessions = new Map();

  function claim(core, tracking) {
    if (sessions.has(core)) return true;
    if (!sides.every((side) => drive.available(core, side))) return false;
    const axes = sides.map((side) => {
      const current = drive.read(core, side);
      return { side, original: current, current };
    });
    if (!tracking && axes.every((axis) => Math.abs(axis.current) < 0.001)) return false;
    // A wing may already be shielded by the extended arm. Leave its current
    // position available to the normal route planner if it cannot turn.
    if (
      axes.some(
        ({ side, current }) =>
          Math.abs(current) > 0.001 && drive.sweep(core, current, 0, arms, side)
      )
    )
      return false;
    sessions.set(core, axes);
    for (const axis of axes) drive.set(core, axis.current, axis.side);
    return true;
  }

  function release(core) {
    for (const axis of sessions.get(core) || []) drive.set(core, null, axis.side);
    sessions.delete(core);
  }

  function advance(core, restore, dt) {
    const axes = sessions.get(core);
    if (!axes) return { done: true };
    const steps = [];
    for (const axis of axes) {
      if (!drive.available(core, axis.side)) return { missing: true };
      const from = drive.read(core, axis.side);
      const target = restore ? axis.original : 0;
      const delta = wingDelta(from, target);
      const travel = Math.min(Math.abs(delta), dt * SOLAR_WING_DEGREES_PER_SECOND);
      const done = Math.abs(delta) - travel < 0.00001;
      const to = done ? target : wingDelta(0, from + Math.sign(delta) * travel);
      if (travel > 0.000001) {
        const hit = drive.sweep(core, from, to, arms, axis.side);
        if (hit) return { hit };
      }
      steps.push({ axis, to, done });
    }
    // The wings lie on opposite sides of the fixed core. Both have cleared
    // their own swept volume before either hardware command is committed.
    for (const { axis, to } of steps) {
      if (axis.current !== to) drive.set(core, to, axis.side);
      axis.current = to;
    }
    const done = steps.every((step) => step.done);
    if (done && restore) release(core);
    return { done };
  }

  return {
    claim,
    advance,
    release,
    has: (core) => sessions.has(core),
    angle: (core, side) => sessions.get(core)?.find((axis) => axis.side === side)?.current,
    cores: () => [...sessions.keys()],
    ready: (core) => sessions.get(core)?.every((axis) => Math.abs(axis.current) < 0.00001),
    remaining(core, restore) {
      const axes = sessions.get(core);
      return axes
        ? Math.ceil(
            Math.max(
              ...axes.map((axis) => Math.abs(wingDelta(axis.current, restore ? axis.original : 0)))
            )
          )
        : 0;
    },
    snapshot: () =>
      Object.fromEntries(
        [...sessions].map(([core, axes]) => [core, axes.map((axis) => ({ ...axis }))])
      ),
    load(records) {
      for (const [core, axes] of Object.entries(records || {})) {
        if (
          !Array.isArray(axes) ||
          axes.length !== 2 ||
          !sides.every(
            (side) =>
              axes.some(
                (a) => a?.side === side && validAngle(a.current) && validAngle(a.original)
              ) && drive.available(core, side)
          )
        )
          continue;
        sessions.set(
          core,
          axes.map((axis) => ({ ...axis }))
        );
        for (const axis of axes) drive.set(core, axis.current, axis.side);
      }
    },
  };
}
