import { Matrix4, Quaternion, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';

const z = new Vector3(0, 0, 1);
const position = (matrix) => new Vector3().setFromMatrixPosition(matrix);
const yaw = (matrix) => Math.atan2(matrix.elements[1], matrix.elements[0]);
const nearest = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const ease = (t) => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;
const pointAngle = (v) => Math.atan2(v.y, v.x);
const relative = (from, to) => {
  from.updateWorldMatrix(true, false);
  to.updateWorldMatrix(true, false);
  return from.matrixWorld.clone().invert().multiply(to.matrixWorld);
};
function assign(object, matrix) {
  matrix.decompose(object.position, object.quaternion, object.scale);
  object.updateMatrix();
}

/** Two parallel rotary joints carry one rigid beam. During capture/retreat the
 * lab is docked; in flight the stationary socket determines the wrist pose,
 * and the two joint angles determine the lab pose. All distances use V28 units. */
export function createDedicatedRelocation(coreGroup, labGroup, { type, startMatrix, endMatrix }) {
  const find = (group, suffix) => group.getObjectByName('RELOC_' + type + '_' + suffix);
  const socket = find(coreGroup, 'CORE_SOCKET'),
    mount = find(labGroup, 'SHOULDER_MOUNT');
  const shoulder = find(labGroup, 'SHOULDER_JOINT'),
    wrist = find(labGroup, 'WRIST_JOINT');
  const rod = find(labGroup, 'CAPTURE_ROD'),
    tip = find(labGroup, 'CAPTURE_DATUM');
  if (![socket, mount, shoulder, wrist, rod, tip].every(Boolean))
    return { frame: () => ({ ok: false, reason: 'relocation-hardware-missing' }) };
  const stow = [shoulder.rotation.z, wrist.rotation.z],
    retracted = rod.position.clone();
  rod.position.set(0, 0, 0);
  const mating = relative(coreGroup, socket);
  // Remove the deployed head's constant transform to obtain the real fixed
  // wrist pivot and its rotation from the actual cone surface datum.
  const fixedWrist = mating.clone().multiply(relative(wrist, tip).invert());
  rod.position.copy(retracted);
  const centre = position(fixedWrist),
    headYaw = yaw(fixedWrist);
  const base = position(relative(labGroup, mount)),
    beam = wrist.position.length();
  const layout = (matrix) => {
    const v = base.clone().applyMatrix4(matrix).sub(centre);
    return { theta: pointAngle(v), heading: yaw(matrix), radius: v.length() };
  };
  const a = layout(startMatrix),
    b = layout(endMatrix);
  if ([a, b].some((p) => Math.abs(p.radius - beam) > 0.025))
    return { frame: () => ({ ok: false, reason: 'relocation-port-geometry' }) };
  const turn = nearest(b.theta - a.theta),
    sweep = nearest(b.heading - a.heading);
  const angles = (theta, heading) => [
    nearest(theta + Math.PI - heading),
    nearest(headYaw - theta - Math.PI),
  ];
  const initial = angles(a.theta, a.heading),
    final = angles(b.theta, b.heading);
  const rotation = new Quaternion(),
    unit = new Vector3(1, 1, 1);
  const startLab = labGroup.matrix.clone();

  function frame(phase, progress) {
    const t = ease(Math.min(1, Math.max(0, Number(progress) || 0)));
    let matrix,
      joints,
      stroke = 0;
    if (phase === 'capture' || phase === 'release') {
      const opening = phase === 'capture',
        h = opening ? t : 1 - t;
      matrix = (opening ? startMatrix : endMatrix).clone();
      const m = opening ? initial : final,
        swing = ease(Math.min(1, h / 0.78));
      joints = m.map((target, i) => stow[i] + nearest(target - stow[i]) * swing);
      stroke = 1 - ease(Math.max(0, (h - 0.78) / 0.22));
    } else {
      // Use a short initial and final wrist arc for interface separation and
      // seating. Interior samples retain constant beam length and tip pose.
      const stations = {
        unlock: [0, 0.035, 0, 0.105],
        transfer: [0.035, 0.965, 0.105, 0.895],
        dock: [0.965, 1, 0.895, 1],
      };
      const slice = stations[phase];
      if (!slice) return { ok: false, reason: 'relocation-phase' };
      const theta = a.theta + turn * mix(slice[0], slice[1], t);
      const heading = a.heading + sweep * mix(slice[2], slice[3], t);
      const worldShoulder = new Vector3(Math.cos(theta) * beam, Math.sin(theta) * beam, 0).add(
        centre
      );
      rotation.setFromAxisAngle(z, heading);
      const origin = worldShoulder.sub(base.clone().applyQuaternion(rotation));
      matrix = new Matrix4().compose(origin, rotation, unit);
      if (phase === 'unlock' && t === 0) matrix.copy(startMatrix);
      if (phase === 'dock' && t === 1) matrix.copy(endMatrix);
      joints = angles(theta, heading);
    }
    const local = labToParent(matrix);
    assign(labGroup, local);
    shoulder.rotation.z = joints[0];
    wrist.rotation.z = joints[1];
    rod.position.copy(retracted).multiplyScalar(stroke);
    const actual = relative(coreGroup, tip);
    const metres = position(actual).distanceTo(position(mating)) / VIEW_UNITS_PER_METRE;
    const degrees =
      (new Quaternion()
        .setFromRotationMatrix(actual)
        .normalize()
        .angleTo(new Quaternion().setFromRotationMatrix(mating).normalize()) *
        180) /
      Math.PI;
    return {
      ok: true,
      metres,
      degrees,
      labMatrix: matrix,
      shoulderDegrees: (joints[0] * 180) / Math.PI,
      wristDegrees: (joints[1] * 180) / Math.PI,
    };
  }
  function labToParent(matrix) {
    coreGroup.updateWorldMatrix(true, false);
    if (!labGroup.parent) return coreGroup.matrixWorld.clone().multiply(matrix);
    labGroup.parent.updateWorldMatrix(true, false);
    return labGroup.parent.matrixWorld
      .clone()
      .invert()
      .multiply(coreGroup.matrixWorld)
      .multiply(matrix);
  }
  return {
    frame,
    dispose() {
      shoulder.rotation.z = stow[0];
      wrist.rotation.z = stow[1];
      rod.position.copy(retracted);
      assign(labGroup, startLab);
    },
  };
}
