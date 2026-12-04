import { Group, InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry, SpotLight } from 'three';
import { VIEW_UNITS_PER_METRE as units } from './missions.js';

// Share the two four-lens trays in build_feitian.py. The lights sit outside
// the suit subtree so hiding the visor for first-person view keeps the beam.
export function helmetLight(actor) {
  const helmet = actor.suit.getObjectByName('EVA_HELMET');
  const rig = new Group();
  rig.name = 'EvaHelmetLight';
  rig.matrixAutoUpdate = false;
  rig.visible = false;
  actor.metres.add(rig);
  const lenses = new InstancedMesh(
    new SphereGeometry(0.0104, 12, 8),
    new MeshBasicMaterial({ color: 0xe6f6ff, toneMapped: false }),
    8
  );
  rig.add(lenses);
  let index = 0;
  for (const side of [-1, 1]) {
    const x = side * 0.196;
    for (let i = 0; i < 4; i++)
      lenses.setMatrixAt(
        index++,
        new Matrix4().makeScale(1, 1, 0.65).setPosition(x, 0.147 + i * 0.032, 0.131)
      );
    const beam = new SpotLight(0xe6f6ff, 3.2 * units ** 2, 12 * units, 0.53, 0.64, 2);
    beam.position.set(x, 0.195, 0.139);
    beam.target.position.set(0, 0.195, 4);
    rig.add(beam, beam.target);
  }
  return {
    update(enabled) {
      rig.visible = !!(enabled && helmet);
      if (!rig.visible) return;
      helmet.updateWorldMatrix(true, false);
      rig.matrix.copy(actor.metres.matrixWorld).invert().multiply(helmet.matrixWorld);
      rig.matrixWorldNeedsUpdate = true;
      lenses.visible = actor.suit.visible;
    },
    dispose() {
      rig.removeFromParent();
      for (const child of rig.children) if (child.isLight) child.dispose();
      lenses.geometry.dispose();
      lenses.material.dispose();
      lenses.dispose();
    },
  };
}
