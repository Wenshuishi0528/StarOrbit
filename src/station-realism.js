import { installLettering } from './station-lettering.js';
import { meshBoundsTree } from './mesh-bounds-tree.js';
import { Matrix4, Vector3 } from 'three';
import { realDockReach } from './station-port-profile.js';
import { stationFinishes } from './station-surface-materials.js';
import { createRealDock } from './station-real-docks.js';
import { buildHullDetails } from './station-real-hulls.js';
import { installRealWings } from './station-real-wings.js';

// The original two-joint relocation mechanism spans the gap left for a
// print insert. Keep the cone mount and both pivots, and solve a fixed
// arm length for the two closer hard-dock positions. The wrist pivot must
// lie on the perpendicular bisector of the two shoulder positions.
function calibrateRelocation(model, meta) {
  const poses = [];
  const configure = (o, change) => {
    o.updateMatrix();
    const from = o.matrix.clone();
    change(o);
    o.updateMatrix();
    const to = o.matrix.clone();
    o.userData.relocationPose = poses.push([from, to]) - 1;
    from.decompose(o.position, o.quaternion, o.scale);
    o.updateMatrix();
  };
  for (const type of ['WT', 'MT']) {
    const get = (suffix) => model.getObjectByName('RELOC_' + type + '_' + suffix);
    const socket = get('CORE_SOCKET'),
      mount = get('SHOULDER_MOUNT'),
      wrist = get('WRIST_JOINT');
    if (!socket || !mount || !wrist) continue;
    const side = type === 'WT' ? 1 : -1;
    const contact = realDockReach('TH', 'TH_FORWARD') + realDockReach(type);
    const x =
      -meta.modules.TH.ports.TH_FORWARD[0][3] +
      contact -
      meta.modules[type].ports[type + '_INBOARD'][0][3] +
      mount.position.x;
    const y = Math.abs(mount.position.y);
    // Coordinates of the extended wrist axis in the authored core frame.
    const a = 4,
      b = 88 / 15;
    const angle = Math.atan2(b, a) - Math.atan2(x + y, x - y);
    const centre = new Vector3(-a, b, 0).applyMatrix4(new Matrix4().makeRotationZ(angle));
    const length = Math.hypot(x + centre.x, centre.y - y);
    configure(socket, (o) => o.applyMatrix4(new Matrix4().makeRotationZ(side * angle)));
    configure(get('SHOULDER_JOINT'), (o) => {
      o.rotation.z += side * 0.23;
    });
    configure(get('SWING_ARM'), (o) => {
      o.scale.x *= length / wrist.position.x;
    });
    configure(wrist, (o) => {
      o.position.x = length;
    });
  }
  return poses;
}

// Instances cloned by the simulator share geometries and materials. Store only
// an integer in cloneable userData, never a second copy of a texture or mesh.
export function createStationAppearance(model, meta) {
  const { kit, finish, projection } = stationFinishes();
  const poses = calibrateRelocation(model, meta);
  const originals = [],
    pairs = [],
    hidden = new Map();
  model.traverse((o) => {
    if (o.isMesh) originals.push(o);
  });
  for (const [type, spec] of Object.entries(meta.modules)) {
    const root = model.getObjectByName('module_' + type);
    const detail = buildHullDetails(root, type, kit);
    detail.userData.realOnly = true;
    root.add(detail);
    installLettering(root, type);
    for (const [port, frame] of Object.entries(spec.ports)) {
      root.getObjectByName('UD_CAP_' + port).traverse((o) => {
        if (o.isMesh) o.userData.printOnly = true;
      });
      const dock = createRealDock(type, port, kit);
      dock.applyMatrix4(new Matrix4().set(...frame.flat()));
      dock.userData.realOnly = true;
      dock.userData.realPort = port;
      root.add(dock);
    }
  }
  installRealWings(model, kit);
  model.traverse((root) => {
    if (!root.userData.realOnly) return;
    // Use the original coarse meshes for the physical tests in either mode.
    root.traverse((o) => {
      o.userData.stationDetail = true;
      o.userData.solarDisplay = true;
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
    });
  });
  for (const mesh of originals) {
    const print = mesh.material;
    if (print.name === 'UD01_structural_seat') mesh.userData.printOnly = true;
    let real = print;
    if (mesh.userData.printOnly) {
      if (!hidden.has(print)) {
        const proxy = print.clone();
        proxy.visible = false;
        hidden.set(print, proxy);
      }
      real = hidden.get(print);
    } else if (!Array.isArray(print)) real = finish(mesh);
    if (projection.has(mesh.geometry)) {
      // Tracking continues across a style switch, before the next rebuild.
      mesh.geometry.computeBoundingBox();
      projection.get(mesh.geometry).computeBoundingBox();
    }
    if (real !== print)
      mesh.userData.finishIndex =
        pairs.push({
          materials: [print, real],
          geometries: [mesh.geometry, projection.get(mesh.geometry) ?? mesh.geometry],
        }) - 1;
  }
  function set(root, realistic) {
    root.traverse((o) => {
      if (o.name.startsWith('module_') || 'orbital' in o.userData) o.userData.orbital = realistic;
      const pose = poses[o.userData.relocationPose];
      if (pose) pose[Number(realistic)].decompose(o.position, o.quaternion, o.scale);
      if (o.userData.realOnly) o.visible = realistic;
      const pair = pairs[o.userData.finishIndex];
      // Leave temporary materials owned by the EVA and lamp controllers alone.
      if (pair?.materials.includes(o.material)) {
        o.material = pair.materials[Number(realistic)];
        if (pair.geometries.includes(o.geometry)) {
          const next = pair.geometries[Number(realistic)];
          if (next !== o.geometry && o.geometry.boundsTree) meshBoundsTree(next);
          o.geometry = next;
        }
      }
    });
  }
  set(model, true);
  return { set };
}
