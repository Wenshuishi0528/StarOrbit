import * as THREE from 'three';
import {
  STELLAR_PAGE_LIMIT,
  STELLAR_PAGE_SIZE,
  STELLAR_RADIUS_DEG,
  fetchStellarPage,
  findGaiaId,
  stellarSightline,
  unpackStellarCatalog,
} from './universe-stellar-catalog.js';

const vertexShader = `
attribute vec2 photometry;
uniform vec3 eyeHigh,eyeLow;
uniform float dpr,opacity;
varying vec3 stellarColor;
varying float intensity;
void main() {
  vec3 dv=(position-eyeHigh)-eyeLow;
  vec3 view=mat3(viewMatrix)*dv;
  gl_Position=projectionMatrix*vec4(view,1.);
  gl_Position.z=0.;
  // Distance modulus relative to the measured Gaia G as seen from the solar system.
  float mag=photometry.x+5.*log(max(length(dv),.00001)/max(length(position),.00001))/log(10.);
  float strong=1.-smoothstep(4.,19.,mag);
  float c=photometry.y;
  stellarColor=mix(vec3(.53,.71,1.),vec3(.98,.92,.81),smoothstep(-.35,.92,c));
  stellarColor=mix(stellarColor,vec3(1.,.63,.40),smoothstep(.92,3.8,c));
  if(c>90.) stellarColor=vec3(.84,.86,.89);
  // Faint measured sources retain a small map symbol even below naked-eye sensitivity.
  // The nearby catalogue deliberately oversamples the solar neighbourhood.
  // Once seen from far away, unresolved markers fade with their relative flux.
  float ratio=min(1.,max(length(position),1.)/max(length(dv),1.));
  float unresolved=mix(1.,ratio*ratio,smoothstep(450.,2600.,length(eyeHigh+eyeLow)));
  intensity=opacity*(.40+.48*strong)*unresolved;
  gl_PointSize=dpr*(1.65+1.9*strong);
}`;
const fragmentShader = `
varying vec3 stellarColor;
varying float intensity;
void main() {
  float r=dot(gl_PointCoord-.5,gl_PointCoord-.5)*4.;
  if(r>=1.) discard;
  gl_FragColor=vec4(stellarColor,intensity*exp(-1.95*r)*(1.-smoothstep(.66,1.,r)));
  #include <colorspace_fragment>
}`;

function makeNode(data, material, hipIds) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.xyz, 3));
  geometry.setAttribute('photometry', new THREE.BufferAttribute(data.photometry, 2));
  // Physical rows remain source-ID sorted for search. Only the draw index is reordered.
  // The first segment includes brighter stars and a sky-wide sample of the fainter ones.
  const standard = [],
    rest = [],
    overlap = [];
  let hipIndex = 0;
  for (let i = 0; i < data.ids.length; i++) {
    const id = data.ids[i],
      g = data.photometry[i * 2];
    while (hipIds && hipIndex < hipIds.length && hipIds[hipIndex] < id) hipIndex++;
    if (hipIds && hipIndex < hipIds.length && hipIds[hipIndex] === id) {
      overlap.push(i);
      continue;
    }
    const hash = Math.imul(i + 7, 0x6c8e9cf5) >>> 0;
    if (g < 10 || hash % 12 === 0 || (g < 14 && hash % 6 === 1)) standard.push(i);
    else rest.push(i);
  }
  data.drawOrder = Uint32Array.from(standard.concat(rest, overlap));
  data.standardCount = standard.length;
  data.separateCount = data.ids.length - overlap.length;
  geometry.setIndex(new THREE.BufferAttribute(data.drawOrder, 1));
  const node = new THREE.Points(geometry, material);
  node.frustumCulled = false;
  return node;
}

function tileBuffers(rows, offline) {
  const stars = offline ? rows.filter((r) => findGaiaId(offline.ids, r.id) < 0) : rows;
  const ids = new BigUint64Array(stars.length),
    xyz = new Float32Array(stars.length * 3),
    photometry = new Float32Array(stars.length * 2);
  stars.forEach((r, i) => {
    ids[i] = r.id;
    xyz.set(r.xyz, i * 3);
    photometry.set([r.g, r.color], i * 2);
  });
  return { ids, xyz, photometry };
}
const nearDirection = (a, b) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2] >= Math.cos((0.4 * Math.PI) / 180);
const readLocal = async () =>
  unpackStellarCatalog(
    (await import('../assets/universe/stellar-gaia.json', { with: { type: 'json' } })).default
  );

