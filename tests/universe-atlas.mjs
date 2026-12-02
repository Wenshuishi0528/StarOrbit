import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Quaternion, Vector3 } from 'three';
import { UNIVERSE_LANDMARKS, universeStage } from '../src/universe-atlas-data.js';
import { galaxyAxes } from '../src/universe-atlas-galaxy.js';
import desi from '../assets/universe/desi-edr.json' with { type: 'json' };
import mrs from '../assets/universe/2mrs.json' with { type: 'json' };
import fuv from '../assets/universe/m31-fuv.json' with { type: 'json' };
import dust from '../assets/universe/m31-dust.json' with { type: 'json' };

// Both wavelengths must sample the same disk pixel when the view rotates.
assert.equal(fuv.size, dust.size);
for (const band of [fuv, dust]) {
  const pixels = Buffer.from(band.pixels, 'base64');
  assert.equal(pixels.length, band.size ** 2);
  assert.equal(pixels[0], 0);
  assert(new Set(pixels).size > 220);
}

assert.equal(desi.count, 9894);
assert.equal(mrs.count, 43134);
assert.equal(mrs.names.length, mrs.count * 16);
assert.equal(Buffer.from(mrs.ks, 'base64').length, mrs.count);
for (const dataset of [mrs, desi])
  assert.equal(Buffer.from(dataset.xyz, 'base64').length, dataset.count * 12);
assert.equal(Buffer.from(desi.ids, 'base64').length, desi.count * 8);
assert.deepEqual([...new Set(Buffer.from(desi.tracers, 'base64'))].sort(), [0, 1, 2, 3]);
const ids = Buffer.from(desi.ids, 'base64');
assert.equal(
  new Set(Array.from({ length: desi.count }, (_, i) => ids.readBigUInt64LE(i * 8))).size,
  desi.count
);
assert.deepEqual([0, 1, 5000, 3e5, 1e8, 2e9, 4.6e10].map(universeStage), [
  '太阳系',
  '太阳邻域',
  '银河系',
  '本星系群',
  '近邻星系',
  '大尺度结构',
  '可观测宇宙',
]);
assert.equal(new Set(UNIVERSE_LANDMARKS.map((o) => o.id)).size, 124);
for (const galaxy of UNIVERSE_LANDMARKS) {
  assert(galaxy.position.every(Number.isFinite));
  if (galaxy.shape === 'point') continue;
  const [x, y, z] = galaxyAxes(galaxy);
  assert(Math.abs(x.dot(y)) < 1e-8 && Math.abs(z.length() - 1) < 1e-8);
  assert(new Vector3().crossVectors(x, y).dot(z) > 0.999999);
}
const compiled = await build({
  entryPoints: ['src/universe-atlas.js'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
});
const { createUniverseAtlas } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64')
);
const atlas = createUniverseAtlas();
assert.equal(atlas.search('M 31')[0].id, 'galaxy:m31');
const [m31] = atlas.search('仙女座星系');
await atlas.loadStars('2MASS J01413509-8920041');
assert.equal(atlas.search('2MASS J01413509-8920041')[0].name, '2MASS J01413509-8920041');
const sightLine = new Vector3(...m31.position).normalize();
const [major, minor, normal] = galaxyAxes(m31);
assert(Math.abs(sightLine.dot(major)) < 1e-7);
assert(Math.abs(Math.abs(normal.dot(sightLine)) - Math.cos((77.5 * Math.PI) / 180)) < 1e-7);
assert(minor.dot(sightLine) > 0, 'positive SE minor axis points away from the Sun');
const fakeRenderer = { autoClear: true, render() {} };
const view = {
  width: 750,
  height: 500,
  aspect: 1.5,
  quaternion: new Quaternion(),
  distanceLy: 250000,
  fov: 43,
  centerLy: m31.position,
  selectedId: m31.id,
  pixelRatio: 1,
};
atlas.render(fakeRenderer, view);
assert.equal(fakeRenderer.autoClear, true);
assert.deepEqual(
  atlas.projectCandidates().find((p) => p.object.id === m31.id),
  { object: m31, x: 375, y: 250 }
);
assert.equal(atlas.pick(375, 250).id, m31.id);
await atlas.loadStars();
assert.equal(atlas.search('HIP 32349')[0].id, 'hip:32349');
assert(atlas.search('天狼').some((o) => o.id === 'hip:32349'));
assert(atlas.search('Sirius').some((o) => o.id === 'hip:32349'));
const dipper = atlas.search('北斗七星').find((o) => o.kind === 'asterism');
assert(dipper && dipper.focusDistanceLy > 10 && dipper.position.every(Number.isFinite));
assert(atlas.search('Big Dipper').some((o) => o.id === dipper.id));
const sirius = atlas.getObject('hip:32349');
assert(sirius && Math.abs(Math.hypot(...sirius.position) - 8.6) < 0.4);
atlas.render(fakeRenderer, {
  ...view,
  centerLy: sirius.position,
  selectedId: sirius.id,
  distanceLy: 0.001,
});
assert.equal(atlas.pick(375, 250).id, sirius.id);
atlas.render(fakeRenderer, {
  ...view,
  centerLy: dipper.position,
  selectedId: dipper.id,
  distanceLy: dipper.focusDistanceLy,
  constellationLines: true,
  skyCulture: 'chinese',
});
assert(atlas.projectCandidates().some((hit) => hit.object.id === dipper.id));
const neighborhood = {
  ...view,
  centerLy: [0, 0, 0],
  distanceLy: 29,
  fov: 84,
  selectedId: null,
  chartEnabled: true,
  constellationLines: true,
  labelDensity: 1,
};
let displayedPaths;
const chartRenderer = {
  autoClear: true,
  render(scene) {
    displayedPaths = scene.children.filter((node) => node.isLineSegments && node.visible);
  },
};
function chartLabels(settings) {
  atlas.render(chartRenderer, { ...neighborhood, ...settings });
  return atlas.projectCandidates().map(({ object }) => object);
}
const named = chartLabels({ figureNames: false });
assert(named.filter((o) => o.kind === 'star').length > 30, 'all measured named stars are eligible');
assert(named.every((o) => !o.name.startsWith('HIP ')));
const selectedChart = chartLabels({ selectedId: named.find((o) => o.id.startsWith('hip:')).id });
assert.equal(
  selectedChart.length,
  new Set(selectedChart.map((o) => o.id)).size,
  'one label per target'
);
const identifiers = chartLabels({ names: false, figureNames: false, catalogNames: true });
assert(identifiers.length > 30 && identifiers.every((o) => o.name.startsWith('HIP ')));
assert(
  chartLabels({ names: false, skyCulture: 'chinese' }).some(
    (o) => o.formation?.members.length === 1
  )
);
assert(chartLabels({ names: false, figureNames: false }).length === 0);
assert(chartLabels({ stars: false, names: false }).some((o) => o.kind === 'asterism'));
assert(displayedPaths.length > 0, 'measured chart geometry is independent of the star point layer');
const lines = displayedPaths[0].geometry.getAttribute('position').array;
for (let k = 0; k < lines.length; k += 3)
  assert(Math.hypot(lines[k], lines[k + 1], lines[k + 2]) > 0, 'no fictitious solar endpoint');
