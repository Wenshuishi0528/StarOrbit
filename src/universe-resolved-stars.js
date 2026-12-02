import * as THREE from 'three';
import { lazyData } from './lazy-data.js';
import { UNIVERSE_LANDMARKS } from './universe-atlas-data.js';
import { galaxyAxes } from './universe-atlas-galaxy.js';

const sources = {
  m31: () => import('../assets/universe/resolved/m31.json', { with: { type: 'json' } }),
  m33: () => import('../assets/universe/resolved/m33.json', { with: { type: 'json' } }),
  lmc: () => import('../assets/universe/resolved/lmc.json', { with: { type: 'json' } }),
  smc: () => import('../assets/universe/resolved/smc.json', { with: { type: 'json' } }),
};
const radians = Math.PI / 180;
const missing = -32768;
const clamp = THREE.MathUtils.clamp;

function degrees(packed, scale) {
  const v = Math.abs(packed) / scale;
  const major = Math.floor(v / 10000),
    minutes = Math.floor(v / 100) % 100;
  return Math.sign(packed) * (major + minutes / 60 + (v % 100) / 3600);
}

const vertex = `
attribute vec2 photometry;
uniform vec3 eyeHigh, eyeLow;
uniform float dpr, alpha, referenceMag, cepheid;
varying vec3 tint;
varying float intensity;
void main(){
  vec3 relative = (position - eyeHigh) - eyeLow;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * relative, 1.);
  gl_Position.z = 0.;
  float bright = clamp((referenceMag - photometry.x) / 5., 0., 1.);
  gl_PointSize = dpr * (1.8 + 2.4 * bright);
  intensity = alpha * (.33 + .67 * bright);
  // A display palette driven by observed B−V (LGGS), or V−I (OGLE).
  float color = smoothstep(-.22, 1.65, photometry.y);
  if(cepheid > .5) color = smoothstep(.05, 1.65, photometry.y);
  vec3 blue = vec3(.55,.72,1.), neutral = vec3(.93,.94,1.), amber = vec3(1.,.68,.43);
  tint = color < .5 ? mix(blue,neutral,color*2.) : mix(neutral,amber,color*2.-1.);
  if(photometry.y < -10.) tint = neutral;
}`;
const fragment = `
varying vec3 tint;
varying float intensity;
void main(){
  vec2 p = (gl_PointCoord - .5) * 2.;
  float rr = dot(p,p);
  if(rr > 1.) discard;
  gl_FragColor = vec4(tint, intensity * exp(-2.35 * rr) * (1.-smoothstep(.66,1.,rr)));
  #include <colorspace_fragment>
}`;

function layerNode(positions, photometry, cepheid) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('photometry', new THREE.BufferAttribute(photometry, 2));
  const material = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      eyeHigh: { value: new THREE.Vector3() },
      eyeLow: { value: new THREE.Vector3() },
      dpr: { value: 1 },
      alpha: { value: 0 },
      referenceMag: { value: cepheid ? 18.5 : 23.6 },
      cepheid: { value: cepheid ? 1 : 0 },
    },
  });
  const node = new THREE.Points(geometry, material);
  node.frustumCulled = false;
  node.visible = false;
  // Resolved emitters are drawn on top of the diffuse disk pass.
  node.renderOrder = 4;
  return node;
}

