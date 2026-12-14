import { DataTexture, EquirectangularReflectionMapping, PMREMGenerator } from 'three';

// Approximate the solid angle of Earth at station altitude. A cool limb and
// a few low-frequency cloud bands soften the illumination on the nadir side.
// This is a reflection source, independent of the geographical Earth renderer.
export function earthReflection(renderer) {
  const w = 512,
    h = 256,
    data = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const lat = ((y + 0.5) / h - 0.5) * Math.PI,
        lon = ((x + 0.5) / w - 0.5) * 2 * Math.PI;
      const d = -Math.cos(lat) * Math.sin(lon);
      if (d < 0.34) continue;
      const a = Math.cos(lat) * Math.cos(lon),
        b = Math.sin(lat);
      const s = Math.sin(14 * a + 4 * Math.sin(6 * b) + 3 * b);
      const cloud = 0.5 + 0.31 * s + 0.19 * Math.sin(46 * b + s * 8 + a * 18);
      const limb = Math.exp(-25 * (d - 0.34));
      const light = 0.38 + 0.62 * cloud;
      data.set(
        [161 * light + 22 * limb, 197 * light + 38 * limb, 225 * light + 30 * limb, 255],
        4 * (y * w + x)
      );
    }
  const map = new DataTexture(data, w, h);
  map.mapping = EquirectangularReflectionMapping;
  map.needsUpdate = true;
  const pmrem = new PMREMGenerator(renderer);
  try {
    return pmrem.fromEquirectangular(map);
  } finally {
    map.dispose();
    pmrem.dispose();
  }
}
