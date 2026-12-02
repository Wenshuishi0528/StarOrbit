import assert from 'node:assert/strict';
import { Scene, Vector3, Quaternion } from 'three';
import { createResolvedStarLayer } from '../src/universe-resolved-stars.js';
import { UNIVERSE_LANDMARKS } from '../src/universe-atlas-data.js';
import { galaxyAxes } from '../src/universe-atlas-galaxy.js';

const scene = new Scene();
const layer = createResolvedStarLayer(scene);
assert.equal(scene.children.length, 0);
await layer.preloadForQuery('M31');
assert.equal(scene.children.length, 0, 'ordinary searches never fetch the resolved catalogs');

assert.equal(layer.getObject(null), null);
assert.equal(layer.getObject(undefined), null);
const examples = [
  ['m31', 'LGGS J003701.92+401233.2', 19.862, -0.021, 371511],
  ['m33', 'LGGS J013146.16+301855.6', 19.555, 1.533, 146529],
  ['lmc', 'OGLE-LMC-CEP-0001', 18.154, 0.399, 4713],
  ['smc', 'OGLE-SMC-CEP-0001', 17.897, 0.583, 4954],
];
for (const [host, name, v, color, count] of examples) {
  await layer.preloadForQuery(name);
  const [star] = layer.search(name);
  assert(star, name);
  assert.equal(star.name, name);
  assert.equal(layer.getObject(star.id).name, name);
  assert.equal(star.magnitudeV, v);
  assert.equal(star.colorIndex, color);
  assert(star.focusDistanceLy > 100);
  const galaxy = UNIVERSE_LANDMARKS.find((o) => o.id === 'galaxy:' + host);
  const xyz = new Vector3(...star.position),
    center = new Vector3(...galaxy.position);
  if (host.endsWith('mc')) {
    assert(Math.abs(xyz.length() - center.length()) < 0.003);
  } else {
    assert(Math.abs(xyz.clone().sub(center).dot(galaxyAxes(galaxy)[2])) < 0.005);
  }
  assert(Math.abs((Math.atan2(xyz.y, xyz.x) * 180) / Math.PI - star.raDeg) < 0.000001);
  assert(Math.abs((Math.asin(xyz.z / xyz.length()) * 180) / Math.PI - star.decDeg) < 0.000001);
  const distanceLy = 3.2 * galaxy.radiusLy,
    q = new Quaternion(),
    eye = center.clone().add(new Vector3(0, 0, distanceLy));
  const frame = {
    centerLy: galaxy.position,
    width: 900,
    height: 600,
    fov: 46,
    quaternion: q,
    pixelRatio: 1,
    distanceLy,
  };
  layer.update(frame, eye);
  const node = scene.children.find((n) => n.geometry.attributes.position.count === count);
  assert(node.visible);
  if (!host.endsWith('mc')) assert(node.geometry.drawRange.count < count);
  assert(node.geometry.drawRange.count > 500, 'resolved sources also appear in normal mode');
  frame.allStars = true;
  layer.update(frame, eye);
  assert.equal(node.geometry.drawRange.count, count);
  // Telescope the camera onto an actual record; picking must identify the same record.
  frame.distanceLy = 500;
  frame.centerLy = star.position;
  eye.copy(xyz).add(new Vector3(0, 0, 500));
  layer.update(frame, eye);
  const projected = { x: 0, y: 0 },
    f = frame.height / (2 * Math.tan((frame.fov * Math.PI) / 360));
  const project = (x, y, z) => {
    const depth = eye.z - z;
    projected.x = 450 + ((x - eye.x) * f) / depth;
    projected.y = 300 - ((y - eye.y) * f) / depth;
    return (
      depth > 0 && projected.x >= 0 && projected.x <= 900 && projected.y >= 0 && projected.y <= 600
    );
  };
  assert.equal(layer.pick(450, 300, project, projected).object.name, name);
  frame.names = false;
  frame.catalogNames = true;
  const labels = layer.projectCandidates(project, projected, 8);
  assert(labels.length > 0 && labels.length <= 8);
  frame.stars = false;
  layer.update(frame, eye);
  assert.equal(layer.pick(450, 300, project, projected), null);
}
assert.equal(layer.search('OGLE-LMC-CEP-9999').length, 0);
const [rounded] = layer.search('LGGS J013334.03+303160.0');
assert.equal(
  rounded.name,
  'LGGS J013334.03+303160.0',
  'preserve the official identifier, including rounded sexagesimal seconds'
);
layer.dispose();
assert.equal(scene.children.length, 0);
console.log(
  'Resolved galaxy field stars: 527707 official identifiers, 4 host projections, lookup, LOD and picking passed.'
);
