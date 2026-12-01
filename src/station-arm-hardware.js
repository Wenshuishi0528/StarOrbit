import {
  BoxGeometry,
  Box3,
  BufferGeometry,
  Float32BufferAttribute,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Ray,
  Triangle,
  TorusGeometry,
  Vector3,
} from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';

const steel = new MeshStandardMaterial({ color: 0xb4c1c7, metalness: 0.65, roughness: 0.36 }),
  graphite = new MeshStandardMaterial({ color: 0x253441, metalness: 0.48, roughness: 0.42 }),
  ceramic = new MeshStandardMaterial({ color: 0xcfcfc0, metalness: 0.18, roughness: 0.56 }),
  foil = new MeshStandardMaterial({ color: 0xc3954e, metalness: 0.66, roughness: 0.46 }),
  lens = new MeshStandardMaterial({
    color: 0x16476a,
    metalness: 0.65,
    roughness: 0.16,
    emissive: 0x05192d,
  }),
  pickupPaint = new MeshStandardMaterial({ color: 0xe8af5e, roughness: 0.57 }),
  berthPaint = new MeshStandardMaterial({ color: 0x60c9b1, roughness: 0.57 });
const Y = new Vector3(0, 1, 0);
const targetInk = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });

// A physical asymmetric registration target. All cells are one draw call,
// with no image dependency or screen-space mark that could show through steel.
function opticalTarget(parent, position, normal, size) {
  const pattern = [
    '000000000',
    '011111110',
    '010000010',
    '010110010',
    '010110010',
    '010001010',
    '010000010',
    '011111110',
    '000000000',
  ];
  const vertices = [],
    colors = [];
  for (let row = 0; row < pattern.length; row++)
    for (let col = 0; col < pattern[row].length; col++) {
      const tone = pattern[row][col] === '1' ? 0.013 : 0.91;
      for (const [u, v] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
        [1, 1],
        [0, 1],
      ]) {
        vertices.push(((col + u - 4.5) * size) / 9, ((4.5 - row - 1 + v) * size) / 9, 0);
        colors.push(tone, tone, tone);
      }
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const plate = part(parent, geometry, targetInk, ...position);
  plate.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...normal).normalize());
  plate.name = 'StationArmOpticalTarget';
  return plate;
}

// Fixture drawings use metres; the surrounding station uses viewer units.
function metres(parent) {
  const group = new Group();
  group.scale.setScalar(VIEW_UNITS_PER_METRE);
  parent.add(group);
  return group;
}
function part(parent, geometry, material, x, y, z) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function box(parent, xyz, dimensions, material) {
  return part(parent, new BoxGeometry(...dimensions), material, ...xyz);
}
function rod(parent, start, end, radius, material, topRadius = radius) {
  const a = new Vector3(...start),
    b = new Vector3(...end),
    direction = b.clone().sub(a);
  const tube = part(
    parent,
    new CylinderGeometry(topRadius, radius, direction.length(), 16),
    material,
    ...a.lerp(b, 0.5).toArray()
  );
  tube.quaternion.setFromUnitVectors(Y, direction.normalize());
  return tube;
}

const padWidth = 0.095,
  padHeight = 0.08,
  padThickness = 0.027;
const outward = new Vector3(0, 0, 1);

function moduleSurface(frame, hull) {
  frame.updateWorldMatrix(true, false);
  const toMetres = new Matrix4()
    .makeScale(1 / VIEW_UNITS_PER_METRE, 1 / VIEW_UNITS_PER_METRE, 1 / VIEW_UNITS_PER_METRE)
    .multiply(frame.matrixWorld.clone().invert());
  const search = new Box3(new Vector3(-0.65, -0.65, -3), new Vector3(0.65, 0.65, 0.5)),
    bounds = new Box3();
  const faces = [],
    transform = new Matrix4(),
    facet = new Triangle();
  for (const mesh of hull) {
    mesh.updateWorldMatrix(true, false);
    const g = mesh.geometry,
      p = g.attributes.position,
      index = g.index;
    if (!g.boundingBox) g.computeBoundingBox();
    transform.multiplyMatrices(toMetres, mesh.matrixWorld);
    if (!bounds.copy(g.boundingBox).applyMatrix4(transform).intersectsBox(search)) continue;
    // Retain just the actual triangles beneath this fixture. The package also
    // imports mirrored CAD surfaces, so mounting geometry is double-sided.
    const count = index ? index.count : p.count;
    for (let i = 0; i + 2 < count; i += 3) {
      facet.a.fromBufferAttribute(p, index ? index.getX(i) : i).applyMatrix4(transform);
      facet.b.fromBufferAttribute(p, index ? index.getX(i + 1) : i + 1).applyMatrix4(transform);
      facet.c.fromBufferAttribute(p, index ? index.getX(i + 2) : i + 2).applyMatrix4(transform);
      bounds.setFromPoints([facet.a, facet.b, facet.c]);
      if (bounds.intersectsBox(search))
        faces.push({ mesh, facet: facet.clone(), bounds: bounds.clone() });
    }
  }
  const ray = new Ray(),
    point = new Vector3();
  function cast(at, axis) {
    ray.origin.copy(at);
    ray.direction.copy(axis).negate();
    let distance = 3,
      face = null;
    for (const item of faces) {
      const t = item.facet;
      if (!ray.intersectsBox(item.bounds) || !ray.intersectTriangle(t.a, t.b, t.c, false, point))
        continue;
      const depth = point.distanceTo(at);
      if (depth < distance) {
        face = item;
        distance = depth;
      }
    }
    return face ? { distance, face, object: face.mesh } : null;
  }
  function at(x, y) {
    const hit = cast(new Vector3(x, y, 0.06), outward);
    if (!hit) return null;
    const normal = hit.face.facet.getNormal(new Vector3());
    if (normal.z < 0) normal.negate();
    return { point: new Vector3(x, y, 0.06 - hit.distance), normal, mesh: hit.object };
  }
  return { at, cast };
}

