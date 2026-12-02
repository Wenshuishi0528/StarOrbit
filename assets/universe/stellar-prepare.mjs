// Fetch both indexed Gaia subsets with stellar-fetch.mjs, then pack them here.
import { gunzipSync } from 'node:zlib';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
if (!process.argv[2])
  throw Error(
    'Pass a Gaia CSV cache directory or run node assets/universe/stellar-fetch.mjs to acquire both catalogue subsets.'
  );
const selection =
  'SELECT source_id,ra,dec,parallax,phot_g_mean_mag,phot_bp_mean_mag-phot_rp_mean_mag AS bp_rp FROM gaia.dr3lite WHERE ';
const quality =
  'parallax>=5*parallax_error AND parallax_error>0 AND ruwe<1.4 AND phot_g_mean_mag IS NOT NULL';
const subsets = [
  [
    'local',
    'parallax>=10 AND ' + quality + ' AND (parallax>=25 OR random_index<450000000)',
    250000,
  ],
  ['sample', 'random_index<1000000 AND ' + quality, 300000],
];
const records = new Map();
const subsetsCount = {};
for (const [key, criteria, limit] of subsets) {
  const csv = await fs.readFile(path.join(process.argv[2], 'stellar-' + key + '.csv'), 'utf8');
  const [head, ...rows] = csv.trim().split(/\r?\n/);
  if (
    head.toLowerCase() !== 'source_id,ra,dec,parallax,phot_g_mean_mag,bp_rp' ||
    rows.length >= limit ||
    !rows.length
  )
    throw Error('Invalid or truncated Gaia response: ' + key);
  subsetsCount[key] = rows.length;
  for (const line of rows) {
    const [id, ra, dec, plx, g, bprp] = line.split(',');
    if (
      !/^\d{1,19}$/.test(id) ||
      ![ra, dec, plx, g].every((v) => v && Number.isFinite(+v)) ||
      !(+plx > 0)
    )
      throw Error('Invalid Gaia row: ' + line);
    if (records.has(id)) continue;
    const lon = (+ra * Math.PI) / 180,
      lat = (+dec * Math.PI) / 180,
      d = 3261.563777167433 / +plx;
    records.set(id, {
      id: BigInt(id),
      x: d * Math.cos(lat) * Math.cos(lon),
      y: d * Math.cos(lat) * Math.sin(lon),
      z: d * Math.sin(lat),
      g: +g,
      color: bprp && Number.isFinite(+bprp) ? +bprp : null,
    });
  }
}
// Sorting by exact 64-bit source_id permits a binary search, including on the single-file build.
// ESA documents that DR3 and EDR3 source identifiers and astrometry are identical.
const hipUrl =
  'https://cdn.gea.esac.esa.int/Gaia/gedr3/cross_match/hipparcos2_best_neighbour/Hipparcos2BestNeighbour.csv.gz';
const hipGz = process.argv[3]
  ? await fs.readFile(process.argv[3])
  : await (async () => {
      const response = await fetch(hipUrl);
      if (!response.ok) throw Error('Hipparcos crossmatch HTTP ' + response.status);
      return Buffer.from(await response.arrayBuffer());
    })();
const cross = gunzipSync(hipGz)
  .toString('utf8')
  .split(/\r?\n/)
  .filter((l) => l && !l.startsWith('#'));
if (!cross.shift().startsWith('source_id,original_ext_source_id,'))
  throw Error('Unexpected Hipparcos columns');
const root = path.join(directory, '..');
const hipRows = JSON.parse(await fs.readFile(path.join(root, 'stars.json'), 'utf8'));
const extra = JSON.parse(
  await fs.readFile(path.join(root, 'chinese-sky/physical-stars.json'), 'utf8')
).additionalStars;
const ranges = new Map(
  JSON.parse(await fs.readFile(path.join(root, 'stellar-distances/catalog.json'), 'utf8')).rows.map(
    ([id, p, e]) => [id, p > 0 && e > 0 && e / p <= 0.1]
  )
);
const hips = new Set(
  hipRows
    .concat(extra)
    .filter(([id, , , mag]) => ranges.get(id) && Number.isFinite(mag))
    .map((r) => r[0])
);
const pairs = cross.map((line) => line.split(',', 2)).filter(([, hip]) => hips.has(+hip));
const hipIds = [...new Set(pairs.map((pair) => pair[0]))]
  .map(BigInt)
  .sort((a, b) => (a < b ? -1 : 1));
const hipBytes = Buffer.alloc(hipIds.length * 8);
hipIds.forEach((v, i) => hipBytes.writeBigUInt64LE(v, i * 8));
const ordered = [...records.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
const bytes = Buffer.alloc(ordered.length * 22);
for (let i = 0; i < ordered.length; i++) {
  const { id, x, y, z, g, color } = ordered[i],
    offset = i * 22;
  bytes.writeBigUInt64LE(id, offset);
  bytes.writeFloatLE(x, offset + 8);
  bytes.writeFloatLE(y, offset + 12);
  bytes.writeFloatLE(z, offset + 16);
  bytes[offset + 20] = Math.max(0, Math.min(255, Math.round((g + 3) * 10)));
  bytes[offset + 21] =
    color === null ? 255 : Math.max(0, Math.min(254, Math.round((color + 1.5) * 32)));
}
const output = {
  version: 1,
  count: ordered.length,
  hipIds: hipBytes.toString('base64'),
  overlap: hipIds.filter((id) => records.has(id.toString())).length,
  subsets: subsetsCount,
  queries: subsets.map(([_, q]) => selection + q),
  records: bytes.toString('base64'),
};
await fs.writeFile(path.join(directory, 'stellar-gaia.json'), JSON.stringify(output) + '\n');
console.log({ count: output.count, subsets: subsetsCount, bytes: bytes.length });
