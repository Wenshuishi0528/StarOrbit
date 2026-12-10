import { createWebbPlate } from './webb-plate.js';

// Every tile and preview is resolved by the build for the current distribution.
export function romanArchive(records = []) {
  const artworks = [];
  const providers = [];
  for (const { plate: calibration, tileUrls, videoUrl, ...record } of records) {
    const work = {
      ...record,
      source: 'roman',
      aliases: [...record.aliases, 'Roman', '罗曼', '罗曼空间望远镜'],
      released: '2026-12-07',
      videoUrl,
      zoomUrl:
        record.dzi &&
        'https://www.versa.stsci.edu/deepzoomimage?sourceUrl=' + encodeURIComponent(record.dzi),
    };
    if (calibration) {
      const plate = createWebbPlate(calibration);
      if (!plate || tileUrls.length !== calibration.at(-1))
        throw Error('Invalid Roman plate: ' + record.id);
      const [x, y, z] = plate.direction;
      work.providerId = 'roman-' + record.id;
      work.center = {
        raDeg: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360,
        decDeg: (Math.asin(z) * 180) / Math.PI,
      };
      work.fieldSizeArcmin = plate.fieldSizeArcmin;
      providers.push({
        ...work,
        id: work.providerId,
        artworkSlug: record.id,
        revision: '2026-12-07-v1',
        format: 'webp',
        archiveProfile: 'srgb',
        minOrder: 0,
        maxOrder: plate.maxOrder,
        licenseUrl: 'https://www.stsci.edu/copyright',
        plate,
        tileUrls,
      });
    }
    artworks.push(work);
  }
  return { artworks, providers };
}
