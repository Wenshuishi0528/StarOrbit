import { Group, MathUtils, Quaternion, Vector3 } from 'three';

const x = new Vector3(1, 0, 0);
const y = new Vector3(0, 1, 0);
const z = new Vector3(0, 0, 1);
const radians = MathUtils.degToRad;

// Shenzhou-16 fly-around, 30 October 2023. The two bright parallel booms
// belong to one folded large manipulator. Its projected centreline runs
// outwards along Wentian, tilted towards -Y in the overhead photograph.
// This pose is a visual fit to the image. Actual joint telemetry is unknown.
export function flybyArm(wentian, tianhe) {
  const assembly = new Group();
  assembly.name = 'Wentian · large arm in fly-around pose';
  assembly.userData.realOnly = true;

  // Reuse the large-arm fixture already fitted to the same cylindrical
  // surface. The source occurrence stays on the underside for the simulator.
  const socket = wentian.getObjectByName('CSS_SITE_WT_FORE').clone(true);
  const arm = tianhe.getObjectByName('ARM_TH_MOBILE').clone(true);
  arm.visible = true;
  // Seat the saddle on the first panel between the rail and cable run.
  const radius = Math.hypot(socket.position.y, socket.position.z);
  socket.quaternion.setFromAxisAngle(x, radians(-12.6));
  socket.position.copy(z).applyQuaternion(socket.quaternion).multiplyScalar(radius);
  socket.position.x = 12.1;
  socket.updateMatrix();

  // Solve the three wrist rotations against the socket normal. This keeps
  // the entire original chain rigid, including the elbow offset, cameras,
  // end mechanisms and both 4.39 m boom meshes.
  const boom = new Quaternion().setFromAxisAngle(z, radians(-6.65)).multiply(socket.quaternion);
  const normal = z
    .clone()
    .applyQuaternion(socket.quaternion)
    .applyQuaternion(boom.clone().invert());
  const joint = (n) => arm.getObjectByName('ARM_TH_J' + n);
  joint(2).quaternion.setFromAxisAngle(x, radians(73));
  joint(3).quaternion.setFromAxisAngle(y, radians(139));
  joint(5).quaternion.setFromAxisAngle(y, Math.atan2(normal.x, normal.z));
  joint(6).quaternion.setFromAxisAngle(x, -Math.asin(normal.y));
  const wrist = boom.clone().multiply(joint(5).quaternion).multiply(joint(6).quaternion);
  joint(7).quaternion.copy(wrist.invert().multiply(socket.quaternion));

  // Align the actual tool datum with the receiving face in Wentian space.
  // Work on detached clones so assembly placement cannot leak into this fit.
  arm.updateWorldMatrix(true, true);
  const tip = arm.getObjectByName('ARM_TH_TIP');
  arm.applyMatrix4(socket.matrix.clone().multiply(tip.matrixWorld.clone().invert()));
  // Give the display copy unique names in the combined GLB.
  for (const item of [socket, arm]) {
    item.traverse((node) => {
      node.name = 'Flyby_' + node.name;
    });
    assembly.add(item);
  }
  return assembly;
}
