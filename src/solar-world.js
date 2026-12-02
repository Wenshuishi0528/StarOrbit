import * as THREE from 'three';
import { createSharedWorldEarth, mountWorldEarthControls } from './shared-world-earth.js';
import { createSharedWorldSky, mountWorldSkyControls } from './shared-world-sky.js';
import { createOrbitControls } from './camera-controls.js';
import { AU_LY } from './interstellar-math.js';
import { createUniverseAtlas } from './universe-atlas.js';
import { GALACTIC_BASIS, universeStage } from './universe-atlas-data.js';
import { galaxyAxes } from './universe-atlas-galaxy.js';
import { createUniverseNavigation } from './universe-navigation.js';
import { createUniverseExplorerUI, SOLAR_EXPLORER_OBJECTS } from './universe-explorer-ui.js';
import { t, onLanguageChange } from './i18n.js';
import { AU } from './orbit.js';
import {
  SOLAR_WORLD_BODIES,
  SOLAR_WORLD_ENTITIES,
  solarWorldState,
  solarWorldOrbit,
  solarWorldBodyAxes,
  solarWorldSiteDirection,
  solarWorldDisplayRadius,
} from './solar-world-math.js';

import {
  MAJOR_SATELLITES,
  SATELLITE_BY_ID,
  SATELLITE_SYSTEMS,
  satelliteSystemRadiusKm,
} from './major-satellites.js';
import { createSatelliteEphemeris } from './satellite-ephemeris.js';

const vertex = `varying vec3 surface,normalWorld,world;void main(){surface=position;normalWorld=normalize(mat3(modelMatrix)*normal);world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`;
const fragment = `uniform vec3 baseColor,sunPosition;uniform sampler2D surfaceMap;uniform bool textured;uniform float bands;varying vec3 surface,normalWorld,world;
void main(){vec3 n=normalize(surface);vec2 uv=vec2(atan(n.y,n.x)/6.28318530718+.5,asin(clamp(n.z,-1.,1.))/3.14159265359+.5);
vec3 color=textured?texture2D(surfaceMap,uv).rgb:baseColor;
float stripe=1.-bands*(.5+.5*sin(n.z*47.+.3*sin(n.x*7.)));
float light=max(0.,dot(normalize(normalWorld),normalize(sunPosition-world)));
gl_FragColor=vec4(color*stripe*(.025+.975*light),1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
const names = new Map(SOLAR_WORLD_ENTITIES.map((b) => [b.id, b.name]));
export const solarSurfaceShaders = { vertexShader: vertex, fragmentShader: fragment };

export function createSolarWorld({
  renderer,
  host,
  environment = null,
  getTime,
  getSite = () => null,
  getEarthTexture = () => null,
  getMoonTexture = () => null,
  assets = {},
  onGround = () => {},
  onObserve = () => {},
  initialTarget = null,
}) {
  const scene = new THREE.Scene();
  scene.background = environment ? null : new THREE.Color(0x02060e);
  const sharedEarth = environment
    ? createSharedWorldEarth({ environment, renderer, scene, id: 'solar-world-earth' })
    : null;
  const sharedSky = environment
    ? createSharedWorldSky({ environment, renderer, id: 'solar-world-sky' })
    : null;
  const camera = new THREE.PerspectiveCamera(
    44,
    Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight),
    0.000001,
    160
  );
  camera.up.set(0, 0, 1);
  const controls = createOrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.minDistance = 1e-8;
  const panel = document.createElement('div');
  panel.className = 'solar-world-panel';
  panel.innerHTML = `<style>
