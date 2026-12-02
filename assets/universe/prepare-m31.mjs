// node assets/universe/prepare-m31.mjs <fuv|dust> <FITS cutout from README.md>
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const bands = {
  fuv: {
    checksum: '7b8d61e4ecf6668422ddd4a045f66ad80690653a89931b09d94be434251d2e20',
    softening: .00065, upper: .012,
    credit: 'GALEX / NASA / STScI (MAST); HiPS by M. Buga (CDS), CNRS/Unistra, ODbL 1.0. StarOrbit deprojection and display stretch.',
    source: 'https://doi.org/10.26093/cds/aladin/27bp-2en',
  },
  dust: {
    checksum: 'dfd6d9ee2d22544f37e97378abd2eb801cb8da93ff1664c514b6f6a31d6a238d',
    softening: 5.5, upper: 70,
    credit: 'AllWISE W3 / IPAC / NASA; WISE (UCLA, JPL/Caltech), NEOWISE (JPL/Caltech), funded by NASA. HiPS by T. Boch (CDS), CNRS/Unistra, ODbL 1.0. StarOrbit deprojection and display stretch.',
    source: 'https://doi.org/10.26093/cds/aladin/na1n-03',
  },
};
const [key, path] = process.argv.slice(2);
const band = bands[key];
if (!band || !path) throw Error('Usage: node assets/universe/prepare-m31.mjs <fuv|dust> <source.fits>');
const fits = fs.readFileSync(path);
const cards = {};
let offset = 0;
while (offset < fits.length) {
  const card = fits.toString('ascii', offset, offset + 80);
  offset += 80;
  const key = card.slice(0, 8).trim();
  if (key === 'END') break;
  if (card[8] === '=') cards[key] = card.slice(10).split('/')[0].trim().replaceAll("'", '').trim();
}
const data = fits.subarray(Math.ceil(offset / 2880) * 2880);
if (cards.BITPIX !== '-32' || cards.NAXIS1 !== '900' || cards.NAXIS2 !== '900' ||
    cards.CTYPE1 !== 'RA---TAN' || cards.CTYPE2 !== 'DEC--TAN' ||
    +cards.CRVAL1 !== 10.684792 || +cards.CRVAL2 !== 41.269056 ||
    +cards.CRPIX1 !== 450 || +cards.CRPIX2 !== 450 ||
    +cards.CDELT1 !== -0.0040013164669763 || +cards.CDELT2 !== 0.0040013164669763 ||
    createHash('sha256').update(data).digest('hex') !== band.checksum) {
  throw Error('Expected the specified 900 × 900 ICRS/TAN cutout in README.md');
}

const width = +cards.NAXIS1, height = +cards.NAXIS2;
const filtered = new Float32Array(width * height).fill(NaN);
const background = [];
for (let y = 1; y < height - 1; y++) {
  for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    // Suppress isolated foreground point sources while retaining extended structure.
    const cross = [i, i - 1, i + 1, i - width, i + width].map(k => data.readFloatBE(k * 4))
      .filter(Number.isFinite).sort((a, b) => a - b);
    if (cross.length < 3) continue;
    const value = cross[Math.floor(cross.length / 2)];
    filtered[i] = value;
    if (Math.hypot(x + 1 - cards.CRPIX1, y + 1 - cards.CRPIX2) > 400) background.push(value);
  }
}
background.sort((a,b) => a - b);
const sky = background[Math.floor(background.length / 2)];

function sample(x, y) {
  const left = Math.floor(x), bottom = Math.floor(y), fx = x - left, fy = y - bottom;
  let sum = 0;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const value = filtered[(bottom + row) * width + left + col];
      sum += (Number.isFinite(value) ? value : sky) * (col ? fx : 1 - fx) * (row ? fy : 1 - fy);
    }
  }
  return sum;
}

const rad = Math.PI / 180, pa = 37.7 * rad, incl = 77.5 * rad;
const normalizedRadius = Math.tan(177.83 / 120 * rad);
const size = 384, pixels = Buffer.alloc(size * size);
for (let row = 0; row < size; row++) {
  for (let col = 0; col < size; col++) {
    // Model units, +X along NE major axis, +Y on SE far side of the disk.
    const x = 2 * (col + .5) / size - 1, y = 2 * (row + .5) / size - 1;
    const r = Math.hypot(x, y);
    if (r >= 1) continue;
    // Forward-project the model point onto the original gnomonic tangent plane.
    const depth = 1 + normalizedRadius * y * Math.sin(incl);
    const east = (x * Math.sin(pa) + y * Math.cos(incl) * Math.cos(pa)) * normalizedRadius / depth;
    const north = (x * Math.cos(pa) - y * Math.cos(incl) * Math.sin(pa)) * normalizedRadius / depth;
    const px = +cards.CRPIX1 - 1 + east / (cards.CDELT1 * rad);
    const py = +cards.CRPIX2 - 1 + north / (cards.CDELT2 * rad);
    const emission = Math.max(0, sample(px, py) - sky);
    // Display intensity only. Preserve faint structure and bound isolated bright cores.
    const stretched = Math.min(1, Math.asinh(emission / band.softening) / Math.asinh(band.upper / band.softening));
    const edge = Math.min(1, (1 - r) / .045);
    pixels[row * size + col] = Math.round(255 * stretched * edge * edge * (3 - 2 * edge));
  }
}
const texture = {
  size, pixels: pixels.toString('base64'),
  credit: band.credit,
  source: band.source,
  license: 'https://opendatacommons.org/licenses/odbl/1-0/',
};
fs.writeFileSync(new URL('m31-' + key + '.json', import.meta.url), JSON.stringify(texture) + '\n');
