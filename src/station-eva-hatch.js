import {
  Box3,
  CylinderGeometry,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  BoxGeometry,
  Vector3,
} from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';

// The permanent exterior is a printable closed shell. During EVA, open its
// actual door and reveal a short, lined airlock throat through that shell.
export function articulateEvaHatch(site) {
  const { module, door, pose, radius, type } = site,
    units = VIEW_UNITS_PER_METRE;
  module.updateWorldMatrix(true, true);
  const port = module.matrixWorld.clone().multiply(pose),
    portInv = port.clone().invert();
  const r = radius * units;
  let newDoor = null;
  const generated = [];
  if (type === 'SZ') {
    // Each Shenzhou has this orbital-module side hatch in the station mesh.
    // Its original printable rim and shell are one piece. Give this instance
    // a movable shallow door on the same centre and aperture.
    newDoor = new Group();
    module.add(newDoor);
    pose.decompose(newDoor.position, newDoor.quaternion, newDoor.scale);
    const finish = new MeshStandardMaterial({ color: 0xbec9c7, metalness: 0.22, roughness: 0.64 });
    const cap = new Mesh(new SphereGeometry(1, 40, 18), finish);
    cap.name = 'SZ_EVA_DOOR';
    cap.scale.set(r, 0.16, r);
    cap.position.y = 0.25;
    const handle = new Mesh(new BoxGeometry(0.31, 0.19, 1.04), finish);
    handle.position.set(r * 0.43, 0.49, 0);
    newDoor.add(cap, handle);
    newDoor.updateWorldMatrix(true, true);
    generated.push(cap.geometry, handle.geometry, finish);
  }
  const movers = newDoor
    ? [newDoor]
    : [door, module.getObjectByName(site.handleName)].filter(Boolean);
  const mounted = movers.map((mesh) => ({
    mesh,
    rest: mesh.matrix.clone(),
    before: mesh.parent.matrixWorld.clone().invert().multiply(port),
    after: portInv.clone().multiply(mesh.matrixWorld),
  }));
  const lining = new Group();
  lining.name = 'StationEvaAirlockInterior';
  lining.userData.evaRuntime = true;
  module.add(lining);
  pose.decompose(lining.position, lining.quaternion, lining.scale);
  const matte = new MeshStandardMaterial({ color: 0x404c51, roughness: 0.88, side: DoubleSide });
  const throat = new Mesh(
    new CylinderGeometry(r * 0.99, r * 0.97, 1.1 * units, 48, 1, true),
    matte
  );
  throat.position.y = -0.55 * units;
  const floor = new Mesh(new CylinderGeometry(r * 0.97, r * 0.97, 0.04 * units, 48), matte);
  floor.position.y = -1.1 * units;
  lining.add(throat, floor);
  lining.visible = false;
  const modified = [];
  const openingBounds = new Box3(
    new Vector3(-r, -0.68 * units, -r),
    new Vector3(r, 0.12 * units, r)
  );
  module.traverse((mesh) => {
    if (
      !mesh.isMesh ||
      movers.includes(mesh) ||
      mesh.userData.movingHatchDetail ||
      mesh.parent === newDoor ||
      mesh === floor ||
      mesh === throat ||
      mesh.name.includes('FLARED_GUARD')
    )
      return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const local = portInv.clone().multiply(mesh.matrixWorld);
    if (!mesh.geometry.boundingBox.clone().applyMatrix4(local).intersectsBox(openingBounds)) return;
    const original = mesh.material;
    function aperture(base) {
      const copy = base.clone();
      copy.onBeforeCompile = (s) => {
        base.onBeforeCompile?.(s);
        s.uniforms.evaPort = { value: local };
        s.uniforms.evaRadius = { value: r };
        s.vertexShader =
          'uniform mat4 evaPort; varying vec3 vEvaPort;\n' +
          s.vertexShader.replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\n vEvaPort=(evaPort*vec4(position,1.0)).xyz;'
          );
        s.fragmentShader =
          'uniform float evaRadius; varying vec3 vEvaPort;\n' +
          s.fragmentShader.replace(
            '#include <clipping_planes_fragment>',
            '#include <clipping_planes_fragment>\n if(length(vEvaPort.xz)<evaRadius && vEvaPort.y> -3.5 && vEvaPort.y<0.65) discard;'
          );
      };
      copy.customProgramCacheKey = () => base.customProgramCacheKey() + '-eva-airlock';
      return copy;
    }
    const open = Array.isArray(original) ? original.map(aperture) : aperture(original);
    modified.push({ mesh, original, open });
  });
  // Hatch-local +Y points into space. A negative swing from the -X
  // rim takes the leaf into the airlock, as shown by the Tianhe and
  // Wentian onboard views. Hinge azimuth and station stops are estimates.
  // Shenzhou uses the documented Shenzhou VII inward 100-degree stop.
  const openAngle = type === 'SZ' ? (100 * Math.PI) / 180 : 1.65;
  const swing = new Matrix4(),
    move = new Matrix4(),
    hinge = new Matrix4().makeTranslation(-r, 0, 0),
    undo = hinge.clone().invert();
  let previous = -1;
  function set(amount) {
    amount = Math.max(0, Math.min(1, amount));
    if (previous === amount) return;
    if (previous > 0 !== amount > 0) {
      lining.visible = amount > 0;
      for (const { mesh, original, open } of modified) mesh.material = amount > 0 ? open : original;
    }
    previous = amount;
    swing
      .copy(hinge)
      .multiply(move.makeRotationZ(-openAngle * amount))
      .multiply(undo);
    for (const { mesh, rest, before, after } of mounted) {
      if (amount > 0) move.copy(before).multiply(swing).multiply(after);
      else move.copy(rest);
      move.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.updateMatrix();
    }
  }
  return {
    set,
    dispose() {
      set(0);
      lining.removeFromParent();
      newDoor?.removeFromParent();
      for (const part of generated) part.dispose();
      throat.geometry.dispose();
      floor.geometry.dispose();
      matte.dispose();
      for (const { open } of modified) for (const material of [].concat(open)) material.dispose();
    },
  };
}
