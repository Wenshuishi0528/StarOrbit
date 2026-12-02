import { Matrix4, Quaternion, Vector3 } from 'three';
import { AU_LY } from './interstellar-math.js';

// Enough room to frame the observable-universe reference in a portrait window.
// All camera translations here are relative AU. Catalogue coordinates stay in
// CPU doubles; the atlas receives a separate origin and viewing distance.
export const MAX_UNIVERSE_DISTANCE_AU = 2.4e11 / AU_LY;
const MIN_AU = 1e-8;
const HOME_OFFSET = new Vector3(0.6, -0.8, 0.65).multiplyScalar(65);
const zero = [0, 0, 0];
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const mix = (a, b, f) => (f < 0.5 ? a + (b - a) * f : b + (a - b) * (1 - f));
const ease = (t) => t * t * (3 - 2 * t);
const logMix = (a, b, f) => Math.exp(mix(Math.log(a), Math.log(b), f));
const validRadius = (value) => Number.isFinite(value) && value > 0;
function unitVector(input) {
  const xyz = input?.isVector3 ? input.toArray() : input;
  if (xyz?.length !== 3 || !Array.from(xyz).every(Number.isFinite)) return null;
  const length = Math.hypot(...xyz);
  return length > 0 && Number.isFinite(length)
    ? new Vector3(xyz[0] / length, xyz[1] / length, xyz[2] / length)
    : null;
}

// Move the pivot across space at a scale where both places fit. Interpolating
// two galaxy coordinates while still looking at a planet would lose that planet
// on the first animation frame. Each phase has zero velocity at both ends.
function flightPath(start, end, separation, t) {
  if (t <= 0) return [start, 0];
  if (t >= 1) return [end, 1];
  if (separation < Math.min(start, end) * 0.25) {
    const f = ease(t);
    return [logMix(start, end, f), f];
  }
  const peak = Math.min(MAX_UNIVERSE_DISTANCE_AU, Math.max(start, end, separation * 1.6));
  const rise = Math.log(peak / start),
    fall = Math.log(peak / end);
  const liftEnd = rise + fall > 1e-7 ? (0.68 * rise) / (rise + fall) : 0;
  const landStart = rise + fall > 1e-7 ? liftEnd + 0.32 : 1;
  if (t < liftEnd) return [logMix(start, peak, ease(t / liftEnd)), 0];
  if (t < landStart) return [peak, ease((t - liftEnd) / (landStart - liftEnd))];
  return [logMix(peak, end, ease((t - landStart) / (1 - landStart))), 1];
}

