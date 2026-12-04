import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Vector3, DirectionalLight } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VIEW_UNITS_PER_METRE as units } from '../src/missions.js';
import { createSpacecraftLights, installSpacecraftLights } from '../src/spacecraft-lights.js';
import { putArmPose, readArmRig } from '../src/station-arm-rig.js';
import { createFreeFlightAssembly } from '../src/free-flight-assembly.js';
import { assemblyPresetSlots } from '../src/assembly.js';

const loader = new GLTFLoader();
const file = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await loader.parseAsync(
  file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
  ''
);
const templates = Object.fromEntries(scene.children.map((m) => [m.name.slice(7), m]));
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
const flight = createFreeFlightAssembly(templates, meta, { slots: assemblyPresetSlots('full') });
function spots(root) {
  const list = [];
  root.traverseVisible((o) => {
    if (o.isSpotLight) list.push(o);
  });
  return list;
}
const model = new Group();
for (const type of ['TH', 'WT', 'MT', 'SZ', 'TZ']) model.add(templates[type].clone(true));
const rig = readArmRig(model.children[0], 'TH');
const ambient = new DirectionalLight();
model.add(ambient); // Station/EVA lighting is never treated as a fixture.
for (const [root, scale] of [
  [model, units],
  [flight.root, 1],
]) {
  const lights = createSpacecraftLights(root, true, scale);
  assert(lights.available && !lights.enabled && ambient.visible);
  assert.equal(spots(root).length, 0);
  lights.set(true);
  const beams = spots(root);
  assert.equal(beams.length, 9);
  const terminals = beams.filter((b) => b.parent.parent.name.endsWith('_CAMERA'));
  assert.equal(terminals.length, 5);
  if (root === model) putArmPose(rig, rig.poses.transit);
  root.updateMatrixWorld(true);
  for (const b of terminals) {
    const cam = b.parent.parent;
    const target = b.target
      .getWorldPosition(new Vector3())
      .sub(b.getWorldPosition(new Vector3()))
      .normalize();
    assert(target.dot(new Vector3(0, 0, -1).transformDirection(cam.matrixWorld)) > 0.99999);
    assert.equal(b.distance, 10 * scale);
  }
  // A cloned craft must not tint the shared template material.
  templates.TH.traverse((o) => {
    if (o.material?.name === 'Arm_Lamp_diffuser') assert.equal(o.material.emissive.getHex(), 0);
  });
  lights.dispose();
  assert.equal(root.getObjectByName('StationArmWorkLights'), undefined);
}
assert(!createSpacecraftLights(templates.SZ).available);
assert(!createSpacecraftLights(templates.TZ).available);

const ext = 'KHR_lights_punctual';
const custom = (
  await loader.parseAsync(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0, 1, 2] }],
      extensionsUsed: [ext],
      nodes: [0, 1, 2].map((light) => ({ extensions: { [ext]: { light } } })),
      extensions: {
        [ext]: {
          lights: ['spot', 'point', 'directional'].map((type) => ({
            type,
            intensity: 17,
            range: 3,
          })),
        },
      },
    }),
    ''
  )
).scene;
const imported = createSpacecraftLights(custom);
assert(imported.available);
for (const enabled of [true, false, true]) {
  imported.set(enabled);
  custom.traverse((o) => {
    if (!o.isLight) return;
    assert.equal(o.visible, enabled);
    assert.equal(o.intensity, o.isDirectionalLight ? 17 : 17 * units ** 2);
  });
}
imported.dispose();
custom.traverse((o) => {
  if (o.isLight) assert(o.visible && o.intensity === 17);
});

const main = { dataset: {}, setAttribute() {}, removeAttribute() {} };
globalThis.document = {
  createElement: () => main,
  getElementById: () => ({ after() {} }),
  querySelectorAll: () => [main],
  querySelector: () => null,
};
globalThis.window = new EventTarget();
let active = model;
const sim = { api: { model }, missions: { bodyRoot: () => active }, eva: {}, freeFlight: {} };
const controller = installSpacecraftLights(sim, { t: (s) => s, onLanguageChange() {} });
const press = (extras = {}) =>
  window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyU' }, extras));
press();
assert(controller.enabled);
press({ repeat: true });
assert(controller.enabled);
controller.sync(true);
assert.equal(spots(model).length, 9);
sim.eva.active = true;
press();
assert(controller.enabled);
sim.eva.active = false;
sim.freeFlight = { active: true, lightRoot: flight.root };
controller.sync();
press();
assert(controller.enabled);
main.onclick();
assert(!controller.enabled);
sim.freeFlight = {};
controller.sync();
assert(!controller.enabled);
active = templates.SZ;
controller.sync();
press();
assert(main.disabled && !controller.enabled);
active = custom;
controller.sync();
press();
assert(controller.enabled);
active = model;
controller.sync();
assert(!controller.enabled);
console.log(
  'Station hatches, articulated lamp groups, near-station flight, imported lights and U ownership passed.'
);
