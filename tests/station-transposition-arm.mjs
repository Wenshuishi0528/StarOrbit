import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describeAssembly, placementMatrices } from '../src/assembly.js';
import { createArmRelocation } from '../src/station-transposition-arm.js';
import { relativeFrame, frameError } from '../src/station-arm-kinematics.js';

const model = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  model.buffer.slice(model.byteOffset, model.byteOffset + model.byteLength),
  ''
);
const meta = JSON.parse(await readFile(new URL('../assets/model.json', import.meta.url)));
for (const type of ['WT', 'MT']) {
  const parent = new Group(),
    core = scene.getObjectByName('module_TH').clone(true),
    lab = scene.getObjectByName('module_' + type).clone(true);
  const fixed = new Group(),
    blocker = new Mesh(new BoxGeometry(3, 3, 3), new MeshBasicMaterial());
  blocker.name = 'TranspositionTestObstacle';
  fixed.add(blocker);
  blocker.position.set(500, 500, 500);
  parent.add(core, lab, fixed);
  parent.position.set(2, 5, -3);
  parent.rotation.set(0.1, 0.2, -0.3);
  core.position.set(0, 0, 0);
  core.quaternion.identity();
  core.scale.setScalar(1);
  function placement(port) {
    const state = placementMatrices(meta, describeAssembly({ [port]: type }));
    return state.get('TH').clone().invert().multiply(state.get(port));
  }
  const startMatrix = placement('TH_FORWARD'),
    endMatrix = placement(type === 'WT' ? 'TH_WENTIAN' : 'TH_MENGTIAN');
  startMatrix.decompose(lab.position, lab.quaternion, lab.scale);
  parent.updateMatrixWorld(true);
  const arm = createArmRelocation(core, lab, { type, startMatrix, endMatrix, obstacles: [fixed] });
  assert(arm.berth?.userData.missionOnly);
  const face = lab.getObjectByName('CSS_SITE_' + type + '_FORE'),
    wrist = core.getObjectByName('ARM_TH_TIP'),
    shoulder = core.getObjectByName('ARM_TH_BASE_TIP');
  let swept = false;
  for (const p of ['capture', 'unlock', 'transfer', 'dock', 'release']) {
    for (let i = 0; i <= 40; i++) {
      const result = arm.frame(p, i / 40);
      assert(result.ok, [type, p, i, result.reason, result.blocker].join(' '));
      assert(frameError(relativeFrame(parent, arm.berth), relativeFrame(parent, shoulder)).aligned);
      const labPose = relativeFrame(parent, lab);
      if (p === 'capture') assert(frameError(labPose, startMatrix).aligned);
      if (p === 'release') assert(frameError(labPose, endMatrix).aligned);
      if (result.captured) {
        const delta = frameError(relativeFrame(parent, wrist), relativeFrame(parent, face));
        assert(delta.metres < 0.001 && delta.degrees < 0.1, JSON.stringify(delta));
      }
      if (p === 'transfer' && i === 20) {
        assert(
          frameError(labPose, startMatrix).metres > 0.5 &&
            frameError(labPose, endMatrix).metres > 0.5
        );
        const mid = core.getObjectByName('ARM_TH_J3').getWorldPosition(new Vector3());
        mid.lerp(core.getObjectByName('ARM_TH_J4').getWorldPosition(new Vector3()), 0.5);
        blocker.position.copy(fixed.worldToLocal(mid));
        parent.updateMatrixWorld(true);
        const held = arm.frame(p, 0.75);
        assert.equal(held.ok, false);
        assert.equal(held.blocker, blocker.name);
        assert(frameError(labPose, relativeFrame(parent, lab)).aligned);
        blocker.position.set(500, 500, 500);
        parent.updateMatrixWorld(true);
        swept = true;
      }
    }
  }
  assert(swept);
  assert(arm.frame('capture', 0).ok);
  assert(frameError(startMatrix, relativeFrame(parent, lab)).aligned);
  arm.dispose();
  assert(!core.getObjectByName('MissionArmNodeBerth'));
  blocker.geometry.dispose();
  blocker.material.dispose();
}
console.log(
  'Wentian and Mengtian completed seven-joint capture, rigid transfer, collision stop, side docking and release.'
);