async function unpack(host) {
  const { default: data } = await sources[host]();
  const n = data.count,
    cepheid = host.endsWith('mc');
  const bytes = Uint8Array.fromBase64
    ? Uint8Array.fromBase64(data.gzip)
    : Uint8Array.from(atob(data.gzip), (c) => c.charCodeAt(0));
  const buffer = await new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  ).arrayBuffer();
  if (data.format !== 1 || data.host !== host || buffer.byteLength !== n * (cepheid ? 14 : 12))
    throw Error('Invalid resolved star table: ' + host);
  const ra = new Int32Array(buffer, 0, n),
    dec = new Int32Array(buffer, 4 * n, n);
  const mag = new Int16Array(buffer, 8 * n, n),
    color = new Int16Array(buffer, 10 * n, n);
  const ids = cepheid ? new Uint16Array(buffer, 12 * n, n) : null;
  const galaxy = UNIVERSE_LANDMARKS.find((o) => o.id === 'galaxy:' + host);
  const center = new THREE.Vector3(...galaxy.position),
    distance = center.length();
  const normal = galaxyAxes(galaxy)[2],
    plane = center.dot(normal);
  const positions = new Float32Array(3 * n),
    flux = new Float32Array(2 * n),
    tiles = new Map();
  const tileSize = cepheid ? 0.55 : 0.075;
  for (let i = 0; i < n; i++) {
    const lon = 15 * degrees(ra[i], 100),
      lat = degrees(dec[i], 10);
    const cos = Math.cos(lat * radians),
      x = cos * Math.cos(lon * radians),
      y = cos * Math.sin(lon * radians),
      z = Math.sin(lat * radians);
    const depth = cepheid ? distance : plane / (x * normal.x + y * normal.y + z * normal.z);
    const px = (positions[3 * i] = x * depth - center.x),
      py = (positions[3 * i + 1] = y * depth - center.y),
      pz = (positions[3 * i + 2] = z * depth - center.z);
    flux[2 * i] = mag[i] === missing ? (cepheid ? 18.5 : 23.6) : mag[i] / 1000;
    flux[2 * i + 1] = color[i] / 1000;
    const key = Math.floor(lon / tileSize) + 8192 * Math.floor(lat / tileSize);
    let tile = tiles.get(key);
    if (!tile) {
      tile = { indices: [], min: [px, py, pz], max: [px, py, pz] };
      tiles.set(key, tile);
    }
    tile.indices.push(i);
    for (let j = 0; j < 3; j++) {
      const p = positions[3 * i + j];
      tile.min[j] = Math.min(tile.min[j], p);
      tile.max[j] = Math.max(tile.max[j], p);
    }
    if (i % 32768 === 32767) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  for (const tile of tiles.values()) {
    tile.indices = Uint32Array.from(tile.indices);
    tile.center = tile.max.map((p, i) => (p + tile.min[i]) * 0.5);
    tile.radius = Math.hypot(...tile.max.map((p, i) => (p - tile.min[i]) * 0.5));
  }
  return { host, cepheid, center, galaxy, ra, dec, mag, color, ids, n, positions, flux, tiles };
}

const pad = (v, len) => String(v).padStart(len, '0');
function official(c, i) {
  if (c.cepheid) return 'OGLE-' + c.host.toUpperCase() + '-CEP-' + pad(c.ids[i], 4);
  const r = pad(c.ra[i], 8),
    d = pad(Math.abs(c.dec[i]), 7);
  return (
    'LGGS J' +
    r.slice(0, 6) +
    '.' +
    r.slice(6) +
    (c.dec[i] < 0 ? '-' : '+') +
    d.slice(0, 6) +
    '.' +
    d[6]
  );
}

function parseQuery(text) {
  if (typeof text !== 'string') return null;
  const q = text
    .trim()
    .toUpperCase()
    .replace(/^RESOLVED:/, '')
    .replaceAll(' ', '');
  const ogle = /^OGLE[-_]?(LMC|SMC)[-_]?CEP[-_]?(\d{1,4})$/.exec(q);
  if (ogle) return { host: ogle[1].toLowerCase(), number: +ogle[2] };
  const lggs = /^(?:LGGS)?J(\d{6}\.\d{2})([+-])(\d{6}\.\d)$/.exec(q);
  if (!lggs || lggs[2] === '-') return null;
  const ra = Number(lggs[1].replace('.', '')),
    dec = Number(lggs[3].replace('.', ''));
  const angle = degrees(ra, 100) * 15,
    declination = degrees(dec, 10);
  const host =
    angle >= 8 && angle <= 14 && declination >= 38 && declination <= 44
      ? 'm31'
      : angle >= 21 && angle <= 26 && declination >= 28 && declination <= 33
        ? 'm33'
        : null;
  return host ? { host, ra, dec } : null;
}