assert(chartLabels({ labelDensity: 0, figureNames: false }).length < named.length);
assert.deepEqual(chartLabels({ chartEnabled: false }), []);
assert.equal(displayedPaths.length, 0);
const surveysFrame = { ...view, centerLy: [0, 0, 0], selectedId: null, distanceLy: 2e9 };
let surveyCatalogs;
const surveyRenderer = {
  autoClear: true,
  render(scene) {
    const batch = scene.children.filter((node) => node.material?.defines?.SURVEY);
    if (batch.length) surveyCatalogs = batch;
  },
};
atlas.render(surveyRenderer, surveysFrame);
await new Promise((resolve) => setImmediate(resolve));
atlas.render(surveyRenderer, surveysFrame);
const distanceLayer = surveyCatalogs.find(
  (node) => node.geometry.attributes.position.count === mrs.count
);
assert(distanceLayer);
for (const distanceLy of [30, 3000, 150000, 5e6]) {
  atlas.render(surveyRenderer, { ...surveysFrame, distanceLy });
  assert(distanceLayer.visible && distanceLayer.material.uniforms.layerAlpha.value > 0.1);
}
atlas.render(surveyRenderer, { ...surveysFrame, backgroundGalaxies: false });
assert.equal(distanceLayer.visible, false);
const nearColors = distanceLayer.geometry.attributes.tint.array;
assert(new Set(nearColors.filter((value, i) => i % 3 === 0)).size > 100);
const expectedTags = ['类星体', '发射线星系', '亮红星系', '亮星系'];
for (const [index, name] of expectedTags.entries()) {
  const record = Buffer.from(desi.tracers, 'base64').indexOf(index);
  const object = atlas.getObject('survey:DESI:' + record);
  assert.equal(object.tracerName, name);
  assert.equal(object.name, 'DESI ' + ids.readBigUInt64LE(record * 8));
}
atlas.dispose();
assert.deepEqual(atlas.projectCandidates(), []);
console.log(
  'Passed atlas data, catalogue identities, off-axis projections, galaxy bases, picking and formation focus.'
);
