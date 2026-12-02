import assert from 'node:assert/strict';
import { AU_LY, LY_KM } from '../src/interstellar-math.js';
import { searchUniverseLandmarks, universeScaleBar } from '../src/universe-explorer-ui.js';

for (const [queries, id] of [
  [['土星', 'SATURN'], 'Saturn'],
  [['木卫二', 'Europa', '欧罗巴'], 'Europa'],
  [['MILKY WAY', '银心', '银河系'], 'galaxy:mw'],
  [['M 31', 'ＮＧＣ　２２４', '仙女座星系', 'Andromeda'], 'galaxy:m31'],
]) {
  for (const query of queries) assert.equal(searchUniverseLandmarks(query)[0]?.id, id, query);
}
assert.deepEqual(searchUniverseLandmarks('does not name a sky object'), []);
assert(searchUniverseLandmarks('').every((object) => object?.id));

const units = new Map([
  ['km', 1 / LY_KM],
  ['AU', AU_LY],
  ['光年', 1],
  ['千光年', 1e3],
  ['百万光年', 1e6],
  ['十亿光年', 1e9],
]);
for (let i = -19; i <= 14; i += 0.07) {
  const lyPerPixel = 10 ** i;
  const bar = universeScaleBar(lyPerPixel);
  assert(bar.pixels >= 96 / 2.5 - 1e-8 && bar.pixels <= 96 + 1e-8);
  assert(Math.abs((bar.value * units.get(bar.unit)) / (lyPerPixel * bar.pixels) - 1) < 1e-12);
}
for (const invalid of [0, NaN, -2, Infinity]) assert.equal(universeScaleBar(invalid), null);
console.log(
  'universe UI: bilingual cross-catalogue search and focal-plane scale over 33 decades passed'
);
