import { Group, Matrix4, Vector3 } from 'three';
import { buildCameraPayload, buildFixture } from './station-arm-hardware.js';
import { createArmKinematics } from './station-arm-kinematics.js';

// The brackets are bolted to the native module. Build their frames from the
// rest chain even if the operator first enables the course after a base swap.
export function createTrainingCourse(rig, registerPart) {
  const { root, group, terminal, type } = rig;
  const kin = createArmKinematics(rig),
    kit = new Group(),
    toolProxy = new Group();
  kit.name = 'StationArmExercise';
  toolProxy.name = 'StationArmHiddenTool';
  const fixtures = {},
    targets = {},
    parts = [],
    framePoints = [],
    hull = [];
  function collect(node) {
    if (
      node.userData.stationDetail ||
      node === root ||
      /^ARM_(TH|WT)$|^pitch_|^roll_/.test(node.name)
    )
      return;
    if (node.isMesh) hull.push(node);
    for (const child of node.children) collect(child);
  }
  collect(group);
  const payload = buildCameraPayload(
    terminal || (rig.passive ? { source: rig.passive, stroke: 0 } : null)
  );
  const identity = new Matrix4();
  let shown = false;
  function copyMatrix(node, m) {
    m.decompose(node.position, node.quaternion, node.scale);
    node.updateMatrix();
  }
  function sync() {
    root.updateWorldMatrix(true, false);
    if (!shown) {
      copyMatrix(kit, root.matrixWorld);
      rig.tip.updateWorldMatrix(true, false);
      copyMatrix(toolProxy, rig.tip.matrixWorld);
      toolProxy.updateWorldMatrix(false, true);
    }
    kit.updateWorldMatrix(shown, true);
  }
  function setVisible(value) {
    shown = value;
    if (value) {
      root.add(kit);
      copyMatrix(kit, identity);
    } else kit.removeFromParent();
    sync();
  }
  sync();
  for (const key of ['rack', 'A', 'B']) {
    const frame = new Group();
    frame.name = 'StationArmFixture_' + key;
    frame.userData.interfaceFamily = type === 'TH' ? 'large' : 'small';
    kit.add(frame);
    copyMatrix(frame, rig.nativeMobile.clone().multiply(kin.forward(rig.poses[key])));
    frame.updateWorldMatrix(true, false);
    targets[key] = buildFixture(frame, hull, key, payload);
    fixtures[key] = frame;
    frame.traverse((n) => {
      if (n.isMesh) {
        n.name ||= 'StationArmFixture_' + type + '_' + key;
        registerPart(n, frame);
        parts.push(n);
      }
    });
  }
  const zero = Array(7).fill(0),
    poses = rig.poses,
    route = [
      zero,
      ...(poses.clear ? [poses.clear] : []),
      poses.transit,
      poses.rack,
      poses.transit,
      poses.A,
      poses.transit,
      poses.B,
    ];
  for (let i = 1; i < route.length; i++)
    for (let s = 0; s <= 4; s++) {
      const q = route[i].map((v, j) => route[i - 1][j] + ((v - route[i - 1][j]) * s) / 4);
      for (const p of kin.points(q))
        framePoints.push(new Vector3().setFromMatrixPosition(p).applyMatrix4(rig.nativeMobile));
    }
  return {
    kit,
    fixtures,
    targets,
    parts,
    payload,
    framePoints,
    setVisible,
    sync,
    tool() {
      return shown ? rig.tip : toolProxy;
    },
  };
}
