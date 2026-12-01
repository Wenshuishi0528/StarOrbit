import { onLanguageChange, t } from './i18n.js';
import { PILOT_CODES, PILOT_KEY_AXES, pilotAxes } from './pilot-controls.js';
import { canEnterStationWork } from './station-work-entry.js';

const directions = [
  ['forward', '前进'],
  ['back', '后退'],
  ['left', '左移'],
  ['right', '右移'],
  ['down', '下移'],
  ['up', '上移'],
  ['pitchDown', '低头'],
  ['pitchUp', '抬头'],
  ['yawLeft', '左转'],
  ['yawRight', '右转'],
  ['rollLeft', '左滚'],
  ['rollRight', '右滚'],
];
const phases = {
  inside: '位于气闸内',
  exiting: '正在出舱',
  free: '舱外自由飞行',
  'approaching-foot': '正在接近脚限位器',
  'on-foot': '航天靴已锁在脚限位器上',
  returning: '正在飞回舱门',
  entering: '正在进舱',
};
const supportProblems = {
  'end-occupied': '末端已占用',
  'payload-held': '正在承载设备',
  'arm-busy': '机械臂正在作业',
  'support-removed': '支撑点已移除',
  'foot-unavailable': '末端不可用',
};
const supportIssue = (reason) => supportProblems[reason] || '末端不可用';
const difficulties = {
  ...supportProblems,
  'arm-wing-obstructed': '太阳翼挡住了机械臂展开。请选择另一臂，或回舱后调整翼角。',
  'arm-platform-obstructed': '问天气闸外平台挡住了这条展开路径。可换用另一臂，或回舱后调整臂姿。',
  'no-hatch': '当前装配没有可用的出舱气闸。',
  'busy': '请先完成当前动作。',
  'no-foot': '当前构型没有可用的机械臂末端。',
  'no-arm': '当前构型没有可用的机械臂末端。',
  'arm-busy': '机械臂正在作业或承载设备，请先完成作业并收纳。',
  'too-far': '请先靠近目标。',
  'not-near-foot': '请先接近脚限位器。',
  'not-near-hatch': '请先飞回舱门。',
  'foot-not-installed': '请先安装脚限位器。',
  'obstruction': '舱体或太阳翼挡住了这条路径。',
  'obstructed': '舱体或太阳翼挡住了这条路径。',
  'hatch-unavailable': '当前装配没有可用的出舱气闸。',
  'foot-unavailable': '当前构型没有可用的机械臂末端。',
  'airlock-busy': '先完成气闸进出动作。',
  'inside-airlock': '位于气闸内',
  'already-inside': '位于气闸内',
  'already-on-foot': '航天靴已锁在脚限位器上',
  'autopilot-active': '请先完成当前动作。',
  'route-obstructed': '舱体或太阳翼挡住了这条路径。',
  'foot-obstructed': '舱体或太阳翼挡住了这条路径。',
  'airlock-obstructed': '舱体或太阳翼挡住了这条路径。',
  'outside-foot-window': '靠近脚限位器，减速并对齐航天靴。',
  'hatch-out-of-range': '请先飞回舱门。',
};

