import { cleanFlightNumbers, numberField, presetNumbers } from './station-flight-numbers.js';
import { setFlightNumber } from './station-lettering.js';
import { installGuestbook } from './guestbook.js';
import { installStationEva } from './station-eva-launcher.js';
import { installStationArmLauncher } from './station-arm-launcher.js';
import { stationOrbitNear } from './station-camera-depth.js';
import { installStationTranspositionPanel } from './station-transposition-panel.js';
import { resizeRenderSurface } from './render-surface.js';
import { installCameraFocus } from './camera-focus.js';
import { spacecraftLabelNames } from './spacecraft-labels.js';
import { focusedLabelId } from './spacecraft-label-layout.js';
import { createSpacecraftLabelPlacer } from './spacecraft-label-placer.js';
import { installSkyCultureControls } from './sky-culture-controls.js';
import { installBirthdayCard } from './birthday-card.js';
import { installWorldExplorer } from './world-explorer.js';
import { installPlanetaryObservatory } from './planetary-observatory.js';
import { saveSkyCultureScreenshot } from './sky-culture-screenshot.js';
import { installFloatingWindows } from './floating-windows.js';
import { installAttitudeNavball } from './attitude-navball.js';
import { installMainFlight } from './main-flight.js';
import { flightVessel } from './free-flight-vessels.js';
import { startupStatus } from './startup-status.js';
import { installFreeFlight } from './free-flight.js';
import { installSpacecraftLights } from './spacecraft-lights.js';
import { installXuntianScope } from './xuntian-scope.js';
import { installFlightLab } from './flight-lab.js';
import { installVisitorCounter } from './visitor-widget.js';
import { readPackedModel, hydrateOrbitData } from './runtime-assets.js';
import { installHelp } from './help.js';
import { installHelpExamples } from './help-examples.js';
import { MusicPlayer } from './music-player.js';
import { missionLibrary } from './mission-library.js';
import { t, initLanguage, languageReady, onLanguageChange, setText, getLanguage } from './i18n.js';
import { installSidebar } from './sidebar.js';
import { readLab, validateDevices } from './payload-catalog.js';
import { installPayloadLab } from './payload-launcher.js';
import { installSceneShare } from './scene-share.js';
import { installSessionMemory } from './session-memory.js';
import { MissionController } from './mission-controller.js';
import { EARTH_RADIUS } from './orbit.js';
import { Simulation } from './simulation.js';
import * as THREE from 'three';
import { createOrbitControls } from './camera-controls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createStationAppearance } from './station-realism.js';
import { bindDockFaces } from './station-dock-state.js';
import { installFlexibleWings } from './station-flexible-wings.js';
import { applySolarCellSurface } from './station-solar-surface.js';
import {
  assemblyPresetSlots,
  describeAssembly,
  replaceAttachment,
  laboratoryRelocation,
  matingTransforms,
  placementMatrices,
} from './assembly.js';
import { relocationArmBusy, relocationSignature } from './station-arm-relocation.js';
import { resumeClock } from './sim-clock.js';
installSidebar();
initLanguage();
installGuestbook();
const music = new MusicPlayer();
const $ = (id) => document.getElementById(id),
  meta = JSON.parse($('modelMeta').textContent),
  names = { TH: '天和', WT: '问天', MT: '梦天', TZ: '天舟', SZ: '神舟', XT: '巡天' },
  slotNames = {
    TH_WENTIAN: '节点左侧',
    TH_MENGTIAN: '节点右侧',
    TH_FORWARD: '节点前端',
    TH_LOWER: '节点下方',
    TH_AFT: '天和尾端',
  },
  state = {
    slots: assemblyPresetSlots('full'),
    flightNumbers: presetNumbers('full'),
    showXT: true,
    realistic: true,
    target: 'TH_WENTIAN',
    linked: false,
    pair: true,
    angles: {},
  };
let assembly = describeAssembly(state.slots);
const stage = $('stage'),
  scene = new THREE.Scene();
scene.background = null;
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 5000);
camera.up.set(0, 0, 1);
const renderer = (() => {
  try {
    return new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch (error) {
    $('loading').querySelector('.spinner').style.display = 'none';
    setText('loadingTitle', '三维图形暂不可用');
    setText(
      'loadText',
      '浏览器未能启动 WebGL 2。请重新打开页面，或换用支持三维图形的浏览器。现有设置和下载数据已保留。'
    );
    setText('status', '载入失败');
    throw error;
  }
})();
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
stage.appendChild(renderer.domElement);
const controls = createOrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.minDistance = 15;
controls.maxDistance = 1600;
const fillLight = new THREE.AmbientLight(0xbccde5, 0),
  sunLight = new THREE.DirectionalLight(0xfff8ef, 3.4);
scene.add(fillLight, sunLight, sunLight.target);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(4096, 4096);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
let sim = null;
const modelRoot = new THREE.Group();
scene.add(modelRoot);
let model,
  appearance,
  ready = false,
  playing = false,
  last = 0,
  saveTimer;
const groups = {},
  rig = {},
  tags = {},
  mating = matingTransforms(meta),
  templates = {},
  types = {};
const mats = (m) => new THREE.Matrix4().set(...m.flat());
const copyTo = (o, m) => {
  m.decompose(o.position, o.quaternion, o.scale);
  o.updateMatrixWorld(true);
};
function toast(key, params = {}) {
  setText('toast', key, params);
  $('toast').style.opacity = 1;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($('toast').style.opacity = 0), 3000);
}
const zeroAngles = () => ({ roll: 0, left: 0, right: 0 });
const coreName = (id) =>
  assembly.cores.length === 1
    ? t('天和核心舱')
    : t('天和核心舱 {number}', { number: assembly.byId.get(id).number });
