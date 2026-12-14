import { numberField, referenceShenzhou } from '../../../src/station-flight-numbers.js';
import { horizon } from './horizon.js';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { earthReflection } from '../../../src/station-reflection.js';
import { loadStation, exportBinary } from './station.js';
const $ = (id) => document.getElementById(id);
const views = {
  orbit: [
    '在轨',
    '天宫空间站',
    'flyby',
    [-3, -6, 0],
    [0.59, -1.04, 0.489],
    420,
    240,
    [-0.77, -0.65, 0.94],
  ],
  flyby: [
    '绕飞全景',
    '天宫空间站',
    'flyby',
    [-3, -6, 0],
    [0, -0.043, 1],
    350,
    314,
    [-0.53, 0.11, 1],
  ],
  node: [
    '节点舱',
    '天和 · 节点舱',
    'flyby',
    [1, 0, 0],
    [0.87, -0.68, -0.77],
    56,
    36,
    [0.9, 0.2, -0.4],
  ],
  dock: [
    '对接口',
    '天和 · 前向对接口',
    'TH',
    [9.2, 0, 0],
    [1, -0.125, 0.13],
    24,
    15,
    [0.76, 0.48, 0.66],
  ],
  nadir: [
    '舱面',
    '问天与梦天 · 舱壁',
    'flyby',
    [-7, -2, 3],
    [0, -0.027, 1],
    133,
    121,
    [-0.61, 0.25, 1],
  ],
  latch: [
    '接合缝',
    '神舟与天和 · 接合',
    'flyby',
    [7.65, 2.1, -1.56],
    [0.03, 0.72, -1],
    17,
    11.6,
    [0.28, 0.81, -0.57],
  ],
  detail: [
    '舷窗',
    '天和 · 舷窗和锁定座',
    'TH',
    [-20, -6, 0],
    [0.24, -1, 0.16],
    31,
    19,
    [0.53, -0.64, 0.21],
  ],
  side: [
    '接口侧视',
    '天和 · 节点舱外露轮廓',
    'TH',
    [5.6, 0, 0],
    [0.55, -1, 0.38],
    22,
    14,
    [0.88, -0.15, 0.73],
  ],
  root: [
    '天和翼根',
    '天和 · 翼根和展开机构',
    'TH',
    [-28, -16, 0],
    [0.42, -0.47, 1],
    41,
    26,
    [-0.65, -0.23, 1],
  ],
  cmg: [
    '锥段',
    '天和 · 大小柱段过渡处',
    'TH',
    [-34, 0, 6],
    [0.82, -0.62, 0.81],
    36,
    24,
    [0.55, -0.13, 1],
  ],
  windward: [
    '问天迎风面',
    '问天 · 朝天面 9 位与迎风面 5 位',
    'WT',
    [6.5, -65, 0.75],
    [1, 0.046, 0.45],
    25,
    20,
    [0.9, -0.46, 1],
  ],
  mounts: [
    '暴露平台',
    '问天 · 气闸舱外侧',
    'WT',
    [2, -65, 3],
    [0.73, -0.29, 1],
    36,
    22,
    [-0.31, 0.38, 1],
  ],
  decks: ['载荷舱', '梦天 · 展开平台', 'MT', [2, 62, 4], [0.61, 0.42, 1], 40, 24, [0.82, -0.27, 1]],
  joint: [
    '梦天翼根',
    '梦天 · 双轴驱动机构',
    'MT',
    [0, 94, 0],
    [0.23, 0.51, 1],
    63,
    37,
    [0.74, 0.31, 1],
  ],
  wtBay: [
    '问天资源舱',
    '问天 · 资源舱侧架与天线',
    'WT',
    [0, -79.3, 1.5],
    [0.38, 0.05, 1],
    33,
    24,
    [0.79, 0.35, 0.66],
  ],
  mtBay: [
    '梦天资源舱',
    '梦天 · 资源舱侧架与天线',
    'MT',
    [0, 80.4, 0.8],
    [-0.3, -0.07, 1],
    32,
    24,
    [-0.72, -0.6, 0.65],
  ],
  mastEnd: [
    '主梁端面',
    '梦天 · 主梁与三角形导口',
    'MT',
    [24.65, 95.3, 0],
    [1, 0.24, -0.18],
    10,
    6.4,
    [0.61, -0.67, 0.85],
  ],
  tip: [
    '翼尖',
    '梦天 · 端梁与张紧线',
    'MT',
    [133, 95.3, 0],
    [0.31, -0.125, 1],
    42,
    27,
    [0.44, 0.81, 1],
  ],
  truss: [
    '桁架',
    '梦天 · 柔性翼中央桁架',
    'MT',
    [29, 95, 0],
    [1, -0.34, -0.18],
    32,
    19,
    [0.45, 0.78, -0.63],
  ],
  TH: ['天和', '天和核心舱', 'TH', [-34, 0, 0], [0.25, -1, 0.39], 118, 88, [0.4, 0.12, 1]],
  WT: ['问天', '问天实验舱', 'WT', [0, -52, 0], [-1, 0.22, 0.49], 108, 58, [-0.62, 0.68, 1]],
  MT: ['梦天', '梦天实验舱', 'MT', [0, 52, 0], [1, -0.3, 0.47], 108, 54, [0.64, -0.72, 1]],
  wing: [
    '问天翼根',
    '问天 · 双轴驱动机构',
    'WT',
    [0, -95, 0],
    [0.16, -0.52, 1],
    76,
    44,
    [0.68, -0.43, 1],
  ],
  szHatch: [
    '神舟舱门',
    '神舟 · 轨道舱人员进出舱门',
    'SZ',
    [20.16, 0, -4.67],
    [0.085, 0.255, -1],
    19,
    12.35,
    [0.65, -0.6, -0.74],
  ],
  collar: [
    '对接环',
    '神舟 · 主动端侧视',
    'SZ',
    [11.82, 0, 1.04],
    [-0.295, -0.182, 0.984],
    18,
    13,
    [-0.97, -0.46, 0.36],
  ],
  probe: [
    '主动端',
    '神舟 · 主动对接机构',
    'SZ',
    [9.73, 0, 0],
    [-1, -0.23, 0.23],
    24,
    16,
    [-0.96, -0.28, 0.85],
  ],
  SZ: ['神舟', '神舟飞船', 'SZ', [27, 0, 0], [0.39, -0.78, 0.59], 78, 61, [0.78, -0.8, 1]],
  TZ: ['天舟', '天舟货运飞船', 'TZ', [-103, 0, 0], [0.24, -1, 0.36], 75, 45, [0.72, -0.54, 1]],
  xtPlan: [
    '巡天展开',
    '巡天 · 十字形太阳翼',
    'XT',
    [205, 28, 0],
    [0, -0.001, 1],
    132,
    80,
    [0.47, -0.31, 1],
  ],
  XT: ['巡天', '巡天望远镜', 'XT', [205, 36, 2], [1, 0.42, 0.51], 105, 54, [0.76, 0.5, 1]],
  all: [
    '分离',
    '六型飞行器 · 独立展示',
    'all',
    [61, -8, 0],
    [0.025, -0.78, 1],
    574,
    374,
    [0.66, -0.54, 1],
  ],
};
async function init() {
  const renderer = new T.WebGLRenderer({
    canvas: $('space'),
    antialias: true,
    powerPreference: 'high-performance',
  });

  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(20, 1, 0.2, 3000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.minDistance = 2;
  controls.maxDistance = 6000;
  controls.zoomToCursor = true;
  scene.background = new T.Color(0x060a11);
  scene.environment = earthReflection(renderer).texture;
  scene.environmentIntensity = 0.71;
  const sun = new T.DirectionalLight(0xfffaf2, 4.55),
    fill = new T.AmbientLight(0xe9efff, 0.22);
  scene.add(sun, sun.target, fill);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(4096, renderer.capabilities.maxTextureSize));
  sun.shadow.autoUpdate = false;
  const data = Uint8Array.fromBase64
    ? Uint8Array.fromBase64($('packed').textContent)
    : Uint8Array.from(atob($('packed').textContent), (s) => s.charCodeAt(0));
  $('packed').remove();
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  const station = await loadStation(await new Response(stream).arrayBuffer());
  scene.add(station.root);
  const globe = await horizon('data:image/jpeg;base64,' + $('cloud').textContent);
  $('cloud').remove();
  scene.add(globe);
  let earth = true,
    clay = false;
  const plaster = new T.MeshStandardMaterial({
    color: 0xbcbeba,
    roughness: 0.8,
    side: T.DoubleSide,
  });
  function setEarth(active) {
    earth = active;
    globe.visible = active && !clay;
    $('earth').setAttribute('aria-pressed', String(globe.visible));
    redraw();
  }
  function setClay(on) {
    clay = on;
    $('clay').setAttribute('aria-pressed', String(on));
    setEarth(earth);
    sun.shadow.needsUpdate = true;
  }
  $('earth').onclick = () => {
    if (clay) {
      setClay(false);
      setEarth(true);
    } else setEarth(!earth);
  };
  $('clay').onclick = () => setClay(!clay);
  let key = 'orbit',
    real = true,
    dirty = true,
    axis = new T.Vector3();
  function redraw() {
    dirty = true;
  }
  function relight() {
    const dir = axis
      .clone()
      .applyAxisAngle(new T.Vector3(0, 0, 1), (Number($('light').value) * Math.PI) / 180);
    sun.position.copy(sun.target.position).addScaledVector(dir, 470);
    sun.shadow.needsUpdate = true;
    redraw();
  }
  function frame() {
    const [, , , target, delta, width, height, light] = views[key];
    camera.fov = key === 'xtPlan' ? 4 : key === 'flyby' ? 9 : 20;
    let fit =
      (Math.max(width / camera.aspect, height) * 0.5) / Math.tan((camera.fov * Math.PI) / 360);
    controls.reset();
    camera.updateProjectionMatrix();
    controls.target.fromArray(target);
    const direction = new T.Vector3(...delta).normalize();
    let extent = width;
    // Fit single vehicles in the chosen camera basis. Long solar wings can
    // be far closer than the barrel and invisible printing inserts must not
    // pull the centre away from the active model.
    if (['SZ', 'TH', 'MT', 'WT', 'TZ', 'XT', 'xtPlan', 'all'].includes(key)) {
      const right = new T.Vector3().crossVectors(camera.up, direction).normalize();
      const up = new T.Vector3().crossVectors(direction, right);
      const basis = new T.Matrix4().makeBasis(right, up, direction),
        inv = basis.clone().invert();
      const bounds = new T.Box3(),
        tr = new T.Matrix4(),
        p = new T.Vector3();
      station.root.updateMatrixWorld(true);
      station.root.traverseVisible((o) => {
        if (!o.isMesh || !o.material.visible) return;
        tr.multiplyMatrices(inv, o.matrixWorld);
        const a = o.geometry.attributes.position;
        for (let i = 0; i < a.count; i++)
          bounds.expandByPoint(p.fromBufferAttribute(a, i).applyMatrix4(tr));
      });
      const span = bounds.getSize(new T.Vector3());
      const halfFov = Math.tan((camera.fov * Math.PI) / 360);
      extent = Math.max(span.x, span.y, span.z) * 1.2;
      const free = Math.max(0.56, Math.min(0.74, 1 - 212 / innerHeight));
      fit = Math.max(span.x / (camera.aspect * 0.91), span.y / free) / (2 * halfFov) + span.z * 0.5;
      bounds
        .getCenter(controls.target)
        .applyMatrix4(basis)
        .addScaledVector(up, -0.066 * fit * halfFov);
    }
    camera.position.copy(controls.target).addScaledVector(direction, fit);
    controls.update();
    sun.target.position.copy(controls.target);
    const sh = sun.shadow.camera,
      r = Math.max(extent * 0.63, 18);
    Object.assign(sh, { left: -r, right: r, top: r, bottom: -r, near: 150, far: 790 });
    sh.updateProjectionMatrix();
    sun.shadow.normalBias = (r * 2.1) / sun.shadow.mapSize.x;
    sun.shadow.bias = (-r * 0.8) / sun.shadow.mapSize.x / 640;
    axis.fromArray(light).normalize();
    $('light').value = '0';
    relight();
  }
  let number = referenceShenzhou;
  const field = numberField('神舟', number, (n) => {
    number = n;
    station.renumber(n);
    refreshTitle();
    redraw();
  });
  $('identity').append(field);
  function refreshTitle() {
    const [, title, assembly] = views[key];
    $('travel').hidden = !real || key !== 'latch';
    $('identity').hidden = key === 'latch' || !real || !['flyby', 'all', 'SZ'].includes(assembly);
    $('title').textContent = key === 'SZ' && number && real ? title + ' · SZ-' + number : title;
    $('subtitle').textContent =
      assembly === 'flyby'
        ? number === referenceShenzhou || !real
          ? '2023.10.30   /   神十六撤离后'
          : '绕飞构型   /   自定义外观'
        : assembly === 'all' || assembly === 'XT'
          ? '独立展示   /   非在轨组合'
          : '单体观察   /   已分离';
  }
  const travel = $('separation');
  function moveShip() {
    const gap = Number(travel.value);
    station.separate(gap * 0.04);
    refreshTitle();
    if (gap) $('subtitle').textContent = '分离示意   /   非实测行程';
    relight();
  }
  travel.oninput = moveShip;
  const shortcuts = {
    orbit: 'main',
    flyby: 'main',
    node: 'close',
    dock: 'close',
    latch: 'close',
    root: 'close',
    joint: 'close',
    truss: 'more',
    mounts: 'more',
    decks: 'more',
    probe: 'more',
    all: 'more',
  };
  const list = $('viewList');
  list.add(new Option('全部机位', ''));
  list.options[0].disabled = true;
  for (const [label, ids] of Object.entries({
    '组合视角': ['orbit', 'flyby', 'nadir', 'node', 'all'],
    '对接机构': ['dock', 'side', 'probe', 'collar', 'szHatch', 'latch'],
    '太阳翼': ['root', 'wing', 'joint', 'truss', 'mastEnd', 'tip', 'wtBay', 'mtBay'],
    '舱体细节': ['detail', 'cmg', 'mounts', 'windward', 'decks'],
    '单体观察': ['TH', 'WT', 'MT', 'SZ', 'TZ', 'XT', 'xtPlan'],
  })) {
    const set = document.createElement('optgroup');
    set.label = label;
    for (const id of ids) set.append(new Option(views[id][0], id));
    list.append(set);
  }
  list.onchange = () => choose(list.value);
  function choose(view) {
    if (key === 'latch') station.separate(0);
    travel.value = '0';
    key = view;
    station.compose(views[key][2]);
    setEarth(key === 'orbit' || key === 'flyby');
    refreshTitle();
    const shortcut = $(view).offsetWidth > 0;
    list.value = shortcut ? '' : view;
    list.classList.toggle('active', !shortcut);
    for (const b of $('views').children) b.setAttribute('aria-pressed', String(b.id === view));
    frame();
  }
  for (const [id, [label]] of Object.entries(views)) {
    const b = document.createElement('button');
    b.textContent = label;
    b.id = id;
    if (shortcuts[id]) b.dataset.shortcut = shortcuts[id];
    b.onclick = () => choose(id);
    $('views').appendChild(b);
  }
  for (const id of ['real', 'print'])
    $(id).onclick = () => {
      real = id === 'real';
      travel.value = '0';
      station.setStyle(real);
      refreshTitle();
      $('real').setAttribute('aria-pressed', String(real));
      $('print').setAttribute('aria-pressed', String(!real));
      relight();
    };
  $('light').oninput = relight;
  $('reset').onclick = () => {
    if (key === 'latch') {
      travel.value = '0';
      moveShip();
    }
    frame();
  };
  $('export').onclick = async () => {
    const b = $('export');
    b.disabled = true;
    b.textContent = '导出中…';
    try {
      const filename = '天宫_' + views[key][2] + (real ? '_在轨拟真' : '_打印预览') + '.glb';
      const bytes = await exportBinary(station.root);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } finally {
      b.textContent = '导出 GLB';
      b.disabled = false;
    }
  };
  function toggle() {
    document.body.classList.toggle('clean');
  }
  $('hide').onclick = toggle;
  $('space').addEventListener('dblclick', toggle);
  $('about').onclick = () => $('info').showModal();
  $('close').onclick = () => $('info').close();
  window.onkeydown = (e) => {
    if (e.target.matches('input,select')) return;
    if (e.key.toLowerCase() === 'h') toggle();
    if (e.key === 'Escape') document.body.classList.remove('clean');
    if (e.key.toLowerCase() === 'r') frame();
  };
  function size() {
    const sample = Math.sqrt(4600000 / (innerWidth * innerHeight));
    renderer.setPixelRatio(Math.max(1, Math.min(2, Math.max(devicePixelRatio, sample))));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    frame();
  }
  controls.addEventListener('change', redraw);
  window.addEventListener('resize', size);
  size();
  choose(key);
  renderer.setAnimationLoop(() => {
    controls.update();
    if (!dirty) return;
    camera.far = Math.max(3000, controls.getDistance() + 600);
    camera.near = Math.max(0.05, Math.min(60, controls.getDistance() * 0.053));
    camera.updateProjectionMatrix();
    // Swap only actual visible surfaces. A scene override would also
    // render hidden printing inserts in this inspection mode.
    if (clay) {
      const original = new Map();
      station.root.traverseVisible((o) => {
        if (o.isMesh && o.material.visible) {
          original.set(o, o.material);
          o.material = plaster;
        }
      });
      try {
        renderer.render(scene, camera);
      } finally {
        for (const [o, m] of original) o.material = m;
      }
    } else renderer.render(scene, camera);
    dirty = false;
    if ($('loading')) $('loading').remove();
  });
}
init().catch((e) => {
  console.error(e);
  $('loading').textContent = '模型载入失败 · ' + e.message;
});
