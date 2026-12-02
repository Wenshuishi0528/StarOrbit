import stars from '../assets/stars.json' with { type: 'json' };
import distances from '../assets/stellar-distances/catalog.json';
import chinesePhysicalStars from '../assets/chinese-sky/physical-stars.json' with { type: 'json' };
import {
  ensureSkyCulture,
  getSkyCulture,
  cultureStarName,
  cultureObjectLabel,
} from './sky-cultures.js';
import { buildSpatialCatalog } from './interstellar-math.js';

let cached;
// Both cultures' figures and names belong to this world, whichever is shown.
export const ensureInterstellarCatalog = () =>
  ensureSkyCulture('chinese').then(interstellarCatalog);
// Shared immutable buffers are built only on first entry, never per frame/view.
// Call after ensureInterstellarCatalog() has resolved.
export function interstellarCatalog() {
  if (cached) return cached;
  const extra = chinesePhysicalStars.additionalStars;
  const rows = [...stars, ...extra];
  const data = buildSpatialCatalog(rows, distances.rows);
  const key = (ra, dec) => `${(((ra % 360) + 360) % 360).toFixed(4)},${dec.toFixed(4)}`;
  const positions = new Map(rows.map(([hip, ra, dec]) => [key(ra, dec), `hip:${hip}`]));
  const formations = [];
  for (const culture of ['western', 'chinese']) {
    for (const item of getSkyCulture(culture).asterisms) {
      const segments = [],
        members = new Set();
      let total = 0;
      for (const path of item.lines || []) {
        let previous, previousKey;
        for (const point of path) {
          const coordinateKey = key(...point);
          if (coordinateKey === previousKey) continue;
          const index = data.byId.get(positions.get(coordinateKey));
          // Only the drawn members define the figure. A repeated endpoint
          // designates a single-star asterism, which needs a name but no line.
          if (index !== undefined) members.add(index);
          if (previousKey !== undefined) {
            total++;
            if (index !== undefined && previous !== undefined) segments.push([previous, index]);
          }
          previousKey = coordinateKey;
          previous = index;
        }
      }
      formations.push({ id: item.targetId, culture, item, segments, members: [...members], total });
    }
  }
  cached = { ...data, formations };
  return cached;
}
export function spatialStarName(catalog, index, language = 'zh', culture = 'western') {
  if (index === 0) return { zh: '太阳', en: 'Sun', ru: 'Солнце', fr: 'Soleil' }[language] || 'Sun';
  return (
    cultureStarName(catalog.hips[index], culture, language) ||
    cultureStarName(catalog.hips[index], 'western', language) ||
    `HIP ${catalog.hips[index]}`
  );
}
export const spatialFormationName = (formation, language) =>
  cultureObjectLabel(formation.item, language);
