import * as THREE from 'three';
import { getLanguage, t } from './i18n.js';
import { createUniverseStellarLayer } from './universe-stellar.js';
import { createResolvedStarLayer } from './universe-resolved-stars.js';
import { lazyData } from './lazy-data.js';
import { DESI_TRACERS, NEARBY_DISTANCE_COLORS, UNIVERSE_LANDMARKS } from './universe-atlas-data.js';
import {
  galaxyAxes,
  createGalaxyNoise,
  createGalaxyVolume,
  createGalaxyPass,
} from './universe-atlas-galaxy.js';

const stellarData = lazyData(
  async () => {
    const mod = await import('./interstellar-catalog.js');
    const catalog = await mod.ensureInterstellarCatalog();
    return { catalog, spatialStarName: mod.spatialStarName };
  },
  { label: '近邻恒星' }
);
const stellarSearch = lazyData(() => import('./xuntian-catalog.js'));
const nearbySurvey = lazyData(
  () => import('../assets/universe/2mrs.json', { with: { type: 'json' } })
);
const outerSurvey = lazyData(
  () => import('../assets/universe/desi-edr.json', { with: { type: 'json' } })
);
const byId = new Map(UNIVERSE_LANDMARKS.map((o) => [o.id, o]));
const landmarkGroups = UNIVERSE_LANDMARKS.filter((o) => o.shape !== 'point');
const SUN = {
  id: 'Sun',
  name: '太阳',
  aliases: ['Sun'],
  kind: 'star',
  position: [0, 0, 0],
  radiusLy: 0,
};
const axis = new THREE.Vector3();
const zero = [0, 0, 0];
const fade = (v, min, max) => THREE.MathUtils.smoothstep(v, min, max);
const logFade = (v, min, max) => fade(Math.log(Math.max(v, 1e-24)), Math.log(min), Math.log(max));
const fold = (value) =>
  String(value)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const vertex = `
attribute vec3 tint;
attribute float weight;
uniform vec3 eyeHigh,eyeLow;
uniform float pixels,dpr,layerAlpha,brightness;
#ifdef SURVEY
  uniform float footprint, mapStyle;
#endif
varying vec3 color;
varying float alpha;
#ifdef STAR
  attribute vec3 positionLow,photometry;
#endif
void main(){
  vec3 delta = (position-eyeHigh)-eyeLow;
  #ifdef STAR
    delta = (position-eyeHigh)+(positionLow-eyeLow);
  #endif
  vec3 view = mat3(viewMatrix)*delta;
  // Homogeneous clipping preserves the front hemisphere across AU to Gpc.
  gl_Position=projectionMatrix*vec4(view,1.);
  gl_Position.z=0.;
  float d=max(length(delta),1.e-12);
  color=tint; alpha=layerAlpha;
  #ifdef STAR
    float mag=photometry.x+5.*log(d/32.61563777)/log(10.);
    float bv=photometry.y;
    color=bv<0.1?vec3(.51,.70,1.):bv<.45?vec3(.78,.87,1.):bv<.91?vec3(1.,.87,.66):vec3(1.,.66,.4);
    alpha*=clamp(pow(10.,-.14*(mag-2.)),.08,1.)*(1.-smoothstep(8.,10.,mag));
    gl_PointSize=clamp(2.3+max(0.,5.8-mag)*.8,2.3,20.)*dpr;
  #elif defined(SURVEY)
    // Finite map symbols centered on each individual catalogue measurement.
    // Scale the faint density footprint with zoom and keep isolated records readable.
    float angularSize=min(6.,footprint*pixels/max(1.e-5,-view.z));
    gl_PointSize=(weight+angularSize*mapStyle)*dpr;
    color=mix(vec3(.65,.73,.85),color,mapStyle);
    alpha*=mix(clamp(.60+.24*(weight-3.),.48,1.),1.,mapStyle);
  #else
    gl_PointSize=max(1.,weight*dpr); alpha*=brightness*clamp(weight,0.,1.);
  #endif
}`;
const fragment = `varying vec3 color; varying float alpha;
void main(){
  float r=length(gl_PointCoord-.5)*2.;if(r>=1.||alpha<.0001)discard;
  #ifdef SURVEY
    float profile=(.76*exp(-13.*r*r)+.17*exp(-3.3*r*r))*(1.-smoothstep(.76,1.,r));
  #else
    float profile=exp(-3.2*r*r)*(1.-smoothstep(.76,1.,r));
  #endif
  gl_FragColor=vec4(color,clamp(alpha*profile,0.,1.));
  #include <colorspace_fragment>
}`;
const lineVertex = `uniform vec3 eyeHigh,eyeLow;void main(){
  vec3 delta=(position-eyeHigh)-eyeLow;
  gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*delta,1.);gl_Position.z=0.;
}`;
const lineFragment = `uniform float layerAlpha;uniform vec3 ink;void main(){
  gl_FragColor=vec4(ink,layerAlpha);
  #include <colorspace_fragment>
}`;

