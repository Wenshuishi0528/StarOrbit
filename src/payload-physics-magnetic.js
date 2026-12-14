// NOAA NCEI / BGS WMM2025, epoch 2025.0, version 11/13/2024.
// https://www.ncei.noaa.gov/sites/default/files/2024-12/WMM2025COF.zip
// [n,m,g,h,dg/dt,dh/dt], nT and nT/year. No network needed during a run.
// prettier-ignore
const coefficients = [
  [1,0,-29351.8,0,12,0],
  [1,1,-1410.8,4545.4,9.7,-21.5],
  [2,0,-2556.6,0,-11.6,0],
  [2,1,2951.1,-3133.6,-5.2,-27.7],
  [2,2,1649.3,-815.1,-8,-12.1],
  [3,0,1361,0,-1.3,0],
  [3,1,-2404.1,-56.6,-4.2,4],
  [3,2,1243.8,237.5,0.4,-0.3],
  [3,3,453.6,-549.5,-15.6,-4.1],
  [4,0,895,0,-1.6,0],
  [4,1,799.5,278.6,-2.4,-1.1],
  [4,2,55.7,-133.9,-6,4.1],
  [4,3,-281.1,212,5.6,1.6],
  [4,4,12.1,-375.6,-7,-4.4],
  [5,0,-233.2,0,0.6,0],
  [5,1,368.9,45.4,1.4,-0.5],
  [5,2,187.2,220.2,0,2.2],
  [5,3,-138.7,-122.9,0.6,0.4],
  [5,4,-142,43,2.2,1.7],
  [5,5,20.9,106.1,0.9,1.9],
  [6,0,64.4,0,-0.2,0],
  [6,1,63.8,-18.4,-0.4,0.3],
  [6,2,76.9,16.8,0.9,-1.6],
  [6,3,-115.7,48.8,1.2,-0.4],
  [6,4,-40.9,-59.8,-0.9,0.9],
  [6,5,14.9,10.9,0.3,0.7],
  [6,6,-60.7,72.7,0.9,0.9],
  [7,0,79.5,0,0,0],
  [7,1,-77,-48.9,-0.1,0.6],
  [7,2,-8.8,-14.4,-0.1,0.5],
  [7,3,59.3,-1,0.5,-0.8],
  [7,4,15.8,23.4,-0.1,0],
  [7,5,2.5,-7.4,-0.8,-1],
  [7,6,-11.1,-25.1,-0.8,0.6],
  [7,7,14.2,-2.3,0.8,-0.2],
  [8,0,23.2,0,-0.1,0],
  [8,1,10.8,7.1,0.2,-0.2],
  [8,2,-17.5,-12.6,0,0.5],
  [8,3,2,11.4,0.5,-0.4],
  [8,4,-21.7,-9.7,-0.1,0.4],
  [8,5,16.9,12.7,0.3,-0.5],
  [8,6,15,0.7,0.2,-0.6],
  [8,7,-16.8,-5.2,0,0.3],
  [8,8,0.9,3.9,0.2,0.2],
  [9,0,4.6,0,0,0],
  [9,1,7.8,-24.8,-0.1,-0.3],
  [9,2,3,12.2,0.1,0.3],
  [9,3,-0.2,8.3,0.3,-0.3],
  [9,4,-2.5,-3.3,-0.3,0.3],
  [9,5,-13.1,-5.2,0,0.2],
  [9,6,2.4,7.2,0.3,-0.1],
  [9,7,8.6,-0.6,-0.1,-0.2],
  [9,8,-8.7,0.8,0.1,0.4],
  [9,9,-12.9,10,-0.1,0.1],
  [10,0,-1.3,0,0.1,0],
  [10,1,-6.4,3.3,0,0],
  [10,2,0.2,0,0.1,0],
  [10,3,2,2.4,0.1,-0.2],
  [10,4,-1,5.3,0,0.1],
  [10,5,-0.6,-9.1,-0.3,-0.1],
  [10,6,-0.9,0.4,0,0.1],
  [10,7,1.5,-4.2,-0.1,0],
  [10,8,0.9,-3.8,-0.1,-0.1],
  [10,9,-2.7,0.9,0,0.2],
  [10,10,-3.9,-9.1,0,0],
  [11,0,2.9,0,0,0],
  [11,1,-1.5,0,0,0],
  [11,2,-2.5,2.9,0,0.1],
  [11,3,2.4,-0.6,0,0],
  [11,4,-0.6,0.2,0,0.1],
  [11,5,-0.1,0.5,-0.1,0],
  [11,6,-0.6,-0.3,0,0],
  [11,7,-0.1,-1.2,0,0.1],
  [11,8,1.1,-1.7,-0.1,0],
  [11,9,-1,-2.9,-0.1,0],
  [11,10,-0.2,-1.8,-0.1,0],
  [11,11,2.6,-2.3,-0.1,0],
  [12,0,-2,0,0,0],
  [12,1,-0.2,-1.3,0,0],
  [12,2,0.3,0.7,0,0],
  [12,3,1.2,1,0,-0.1],
  [12,4,-1.3,-1.4,0,0.1],
  [12,5,0.6,0,0,0],
  [12,6,0.6,0.6,0.1,0],
  [12,7,0.5,-0.1,0,0],
  [12,8,-0.1,0.8,0,0],
  [12,9,-0.4,0.1,0,0],
  [12,10,-0.2,-1,-0.1,0],
  [12,11,-1.3,0.1,0,0],
  [12,12,-0.7,0.2,-0.1,-0.1],
];

