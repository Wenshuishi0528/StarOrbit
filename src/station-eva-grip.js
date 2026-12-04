import {
  Vector3,
  Quaternion,
  Group,
  Mesh,
  CylinderGeometry,
  MeshStandardMaterial,
  MathUtils,
} from 'three';

// Tianhe's flared guard centreline measured at z=0 in hatch coordinates.
// Other hatch meshes lack a matching pair: fit two short training handholds.
export function hatchGrip(actor, type, frame) {
  const native = type === 'TH';
  const x = native ? 0.666 : 0.55,
    y = native ? 0.374 : 0.24;
  const height = y - 1.11;
  const rails = new Group(),
    material = new MeshStandardMaterial({ color: 0xd7bb75 });
  const bones = [];
  const local = (o) => actor.suit.worldToLocal(o.getWorldPosition(new Vector3()));
  for (const side of [-1, 1]) {
    const s = side * x;
    if (!native) {
      const bar = (length, h, z, across) => {
        const m = new Mesh(new CylinderGeometry(0.022, 0.022, length, 20), material);
        m.position.set(s, h, z);
        if (across) m.rotation.x = Math.PI / 2;
        rails.add(m);
      };
      bar(0.38, y, 0, true);
      for (const end of [-0.17, 0.17]) bar(y + 0.12, (y - 0.12) / 2, end, false);
    }
    const [a, b, c] = ['SHOULDER', 'ELBOW', 'HAND'].map((k) =>
      actor.suit.getObjectByName('EVA_' + k + '_' + (side > 0 ? 'L' : 'R'))
    );
    const root = local(a);
    const wrist = new Vector3(s, y - height + 0.105, -0.023);
    const delta = wrist.clone().sub(root),
      d = delta.length(),
      axis = delta.normalize();
    const l = b.position.length(),
      r = c.position.length();
    const along = (l * l - r * r + d * d) / (2 * d);
    const bend = new Vector3(0, 0.3, -1).projectOnPlane(axis).normalize();
    const upper = axis
      .clone()
      .multiplyScalar(along)
      .addScaledVector(bend, Math.sqrt(Math.max(0, l * l - along * along)));
    const lower = wrist.clone().sub(root).sub(upper);
    const q1 = new Quaternion().setFromUnitVectors(
      b.position.clone().normalize(),
      upper.normalize()
    );
    const q2 = new Quaternion().setFromUnitVectors(
      c.position.clone().normalize(),
      lower.normalize()
    );
    bones.push([a, q1], [b, q1.clone().invert().multiply(q2)], [c, q2.clone().invert()]);
  }
  rails.applyMatrix4(frame);
  actor.metres.add(rails);
  const inverse = frame.clone().invert();
  const saved = new Map();
  function restore() {
    for (const [node, q] of saved) node.quaternion.copy(q);
    saved.clear();
  }
  return {
    height,
    restore,
    pose(status) {
      if (!['exiting', 'holding', 'entering'].includes(status.mode) && !status.climb?.to.hatch)
        return;
      const dy = status.position.clone().applyMatrix4(inverse).y - height;
      const weight = 1 - MathUtils.smoothstep(Math.abs(dy), 0, 0.19);
      if (!weight) return;
      for (const [node, target] of bones) {
        saved.set(node, node.quaternion.clone());
        node.quaternion.slerp(target, weight);
      }
    },
    dispose() {
      restore();
      rails.removeFromParent();
      for (const m of rails.children) m.geometry.dispose();
      material.dispose();
    },
  };
}
