// Positions use heliocentric J2000 equatorial axes in Julian light-years.
// The tabulated galaxies' optical extents and position angles are drawn from
// OpenNGC (Mattia Verga et al., CC BY-SA 4.0). Distances and model conventions
// are documented in assets/universe/README.md.
import nearby from '../assets/universe/nearby.json' with { type: 'json' };
import acknowledgment from '../assets/universe/desi-acknowledgment.json' with { type: 'json' };

export const UNIVERSE_CREDITS = [
  'M31: GALEX / NASA / STScI (MAST), HiPS by M. Buga (CDS); AllWISE W3 / IPAC / NASA (WISE: UCLA, JPL/Caltech; NEOWISE: JPL/Caltech), HiPS by T. Boch (CDS). CNRS/Unistra. Deprojected and display-stretched by StarOrbit. Maps: ODbL 1.0. https://doi.org/10.26093/cds/aladin/27bp-2en · https://doi.org/10.26093/cds/aladin/na1n-03 · https://opendatacommons.org/licenses/odbl/1-0/',
  'DESI Collaboration et al. (2024), The Early Data Release of the Dark Energy Spectroscopic Instrument, AJ 168, 58. EPO Visualization VAC v1.0. CC BY 4.0. Deterministic subsample, single-precision encoding. https://data.desi.lbl.gov/doc/releases/edr/vac/epoviz/ · https://creativecommons.org/licenses/by/4.0/',
  acknowledgment,
  'Gaia Collaboration / ESA / DPAC. Gaia DR3 astrometry and photometry at epoch J2016.0, via GAVO. DPAC is funded by national institutions, especially the parties to the Gaia Multilateral Agreement. Source selection, parallax distance estimates and compact encoding by StarOrbit. CC BY-NC 3.0 IGO. https://dc.g-vo.org/tableinfo/gaia.dr3lite · https://gaia.aip.de/metadata/gaiadr3/',
  'M31 and M33 fields: Massey et al. (2006), AJ 131, 2478, Local Group Galaxies Survey. Catalogue J/AJ/131/2478 via VizieR, CDS, Strasbourg. Sources merged by LGGS designation and mapped onto the model disk along their measured sightlines. https://doi.org/10.26093/cds/vizier.51312478',
  'Magellanic Clouds: OGLE Collection of Variable Stars, Classical Cepheids. Soszyński et al. (2015), Acta Astron. 65, 297, and (2017), 67, 103. StarOrbit places the measured sky directions at the nominal distance of each cloud. https://ogle.astrouw.edu.pl/ogle/ogle4/OCVS/',
  'Huchra et al. (2012), ApJS 199, 26. 2MASS Redshift Survey via NASA HEASARC. 43,134 galaxies with velocities 700–25,000 km/s, K_s photometry, approximate v/H₀ distance (H₀ = 70 km/s/Mpc). https://doi.org/10.1088/0067-0049/199/2/26',
  'McConnachie (2012), AJ 144, 4, January 2021 compilation. https://www3.cadc.hia.nrc-cnrc.gc.ca/en/community/nearby/',
  'Galaxy shapes are schematic. Selected sky positions and optical extents adapted from OpenNGC, Mattia Verga and contributors, CC BY-SA 4.0. https://github.com/mattiaverga/OpenNGC · https://creativecommons.org/licenses/by-sa/4.0/',
  'Milky Way schematic proportions: NASA/CXC and ESA. Distances to M31/M81/M87: NASA Hubble Messier Catalog. Stellar catalogue: Hipparcos, van Leeuwen (2007).',
].join('\n\n');

const degree = Math.PI / 180;
export function equatorialPosition(ra, dec, distance) {
  const planar = distance * Math.cos(dec * degree);
  return [
    planar * Math.cos(ra * degree),
    planar * Math.sin(ra * degree),
    distance * Math.sin(dec * degree),
  ];
}

// Same Galactic basis as the existing interstellar map. Here its transpose
// maps Galactic basis vectors into the equatorial world used by the camera.
export const GALACTIC_BASIS = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.44482963, 0.7469822445],
  [-0.867666149, -0.1980763734, 0.4559837762],
];

