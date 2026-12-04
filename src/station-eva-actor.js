import {
  AnimationMixer,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  LoopOnce,
  MathUtils,
  Matrix4,
  Mesh,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { dressEvaSuit } from './station-eva-suit.js';
import { nativeFrameToMetres } from './station-eva-environment.js';
import { evaBodySpheres, footStandoff } from './station-eva-motion.js';

// Figure 9 distinguishes the working face of the foot restraint from the
// mounting point on the side of the arm's terminal housing. Model units here
// are metres, including the datum supplied by the independent equipment mesh.
// On both arms and at either end the adjacent roll joint lies on +Z.
// Face the boots and visor out along -Z, with +Y radial to the housing.
// Clocking the side mount about Z preserves this forward direction.
function sideMount(radius, z, degrees) {
  return new Matrix4()
    .makeRotationX(Math.PI)
    .setPosition(0, -radius, z)
    .premultiply(new Matrix4().makeRotationZ(MathUtils.degToRad(degrees)));
}
const tianheMount = sideMount(0.29, 0.405, -90);
// The two Wentian end faces have the same clocking. Mount opposite the
// hand-eye camera at the front metal ring, with +Y towards the astronaut.
const smallDatumRadius = 0.18,
  smallDatumZ = 0.021;
const wentianMount = sideMount(smallDatumRadius, smallDatumZ, 35);
// Simulator option: stand perpendicular to the end face. A removable
// flange seats inside the open locks. +Y points along the working axis;
// the visor faces sideways. This is not a flight-hardware specification.
const axialDepth = 0.084;
function axialMount(kind) {
  return new Matrix4()
    .makeRotationZ(MathUtils.degToRad(kind === 'WT' ? 35 : -90))
    .multiply(new Matrix4().makeRotationX(-Math.PI / 2))
    .setPosition(0, 0, -axialDepth);
}

function makeAxialShoe(kind, material) {
  const small = kind === 'WT';
  const shoe = new Group();
  shoe.name = 'EVA_AXIAL_ADAPTER';
  // In datum coordinates the face is at negative Y. A short pilot on
  // the large flange registers in the open snare mouth. The narrower
  // flat flange sits between Wentian's three protruding fingers.
  const base = -axialDepth - (small ? 0.0039 : 0.0005),
    radius = small ? 0.105 : 0.174;
  const rim = [
    ...(small
      ? [[0, base]]
      : [
          [0, base - 0.064],
          [0.124, base - 0.064],
          [0.133, base - 0.056],
          [0.133, base],
        ]),
    [radius - 0.003, base],
    [radius, base + 0.003],
    [radius, base + 0.013],
    [radius - 0.003, base + 0.016],
    [0.081, base + 0.016],
    [0.07, -0.041],
    [0.07, -0.017],
    [0.086, -0.015],
    [0.086, -0.003],
    [0.083, 0],
    [0, 0],
  ].map(([r, h]) => new Vector2(r, h));
  const flange = new Mesh(new LatheGeometry(rim, 64), material);
  flange.name = 'EVA_AXIAL_FLANGE';
  shoe.add(flange);
  const bolts = small ? 3 : 6;
  const cap = new CylinderGeometry(0.007, 0.007, 0.007, 6);
  for (let i = 0; i < bolts; i++) {
    const a = (2 * Math.PI * i) / bolts,
      r = radius - 0.012;
    const bolt = new Mesh(cap, material);
    bolt.position.set(r * Math.cos(a), base + 0.0195, r * Math.sin(a));
    shoe.add(bolt);
  }
  return shoe;
}

function makeWentianShoe(material) {
  // The removable collar spans the measured Ø306 mm lip of either three-finger
  // housing. Its 0.4 mm nominal radial fit clears the jaws and side camera.
  // These dimensions describe this model's equipment, not a flight drawing.
  const shoe = new Group();
  shoe.name = 'EVA_WT_REMOVABLE_SHOE';
  function part(name, geometry) {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    shoe.add(mesh);
    return mesh;
  }
  const profile = [
    [0.1545, 0.008],
    [0.16, 0.008],
    [0.163, 0.011],
    [0.163, 0.025],
    [0.16, 0.028],
    [0.1545, 0.028],
    [0.1534, 0.026],
    [0.1534, 0.01],
    [0.1545, 0.008],
  ].map(([r, z]) => new Vector2(r, z));
  const band = part('EVA_WT_COLLAR', new LatheGeometry(profile, 96));
  band.rotation.x = -Math.PI / 2;
  band.position.set(0, -smallDatumRadius, smallDatumZ);
  const saddle = new Shape();
  saddle.moveTo(-0.055, -0.007);
  saddle.lineTo(0.055, -0.007);
  for (let i = 0; i <= 12; i++) {
    const x = 0.055 - (i * 0.11) / 12;
    saddle.lineTo(x, Math.sqrt(0.1628 ** 2 - x * x) - smallDatumRadius);
  }
  saddle.closePath();
  const bridge = part(
    'EVA_WT_SADDLE',
    new ExtrudeGeometry(saddle, { depth: 0.014, bevelEnabled: false })
  );
  bridge.position.z = smallDatumZ - 0.025;
  part('EVA_WT_PAD', new CylinderGeometry(0.073, 0.068, 0.008, 40)).position.y = -0.004;
  return shoe;
}
export function evaBootOffset(restraint, kind = 'TH', mounting = 'side') {
  const datum = restraint.getObjectByName('EVA_ARM_MOUNT_DATUM');
  if (!datum) throw Error('EVA_ARM_MOUNT_DATUM');
  restraint.updateWorldMatrix(true, true);
  const measured = restraint.matrixWorld.clone().invert().multiply(datum.matrixWorld);
  const basis =
    mounting === 'axial' ? axialMount(kind) : kind === 'WT' ? wentianMount : tianheMount;
  return basis.clone().multiply(measured.invert());
}

export function createEvaActor(gltf, model) {
  const suit = gltf.scene.getObjectByName('EVA_SUIT').clone(true);
  const restraint = gltf.scene.getObjectByName('EVA_FOOT_RESTRAINT').clone(true);
  const offset = evaBootOffset(restraint);
  const smallOffset = evaBootOffset(restraint, 'WT');
  const axial = {
    TH: evaBootOffset(restraint, 'TH', 'axial'),
    WT: evaBootOffset(restraint, 'WT', 'axial'),
  };
  const offsetFor = (kind, mounting = 'side') =>
    mounting === 'axial' ? axial[kind] : kind === 'WT' ? smallOffset : offset;
  const datum = restraint.getObjectByName('EVA_ARM_MOUNT_DATUM');
  const shoes = new Map();
  let shoe;
  const metres = new Group();
  metres.name = 'StationEvaCrew';
  metres.userData.evaRuntime = true;
  metres.scale.setScalar(VIEW_UNITS_PER_METRE);
  metres.add(suit);
  const equipment = dressEvaSuit(suit);
  const mixer = new AnimationMixer(suit),
    actions = new Map(gltf.animations.map((clip) => [clip.name, mixer.clipAction(clip)]));
  model.add(metres);
  let clipName = '',
    installed = false;
  function motionClip(name) {
    if (name === clipName) return;
    const prev = actions.get(clipName),
      next = actions.get(name);
    if (!next) return;
    next.reset();
    if (name === 'EVA_Ingress' || name === 'EVA_Exit') {
      next.loop = LoopOnce;
      next.clampWhenFinished = true;
      next.timeScale = 0.25;
    } else next.timeScale = 0.38;
    next.play();
    if (prev) next.crossFadeFrom(prev, 0.18, false);
    clipName = name;
  }
  function update(s, dt) {
    suit.position.copy(s.position);
    suit.quaternion.copy(s.quaternion);
    suit.visible = s.mode !== 'inside';
    const clip =
      s.mode === 'exiting'
        ? 'EVA_Exit'
        : s.mode === 'entering'
          ? 'EVA_Ingress'
          : s.mode === 'on-foot' || s.mode === 'climbing' || s.lockReady || s.departing
            ? 'EVA_Stand'
            : 'EVA_Float';
    motionClip(clip);
    mixer.update(dt);
    equipment.update(s);
  }
  function placeRestraint(tip, progress, kind = 'TH', mounting = 'side') {
    if (!tip) {
      restraint.removeFromParent();
      shoe?.removeFromParent();
      shoe = null;
      installed = false;
      return null;
    }
    if (!installed) {
      metres.add(restraint);
      installed = true;
    }
    const key = mounting === 'axial' ? kind : kind === 'WT' ? 'collar' : null;
    if (key && !shoes.has(key)) {
      const material = restraint.getObjectByName('Arm_side_mounting_boss').material;
      shoes.set(key, key === 'collar' ? makeWentianShoe(material) : makeAxialShoe(kind, material));
    }
    if (shoe !== shoes.get(key)) {
      shoe?.removeFromParent();
      shoe = shoes.get(key);
      if (shoe) datum.add(shoe);
    }
    const m = tip.clone().multiply(offsetFor(kind, mounting));
    if (progress < 1) {
      const travel = (1 - progress) * (kind === 'WT' ? 0.08 : 0.24);
      // The small shoe slides over the free working face along its roll axis.
      // Tianhe accepts the original side insertion.
      m.multiply(
        key === 'collar'
          ? new Matrix4().makeTranslation(0, 0, travel)
          : new Matrix4().makeTranslation(0, travel, 0)
      );
    }
    m.decompose(restraint.position, restraint.quaternion, restraint.scale);
    restraint.updateMatrix();
    return m;
  }
  function boardingObstruction(end, mounting, obstacles, climb = false) {
    obstacles.refresh();
    const feet = nativeFrameToMetres(model, end.tip).multiply(offsetFor(end.kind, mounting));
    // Rail transfers keep the pods folded and sweep their actual handhold
    // route separately. Flight also needs a corridor above the plate.
    const checks = climb
      ? evaBodySpheres(0)
      : [...evaBodySpheres(1), ...evaBodySpheres(0).slice(3)];
    for (const [part, y, r, x, z] of checks) {
      const from = new Vector3(x, y, z).applyMatrix4(feet);
      const to = new Vector3(x, y + footStandoff, z).applyMatrix4(feet);
      const hit =
        obstacles.sweep(from, from, r, { part, passage: 'foot' }) ||
        (!climb && obstacles.sweep(from, to, r, { part, passage: 'foot' }));
      if (hit) return hit;
    }
    return null;
  }
  return {
    suit,
    metres,
    restraint,
    offset,
    offsetFor,
    update,
    placeRestraint,
    boardingObstruction,
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(suit);
      equipment.dispose();
      for (const rack of shoes.values())
        for (const geometry of new Set(rack.children.map((part) => part.geometry)))
          geometry.dispose();
      metres.removeFromParent();
    },
  };
}