export function supportDepth(fixture, hull, x = 0, y = 0, surfaceNormal = null) {
  const hit = moduleSurface(fixture, hull).at(x, y);
  surfaceNormal?.copy(hit?.normal || outward);
  return hit ? Math.max(0.05, -hit.point.z) : 0.57;
}

const footOffsets = [];
for (let i = -15; i <= 15; i++)
  for (let j = -15; j <= 15; j++) {
    const distance = Math.hypot(i, j) * 0.0125;
    if (distance <= 0.188) footOffsets.push({ x: i * 0.0125, y: j * 0.0125, distance });
  }
footOffsets.sort((a, b) => a.distance - b.distance);

// A centre hit can land on one panel while a corner hangs over its edge. Test
// the actual tilted sole at its corners and edge midpoints. If needed, slide
// the bottom shoe along the hull; its upper strut attachment stays indexed.
function fitFoot(surface, x, y) {
  let best = null,
    bestSpread = Infinity;
  for (const offset of footOffsets) {
    const sx = x + offset.x,
      sy = y + offset.y;
    if (sx * x <= 0 || Math.abs(sy) < 0.045 || sy * y <= 0) continue;
    const hit = surface.at(sx, sy);
    if (!hit || hit.normal.z < 0.26) continue;
    const rotation = new Quaternion().setFromUnitVectors(outward, hit.normal);
    let low = 0,
      high = 0;
    for (const dx of [-padWidth / 2, 0, padWidth / 2])
      for (const dy of [-padHeight / 2, 0, padHeight / 2]) {
        const start = new Vector3(dx, dy, 0)
          .applyQuaternion(rotation)
          .add(hit.point)
          .addScaledVector(hit.normal, 0.3);
        const sample = surface.cast(start, hit.normal);
        if (!sample || sample.object !== hit.mesh) {
          low = -Infinity;
          continue;
        }
        const residual = 0.3 - sample.distance;
        low = Math.min(low, residual);
        high = Math.max(high, residual);
      }
    const spread = high - low;
    if (spread < bestSpread) {
      bestSpread = spread;
      best = {
        point: hit.point.clone().addScaledVector(hit.normal, padThickness / 2 + (high + low) / 2),
        rotation,
      };
    }
    if (spread < 0.001) break;
  }
  if (best) return best;
  const hit = surface.at(x, y),
    normal = hit?.normal || outward;
  return {
    point: (hit?.point || new Vector3(x, y, -0.57)).addScaledVector(normal, padThickness / 2),
    rotation: new Quaternion().setFromUnitVectors(outward, normal),
  };
}

export function buildFixture(frame, hull, location, payload) {
  const m = metres(frame);
  const seat = payload.seatDepth;
  const accent = location === 'rack' ? pickupPaint : berthPaint;
  const surface = moduleSurface(frame, hull);
  box(m, [0, 0, -seat], [0.43, 0.29, 0.03], steel);
  for (const side of [-1, 1]) {
    // Four independent feet accommodate the curved pressure hull; the
    // indexed upper seat retains the exact grapple orientation.
    for (const row of [-1, 1]) {
      const pose = fitFoot(surface, side * 0.18, row * 0.105);
      const foot = box(m, pose.point.toArray(), [padWidth, padHeight, padThickness], graphite);
      foot.quaternion.copy(pose.rotation);
      foot.userData.mountingFoot = true;
      rod(m, foot.position.toArray(), [side * 0.13, row * 0.085, -seat], 0.018, steel);
    }
    box(m, [side * 0.18, 0, -seat + 0.014], [0.03, 0.25, 0.018], accent);
  }
  // An indexed corner lets the wrist operator judge roll as well as position.
  box(m, [-0.17, 0.13, -seat + 0.035], [0.07, 0.045, 0.055], accent);
  const flagY = payload.berthFlagY;
  box(m, [0.05, (0.16 + flagY) / 2, -seat], [0.1, flagY - 0.065, 0.029], graphite);
  return opticalTarget(m, [0.05, flagY, -seat + 0.0155], [0, 0, 1], 0.086);
}

