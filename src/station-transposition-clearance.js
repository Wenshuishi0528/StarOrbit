import { Box3, Matrix4, Vector3 } from 'three';
import { meshBoundsTree } from './mesh-bounds-tree.js';

let nextSample = 0;

// Index the rigid meshes once in their own frame. Articulated solar wings
// retain their actual selected pitch and roll throughout the transfer.
function collect(group, reference, skip, host) {
  const result = [];
  reference.updateWorldMatrix(true, true);
  const inverse = reference.matrixWorld.clone().invert();
  function visit(object, collar) {
    if (!object.visible || skip(object)) return;
    // The long plug would overlap the node with the shorter flight joint.
    // Use the actual stationary collar. A retracted capture ring and
    // projecting guide petals do not form part of the rigid pressure shell.
    if (group.userData.orbital) {
      if (
        object.material?.name === 'UD01_structural_seat' ||
        object.name.startsWith('UD_CAP_') ||
        object.userData.freeFace
      )
        return;
      if (object.userData.realPort) collar = 'UD_CAP_' + object.userData.realPort;
    }
    if (object.userData.solarDisplay && !collar) return;
    if (
      /^UD_CAP_(TH_(FORWARD|WENTIAN|MENGTIAN|AFT|LOWER)|(WT|MT)_INBOARD|(SZ|TZ)_FORWARD)$/.test(
        object.name
      )
    )
      collar = object.name;
    if (object.isMesh && object.geometry.attributes.position?.count >= 3) {
      const geometry = object.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const transform = inverse.clone().multiply(object.matrixWorld);
      const box = geometry.boundingBox.clone().applyMatrix4(transform);
      if (!box.isEmpty())
        result.push({
          geometry,
          transform,
          inverse: transform.clone().invert(),
          box,
          centre: box.getCenter(new Vector3()),
          name: object.name,
          instanceId: group.userData.transpositionInstance,
          collar,
          host,
        });
    }
    for (const child of object.children) visit(child, collar);
  }
  visit(group, '');
  return result;
}

function tree(entries) {
  if (!entries.length) return null;
  const box = new Box3(),
    centres = new Box3();
  for (const row of entries) {
    box.union(row.box);
    centres.expandByPoint(row.centre);
  }
  const node = { box, projected: new Box3(), sample: -1 };
  if (entries.length <= 5) return { ...node, entries };
  const span = centres.getSize(new Vector3());
  const axis = span.x >= span.y && span.x >= span.z ? 'x' : span.y >= span.z ? 'y' : 'z';
  entries.sort((a, b) => a.centre[axis] - b.centre[axis]);
  const middle = Math.floor(entries.length / 2);
  return { ...node, left: tree(entries.slice(0, middle)), right: tree(entries.slice(middle)) };
}

export function createRelocationClearance(core, lab, neighbours, { type, method }) {
  const root = core.parent;
  const dedicated = method === 'dedicated';
  const carried = tree(
    collect(lab, lab, (n) => dedicated && n.name === 'RELOC_' + type + '_SHOULDER_JOINT', false)
  );
  const fixed = tree([
    ...collect(
      core,
      root,
      (n) => !dedicated && (n.name === 'ARM_TH_MOBILE' || n.name === 'MissionArmNodeBerth'),
      true
    ),
    ...neighbours.flatMap((group) => collect(group, root, () => false, false)),
  ]);
  const matchingCollars = (moving, other) =>
    other.host &&
    moving.collar === 'UD_CAP_' + type + '_INBOARD' &&
    (other.collar === 'UD_CAP_TH_FORWARD' ||
      other.collar === (type === 'WT' ? 'UD_CAP_TH_WENTIAN' : 'UD_CAP_TH_MENGTIAN'));
  const bodyProbe = makeProbe(carried, fixed, matchingCollars);
  if (!dedicated) return bodyProbe;
  // The shoulder, wrist and capture rod do not stay rigid with the payload.
  // Test each section in its own frame against the fixed station and against
  // the lab body. Only its own bearing and the matched capture socket may mate.
  const prefix = 'RELOC_' + type + '_';
  const joints = ['SHOULDER_JOINT', 'WRIST_JOINT', 'CAPTURE_ROD'].map((key) =>
    lab.getObjectByName(prefix + key)
  );
  if (joints.some((joint) => !joint)) return bodyProbe;
  const labBody = tree(
    collect(lab, lab, (n) => n === joints[0] || n.name === prefix + 'SHOULDER_PEDESTAL', false)
  );
  const parts = joints.map((joint, i) => {
    const moving = tree(collect(joint, joint, (n) => n === joints[i + 1], false));
    return {
      joint,
      station: makeProbe(
        moving,
        fixed,
        (part, other) =>
          other.host &&
          other.name.startsWith(prefix + 'PASSIVE_RECEIVER') &&
          (part.name.startsWith(prefix + 'ACTIVE_PROBE') ||
            part.name.startsWith(prefix + 'WRIST_HOUSING'))
      ),
      lab: makeProbe(moving, labBody, () => false),
    };
  });
  const local = new Matrix4(),
    labInverse = new Matrix4(),
    rootInverse = new Matrix4();
  return (labMatrix) => {
    const body = bodyProbe(labMatrix);
    if (body) return body;
    rootInverse.copy(root.matrixWorld).invert();
    labInverse.copy(lab.matrixWorld).invert();
    for (const part of parts) {
      part.joint.updateWorldMatrix(true, false);
      const hit =
        part.station(local.multiplyMatrices(rootInverse, part.joint.matrixWorld)) ||
        part.lab(local.multiplyMatrices(labInverse, part.joint.matrixWorld));
      if (hit) return hit;
    }
    return null;
  };
}

function makeProbe(carried, fixed, mayMate) {
  let sample = 0;
  let blocker;
  const matrix = new Matrix4(),
    box = new Box3(),
    movingTransform = new Matrix4();
  // The docking rings interpenetrate at their authored mating planes. Only
  // the two matching collar meshes of the active host are mating hardware.

  function visit(a, b) {
    if (a.sample !== sample) {
      a.projected.copy(a.box).applyMatrix4(matrix);
      a.sample = sample;
    }
    if (!a.projected.intersectsBox(b.box)) return false;
    if (!b.entries) return visit(a, b.left) || visit(a, b.right);
    if (!a.entries) return visit(a.left, b) || visit(a.right, b);
    for (const moving of a.entries) {
      box.copy(moving.box).applyMatrix4(matrix);
      for (const other of b.entries) {
        if (!box.intersectsBox(other.box)) continue;
        if (mayMate(moving, other)) continue;
        movingTransform.multiplyMatrices(other.inverse, matrix).multiply(moving.transform);
        if (
          meshBoundsTree(other.geometry).bvhcast(meshBoundsTree(moving.geometry), movingTransform, {
            intersectsTriangles: (a, b) => a.intersectsTriangle(b),
          })
        ) {
          blocker = { meshes: [moving.name, other.name], instanceId: other.instanceId };
          return true;
        }
      }
    }
    return false;
  }
  return (labMatrix) => {
    if (!carried || !fixed) return null;
    sample = ++nextSample;
    matrix.copy(labMatrix);
    blocker = null;
    visit(carried, fixed);
    return blocker;
  };
}