export function installEvaPanel(sim, handlers) {
  const style = document.createElement('style');
  style.textContent = __STATION_EVA_STYLE__;
  document.head.append(style);
  const group = document.createElement('details');
  group.id = 'stationOutsideOps';
  group.open = true;
  const title = document.createElement('summary'),
    buttons = document.createElement('div');
  buttons.className = 'outside-actions';
  const anchor =
    document.getElementById('openStationArm') || document.getElementById('openXuntian');
  anchor.before(group);
  group.append(title, buttons);
  for (const name of ['openStationArm', 'parkStationArms', 'openStationTransposition']) {
    const b = document.getElementById(name);
    if (b) buttons.append(b);
  }
  const launcher = document.createElement('button');
  launcher.id = 'openStationEva';
  launcher.type = 'button';
  launcher.setAttribute('aria-controls', 'stationEvaPanel');
  launcher.setAttribute('aria-expanded', 'false');
  buttons.append(launcher);
  const panel = document.createElement('div');
  panel.id = 'stationEvaPanel';
  panel.hidden = true;
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-labelledby', 'evaTitle');
  panel.innerHTML = __STATION_EVA_PANEL__;
  document.body.append(panel);
  const el = Object.fromEntries([...panel.querySelectorAll('[id]')].map((n) => [n.id, n]));
  const held = new Set(),
    pointers = new Map(),
    pulses = new Map(),
    pad = new Map();
  const suspendedButtons = new Set();
  let active = false,
    folded = false,
    lastHatches = '',
    lastSupports = '',
    lastAxes = '',
    lastMode = '',
    shift = false,
    notice = '',
    opening = false;
  const put = (node, value) => {
    if (node.textContent !== value) node.textContent = value;
  };
  const view = sim.api.stage;
  function focusScene() {
    if (!view.hasAttribute('tabindex')) view.tabIndex = 0;
    view.focus({ preventScroll: true });
  }
  function snapshot() {
    return handlers.read() || {};
  }
  function neutral() {
    held.clear();
    pointers.clear();
    pulses.clear();
    shift = false;
    if (active) drive(snapshot(), true);
  }
  function drive(s, force = false) {
    const now = performance.now();
    for (const [key, end] of pulses) if (now >= end) pulses.delete(key);
    const keys = new Set([...held, ...pointers.values(), ...pulses.keys()]);
    const axes = pilotAxes(keys);
    const arm = s.mode === 'on-foot' && (s.canRide ?? s.armReady);
    const fine = shift || el.evaFine.checked;
    const data = arm
      ? { armRight: axes.right, armUp: axes.up, armForward: axes.forward, fine }
      : {
          ...(s.mode === 'free' ? axes : pilotAxes([])),
          brake: s.mode === 'free' && keys.has('Space'),
          fine,
        };
    const signature = JSON.stringify(data);
    if (force || signature !== lastAxes) {
      lastAxes = signature;
      handlers.input(data, undefined, { fine, drive: arm ? 'arm' : 'astronaut' });
    }
    for (const [code, b] of pad) b.toggleAttribute('data-held', keys.has(code));
  }
  function collapse(value = true) {
    neutral();
    folded = value;
    el.evaControls.hidden = folded;
    panel.toggleAttribute('data-folded', value);
    el.evaCollapse.setAttribute('aria-expanded', String(!folded));
    put(el.evaCollapse, t(folded ? '展开操作卡' : '收起操作卡'));
    if (active) focusScene();
  }
  function updateHatches(s, force) {
    const list = s.hatches || [];
    const key = list.map((h) => h.id + '|' + h.type).join(';');
    if (force || key !== lastHatches) {
      lastHatches = key;
      el.evaHatch.replaceChildren(
        ...list.map((h) => {
          const name = t(
            h.type === 'SZ' ? '神舟轨道舱' : h.type === 'WT' ? '问天气闸舱' : '天和节点舱气闸'
          );
          const duplicates = list.some((other) => other.id !== h.id && other.type === h.type);
          const instance = (duplicates || h.type === 'SZ') && sim.api.instanceName(h.id);
          const parts = instance ? instance.split(' · ') : [];
          const suffix =
            h.type === 'SZ' && parts.length > 1 ? parts.slice(1).join(' · ') : instance;
          return new Option(suffix ? name + ' · ' + suffix : name, h.id);
        })
      );
    }
    if (s.hatchId) el.evaHatch.value = s.hatchId;
  }
  function updateSupports(s, force) {
    const supports = s.supports || [];
    const key = supports
      .map((v) => [v.id, v.kind, v.combined, v.available, v.reason].join('|'))
      .join(';');
    if (force || key !== lastSupports) {
      lastSupports = key;
      const options = supports.map((support) => {
        const name = t(
          support.combined ? '组合臂末端' : support.kind === 'WT' ? '问天小机械臂' : '天和大机械臂'
        );
        const duplicate = supports.some(
          (other) =>
            other.id !== support.id &&
            (support.combined ? other.combined : !other.combined && other.kind === support.kind)
        );
        const parts = [name];
        if (duplicate) parts.push(sim.api.instanceName(support.id) || support.id);
        if (!support.available) parts.push(t(supportIssue(support.reason)));
        const option = new Option(parts.join(' · '), support.id);
        option.disabled = !support.available;
        return option;
      });
      el.evaSupport.replaceChildren(
        ...(options.length ? options : [new Option(t('无可用机械臂'), '')])
      );
    }
    el.evaSupport.value = s.supportId || '';
    el.evaSupport.disabled = !s.canSelectSupport || !supports.some((v) => v.available);
    return supports.find((v) => v.id === s.supportId);
  }
  function restraintHint(s, support) {
    if (s.installing) return t('正在安装脚限位器。');
    if (s.mode === 'on-foot') return t('H/N、J/L、I/K 点动机械臂，松开即停。');
    if (s.footInstalled && Number.isFinite(s.footDistance))
      return t('距脚限位器 {distance} m。', { distance: s.footDistance.toFixed(2) });
    if (s.footAvailable || s.footInstalled) return t('使用时安装在空闲臂端，进舱后拆除。');
    if (s.supports?.length && !s.supports.some((v) => v.available))
      return Array.from(el.evaSupport.options, (option) => option.text).join(' / ');
    return t(support?.reason ? supportIssue(support.reason) : '当前构型没有空闲的机械臂末端。');
  }
  function refresh(force = false) {
    const s = snapshot();
    if (active && !s.active) {
      neutral();
      notice = '';
      lastMode = '';
    }
    const changed = active !== !!s.active;
    active = !!s.active;
    if (changed) {
      if (active) {
        for (const b of buttons.querySelectorAll('button:enabled'))
          if (b !== launcher) {
            suspendedButtons.add(b);
            b.disabled = true;
          }
      } else {
        for (const b of suspendedButtons) b.disabled = false;
        suspendedButtons.clear();
      }
    }
    panel.hidden = !active;
    launcher.setAttribute('aria-expanded', String(active));
    document.body.classList.toggle('station-eva-active', active);
    launcher.disabled = opening || !!s.loading;
    if (!active) {
      if (changed) launcher.focus({ preventScroll: true });
      return;
    }
    if (changed) {
      collapse(false);
      force = true;
      focusScene();
    }
    if (s.mode !== lastMode) {
      notice = '';
      lastMode = s.mode;
      neutral();
    }
    updateHatches(s, force);
    const support = updateSupports(s, force);
    if (s.view) el.evaView.value = s.view;
    panel.dataset.mode = s.mode || '';
    panel.dataset.foot = String(!!s.footInstalled);
    const cabin = s.mode === 'inside',
      free = s.mode === 'free',
      mounted = s.mode === 'on-foot';
    const riding = mounted && (s.canRide ?? s.armReady);
    el.evaHatch.disabled = !cabin || !!s.armMoving;
    el.evaExit.hidden = !s.canExit;
    el.evaExit.disabled = !el.evaHatch.value || !!s.loading;
    el.evaEnter.hidden = cabin;
    el.evaEnter.disabled = !s.canEnter;
    el.evaHome.hidden = cabin;
    el.evaHome.disabled = s.mode === 'entering';
    const openingPack = !!s.packTarget;
    const packMoving = Math.abs((s.backpack || 0) - Number(openingPack)) > 0.005;
    el.evaPack.disabled = !free || packMoving;
    el.evaPack.setAttribute('aria-pressed', String(openingPack));
    put(
      el.evaPack,
      t(
        packMoving
          ? openingPack
            ? '正在展开背包'
            : '正在收拢背包'
          : openingPack
            ? '收拢背包'
            : '展开背包'
      )
    );
    el.evaBrake.disabled = !free;
    el.evaFoot.hidden = s.mode === 'exiting' || s.mode === 'entering';
    el.evaFootActions.hidden = cabin;
    el.evaInstall.hidden = !!s.footInstalled || !!s.installing || mounted;
    el.evaInstall.disabled = !free || !s.footAvailable;
    el.evaApproach.hidden = mounted;
    el.evaApproach.disabled = !free || !(s.canApproach ?? s.footAvailable) || !!s.installing;
    put(el.evaApproach, t(s.footInstalled ? '接近脚限位器' : '安装并接近脚限位器'));
    el.evaLock.hidden = !s.footInstalled || mounted;
    el.evaLock.disabled = !free || !s.canLock;
    el.evaRelease.hidden = !mounted;
    put(el.evaFootHint, restraintHint(s, support));
    put(
      el.evaPilotHint,
      t(
        riding
          ? 'H/N、J/L、I/K 点动机械臂，松开即停。'
          : 'H/N 前后，J/L 左右，I/K 下上。W/S、A/D、Q/E 控制俯仰、偏航和滚转。'
      )
    );
    directions.forEach(([name], i) => {
      const b = pad.get(PILOT_CODES[name]);
      if (!b) return;
      b.hidden = riding && i >= 6;
      b.disabled = !free && !riding;
    });
    put(el.evaRange, Number.isFinite(s.distance) ? s.distance.toFixed(1) + ' m' : '—');
    put(el.evaVelocity, Number.isFinite(s.speed) ? s.speed.toFixed(2) + ' m/s' : '—');
    const why = notice || s.reason;
    let status = phases[s.mode] || '舱外作业';
    if (why)
      status =
        difficulties[why] ||
        (typeof why === 'string' && /[\u3400-\u9fff]/.test(why) ? why : '当前状态无法执行此动作。');
    put(el.evaStatus, t(status));
    el.evaStatus.toggleAttribute('data-error', !!why);
    drive(s);
  }
  function translate() {
    put(title, t('舱外作业'));
    put(launcher, t('航天员出舱'));
    for (const n of panel.querySelectorAll('[data-eva-text]')) put(n, t(n.dataset.evaText));
    put(el.evaCollapse, t(folded ? '展开操作卡' : '收起操作卡'));
    for (const [name, caption] of directions) {
      const button = pad.get(PILOT_CODES[name]);
      if (button) put(button.firstElementChild, t(caption));
    }
    if (active) refresh(true);
  }
  async function command(action) {
    const result = await handlers.command(action);
    notice = result?.ok === false ? result.reason || 'busy' : '';
    refresh();
    if (active) focusScene();
  }
  async function show() {
    if (active) {
      collapse(false);
      return true;
    }
    if (opening || !sim.capabilities.assembly || !canEnterStationWork(sim, 'eva')) return false;
    opening = true;
    launcher.disabled = true;
    notice = '';
    try {
      const result = await handlers.open();
      if (result === false || result?.ok === false) {
        sim.api.toast(difficulties[result?.reason] || '航天员出舱未能载入。');
        return false;
      }
      refresh(true);
      return true;
    } catch (e) {
      console.error('StarOrbit EVA', e);
      sim.api.toast('航天员出舱未能载入。');
      return false;
    } finally {
      opening = false;
      refresh();
    }
  }
  launcher.onclick = show;
  el.evaCollapse.onclick = () => collapse(!folded);
  const end = () => {
    neutral();
    handlers.close();
    refresh();
  };
  el.evaEnd.onclick = end;
  for (const [id, action] of Object.entries({
    evaExit: 'exit',
    evaEnter: 'enter',
    evaHome: 'return',
    evaInstall: 'install-foot',
    evaApproach: 'approach-foot',
    evaLock: 'dock-foot',
    evaRelease: 'leave-foot',
    evaPack: 'toggle-pack',
    evaBrake: 'brake',
  }))
    el[id].onclick = () => command(action);
  el.evaHatch.onchange = () => {
    handlers.selectHatch(el.evaHatch.value);
    notice = '';
    refresh(true);
    focusScene();
  };
  el.evaSupport.onchange = async () => {
    const result = await handlers.selectSupport(el.evaSupport.value);
    notice = result?.ok === false ? result.reason : '';
    refresh(true);
    focusScene();
  };
  el.evaView.onchange = () => {
    handlers.view(el.evaView.value);
    focusScene();
  };
  el.evaFine.onchange = () => drive(snapshot(), true);
  for (const [name, caption] of directions) {
    const code = PILOT_CODES[name],
      button = document.createElement('button'),
      label = document.createElement('span'),
      key = document.createElement('kbd');
    button.type = 'button';
    button.dataset.evaDrive = name;
    button.setAttribute('aria-keyshortcuts', code.slice(3));
    label.textContent = t(caption);
    key.textContent = code.slice(3);
    button.append(label, key);
    el.evaPad.append(button);
    pad.set(code, button);
    button.onpointerdown = (e) => {
      if (e.button !== 0 || button.disabled) return;
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, code);
      drive(snapshot());
    };
    button.onlostpointercapture = (e) => {
      pointers.delete(e.pointerId);
      drive(snapshot());
    };
    button.onclick = (e) => {
      if (e.detail || button.disabled) return;
      pulses.set(code, performance.now() + 100);
      drive(snapshot());
    };
  }
  function owns(e) {
    return (
      active &&
      !e.defaultPrevented &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.isComposing &&
      !document.querySelector('dialog[open]') &&
      !e.target.closest?.('input, select, textarea, [contenteditable="true"]') &&
      (e.target === document.body || view.contains(e.target) || panel.contains(e.target))
    );
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (!owns(e)) return;
      const s = snapshot();
      const button = e.target.closest?.('button, summary');
      const move = !!PILOT_KEY_AXES[e.code] || (e.code === 'Space' && !button);
      if (!move && !['Home', 'Slash', 'ShiftLeft', 'ShiftRight'].includes(e.code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'Home') {
        if (!e.repeat && !el.evaHome.hidden && !el.evaHome.disabled) command('return');
        return;
      }
      if (e.code === 'Slash') {
        if (!e.repeat) {
          if (folded) collapse(false);
          el.evaKeys.open = !el.evaKeys.open;
        }
        return;
      }
      shift = e.shiftKey;
      if (move && !held.has(e.code)) {
        held.add(e.code);
        pulses.set(e.code, performance.now() + 32);
        if (e.code === 'Space' && s.mode === 'free') command('brake');
      }
      drive(s);
    },
    true
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (!active) return;
      if (!held.has(e.code) && !['ShiftLeft', 'ShiftRight'].includes(e.code)) return;
      held.delete(e.code);
      shift = e.shiftKey;
      if (owns(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      drive(snapshot());
    },
    true
  );
  window.addEventListener('blur', neutral);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) neutral();
  });
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (active && !panel.contains(e.target) && !view.contains(e.target)) neutral();
    },
    true
  );
  translate();
  onLanguageChange(translate);
  return { refresh, collapse, show, close: end };
}