function fitTianheAdapter(source, group) {
  const adapter = source.clone(true);
  adapter.name = 'StationArmPayloadAdapter';
  adapter.position.set(0, 0, 0);
  adapter.quaternion.identity();
  adapter.scale.setScalar(1);
  // Its Blender mesh buffers are shared with the adapter still on the hull.
  // Removing a training camera must never dispose that real station geometry.
  adapter.traverse((node) => {
    if (node.isMesh) node.userData.borrowedStationMesh = true;
  });
  group.add(adapter);
  const bounds = new Box3().setFromObject(adapter, true);
  return { adapter, bounds };
}

export function buildCameraPayload(terminal = null) {
  const group = new Group();
  group.name = 'StationArmCameraPayload';
  const mount = terminal ? fitTianheAdapter(terminal.source, group) : null;
  // The camera box bolts to the rear plane of the adapter carried by Tianhe.
  // Keep the compact capture fitting on Wentian.
  const m = metres(group);
  const displacement = mount ? mount.bounds.min.z / VIEW_UNITS_PER_METRE + 0.158 : 0;
  m.position.z = displacement * VIEW_UNITS_PER_METRE;
  box(m, [0, 0, -0.245], [0.32, 0.22, 0.165], ceramic);
  box(m, [0, 0, -0.307], [0.36, 0.245, 0.034], graphite);
  box(m, [-0.005, 0, -0.172], [0.29, 0.195, 0.028], foil);
  let target;
  for (const y of [-0.083, -0.043, 0, 0.043, 0.083])
    box(m, [-0.157, y, -0.243], [0.027, 0.016, 0.125], steel);
  if (mount) {
    target =
      mount.adapter.getObjectByName('ARM_TH_ADAPTER_TARGET') ||
      mount.adapter.getObjectByName('ARM_WT_ADAPTER_TARGET');
  } else {
    target = opticalTarget(m, [-0.112, 0.043, -0.157], [0, 0, 1], 0.073);
    rod(m, [0, 0, -0.17], [0, 0, -0.127], 0.091, graphite);
    rod(m, [0, 0, -0.127], [0, 0, -0.053], 0.031, steel);
    rod(m, [0, 0, -0.054], [0, 0, -0.009], 0.065, steel, 0.044);
  }
  const yaw = new Group(),
    pitch = new Group();
  yaw.position.set(0.125, 0.014, -0.242);
  m.add(yaw);
  box(yaw, [0.067, 0, 0], [0.135, 0.09, 0.079], graphite);
  pitch.position.set(0.133, 0, 0);
  yaw.add(pitch);
  box(pitch, [0.026, 0, 0], [0.124, 0.125, 0.113], ceramic);
  rod(pitch, [0.08, 0, 0], [0.128, 0, 0], 0.058, graphite);
  rod(pitch, [0.128, 0, 0], [0.135, 0, 0], 0.042, lens);
  const sensor = new Object3D();
  sensor.name = 'StationArmInstalledCamera';
  sensor.position.set(0.141, 0, 0);
  sensor.rotation.y = -Math.PI / 2;
  pitch.add(sensor);
  return {
    object: group,
    sensor,
    target,
    adapter: mount?.adapter,
    seatDepth:
      (mount ? 0.339 : 0.34) - displacement + (terminal?.stroke || 0) / VIEW_UNITS_PER_METRE,
    berthFlagY: mount ? mount.bounds.max.y / VIEW_UNITS_PER_METRE + 0.065 : 0.18,
    point(pan, tilt) {
      yaw.rotation.z = (pan * Math.PI) / 180;
      pitch.rotation.y = (-tilt * Math.PI) / 180;
    },
  };
}

export function jointIndicator() {
  const ring = new Mesh(
    new TorusGeometry(1, 0.032, 8, 55),
    new MeshStandardMaterial({ color: 0xffc977, emissive: 0x9d5b19, roughness: 0.55 })
  );
  ring.name = 'StationArmJointIndicator';
  return ring;
}

export function disposeHardware(root) {
  root.traverse((item) => {
    if (!item.userData.borrowedStationMesh) item.geometry?.dispose();
  });
  root.removeFromParent();
}
