import { onLanguageChange, t } from './i18n.js';
import { PILOT_CODES, PILOT_KEY_AXES, pilotAxes } from './pilot-controls.js';
import { canEnterStationWork } from './station-work-entry.js';
import { evaDisplay } from './station-eva-instruments.js';
import { reasonText } from './station-arm-workpanel.js';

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
  grabbing: '正在靠近扶手 · 空格中止',
  'on-rail': '已抓住扶手 · 背包停用',
  climbing: '沿扶手攀爬 · RCS 停用',
  'ready-foot': '已攀到脚板，等待锁靴。',
  holding: '已抓住舱口扶手。可直接准备上臂，或松手飞行。',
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
function driveStatus(s) {
  if (s.mode === 'on-rail') return phases[s.mode];
  if (s.mode === 'on-foot') return '机械臂驾驶 · 背包停用';
  if (s.mode !== 'free' || s.departing) return '自动飞行 · 空格中止';
  if (Math.abs(s.backpack - s.packTarget) > 0.005)
    return s.packTarget ? '正在展开背包' : '正在收拢背包';
  if (!s.rcs) return s.sas ? '惯性漂移 · SAS 待机' : '惯性漂移 · R 开启推力';
  if (s.braking) return '制动';
  return s.sas ? 'SAS 稳姿 · 平移用空格制动' : '手动姿态';
}
const difficulties = {
  'zenith-required': '大臂须锁在天和天顶，臂端降到舱口上方。请选择「尽量靠近舱口」自动移臂。',
  'rail-route-unavailable': '找不到连通的扶手路线。可换上臂点或脚板方向，或自行选择飞行。',
  'boarding-obstructed': '站立空间不足。请换安装方向或在工作台移动臂端。',
  'rail-unavailable': '请靠近舱体扶手，等待高亮。',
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
  'route-obstructed': '自动路线受阻。手动飞到开阔处，制动后重试。',
  'departure-obstructed': '离开脚板的空间不足。请移动机械臂或转腕后再松靴。',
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
  for (const name of [
    'openStationArm',
    'parkStationArms',
    'openStationTransposition',
    'openPayloadLab',
  ]) {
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
  const instrument = evaDisplay(el, put);
  const compact = window.matchMedia('(max-width: 760px), (max-height: 520px)');
  function showPage(name) {
    panel.dataset.page = name;
    for (const b of el.evaTabs.children)
      b.setAttribute('aria-pressed', String(b.dataset.page === name));
    if (compact.matches) {
      if (name === 'pad') el.evaKeys.open = true;
      if (name === 'arm') el.evaFoot.open = true;
      panel.scrollTop = 0;
    }
  }
  compact.addEventListener('change', () => showPage(panel.dataset.page || 'flight'));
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
      ? {
          armRight: axes.right,
          armUp: axes.up,
          armForward: axes.forward,
          armPitch: axes.pitch,
          armYaw: axes.yaw,
          armRoll: axes.roll,
          group: el.evaGroup.value,
          fine,
        }
      : {
          ...(s.mode === 'free' && !s.departing && s.rcs ? axes : pilotAxes([])),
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
    el.evaPickup.value = s.pickup;
    el.evaPickup.disabled = !s.canSelectSupport;
    el.evaMount.value = s.mounting;
    el.evaMount.disabled = !s.canSelectSupport;
    el.evaSupport.value = s.supportId || '';
    el.evaSupport.disabled = !s.canSelectSupport || !supports.some((v) => v.available);
    return supports.find((v) => v.id === s.supportId);
  }
  function restraintHint(s, support) {
    if (s.retracing) return t('保持锁靴，正在沿原路返回下臂点。');
    if (s.mode === 'climbing') return t('空格暂停或继续。原路退回可撤销这次攀爬。');
    if (s.pairing)
      return t(
        s.pairing.separate
          ? '分离前，小臂会先重新取得舱面支撑。'
          : '大臂先取转接件，再与小臂对接。锁紧后小臂离座。'
      );
    if (s.departing) return t('正在离开脚板。离开后可拆下换臂。');
    if (s.wingPhase === 'waiting-wing-clearance')
      return t('正在等待天和太阳翼转动空间，通道清空后机械臂会自动继续。');
    if (s.wingPhase === 'clearing-solar-wing' || s.wingPhase === 'clearing-work-wings')
      return t('太阳翼正在转动，为机械臂让出通道。');
    if (s.wingPhase === 'restoring-solar-wing' || s.wingPhase === 'restoring-work-wings')
      return t('正在恢复太阳翼的原有角度。');
    if (s.changingBase) return t('大臂正在换座至天和天顶，锁定前不会安装脚板。');
    if (s.armMoving && s.zenithLocked) return t('天顶基座已锁定，正在降低臂端至上臂点。');
    if (s.armMoving && s.climbTransfer) return t('机械臂正在移向上臂点，请等臂端停稳。');
    if (s.clearingCrew) return t('正在调整臂端，给航天员留出空间。');
    if (s.armMoving) return t('机械臂正在移向上臂点，请等臂端停稳。');
    if (s.installing) return t('正在安装脚限位器。');
    if (s.mode === 'on-foot')
      return t('④ H/N、J/L、I/K 平移，W/S、A/D、Q/E 绕脚板转向。松键即停。');
    if (s.canLock) return t('③ 已对齐。点「锁靴」开始驾驶。');
    if (s.footInstalled && Number.isFinite(s.footDistance))
      return t('距脚限位器 {distance} m。', { distance: s.footDistance.toFixed(2) });
    if (s.footAvailable) {
      if (support?.kind === 'TH' && !s.zenithLocked && !s.footInstalled)
        return t(
          s.pickup === 'current'
            ? difficulties['zenith-required']
            : '大臂会先移至天和天顶，再降到上臂点。也可在出舱前移臂。'
        );
      if (s.mode === 'inside' && s.zenithLocked)
        return t('天顶基座已锁定。出舱后可选「沿扶手上臂」。');
      if (s.mode === 'inside' && !s.pair) return t('使用时安装在空闲臂端，进舱后拆除。');
      if (s.mode === 'inside')
        return t(
          support?.combined
            ? '① 双臂已连接。出舱后在小臂自由端安装脚板。'
            : '① 可直接乘单臂。需要组合臂时，先连接双臂再出舱。'
        );
      if (s.mode === 'holding' || s.mode === 'on-rail')
        return t('沿扶手上臂会先移臂、装脚板。路线不通时保持抓握，不启用 RCS。');
      return t('② 选臂后等臂端到位、脚板装好，再接近并锁靴。');
    }
    if (s.supports?.some((v) => v.reason === 'arm-busy'))
      return t('请在舱内打开机械臂工作台，继续未完成的动作或收纳双臂。');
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
      el.evaFoot.open = true;
      el.evaKeys.open = false;
      el.evaGroup.value = 'both';
      force = true;
      focusScene();
    }
    const owner = s.mode + '/' + !!s.departing + '/' + !!s.rcs + '/' + !!s.retracing;
    if (owner !== lastMode) {
      force = true;
      notice = '';
      if (
        changed ||
        (s.mode === 'free' && ['exiting', 'entering'].includes(lastMode.split('/')[0]))
      )
        showPage('flight');
      if (s.mode === 'on-foot' || s.mode === 'approaching-foot' || s.canLock) showPage('arm');
      if (s.mode === 'returning') showPage('flight');
      lastMode = owner;
      if (s.mode === 'on-foot') {
        el.evaGroup.value = 'both';
        el.evaFoot.open = true;
      }
      neutral();
    }
    updateHatches(s, force);
    const support = updateSupports(s, force);
    if (s.view) el.evaView.value = s.view;
    panel.dataset.mode = s.mode || '';
    panel.dataset.foot = String(!!s.footInstalled);
    const cabin = s.mode === 'inside',
      free = s.mode === 'free' && !s.departing,
      mounted = s.mode === 'on-foot';
    const riding = mounted && (s.canRide ?? s.armReady);
    el.evaHatch.disabled = !cabin || !!s.armMoving || !!s.pairing;
    el.evaExit.hidden = !s.canExit;
    el.evaExit.disabled = !el.evaHatch.value || !!s.loading || !!s.pairing || !!s.changingBase;
    el.evaEnter.hidden = cabin || mounted || ['climbing', 'ready-foot'].includes(s.mode);
    el.evaEnter.disabled = !s.canEnter;
    el.evaLamp.hidden = cabin;
    el.evaLamp.setAttribute('aria-pressed', String(s.lit));
    el.evaLetGo.hidden = s.mode !== 'holding';
    const attached = s.mode === 'on-rail';
    el.evaGrab.hidden = !(free || attached);
    el.evaGrab.disabled = !attached && !s.rail;
    el.evaGrab.classList.toggle('eva-primary', !!s.rail);
    put(
      el.evaGrab,
      attached
        ? t('松开扶手 · F / 空格')
        : s.rail
          ? t('抓住扶手 · F') + ' · ' + s.rail.distance.toFixed(1) + ' m'
          : t('靠近扶手后按 F 抓握')
    );
    el.evaDoor.hidden = s.retracing || !(free || mounted || attached);
    put(el.evaDoor, t(s.shut ? '打开舱门' : '关闭舱门'));
    const climbing = s.mode === 'climbing',
      poised = s.mode === 'ready-foot';
    el.evaClimbHome.hidden = (!mounted && !poised) || s.retracing;
    el.evaClimbPause.hidden = !climbing && !s.retracing;
    put(el.evaClimbPause, t(s.retracing ? '停止送返' : s.climbPaused ? '继续攀爬' : '暂停攀爬'));
    el.evaClimbBack.hidden = !(climbing || poised) || s.climbRetreat;
    el.evaHome.hidden = cabin || climbing || poised || s.retracing;
    put(el.evaHome, t(mounted ? '飞回舱口 · RCS' : '自动回舱'));
    el.evaHome.removeAttribute('aria-keyshortcuts');
    el.evaClimbHome.removeAttribute('aria-keyshortcuts');
    (poised || (mounted && s.climbTransfer) ? el.evaClimbHome : el.evaHome).setAttribute(
      'aria-keyshortcuts',
      'Home'
    );
    el.evaHome.disabled = s.mode === 'entering' || s.mode === 'returning';
    el.evaInstrument.hidden =
      cabin ||
      climbing ||
      poised ||
      s.retracing ||
      s.mode === 'holding' ||
      s.mode === 'exiting' ||
      s.mode === 'entering';
    panel.toggleAttribute('data-pilot', !el.evaInstrument.hidden);
    if (
      !folded &&
      !el.evaInstrument.hidden &&
      (!compact.matches || panel.dataset.page === 'flight')
    )
      instrument(s, force);
    el.evaPack.disabled = el.evaSas.disabled = !free;
    el.evaSas.setAttribute('aria-pressed', String(free && s.sas));
    el.evaSas.toggleAttribute('data-standby', free && s.sas && !s.rcs);
    el.evaPack.setAttribute('aria-pressed', String(s.rcs));
    put(el.evaControlState, t(driveStatus(s)));
    el.evaBrake.hidden = riding || attached;
    el.evaBrake.disabled = riding || el.evaInstrument.hidden;
    put(el.evaBrake, t(free || riding ? '制动' : '中止并制动'));
    el.evaPadBrake.hidden = riding || attached;
    put(el.evaPadBrake, el.evaBrake.textContent);
    const canBoard = free || attached || s.mode === 'holding';
    el.evaFoot.hidden = s.mode === 'exiting' || s.mode === 'entering';
    el.evaPreparation.hidden = !cabin;
    el.evaStage.hidden = !cabin || support?.kind !== 'TH' || s.zenithLocked || !!s.pairing;
    el.evaStage.disabled = !s.canSelectSupport || !s.footAvailable;
    el.evaPair.hidden = !!s.pairing || !s.pair;
    el.evaPair.disabled = !s.canSelectSupport;
    put(el.evaPair, t(s.pair?.separate ? '分离双臂' : '连接双臂'));
    el.evaPairPause.hidden = !s.pairing;
    put(el.evaPairPause, t(s.pairing?.paused ? '继续运动' : '暂停运动'));
    el.evaWorkbench.disabled = !!s.armMoving || !s.supportId;
    el.evaGroupRow.hidden = !riding || !support?.combined;
    el.evaFootActions.hidden = cabin;
    el.evaInstall.hidden = !!s.footInstalled || !!s.installing || mounted;
    el.evaInstall.disabled = !canBoard || !s.footAvailable;
    const gripping = attached || s.mode === 'holding';
    el.evaClimb.hidden = !gripping;
    el.evaClimb.disabled = !s.canApproach || !!s.installing;
    el.evaLetGo.disabled = !!s.installing && s.climbTransfer;
    if (attached && s.installing && s.climbTransfer) el.evaGrab.disabled = true;
    el.evaApproach.classList.toggle('eva-primary', !gripping);
    el.evaApproach.hidden = mounted || climbing || s.canLock;
    el.evaApproach.disabled = !canBoard || !(s.canApproach ?? s.footAvailable) || !!s.installing;
    put(el.evaApproach, t(s.footInstalled ? '接近脚限位器' : '移臂、安装并接近') + ' · RCS');
    el.evaLock.hidden = !s.footInstalled || mounted;
    el.evaLock.disabled = !(free || poised) || !s.canLock;
    el.evaRelease.hidden = !mounted || s.retracing;
    el.evaRemove.hidden = !s.canRemoveFoot;
    put(el.evaFootHint, restraintHint(s, support));
    put(el.evaPilotHint, t('H/N 前后，J/L 左右，I/K 下上。W/S、A/D、Q/E 控制俯仰、偏航和滚转。'));
    directions.forEach(([name]) => {
      const b = pad.get(PILOT_CODES[name]);
      if (!b) return;
      b.disabled = !(free && s.rcs) && !riding;
    });
    put(el.evaRange, Number.isFinite(s.distance) ? s.distance.toFixed(1) + ' m' : '—');
    put(el.evaVelocity, Number.isFinite(s.speed) ? s.speed.toFixed(2) + ' m/s' : '—');
    const why = s.reason || notice;
    let status = s.pairing
      ? reasonText(s.pairing.paused ? 'paused' : s.pairing.phase) || '双臂组合'
      : phases[s.mode] || '舱外作业';
    if (climbing)
      status = s.climbPaused
        ? '攀爬已暂停'
        : s.climbRetreat
          ? '原路退回'
          : s.climbHome
            ? '正沿扶手攀回舱口'
            : phases.climbing;
    if (s.retracing) status = '保持锁靴，正在沿原路返回下臂点。';
    if (why)
      status =
        (why === 'route-obstructed' && climbing
          ? '攀爬路线受阻。保持抓握，重试或原路退回。'
          : why === 'obstructed' && riding
            ? '已停止以避免碰撞。请反向移动或调整姿态。'
            : difficulties[why]) ||
        (typeof why === 'string' && /[\u3400-\u9fff]/.test(why) ? why : reasonText(why));
    put(
      el.evaStatus,
      t(status, { degrees: Math.ceil(s.pairing?.degrees || 0) }) +
        (climbing && !why ? ' · ' + Math.round(100 * s.climbProgress) + '%' : '')
    );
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
    notice = result?.ok === false && !snapshot().reason ? result.reason || 'busy' : '';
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
  el.evaGrab.onclick = () => command(snapshot().mode === 'on-rail' ? 'release-rail' : 'grab-rail');
  for (const b of el.evaTabs.children)
    b.onclick = () => {
      neutral();
      showPage(b.dataset.page);
      refresh(true);
      focusScene();
    };
  el.evaCollapse.onclick = () => collapse(!folded);
  const end = () => {
    neutral();
    handlers.close();
    refresh();
  };
  el.evaEnd.onclick = end;
  for (const [id, action] of Object.entries({
    evaExit: 'exit',
    evaDoor: 'toggle-door',
    evaLamp: 'toggle-lamp',
    evaLetGo: 'release-rail',
    evaEnter: 'enter',
    evaStage: 'stage-zenith',
    evaClimbHome: 'climb-home',
    evaClimb: 'climb-foot',
    evaClimbBack: 'retreat-climb',
    evaInstall: 'install-foot',
    evaApproach: 'approach-foot',
    evaLock: 'dock-foot',
    evaRelease: 'leave-foot',
    evaPack: 'toggle-rcs',
    evaSas: 'toggle-sas',
    evaPair: 'pair',
    evaPairPause: 'pause-pair',
    evaWorkbench: 'workbench',
    evaRemove: 'remove-foot',
    evaBrake: 'brake',
    evaPadBrake: 'brake',
  }))
    el[id].onclick = () => command(action);
  el.evaHome.onclick = () => command(snapshot().mode === 'on-foot' ? 'fly-home' : 'return');
  el.evaClimbPause.onclick = () => command(snapshot().climbPaused ? 'resume-climb' : 'brake');
  el.evaHatch.onchange = () => {
    handlers.selectHatch(el.evaHatch.value);
    notice = '';
    refresh(true);
    focusScene();
  };
  el.evaPickup.onchange = () => command('pickup-' + el.evaPickup.value);
  el.evaMount.onchange = () => command('mount-' + el.evaMount.value);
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
  el.evaFine.onchange = () => {
    drive(snapshot(), true);
    focusScene();
  };
  el.evaGroup.onchange = () => {
    neutral();
    focusScene();
  };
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
      if (
        !move &&
        ![
          'KeyR',
          'KeyT',
          'KeyV',
          'KeyF',
          'KeyU',
          'Home',
          'Slash',
          'ShiftLeft',
          'ShiftRight',
        ].includes(e.code)
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'KeyU') {
        if (!e.repeat && !el.evaLamp.hidden) command('toggle-lamp');
        return;
      }
      if (e.code === 'KeyF') {
        if (!e.repeat && !el.evaGrab.hidden && !el.evaGrab.disabled) el.evaGrab.click();
        return;
      }
      if (e.code === 'KeyV') {
        if (!e.repeat) {
          const views = el.evaView.options;
          handlers.view(views[(el.evaView.selectedIndex + 1) % views.length].value);
        }
        return;
      }
      if (e.code === 'KeyR' || e.code === 'KeyT') {
        if (!e.repeat && !el.evaPack.disabled)
          command(e.code === 'KeyR' ? 'toggle-rcs' : 'toggle-sas');
        return;
      }
      if (e.code === 'Home') {
        if (!e.repeat && s.mode !== 'inside' && !el.evaHome.disabled) command('return');
        return;
      }
      if (e.code === 'Slash') {
        if (!e.repeat) {
          if (folded) collapse(false);
          if (compact.matches && !el.evaInstrument.hidden)
            showPage(panel.dataset.page === 'pad' ? 'flight' : 'pad');
          else el.evaKeys.open = !el.evaKeys.open;
        }
        return;
      }
      shift = e.shiftKey;
      if (move && !e.repeat && !held.has(e.code)) {
        held.add(e.code);
        if (e.code === 'Space') {
          neutral();
          if (s.mode === 'climbing' || s.retracing) el.evaClimbPause.click();
          else if (s.mode === 'holding' || s.mode === 'on-rail') command('release-rail');
          else if (s.pairing) command('pause-pair');
          else if (!el.evaBrake.disabled) command('brake');
          return;
        }
        if (s.mode !== 'on-foot') pulses.set(e.code, performance.now() + 32);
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
