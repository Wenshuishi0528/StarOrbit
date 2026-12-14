import { L } from './payload-words.js';
import * as T from 'three';
import { createOrbitControls } from './camera-controls.js';
import { earthReflection } from './station-reflection.js';
import { makePayload, disposePayload, paintPayload, payloadSites } from './payload-model.js';
import { payloadSpec } from './payload-catalog.js';
import { siteKey } from './payload-snapshot.js';
import { snapshot } from './orbit.js';

const pos = (m) => new T.Vector3().setFromMatrixPosition(m);
const direction = (m, x, y, z) => new T.Vector3(x, y, z).transformDirection(m);
export function placeObject(obj, m) {
  m.decompose(obj.position, obj.quaternion, obj.scale);
  obj.updateMatrixWorld(true);
}
export function createView(api, host, pick) {
  const { scene, model, groups, types } = api;
  const renderer = new T.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    }),
    canvas = renderer.domElement;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.16;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  host.prepend(canvas);
  const camera = new T.PerspectiveCamera(38, 1, 0.04, 3000),
    controls = createOrbitControls(camera, canvas);
  controls.minDistance = 2;
  controls.maxDistance = 1400;
  controls.enableDamping = true;
  const env = earthReflection(renderer);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.68;
  const hemi = new T.HemisphereLight(0xe6f4ff, 0x7794ae, 0.82),
    sun = new T.DirectionalLight(0xfff5e4, 2.6),
    rim = new T.DirectionalLight(0xaddafa, 1.05);
  rim.position.set(-5, -2, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  Object.assign(sun.shadow.camera, {
    left: -21,
    right: 21,
    bottom: -21,
    top: 21,
    near: 1,
    far: 440,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.00009;
  scene.add(hemi, sun, rim, sun.target);
  const sites = new Map(),
    models = new Map(),
    markers = new Map();
  const ring = new T.RingGeometry(0.73, 0.8, 48),
    hit = new T.CircleGeometry(1.06, 28);
  const materials = [0x4ea8ed, 0x61f0c8, 0xffc969].map(
    (c) =>
      new T.MeshBasicMaterial({
        color: c,
        toneMapped: false,
        transparent: true,
        opacity: 0.93,
        depthWrite: false,
      })
  );
  const invisible = new T.MeshBasicMaterial({ visible: false });
  for (const [owner, g] of Object.entries(groups)) {
    for (const s of payloadSites(types[owner])) {
      const site = {
        ...s,
        type: types[owner],
        owner,
        world: g.matrixWorld.clone().multiply(s.matrix),
      };
      const key = siteKey(site);
      sites.set(key, site);
      const marker = new T.Mesh(ring, materials[0]),
        target = new T.Mesh(hit, invisible);
      marker.add(target);
      target.userData.key = key;
      placeObject(marker, site.world.clone().multiply(new T.Matrix4().makeTranslation(0, 0, 0.07)));
      markers.set(key, marker);
      scene.add(marker);
    }
  }
  const ray = new T.Raycaster(),
    pointer = new T.Vector2();
  let down,
    active,
    preview,
    showMarkers = true,
    mode,
    tracked,
    wrist,
    dirty = true,
    lit = null,
    focusPoint = new T.Vector3();
  canvas.addEventListener('pointerdown', (e) => {
    down = [e.clientX, e.clientY];
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || !showMarkers || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const r = canvas.getBoundingClientRect();
    pointer.set((2 * (e.clientX - r.left)) / r.width - 1, 1 - (2 * (e.clientY - r.top)) / r.height);
    ray.setFromCamera(pointer, camera);
    const targets = [...markers.values()].filter((m) => m.visible).map((m) => m.children[0]);
    for (const g of models.values()) targets.push(g);
    const h = ray.intersectObjects(targets, true)[0];
    if (!h) return;
    let obj = h.object;
    while (obj && !obj.userData.key) obj = obj.parent;
    if (obj) pick(sites.get(obj.userData.key));
  });
  const refresh = () => {
    dirty = true;
    renderer.shadowMap.needsUpdate = true;
  };
  const remove = (g) => {
    g.removeFromParent();
    disposePayload(g);
  };
  function sync(list) {
    for (const g of models.values()) remove(g);
    models.clear();
    for (const d of list) {
      const s = sites.get(siteKey(d));
      if (!s) continue;
      const g = makePayload(payloadSpec(d));
      g.userData.key = siteKey(s);
      placeObject(g, s.world);
      model.add(g);
      models.set(d.id, g);
    }
    refresh();
  }
  function markersFor(s, show) {
    active = s;
    showMarkers = show;
    const occupied = new Set([...models.values()].map((g) => g.userData.key));
    for (const [key, m] of markers) {
      const item = sites.get(key);
      m.visible = !!(show && s && item.owner === s.owner && item.deck === s.deck);
      m.material = materials[s === item ? 2 : occupied.has(key) ? 1 : 0];
      const size = s === item ? 1.38 : 1;
      m.scale.setScalar(size);
    }
    dirty = true;
  }
  function lighting(orbit, t) {
    const q = t == null ? null : snapshot(orbit, t);
    lit = q;
    const d = q
      ? new T.Vector3(...q.sunLocal)
      : active
        ? direction(active.world, 0.38, 0.68, 1)
        : new T.Vector3(0.4, 0.45, 1);
    sun.position.copy(focusPoint).addScaledVector(d.normalize(), 210);
    sun.target.position.copy(focusPoint);
    sun.intensity = q ? 3.6 * q.illumination : 2.9;
    hemi.intensity = q?.illumination < 0.1 ? 0.42 : 1.02;
    rim.intensity = q ? 0.45 : 1;
    scene.environmentIntensity = q?.illumination < 0.1 ? 0.26 : 0.66;
    refresh();
  }
  function focus(kind = 'site', s = active) {
    mode = kind;
    controls.stopMotion();
    let p, eye, up, dist;
    const factor = Math.max(1, 1 / Math.max(0.35, host.clientWidth / host.clientHeight));
    if (kind === 'wrist' && wrist) {
      controls.enabled = false;
      placeObject(camera, wrist);
      dirty = true;
      return;
    }
    if (kind === 'all' || !s) {
      p = new T.Vector3(20, 0, 0);
      up = new T.Vector3(0, 0, 1);
      eye = new T.Vector3(1, -0.64, 0.84).normalize();
      dist = 282 * Math.max(1, 1.53 * factor);
    } else {
      const m = s.world;
      p = pos(m);
      if (kind === 'near' || kind === 'site') p.addScaledVector(direction(m, 0, 0, 1), 0.86);
      up = direction(m, 0, 1, 0);
      eye = direction(m, 0.46, -0.77, 1);
      dist = kind === 'track' ? 27 : kind === 'near' ? 8 : kind === 'door' ? 26 : 18;
      if (kind === 'deck') {
        const peers = [...sites.values()].filter((a) => a.deck === s.deck && a.owner === s.owner);
        p = new T.Box3().setFromPoints(peers.map((a) => pos(a.world))).getCenter(new T.Vector3());
        eye = direction(m, 0.06, -0.22, 1);
        dist = 26;
      }
      if (kind === 'track' && tracked) p = pos(tracked);
      dist *= Math.min(1.65, factor);
    }
    camera.position.copy(p).addScaledVector(eye, dist);
    camera.up.copy(up);
    controls.target.copy(p);
    controls.enabled = true;
    controls.update();
    focusPoint.copy(p);
    if (lit) {
      sun.position.copy(p).addScaledVector(new T.Vector3(...lit.sunLocal), 210);
      sun.target.position.copy(p);
      refresh();
    } else lighting();
  }
  function stage(s, show, device) {
    markersFor(s, show);
    if (preview) remove(preview);
    preview = null;
    if (device && s) {
      preview = makePayload(payloadSpec(device));
      placeObject(preview, s.world);
      model.add(preview);
    }
    refresh();
  }
  let shadowAt = 0;
  function follow(pose) {
    if (performance.now() - shadowAt > 110) {
      refresh();
      shadowAt = performance.now();
    }
    wrist = pose.wrist;
    tracked = pose.matrix;
    if (mode === 'wrist' && wrist) {
      controls.enabled = false;
      placeObject(camera, wrist);
    }
    if (mode === 'track' && tracked) {
      const point = pos(tracked);
      camera.position.add(point.clone().sub(controls.target));
      controls.target.copy(point);
    }
    dirty = true;
  }
  const labels = ['white', 'black', 'aluminum', 'mli'].map((key) => {
    const node = document.createElement('span');
    node.className = 'pl-sample';
    node.hidden = true;
    host.append(node);
    return { key, node };
  });
  let selectedPlates;
  function labelSamples(w, h) {
    const g = selectedPlates?.model;
    const sensor = g && new T.Vector3(...g.userData.sensor);
    const front =
      g &&
      direction(g.matrixWorld, 0, 0, 1).dot(
        camera.position.clone().sub(pos(g.matrixWorld)).normalize()
      ) > 0.56;
    const anchor = g && sensor.clone().applyMatrix4(g.matrixWorld).project(camera);
    const dx =
      g &&
      sensor
        .clone()
        .add(new T.Vector3(1.02, 0, 0))
        .applyMatrix4(g.matrixWorld)
        .project(camera);
    const dy =
      g &&
      sensor
        .clone()
        .add(new T.Vector3(0, 0.54, 0))
        .applyMatrix4(g.matrixWorld)
        .project(camera);
    const visible =
      front && Math.abs(dx.x - anchor.x) * w > 150 && Math.abs(dy.y - anchor.y) * h > 48;
    labels.forEach(({ key, node }, i) => {
      node.hidden = true;
      if (!visible) return;
      const pt = sensor
        .clone()
        .add(new T.Vector3(i % 2 ? 0.51 : -0.51, i < 2 ? 0.27195 : -0.27195, 0.035))
        .applyMatrix4(g.matrixWorld)
        .project(camera);
      const x = (pt.x + 1) * w * 0.5,
        y = (1 - pt.y) * h * 0.5;
      if (x < 36 || x > w - 36 || y < 56 || y > h - 50 || Math.abs(pt.z) > 1) return;
      node.hidden = false;
      node.style.left = x + 'px';
      node.style.top = y + 'px';
      node.title = L(key);
      node.textContent = selectedPlates.temps[i].toFixed(1) + '°';
    });
  }
  function paint(result, i, field, orbit) {
    selectedPlates = null;
    for (const [id, g] of models) {
      const r = result?.results[id];
      if (
        field === 'temperature' &&
        r?.plates?.length === 4 &&
        active &&
        g.userData.key === siteKey(active)
      )
        selectedPlates = { model: g, temps: r.plates.map((a) => a[i]) };
      paintPayload(
        g,
        r ? field : 'normal',
        r
          ? {
              temperature: r.temperature[i],
              plates: r.plates?.map((a) => a[i]),
              irradiance: r.irradiance[i],
              heat: r.heat[i],
              visibility: r.visibility[i],
            }
          : {}
      );
    }
    lighting(orbit, result?.times[i]);
  }
  function draw() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    if (
      Math.abs(canvas.width - Math.floor(w * renderer.getPixelRatio())) > 1 ||
      Math.abs(canvas.height - Math.floor(h * renderer.getPixelRatio())) > 1
    ) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      dirty = true;
    }
    if (controls.enabled && controls.update()) dirty = true;
    if (!dirty) return;
    renderer.render(scene, camera);
    labelSamples(w, h);
    dirty = false;
  }
  controls.addEventListener('change', () => {
    dirty = true;
  });
  return {
    api,
    sites,
    models,
    sync,
    focus,
    stage,
    follow,
    paint,
    draw,
    refresh,
    get mode() {
      return mode;
    },
    dispose() {
      if (preview) remove(preview);
      for (const g of models.values()) remove(g);
      controls.dispose();
      env.dispose();
      sun.shadow.dispose();
      ring.dispose();
      hit.dispose();
      invisible.dispose();
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
