// GAVO limits synchronous execution time. Retrieve disjoint indexed intervals and split
// any timed-out interval instead of accepting a truncated catalogue.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const exec = promisify(execFile);
const sample = 'random_index',
  local = 'parallax';
const select =
  'SELECT source_id,ra,dec,parallax,phot_g_mean_mag,phot_bp_mean_mag-phot_rp_mean_mag AS bp_rp FROM gaia.dr3lite WHERE ';
const quality =
  ' AND parallax>=5*parallax_error AND parallax_error>0 AND ruwe<1.4 AND phot_g_mean_mag IS NOT NULL';
const header = 'source_id,ra,dec,parallax,phot_g_mean_mag,bp_rp';
const cache = process.argv[2] || (await fs.mkdtemp(path.join(os.tmpdir(), 'starorbit-gaia-')));
await fs.mkdir(cache, { recursive: true });
const jobs = [];
for (let lo = 0; lo < 1000000; lo += 20000) jobs.push([sample, lo, lo + 20000]);
const boundaries = [
  10, 10.4, 10.8, 11.2, 11.6, 12, 12.5, 13, 13.5, 14, 15, 16, 17, 18, 20, 22.5, 25, 30, 40, 100000,
];
for (let i = 1; i < boundaries.length; i++) jobs.push([local, boundaries[i - 1], boundaries[i]]);
async function request(key, lo, hi) {
  const output = path.join(cache, key + '-' + lo + '-' + hi + '.csv');
  try {
    const saved = await fs.readFile(output, 'utf8');
    if (saved.startsWith(header + '\n')) return saved.trimEnd().split('\n').slice(1);
  } catch {}
  const query =
    select +
    key +
    '>=' +
    lo +
    ' AND ' +
    key +
    '<' +
    hi +
    quality +
    (key === local && hi <= 25 ? ' AND random_index<450000000' : '');
  const tmp = output + '.download';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await exec('curl', [
        '-fsSG',
        '--max-time',
        '60',
        '--data-urlencode',
        'request=doQuery',
        '--data-urlencode',
        'lang=ADQL',
        '--data-urlencode',
        'format=csv',
        '--data-urlencode',
        'maxrec=40000',
        '--data-urlencode',
        'query=' + query,
        '-o',
        tmp,
        'https://dc.g-vo.org/tap/sync',
      ]);
      const rows = (await fs.readFile(tmp, 'utf8')).trim().split(/\r?\n/);
      if (rows[0] !== header || rows.length >= 40001) throw Error('Invalid or truncated response');
      await fs.writeFile(output, rows.join('\n') + '\n');
      await fs.unlink(tmp);
      return rows.slice(1);
    } catch (error) {
      if (attempt === 0) await new Promise((r) => setTimeout(r, 1200));
      else if (hi - lo <= (key === sample ? 200 : 0.02)) throw error;
    }
  }
  const mid = key === sample ? Math.floor((hi + lo) / 2) : (lo + hi) / 2;
  return (await request(key, lo, mid)).concat(await request(key, mid, hi));
}
const data = { [sample]: [], [local]: [] };
let count = 0;
async function worker() {
  for (;;) {
    const job = jobs.shift();
    if (!job) return;
    const [key, lo, hi] = job;
    data[key].push(...(await request(key, lo, hi)));
    console.log(++count, key, lo, hi, data[key].length);
  }
}
await Promise.all([worker(), worker()]);
for (const [key, tag] of [
  [sample, 'sample'],
  [local, 'local'],
]) {
  await fs.writeFile(
    path.join(cache, 'stellar-' + tag + '.csv'),
    header + '\n' + data[key].join('\n') + '\n'
  );
}
await exec(process.execPath, [
  fileURLToPath(new URL('./stellar-prepare.mjs', import.meta.url)),
  cache,
  ...process.argv.slice(3, 4),
]).then((r) => console.log(r.stdout));
