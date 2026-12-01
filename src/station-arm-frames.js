import { Matrix4, Quaternion, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';

// GB/T 42042—2022 tables 5 and 9. The port-to-tail axis in each imported
// module points along local +X. The launch seat stays on the hull after walking.
export function armInstallationFrame(rig) {
  if (!rig || !['TH', 'WT'].includes(rig.type)) return null;
  const seat = rig.root.getObjectByName('ARM_' + rig.type + '_HOME_BASE');
  if (!seat) return null;
  seat.updateWorldMatrix(true, false);
  const y = new Vector3(rig.type === 'TH' ? -1 : 1, 0, 0).transformDirection(rig.group.matrixWorld);
  const z = new Vector3(0, 0, 1).transformDirection(seat.matrixWorld);
  const x = new Vector3().crossVectors(y, z);
  if (x.lengthSq() < 1e-10) return null;
  x.normalize();
  y.crossVectors(z, x).normalize();
  return new Matrix4()
    .makeBasis(x, y, z)
    .setPosition(new Vector3().setFromMatrixPosition(seat.matrixWorld));
}

export function armReferenceBasis(rig) {
  const frame = armInstallationFrame(rig);
  return frame && new Quaternion().setFromRotationMatrix(frame);
}

// Table 15. In the model the mating plane's +Z is the withdrawal direction.
// Both the active outward axis and the passive inward axis point along its -Z
// when docked. The offset camera/target sets the roll about this axis.
function captureAxes(face, landmark, smallSocket) {
  if (!face || !landmark) return null;
  const origin = face.getWorldPosition(new Vector3());
  const x = new Vector3(0, 0, -1).transformDirection(face.matrixWorld);
  const z = landmark.getWorldPosition(new Vector3()).sub(origin);
  z.addScaledVector(x, -z.dot(x));
  if (z.lengthSq() < 1e-10) return null;
  z.normalize();
  const y = new Vector3().crossVectors(z, x);
  if (smallSocket) {
    // Type 503 origin is 0.5 mm from the face centre in the negative X direction.
    const unit = face.getWorldScale(new Vector3()).z * VIEW_UNITS_PER_METRE;
    origin.addScaledVector(x, -0.0005 * unit);
  }
  return new Matrix4().makeBasis(x, y, z).setPosition(origin);
}

export function armCaptureFrame(tool) {
  return captureAxes(tool?.tip, tool?.wrist, false);
}

export function armAdapterFrame(site) {
  const face = site?.object;
  if (!face || !['large', 'small'].includes(site.family)) return null;
  let target = null;
  face.traverse((node) => {
    if (!target && node.name.endsWith('_TARGET')) target = node;
  });
  return captureAxes(face, target, site.family === 'small');
}

export function armCoordinatesMetres(frame, pointWorld, sceneScale = 1) {
  return pointWorld
    .clone()
    .applyMatrix4(frame.clone().invert())
    .divideScalar(VIEW_UNITS_PER_METRE * sceneScale);
}
