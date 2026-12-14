import { MathUtils, Matrix4, Quaternion, Raycaster, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { armCaptureWindow } from './station-arm-capture.js';

const visibleInHierarchy = (node) => {
  for (let p = node; p; p = p.parent) if (!p.visible) return false;
  return true;
};

// Use the passive face as the common frame, just like armCaptureWindow.
// The eye has a real lateral offset and distinct clocking at each arm end.
export function armCaptureGuidance(end, face, probe) {
  if (!end?.tip || !end.wrist || !face || !Number.isFinite(probe?.axialMetres)) return null;
  if (probe.axialMetres < -0.002 - 1e-8) return { behind: true };
  const { limits, lateralMetres, axialMetres, tiltDegrees, rollDegrees } = probe;
  const radialOK = lateralMetres <= limits.lateralMetres + 1e-8;
  const axialOK = axialMetres <= limits.axialMetres + 1e-8;
  const angleOK = tiltDegrees <= limits.degrees + 1e-8 && rollDegrees <= limits.degrees + 1e-8;
  face.updateWorldMatrix(true, false);
  end.tip.updateWorldMatrix(true, false);
  end.wrist.updateWorldMatrix(true, false);
  const local = face.matrixWorld.clone().invert();
  const tip = new Matrix4().multiplyMatrices(local, end.tip.matrixWorld);
  const eye = new Matrix4().multiplyMatrices(local, end.wrist.matrixWorld);
  const position = new Vector3(),
    tipRotation = new Quaternion(),
    eyeRotation = new Quaternion();
  const scale = new Vector3();
  eye.decompose(position, eyeRotation, scale);
  tip.decompose(position, tipRotation, scale);
  // When off to one side and close to the face, withdraw before sliding
  // across its rim. Once centred, aim halfway inside the capture window.
  position.divideScalar(VIEW_UNITS_PER_METRE);
  const goal = new Vector3(0, 0, radialOK ? limits.axialMetres * 0.5 : axialMetres);
  if (!radialOK && axialMetres < limits.axialMetres)
    goal.set(position.x, position.y, limits.axialMetres * 1.25);
  const inverseEye = eyeRotation.clone().invert();
  const move = goal.sub(position).applyQuaternion(inverseEye);
  const turn = inverseEye.clone().multiply(tipRotation.invert()).multiply(eyeRotation).normalize();
  if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
  const length = Math.hypot(turn.x, turn.y, turn.z);
  const toDegrees =
    length > 1e-12 ? MathUtils.radToDeg(2 * Math.atan2(length, turn.w)) / length : 0;
  // Match servoStep: optical right/up/forward are +X/+Y/-Z. Pitch and
  // yaw are +X/+Y; a positive pilot roll rotates about optical -Z.
  return {
    behind: false,
    move: radialOK && axialOK ? null : { right: move.x, up: move.y, forward: -move.z },
    turn: angleOK
      ? null
      : { pitch: turn.x * toDegrees, yaw: turn.y * toDegrees, roll: -turn.z * toDegrees },
  };
}

function ownHousing(mesh, end) {
  const housing = end.tip.parent;
  for (let p = mesh; p; p = p.parent) {
    if (p === housing) return true;
    // At a shoulder camera the housing is the mobile assembly root. Its
    // articulated boom can still come between the camera and the target.
    if (p.userData.axis && /^ARM_(TH|WT)_J\d+$/.test(p.name)) return false;
  }
  return false;
}

function contains(ancestor, node) {
  for (let p = node; p; p = p.parent) if (p === ancestor) return true;
  return false;
}

export function clearArmSightline(end, site, obstacles) {
  const face = site.object;
  if (!visibleInHierarchy(face)) return false;
  const ray = new Raycaster();
  ray.firstHitOnly = true;
  const origin = end.wrist.getWorldPosition(new Vector3());
  const direction = face.getWorldPosition(new Vector3()).sub(origin);
  const distance = direction.length();
  if (distance <= 1e-8) return true;
  ray.set(origin, direction.divideScalar(distance));
  const margin = 0.002 * VIEW_UNITS_PER_METRE * face.matrixWorld.getMaxScaleOnAxis();
  ray.near = margin;
  ray.far = distance;
  // Several real studs sit proud of their declared mating datum. Stop at
  // the nearest part of that fixture, while still testing obstacles ahead.
  const hits = [];
  face.updateWorldMatrix(false, true);
  face.traverseVisible((part) => {
    if (!part.isMesh) return;
    hits.length = 0;
    part.raycast(ray, hits);
    for (const hit of hits) ray.far = Math.min(ray.far, hit.distance);
  });
  ray.far -= margin;
  if (ray.far <= ray.near) return true;
  for (const mesh of obstacles) {
    if (
      !mesh?.isMesh ||
      mesh.userData.stationDetail ||
      !visibleInHierarchy(mesh) ||
      contains(face, mesh) ||
      ownHousing(mesh, end)
    )
      continue;
    hits.length = 0;
    mesh.raycast(ray, hits);
    if (hits.length) return false;
  }
  return true;
}

export function nearestArmCapture(operations, id, family, degrees, obstacles = []) {
  const end = operations.tool(id);
  if (!end?.canMove) return { reason: operations.captureProbe(id, null, degrees).reason || 'busy' };
  const ordered = [];
  for (const site of operations.captureTargets(id)) {
    if (!site.object || !visibleInHierarchy(site.object)) continue;
    const geometry = armCaptureWindow(end.tip, site.object, family, degrees);
    if (!Number.isFinite(geometry.axialMetres) || geometry.axialMetres < -0.002 - 1e-8) continue;
    ordered.push({
      site,
      geometry,
      distance: Math.hypot(geometry.lateralMetres, geometry.axialMetres),
    });
  }
  ordered.sort((a, b) => a.distance - b.distance || a.site.id.localeCompare(b.site.id));
  for (const { site, geometry } of ordered) {
    const probe = operations.captureProbe(id, site.id, degrees);
    // A just-released target can lie inside the numerical envelope while
    // its real capture guard still prevents it from being taken back.
    if (!probe.ok || (geometry.inside && !probe.inside)) continue;
    if (clearArmSightline(end, site, obstacles)) return { site, probe };
  }
  return { reason: 'no-nearby-site' };
}