function galaxy(id, name, aliases, ra, dec, distance, majorArcmin, minorArcmin, pa, shape) {
  const radiusLy = distance * Math.tan((majorArcmin / 120) * degree);
  return {
    id: 'galaxy:' + id,
    name,
    aliases,
    kind: 'galaxy',
    position: equatorialPosition(ra, dec, distance),
    radiusLy,
    ra,
    dec,
    pa,
    ratio: minorArcmin / majorArcmin,
    ...(id === 'm31' ? { diskPA: 37.7, diskInclination: 77.5 } : {}),
    shape,
  };
}
export const UNIVERSE_LANDMARKS = [
  {
    id: 'galaxy:mw',
    name: '银河系',
    aliases: ['Milky Way', '银河', '银心', 'Galactic Centre', 'Sagittarius A*'],
    kind: 'galaxy',
    position: GALACTIC_BASIS[0].map((v) => v * 26000),
    radiusLy: 50000,
    shape: 'barred',
  },
  galaxy(
    'm31',
    '仙女座星系',
    ['Andromeda Galaxy', 'Andromeda', 'M31', 'NGC 224', '仙女星系'],
    10.684792,
    41.269056,
    2500000,
    177.83,
    69.66,
    35,
    'spiral'
  ),
  galaxy(
    'm33',
    '三角座星系',
    ['Triangulum Galaxy', 'Triangulum', 'M33', 'NGC 598'],
    23.462042,
    30.660222,
    2639000,
    62.09,
    36.73,
    23,
    'spiral'
  ),
  galaxy(
    'lmc',
    '大麦哲伦云',
    ['LMC', 'Large Magellanic Cloud', '大麦哲伦星云'],
    80.89375,
    -69.75611,
    165000,
    620,
    520,
    0,
    'irregular'
  ),
  galaxy(
    'smc',
    '小麦哲伦云',
    ['SMC', 'Small Magellanic Cloud', 'NGC 292', '小麦哲伦星云'],
    13.186583,
    -72.828611,
    208650,
    299.92,
    179.89,
    45,
    'irregular'
  ),
  galaxy(
    'm32',
    'M32',
    ['NGC 221', 'Le Gentil'],
    10.674292,
    40.865278,
    2626800,
    7.74,
    4.86,
    170,
    'elliptical'
  ),
  galaxy(
    'm110',
    'M110',
    ['NGC 205', 'Messier 110'],
    10.092,
    41.685306,
    2688000,
    16.22,
    9.59,
    170,
    'elliptical'
  ),
  galaxy(
    'ngc6822',
    'NGC 6822',
    ["Barnard's Galaxy", 'Barnard', '巴纳德星系'],
    296.240583,
    -14.803444,
    1497700,
    17.38,
    16.75,
    27,
    'irregular'
  ),
  galaxy(
    'm81',
    'M81',
    ["Bode's Galaxy", 'Bode', 'NGC 3031', '波德星系'],
    148.888208,
    69.065306,
    11600000,
    21.63,
    11.25,
    157,
    'spiral'
  ),
  galaxy(
    'm87',
    'M87',
    ['Virgo A', 'NGC 4486', '室女座A', '室女A'],
    187.705917,
    12.391111,
    54000000,
    7.11,
    6.67,
    153,
    'elliptical'
  ),
  ...nearby.map(([name, ra, dec, distance]) => ({
    id: 'galaxy:nearby:' + name,
    name,
    aliases: [],
    kind: 'galaxy',
    position: equatorialPosition(ra, dec, distance),
    radiusLy: 0,
    focusDistanceLy: 30000,
    shape: 'point',
  })),
];

export function universeStage(distanceLy) {
  if (distanceLy < 0.1) return '太阳系';
  if (distanceLy < 3500) return '太阳邻域';
  if (distanceLy < 180000) return '银河系';
  if (distanceLy < 7e6) return '本星系群';
  if (distanceLy < 6e8) return '近邻星系';
  if (distanceLy < 2e10) return '大尺度结构';
  return '可观测宇宙';
}

// Index order follows the DESI EDR EPO Viz TRACER field.
export const DESI_TRACERS = [
  { name: '类星体', color: '#bb92f4' },
  { name: '发射线星系', color: '#54c9df' },
  { name: '亮红星系', color: '#f18481' },
  { name: '亮星系', color: '#f8c96e' },
];

// Estimated redshift distance in millions of light years, from the observer.
export const NEARBY_DISTANCE_COLORS = [
  [33, '#ffda8d'],
  [260, '#ed9a79'],
  [520, '#ae93d6'],
  [1165, '#548acb'],
];
