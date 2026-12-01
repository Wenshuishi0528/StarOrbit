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
  Quaternion,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';

// Figure 9 distinguishes the working face of the foot restraint from the
// mounting point on the side of the arm's terminal housing. Model units here
// are metres, including the datum supplied by the independent equipment mesh.
const tianheMount = new Matrix4().makeRotationZ(Math.PI / 2).setPosition(-0.29, 0, 0.405);
// The two Wentian end faces have the same clocking. Mount opposite the
// hand-eye camera at the front metal ring, with +Y towards the astronaut.
const smallDatumRadius = 0.18,
  smallDatumZ = 0.021;
const wentianMount = new Matrix4()
  .makeRotationX(Math.PI)
  .setPosition(0, -smallDatumRadius, smallDatumZ)
  .premultiply(new Matrix4().makeRotationZ(MathUtils.degToRad(35)));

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
export function evaBootOffset(restraint, kind = 'TH') {
  const datum = restraint.getObjectByName('EVA_ARM_MOUNT_DATUM');
  if (!datum) throw Error('EVA_ARM_MOUNT_DATUM');
  restraint.updateWorldMatrix(true, true);
  const measured = restraint.matrixWorld.clone().invert().multiply(datum.matrixWorld);
  return (kind === 'WT' ? wentianMount : tianheMount).clone().multiply(measured.invert());
}

export function createEvaActor(gltf, model) {
  const suit = gltf.scene.getObjectByName('EVA_SUIT').clone(true);
  const restraint = gltf.scene.getObjectByName('EVA_FOOT_RESTRAINT').clone(true);
  const offset = evaBootOffset(restraint);
  const smallOffset = evaBootOffset(restraint, 'WT');
  const offsetFor = (kind) => (kind === 'WT' ? smallOffset : offset);
  const datum = restraint.getObjectByName('EVA_ARM_MOUNT_DATUM');
  let smallShoe = null;
  const metres = new Group();
  metres.name = 'StationEvaCrew';
  metres.userData.evaRuntime = true;
  metres.scale.setScalar(VIEW_UNITS_PER_METRE);
  model.add(metres);
  metres.add(suit);
  const mixer = new AnimationMixer(suit),
    actions = new Map(gltf.animations.map((clip) => [clip.name, mixer.clipAction(clip)]));
  const packs = ['L', 'R'].map((side) => suit.getObjectByName('EVA_PACK_' + side));
  const localY = new Vector3(0, 1, 0);
  const folded = packs.map((p) => p.quaternion.clone());
  const twist = new Quaternion();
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
    }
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
          : s.mode === 'on-foot'
            ? 'EVA_Stand'
            : 'EVA_Float';
    motionClip(clip);
    mixer.update(dt);
    for (let i = 0; i < packs.length; i++)
      packs[i].quaternion
        .copy(folded[i])
        .multiply(twist.setFromAxisAngle(localY, ((i ? 1 : -1) * s.backpack * 68 * Math.PI) / 180));
  }
  function placeRestraint(tip, progress, kind = 'TH') {
    if (!tip) {
      restraint.removeFromParent();
      smallShoe?.removeFromParent();
      installed = false;
      return null;
    }
    if (!installed) {
      metres.add(restraint);
      installed = true;
    }
    if (kind === 'WT') {
      smallShoe ??= makeWentianShoe(restraint.getObjectByName('Arm_side_mounting_boss').material);
      if (!smallShoe.parent) datum.add(smallShoe);
    } else smallShoe?.removeFromParent();
    const m = tip.clone().multiply(offsetFor(kind));
    if (progress < 1) {
      const travel = (1 - progress) * (kind === 'WT' ? 0.08 : 0.24);
      // The small shoe slides over the free working face along its roll axis.
      // Tianhe accepts the original side insertion.
      m.multiply(
        kind === 'WT'
          ? new Matrix4().makeTranslation(0, 0, travel)
          : new Matrix4().makeTranslation(0, travel, 0)
      );
    }
    m.decompose(restraint.position, restraint.quaternion, restraint.scale);
    restraint.updateMatrix();
    return m;
  }
  return {
    suit,
    metres,
    restraint,
    offset,
    offsetFor,
    update,
    placeRestraint,
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(suit);
      if (smallShoe) for (const part of smallShoe.children) part.geometry.dispose();
      metres.removeFromParent();
    },
  };
}