const N = 12,
  R = 6371.2;
const factorial = [1];
for (let k = 1; k <= 2 * N; k++) factorial[k] = k * factorial[k - 1];
// Fold Schmidt quasi-normalisation into the coefficients, leaving an ordinary
// associated Legendre recursion without the Condon–Shortley phase.
const terms = coefficients.map(([n, m, g, h, dg, dh]) => {
  const s = Math.sqrt(((m === 0 ? 1 : 2) * factorial[n - m]) / factorial[n + m]);
  return { n, m, g: s * g, h: s * h, dg: s * dg, dh: s * dh };
});

export function decimalYear(utcMs) {
  const year = new Date(utcMs).getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  return year + (utcMs - start) / (Date.UTC(year + 1, 0, 1) - start);
}

// Direct ECEF input (km) avoids confusing geodetic and geocentric latitude.
// Return the ECEF field in nT. The caller checks WGS84 height and validity epoch.
export function magneticField([x, y, z], year) {
  const r = Math.hypot(x, y, z),
    lon = Math.atan2(y, x);
  const c = z / r,
    s = Math.max(1e-12, Math.hypot(x, y) / r),
    dt = year - 2025;
  const cosm = [1],
    sinm = [0],
    f = [(R / r) ** 2];
  for (let m = 1; m <= N; m++) {
    cosm[m] = Math.cos(m * lon);
    sinm[m] = Math.sin(m * lon);
    f[m] = (f[m - 1] * R) / r;
  }
  // Triangular row-major storage. Differentiate the recurrence in colatitude
  // alongside P. At the poles s approaches zero from above so P(n,1)/s
  // retains its finite limit and all higher longitudinal terms vanish.
  const P = [1],
    D = [0];
  let radial = 0,
    south = 0,
    east = 0;
  for (const { n, m, g, h, dg, dh } of terms) {
    const i = P.length,
      a = i - n,
      k = 2 * n - 1;
    if (m === n) {
      P.push(k * s * P[a - 1]);
      D.push(k * (c * P[a - 1] + s * D[a - 1]));
    } else {
      const b = a - n + 1,
        t = m === n - 1 ? 0 : n + m - 1;
      P.push((k * c * P[a] - t * P[b]) / (n - m));
      D.push((k * (c * D[a] - s * P[a]) - t * D[b]) / (n - m));
    }
    const G = g + dt * dg,
      H = h + dt * dh,
      v = f[n] * (G * cosm[m] + H * sinm[m]);
    radial += (n + 1) * v * P[i];
    south -= v * D[i];
    east += (m * f[n] * (G * sinm[m] - H * cosm[m]) * P[i]) / s;
  }
  const meridian = radial * s + south * c;
  return [
    meridian * cosm[1] - east * sinm[1],
    meridian * sinm[1] + east * cosm[1],
    radial * c - south * s,
  ];
}

// Centred-dipole approximation for vertical geomagnetic cutoff rigidity. Use
// only the degree-1 field in this expression, not the full local field.
export function cutoffRigidity([x, y, z], year) {
  const dt = year - 2025;
  const a = terms[1].g + dt * terms[1].dg,
    b = terms[1].h + dt * terms[1].dh,
    c = terms[0].g + dt * terms[0].dg;
  const B = Math.hypot(a, b, c),
    r = Math.hypot(x, y, z);
  const sinLatitude = (a * x + b * y + c * z) / (r * B);
  return (
    (299792458 * B * 1e-9 * (R * 1e3) * (R / r) ** 2 * (1 - sinLatitude ** 2) ** 2) / (4 * 1e9)
  );
}