export function createResolvedStarLayer(scene) {
  const loaders = new Map(
    Object.keys(sources).map((host) => [
      host,
      lazyData(() => unpack(host), { label: 'Resolved stars ' + host }),
    ])
  );
  const loaded = new Map(),
    touched = new Map();
  const hosts = Object.keys(sources).map((key) => ({
    key,
    galaxy: UNIVERSE_LANDMARKS.find((o) => o.id === 'galaxy:' + key),
  }));
  const delta = new THREE.Vector3(),
    forward = new THREE.Vector3(),
    inverse = new THREE.Quaternion();
  let frame,
    gone = false,
    focal = 1;

  function install(c) {
    if (!c || gone || loaded.has(c.host)) return;
    c.node = layerNode(c.positions, c.flux, c.cepheid);
    c.localEye = new THREE.Vector3();
    loaded.set(c.host, c);
    scene.add(c.node);
  }
  function object(c, i) {
    const name = official(c, i),
      id = 'resolved:' + name;
    // Keep recent label and selection lookups fast while panning many fields.
    if (!touched.has(id)) {
      if (touched.size >= 512) touched.delete(touched.keys().next().value);
      touched.set(id, { c, i });
    }
    const p = c.positions,
      k = i * 3;
    const sourceNote = c.cepheid
      ? 'OGLE 经典造父变星。距离按宿主星云估计。'
      : 'LGGS 视场测光源，可能含前景星。深度按宿主盘面估计。';
    return {
      id,
      name,
      aliases: [],
      kind: 'star',
      radiusLy: 0,
      focusDistanceLy: c.cepheid ? 650 : 300,
      position: [c.center.x + p[k], c.center.y + p[k + 1], c.center.z + p[k + 2]],
      source: c.cepheid ? 'OGLE' : 'LGGS',
      sourceNote,
      hostId: c.galaxy.id,
      magnitudeV: c.mag[i] === missing ? null : c.mag[i] / 1000,
      colorIndex: c.color[i] === missing ? null : c.color[i] / 1000,
      colorBands: c.cepheid ? 'V−I' : 'B−V',
      raDeg: 15 * degrees(c.ra[i], 100),
      decDeg: degrees(c.dec[i], 10),
    };
  }
  function find(query) {
    const cached = touched.get(query);
    if (cached) return object(cached.c, cached.i);
    const parsed = parseQuery(query);
    if (!parsed) return null;
    const c = loaded.get(parsed.host);
    if (!c) return null;
    if (c.cepheid) {
      const i = c.ids.indexOf(parsed.number);
      return i < 0 ? null : object(c, i);
    }
    for (let i = c.ra.indexOf(parsed.ra); i >= 0; i = c.ra.indexOf(parsed.ra, i + 1)) {
      if (c.dec[i] === parsed.dec) return object(c, i);
    }
    return null;
  }
  function update(view, eye) {
    if (gone) return;
    frame = view;
    focal = view.height / (2 * Math.tan(view.fov * radians * 0.5));
    inverse.copy(view.quaternion).invert();
    forward.set(0, 0, -1).applyQuaternion(view.quaternion);
    for (const { key, galaxy } of hosts) {
      let c = loaded.get(key);
      if (c) c.node.visible = false;
      if (
        view.stars === false ||
        (view.opacity ?? 1) <= 0 ||
        Math.max(eye.length(), view.distanceLy) < 4000
      )
        continue;
      delta.fromArray(galaxy.position).sub(eye);
      const distance = delta.length(),
        pixels = (galaxy.radiusLy * focal) / Math.max(1, distance);
      const lens = Math.hypot(view.width, view.height) / (2 * focal);
      if (
        distance > galaxy.radiusLy * 1.6 &&
        delta.dot(forward) + galaxy.radiusLy * 1.6 < distance / Math.sqrt(1 + lens * lens)
      )
        continue;
      if (pixels < 45 || distance > galaxy.radiusLy * 22) continue;
      if (!c) {
        install(loaders.get(key).get());
        c = loaded.get(key);
        if (!c) continue;
      }
      const node = c.node;
      c.localEye.copy(eye).sub(c.center);
      const count = view.allStars
        ? c.n
        : Math.min(c.n, Math.max(400, Math.round(pixels * pixels * 0.085)));
      const scale = THREE.MathUtils.smoothstep(pixels, 45, 112);
      // A whole photometric field subtends few pixels in an overview. Its survey
      // boundary is not a luminous edge of the host galaxy.
      const resolved = c.cepheid ? 1 : 0.12 + 0.88 * THREE.MathUtils.smoothstep(pixels, 180, 1000);
      const alpha =
        resolved *
        scale *
        (view.opacity ?? 1) *
        clamp((pixels * pixels) / (count * 2.8), 0.018, 0.88);
      node.visible = alpha > 0.001;
      node.geometry.setDrawRange(0, count);
      const u = node.material.uniforms,
        loc = c.localEye;
      u.eyeHigh.value.set(Math.fround(loc.x), Math.fround(loc.y), Math.fround(loc.z));
      u.eyeLow.value.copy(loc).sub(u.eyeHigh.value);
      u.dpr.value = view.pixelRatio || 1;
      u.alpha.value = alpha;
    }
  }
  // Conservative projected bounds reject fields outside a click or the viewport.
  // Relative-space bounds remain valid through perspective shifts and edge-on views.
  function tileIntersects(c, tile, x, y, marginX, marginY) {
    delta.fromArray(tile.center).sub(c.localEye).applyQuaternion(inverse);
    const depth = -delta.z,
      radius = tile.radius;
    if (depth + radius <= 0) return false;
    if (depth <= radius) return true;
    const sx = (focal * delta.x) / depth,
      sy = (-focal * delta.y) / depth;
    const ex = ((focal + Math.abs(sx)) * radius) / (depth - radius),
      ey = ((focal + Math.abs(sy)) * radius) / (depth - radius);
    return (
      Math.abs(frame.width * 0.5 + sx - x) <= marginX + ex &&
      Math.abs(frame.height * 0.5 + sy - y) <= marginY + ey
    );
  }
  function project(c, i, projectXYZ) {
    const k = 3 * i,
      p = c.positions,
      o = c.center;
    return projectXYZ(o.x + p[k], o.y + p[k + 1], o.z + p[k + 2]);
  }
  return {
    update,
    async preloadForQuery(query) {
      const p = parseQuery(query);
      if (gone || !p || loaded.has(p.host)) return;
      install(await loaders.get(p.host).load());
    },
    getObject(id) {
      return typeof id === 'string' && id.startsWith('resolved:') ? find(id) : null;
    },
    search(query, limit = 10) {
      const o = limit > 0 ? find(query) : null;
      return o ? [o] : [];
    },
    pick(x, y, projectXYZ, projected) {
      if (!frame || gone) return null;
      let best = 64,
        chosen = null,
        index = -1;
      for (const c of loaded.values()) {
        if (!c.node.visible) continue;
        for (const tile of c.tiles.values()) {
          if (!tileIntersects(c, tile, x, y, 8, 8)) continue;
          for (const i of tile.indices) {
            if (i >= c.node.geometry.drawRange.count) break;
            if (!project(c, i, projectXYZ)) continue;
            const score = (x - projected.x) ** 2 + (y - projected.y) ** 2;
            if (score < best) {
              best = score;
              chosen = c;
              index = i;
            }
          }
        }
      }
      return chosen ? { score: best, object: object(chosen, index) } : null;
    },
    projectCandidates(projectXYZ, projected, limit = 50) {
      if (!frame || gone || frame.chartEnabled === false || limit <= 0) return [];
      const result = [],
        cells = new Map(),
        width = frame.width,
        height = frame.height;
      for (const c of loaded.values()) {
        if (!c.node.visible) continue;
        for (const tile of c.tiles.values()) {
          if (!tileIntersects(c, tile, width * 0.5, height * 0.5, width * 0.5, height * 0.5))
            continue;
          const take = Math.min(18, tile.indices.length);
          let accepted = 0;
          for (const i of tile.indices) {
            if (i >= c.node.geometry.drawRange.count || accepted >= take) break;
            if (!project(c, i, projectXYZ)) continue;
            accepted++;
            const x = projected.x,
              y = projected.y;
            const key = Math.floor(x / 125) + 8192 * Math.floor(y / 28),
              rank = c.mag[i] === missing ? 30000 : c.mag[i];
            const current = cells.get(key);
            if (!current || rank < current.rank) cells.set(key, { c, i, x, y, rank });
          }
        }
      }
      for (const item of [...cells.values()].sort((a, b) => a.rank - b.rank).slice(0, limit))
        result.push({ object: object(item.c, item.i), x: item.x, y: item.y });
      return result;
    },
    dispose() {
      gone = true;
      frame = null;
      for (const c of loaded.values()) {
        scene.remove(c.node);
        c.node.geometry.dispose();
        c.node.material.dispose();
      }
      loaded.clear();
      loaders.clear();
      touched.clear();
    },
  };
}
