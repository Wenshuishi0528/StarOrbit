import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { createOrbitControls } from '../src/camera-controls.js';
import { AU_LY } from '../src/interstellar-math.js';
import { createUniverseNavigation, MAX_UNIVERSE_DISTANCE_AU } from '../src/universe-navigation.js';

// Use real OrbitControls, including its pointer-driven pinch/rotate/pan paths.
class TestCanvas {
  style = {};
  clientHeight = 800;
  clientWidth = 400;
  listeners = new Map();
  document = new EventTarget();
  getRootNode() {
    return this.document;
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  addEventListener(key, fn, options) {
    const handlers = this.listeners.get(key) || [];
    handlers.push({ fn, capture: Boolean(options?.capture ?? options === true) });
    this.listeners.set(key, handlers);
  }
  removeEventListener(key, fn) {
    this.listeners.set(
      key,
      (this.listeners.get(key) || []).filter((entry) => entry.fn !== fn)
    );
  }
  emit(key, fields) {
    let stopped = false;
    const event = {
      ...fields,
      preventDefault() {},
      stopImmediatePropagation() {
        stopped = true;
      },
    };
    for (const { fn } of [...(this.listeners.get(key) || [])].sort(
      (a, b) => b.capture - a.capture
    )) {
      if (stopped) break;
      fn(event);
    }
  }
}
const canvas = new TestCanvas();
const camera = new PerspectiveCamera(44, 0.5, 1e-8, 100);
camera.up.set(0, 0, 1);
camera.position.set(1, -1, 0.6);
const controls = createOrbitControls(camera, canvas);
const points = new Map([
  ['Sun', [0, 0, 0]],
  ['Saturn', [4.3, -8.2, 1.4]],
  ['M31', [8e10, 1.2e11, -4.7e10]],
]);
let time = 0;
const nav = createUniverseNavigation({
  camera,
  controls,
  element: canvas,
  now: () => time,
  reducedMotion: () => false,
  resolvePosition: (id) => points.get(id),
});
function advance(ms) {
  const end = time + ms;
  do {
    time = Math.min(end, time + 16);
    nav.frame();
    assert(Number.isFinite(nav.distanceAU) && nav.distanceAU > 0);
    assert(nav.centerLy.every(Number.isFinite));
    assert(Math.abs(camera.quaternion.length() - 1) < 1e-9);
  } while (time < end);
}
const close = (a, b, epsilon = 1e-10) =>
  assert(Math.abs(a - b) <= epsilon * Math.max(1, Math.abs(b)), a + ' ≠ ' + b);
nav.focus('Saturn', 0.004, { animate: false, remember: false });
assert.deepEqual(nav.originAU, points.get('Saturn'));
assert.equal(nav.focus('missing', 5), false);
assert.equal(nav.setDistanceAU(NaN), false);
assert.equal(nav.canBack, false);
const bearing = camera.position.clone().normalize();
nav.focus('M31', 2e9);
assert(nav.transitioning);
advance(300);
assert.deepEqual(nav.originAU, points.get('Saturn'), 'rise before translating away from Saturn');
advance(2600);
assert.deepEqual(nav.originAU, points.get('M31'));
close(nav.distanceAU, 2e9);
close(camera.position.clone().normalize().dot(bearing), 1);
assert(nav.back());
points.get('Saturn')[0] += 0.25; // Return to the current date's planet, never rewind the clock.
advance(2500);
assert.deepEqual(nav.originAU, points.get('Saturn'));
close(nav.distanceAU, 0.004);
assert.equal(nav.canBack, false);

const solarBearing = new Vector3(...points.get('M31')).normalize().negate();
assert(nav.focus('M31', 2e9, { skyDirection: solarBearing }));
advance(2600);
close(camera.position.clone().normalize().dot(solarBearing), 1);
assert(nav.back({ animate: false }));
close(camera.position.clone().normalize().dot(bearing), 1);

nav.focus('M31', 2e9);
advance(1600);
canvas.emit('wheel', { deltaY: 90, deltaMode: 0 });
assert(!nav.transitioning && nav.detached);
const interrupted = [...nav.originAU];
assert.notDeepEqual(interrupted, points.get('M31'));
advance(2600);
assert.deepEqual(
  nav.originAU,
  interrupted,
  'manual input never teleports to the old flight destination'
);
nav.back({ animate: false });
assert(!nav.detached);

// Preserve pan through a scale change; several quick scale stops still follow
// the live ephemeris instead of freezing the planet at the first command.
controls.target.set(0.003, -0.002, 0.001);
camera.position.add(controls.target);
controls.update();
const savedPan = controls.target.clone(),
  before = nav.distanceAU;
nav.setDistanceAU(40);
advance(200);
nav.setDistanceAU(720);
advance(2600);
points.get('Saturn')[1] += 0.5;
advance(16);
assert.deepEqual(nav.originAU, points.get('Saturn'));
close(nav.centerLy[1], (points.get('Saturn')[1] + savedPan.y) * AU_LY);
close(nav.distanceAU, 720);
nav.back({ animate: false });
nav.back({ animate: false });
assert(controls.target.distanceTo(savedPan) < 1e-11);
close(nav.distanceAU, before);

// Orbit around the same spot on the disc at the same framing. A full reversal
// of both camera axes is a single smooth turn, including the halfway frame.
const pivotBefore = [...nav.centerLy];
const originalFov = camera.fov;
const originalBearing = camera.position.clone().sub(controls.target).normalize();
assert.equal(nav.orient([0, 0, 0], [0, 1, 0]), false);
assert.equal(nav.orient([1, 0, 0], [2, 0, 0]), false);
assert.equal(nav.orient([NaN, 0, 1], [0, 1, 0]), false);
assert(nav.orient([0, 0, 2], [0, 4, 0], { animate: false }));
assert(nav.orient(new Vector3(0, 0, -3), new Vector3(0, -5, 0)));
let previousRotation = camera.quaternion.clone();
while (nav.transitioning) {
  advance(16);
  assert(
    previousRotation.angleTo(camera.quaternion) < 0.14,
    'no intermediate half-turn or roll flip'
  );
  previousRotation = camera.quaternion.clone();
  assert(Math.abs(camera.up.dot(camera.position.clone().sub(controls.target).normalize())) < 1e-8);
  assert.deepEqual(nav.centerLy, pivotBefore);
  close(nav.distanceAU, before);
  close(camera.fov, originalFov);
}
assert(
  new Vector3(0, 0, 1).applyQuaternion(camera.quaternion).dot(new Vector3(0, 0, -1)) > 1 - 1e-9
);
assert(
  new Vector3(0, 1, 0).applyQuaternion(camera.quaternion).dot(new Vector3(0, -1, 0)) > 1 - 1e-9
);
assert.equal(nav.centerId, 'Saturn');
assert(!nav.detached);
assert(nav.back({ animate: false }));
assert(nav.back({ animate: false }));
close(originalBearing.dot(camera.position.clone().sub(controls.target).normalize()), 1);

// Wheel gestures cross the former 110 AU limit in both directions. The same
// wheel gesture at the limit must reverse immediately without accumulating debt.
nav.setDistanceAU(95, { animate: false });
canvas.emit('wheel', { deltaY: 4, deltaMode: 1 });
advance(900);
assert(nav.distanceAU > 110);
canvas.emit('wheel', { deltaY: -4, deltaMode: 1 });
advance(900);
close(nav.distanceAU, 95, 2e-4);
nav.setDistanceAU(Number.MAX_VALUE, { animate: false });
close(nav.distanceAU, MAX_UNIVERSE_DISTANCE_AU);
canvas.emit('wheel', { deltaY: 120, deltaMode: 0 });
canvas.emit('wheel', { deltaY: -120, deltaMode: 0 });
advance(1000);
assert(nav.distanceAU < 0.8 * MAX_UNIVERSE_DISTANCE_AU);
nav.home({ animate: false });
close(nav.distanceAU, (65 * Math.hypot(1, 0.65)) / camera.aspect);
assert.deepEqual(nav.originAU, [0, 0, 0]);
assert(controls.target.length() === 0);

const touch = (event, id, x, y) =>
  canvas.emit(event, {
    pointerType: 'touch',
    pointerId: id,
    clientX: x,
    pageX: x,
    clientY: y,
    pageY: y,
  });
const originalRotation = camera.quaternion.clone();
touch('pointerdown', 1, 100, 125);
touch('pointermove', 1, 170, 150);
assert(originalRotation.angleTo(camera.quaternion) > 0.05);
touch('pointerdown', 2, 270, 150);
const startPinch = nav.distanceAU;
touch('pointermove', 2, 350, 150);
assert(nav.distanceAU < startPinch * 0.75);
touch('pointermove', 2, 270, 150);
close(nav.distanceAU, startPinch);
touch('pointerup', 2, 270, 150);
touch('pointerup', 1, 170, 150);

// A distant panned point can be explored at solar-orbit resolution without
// losing the small camera offset to 64-bit addition against a huge pan value.
controls.target.set(2e14, 1e14, -1e14);
camera.position.copy(controls.target).addScaledVector(bearing, 3e15);
controls.update();
const pannedCenter = [...nav.centerLy];
nav.setDistanceAU(1e-7);
advance(3000);
close(nav.distanceAU, 1e-7, 1e-14);
assert.deepEqual(nav.centerLy, pannedCenter);
assert(nav.detached);
assert.equal(controls.target.length(), 0);
assert(nav.back({ animate: false }));
nav.zoomBy(1e-25);
advance(2300);
close(nav.distanceAU, 1e-8, 1e-12);
assert.deepEqual(nav.centerLy, pannedCenter);

nav.dispose();
controls.dispose();
console.log(
  'universe-navigation: continuous scale, live centers, interrupted flight, back, portrait home and two-finger input passed'
);
