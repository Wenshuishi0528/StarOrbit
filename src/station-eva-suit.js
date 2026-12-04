import {
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector2,
  Vector3,
} from 'three';
import { EVA_JETS, evaPodCenter } from './station-eva-rcs.js';

const up = new Vector3(0, 1, 0);

function plumeGeometry() {
  // A short white core becomes an expanding, translucent cone. RGBA
  // vertex colours give an axial fade without textures or billboards.
  const geometry = new LatheGeometry(
    [
      [0, 0],
      [0.015, 0],
      [0.026, 0.12],
      [0.048, 0.52],
      [0.077, 1],
    ].map(([r, y]) => new Vector2(r, y)),
    20
  );
  const positions = geometry.attributes.position,
    rgba = [];
  const core = new Color(0xedffff),
    tail = new Color(0x59b8ff);
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i);
    const tint = core.clone().lerp(tail, Math.min(1, 3 * y));
    rgba.push(tint.r, tint.g, tint.b, 0.92 * (1 - y) ** 2.8);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(rgba, 4));
  return geometry;
}

// The editable suit and four nozzle blocks come from build_feitian.py.
// The markers on the aperture rims are checked against EVA_JETS in the
// scene tests. Only the extendible rails and active gas plumes move here.
export function dressEvaSuit(suit) {
  const pods = [-1, 1].map((side) => {
    const hand = side > 0 ? 'L' : 'R';
    const arm = suit.getObjectByName('EVA_RAIL_' + hand);
    const pod = suit.getObjectByName('EVA_PACK_' + hand);
    return { side, arm, pod, length: pod.position.distanceTo(arm.position) };
  });
  const plumes = new InstancedMesh(
    plumeGeometry(),
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: DoubleSide,
      forceSinglePass: true,
    }),
    EVA_JETS.length
  );
  plumes.name = 'EVA_RCS_PLUMES';
  plumes.count = 0;
  plumes.frustumCulled = false;
  suit.add(plumes);
  const orientation = EVA_JETS.map((jet) => new Quaternion().setFromUnitVectors(up, jet.exhaust));
  const direction = new Vector3(),
    scale = new Vector3(),
    matrix = new Matrix4();
  return {
    update(s) {
      for (const { side, arm, pod, length } of pods) {
        evaPodCenter(side, s.backpack, pod.position);
        direction.subVectors(pod.position, arm.position);
        arm.scale.y = direction.length() / length;
        arm.quaternion.setFromUnitVectors(up, direction.normalize());
      }
      plumes.count = 0;
      if (s.rcs && s.backpack >= 1 && s.mode !== 'on-foot') {
        for (let i = 0; i < EVA_JETS.length; i++) {
          const level = s.jets?.[i];
          if (!(level > 0.0001)) continue;
          scale.set(1, 1.12 * Math.sqrt(level), 1);
          matrix.compose(EVA_JETS[i].origin, orientation[i], scale);
          plumes.setMatrixAt(plumes.count++, matrix);
        }
      }
      plumes.visible = plumes.count > 0;
      if (plumes.visible) plumes.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      plumes.geometry.dispose();
      plumes.material.dispose();
      plumes.dispose();
    },
  };
}