function geometryFor(xyz) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(xyz, 3));
  return geometry;
}
function batch(geometry, mode, color) {
  const uniforms = {
    eyeHigh: { value: new THREE.Vector3() },
    eyeLow: { value: new THREE.Vector3() },
    pixels: { value: 1 },
    dpr: { value: 1 },
    layerAlpha: { value: 1 },
    brightness: { value: 1 },
    ink: { value: new THREE.Color(color || 0xffffff) },
  };
  const lines = mode === 'LINE';
  const material = new THREE.ShaderMaterial({
    uniforms,
    defines: { [mode]: 1 },
    vertexShader: lines ? lineVertex : vertex,
    fragmentShader: lines ? lineFragment : fragment,
    defaultAttributeValues: { tint: [1, 1, 1], weight: [1] },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: mode === 'SURVEY' ? THREE.NormalBlending : THREE.AdditiveBlending,
  });
  const node = lines
    ? new THREE.LineSegments(geometry, material)
    : new THREE.Points(geometry, material);
  node.frustumCulled = false;
  return node;
}
function bytes(encoded) {
  return Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
}
function packedSurvey(data, source) {
  const xyz = new Float32Array(bytes(data.xyz).buffer);
  const tags = data.tracers ? bytes(data.tracers) : null;
  const ks = data.ks ? bytes(data.ks) : null;
  const ids = data.ids ? new DataView(bytes(data.ids).buffer) : null;
  const colors = new Float32Array(xyz.length),
    sizes = new Float32Array(data.count);
  const palette = DESI_TRACERS.map(({ color }) => new THREE.Color(color));
  const stops = NEARBY_DISTANCE_COLORS.map(([distance, color]) => [
    distance,
    new THREE.Color(color),
  ]);
  const tint = new THREE.Color();
  for (let i = 0; i < data.count; i++) {
    const k = i * 3;
    if (tags) tint.copy(palette[tags[i]]);
    else {
      const distance = Math.hypot(xyz[k], xyz[k + 1], xyz[k + 2]);
      let band = 1;
      while (band < stops.length - 1 && distance > stops[band][0]) band++;
      const [near, warm] = stops[band - 1],
        [far, cool] = stops[band];
      tint.lerpColors(warm, cool, THREE.MathUtils.clamp((distance - near) / (far - near), 0, 1));
    }
    tint.toArray(colors, k);
    sizes[i] = ks
      ? THREE.MathUtils.clamp(3.65 + (11.75 - (ks[i] === 255 ? 11.75 : ks[i] / 16)) * 0.95, 3, 8.5)
      : tags?.[i] === 0
        ? 5.6
        : 4.6;
  }
  const geo = geometryFor(xyz);
  geo.setAttribute('tint', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('weight', new THREE.BufferAttribute(sizes, 1));
  const node = batch(geo, 'SURVEY');
  node.material.uniforms.mapStyle = { value: 1 };
  node.material.uniforms.footprint = { value: tags ? 0.017 : 0.8 };
  return { node, source, xyz, ids, tags, names: data.names, unit: source === 'DESI' ? 1e9 : 1e6 };
}
function horizonGeometry() {
  const points = [];
  for (let plane = 0; plane < 3; plane++)
    for (let i = 0; i < 180; i++) {
      for (const n of [i, i + 1]) {
        const p = [0, 0, 0];
        p[plane] = Math.cos((n * Math.PI) / 90);
        p[(plane + 1) % 3] = Math.sin((n * Math.PI) / 90);
        points.push(...p);
      }
    }
  return geometryFor(new Float32Array(points));
}

export function createUniverseAtlas() {
  const scene = new THREE.Scene(),
    surveyScene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10);
  const eye = new THREE.Vector3(),
    scratch = new THREE.Vector3(),
    projected = new THREE.Vector3();
  const supplemental = createUniverseStellarLayer();
  scene.add(supplemental.group);
  const resolvedStars = createResolvedStarLayer(scene);
  const galaxies = new Map(),
    constellations = new Map(),
    surveys = new Map(),
    figures = new Map();
  let highlight = null,
    highlightedId = null;
  let stars = null,
    catalogue = null,
    namedStar = null,
    horizon = null,
    galaxyNoise = null,
    galaxyPass = null,
    frame = null,
    disposed = false,
    lastCulture = 'western';
  let labelObjects = [],
    labelStars = [],
    catalogIdentifiers = [],
    labelStarKey = '',
    projectedChartKey = '',
    projectedChart = [],
    chartOpacity = 0,
    starsAlpha = 0,
    galaxiesAlpha = 0,
    sampleSearch = null;
  const projectedDisks = [];
  function add(node) {
    scene.add(node);
    return node;
  }
  function installStars(loaded) {
    if (!loaded || catalogue || disposed) return;
    catalogue = loaded.catalog;
    namedStar = loaded.spatialStarName;
    const geo = geometryFor(catalogue.high);
    geo.setAttribute('positionLow', new THREE.BufferAttribute(catalogue.low, 3));
    geo.setAttribute('photometry', new THREE.BufferAttribute(catalogue.photometry, 3));
    stars = add(batch(geo, 'STAR'));
    for (const formation of catalogue.formations) {
      if (!formation.members.length) continue;
      const middle = new THREE.Vector3();
      for (const i of formation.members) middle.add(scratch.fromArray(catalogue.positions, i * 3));
      middle.divideScalar(formation.members.length);
      let radius = 0;
      for (const i of formation.members)
        radius = Math.max(radius, middle.distanceTo(scratch.fromArray(catalogue.positions, i * 3)));
      const { item, id } = formation;
      const aliases = [
        item.zh,
        item.en,
        item.ru,
        item.fr,
        item.pinyin,
        ...Object.values(item.names || {}),
        ...(item.aliases || []),
      ].filter(Boolean);
      if (item.zh === '北斗') aliases.push('北斗七星', 'Big Dipper');
      figures.set(id, {
        id,
        name: item.zh,
        aliases,
        kind: 'asterism',
        position: middle.toArray(),
        radiusLy: 0,
        focusDistanceLy: Math.max(1, radius * 3.5),
        formation,
        terms: aliases.map(fold),
      });
    }
  }
  async function loadStars(query = '') {
    if (/^(?:2MAS[XS]\s*J?\s*)?\d{8}[+-]\d{7}$/i.test(String(query).trim())) {
      await nearbySurvey.load();
      if (!disposed && !surveys.has('2MRS')) {
        const node = installSurvey('2MRS', nearbySurvey);
        if (node) node.node.visible = false;
      }
    }
    const [loaded, searchModule] = await Promise.all([
      stellarData.load(),
      stellarSearch.load(),
      supplemental.preloadForQuery(query),
      resolvedStars.preloadForQuery(query),
    ]);
    if (!disposed) {
      installStars(loaded);
      sampleSearch = searchModule.searchXuntianTargets;
    }
  }
  function starObject(i, culture = lastCulture) {
    if (i === 0) return SUN;
    if (!catalogue || i === undefined) return null;
    const name = namedStar(catalogue, i, getLanguage(), culture);
    return {
      id: 'hip:' + catalogue.hips[i],
      name,
      aliases: ['HIP ' + catalogue.hips[i]],
      kind: 'star',
      position: Array.from(catalogue.positions.subarray(i * 3, i * 3 + 3)),
      radiusLy: catalogue.photometry[i * 3 + 2],
    };
  }
  function surveyObject(s, i) {
    const k = i * 3;
    const identification = s.ids ? s.ids.getBigUint64(i * 8, true).toString() : null;
    const xyz = [s.xyz[k] * s.unit, s.xyz[k + 1] * s.unit, s.xyz[k + 2] * s.unit];

    return {
      id: 'survey:' + s.source + ':' + i,
      name: identification
        ? 'DESI ' + identification
        : '2MASS J' + s.names.slice(i * 16, i * 16 + 16),
      aliases: [],
      kind: 'survey',
      tracerName: s.tags ? DESI_TRACERS[s.tags[i]].name : '星系',
      position: xyz,
      radiusLy: 0,
    };
  }
  function getObject(id) {
    if (id === 'Sun') return SUN;
    if (byId.has(id)) return byId.get(id);
    if (figures.has(id)) {
      const o = figures.get(id);
      return {
        ...o,
        name: o.formation.item.names?.[getLanguage()] || o.formation.item[getLanguage()] || o.name,
      };
    }
    if (id?.startsWith('survey:')) {
      const [, source, index] = id.split(':');
      const s = surveys.get(source),
        i = Number(index);
      return s && Number.isInteger(i) && i >= 0 && i < s.xyz.length / 3 ? surveyObject(s, i) : null;
    }
    return (
      starObject(catalogue?.byId.get(id)) ||
      supplemental.getObject(id) ||
      resolvedStars.getObject(id)
    );
  }
  function search(query, limit = 10) {
    const term = fold(query);
    if (!term) return [];
    const hits = UNIVERSE_LANDMARKS.map((object) => {
      const names = [object.name, t(object.name), ...object.aliases].map(fold);
      const score = names.some((n) => n === term)
        ? 0
        : names.some((n) => n.startsWith(term))
          ? 1
          : names.some((n) => n.includes(term))
            ? 2
            : 3;
      return { object, score };
    })
      .filter((hit) => hit.score < 3)
      .sort((a, b) => a.score - b.score)
      .map((hit) => hit.object);
    const exactFigures = [],
      otherFigures = [];
    for (const figure of figures.values()) {
      if (figure.terms.includes(term)) exactFigures.push(getObject(figure.id));
      else if (figure.terms.some((name) => name.includes(term)))
        otherFigures.push(getObject(figure.id));
    }
    hits.push(...exactFigures);
    const designation = String(query)
      .trim()
      .match(/^(?:2MAS[XS]\s*J?\s*)?(\d{8}[+-]\d{7})$/i);
    if (designation) {
      const local = surveys.get('2MRS');
      const offset = local?.names.indexOf(designation[1]) ?? -1;
      if (offset >= 0 && offset % 16 === 0) hits.unshift(surveyObject(local, offset / 16));
    }
    const hip = term.match(/^hip(\d+)$/);
    if (hip) {
      const s = getObject('hip:' + Number(hip[1]));
      if (s) hits.unshift(s);
    } else if (sampleSearch) {
      for (const hit of sampleSearch(query, getLanguage(), Math.max(32, limit * 3), lastCulture)) {
        if (!hit.id.startsWith('hip:')) continue;
        const object = getObject(hit.id);
        if (object) hits.push(object);
      }
    }
    return [
      ...hits,
      ...supplemental.search(query, limit),
      ...resolvedStars.search(query, limit),
      ...otherFigures,
    ].slice(0, limit);
  }
  function place(node, anchor, unit, alpha) {
    node.visible = alpha > 0.001;
    if (!node.visible) return;
    const u = node.material.uniforms;
    scratch.copy(eye);
    if (anchor !== zero) scratch.sub(axis.fromArray(anchor));
    scratch.divideScalar(unit);
    u.eyeHigh.value.set(Math.fround(scratch.x), Math.fround(scratch.y), Math.fround(scratch.z));
    u.eyeLow.value.copy(scratch).sub(u.eyeHigh.value);
    u.layerAlpha.value = alpha;
    u.pixels.value = frame.height / (2 * Math.tan((frame.fov * Math.PI) / 360));
    u.dpr.value = frame.pixelRatio || 1;
  }
  function makeFormation(culture, selected = null) {
    const xyz = [];
    for (const item of catalogue.formations) {
      if (selected ? item.id !== selected : item.culture !== culture) continue;
      for (const pair of item.segments)
        for (const i of pair) {
          const k = i * 3;
          xyz.push(catalogue.positions[k], catalogue.positions[k + 1], catalogue.positions[k + 2]);
        }
    }
    return add(batch(geometryFor(new Float32Array(xyz)), 'LINE', selected ? 0xffce73 : 0x789bb8));
  }
  const landmarkGeo = geometryFor(
    new Float32Array(UNIVERSE_LANDMARKS.flatMap((o) => o.position.map((v) => v / 1e6)))
  );
  const weights = Float32Array.from(UNIVERSE_LANDMARKS, (o) => (o.shape === 'point' ? 3.2 : 5));
  landmarkGeo.setAttribute('weight', new THREE.BufferAttribute(weights, 1));
  const landmarkDots = add(batch(landmarkGeo, 'MARK'));
  const solarMarkerGeo = geometryFor(new Float32Array([0, 0, 0]));
  solarMarkerGeo.setAttribute('tint', new THREE.Float32BufferAttribute([1, 0.78, 0.4], 3));
  solarMarkerGeo.setAttribute('weight', new THREE.Float32BufferAttribute([4], 1));
  const solarMarker = add(batch(solarMarkerGeo, 'MARK'));
  function installSurvey(source, data) {
    const loaded = data.get();
    if (!loaded) return null;
    const catalog = packedSurvey(loaded.default, source);
    surveys.set(source, catalog);
    surveyScene.add(catalog.node);
    return catalog;
  }
  function showSurveys(source, data, display, mapStyle = 1) {
    const s = surveys.get(source) || (display > 0.001 && installSurvey(source, data));
    if (s) {
      place(s.node, zero, s.unit, display);
      s.node.material.uniforms.mapStyle.value = mapStyle;
    }
  }
  function render(renderer, view) {
    if (disposed) return;
    frame = view;
    const { distanceLy, centerLy, quaternion, width, height, selectedId, opacity = 1 } = view;
    camera.quaternion.copy(quaternion);
    camera.aspect = view.aspect || width / height;
    camera.fov = view.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    eye.set(0, 0, distanceLy).applyQuaternion(quaternion).add(scratch.fromArray(centerLy));
    const extent = eye.length(),
      context = Math.max(extent, distanceLy);
    lastCulture = view.skyCulture === 'chinese' ? 'chinese' : 'western';
    supplemental.update({
      eye,
      camera,
      centerLy,
      distanceLy,
      width,
      height,
      pixelRatio: view.pixelRatio,
      centerId: view.centerId,
      enabled: view.stars !== false && (view.allStars || extent > 0.025),
      full: view.allStars === true,
      online: view.onlineStars === true,
      opacity: view.allStars ? 1 : opacity * logFade(extent, 0.025, 0.16),
      catalogNames: view.catalogNames,
    });
    resolvedStars.update(view, eye);
    const stellarContext = (1 - logFade(extent, 1700, 7500)) * opacity;
    chartOpacity = view.chartEnabled === false ? 0 : stellarContext;
    starsAlpha = view.stars === false ? 0 : stellarContext;
    if (stellarContext > 0.001) installStars(stellarData.get());
    if (stars) place(stars, zero, 1, starsAlpha);
    const useLines = stars && view.constellationLines && chartOpacity > 0.02;
    if (useLines && !constellations.has(lastCulture))
      constellations.set(lastCulture, makeFormation(lastCulture));
    for (const [culture, lines] of constellations)
      place(lines, zero, 1, useLines && culture === lastCulture ? chartOpacity * 0.24 : 0);
    const activeFigure = figures.has(selectedId)
      ? selectedId
      : figures.has(view.centerId)
        ? view.centerId
        : null;
    if (activeFigure !== highlightedId) {
      if (highlight) {
        scene.remove(highlight);
        highlight.geometry.dispose();
        highlight.material.dispose();
        highlight = null;
      }
      highlightedId = activeFigure;
      if (activeFigure && figures.get(activeFigure).formation.segments.length)
        highlight = makeFormation(null, activeFigure);
    }
    if (highlight) place(highlight, zero, 1, chartOpacity * 0.91);
    galaxiesAlpha = logFade(context, 500, 4400) * opacity;
    projectedDisks.length = 0;
    // Near a tiny galaxy a close-up must keep the local group layers available.
    for (let i = 0; i < landmarkGroups.length; i++) {
      const o = landmarkGroups[i];
      const separation = eye.distanceTo(scratch.fromArray(o.position));
      const pixels =
        (o.radiusLy * height) /
        (Math.max(1, separation) * 2 * Math.tan((view.fov * Math.PI) / 360));
      let cloud = galaxies.get(o.id);
      const a =
        o.id === 'galaxy:mw' && view.milky === false ? 0 : galaxiesAlpha * fade(pixels, 1.5, 8);
      const markerSize = Math.fround(5 * (1 - fade(pixels, 3, 10)));
      if (weights[i] !== markerSize) {
        weights[i] = markerSize;
        landmarkGeo.attributes.weight.needsUpdate = true;
      }
      if (a > 0.002 && !cloud) {
        galaxyNoise ??= createGalaxyNoise();
        galaxyPass ??= createGalaxyPass();
        cloud = createGalaxyVolume(o, i, galaxyNoise, galaxyPass.invalidate);
        galaxyPass.scene.add(cloud);
        galaxies.set(o.id, cloud);
      }
      if (cloud) {
        cloud.renderOrder = -separation;
        cloud.userData.place(eye, a, pixels);
        if (a > 0.3 && pixels > 32 && separation > o.radiusLy) {
          cloud.userData.labelAxes ??= galaxyAxes(o);
          projectedDisks.push({ galaxy: o, axes: cloud.userData.labelAxes });
        }
      }
    }
    const markAlpha = logFade(context, 18000, 80000) * (1 - logFade(context, 4e7, 8e8)) * opacity;
    place(landmarkDots, zero, 1e6, markAlpha * 0.7);
    place(
      solarMarker,
      zero,
      1,
      logFade(context, 1200, 6000) * (1 - logFade(context, 4e6, 3e7)) * opacity
    );
    showSurveys(
      '2MRS',
      nearbySurvey,
      (view.backgroundGalaxies === false ? 0 : logFade(context, 0.04, 12)) *
        (1 - logFade(context, 3e9, 2e10)) *
        (0.52 + 0.22 * logFade(context, 1500, 90000)) *
        opacity,
      logFade(context, 3e6, 2.5e7)
    );
    showSurveys(
      'DESI',
      outerSurvey,
      (view.backgroundGalaxies === false ? 0 : 1) * logFade(context, 1.1e8, 1.2e9) * 0.87 * opacity
    );
    const outerAlpha = logFade(context, 9e9, 4.5e10) * 0.23 * opacity;
    if (outerAlpha && !horizon) horizon = add(batch(horizonGeometry(), 'LINE', 0x89a1b6));
    if (horizon) place(horizon, zero, 46.3e9, outerAlpha);
    const selected = getObject(selectedId);
    labelObjects = [selected, view.centerId !== selectedId ? getObject(view.centerId) : null];
    if (context < 2e7 && view.names !== false) labelObjects.push(SUN);
    if (galaxiesAlpha > 0.05 && view.deepSkyNames !== false)
      labelObjects.push(
        ...UNIVERSE_LANDMARKS.filter((o) => landmarkDots.visible || galaxies.get(o.id)?.visible)
      );
    labelObjects = labelObjects.filter(Boolean);
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      if (surveyScene.children.some((node) => node.visible)) renderer.render(surveyScene, camera);
      galaxyPass?.render(renderer, camera, eye, frame);
      renderer.render(scene, camera);
    } finally {
      renderer.autoClear = autoClear;
    }
  }
  function projectXYZ(x, y, z) {
    // Rebase in double precision before perspective division. The atlas uses
    // angular clipping so there is no artificial near plane for picking.
    const rotation = camera.matrixWorldInverse.elements;
    const dx = x - eye.x,
      dy = y - eye.y,
      dz = z - eye.z;
    const depth = -(rotation[2] * dx + rotation[6] * dy + rotation[10] * dz);
    if (depth <= 0) return false;
    const cameraScale = camera.projectionMatrix.elements;
    const nx = ((rotation[0] * dx + rotation[4] * dy + rotation[8] * dz) / depth) * cameraScale[0],
      ny = ((rotation[1] * dx + rotation[5] * dy + rotation[9] * dz) / depth) * cameraScale[5];
    if (Math.abs(nx) > 1.001 || Math.abs(ny) > 1.001) return false;
    projected.set(((nx + 1) * frame.width) / 2, ((1 - ny) * frame.height) / 2, 0);
    return true;
  }
  // Keep farther labels out of a bright foreground disk while orbiting it.
  function behindDisk(object) {
    if (!projectedDisks.length || object.id === frame.centerId || object.id === frame.selectedId)
      return false;
    const ray = new THREE.Vector3().fromArray(object.position).sub(eye);
    const distance = ray.length();
    if (!distance) return false;
    ray.divideScalar(distance);
    for (const { galaxy, axes } of projectedDisks) {
      if (
        object.id === galaxy.id ||
        scratch.fromArray(object.position).distanceTo(axis.fromArray(galaxy.position)) <=
          galaxy.radiusLy
      )
        continue;
      scratch.fromArray(galaxy.position).sub(eye);
      const crossing = scratch.dot(ray);
      if (crossing <= 0 || crossing >= distance) continue;
      const radius = galaxy.radiusLy * 0.7;
      const flat = galaxy.shape === 'elliptical' ? 0.7 : 0.12;
      let a = 0,
        b = 0,
        c = 0;
      for (let d = 0; d < 3; d++) {
        const extent = radius * (d === 2 ? flat : 1);
        const p = scratch.dot(axes[d]) / extent,
          v = ray.dot(axes[d]) / extent;
        a += v * v;
        b += p * v;
        c += p * p;
      }
      if (a > 0 && b / a < distance && c - (b * b) / a < 1) return true;
    }
    return false;
  }
  function projectCandidates() {
    if (!frame || disposed || frame.chartEnabled === false) return [];
    const result = [],
      seen = new Set();
    for (const o of labelObjects) {
      if (seen.has(o.id) || !projectXYZ(...o.position) || behindDisk(o)) continue;
      seen.add(o.id);
      result.push({ object: o, x: projected.x, y: projected.y });
    }
    const extra = [];
    if (frame.catalogNames && frame.stars !== false) {
      const limit = Math.round(12 + 100 * (frame.labelDensity ?? 0.95));
      extra.push(
        ...resolvedStars.projectCandidates(projectXYZ, projected, limit),
        ...supplemental.projectCandidates(limit)
      );
    }
    const chart = catalogue && chartOpacity > 0.15 ? projectChartLabels() : [];
    // Interleave catalog IDs with the bright-star chart so either layer can win
    // free space. An explicitly selected source may also occur in its dataset.
    function append(label) {
      if (!label || seen.has(label.object.id)) return;
      seen.add(label.object.id);
      result.push(label);
    }
    for (let i = 0; i < chart.length || i < extra.length * 3; i++) {
      append(chart[i]);
      if (i % 3 === 2) append(extra[(i - 2) / 3]);
    }
    return result;
  }
  function projectChartLabels() {
    const viewKey = [
      frame.width,
      frame.height,
      camera.aspect,
      frame.fov,
      eye.x,
      eye.y,
      eye.z,
      ...camera.quaternion.toArray(),
      frame.labelDensity,
      frame.figureNames,
      frame.names,
      frame.catalogNames,
      lastCulture,
      getLanguage(),
      highlightedId,
    ].join('/');
    if (viewKey === projectedChartKey) return projectedChart;

    const selectedFigure = figures.get(highlightedId)?.formation;
    const density = frame.labelDensity ?? 0.95;
    const limitingMagnitude = 2.5 + 5.3 * density + Math.max(0, Math.log2(45 / frame.fov)) * 1.35;
    const candidates = [];
    const p = catalogue.positions;
    if (frame.names !== false || frame.catalogNames) {
      const key = getLanguage() + '/' + lastCulture;
      if (labelStarKey !== key) {
        labelStars = [];
        catalogIdentifiers = [];
        for (let i = 1; i < catalogue.count; i++) {
          const name = namedStar(catalogue, i, getLanguage(), lastCulture);
          (name === 'HIP ' + catalogue.hips[i] ? catalogIdentifiers : labelStars).push(i);
        }
        labelStarKey = key;
      }
      const selectedMembers = new Set(selectedFigure?.members || []);
      function collectStars(indices, identifier) {
        for (const i of indices) {
          const k = 3 * i;
          if (!projectXYZ(p[k], p[k + 1], p[k + 2])) continue;
          const d2 = (p[k] - eye.x) ** 2 + (p[k + 1] - eye.y) ** 2 + (p[k + 2] - eye.z) ** 2;
          const magnitude =
            catalogue.photometry[k] + 2.5 * Math.log10(Math.max(1e-30, d2) / 32.61563777 ** 2);
          const member = selectedMembers.has(i);
          if (!member && density < 1 && magnitude > limitingMagnitude) continue;
          candidates.push({
            i,
            x: projected.x,
            y: projected.y,
            rank: (member ? -100 : 0) + magnitude + (identifier ? 2 : 0),
          });
        }
      }
      if (frame.names !== false) collectStars(labelStars, false);
      if (frame.catalogNames) collectStars(catalogIdentifiers, true);
    }
    if (frame.figureNames !== false) {
      const direction = new THREE.Vector3();
      for (const { id, formation } of figures.values()) {
        if (formation.culture !== lastCulture) continue;
        // A visual figure's label belongs among the directions of its member
        // stars. Its 3-D centre of mass would give distant members undue weight.
        direction.set(0, 0, 0);
        for (const i of formation.members)
          direction.add(
            scratch
              .fromArray(p, i * 3)
              .sub(eye)
              .normalize()
          );
        if (direction.lengthSq() < 1e-10) continue;
        direction.normalize().add(eye);
        if (projectXYZ(direction.x, direction.y, direction.z))
          candidates.push({
            id,
            x: projected.x,
            y: projected.y,
            rank: 4 - Math.log10(formation.members.length),
          });
      }
    }
    candidates.sort((a, b) => a.rank - b.rank);
    projectedChart = candidates.slice(0, 1024).map(({ id, i, x, y }) => ({
      object: id ? getObject(id) : starObject(i),
      x,
      y,
    }));
    projectedChartKey = viewKey;
    return projectedChart;
  }
  function pick(x, y) {
    if (!frame || disposed) return null;
    let winner = null,
      best = 13 * 13;
    function test(px, py, pz, value) {
      if (!projectXYZ(px, py, pz)) return;
      const score = (x - projected.x) ** 2 + (y - projected.y) ** 2;
      if (score < best) {
        best = score;
        winner = value;
      }
    }
    // Full catalog traversal occurs only on deliberate picking. Labels never
    // scan a whole survey on the animation loop.
    for (const s of surveys.values())
      if (s.node.visible) {
        for (let k = 0; k < s.xyz.length; k += 3)
          test(s.xyz[k] * s.unit, s.xyz[k + 1] * s.unit, s.xyz[k + 2] * s.unit, k / 3);
        if (typeof winner === 'number') winner = surveyObject(s, winner);
      }
    if (stars && starsAlpha > 0.01) {
      const p = catalogue.positions,
        mags = catalogue.photometry;
      for (let k = 0; k < p.length; k += 3) {
        const d2 = (p[k] - eye.x) ** 2 + (p[k + 1] - eye.y) ** 2 + (p[k + 2] - eye.z) ** 2;
        if (mags[k] + 2.5 * Math.log10(Math.max(1e-20, d2) / 32.61563777 ** 2) > 9.6) continue;
        test(p[k], p[k + 1], p[k + 2], k / 3);
      }
      if (typeof winner === 'number') winner = starObject(winner);
    }
    for (const hit of [
      supplemental.pick(x, y, frame.width, frame.height),
      resolvedStars.pick(x, y, projectXYZ, projected),
    ]) {
      if (hit && hit.score < best) {
        best = hit.score;
        winner = hit.object;
      }
    }
    for (const o of UNIVERSE_LANDMARKS) {
      if (landmarkDots.visible || galaxies.get(o.id)?.visible) test(...o.position, o);
    }
    if (solarMarker.visible) test(0, 0, 0, SUN);
    return winner;
  }
  return {
    render,
    projectCandidates,
    pick,
    search,
    loadStars,
    catalogStatus: supplemental.status,
    loadMore: supplemental.loadMore,
    prefetchStars: () => {
      installStars(stellarData.get());
    },
    getObject,
    objects: () => UNIVERSE_LANDMARKS,
    dispose() {
      disposed = true;
      frame = null;
      supplemental.dispose();
      scene.remove(supplemental.group);
      resolvedStars.dispose();
      for (const node of [...scene.children, ...surveyScene.children]) {
        node.geometry.dispose();
        node.material.dispose();
      }
      galaxyPass?.dispose();
      galaxyNoise?.dispose();
      surveyScene.clear();
      scene.clear();
      galaxies.clear();
      constellations.clear();
      surveys.clear();
    },
  };
}
