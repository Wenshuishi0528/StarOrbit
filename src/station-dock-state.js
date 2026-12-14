import {
  realDockReach,
  extendedRing,
  seatedRing,
  strutBase,
  upperPin,
} from './station-port-profile.js';
import { Vector3 } from 'three';

// Work in the assembly's frame, including its drawing-units/metre scale.
// Never mask the fixed outer jacket. The two guide rings meet before
// the flanges do, so the active ring follows the passive ring on pull-in.
// Comparing actual planes also covers separation and lab transposition.
export function bindDockFaces(modules, graph) {
  const ports = [],
    pairs = [];
  for (const { id, type } of graph.instances) {
    const module = modules.get(id);
    if (!module) continue;
    for (const dock of module.children) {
      const key = dock.userData.realPort;
      if (!key) continue;
      const depth = realDockReach(type, key);
      ports.push({
        id,
        key,
        dock,
        ring: dock.getObjectByName('Capture_ring'),
        stays: dock.getObjectByName('Capture_struts'),
        depth,
        face: dock.children.find((o) => o.userData.freeFace),
        position: new Vector3(),
        axis: new Vector3(),
      });
    }
  }
  for (const item of graph.instances) {
    if (!item.parentId) continue;
    const receiver = ports.find(
      (p) => p.id === item.id && (item.type !== 'TH' || p.key === 'TH_AFT')
    );
    if (!receiver) continue;
    for (const host of ports) {
      if (host.id === item.parentId) pairs.push([host, receiver]);
    }
  }
  const delta = new Vector3();
  function sync() {
    for (const p of ports) {
      p.dock.updateWorldMatrix(true, false);
      const matrix = p.dock.matrixWorld;
      p.position.set(0, 0, p.depth).applyMatrix4(matrix);
      p.axis.setFromMatrixColumn(matrix, 2);
      p.unit = p.axis.length();
      p.pull = 0;
      p.axis.normalize();
      p.face.visible = true;
    }
    for (const [a, b] of pairs) {
      if (a.axis.dot(b.axis) >= -0.999 || !a.unit) continue;
      delta.subVectors(b.position, a.position).divideScalar(a.unit);
      const gap = delta.dot(a.axis);
      if (delta.lengthSq() < 0.04 ** 2) {
        a.face.visible = b.face.visible = false;
      } else if (b.ring && gap >= 0 && delta.addScaledVector(a.axis, -gap).lengthSq() < 0.24 ** 2) {
        b.pull = Math.max(b.pull, extendedRing + seatedRing - gap);
      }
    }
    for (const p of ports) {
      if (!p.ring || p.ring.position.z === -p.pull) continue;
      // Keep the ring and all three guides rigid. Only the length along
      // the approach axis of the batched six stays changes, about their feet.
      p.ring.position.z = -p.pull;
      p.stays.scale.z = 1 - p.pull / (extendedRing - upperPin - strutBase);
      p.stays.position.z = strutBase * (1 - p.stays.scale.z);
    }
  }
  sync();
  return sync;
}