export function createUniverseStellarLayer({
  loadOffline = readLocal,
  fetchPage = fetchStellarPage,
  now = () => performance.now(),
} = {}) {
  const group = new THREE.Group();
  const uniforms = {
    eyeHigh: { value: new THREE.Vector3() },
    eyeLow: { value: new THREE.Vector3() },
    dpr: { value: 1 },
    opacity: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    depthWrite: false,
    depthTest: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
  });
  const tiles = [],
    remembered = new Map();
  const state = {
    offlineState: 'idle',
    offlineCount: 0,
    onlineState: 'idle',
    onlineCount: 0,
    onlineLimit: STELLAR_PAGE_LIMIT * STELLAR_PAGE_SIZE,
    onlineRadiusDeg: STELLAR_RADIUS_DEG,
    onlineTruncated: false,
    onlineCanLoadMore: false,
  };
  let offline = null,
    offlineNode = null,
    liveNode = null,
    liveData = null,
    tile = null,
    request = null,
    pendingSight = null,
    changedAt = 0;
  let frame = null,
    disposed = false,
    requestingMore = false,
    offlineRetryAt = 0,
    loading = null;

  function clearLiveNode() {
    if (liveNode) {
      group.remove(liveNode);
      liveNode.geometry.dispose();
    }
    liveNode = null;
    liveData = null;
  }
  function showTile() {
    clearLiveNode();
    if (tile?.rows.length) {
      liveData = tileBuffers(tile.rows, offline);
      liveNode = makeNode(liveData, material, offline?.hipIds);
      group.add(liveNode);
    }
  }
  function loadCatalog() {
    state.offlineState = 'loading';
    loading = Promise.resolve()
      .then(loadOffline)
      .then((data) => {
        if (disposed) return;
        offline = data;
        offlineNode = makeNode(data, material, data.hipIds);
        group.add(offlineNode);
        state.offlineCount = data.ids.length;
        state.offlineState = 'ready';
        if (liveNode) showTile();
      })
      .catch(() => {
        if (!disposed) {
          state.offlineState = 'error';
          offlineRetryAt = now() + 60000;
        }
      });
    return loading;
  }
  function cancelRequest() {
    request?.abort();
    request = null;
    requestingMore = false;
  }
  function clearOnline(stateName) {
    cancelRequest();
    tile = null;
    pendingSight = null;
    clearLiveNode();
    Object.assign(state, {
      onlineState: stateName,
      onlineCount: 0,
      onlineTruncated: false,
      onlineCanLoadMore: false,
    });
  }
  function syncTile() {
    state.onlineCount = tile.rows.length;
    state.onlineTruncated = tile.more;
    state.onlineCanLoadMore = tile.more && tile.pages < STELLAR_PAGE_LIMIT && !request;
  }
  async function getPage() {
    if (!tile || disposed || request) return;
    const target = tile,
      controller = new AbortController();
    request = controller;
    const watchdog = setTimeout(() => controller.abort(), 65000);
    state.onlineState = 'loading';
    syncTile();
    try {
      const cursor = target.rows.at(-1)?.id || 0n;
      const page = await fetchPage(target.ra, target.dec, cursor, controller.signal);
      if (disposed || request !== controller || target !== tile) return;
      if (page.rows.length && page.rows[0].id <= cursor) throw Error('Invalid page cursor');
      target.rows.push(...page.rows);
      target.more = page.more;
      target.pages++;
      target.retryAt = 0;
      state.onlineState = 'ready';
      showTile();
    } catch {
      if (request !== controller || disposed) return;
      target.retryAt = now() + 60000;
      state.onlineState = 'error';
    } finally {
      clearTimeout(watchdog);
      if (request === controller) {
        request = null;
        requestingMore = false;
        if (tile) syncTile();
      }
    }
  }
  function updateOnline(view) {
    const sight = stellarSightline(view);
    if (!sight) return;
    if (tile && nearDirection(tile.dir, sight.dir)) {
      if (pendingSight && !request) {
        state.onlineState = tile.retryAt ? 'error' : tile.pages ? 'ready' : 'idle';
        syncTile();
      }
      pendingSight = null;
      if (tile.retryAt && now() >= tile.retryAt && !request) getPage();
      return;
    }
    if (!pendingSight || !nearDirection(pendingSight.dir, sight.dir)) {
      if (request) {
        cancelRequest();
        if (tile && !tile.pages) tile.retryAt = now();
      }
      pendingSight = sight;
      changedAt = now();
      state.onlineState = 'idle';
      state.onlineCanLoadMore = false;
      return;
    }
    if (now() - changedAt < 650) return;
    pendingSight = null;
    cancelRequest();
    const existing = tiles.find((t) => nearDirection(t.dir, sight.dir));
    if (existing) tiles.splice(tiles.indexOf(existing), 1);
    tile = existing || { ...sight, rows: [], more: false, pages: 0, retryAt: 0 };
    tiles.push(tile);
    if (tiles.length > 4) tiles.shift();
    showTile();
    syncTile();
    if (!tile.pages && now() >= tile.retryAt) getPage();
    else state.onlineState = tile.retryAt ? 'error' : 'ready';
  }

  function update(view) {
    if (disposed) return;
    frame = view;
    const extent = Math.max(view.distanceLy, view.eye.length());
    const fade = 1 - THREE.MathUtils.smoothstep(extent, 95000, 240000);
    const opacity = (view.opacity ?? 1) * fade;
    group.visible = !!view.enabled && opacity > 0.005;
    if (group.visible) {
      if (
        state.offlineState === 'idle' ||
        (state.offlineState === 'error' && now() >= offlineRetryAt)
      )
        loadCatalog();
      const hi = uniforms.eyeHigh.value;
      hi.set(Math.fround(view.eye.x), Math.fround(view.eye.y), Math.fround(view.eye.z));
      uniforms.eyeLow.value.copy(view.eye).sub(hi);
      uniforms.dpr.value = Math.min(3, view.pixelRatio || 1);
      uniforms.opacity.value = opacity;
      if (offlineNode) {
        const normal = offline.standardCount;
        const full = extent < 7500 ? offline.separateCount : offline.ids.length;
        offlineNode.geometry.setDrawRange(0, view.full ? full : normal);
      }
      if (liveNode)
        liveNode.geometry.setDrawRange(
          0,
          extent < 7500 ? liveData.separateCount : liveData.ids.length
        );
    }
    if (group.visible && view.online) updateOnline(view);
    else {
      const mode = view.enabled && view.online && extent >= 95000 ? 'outside' : 'idle';
      if (tile || pendingSight || state.onlineState !== mode) clearOnline(mode);
    }
  }
  function objectAt(data, i, remember = true) {
    const id = data.ids[i].toString(),
      k = i * 3;
    const object = {
      id: 'gaia:' + id,
      name: 'Gaia DR3 ' + id,
      aliases: [id],
      kind: 'star',
      position: [data.xyz[k], data.xyz[k + 1], data.xyz[k + 2]],
      radiusLy: 0,
      focusDistanceLy: 0.6,
    };
    if (!remember) return object;
    remembered.delete(object.id);
    remembered.set(object.id, object);
    if (remembered.size > 48) remembered.delete(remembered.keys().next().value);
    return object;
  }
  function resolveObject(id) {
    if (typeof id !== 'string' || !/^gaia:\d{1,19}$/.test(id)) return null;
    if (remembered.has(id)) return remembered.get(id);
    const numeric = BigInt(id.slice(5));
    for (const data of [offline, liveData]) {
      if (!data) continue;
      const index = findGaiaId(data.ids, numeric);
      if (index >= 0) return objectAt(data, index);
    }
    return null;
  }
  function search(query, limit = 8) {
    const match = /^(?:gaia(?:\s*dr3)?[\s:]*)?(\d{4,19})$/i.exec(String(query).trim());
    if (!match || limit <= 0) return [];
    const exact = resolveObject('gaia:' + match[1]);
    if (exact) return [exact];
    const hits = [],
      prefix = match[1];
    for (const data of [offline, liveData]) {
      if (!data) continue;
      const { ids } = data;
      for (let length = prefix.length; length <= 19 && hits.length < limit; length++) {
        const low = BigInt(prefix.padEnd(length, '0')),
          high = BigInt(prefix.padEnd(length, '9'));
        let a = 0,
          b = ids.length;
        while (a < b) {
          const mid = (a + b) >>> 1;
          if (ids[mid] < low) a = mid + 1;
          else b = mid;
        }
        for (let j = a; j < ids.length && ids[j] <= high && hits.length < limit; j++)
          hits.push(objectAt(data, j));
      }
    }
    return hits;
  }
  function pick(x, y, width = frame?.width, height = frame?.height) {
    if (!group.visible || !frame || !width || !height) return null;
    const { eye, camera } = frame;
    const m = camera.matrixWorldInverse.elements,
      p = camera.projectionMatrix.elements;
    const targetX = ((2 * x) / width - 1) / p[0],
      targetY = (1 - (2 * y) / height) / p[5];
    const kx = width * 0.5 * p[0],
      ky = height * 0.5 * p[5];
    let best = 5.5 * 5.5,
      found = null,
      index = 0;
    for (const data of [offline, liveData]) {
      if (!data) continue;
      const a = data.xyz;
      const drawable = data === offline ? offlineNode : liveNode;
      const count = Math.min(data.ids.length, drawable.geometry.drawRange.count);
      for (let i = 0; i < count; i++) {
        const j = 3 * data.drawOrder[i];
        const dx = a[j] - eye.x,
          dy = a[j + 1] - eye.y,
          dz = a[j + 2] - eye.z;
        const depth = -(m[2] * dx + m[6] * dy + m[10] * dz);
        if (depth <= 0) continue;
        const ux = ((m[0] * dx + m[4] * dy + m[8] * dz) / depth - targetX) * kx;
        if (Math.abs(ux) > 5.5) continue;
        const uy = ((m[1] * dx + m[5] * dy + m[9] * dz) / depth - targetY) * ky;
        const score = ux * ux + uy * uy;
        if (score < best) {
          best = score;
          found = data;
          index = j / 3;
        }
      }
    }
    return found ? { object: objectAt(found, index), score: best } : null;
  }
  function projectCandidates(limit) {
    if (!frame || !group.visible || limit < 1) return [];
    const { eye, camera, width, height } = frame,
      m = camera.matrixWorldInverse.elements,
      p = camera.projectionMatrix.elements;
    const result = [],
      occupied = new Set();
    // Use a bounded, stable sky-wide sample. No full catalogue traversal during animation.
    for (const data of [liveData, offline]) {
      if (!data) continue;
      const node = data === offline ? offlineNode : liveNode;
      const count = Math.min(data.ids.length, node.geometry.drawRange.count);
      const samples = Math.min(count, Math.max(128, limit * 18));
      for (let j = 0; j < samples && result.length < limit; j++) {
        const bin = Math.floor(((j * 0.618033988749895) % 1) * samples);
        const i = data.drawOrder[Math.min(count - 1, Math.floor(((bin + 0.5) * count) / samples))],
          k = i * 3;
        const x = data.xyz[k] - eye.x,
          y = data.xyz[k + 1] - eye.y,
          z = data.xyz[k + 2] - eye.z;
        const depth = -(m[2] * x + m[6] * y + m[10] * z);
        if (depth <= 0) continue;
        const nx = (p[0] * (m[0] * x + m[4] * y + m[8] * z)) / depth,
          ny = (p[5] * (m[1] * x + m[5] * y + m[9] * z)) / depth;
        if (Math.abs(nx) > 0.98 || Math.abs(ny) > 0.98) continue;
        const cell =
          Math.floor(((nx + 1) * width) / 160) + 65536 * Math.floor(((ny + 1) * height) / 48);
        if (occupied.has(cell)) continue;
        occupied.add(cell);
        result.push({
          object: objectAt(data, i, false),
          x: (nx + 1) * width * 0.5,
          y: (1 - ny) * height * 0.5,
        });
      }
    }
    return result;
  }
  async function preloadForQuery(query) {
    if (disposed || !/^(?:gaia(?:\s*dr3)?[\s:]*)?\d{4,19}$/i.test(String(query).trim())) return;
    if (state.offlineState === 'idle' || state.offlineState === 'error') await loadCatalog();
    else if (state.offlineState === 'loading') await loading;
  }
  return {
    group,
    update,
    pick,
    search,
    preloadForQuery,
    projectCandidates,
    getObject: resolveObject,
    loadMore: () => {
      if (!state.onlineCanLoadMore || requestingMore) return false;
      requestingMore = true;
      getPage();
      return true;
    },
    status: () => ({ ...state }),
    dispose() {
      disposed = true;
      cancelRequest();
      clearLiveNode();
      offlineNode?.geometry.dispose();
      material.dispose();
      group.clear();
      tiles.length = 0;
      remembered.clear();
      offline = null;
      tile = null;
      frame = null;
    },
  };
}
