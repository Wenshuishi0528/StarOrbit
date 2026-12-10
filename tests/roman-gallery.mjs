import assert from 'node:assert/strict';
import fs from 'node:fs';
import { romanArtworkNotes } from '../src/roman-reading.js';
import { romanArchive } from '../src/roman-gallery.js';
import { galleryEntry, createSkyImageIndex } from '../src/sky-image-index.js';
import { planSkyDetailSelection } from '../src/sky-detail-plan.js';
import { webbPlateTiles } from '../src/webb-plate.js';

const root = new URL('../assets/roman/', import.meta.url);
const records = JSON.parse(fs.readFileSync(new URL('catalog.json', root)));
const files = records.map((record) => {
  const dir = new URL(record.id + '/', root);
  if (record.video) {
    assert.equal(fs.readFileSync(new URL(record.video, dir)).toString('ascii', 4, 8), 'ftyp');
    return { ...record, videoUrl: record.video };
  }
  const coordinates = (f) => f.slice(0, -5).split('-').map(Number);
  const tileUrls = fs
    .readdirSync(dir)
    .filter((f) => /^\d+-\d+-\d+\.webp$/.test(f))
    .sort((a, b) => {
      const [i, x, y] = coordinates(a),
        [j, u, v] = coordinates(b);
      return i - j || y - v || x - u;
    });
  return { ...record, tileUrls };
});
const { artworks, providers } = romanArchive(files);
assert.equal(artworks.length, 7);
for (const work of artworks) {
  for (const language of [0, 1, 2, 3]) {
    const { image, method } = romanArtworkNotes(work, language);
    assert(image.length > 15 && method.length > 10);
  }
}
assert.equal(providers.length, 6);
assert.equal(artworks.find((w) => w.videoUrl).providerId, undefined);
const search = createSkyImageIndex(artworks);
assert.equal(search('', 'roman').length, 7);
assert.equal(search('roman', 'roman').length, 7);
assert.equal(search('M42', 'roman')[0].work.id, 'orion');
assert.equal(search('', 'recent').length, 0);
for (const provider of providers) {
  const p = provider.plate;
  const entry = galleryEntry({ work: artworks.find((w) => w.providerId === provider.id) });
  assert(Number.isFinite(entry.raDeg) && Number.isFinite(entry.decDeg));
  const angle = Math.atan2(p.direction[1], p.direction[0]);
  const view = {
    forward: p.direction,
    right: [Math.sin(angle), -Math.cos(angle), 0],
    up: [
      -p.direction[2] * Math.cos(angle),
      -p.direction[2] * Math.sin(angle),
      Math.hypot(...p.direction.slice(0, 2)),
    ],
    fovY: entry.fov,
    aspect: 1.5,
    pixelHeight: 1080,
  };
  const selection = planSkyDetailSelection(providers, view, 'roman', provider.id, 'blank');
  assert(selection.tiles.length && selection.tiles.every((t) => t.provider.id === provider.id));
  assert.deepEqual(planSkyDetailSelection(providers, view, 'recent', null, 'blank').tiles, []);
  for (const t of webbPlateTiles(provider)) {
    const tier = p.levels[t.order];
    assert.equal(
      t.url,
      t.order + '-' + (t.pixel % tier.cols) + '-' + Math.floor(t.pixel / tier.cols) + '.webp'
    );
    assert(t.key.startsWith(provider.id + '@') && t.key.endsWith('.webp'));
  }
}
console.log('Roman gallery: six registered fields, tile levels, source isolation and movie passed');
