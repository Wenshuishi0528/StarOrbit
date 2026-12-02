// node assets/universe/resolved/prepare.mjs <directory containing the source tables>
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const source = process.argv[2];
if (!source) throw Error('Supply the directory of LGGS TSV and OGLE text tables (see README.md).');
const text = (file) => readFileSync(join(source, file), 'utf8');
const files = readdirSync(source);
const missing = -32768;

function millimag(value) {
  return value && Number.isFinite(Number(value)) ? Math.round(Number(value) * 1000) : missing;
}

// Preserve the full source precision: hundredths of a second in RA and tenths
// of an arcsecond in Dec. The original LGGS identifier is recoverable verbatim.
function ticks(h, m, s, sign, d, dm, ds) {
  return [
    h * 1000000 + m * 10000 + Math.round(s * 100),
    (sign === '-' ? -1 : 1) * (d * 100000 + dm * 1000 + Math.round(ds * 10)),
  ];
}

function lggs(host) {
  const n = host === 'm31' ? 4 : 5;
  const parts = files
    .filter((f) => f.startsWith('part-' + n + '-'))
    .sort((a, b) => parseInt(a.split('-')[2]) - parseInt(b.split('-')[2]));
  const rows = [];
  for (const file of parts.length ? parts : ['table' + n + '.tsv']) {
    for (const row of text(file).split(/\r?\n/)) {
      if (!row.startsWith('J')) continue;
      const [id, v, bv] = row.split('\t').map((s) => s.trim());
      const m = /^J(\d\d)(\d\d)(\d\d\.\d\d)([+-])(\d\d)(\d\d)(\d\d\.\d)$/.exec(id);
      if (!m || !v || !bv) throw Error('Invalid LGGS row: ' + row);
      rows.push([...ticks(...m.slice(1)), millimag(v), millimag(bv)]);
    }
  }
  return rows;
}

function ogle(host) {
  const photometry = new Map();
  for (const file of files.filter((f) => f.startsWith(host + '-cep') && f.endsWith('.dat'))) {
    for (const row of text(file).trimEnd().split(/\r?\n/)) {
      if (!row) continue;
      const i = millimag(row.slice(19, 25).trim()),
        v = millimag(row.slice(26, 32).trim());
      if (photometry.has(row.slice(0, 17))) throw Error('Duplicate OGLE period entry');
      photometry.set(row.slice(0, 17), [v, v === missing || i === missing ? missing : v - i]);
    }
  }
  return text(host + '-ident.dat')
    .trimEnd()
    .split(/\r?\n/)
    .map((row) => {
      const id = row.slice(0, 17),
        mags = photometry.get(id);
      if (!mags) throw Error('Missing OGLE photometry file for ' + id);
      return [
        ...ticks(
          row.slice(28, 30),
          row.slice(31, 33),
          row.slice(34, 39),
          row[40],
          row.slice(41, 43),
          row.slice(44, 46),
          row.slice(47, 51)
        ),
        ...mags,
        +id.slice(-4),
      ];
    });
}

// Prefixes span the fields and favor brighter records. Use position hash only
// for LOD ordering; neither sky coordinates nor measured colors are randomized.
function priority(row) {
  let hash = Math.imul(row[0], 0x9e3779b1) ^ Math.imul(row[1], 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x21f0aaad);
  return (row[2] === missing ? 24000 : row[2]) + ((hash >>> 0) * 6200) / 2 ** 32;
}

for (const [host, expected] of Object.entries({ m31: 371781, m33: 146622, lmc: 4713, smc: 4954 })) {
  const cepheid = host.endsWith('mc');
  let rows = cepheid ? ogle(host) : lggs(host);
  if (rows.length !== expected)
    throw Error(host + ' rows ' + rows.length + ', expected ' + expected);
  const unique = new Set();
  rows = rows.filter((r) => {
    const id = cepheid ? r[4] : r[0] + ':' + r[1];
    if (unique.has(id)) return false;
    unique.add(id);
    return true;
  });
  if (unique.size !== ({ m31: 371511, m33: 146529 }[host] ?? expected))
    throw Error(host + ' repeated coordinates or identifiers');
  rows.sort((a, b) => priority(a) - priority(b) || a[0] - b[0] || a[1] - b[1]);
  const count = rows.length,
    data = Buffer.alloc(count * (cepheid ? 14 : 12));
  for (let i = 0; i < count; i++) {
    const [ra, dec, mag, color, id] = rows[i];
    data.writeInt32LE(ra, i * 4);
    data.writeInt32LE(dec, count * 4 + i * 4);
    data.writeInt16LE(mag, count * 8 + i * 2);
    data.writeInt16LE(color, count * 10 + i * 2);
    if (cepheid) data.writeUInt16LE(id, count * 12 + i * 2);
  }
  const output = {
    format: 1,
    host,
    count,
    inputCount: expected,
    gzip: gzipSync(data, { level: 9 }).toString('base64'),
  };
  writeFileSync(new URL(host + '.json', import.meta.url), JSON.stringify(output) + '\n');
  console.log(host, count, output.gzip.length);
}
