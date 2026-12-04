import { Box3, Line3, Matrix4, Vector3 } from 'three';
import { ExtendedTriangle } from 'three-mesh-bvh';
import { meshBoundsTree } from './mesh-bounds-tree.js';
import { VIEW_UNITS_PER_METRE } from './missions.js';

const units = VIEW_UNITS_PER_METRE;
const sceneToMetres = new Matrix4().makeScale(1 / units, 1 / units, 1 / units);
const origin = () => new Vector3();
const tempTri = new ExtendedTriangle(),
  segment = new Line3(),
  near = origin(),
  nearestOnLine = origin(),
  delta = origin(),
  p = origin();
const localMin = new Vector3(),
  localMax = new Vector3(),
  localBounds = new Box3(),
  query = new Box3();
export function hatchLocations(groups, types) {
  const sites = [];
  for (const [id, module] of Object.entries(groups)) {
    const type = types[id];
    if (!['TH', 'WT', 'SZ'].includes(type)) continue;
    const landmark = {
      TH: 'EVA_HATCH_closed_door',
      WT: 'WT_EVA_closed_door',
      SZ: 'SZ_Orbital_lower_round_hatch_rim',
    }[type];
    const door = module.getObjectByName(landmark);
    if (!door?.isMesh) continue;
    door.updateWorldMatrix(true, false);
    if (!door.geometry.boundingBox) door.geometry.computeBoundingBox();
    const centre = door.geometry.boundingBox
      .getCenter(new Vector3())
      .applyMatrix4(door.matrixWorld);
    module.worldToLocal(centre);
    // The door skin in the printable model is thicker than the mating plane.
    const sign = type === 'TH' ? 1 : -1;
    const pose = new Matrix4().makeRotationX((sign * Math.PI) / 2).setPosition(centre);
    sites.push({
      id,
      type,
      module,
      door,
      pose,
      handleName:
        type === 'TH'
          ? 'EVA_HATCH_handle_APPROX'
          : type === 'WT'
            ? 'WT_EVA_handle'
            : 'SZ_EVA_HANDLE',
      radius: type === 'WT' ? 0.5 : 0.425,
    });
  }
  return sites.sort(
    (a, b) => ['TH', 'WT', 'SZ'].indexOf(a.type) - ['TH', 'WT', 'SZ'].indexOf(b.type)
  );
}
export function nativeFrameToMetres(model, object, local = new Matrix4()) {
  object.updateWorldMatrix(true, false);
  model.updateWorldMatrix(true, false);
  const m = model.matrixWorld.clone().invert().multiply(object.matrixWorld).multiply(local);
  const at = new Vector3().setFromMatrixPosition(m).multiplyScalar(1 / units);
  return new Matrix4().extractRotation(m).setPosition(at);
}

function partition(entries) {
  if (!entries.length) return null;
  const box = new Box3(),
    mid = new Box3();
  for (const e of entries) {
    box.union(e.box);
    mid.expandByPoint(e.centre);
  }
  if (entries.length <= 6) return { box, entries };
  const size = mid.getSize(origin());
  const dim = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z';
  entries.sort((a, b) => a.centre[dim] - b.centre[dim]);
  return {
    box,
    left: partition(entries.slice(0, entries.length >> 1)),
    right: partition(entries.slice(entries.length >> 1)),
  };
}

