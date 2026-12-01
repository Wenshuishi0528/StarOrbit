import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';

// The input frames share their roll datum at hard mate, local +Z out of the socket.
// Zhang et al. (Manned Spaceflight, 2022) tested the large end effector;
// the Wentian three-finger drive has its own, smaller capture envelope.
const envelopes = {
  large: { lateralMetres: 0.1, axialMetres: 0.1, minDegrees: 1, maxDegrees: 10, degrees: 5 },
  small: { lateralMetres: 0.04, axialMetres: 0.065, minDegrees: 1, maxDegrees: 4, degrees: 4 },
};

export function armCaptureLimits(family, degrees) {
  const preset = envelopes[family];
  if (!preset) return null;
  const value = Number.isFinite(degrees) ? degrees : preset.degrees;
  return { ...preset, degrees: MathUtils.clamp(value, preset.minDegrees, preset.maxDegrees) };
}

function worldFrame(node) {
  if (node?.isMatrix4) return node;
  if (!node?.isObject3D) return null;
  node.updateWorldMatrix(true, false);
  return node.matrixWorld;
}

export function armCaptureWindow(tip, target, family, degrees) {
  const limits = armCaptureLimits(family, degrees);
  const active = worldFrame(tip);
  const passive = worldFrame(target);
  const outside = {
    inside: false,
    lateralMetres: Infinity,
    axialMetres: Infinity,
    tiltDegrees: Infinity,
    rollDegrees: Infinity,
    limits,
  };
  if (!limits || !active || !passive || Math.abs(passive.determinant()) < 1e-15) return outside;
  // The inverse removes any station display scale along with its world rotation.
  const local = new Matrix4().copy(passive).invert().multiply(active);
  const offset = new Vector3(),
    rotation = new Quaternion(),
    scale = new Vector3();
  local.decompose(offset, rotation, scale);
  if (!Number.isFinite(rotation.w) || scale.lengthSq() === 0) return outside;
  const lateralMetres = Math.hypot(offset.x, offset.y) / VIEW_UNITS_PER_METRE;
  const axialMetres = offset.z / VIEW_UNITS_PER_METRE;
  const toolAxis = new Vector3(0, 0, 1).applyQuaternion(rotation);
  const tiltDegrees = MathUtils.radToDeg(Math.acos(MathUtils.clamp(toolAxis.z, -1, 1)));
  // Swing and twist decomposition about the approach axis, invariant to q vs −q.
  const rollDegrees = MathUtils.radToDeg(
    2 * Math.atan2(Math.abs(rotation.z), Math.abs(rotation.w))
  );
  const eps = 1e-8;
  const inside =
    axialMetres >= -0.002 - eps &&
    axialMetres <= limits.axialMetres + eps &&
    lateralMetres <= limits.lateralMetres + eps &&
    tiltDegrees <= limits.degrees + eps &&
    rollDegrees <= limits.degrees + eps;
  return { inside, lateralMetres, axialMetres, tiltDegrees, rollDegrees, limits };
}
