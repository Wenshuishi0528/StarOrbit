import { MathUtils, Vector3 } from 'three';

// Flight model in suit coordinates (metres above the boots, +Z forward).
// Effective rigid-body centre and inertia include the pack. They are fixed
// simulation parameters, independent of cosmetic animation of the limbs.
export const EVA_COM = Object.freeze(new Vector3(0, 1.1, -0.06));
const halfWidth = 0.405,
  halfHeight = 0.083,
  aperture = 0.045;
export const EVA_INERTIA_PER_MASS = 0.16; // isotropic, m²

export function evaPodCenter(side, backpack, out = new Vector3()) {
  const t = MathUtils.smoothstep(backpack, 0, 1);
  return out.set(
    side * MathUtils.lerp(0.285, halfWidth, t),
    EVA_COM.y,
    MathUtils.lerp(-0.18, EVA_COM.z, t)
  );
}

// A symmetrical rectangle around the COM, with four cold-gas apertures
// at each corner. The offset along an exhaust axis adds no moment arm.
export const EVA_JETS = [-1, 1].flatMap((x) =>
  [-1, 1].flatMap((y) => {
    const corner = evaPodCenter(x, 1);
    corner.y += halfHeight * y;
    return [
      new Vector3(x, 0, 0),
      new Vector3(0, y, 0),
      new Vector3(0, 0, 1),
      new Vector3(0, 0, -1),
    ].map((exhaust) => ({
      corner,
      exhaust,
      origin: corner.clone().addScaledVector(exhaust, aperture),
      x,
      y,
    }));
  })
);

// For body-frame accelerations a (m/s²) and alpha (rad/s²), solve
// sum(F)/m = a and sum((origin - COM) × F)/m = (I/m) alpha.
// Each valve at full throttle supplies 1 m/s². Opposite nozzles never
// fire against each other. Scaling the whole demand preserves its balance.
export function allocateEvaJets(a, alpha, levels) {
  let peak = 0;
  const ix = (EVA_INERTIA_PER_MASS * alpha.x) / halfHeight,
    iy = (EVA_INERTIA_PER_MASS * alpha.y) / halfWidth,
    iz = (EVA_INERTIA_PER_MASS * alpha.z) / halfWidth;
  for (let i = 0; i < EVA_JETS.length; i++) {
    const { exhaust: e, x, y } = EVA_JETS[i];
    const thrust = e.x
      ? (-e.x * a.x) / 2
      : e.y
        ? (-e.y * (a.y + x * iz)) / 2
        : (-e.z * (a.z + y * ix - x * iy)) / 4;
    levels[i] = Math.max(0, thrust);
    peak = Math.max(peak, levels[i]);
  }
  if (peak > 1) for (let i = 0; i < levels.length; i++) levels[i] /= peak;
  return 1 / Math.max(1, peak);
}