// Sweep a finite sphere against transformed GLB triangles. Distances and
// normals are evaluated in metres even on non-uniformly scaled mesh nodes.
export function createEvaObstacles(model, groups, hatch, footHardware) {
  const fixed = [],
    moving = [];
  let fixedTree, dynamicTree, hatchInv, gearTree;
  const gearRows = [];
  const convert = new Matrix4();
  function updateFrame() {
    model.updateWorldMatrix(true, false);
    convert.copy(model.matrixWorld).invert().premultiply(sceneToMetres);
  }
  function locate(row) {
    const { mesh } = row;
    mesh.updateWorldMatrix(true, false);
    row.pose.multiplyMatrices(convert, mesh.matrixWorld);
    row.inv.copy(row.pose).invert();
    row.box.copy(mesh.geometry.boundingBox).applyMatrix4(row.pose);
    row.box.getCenter(row.centre);
  }
  function init() {
    model.updateWorldMatrix(true, true);
    updateFrame();
    for (const group of Object.values(groups)) {
      function walk(mesh, dynamic) {
        if (!mesh.visible || mesh.name.startsWith('StationArmTeaching') || mesh.userData.evaRuntime)
          return;
        dynamic ||= /^ARM_(TH|WT)_MOBILE$|^roll_|^pitch_/.test(mesh.name);
        if (
          mesh.isMesh &&
          !mesh.userData.solarDisplay &&
          mesh.geometry.attributes.position?.count >= 3
        ) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          const row = {
            mesh,
            group,
            pose: new Matrix4(),
            inv: new Matrix4(),
            box: new Box3(),
            centre: origin(),
          };
          locate(row);
          (dynamic ? moving : fixed).push(row);
        }
        for (const child of mesh.children) walk(child, dynamic);
      }
      walk(group, false);
    }
    fixedTree = partition(fixed);
    dynamicTree = partition(moving);
    hatchInv = nativeFrameToMetres(model, hatch.module, hatch.pose).invert();
  }
  function refresh() {
    // A station flown on the main clock may translate and rotate between
    // arm samples. Keep the moving meshes in the static hull's local frame.
    updateFrame();
    for (const row of moving) locate(row);
    dynamicTree = partition(moving);
  }
  init();
  function updateEquipment(root) {
    updateFrame();
    gearRows.length = 0;
    root?.traverseVisible((mesh) => {
      if (!mesh.isMesh || !mesh.geometry.attributes.position?.count) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const row = {
        mesh,
        group: root,
        gear: true,
        pose: new Matrix4(),
        inv: new Matrix4(),
        box: new Box3(),
        centre: origin(),
      };
      locate(row);
      gearRows.push(row);
    });
    gearTree = partition(gearRows);
  }
  function sweep(a, b, radius, options = {}) {
    if (!(radius > 0)) return null;
    query.makeEmpty().expandByPoint(a).expandByPoint(b).expandByScalar(radius);
    segment.set(a, b);
    delta.subVectors(b, a);
    const len2 = delta.lengthSq(),
      resultNormal = origin();
    let earliest = Infinity,
      name = '';
    function passThrough(row, point) {
      if (options.passage === 'hatch' && row.group === hatch.module) {
        const hit = localMin.copy(point).applyMatrix4(hatchInv);
        // Only the aperture of the open hatch admits the crew. The surrounding
        // rail, shell, other hatches and all other vehicles remain solid.
        if (
          Math.hypot(hit.x, hit.z) < hatch.radius + 0.008 &&
          hit.y > -1.9 &&
          (hit.y < 0.13 ||
            (hit.y < 0.35 && (row.mesh === hatch.door || row.mesh.name === hatch.handleName)))
        )
          return true;
      }
      return (
        options.passage === 'foot' &&
        options.part === 'boots' &&
        (row.gear || !!footHardware?.(row.mesh))
      );
    }
    function cast(row) {
      if (!query.intersectsBox(row.box)) return;
      const geom = row.mesh.geometry;
      localMin.copy(a).applyMatrix4(row.inv);
      localMax.copy(b).applyMatrix4(row.inv);
      localBounds
        .makeEmpty()
        .expandByPoint(localMin)
        .expandByPoint(localMax)
        .expandByScalar(radius * row.inv.getMaxScaleOnAxis());
      meshBoundsTree(geom).shapecast({
        intersectsBounds: (box) => box.intersectsBox(localBounds),
        intersectsTriangle: (tri) => {
          tempTri.a.copy(tri.a).applyMatrix4(row.pose);
          tempTri.b.copy(tri.b).applyMatrix4(row.pose);
          tempTri.c.copy(tri.c).applyMatrix4(row.pose);
          tempTri.needsUpdate = true;
          let t = 0;
          if (len2 < 1e-14) {
            tempTri.closestPointToPoint(a, near);
            if (near.distanceToSquared(a) >= radius * radius) return false;
          } else {
            if (tempTri.closestPointToSegment(segment, near, nearestOnLine) >= radius) return false;
            let hi = Math.max(
                0,
                Math.min(1, segment.closestPointToPointParameter(nearestOnLine, true))
              ),
              lo = 0;
            tempTri.closestPointToPoint(a, near);
            if (near.distanceToSquared(a) < radius * radius) {
              if (p.subVectors(a, near).dot(delta) > 1e-10) return false;
            } else {
              for (let i = 0; i < 13; i++) {
                const mid = (lo + hi) / 2;
                segment.at(mid, p);
                tempTri.closestPointToPoint(p, near);
                if (p.distanceToSquared(near) < radius * radius) hi = mid;
                else lo = mid;
              }
              t = hi;
            }
          }
          if (t >= earliest) return false;
          segment.at(t, p);
          tempTri.closestPointToPoint(p, near);
          if (passThrough(row, near)) return false;
          resultNormal.subVectors(p, near);
          if (resultNormal.lengthSq() < 1e-14) {
            tempTri.getNormal(resultNormal);
            if (resultNormal.dot(delta) > 0) resultNormal.negate();
          }
          resultNormal.normalize();
          earliest = t;
          name = row.mesh.name;
          return earliest === 0;
        },
      });
    }
    function visit(n) {
      if (!n || earliest === 0 || !query.intersectsBox(n.box)) return;
      if (n.entries) for (const row of n.entries) cast(row);
      else {
        visit(n.left);
        visit(n.right);
      }
    }
    visit(fixedTree);
    visit(dynamicTree);
    visit(gearTree);
    return Number.isFinite(earliest) ? { fraction: earliest, normal: resultNormal, name } : null;
  }
  return { sweep, refresh, updateEquipment };
}
