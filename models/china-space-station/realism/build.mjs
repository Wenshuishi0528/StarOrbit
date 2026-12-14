// node models/china-space-station/realism/build.mjs [destination.html]
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)),
  root = resolve(here, '../../..');
const dest = resolve(process.argv[2] ?? resolve(root, 'output/realism/viewer.html'));
const source = await build({
  entryPoints: [resolve(here, 'viewer.js')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  charset: 'utf8',
  legalComments: 'inline',
});
const packed = gzipSync(readFileSync(resolve(root, 'assets/station.glb')), { level: 2 });
const html = readFileSync(resolve(here, 'viewer.html'), 'utf8')
  .replace('VIEWER_JS', () => source.outputFiles[0].text.replaceAll('</script', '<\\/script'))
  .replace('CLOUD_DATA', () =>
    readFileSync(resolve(root, 'assets/earth/standard/cloud.jpg')).toString('base64')
  )
  .replace('GLB_DATA', () => packed.toString('base64'));
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, html);
console.log(dest, Math.round(html.length / 1e6) + ' MB');
