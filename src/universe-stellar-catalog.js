import { hipsDirection, hipsMaxPixelRadius } from './sky-detail-math.js';

// The local file and live service use ESA Gaia DR3 astrometry at J2016.0.
export const STELLAR_RADIUS_DEG = 1;
export const STELLAR_PAGE_SIZE = 1500;
export const STELLAR_PAGE_LIMIT = 6;
const DEG = Math.PI / 180;
const TAP = 'https://dc.g-vo.org/tap/sync';
const LY_MAS = 3261.563777167433;
const STRIDE = 22;

export function unpackStellarCatalog(data) {
  const chars = atob(data.records);
  if (data.version !== 1 || data.count * STRIDE !== chars.length)
    throw Error('Invalid Gaia catalogue');
  const buffer = Uint8Array.from(chars, (s) => s.charCodeAt(0));
  const view = new DataView(buffer.buffer);
  const xyz = new Float32Array(data.count * 3),
    photometry = new Float32Array(data.count * 2);
  const ids = new BigUint64Array(data.count);
  for (let i = 0; i < data.count; i++) {
    const at = i * STRIDE;
    ids[i] = view.getBigUint64(at, true);
    for (let d = 0; d < 3; d++) xyz[3 * i + d] = view.getFloat32(at + 8 + d * 4, true);
    photometry[2 * i] = buffer[at + 20] / 10 - 3;
    photometry[2 * i + 1] = buffer[at + 21] === 255 ? 99 : buffer[at + 21] / 32 - 1.5;
  }
  const aliases = Uint8Array.from(atob(data.hipIds || ''), (s) => s.charCodeAt(0));
  const hipView = new DataView(aliases.buffer),
    hipIds = new BigUint64Array(aliases.byteLength / 8);
  for (let i = 0; i < hipIds.length; i++) hipIds[i] = hipView.getBigUint64(i * 8, true);
  return { ids, xyz, photometry, hipIds };
}

export function findGaiaId(ids, id) {
  let lo = 0,
    hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ids[mid] < id) lo = mid + 1;
    else hi = mid;
  }
  return lo < ids.length && ids[lo] === id ? lo : -1;
}

// The upper bits of DR3 source_id encode a nested HEALPix index. Bound the index scan
// before the exact cone predicate; otherwise ORDER BY may scan billions of rows. Include
// a generous 0.25° margin for the approximate direction encoded in the identifier.
function idIntervals(ra, dec) {
  const d = dec * DEG,
    l = ra * DEG,
    direction = [Math.cos(d) * Math.cos(l), Math.cos(d) * Math.sin(l), Math.sin(d)];
  const ranges = [];
  function visit(order, pixel) {
    const center = hipsDirection(order, pixel);
    const dot = center[0] * direction[0] + center[1] * direction[1] + center[2] * direction[2];
    if (dot < Math.cos((STELLAR_RADIUS_DEG + 0.25) * DEG + hipsMaxPixelRadius(order))) return;
    if (order < 6) {
      for (let c = 0; c < 4; c++) visit(order + 1, pixel * 4 + c);
      return;
    }
    const scale = 1n << BigInt(59 - order * 2);
    const a = BigInt(pixel) * scale,
      b = a + scale;
    const prev = ranges.at(-1);
    if (prev?.[1] === a) prev[1] = b;
    else ranges.push([a, b]);
  }
  for (let i = 0; i < 12; i++) visit(0, i);
  return ranges;
}
export function buildStellarQuery(
  ra,
  dec,
  afterId = 0n,
  interval = null,
  take = STELLAR_PAGE_SIZE + 1
) {
  if (
    !Number.isFinite(ra) ||
    !Number.isFinite(dec) ||
    ra < 0 ||
    ra >= 360 ||
    Math.abs(dec) > 90 ||
    typeof afterId !== 'bigint' ||
    afterId < 0n
  )
    throw Error('Invalid Gaia search');
  const columns =
    'source_id,ra,dec,parallax,phot_g_mean_mag,phot_bp_mean_mag-phot_rp_mean_mag AS bp_rp';
  const cone =
    'SIN(RADIANS(dec))*(' +
    Math.sin(dec * DEG).toFixed(15) +
    ')+COS(RADIANS(dec))*' +
    Math.cos(dec * DEG).toFixed(15) +
    '*COS(RADIANS(ra-' +
    ra.toFixed(8) +
    '))>=' +
    Math.cos(STELLAR_RADIUS_DEG * DEG).toFixed(15);
  const ranges = (interval ? [interval] : idIntervals(ra, dec)).filter(([, end]) => end > afterId);
  const clauses = ranges.map(
    ([start, end]) => '(source_id>=' + start + ' AND source_id<' + end + ')'
  );
  const bound = clauses.length
    ? ' AND source_id>=' +
      ranges[0][0] +
      ' AND source_id<' +
      ranges.at(-1)[1] +
      ' AND (' +
      clauses.join(' OR ') +
      ')'
    : ' AND 1=0';
  return (
    'SELECT TOP ' +
    take +
    ' ' +
    columns +
    ' FROM gaia.dr3lite WHERE ' +
    cone +
    bound +
    ' AND parallax_error>0 AND parallax>=5*parallax_error AND ruwe<1.4 AND phot_g_mean_mag IS NOT NULL AND source_id>' +
    afterId +
    ' ORDER BY source_id'
  );
}

