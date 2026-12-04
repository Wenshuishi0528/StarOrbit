import { VIEW_UNITS_PER_METRE as units } from './missions.js';

// A fixed 5 mm near plane loses ~12 cm of depth resolution at 100 m
// (24-bit depth). Insulation and the metal boom then trade places.
// Use the same depth budget in all three orbit views. The tracker keeps
// world-space module boxes, so no second mesh traversal is needed.
export function stationOrbitNear(sim, distance, minimum, crew) {
  const eye = sim.api.camera.position;
  let clearance = Infinity;
  for (const id in sim.tracker?.occluders) {
    if (!sim.api.groups[id]?.visible) continue;
    const box = sim.tracker.occluders[id].box;
    if (!box.isEmpty()) clearance = Math.min(clearance, box.distanceToPoint(eye));
  }
  // Reserve room for the full coupled arm beyond the last tracker
  // update. A long, panned orbit can still pass close to the station.
  let near = distance / 100;
  if (Number.isFinite(clearance)) {
    near = Math.max(Math.min(near, 0.4 * units), (clearance - 20 * units) / 4);
    near = Math.min(near, distance / 12);
  }
  // The suit isn't in the module boxes, and can be off the orbit pivot.
  if (crew) near = Math.min(near, (eye.distanceTo(crew) - 1.25 * units) / 4);
  return Math.max(minimum, near);
}