const instanceName = (id) => {
  if (id === 'freeXT') return t('巡天望远镜');
  const item = assembly.byId.get(id);
  if (!item) return '';
  if (item.type === 'TH') return coreName(id);
  const flight = state.realistic && state.flightNumbers[id];
  const name = t(names[item.type]) + (flight ? ' SZ-' + flight : ''),
    port = t(slotNames[item.hostPort]);
  return assembly.cores.length === 1
    ? `${name} · ${port}`
    : t('{module} · {core} · {port}', { module: name, core: coreName(item.parentId), port });
};
const moduleName = (k) =>
  t(
    {
      TH: '天和核心舱',
      WT: '问天实验舱',
      MT: '梦天实验舱',
      SZ: '神舟飞船',
      TZ: '天舟货运飞船',
      XT: '巡天望远镜',
    }[k]
  );
const labs = () => Object.keys(groups).filter((id) => ['WT', 'MT'].includes(types[id]));
function saveAssembly() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (sim?.helpExampleActive) return;
  try {
    localStorage.setItem('tiangong-viewer-v3', JSON.stringify(state));
  } catch {
    setText('memoryStatus', '浏览器未允许保存设置，本次修改可能无法在下次打开时恢复。');
  }
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveAssembly, 200);
}
window.addEventListener('pagehide', () => {
  if (saveTimer) saveAssembly();
});
function loadState() {
  try {
    const current =
        localStorage.getItem('tiangong-viewer-v3') || localStorage.getItem('tiangong-viewer-v2'),
      s = JSON.parse(current || localStorage.getItem('tiangong-viewer-v1'));
    if (!s) return;
    state.slots = describeAssembly(s.slots).slots;
    state.showXT = s.showXT !== false;
    state.realistic = s.realistic !== false;
    if (s.lab) state.lab = readLab(s.lab, state.slots);
    state.flightNumbers = cleanFlightNumbers(state.slots, s.flightNumbers);
    state.target = current
      ? s.target
      : s.target === 'TH'
        ? 'TH'
        : Object.keys(state.slots).find((id) => state.slots[id] === s.target) || 'freeXT';
    state.linked = !!s.linked;
    state.pair = s.pair !== false;
    for (const id of ['TH', ...Object.keys(state.slots), 'freeXT']) {
      state.angles[id] = zeroAngles();
      const oldKey = id === 'TH' ? 'TH' : id === 'freeXT' ? 'XT' : state.slots[id];
      for (const a of ['roll', 'left', 'right']) {
        const v = Number(s.angles?.[current ? id : oldKey]?.[a]);
        state.angles[id][a] = Number.isFinite(v) ? THREE.MathUtils.clamp(v, -180, 180) : 0;
      }
    }
  } catch {}
}
function renderPorts() {
  const cards = new Map();
  const editing = $('flightNumbers')?.open;
  $('ports').replaceChildren();
  for (const core of assembly.cores) {
    const card = document.createElement('fieldset');
    card.className = 'core-ports';
    card.dataset.core = core.id;
    const title = document.createElement('legend');
    title.textContent = coreName(core.id);
    card.append(title);
    if (core.parentId) {
      const note = document.createElement('p');
      note.className = 'small core-connection';
      note.textContent = t('尾口已连接：{core} · {port}', {
        core: coreName(core.parentId),
        port: t(slotNames[core.hostPort]),
      });
      card.append(note);
    }
    cards.set(core.id, card);
    $('ports').append(card);
  }
  for (const { id, coreId, port } of assembly.ports) {
    const row = document.createElement('div');
    row.className = 'row';
    const lab = document.createElement('label');
    lab.htmlFor = id;
    lab.textContent = t(slotNames[port]);
    const sel = document.createElement('select');
    sel.id = id;
    sel.setAttribute('aria-label', `${coreName(coreId)} · ${t(slotNames[port])}`);
    sel.replaceChildren(
      new Option(t('空置'), ''),
      ...Object.keys(names).map((k) => new Option(moduleName(k), k))
    );
    sel.value = state.slots[id];
    row.append(lab, sel);
    cards.get(coreId).append(row);
    if (flightVessel(state.slots[id])) {
      const fly = document.createElement('button');
      fly.type = 'button';
      fly.className = 'port-fly';
      fly.dataset.flyPort = id;
      fly.textContent = t('驾驶');
      fly.setAttribute('aria-label', t('驾驶{name}', { name: instanceName(id) }));
      fly.onclick = () => sim?.freeFlight?.open(id, fly);
      row.append(fly);
    }
    sel.onchange = () => {
      state.slots = replaceAttachment(state.slots, id, sel.value);
      delete state.flightNumbers[id];
      state.angles[id] = zeroAngles();
      applyConfig();
      fit();
      save();
    };
  }
  // Keep the port selectors compact. The single disclosure is absent in
  // print mode and when no Shenzhou is attached.
  const vessels = assembly.instances.filter((ship) => ship.type === 'SZ');
  if (!state.realistic || !vessels.length) return;
  const panel = document.createElement('details');
  panel.id = 'flightNumbers';
  panel.open = !!editing;
  const title = document.createElement('summary');
  title.textContent = t('神舟船号');
  panel.append(title);
  for (const { id, hostPort, parentId } of vessels) {
    const port = t(slotNames[hostPort]);
    const label = assembly.cores.length > 1 ? coreName(parentId) + ' · ' + port : port;
    const field = numberField(label, state.flightNumbers[id], (n) => {
      if (n) state.flightNumbers[id] = n;
      else delete state.flightNumbers[id];
      setFlightNumber(groups[id], 'SZ', n);
      const name = instanceName(id);
      tags[id].el.textContent = name;
      const option = Array.from($('target').options).find((o) => o.value === id);
      if (option) option.textContent = name;
      const fly = $(id).parentElement.querySelector('.port-fly');
      if (fly) fly.setAttribute('aria-label', t('驾驶{name}', { name }));
      save();
    });
    field.querySelector('input').dataset.numberPort = id;
    panel.append(field);
  }
  const help = document.createElement('p');
  help.className = 'small';
  help.textContent = t('输入 1 至 999，留空隐藏。只改变神舟外观和标签。');
  panel.append(help);
  $('ports').append(panel);
}
function addInstance(id, type) {
  const g = templates[type].clone(true);
  g.name = 'instance_' + id;
  model.add(g);
  groups[id] = g;
  types[id] = type;
  rig[id] = {
    roll: g.getObjectByName('roll_' + type),
    left: g.getObjectByName('pitch_' + type + '_L'),
    right: g.getObjectByName('pitch_' + type + '_R'),
  };
  state.angles[id] ??= zeroAngles();
  const el = document.createElement('div');
  el.className = 'station-tag';
  el.dataset.instance = id;
  el.textContent = instanceName(id);
  Object.assign(el.style, {
    position: 'absolute',
    padding: '4px 8px',
    border: '1px solid #355066',
    borderRadius: '5px',
    color: '#c8e0f0',
    background: '#0a1724bb',
    fontSize: '11px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    transform: 'translate(-50%,-130%)',
  });
  stage.appendChild(el);
  tags[id] = { el, anchor: new THREE.Vector3(type === 'TH' ? 45 : 40, 0, 13) };
}
function commitStationTransposition({ coreId, type, signature }) {
  if (
    !ready ||
    !sim ||
    sim.sceneBusy ||
    sim.missions?.busy ||
    signature !== relocationSignature(state)
  )
    return { ok: false, reason: 'station-changed' };
  const route = laboratoryRelocation(state.slots, coreId, type);
  if (!route.ok) return route;
  const { sourcePort: from, destPort: to } = route;
  if (types[from] !== type || groups[to]) return { ok: false, reason: 'station-changed' };
  if (relocationArmBusy(sim.stationArms?.relocationSnapshot?.(), coreId, from))
    return { ok: false, reason: 'arm-busy' };
  function move() {
    state.slots = route.slots;
    // Preserve the actual object, wing rig, label and saved angles while
    // transferring the instance to the new assembly path.
    for (const entries of [groups, types, rig, tags, state.angles]) {
      entries[to] = entries[from];
      delete entries[from];
    }
    groups[to].name = 'instance_' + to;
    tags[to].el.dataset.instance = to;
    if (state.target === from) state.target = to;
    for (const p of state.lab?.devices || []) if (p.owner === from) p.owner = to;
    applyConfig();
    // A confirmed transfer must reach disk in the same event as its arm
    // equipment. The preview owns the screen, so session autosave is suspended.
    saveAssembly();
    return true;
  }
  const moved = sim.stationArms?.relocateInstance
    ? sim.stationArms.relocateInstance(from, to, move)
    : move();
  return moved ? { ok: true } : { ok: false, reason: 'station-changed' };
}
function applyAppearance() {
  for (const root of [...Object.values(templates), ...Object.values(groups)])
    appearance.set(root, state.realistic);
  $('stationReal').setAttribute('aria-pressed', String(state.realistic));
  $('stationPrint').setAttribute('aria-pressed', String(!state.realistic));
  if (sim?.shadowCache) sim.shadowCache.dirty = true;
}
for (const id of ['stationReal', 'stationPrint'])
  $(id).onclick = () => {
    if (!ready) return;
    if (state.realistic === (id === 'stationReal')) return;
    state.realistic = id === 'stationReal';
    applyConfig();
    save();
  };