// Keep OrbitControls in charge of orbit, pan, mouse-drag dolly and two-finger
// pinch. A wheel detent here covers more scale than telescope-mode FOV zoom.
export function createUniverseNavigation({
  camera,
  controls,
  element,
  resolvePosition,
  onCenterChange = () => {},
  now = () => performance.now(),
  reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
}) {
  const origin = new Vector3(),
    direction = new Vector3(),
    endOrigin = new Vector3();
  const rotation = new Quaternion(),
    axes = new Matrix4(),
    axisOrigin = new Vector3();
  function viewRotation(pose) {
    return new Quaternion().setFromRotationMatrix(axes.lookAt(pose.direction, axisOrigin, pose.up));
  }
  const originAU = [0, 0, 0],
    centerLy = [0, 0, 0],
    history = [];
  let centerId = 'Sun',
    detached = false,
    flight = null,
    wheelDistance = null,
    lastTime = now();
  controls.minDistance = MIN_AU;
  controls.maxDistance = MAX_UNIVERSE_DISTANCE_AU;
  // Two fingers still approximate direct manipulation of the image.
  controls.zoomSpeed = 1.35;

  function positionFor(id) {
    const pos = resolvePosition(id);
    return pos?.length === 3 && pos.every(Number.isFinite) ? pos : id === 'Sun' ? zero : null;
  }
  function radius() {
    return camera.position.distanceTo(controls.target);
  }
  // After panning across a galaxy, dollying into that patch must not add
  // a tiny camera offset to a massive OrbitControls.target in every frame.
  function rebasePan(viewDistance) {
    if (controls.target.length() <= viewDistance * 8) return;
    origin.add(controls.target);
    camera.position.sub(controls.target);
    controls.target.set(0, 0, 0);
    detached = true;
  }
  function snapshot() {
    const d = radius();
    return {
      id: centerId,
      detached: flight ? !flight.keepPivot || flight.dest.detached : detached,
      origin: origin.clone(),
      pan: controls.target.clone(),
      distance: Math.max(MIN_AU, d),
      direction:
        d > 0
          ? camera.position.clone().sub(controls.target).divideScalar(d)
          : HOME_OFFSET.clone().normalize(),
      up: camera.up.clone().normalize(),
      fov: camera.fov,
      minDistance: controls.minDistance,
    };
  }
  function sameView(a, b) {
    if (!a || a.id !== b.id || a.detached !== b.detached) return false;
    const tolerance = Math.min(a.distance, b.distance) * 1e-9;
    return (
      Math.abs(a.distance - b.distance) <= tolerance &&
      a.pan.distanceTo(b.pan) <= tolerance &&
      (!a.detached || a.origin.distanceTo(b.origin) <= tolerance) &&
      Math.abs(a.fov - b.fov) < 1e-8 &&
      a.direction.distanceToSquared(b.direction) < 1e-18 &&
      a.up.distanceToSquared(b.up) < 1e-18 &&
      a.minDistance === b.minDistance
    );
  }
  function remember(view = snapshot()) {
    if (sameView(history.at(-1), view)) return;
    history.push(view);
    if (history.length > 16) history.shift();
  }
  function cancelFlight() {
    if (flight) {
      // Preserve precisely what was on screen when a gesture interrupted flight.
      // A scale-only move never detached from its (possibly moving) center.
      detached = !flight.keepPivot || flight.dest.detached;
      flight = null;
    }
    wheelDistance = null;
  }
  function finish(dest) {
    detached = dest.detached;
    controls.minDistance = dest.minDistance;
    origin.copy(dest.origin);
    const current = !detached && positionFor(dest.id);
    if (current) origin.fromArray(current);
    controls.target.copy(dest.pan);
    camera.position.copy(controls.target).addScaledVector(dest.direction, dest.distance);
    camera.up.copy(dest.up);
    camera.fov = dest.fov;
    camera.updateProjectionMatrix();
    flight = null;
    controls.update();
  }
  function go(dest, animate, save, keepPivot = false) {
    const start = snapshot();
    controls.stopMotion?.();
    if (!flight && sameView(start, dest)) {
      wheelDistance = null;
      if (!keepPivot) onCenterChange(dest.id);
      return true;
    }
    if (save) remember(start);
    wheelDistance = null;
    centerId = dest.id;
    if (animate && !reducedMotion()) {
      const startPivot = start.origin.clone().add(start.pan);
      const separation = endOrigin.copy(dest.origin).add(dest.pan).distanceTo(startPivot);
      const ratio =
        Math.max(start.distance, dest.distance, separation) /
        Math.min(start.distance, dest.distance);
      const startRotation = viewRotation(start),
        endRotation = viewRotation(dest);
      flight = {
        dest,
        start,
        startPivot,
        keepPivot,
        separation,
        started: now(),
        duration: Math.min(
          2200,
          Math.max(380 + 140 * Math.log10(ratio), 240 + 190 * startRotation.angleTo(endRotation))
        ),
        startRotation,
        endRotation,
        startElevation: Math.asin(clamp(start.up.dot(start.direction), -1, 1)),
        endElevation: Math.asin(clamp(dest.up.dot(dest.direction), -1, 1)),
      };
      // Neither end's minimum can clamp the outward/inward transition.
      controls.minDistance = Math.min(start.minDistance, dest.minDistance);
      if (!keepPivot) {
        origin.copy(startPivot);
        camera.position.sub(controls.target);
        controls.target.set(0, 0, 0);
      }
    } else finish(dest);
    if (!keepPivot) onCenterChange(centerId);
    return true;
  }
  function zoomBy(factor) {
    if (!validRadius(factor)) return false;
    if (flight) cancelFlight();
    const d = wheelDistance ?? radius();
    wheelDistance = clamp(d * factor, controls.minDistance, controls.maxDistance);
    return true;
  }
  function onWheel(event) {
    if (!controls.enabled || !controls.enableZoom || !Number.isFinite(event.deltaY)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const unit =
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(100, element.clientHeight) : 1;
    const logStep = event.deltaY * unit * (event.ctrlKey ? 0.012 : 0.0045);
    zoomBy(Math.exp(clamp(logStep, -1.5, 1.5)));
  }
  controls.addEventListener('start', cancelFlight);
  element.addEventListener('wheel', onWheel, { capture: true, passive: false });

  return {
    get centerId() {
      return centerId;
    },
    get detached() {
      return detached;
    },
    get originAU() {
      return origin.toArray(originAU);
    },
    get centerLy() {
      centerLy[0] = (origin.x + controls.target.x) * AU_LY;
      centerLy[1] = (origin.y + controls.target.y) * AU_LY;
      centerLy[2] = (origin.z + controls.target.z) * AU_LY;
      return centerLy;
    },
    get distanceAU() {
      return radius();
    },
    get distanceLy() {
      return radius() * AU_LY;
    },
    get transitioning() {
      return !!flight;
    },
    get canBack() {
      return history.length > 0;
    },
    remember,
    zoomBy,
    // The caller has already established a local camera pose (legacy presets or
    // the view handed off by the interstellar pilot).
    adopt(id, { remember: save = false, minDistanceAU = MIN_AU } = {}) {
      if (save) remember();
      controls.stopMotion?.();
      flight = null;
      wheelDistance = null;
      detached = false;
      centerId = id;
      controls.minDistance = validRadius(minDistanceAU)
        ? clamp(minDistanceAU, MIN_AU, MAX_UNIVERSE_DISTANCE_AU)
        : MIN_AU;
      const point = positionFor(id);
      if (point) origin.fromArray(point);
      onCenterChange(id);
    },
    focus(
      id,
      distanceAU,
      { animate = true, remember: save = true, minDistanceAU = MIN_AU, skyDirection } = {}
    ) {
      const pos = positionFor(id);
      if (!pos || !validRadius(distanceAU) || !validRadius(minDistanceAU)) return false;
      const dest = snapshot();
      dest.id = id;
      dest.detached = false;
      dest.origin.fromArray(pos);
      dest.pan.set(0, 0, 0);
      dest.minDistance = clamp(minDistanceAU, MIN_AU, MAX_UNIVERSE_DISTANCE_AU);
      dest.distance = clamp(distanceAU, dest.minDistance, MAX_UNIVERSE_DISTANCE_AU);
      dest.fov = 44;
      if (skyDirection) {
        const bearing = unitVector(skyDirection);
        if (!bearing) return false;
        dest.direction.copy(bearing);
        dest.up.set(0, 0, 1);
        if (Math.abs(bearing.z) > 0.99999) dest.up.set(0, 1, 0);
      }
      return go(dest, animate, save);
    },
    orient(cameraDirection, screenUp, { animate = true, remember: save = true } = {}) {
      const bearing = unitVector(cameraDirection),
        up = unitVector(screenUp);
      if (!bearing || !up) return false;
      up.addScaledVector(bearing, -up.dot(bearing));
      if (up.lengthSq() < 1e-12) return false;
      const dest = snapshot();
      dest.direction.copy(bearing);
      dest.up.copy(up.normalize());
      return go(dest, animate, save, true);
    },
    setDistanceAU(distanceAU, { animate = true, remember: save = true } = {}) {
      if (!validRadius(distanceAU)) return false;
      const dest = snapshot();
      dest.distance = clamp(distanceAU, dest.minDistance, MAX_UNIVERSE_DISTANCE_AU);
      if (dest.pan.length() > 8 * dest.distance) {
        dest.origin.add(dest.pan);
        dest.pan.set(0, 0, 0);
        dest.detached = true;
        return go(dest, animate, save);
      }
      return go(dest, animate, save, true);
    },
    home({ animate = true, remember: save = true } = {}) {
      const dest = snapshot();
      dest.id = 'Sun';
      dest.detached = false;
      dest.origin.fromArray(positionFor('Sun'));
      dest.pan.set(0, 0, 0);
      dest.minDistance = MIN_AU;
      dest.distance = Math.min(
        MAX_UNIVERSE_DISTANCE_AU,
        HOME_OFFSET.length() / Math.min(1, Math.max(0.01, camera.aspect))
      );
      dest.direction.copy(HOME_OFFSET).normalize();
      dest.up.set(0, 0, 1);
      dest.fov = 44;
      return go(dest, animate, save);
    },
    back({ animate = true } = {}) {
      const previous = history.pop();
      if (!previous) return false;
      if (!previous.detached) {
        const current = positionFor(previous.id);
        if (current) previous.origin.fromArray(current);
        else previous.detached = true;
      }
      return go(previous, animate, false);
    },
    frame(at = now()) {
      const dt = clamp((at - lastTime) / 1000, 0, 0.12);
      lastTime = at;
      if (flight) {
        const { start, dest, startPivot, keepPivot } = flight;
        const t = clamp((at - flight.started) / flight.duration, 0, 1);
        if (t >= 1) {
          finish(dest);
          return;
        }
        const live = !dest.detached && positionFor(dest.id);
        if (live) dest.origin.fromArray(live);
        const [r, f] = flightPath(start.distance, dest.distance, flight.separation, t);
        if (keepPivot) origin.copy(dest.origin);
        else {
          endOrigin.copy(dest.origin).add(dest.pan);
          origin.set(
            mix(startPivot.x, endOrigin.x, f),
            mix(startPivot.y, endOrigin.y, f),
            mix(startPivot.z, endOrigin.z, f)
          );
        }
        const u = ease(t);
        // Rotate the whole orthogonal view frame together, even for opposite
        // bearings. Reconstruct the reference pole used for subsequent orbit
        // gestures separately; changing its tilt cannot spin the screen.
        rotation.slerpQuaternions(flight.startRotation, flight.endRotation, u);
        direction.set(0, 0, 1).applyQuaternion(rotation);
        const elevation = mix(flight.startElevation, flight.endElevation, u);
        camera.up
          .set(0, 1, 0)
          .applyQuaternion(rotation)
          .multiplyScalar(Math.cos(elevation))
          .addScaledVector(direction, Math.sin(elevation));
        camera.position.copy(controls.target).addScaledVector(direction, r);
        if (start.fov !== dest.fov) {
          camera.fov = logMix(start.fov, dest.fov, u);
          camera.updateProjectionMatrix();
        }
      } else {
        const live = !detached && positionFor(centerId);
        if (live) origin.fromArray(live);
        if (wheelDistance !== null) {
          const r = Math.max(MIN_AU, radius());
          const remaining = Math.log(wheelDistance / r);
          const done = Math.abs(remaining) < 0.0004;
          const d = done ? wheelDistance : r * Math.exp(remaining * -Math.expm1(-dt * 20));
          direction.copy(camera.position).sub(controls.target).normalize();
          rebasePan(d);
          camera.position.copy(controls.target).addScaledVector(direction, d);
          if (done) wheelDistance = null;
        }
      }
      controls.update();
      if (!flight) rebasePan(radius());
    },
    dispose() {
      controls.removeEventListener('start', cancelFlight);
      element.removeEventListener('wheel', onWheel, true);
      wheelDistance = null;
      flight = null;
      history.length = 0;
    },
  };
}