.solar-world-panel{position:absolute;left:24px;top:88px;z-index:8;width:262px;padding:20px;border:1px solid #7891ac40;border-radius:16px;background:#09111de8;color:#e5eaf3;box-shadow:0 12px 50px #0006;backdrop-filter:blur(16px);font:13px/1.65 system-ui;pointer-events:auto}
.solar-world-panel{max-height:calc(100% - 115px);overflow:auto}.solar-world-panel h3{font-size:19px;margin:0 0 4px;color:#f4dfb4;letter-spacing:.08em}.solar-world-panel small{color:#91a7c0}.solar-world-panel label{display:block;margin:13px 0 5px}.solar-world-panel select,.solar-world-panel button{font:inherit;color:#e5eaf3;background:#1b293d;border:1px solid #7e94ae40;border-radius:7px;padding:7px 9px}.solar-world-panel select{width:100%}.solar-world-actions{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.solar-world-panel button:hover{background:#34455d}.solar-world-readout{border-top:1px solid #7891ac30;margin-top:14px;padding-top:12px;white-space:pre-line;color:#c3cfdf;font-variant-numeric:tabular-nums}.solar-world-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:3}.solar-world-labels span{position:absolute;color:#cad6e5;white-space:nowrap;font:12px/1.3 system-ui;text-shadow:0 1px 5px #000,0 0 8px #000;transform:translate(8px,-50%)}.solar-world-labels .active{color:#ffdfa5;font-weight:600}.solar-world-legend{position:absolute;right:24px;bottom:28px;color:#8c9fb5;font:12px/1.5 system-ui;z-index:5;pointer-events:none;text-align:right}@media(max-width:700px){.solar-world-panel{left:12px;top:70px;width:210px;padding:12px;font-size:12px}.solar-world-panel h3{font-size:16px}.solar-world-legend{right:12px;bottom:12px;font-size:10px}}
.solar-world-labels .locator::before{content:'';position:absolute;left:-10px;top:50%;width:4px;height:4px;border-radius:50%;background:var(--planet-color);transform:translateY(-50%);box-shadow:0 0 4px #000}
.solar-world-labels [data-left]{transform:translate(calc(-100% - 8px),-50%)}.solar-world-labels .locator[data-left]::before{left:auto;right:-10px}@media(max-width:700px){.universe-stage .solar-world-legend{display:none}}
</style><h3 data-text="太阳系"></h3><small data-text="同一时刻 · 从地面到行星轨道"></small><label data-text="观察目标"></label><select aria-label="观察目标" data-target></select><div class="solar-world-actions"><button data-view="inner" data-text="内太阳系"></button><button data-view="all" data-text="全太阳系"></button><button data-view="earthmoon" data-text="地月系统"></button></div><label data-text="行星与卫星系统"></label><select aria-label="行星与卫星系统" data-system></select><label><input type="checkbox" data-size checked> <span data-text="放大天体显示"></span></label><label><input type="checkbox" data-orbits checked> <span data-text="显示轨道"></span></label><div class="solar-world-actions"><button data-observe data-text="打开观测窗口"></button><button data-ground data-text="返回观测地点"></button></div><label><span data-text="视场"></span> <output data-fov-value>44°</output><input data-fov type="range" min="0" max="1" step="0.001" value="0.915" aria-label="视场" style="width:100%"></label><small data-ephemeris></small><div class="solar-world-readout"></div>`;
  host.append(panel);
  const fovSlider = panel.querySelector('[data-fov]'),
    fovValue = panel.querySelector('[data-fov-value]');
  const showFov = () => {
    fovSlider.value = Math.log(camera.fov / 0.006) / Math.log(100 / 0.006);
    fovValue.textContent =
      camera.fov < 1 ? `${(camera.fov * 60).toFixed(2)}′` : `${camera.fov.toFixed(1)}°`;
  };
  fovSlider.addEventListener('input', () => {
    camera.fov = 0.006 * Math.pow(100 / 0.006, Number(fovSlider.value));
    camera.updateProjectionMatrix();
    showFov();
  });
  showFov();
  const referenceLabel = document.createElement('label');
  referenceLabel.innerHTML = '<input type="checkbox"> <span data-text="背景星图与巡天影像"></span>';
  panel.append(referenceLabel);
  const referenceSky = referenceLabel.querySelector('input');
  const skyControls = environment
    ? mountWorldSkyControls(panel, environment, {
        autoEnableChart: false,
        onChange() {
          referenceSky.checked = true;
        },
      })
    : null;
  const earthControls = environment ? mountWorldEarthControls(panel, environment) : null;
  const labelRoot = document.createElement('div');
  labelRoot.className = 'solar-world-labels';
  host.append(labelRoot);
  const legend = document.createElement('div');
  legend.className = 'solar-world-legend';
  host.append(legend);
  const select = panel.querySelector('[data-target]'),
    readout = panel.querySelector('.solar-world-readout');
  for (const body of SOLAR_WORLD_ENTITIES) select.add(new Option(t(body.name), body.id));
  const systemSelect = panel.querySelector('[data-system]');
  systemSelect.add(new Option(t('选择行星系统'), ''));
  for (const id of SATELLITE_SYSTEMS) systemSelect.add(new Option(t(names.get(id)), id));
  const satellites = createSatelliteEphemeris(assets.satellites);
  const ephemerisNote = panel.querySelector('[data-ephemeris]');
  const observeButton = panel.querySelector('[data-observe]');
  const geometry = new THREE.SphereGeometry(1, 48, 32),
    entities = new Map(),
    orbitRoot = new THREE.Group();
  scene.add(orbitRoot);
  for (const body of SOLAR_WORLD_ENTITIES) {
    const material =
      body.id === 'Sun'
        ? new THREE.ShaderMaterial({
            vertexShader: vertex,
            fragmentShader: `varying vec3 surface,normalWorld,world;
void main(){float mu=max(0.,dot(normalize(normalWorld),normalize(cameraPosition-world)));
vec3 emission=mix(vec3(1.3,.60,.16),vec3(1.8,1.5,.92),pow(mu,.45));
gl_FragColor=vec4(emission,1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
          })
        : new THREE.ShaderMaterial({
            vertexShader: vertex,
            fragmentShader: fragment,
            uniforms: {
              baseColor: { value: new THREE.Color(body.color) },
              sunPosition: { value: new THREE.Vector3() },
              surfaceMap: { value: null },
              textured: { value: false },
              bands: { value: body.id === 'Jupiter' ? 0.16 : body.id === 'Saturn' ? 0.08 : 0 },
            },
          });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    const label = document.createElement('span');
    label.style.setProperty('--planet-color', '#' + body.color.toString(16).padStart(6, '0'));
    label.textContent = t(body.name);
    labelRoot.append(label);
    entities.set(body.id, { body, mesh, label });
  }
  // A compact optical halo is part of enhanced display only; physical-size
  // mode retains the actual solar limb without an enlarged glow footprint.
  const sunGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      vertexShader: `varying vec2 haloUV;void main(){haloUV=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 haloUV;void main(){float r=length(haloUV-.5)*2.;float glow=exp(-r*r*10.)*(1.-smoothstep(.65,1.,r));gl_FragColor=vec4(1.,.52,.16,glow*.35);}`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  scene.add(sunGlow);
  // The shell is 1.5% above the terrestrial radius (~96 km), lit from the Sun.
  const earthAir = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: `uniform vec3 sunPosition;varying vec3 surface,normalWorld,world;
void main(){vec3 n=normalize(normalWorld);float edge=pow(1.-max(0.,dot(n,normalize(cameraPosition-world))),3.5);
float light=smoothstep(-.16,.6,dot(n,normalize(sunPosition-world)));
gl_FragColor=vec4(.17,.46,1.,edge*(.06+.38*light));}`,
      uniforms: { sunPosition: { value: new THREE.Vector3() } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  scene.add(earthAir);
  const saturnRing = new THREE.Mesh(
    new THREE.RingGeometry(1.25, 2.3, 72),
    new THREE.MeshBasicMaterial({
      color: 0xa39173,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.62,
    })
  );
  entities.get('Saturn').mesh.add(saturnRing);
  const axisGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, -1.65),
    new THREE.Vector3(0, 0, 1.65),
  ]);
  const axis = new THREE.Line(
    axisGeometry,
    new THREE.LineBasicMaterial({ color: 0x86bed5, transparent: true, opacity: 0.65 })
  );
  entities.get('Earth').mesh.add(axis);
  const marker = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xffd68c })
  );
  scene.add(marker);
  const siteLabel = document.createElement('span');
  siteLabel.className = 'active';
  labelRoot.append(siteLabel);
  const markerStem = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineBasicMaterial({ color: 0xffd68c })
  );
  scene.add(markerStem);
  let width = 1,
    height = 1,
    target = 'Sun',
    enhanced = true,
    disposed = false,
    lastTime = NaN,
    lastOrbitTime = NaN,
    states = solarWorldState(getTime(), satellites),
    byId = new Map(states.map((state) => [state.id, state])),
    origin = new THREE.Vector3(),
    orbitQueue = [],
    lastOrbitKey = '',
    lastOrbitRefresh = -Infinity,
    systemParent = null,
    lastEphemerisStatus = '',
    pendingSatelliteFocus = null,
    unavailableTarget = null;
  function ensureSatellites() {
    if (satellites.status === 'idle' || satellites.status === 'error') satellites.load();
  }
  const ownedTextures = new Map();
  function requestTexture(id) {
    const shared = id === 'Moon' ? getMoonTexture() : null;
    if (shared) return shared;
    const url = id === 'Moon' ? assets.moon : assets.planets?.[id];
    if (!url) return null;
    if (!ownedTextures.has(id) && id !== target) return null;
    if (!ownedTextures.has(id)) {
      while (ownedTextures.size >= 2) {
        const oldest = ownedTextures.keys().next().value;
        ownedTextures.get(oldest).texture?.dispose();
        ownedTextures.delete(oldest);
      }
      const entry = { texture: null };
      ownedTextures.set(id, entry);
      new THREE.TextureLoader()
        .loadAsync(url)
        .then((texture) => {
          if (disposed || ownedTextures.get(id) !== entry) {
            texture.dispose();
            return;
          }
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.wrapS = THREE.RepeatWrapping;
          entry.texture = texture;
        })
        .catch(() => {});
    }
    return ownedTextures.get(id).texture;
  }
  const vector = new THREE.Vector3(),
    basis = new THREE.Matrix4();
  function translate() {
    panel.querySelectorAll('[data-text]').forEach((el) => (el.textContent = t(el.dataset.text)));
    for (const option of select.options) option.textContent = t(names.get(option.value));
    for (const option of systemSelect.options)
      option.textContent = option.value ? t(names.get(option.value)) : t('选择行星系统');
    for (const { body, label } of entities.values()) label.textContent = t(body.name);
    legend.textContent = t('位置与轨道采用真实比例') + '\n' + 'JPL SPK · Astronomy Engine · J2000';
  }
  const offLanguage = onLanguageChange(translate);
  translate();

  let atlas = null,
    selectedObject = null,
    solarVisible = true;
  const getAtlas = () => (atlas ??= createUniverseAtlas());
  const solarObjects = new Map(SOLAR_EXPLORER_OBJECTS.map((body) => [body.id, body]));
  function objectFor(id) {
    return solarObjects.get(id) || atlas?.getObject(id) || null;
  }
  function resolvePosition(id) {
    const solar = byId.get(id) || byId.get(SATELLITE_BY_ID.get(id)?.parent);
    if (solar) return solar.position;
    return objectFor(id)?.position?.map((ly) => ly / AU_LY) || null;
  }
  function syncCenter(id) {
    target = entities.has(id) ? id : 'Sun';
    select.value = entities.has(id) ? id : '';
    systemParent = SATELLITE_BY_ID.get(id)?.parent || (SATELLITE_SYSTEMS.includes(id) ? id : null);
    systemSelect.value = systemParent || '';
    pendingSatelliteFocus = null;
    unavailableTarget = null;
    lastOrbitKey = '';
    if (systemParent && !['Earth', 'Jupiter'].includes(systemParent)) ensureSatellites();
    selectedObject = objectFor(id);
  }
  const nav = createUniverseNavigation({
    camera,
    controls,
    element: renderer.domElement,
    resolvePosition,
    onCenterChange: syncCenter,
  });

  function chooseObject(object) {
    if (!object) return;
    if (entities.has(object.id)) {
      focus(object.id);
      return;
    }
    getAtlas();
    const extent =
      object.kind === 'survey'
        ? Math.max(2e6, Math.hypot(...object.position) * 0.012)
        : object.shape === 'point'
          ? 30000
          : Math.max(0.25, (object.radiusLy || 0) * 3.5);
    const framing = (object.focusDistanceLy ?? extent) / Math.min(1, camera.aspect);
    // Survey positions represent unresolved objects. The DESI outreach file
    // rounds each coordinate to 10,000 ly; retain a neighbourhood at this scale.
    const minLy =
      object.kind === 'survey'
        ? object.id.startsWith('survey:DESI:')
          ? 10000
          : 1000
        : object.shape === 'point'
          ? 1
          : (object.radiusLy || 0) * (object.kind === 'star' ? 1.02 : 0.002);
    const externalDisk =
      object.kind === 'galaxy' && object.shape !== 'point' && object.id !== 'galaxy:mw';
    nav.focus(object.id, framing / AU_LY, {
      minDistanceAU: Math.max(1e-7, minLy / AU_LY),
      skyDirection:
        externalDisk && nav.centerId !== object.id ? object.position.map((v) => -v) : null,
    });
  }
  const pickRay = new THREE.Raycaster(),
    cursor = new THREE.Vector2(),
    screenPoint = new THREE.Vector3();
  function pick(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left,
      y = clientY - rect.top;
    if (solarVisible) {
      cursor.set((x / width) * 2 - 1, 1 - (y / height) * 2);
      pickRay.setFromCamera(cursor, camera);
      const hits = [...entities.values()].filter((item) => item.mesh.visible);
      const hit = pickRay.intersectObjects(
        hits.map((item) => item.mesh),
        false
      )[0];
      if (hit) return solarObjects.get(hits.find((item) => item.mesh === hit.object).body.id);
      let best = 12,
        chosen;
      for (const item of hits) {
        screenPoint.copy(item.mesh.position).project(camera);
        if (screenPoint.z <= -1 || screenPoint.z >= 1) continue;
        const offset = Math.hypot(
          ((screenPoint.x + 1) * width) / 2 - x,
          ((1 - screenPoint.y) * height) / 2 - y
        );
        if (offset < best) {
          best = offset;
          chosen = solarObjects.get(item.body.id);
        }
      }
      if (chosen) return chosen;
    }
    return atlasActive || explorer.allStars ? atlas?.pick(x, y) : null;
  }

  const explorer = createUniverseExplorerUI({
    host,
    panel,
    canvas: renderer.domElement,
    getAtlas,
    pick,
    onSelect: (object) => {
      selectedObject = object;
    },
    onFocus: chooseObject,
    onBack: () => nav.back(),
    onHome: () => {
      nav.home();
      selectedObject = objectFor('Sun');
      showFov();
    },
    onScale: (stage, distanceLy) => {
      if (stage === '太阳系') {
        nav.home();
      } else {
        const id = stage === '银河系' || stage === '本星系群' ? 'galaxy:mw' : 'Sun';
        if (id === 'galaxy:mw') getAtlas();
        const framing = distanceLy / Math.min(1, camera.aspect);
        nav.focus(id, framing / AU_LY, {
          skyDirection: stage === '银河系' ? GALACTIC_BASIS[2] : null,
          minDistanceAU: id === 'galaxy:mw' ? (objectFor(id).radiusLy * 0.002) / AU_LY : undefined,
        });
      }
      showFov();
    },
    onGalacticView: (side) => {
      const galaxy = objectFor(nav.centerId);
      if (galaxy?.kind === 'galaxy' && galaxy.id !== 'galaxy:mw' && currentStage === galaxy.name) {
        if (side === 'sky')
          nav.orient(
            galaxy.position.map((v) => -v),
            [0, 0, 1]
          );
        else {
          const [, minor, normal] = galaxyAxes(galaxy);
          nav.orient(normal, minor);
        }
        return;
      }
      const edge = side === 'edge';
      nav.orient(GALACTIC_BASIS[edge ? 0 : 2], GALACTIC_BASIS[edge ? 2 : 1]);
    },
  });
  function setView(mode, remember = true) {
    if (remember) nav.remember();
    camera.fov = 44;
    showFov();
    pendingSatelliteFocus = null;
    systemParent =
      mode === 'earthmoon' ? 'Earth' : mode.startsWith('system:') ? mode.slice(7) : null;
    if (systemParent && !SATELLITE_SYSTEMS.includes(systemParent)) systemParent = null;
    target = systemParent || 'Sun';
    select.value = target;
    systemSelect.value = systemParent || '';
    controls.target.set(0, 0, 0);
    const d = systemParent
      ? (satelliteSystemRadiusKm(systemParent) / AU) * 3.1
      : mode === 'all'
        ? 65
        : 3.6;
    camera.position.set(d * 0.6, -d * 0.8, d * 0.65).divideScalar(Math.min(1, camera.aspect));
    nav.adopt(target);
    selectedObject = objectFor(target);
    lastOrbitKey = '';
    if (systemParent && !['Earth', 'Jupiter'].includes(systemParent)) ensureSatellites();
  }
  setView('all', false);
  function focus(id, remember = true) {
    if (!entities.has(id)) return;
    target = id;
    select.value = id;
    const satellite = SATELLITE_BY_ID.get(id);
    systemParent = satellite?.parent || (SATELLITE_SYSTEMS.includes(id) ? id : null);
    systemSelect.value = systemParent || '';
    const body = entities.get(id).body;
    const available = !satellite || satellites.state(id, getTime());
    const d = !available
      ? (satelliteSystemRadiusKm(satellite.parent) / AU) * 3.1
      : id === 'Sun'
        ? 3.6
        : Math.max((body.radiusKm / AU) * 8, satellite ? 1e-7 : id === 'Earth' ? 0.00045 : 0.00016);
    nav.focus(id, d * Math.hypot(1, 0.65), {
      remember,
      minDistanceAU: Math.max(1e-8, (body.radiusKm / AU) * 1.02),
    });
    if (!available && satellites.availability(id, getTime()) !== 'out-of-range')
      pendingSatelliteFocus = id;
    lastOrbitKey = '';
    if (systemParent && !['Earth', 'Jupiter'].includes(systemParent)) ensureSatellites();
  }
  if (initialTarget) focus(initialTarget);
  systemSelect.onchange = () =>
    setView(systemSelect.value ? `system:${systemSelect.value}` : 'inner');
  select.onchange = () => focus(select.value);
  panel
    .querySelectorAll('[data-view]')
    .forEach((button) => (button.onclick = () => setView(button.dataset.view)));
  panel.querySelector('[data-size]').onchange = (e) => (enhanced = e.target.checked);
  panel.querySelector('[data-orbits]').onchange = (e) => (orbitRoot.visible = e.target.checked);
  panel.querySelector('[data-ground]').onclick = () => onGround();
  observeButton.onclick = () => onObserve(target);
  ephemerisNote.onclick = () => {
    if (satellites.status === 'error') ensureSatellites();
  };
  function buildOrbit(id, time) {
    const points = solarWorldOrbit(id, time, 160, satellites).map((p) => new THREE.Vector3(...p));
    if (!points.length) return;
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({
        color: new THREE.Color(entities.get(id).body.color).lerp(new THREE.Color(0xb2c3d8), 0.2),
        transparent: true,
        opacity: id === 'Earth' ? 0.72 : id === 'Moon' ? 0.65 : 0.46,
        toneMapped: false,
      })
    );
    line.userData.body = id;
    orbitRoot.add(line);
  }
  function projectLabel(el, p) {
    vector.copy(p).project(camera);
    const visible =
      vector.z >= -1 && vector.z <= 1 && Math.abs(vector.x) < 1.05 && Math.abs(vector.y) < 1.05;
    el.hidden = !visible;
    if (visible) {
      const x = (vector.x * 0.5 + 0.5) * width;
      el.toggleAttribute('data-left', x + 16 + el.textContent.length * 12 > width);
      el.style.left = `${x}px`;
      el.style.top = `${(-vector.y * 0.5 + 0.5) * height}px`;
    }
  }
  let lastControlRefresh = -Infinity,
    atlasActive = false,
    lastStateRefresh = -Infinity,
    currentStage = '太阳系';
  let visibleMoonSystem = null;
  const focusLy = new THREE.Vector3(),
    observerAU = new THREE.Vector3();
  function drawUniverse() {
    const previousFov = camera.fov;
    nav.frame();
    if (camera.fov !== previousFov) showFov();
    origin.fromArray(nav.originAU);
    camera.updateMatrixWorld(true);
    focusLy.copy(controls.target).add(origin).multiplyScalar(AU_LY);
    const fromSun = observerAU.copy(camera.position).add(origin).length();
    const distanceLy = nav.distanceAU * AU_LY;
    const blend = THREE.MathUtils.smoothstep(
      Math.log10(Math.max(1, fromSun)),
      Math.log10(450),
      Math.log10(1800)
    );
    const near = fromSun < 1800;
    const settings = environment?.settings || {};
    if (fromSun > 160 && !atlas) getAtlas().prefetchStars();
    if (near || solarVisible) {
      // Release the shared sky's tile demand once when leaving the solar neighbourhood.
      sharedSky?.update(camera, getTime(), width, height, {
        brightness:
          (settings.starBrightness ?? 1) * (1 - blend) * (referenceSky.checked ? 1 : 0.19),
        showChart: referenceSky.checked && blend < 0.5,
        independentChart: true,
        showArt: referenceSky.checked && blend < 0.5,
        showDetail: referenceSky.checked && near,
      });
      if (near) sharedSky?.render();
    }
    const center = objectFor(nav.centerId);
    atlasActive = blend > 0;
    if (atlasActive || explorer.allStars) {
      renderer.clearDepth();
      getAtlas().render(renderer, {
        centerLy: focusLy.toArray(),
        distanceLy,
        quaternion: camera.quaternion,
        fov: camera.fov,
        aspect: camera.aspect,
        width,
        height,
        pixelRatio: renderer.getPixelRatio(),
        opacity: blend,
        allStars: explorer.allStars,
        onlineStars: explorer.onlineStars,
        backgroundGalaxies: explorer.backgroundGalaxies,
        selectedId: selectedObject?.id,
        centerId: nav.centerId,
        stars: settings.stars !== false,
        milky: settings.milky !== false,
        skyCulture: settings.skyCulture,
        chartEnabled: settings.starChartEnabled !== false && blend >= 0.5,
        constellationLines: settings.constellationLines !== false,
        names: settings.starLabels !== false,
        catalogNames: settings.catalogStarLabels === true,
        figureNames: settings.constellationNames !== false,
        deepSkyNames: settings.deepSkyObjects !== false,
        labelDensity: settings.starLabelDensity ?? 0.95,
      });
    }
    renderer.clearDepth();
    solarVisible = near;
    labelRoot.hidden = !near;
    if (near) labelRoot.style.opacity = String(1 - blend);
    legend.hidden = !near;
    readout.hidden = !near;
    if (!near) {
      ephemerisNote.hidden = true;
      observeButton.hidden = true;
    }
    const outsideGalaxy = focusLy.length() > 1.8e5;
    const framedDistance = distanceLy * Math.min(1, camera.aspect);
    currentStage = universeStage(
      outsideGalaxy ? Math.max(framedDistance, focusLy.length()) : framedDistance
    );
    const atCenter =
      !nav.detached &&
      (!nav.transitioning ||
        (center?.position &&
          Math.hypot(...center.position.map((v, i) => v - nav.centerLy[i])) <
            Math.max(1e-9, distanceLy * 0.01)));
    if (
      center?.kind === 'galaxy' &&
      atCenter &&
      distanceLy * Math.min(1, camera.aspect) <
        Math.max(center.radiusLy * 5, center.shape === 'point' ? 90000 : 0)
    )
      currentStage = center.name;
    else if (atCenter && center?.kind === 'star' && !entities.has(nav.centerId)) {
      const hostGalaxy = center.hostId && objectFor(center.hostId);
      if (hostGalaxy && framedDistance < hostGalaxy.radiusLy * 4) currentStage = hostGalaxy.name;
      else if (framedDistance < Math.max(1, center.focusDistanceLy || 0) * 2) currentStage = '恒星';
    }
    explorer.update({
      center: nav.detached ? null : center,
      selected: selectedObject,
      canBack: nav.canBack,
      stage: currentStage,
      atlasActive,
      lyPerPixel: (2 * distanceLy * Math.tan((camera.fov * Math.PI) / 360)) / height,
      labelDensity: settings.starLabelDensity ?? 0.95,
      catalogStatus: atlas?.catalogStatus,
      labels: atlasActive ? atlas.projectCandidates : null,
    });
    return near;
  }
  function update(time = getTime(), dt = 0) {
    if (performance.now() - lastControlRefresh > 500) {
      skyControls?.refresh();
      earthControls?.refresh();
      lastControlRefresh = performance.now();
    }
    if (disposed) return;
    if (
      (time !== lastTime && (solarVisible || performance.now() - lastStateRefresh > 500)) ||
      satellites.status !== lastEphemerisStatus
    ) {
      states = solarWorldState(time, satellites);
      byId = new Map(states.map((state) => [state.id, state]));
      lastStateRefresh = performance.now();
      lastTime = time;
      if (satellites.status !== lastEphemerisStatus) lastOrbitKey = '';
      lastEphemerisStatus = satellites.status;
    }
    if (!drawUniverse()) return;
    if (pendingSatelliteFocus === target && byId.has(target)) focus(target, false);
    const selectedSatellite = SATELLITE_BY_ID.get(target);
    const selectedState = byId.get(target);
    if (selectedSatellite && !selectedState && unavailableTarget !== target && !nav.transitioning) {
      // Changing the clock outside the pack window must not leave the camera
      // at a tiny moon-close distance inside its parent planet.
      unavailableTarget = target;
      const d = (satelliteSystemRadiusKm(selectedSatellite.parent) / AU) * 3.1;
      controls.target.set(0, 0, 0);
      camera.position.set(d * 0.6, -d * 0.8, d * 0.65);
    } else if (selectedState && unavailableTarget === target) {
      unavailableTarget = null;
      focus(target, false);
    } else if (!selectedSatellite) unavailableTarget = null;
    const systemPixels = systemParent
      ? ((satelliteSystemRadiusKm(systemParent) / AU) * height) /
        (Math.tan((camera.fov * Math.PI) / 360) * nav.distanceAU)
      : 0;
    visibleMoonSystem =
      systemPixels >= (visibleMoonSystem === systemParent ? 16 : 24) ? systemParent : null;
    const orbitKey = `${visibleMoonSystem || 'solar'}:${Math.floor(time / ((visibleMoonSystem ? 1 : 30) * 86400000))}`;
    if (
      orbitKey !== lastOrbitKey &&
      (!lastOrbitKey || (!orbitQueue.length && performance.now() - lastOrbitRefresh > 1500))
    ) {
      lastOrbitRefresh = performance.now();
      lastOrbitKey = orbitKey;
      lastOrbitTime = time;
      orbitQueue = visibleMoonSystem
        ? MAJOR_SATELLITES.filter((b) => b.parent === visibleMoonSystem && byId.has(b.id)).map(
            (b) => b.id
          )
        : SOLAR_WORLD_BODIES.filter((b) => b.period && b.id !== 'Moon').map((b) => b.id);
      for (const line of [...orbitRoot.children]) {
        orbitRoot.remove(line);
        line.geometry.dispose();
        line.material.dispose();
      }
    }
    // One orbit per frame keeps first entry responsive; celestial positions are
    // immediately available even while outer orbit trails finish sampling.
    if (orbitQueue.length && orbitRoot.visible) buildOrbit(orbitQueue.shift(), lastOrbitTime);
    const distance = camera.position.distanceTo(controls.target);
    camera.near = Math.max(1e-9, Math.min(0.01, distance / 1000));
    camera.far = Math.max(100, distance * 3);
    camera.updateProjectionMatrix();
    const sunPosition = new THREE.Vector3().fromArray(byId.get('Sun').position).sub(origin);
    for (const { body, mesh, label } of entities.values()) {
      const satellite = SATELLITE_BY_ID.get(body.id);
      mesh.visible =
        byId.has(body.id) &&
        (!satellite || satellite.parent === visibleMoonSystem || body.id === target);
      label.hidden = !mesh.visible;
    }
    for (const state of states) {
      const item = entities.get(state.id),
        { mesh, label } = item;
      mesh.position.fromArray(state.position).sub(origin);
      const r = solarWorldDisplayRadius(state, camera.position.distanceTo(mesh.position), enhanced);
      mesh.scale.setScalar(r);
      item.radius = r;
      if (state.id !== 'Sun') {
        const axes = solarWorldBodyAxes(state.id, time);
        basis.makeBasis(
          new THREE.Vector3(...axes[0]),
          new THREE.Vector3(...axes[1]),
          new THREE.Vector3(...axes[2])
        );
        mesh.quaternion.setFromRotationMatrix(basis);
        mesh.material.uniforms.sunPosition.value.copy(sunPosition);
        if (state.id !== 'Earth') {
          const surface = requestTexture(state.id);
          mesh.material.uniforms.surfaceMap.value = surface;
          mesh.material.uniforms.textured.value = !!surface;
          if (surface) mesh.material.uniforms.bands.value = 0;
        }
      }
      label.className = state.id === selectedObject?.id ? 'active' : '';
    }
    const earth = entities.get('Earth'),
      tex = getEarthTexture();
    const earthPixels =
      (earth.radius * height) /
      (2 *
        Math.tan((camera.fov * Math.PI) / 360) *
        Math.max(1e-12, camera.position.distanceTo(earth.mesh.position)));
    sunGlow.position.copy(sunPosition);
    sunGlow.quaternion.copy(camera.quaternion);
    sunGlow.scale.setScalar(entities.get('Sun').radius * 6);
    sunGlow.visible = enhanced;
    earthAir.position.copy(earth.mesh.position);
    earthAir.scale.setScalar(earth.radius * 1.015);
    if (sharedEarth) {
      earth.mesh.material.visible = false;
      earthAir.visible = false;
      sharedEarth.update({
        time,
        camera,
        earthPosition: earth.mesh.position.toArray(),
        unitsPerKm: 1 / AU,
        displayScale: (earth.radius * AU) / 6371,
        hideGeography: earthPixels < 14,
        width,
        height,
      });
    }
    earthAir.material.uniforms.sunPosition.value.copy(sunPosition);
    earth.mesh.material.uniforms.surfaceMap.value = tex;
    earth.mesh.material.uniforms.textured.value = !!tex && tex.image?.width > 1;
    for (const line of orbitRoot.children) {
      line.position.copy(origin).negate();
      const parent = SATELLITE_BY_ID.get(line.userData.body)?.parent;
      if (parent) line.position.add(new THREE.Vector3(...byId.get(parent).position));
    }
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const site = getSite(),
      direction = solarWorldSiteDirection(site, time);
    marker.visible = markerStem.visible = !!direction && earthPixels > 8;
    if (marker.visible) {
      marker.position
        .copy(earth.mesh.position)
        .addScaledVector(new THREE.Vector3(...direction), earth.radius * 1.03);
      marker.scale.setScalar(earth.radius);
      const end = earth.mesh.position
          .clone()
          .addScaledVector(new THREE.Vector3(...direction), earth.radius * 1.5),
        a = markerStem.geometry.attributes.position;
      a.setXYZ(0, ...marker.position.toArray());
      a.setXYZ(1, ...end.toArray());
      a.needsUpdate = true;
      markerStem.geometry.computeBoundingSphere();
      siteLabel.textContent = site.name || t('观测地点');
      const view = camera.position.clone().sub(marker.position).normalize();
      siteLabel.hidden = view.dot(new THREE.Vector3(...direction)) < 0;
      if (!siteLabel.hidden) projectLabel(siteLabel, end);
    } else siteLabel.hidden = true;
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const occupied = [];
    for (const { mesh, label, radius } of [...entities.values()].sort(
      (a, b) =>
        (a.body.id === selectedObject?.id
          ? -3
          : a.body.id === target
            ? -2
            : a.body.id === 'Earth'
              ? -1
              : 0) -
        (b.body.id === selectedObject?.id
          ? -3
          : b.body.id === target
            ? -2
            : b.body.id === 'Earth'
              ? -1
              : 0)
    )) {
      if (!mesh.visible) {
        label.hidden = true;
        continue;
      }
      projectLabel(label, mesh.position.clone().addScaledVector(camera.up, radius * 1.2));
      if (!label.hidden) {
        label.classList.toggle(
          'locator',
          enhanced &&
            (radius * height) /
              (2 *
                Math.tan((camera.fov * Math.PI) / 360) *
                Math.max(radius, camera.position.distanceTo(mesh.position))) <
              2
        );
        const x = parseFloat(label.style.left),
          y = parseFloat(label.style.top);
        if (occupied.some((p) => Math.abs(p.x - x) < 70 && Math.abs(p.y - y) < 20))
          label.hidden = true;
        else occupied.push({ x, y });
      }
    }
    if (!siteLabel.hidden) {
      const x = parseFloat(siteLabel.style.left);
      let y = parseFloat(siteLabel.style.top);
      for (
        let attempt = 0;
        attempt < 4 && occupied.some((p) => Math.abs(p.x - x) < 90 && Math.abs(p.y - y) < 22);
        attempt++
      )
        y += 23;
      siteLabel.hidden = y > height - 18;
      siteLabel.style.top = `${y}px`;
    }
    const selected = selectedState || entities.get(target).body,
      earthPosition = byId.get('Earth').position;
    const siteName = site?.name || t('观测地点');
    observeButton.hidden = !['Sun', 'Earth', 'Moon', 'Mars'].includes(target);
    let lines = `${t(selected.name)} · ${enhanced ? t('天体显示增强') : t('真实尺寸')}`;
    if (selectedSatellite) {
      lines += `\n${t('平均半径')}  ${selected.radiusKm.toLocaleString()} km\n${t('公转周期')}  ${selected.period.toLocaleString()} ${t('天')}`;
      if (selectedState) {
        const parentPosition = byId.get(selectedSatellite.parent).position;
        const separation =
          Math.hypot(...selected.position.map((v, i) => v - parentPosition[i])) * AU;
        lines += `\n${t('距母星中心')}  ${separation.toLocaleString(undefined, { maximumFractionDigits: 0 })} km`;
      }
    } else {
      lines += `\n${t('日心距离')}  ${Math.hypot(...selected.position).toFixed(4)} AU\n${t('地心距离')}  ${(Math.hypot(...selected.position.map((n, i) => n - earthPosition[i])) * AU).toLocaleString(undefined, { maximumFractionDigits: 0 })} km\n${t('地面位置')}  ${siteName}`;
    }
    readout.textContent = lines;
    const needsPack = systemParent && !['Earth', 'Jupiter'].includes(systemParent);
    ephemerisNote.hidden = !needsPack;
    ephemerisNote.style.cursor = satellites.status === 'error' ? 'pointer' : 'default';
    ephemerisNote.textContent = !needsPack
      ? ''
      : satellites.status === 'loading'
        ? t('正在载入卫星轨道…')
        : satellites.status === 'error'
          ? t('卫星轨道载入失败 · 点击重试')
          : time < satellites.start || time >= satellites.end
            ? t('卫星星历覆盖 2026—2030 · 调整时间查看')
            : t('卫星星历 · JPL 2026—2030');
    renderer.render(scene, camera);
    sharedEarth?.renderEffects();
  }
  return {
    scene,
    camera,
    update,
    focus,
    setView,
    get caption() {
      const name = objectFor(nav.centerId)?.name;
      return atlasActive && name && name !== currentStage
        ? t(currentStage) + ' · ' + t(name)
        : t(currentStage);
    },
    get atlasActive() {
      return atlasActive;
    },
    navigationPose() {
      if (observerAU.length() * AU_LY > 1e7) return null;
      return {
        position: camera.position.clone().add(origin).toArray(),
        quaternion: camera.quaternion.toArray(),
        fov: camera.fov,
      };
    },
    restoreNavigationPose(pose) {
      if (!pose?.position?.every(Number.isFinite) || Math.hypot(...pose.position) > 110) return;
      setView('inner', false);
      camera.position.fromArray(pose.position).sub(origin);
      camera.quaternion.fromArray(pose.quaternion).normalize();
      camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      controls.target
        .copy(camera.position)
        .addScaledVector(forward, Math.max(0.001, camera.position.length()));
      camera.fov = Math.max(0.006, Math.min(100, pose.fov || 44));
      showFov();
      camera.updateProjectionMatrix();
      nav.adopt('Sun');
    },
    resize(w, h) {
      if (width === w && height === h) return;
      width = Math.max(1, w);
      height = Math.max(1, h);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      explorer.dispose();
      nav.dispose();
      atlas?.dispose();
      controls.dispose();
      skyControls?.dispose();
      earthControls?.dispose();
      sharedSky?.dispose();
      sharedEarth?.dispose();
      offLanguage?.();
      panel.remove();
      labelRoot.remove();
      legend.remove();
      scene.traverse((o) => {
        if (o.geometry && o.geometry !== geometry) o.geometry.dispose();
        if (o.material)
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
      });
      geometry.dispose();
      for (const entry of ownedTextures.values()) entry.texture?.dispose();
      ownedTextures.clear();
    },
  };
}