function applyConfig() {
  if (!ready) return;
  sim?.eva?.beforeAssembly();
  playing = false;
  $('animate').textContent = t('▶ 演示自转');
  assembly = describeAssembly(state.slots);
  state.slots = assembly.slots;
  state.flightNumbers = cleanFlightNumbers(state.slots, state.flightNumbers);
  const wanted = Object.fromEntries(assembly.instances.map((item) => [item.id, item.type]));
  if (state.showXT) wanted.freeXT = 'XT';
  for (const id of Object.keys(state.angles)) if (!wanted[id]) delete state.angles[id];
  for (const id of Object.keys(groups))
    if (wanted[id] !== types[id]) {
      groups[id].removeFromParent();
      tags[id].el.remove();
      delete groups[id];
      delete rig[id];
      delete tags[id];
      delete types[id];
    }
  for (const [id, k] of Object.entries(wanted)) {
    state.angles[id] ??= zeroAngles();
    if (!groups[id]) addInstance(id, k);
    setFlightNumber(groups[id], k, state.flightNumbers[id]);
    copyTo(groups[id], mats(meta.modules[k].matrix));
  }
  for (const [id, M] of placementMatrices(meta, assembly, mating, state.realistic))
    copyTo(groups[id], M);
  if (state.lab) state.lab.devices = validateDevices(state.lab.devices, state.slots);
  applyAppearance();
  sim?.payloadLab?.rebuild();
  bindDockFaces(new Map(Object.entries(groups)), assembly);
  renderPorts();
  for (const [id, tag] of Object.entries(tags)) tag.el.textContent = instanceName(id);
  $('showXT').checked = state.showXT;
  $('showXT').disabled = false;
  if (!groups[state.target]) state.target = Object.keys(groups).find((id) => id !== 'TH') || 'TH';
  $('target').replaceChildren(...Object.keys(groups).map((id) => new Option(instanceName(id), id)));
  $('target').value = state.target;
  $('linkLabs').checked = state.linked;
  $('pairWings').checked = state.pair;
  setText('status', '{count} 个舱体', { count: Object.keys(groups).length });
  applyAngles();
  controls.maxDistance = Math.max(1600, bounds().getSize(new THREE.Vector3()).length() * 4);
  syncControls();
  sim?.rebuild();
  sim?.stationArms?.rebuild();
  sim?.craftLights?.sync(true);
}
function applyAngles() {
  for (const k of Object.keys(groups)) {
    const a = state.angles[k];
    if (rig[k].roll) rig[k].roll.rotation.x = THREE.MathUtils.degToRad(a.roll);
    for (const side of ['left', 'right']) {
      const held = sim?.tracker?.heldAngle(k, side);
      if (held !== undefined) a[side] = held;
      rig[k][side].rotation.y = THREE.MathUtils.degToRad(a[side]);
    }
  }
  model.updateMatrixWorld(true);
}
function syncControls() {
  const k = state.target,
    shown = !!groups[k],
    lab = ['WT', 'MT'].includes(types[k]);
  $('rotationControls').classList.toggle('disabled', !shown);
  $('rollControl').classList.toggle('hidden', !lab);
  $('rightControl').classList.toggle('hidden', state.pair);
  $('linkLabs').disabled = !(labs().length > 1 && lab);
  for (const a of ['roll', 'left', 'right']) {
    $(a).value = state.angles[k][a];
    $(a + 'N').value = Math.round(state.angles[k][a]);
  }
  $('selection').textContent = t('{name}{linked}', {
    name: instanceName(k),
    linked: state.linked && !sim?.auto && lab && !$('linkLabs').disabled ? t(' · 实验舱联动') : '',
  });
  $('motionHint').textContent = '';
}
function linkSign(a, from, to) {
  model.updateMatrixWorld(true);
  const u = new THREE.Vector3(a === 'roll' ? 1 : 0, a === 'roll' ? 0 : 1, 0),
    v = u.clone();
  u.transformDirection((a === 'roll' ? groups[from] : rig[from].left.parent).matrixWorld);
  v.transformDirection((a === 'roll' ? groups[to] : rig[to].left.parent).matrixWorld);
  return u.dot(v) < -0.5 ? -1 : 1;
}
function changeAngle(a, value) {
  const k = state.target;
  if (!groups[k]?.visible || !rig[k][a]) return;
  if (sim?.eva?.active || sim?.tracker?.heldAngle(k, a) !== undefined) {
    syncControls();
    return;
  }
  sim?.manual();
  const v = THREE.MathUtils.clamp(Number(value) || 0, -180, 180),
    ks = state.linked && ['WT', 'MT'].includes(types[k]) ? labs() : [k];
  for (const n of ks) {
    const nv = n === k ? v : v * linkSign(a, k, n);
    for (const axis of state.pair && a !== 'roll' ? ['left', 'right'] : [a]) {
      if (sim?.tracker?.heldAngle(n, axis) !== undefined) continue;
      const safe =
        axis !== 'roll'
          ? sim?.tracker?.trackArmWing?.(n, axis, state.angles[n][axis], nv, 360)
          : undefined;
      state.angles[n][axis] = safe ?? nv;
    }
  }
  applyAngles();
  syncControls();
  save();
}
for (const a of ['roll', 'left', 'right']) {
  $(a).oninput = (e) => changeAngle(a, e.target.value);
  $(a + 'N').onchange = (e) => changeAngle(a, e.target.value);
}
$('target').onchange = () => {
  playing = false;
  $('animate').textContent = t('▶ 演示自转');
  state.target = $('target').value;
  sim?.mainFlight?.selectTarget(state.target === 'freeXT' ? 'xuntian' : 'mission');
  syncControls();
  save();
};
$('pairWings').onchange = () => {
  state.pair = $('pairWings').checked;
  if (state.pair) changeAngle('left', state.angles[state.target].left);
  syncControls();
  save();
};
$('linkLabs').onchange = () => {
  state.linked = $('linkLabs').checked;
  if (state.linked) {
    for (const a of ['roll', 'left', 'right']) changeAngle(a, state.angles[state.target][a]);
    toast('已同步所有问天、梦天实例');
  }
  syncControls();
  save();
};
$('showXT').onchange = () => {
  state.showXT = $('showXT').checked;
  applyConfig();
  if (state.showXT && sim?.xuntian) sim.xuntian.open();
  else fit();
  save();
};
$('zero').onclick = () => {
  for (const a of ['roll', 'left', 'right']) changeAngle(a, 0);
  playing = false;
  $('animate').textContent = t('▶ 演示自转');
};
$('animate').onclick = () => {
  if (!groups[state.target].visible) return;
  playing = !playing;
  $('animate').textContent = playing ? t('Ⅱ 暂停演示') : t('▶ 演示自转');
};
const activeGroups = () => sim?.missions?.activeGroups() || groups;
function bounds(key) {
  const b = new THREE.Box3();
  for (const [k, g] of Object.entries(activeGroups()))
    if (g.visible && (!key || k === key || (key === 'mission' && k !== 'freeXT')))
      b.union(new THREE.Box3().setFromObject(g));
  return b;
}
// Keep model depth precision independent of the much larger Earth scene.
// A tiny fixed near plane made nearby CAD surfaces fight when zooming out.
function updateModelClipping() {
  const distance = camera.position.distanceTo(controls.target);
  const near = sim?.capabilities.assembly
      ? stationOrbitNear(sim, distance, 0.000001)
      : Math.max(0.000001, distance / 100),
    far = Math.max(distance * 4, sim?.capabilities.assembly !== false ? 3000 : distance * 20);
  if (camera.near !== near || camera.far !== far) {
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }
}
function frameModels(key, dir, objects) {
  if (!ready) return;
  if (sim?.view === 'orbit' && !key && !dir) {
    sim.fit();
    return;
  }
  if (sim?.view === 'orbit') sim.setView('follow');
  const framed =
    objects ||
    Object.entries(activeGroups())
      .filter(([k]) => !key || k === key || (key === 'mission' && k !== 'freeXT'))
      .map(([, g]) => g);
  const box = new THREE.Box3();
  for (const group of framed) if (group.visible) box.union(new THREE.Box3().setFromObject(group));
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const direction = dir
    ? new THREE.Vector3(...dir).normalize()
    : camera.position.clone().sub(controls.target).normalize();
  if (direction.length() < 0.1) direction.set(1, -1, 1).normalize();
  const right = new THREE.Vector3().crossVectors(camera.up, direction);
  if (right.lengthSq() < 1e-12)
    right.crossVectors(
      Math.abs(direction.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0),
      direction
    );
  right.normalize();
  const up = new THREE.Vector3().crossVectors(direction, right).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2),
    tanH = tanV * camera.aspect;
  let distance = sim?.capabilities.assembly !== false ? 10 : 0.00001;
  for (const group of framed) {
    if (!group.visible) continue;
    group.updateMatrixWorld(true);
    group.traverse((object) => {
      if (!object.isMesh) return;
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      const b = object.geometry.boundingBox;
      for (const x of [b.min.x, b.max.x])
        for (const y of [b.min.y, b.max.y])
          for (const z of [b.min.z, b.max.z]) {
            const p = new THREE.Vector3(x, y, z).applyMatrix4(object.matrixWorld).sub(center);
            distance = Math.max(
              distance,
              p.dot(direction) + Math.abs(p.dot(right)) / tanH,
              p.dot(direction) + Math.abs(p.dot(up)) / tanV
            );
          }
    });
  }
  distance *= 1.14;
  controls.maxDistance = Math.max(controls.maxDistance, distance * 1.05);
  controls.stopMotion();
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(direction, distance);
  updateModelClipping();
  controls.update();
}
function fit(key, dir) {
  if (sim?.cameraFocus) {
    if (sim.view === 'orbit' && !key && !dir) return sim.fit();
    return sim.cameraFocus.focus(
      key === 'freeXT'
        ? 'xuntian'
        : key && key !== 'mission'
          ? 'module:' + key
          : key || sim.cameraFocus.selected,
      dir
    );
  }
  return frameModels(key ?? 'mission', dir);
}
function horizonDirection() {
  const q = sim?.current;
  if (!q) return [1, -1, 0.35];
  const radius = new THREE.Vector3(...q.position).normalize(),
    up = new THREE.Vector3(...q.basis.map((axis) => radius.dot(new THREE.Vector3(...axis))));
  const tangent = camera.position
    .clone()
    .sub(controls.target)
    .addScaledVector(up, -camera.position.clone().sub(controls.target).dot(up));
  if (tangent.lengthSq() < 1e-8)
    tangent.crossVectors(
      up,
      Math.abs(up.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)
    );
  camera.up.copy(up);
  const dip = Math.sqrt(Math.max(0, Math.pow(Math.hypot(...q.position) / EARTH_RADIUS, 2) - 1));
  return tangent.normalize().addScaledVector(up, dip).toArray();
}
$('fit').onclick = () => sim?.cameraFocus?.focus('all');
$('focus').onclick = () => {
  if (groups[state.target].visible) fit(state.target);
  else toast('所选舱体不在当前组合中');
};
document.querySelectorAll('[data-view]').forEach(
  (b) =>
    (b.onclick = () => {
      const view = b.dataset.view;
      if (view !== 'horizon') camera.up.set(0, 0, 1);
      fit(
        null,
        view === 'horizon'
          ? horizonDirection()
          : {
              top: [0, 0.001, 1],
              bottom: [0, -0.001, -1],
              side: [0, -1, 0.001],
              iso: [1, -1, 1.25],
            }[view]
      );
    })
);
document.querySelectorAll('[data-preset]').forEach(
  (b) =>
    (b.onclick = () => {
      const preset = b.dataset.preset;
      state.slots = assemblyPresetSlots(preset);
      state.flightNumbers = presetNumbers(preset);
      state.showXT = preset === 'full';
      if (preset === 'flyby') {
        state.angles = {};
        state.realistic = true;
        sim?.manual();
        if (sim?.current?.illumination < 0.1 && !$('fillLight').checked) {
          $('fillLight').click();
          toast('当前在地影中，已开启辅助照明。');
        }
      }
      state.target = preset === 'core' ? 'TH' : 'TH_WENTIAN';
      applyConfig();
      fit(
        preset === 'flyby' ? 'mission' : null,
        preset === 'flyby' ? [0, -0.043, 1] : [1, -1, 1.25]
      );
      save();
    })
);
$('reset').onclick = () => {
  state.slots = assemblyPresetSlots('full');
  state.flightNumbers = presetNumbers('full');
  state.showXT = true;
  state.target = 'TH_WENTIAN';
  state.linked = false;
  state.pair = true;
  state.angles = {};
  applyConfig();
  fit(null, [1, -1, 1.25]);
  save();
  toast('已恢复默认组合、角度与视角');
};
$('saveImage').onclick = () => {
  if (sim) sim.render();
  else renderer.render(scene, camera);
  saveSkyCultureScreenshot(
    renderer.domElement,
    sim?.environment,
    'StarOrbit_' + (sim?.missionId || 'tiangong') + '_preview.png',
    () => toast('照片未能保存')
  );
};
function resize() {
  const w = stage.clientWidth,
    h = stage.clientHeight;
  if (w < 1 || h < 1) return;
  resizeRenderSurface(renderer, w, h);
  if (camera.aspect !== w / h) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}