export async function fetchStellarPage(ra, dec, afterId, signal) {
  const rows = [];
  // Query an ordered source-ID interval at a time; the range index prevents a dense cone
  // at the Galactic Centre from timing out while the service sorts the entire field.
  for (const interval of idIntervals(ra, dec)) {
    if (interval[1] <= afterId + 1n) continue;
    const take = STELLAR_PAGE_SIZE + 1 - rows.length;
    const query = buildStellarQuery(ra, dec, afterId, interval, take);
    const params = new URLSearchParams({
      request: 'doQuery',
      lang: 'ADQL',
      format: 'csv',
      maxrec: String(take),
      query,
    });
    const response = await fetch(TAP + '?' + params, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw Error('Gaia TAP HTTP ' + response.status);
    const page = parseStellarPage(await response.text());
    rows.push(...page.rows);
    if (page.more || rows.length > STELLAR_PAGE_SIZE)
      return { rows: rows.slice(0, STELLAR_PAGE_SIZE), more: true };
  }
  return { rows, more: false };
}

export function parseStellarPage(csv) {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  if (header.toLowerCase() !== 'source_id,ra,dec,parallax,phot_g_mean_mag,bp_rp')
    throw Error('Unexpected Gaia TAP response');
  const result = [];
  for (const line of lines) {
    const [identifier, ra, dec, parallax, g, bprp] = line.split(',');
    if (
      !/^\d{1,19}$/.test(identifier) ||
      ![ra, dec, parallax, g].every((v) => v !== '' && Number.isFinite(+v)) ||
      +ra < 0 ||
      +ra >= 360 ||
      Math.abs(+dec) > 90 ||
      +parallax <= 0
    )
      throw Error('Invalid Gaia record');
    const id = BigInt(identifier),
      distance = LY_MAS / +parallax,
      planar = distance * Math.cos(+dec * DEG);
    if (result.length && id <= result.at(-1).id) throw Error('Gaia rows out of order');
    result.push({
      id,
      xyz: [
        planar * Math.cos(+ra * DEG),
        planar * Math.sin(+ra * DEG),
        distance * Math.sin(+dec * DEG),
      ],
      g: +g,
      color: bprp && Number.isFinite(+bprp) ? +bprp : 99,
    });
  }
  return { rows: result.slice(0, STELLAR_PAGE_SIZE), more: result.length > STELLAR_PAGE_SIZE };
}

// For an off-Sun target the cone is centred on its heliocentric ICRS direction, even if the
// camera orbits behind it. At the Sun itself use the sight line continued into the background.
export function stellarSightline({ centerLy, camera }) {
  let [x, y, z] = centerLy;
  if (Math.hypot(x, y, z) < 0.00001) {
    const m = camera.matrixWorld.elements;
    x = -m[8];
    y = -m[9];
    z = -m[10];
  }
  const length = Math.hypot(x, y, z);
  if (!length) return null;
  return {
    ra: (Math.atan2(y, x) / DEG + 360) % 360,
    dec: Math.asin(Math.max(-1, Math.min(1, z / length))) / DEG,
    dir: [x / length, y / length, z / length],
  };
}