// 舱段标签互相避让，并避开盖在画面上的浮动窗口；尺寸按文字缓存。
const stationTagPlacer = createSpacecraftLabelPlacer({ stage, root: document });
// 每帧只画一个视图：下表按优先级排列，第一个处于活动状态的视图接管这一帧，
// 都不活动时绘制轨道主画面。
//   holdsClock：模拟时间停住，关闭后不补算这段墙钟时间；
//   ownsStage：该视图自己调整共用画布尺寸，主循环不再改动；
//   tick：该视图自行绘制，需要时用 advanceClock 推进时间。
const frameOwners = [
  {
    active: () => sim?.payloadLab?.active,
    holdsClock: true,
    ownsStage: true,
    tick: (wall, dt) => sim.payloadLab.tick(wall, dt),
  },
  {
    active: () => sim?.eva?.active,
    tick(wall, dt) {
      // Orbit, Earth and illumination follow the main clock. Proximity
      // controls still get bounded wall time, even under time warp.
      sim.update(wall);
      sim.eva.tick(dt);
    },
  },
  {
    active: () => sim?.stationTransposition?.active,
    holdsClock: true,
    ownsStage: true,
    tick: (wall, dt) => sim.stationTransposition.tick(dt),
  },
  {
    active: () => sim?.stationArms?.active,
    tick: (wall, dt) => sim.stationArms.tick(wall, dt),
  },
  // 自由飞行按墙钟独立积分，主场景时间停住。
  {
    active: () => sim?.freeFlight?.active,
    holdsClock: true,
    tick: (wall) => sim.freeFlight.tick(wall),
  },
  // 模态窗口盖住画面时不绘制主场景。
  { active: () => sim?.flightLab?.active, holdsClock: true },
  { active: () => sim?.environment?.weather?.resourcePanel?.active, holdsClock: true },
  {
    active: () => sim?.planetaryObservatory?.active,
    ownsStage: true,
    tick: (wall, dt) => sim.planetaryObservatory.tick(wall, dt),
  },
  {
    active: () => sim?.worldExplorer?.active,
    ownsStage: true,
    tick: (wall, dt) => sim.worldExplorer.tick(wall, dt),
  },
];
function tick(wall) {
  requestAnimationFrame(tick);
  if (document.hidden) return;
  sim?.craftLights?.sync();
  // 天体观测台打开月球实验室时，画布尺寸仍由观测台管理。
  if (!frameOwners.some((owner) => owner.ownsStage && owner.active())) resize();
  const dt = Math.min((wall - last) / 1000, 0.1);
  last = wall;
  const owner = frameOwners.find((candidate) => candidate.active());
  if (owner) {
    if (owner.holdsClock) resumeClock(sim, wall);
    owner.tick?.(wall, dt);
    return;
  }
  if (sim?.initialized) {
    sim.update(wall);
    sim.stationArms?.tickReturn(dt);
  }
  if (sim?.initialized && playing && model.visible)
    changeAngle('left', ((state.angles[state.target].left + dt * 15 + 180) % 360) - 180);
  sim?.cameraFocus?.update();
  controls.update();
  updateModelClipping();
  if (ready) {
    const labelNames = spacecraftLabelNames(
      Object.keys(tags).map((id) => ({
        id,
        type: types[id],
        name: instanceName(id),
        visible: groups[id].visible,
      })),
      {
        enabled: model.visible && $('labels').checked,
        cameraTarget: sim?.cameraFocus?.selected,
        scopeActive: !!sim?.xuntian?.active,
        translate: t,
      }
    );
    // 先读画面尺寸、投影锚点并更新文字；读取遮挡与写入位置交给避让布局统一完成。
    const width = stage.clientWidth,
      height = stage.clientHeight,
      focus = focusedLabelId(
        sim?.cameraFocus?.selected,
        Object.keys(labelNames).map((id) => ({ id, type: types[id] }))
      );
    const labels = Object.entries(tags).map(([k, tag]) => {
      const p = tag.anchor.clone().applyMatrix4(groups[k].matrixWorld).project(camera);
      if (labelNames[k] && tag.el.textContent !== labelNames[k]) tag.el.textContent = labelNames[k];
      return {
        id: k,
        el: tag.el,
        x: ((p.x + 1) * width) / 2,
        y: ((-p.y + 1) * height) / 2,
        visible: !!labelNames[k] && p.z < 1 && p.z > -1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
        priority: k === focus ? 1 : 0,
      };
    });
    stationTagPlacer.place(labels, { width, height, language: getLanguage() });
  }
  if (sim) {
    sim.render();
    sim.worldExplorer?.updateOverviewAction(wall);
    sim.xuntian?.draw(wall);
  } else renderer.render(scene, camera);
}
requestAnimationFrame(tick);
async function boot() {
  const startupRoute = location.hash;
  try {
    const encoded = $('modelData').textContent.trim();
    setText('loadText', '正在展开模型并建立太阳翼转轴…');
    const [buffer] = await Promise.all([readPackedModel(encoded), hydrateOrbitData()]);
    startupStatus('boot', 'GLB model');
    const gltf = await new GLTFLoader().parseAsync(buffer, '');
    model = gltf.scene;
    modelRoot.add(model);
    for (const k of Object.keys(names)) {
      templates[k] = model.getObjectByName('module_' + k);
      if (!templates[k]) throw Error(t('缺少模型 {module}', { module: k }));
    }
    model.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = true;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) {
          applySolarCellSurface(m);
          m.roughness = Math.max(m.roughness, 0.4);
          m.metalness = Math.min(m.metalness, 0.6);
        }
      }
    });
    installFlexibleWings(model);
    appearance = createStationAppearance(model, meta);
    for (const t of Object.values(templates)) t.removeFromParent();
    loadState();
    ready = true;
    resize();
    applyConfig();
    fit(null, [1, -1, 1.25]);
    startupStatus('boot', 'Mission cache');
    await missionLibrary.restore();
    startupStatus('boot', 'Scene setup');
    sim = new Simulation({
      music,
      groups,
      rig,
      state,
      types,
      model,
      modelRoot,
      scene,
      camera,
      renderer,
      stage,
      controls,
      sunLight,
      fillLight,
      tags,
      resize,
      syncControls,
      labs,
      toast,
      bounds,
      fit,
      frameModels,
      instanceName,
      commitStationTransposition,
      isAnimating: () => playing,
      setAnimating: (value) => {
        playing = value;
        $('animate').textContent = t(value ? 'Ⅱ 暂停演示' : '▶ 演示自转');
      },
      stopAnimation: () => {
        playing = false;
        $('animate').textContent = t('▶ 演示自转');
      },
    });
    fit(null, [1, -1, 0.35]);
    sim.missions = new MissionController(sim);
    startupStatus('boot', 'Weather / mission restore');
    await sim.missions.restore();
    startupStatus('boot', 'Environment / session restore');
    await installSessionMemory(sim, {
      saveAssembly,
      getPlaying: () => playing,
      setPlaying: (v) => {
        playing = v;
        $('animate').textContent = t(v ? 'Ⅱ 暂停演示' : '▶ 演示自转');
      },
    });
    installSceneShare(sim, (next) => {
      delete state.lab;
      Object.assign(state, next);
      applyConfig();
      save();
    });
    sim.mainFlight = installMainFlight(sim);
    sim.navball = installAttitudeNavball(sim);
    // 已保存俄文或法文时，等按需载入的词典切换完成再揭开载入画面，不先闪现中文。
    // 网络迟迟不响应时最多等 8 秒，词典随后到达仍会自动切换。
    await Promise.race([languageReady(), new Promise((resolve) => setTimeout(resolve, 8000))]);
    startupStatus('boot', 'First frame');
    sim.initialized = true;
    resumeClock(sim);
    sim.update(performance.now());
    $('loading').classList.add('hidden');
    document.body.dataset.ready = 'true';
    setTimeout(async () => {
      const env = sim.environment;
      if (env.textureLimits.staged) await env.setSkyStyle();
      await env.weather.restoreTextures();
    }, 0);
    window.viewer = {
      music,
      state,
      groups,
      rig,
      scene,
      camera,
      controls,
      fit,
      applyConfig,
      changeAngle,
      renderer,
      meta,
      types,
      sim,
    };
    installFlightLab(sim, { templates, meta });
    sim.xuntian = installXuntianScope(sim);
    sim.cameraFocus = installCameraFocus(sim);
    await sim.xuntian.restoreRoute();
    sim.cameraFocus.resetAnchor();
    sim.stationArms = installStationArmLauncher(sim);
    sim.stationTransposition = installStationTranspositionPanel(sim, { templates, meta });
    sim.payloadLab = installPayloadLab(sim, {
      saveAssembly,
      createStation() {
        const model = new THREE.Group(),
          scene = new THREE.Scene(),
          groups = {},
          rig = {},
          types = {};
        scene.add(model);
        const placements = placementMatrices(meta, assembly, mating, true);
        for (const { id, type } of assembly.instances) {
          const g = (groups[id] = templates[type].clone(true));
          types[id] = type;
          model.add(g);
          appearance.set(g, true);
          copyTo(g, placements.get(id));
          const r = (rig[id] = {
            roll: g.getObjectByName('roll_' + type),
            left: g.getObjectByName('pitch_' + type + '_L'),
            right: g.getObjectByName('pitch_' + type + '_R'),
          });
          for (const key in r)
            if (r[key])
              r[key].rotation[key === 'roll' ? 'x' : 'y'] = THREE.MathUtils.degToRad(
                state.angles[id][key]
              );
          setFlightNumber(g, type, state.flightNumbers[id]);
        }
        bindDockFaces(new Map(Object.entries(groups)), assembly);
        model.updateMatrixWorld(true);
        return {
          scene,
          model,
          modelRoot: model,
          groups,
          types,
          rig,
          state: structuredClone(state),
          meta,
          instanceName,
        };
      },
    });
    sim.eva = installStationEva(sim);
    sim.freeFlight = installFreeFlight(sim, { templates, meta, appearance });
    sim.craftLights = installSpacecraftLights(sim, { t, onLanguageChange });
    sim.floatingWindows = installFloatingWindows({ t, onLanguageChange });
    sim.skyCultureControls = installSkyCultureControls(sim);
    sim.birthdayCard = installBirthdayCard(sim);
    sim.worldExplorer = installWorldExplorer(sim);
    $('overviewDescend').onclick = () => {
      const target = sim.overviewGroundTarget(true);
      if (target) sim.worldExplorer.openGround(target, { ...target, fromOverview: true });
    };
    sim.planetaryObservatory = installPlanetaryObservatory(sim);
    installHelpExamples(sim);
    installHelp(music);
    installVisitorCounter();
    if (!startupRoute) {
      if (!sim.capabilities.assembly) await sim.missions.switchTo('tiangong');
      if (sim.view !== 'follow') sim.setView('follow');
    }
  } catch (e) {
    console.error(e);
    $('loading').querySelector('.spinner').style.display = 'none';
    setText('loadingTitle', '模型未能载入');
    setText('loadText', '请使用新版 Chrome、Edge 或 Safari 打开本文件。错误：{error}', {
      error: e.message,
    });
    setText('status', '载入失败');
  }
}
onLanguageChange(() => {
  if (ready) {
    renderPorts();
    for (const [id, tag] of Object.entries(tags)) tag.el.textContent = instanceName(id);
    $('target').replaceChildren(
      ...Object.keys(groups).map((id) => new Option(instanceName(id), id))
    );
    $('target').value = state.target;
    syncControls();
    sim?.missions?.syncUI();
  }
  $('animate').textContent = t(playing ? 'Ⅱ 暂停演示' : '▶ 演示自转');
});
boot();
