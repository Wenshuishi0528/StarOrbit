import {
  ACESFilmicToneMapping,
  Box3,
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from 'three';
import { describeAssembly } from './assembly.js';
import { createOrbitControls } from './camera-controls.js';
import { onLanguageChange, t } from './i18n.js';
import { canEnterStationWork } from './station-work-entry.js';

const steps = ['capture', 'unlock', 'transfer', 'dock', 'release'];
const actions = {
  capture: '抓牢舱段',
  unlock: '解锁前向口',
  transfer: '平面转位',
  dock: '对接侧向口',
  release: '释放执行机构',
};
const ports = { TH_FORWARD: '前向口', TH_WENTIAN: '问天侧向口', TH_MENGTIAN: '梦天侧向口' };
const reasons = {
  'wrong-forward-module': '所选实验舱须先对接在这座核心舱的前向口。',
  'side-occupied': '目标侧向口已有航天器。',
  'station-changed': '当前装配已变化，请重新载入预演。',
  'arm-busy': '机械臂正在作业或承载设备，请先完成作业并收纳。',
  obstruction: '舱体、执行机构或太阳翼阻挡了转位路径。',
  'capture-failed': '执行机构未能抓牢实验舱。',
  'not-ready': '请先完成前一步。',
  'invalid-configuration': '当前装配缺少该次转位需要的机构或接口。',
  committed: '当前装配已经更新。',
  'no-current-station': '当前场景没有可用的天和核心舱。',
};
const text = (el, value) => {
  if (el.textContent !== value) el.textContent = value;
};
const label = (reason) => t(reasons[reason] || '当前构型无法预演');
export function installStationTranspositionPanel(sim, assets) {
  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.id = 'openStationTransposition';
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', 'stationTranspositionWindow');
  document.getElementById('parkStationArms').after(launcher);
  let dialog, el, scene, renderer, camera, controls, session, factory, loader;
  let source = 'historical',
    type = 'WT',
    method = 'dedicated',
    coreId = 'TH',
    view = 'overview';
  let runError = '',
    runBlocker = null,
    runBlockerInstance = null,
    confirming = false,
    signature = '',
    gpuFailed = false,
    generation = 0,
    opening = null;
  const bounds = new Box3(),
    sphere = new Sphere();
  function mount() {
    if (dialog) return;
    const style = document.createElement('style');
    style.textContent = __STATION_TRANSPOSITION_STYLE__;
    document.head.append(style);
    dialog = document.createElement('dialog');
    dialog.id = 'stationTranspositionWindow';
    dialog.setAttribute('aria-labelledby', 'transTitle');
    dialog.setAttribute('data-workspace-fullscreen', '');
    dialog.innerHTML = __STATION_TRANSPOSITION_PANEL__;
    document.body.append(dialog);
    el = Object.fromEntries([...dialog.querySelectorAll('[id]')].map((node) => [node.id, node]));
    for (const [control, key] of [
      [el.transSource, 'source'],
      [el.transType, 'type'],
      [el.transMethod, 'method'],
      [el.transCore, 'core'],
    ]) {
      control.onchange = () => {
        if (key === 'source') source = control.value;
        else if (key === 'type') type = control.value;
        else if (key === 'method') method = control.value;
        else coreId = control.value;
        replace();
      };
    }
    for (const button of dialog.querySelectorAll('[data-camera]'))
      button.onclick = () => frame(button.dataset.camera);
    el.transNext.onclick = () => command('next');
    el.transPause.onclick = () => command(session?.state.paused ? 'resume' : 'pause');
    el.transReset.onclick = () => {
      if (session?.state.committed || session?.state.phase === 'blocked') replace();
      else {
        command('reset');
        frame(view);
      }
    };
    el.transHistory.onclick = () => {
      source = 'historical';
      el.transSource.value = source;
      replace();
    };
    el.transCommit.onclick = () => {
      if (!session?.state.canCommit) return;
      confirming = true;
      read(true);
      el.transCancel.focus();
    };
    el.transApply.onclick = () => {
      confirming = false;
      command('commit');
    };
    el.transCancel.onclick = () => {
      confirming = false;
      read(true);
      el.transCommit.focus();
    };
    el.transClose.onclick = close;
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (confirming) el.transCancel.click();
      else close();
    });
    dialog.addEventListener('close', () => {
      if (!dialog.open && (renderer || session)) close();
    });
    for (const name of ['keydown', 'keyup'])
      dialog.addEventListener(name, (e) => e.stopPropagation());
  }
  function translate() {
    launcher.textContent = t('舱段转位');
    if (!dialog) return;
    for (const node of dialog.querySelectorAll('[data-text]')) text(node, t(node.dataset.text));
    for (const node of dialog.querySelectorAll('[data-label]'))
      node.setAttribute('aria-label', t(node.dataset.label));
    if (dialog.open) {
      readCores();
      read(true);
    }
  }
  translate();
  onLanguageChange(translate);
  function readCores() {
    const { cores } = describeAssembly(sim.api.state.slots);
    if (!cores.some((c) => c.id === coreId)) coreId = cores[0]?.id || 'TH';
    el.transCore.replaceChildren(
      ...cores.map((c) => new Option(sim.api.instanceName(c.id) || t('天和核心舱'), c.id))
    );
    el.transCore.value = coreId;
    el.transCoreField.hidden = cores.length < 2;
  }
  function gpu() {
    scene = new Scene();
    scene.background = new Color(0x0a161f);
    scene.add(new HemisphereLight(0xe2f4ff, 0x41566c, 2));
    const key = new DirectionalLight(0xfffaf0, 2.4);
    key.position.set(4, 6, 7);
    scene.add(key);
    const rim = new DirectionalLight(0xb7dfff, 1);
    rim.position.set(-5, -3, -2);
    scene.add(rim);
    renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.setAttribute('aria-hidden', 'true');
    el.transViewport.prepend(renderer.domElement);
    camera = new PerspectiveCamera(41, 1, 0.01, 10000);
    controls = createOrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    resize();
  }
  function resize() {
    const w = el.transViewport.clientWidth,
      h = el.transViewport.clientHeight;
    if (!renderer || !w || !h) return;
    if (
      renderer.domElement.clientWidth !== w ||
      renderer.domElement.clientHeight !== h ||
      Math.abs(renderer.domElement.width - Math.floor(w * renderer.getPixelRatio())) > 1 ||
      Math.abs(renderer.domElement.height - Math.floor(h * renderer.getPixelRatio())) > 1
    )
      renderer.setSize(w, h, false);
    if (camera.aspect !== w / h) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }
  function frame(mode) {
    view = mode;
    for (const button of dialog.querySelectorAll('[data-camera]'))
      button.setAttribute('aria-pressed', String(button.dataset.camera === mode));
    if (!controls || !session?.sceneRoot.children.length) return;
    session.sceneRoot.updateWorldMatrix(true, true);
    bounds.setFromObject(session.sceneRoot);
    if (bounds.isEmpty()) return;
    bounds.getBoundingSphere(sphere);
    const frame = session.viewFrame();
    const normal = frame?.planeNormal?.clone().normalize() || new Vector3(0, 0, 1);
    const along = frame ? frame.moving.clone().sub(frame.node).normalize() : new Vector3(1, 0, 0);
    if (along.lengthSq() < 0.01) along.set(1, 0, 0);
    const across = normal.clone().cross(along).normalize();
    const direction =
      mode === 'plane'
        ? normal
        : normal
            .clone()
            .multiplyScalar(1.35)
            .addScaledVector(across, 0.8)
            .addScaledVector(along, 0.25)
            .normalize();
    const target = mode === 'node' && frame ? frame.node : sphere.center;
    const radius = Math.max(0.4, sphere.radius * (mode === 'node' ? 0.22 : 1));
    const distance =
      (radius * 1.12) /
      Math.sin(Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, camera.aspect)));
    camera.up.copy(mode === 'plane' ? along : normal);
    if (Math.abs(camera.up.dot(direction)) > 0.98) camera.up.copy(across);
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(direction, distance);
    controls.minDistance = Math.max(0.02, radius * 0.04);
    controls.maxDistance = Math.max(distance * 5, sphere.radius * 7);
    camera.near = Math.max(0.004, radius / 1600);
    camera.far = Math.max(100, distance + sphere.radius * 12);
    camera.updateProjectionMatrix();
    controls.stopMotion();
    controls.update();
  }
  function replace() {
    if (!factory || !scene) return;
    session?.dispose();
    session?.sceneRoot.removeFromParent();
    session = null;
    confirming = false;
    runError = '';
    runBlocker = null;
    runBlockerInstance = null;
    signature = '';
    try {
      session = factory({ ...assets, sim, coreId, source, type, method });
      scene.add(session.sceneRoot);
    } catch (error) {
      console.error('StarOrbit transposition', error);
      runError = 'invalid-configuration';
    }
    frame(view);
    read(true);
  }
  function command(action) {
    if (!session) return;
    const result = session.command(action);
    runError = result?.ok === false ? result.reason || 'not-ready' : '';
    runBlocker = result?.ok === false ? result.blocker : null;
    runBlockerInstance = result?.ok === false ? result.blockerInstance : null;
    confirming = false;
    read(true);
    return result?.ok !== false;
  }
  function obstructionText(blocker, instanceId) {
    const meshes = Array.isArray(blocker) ? blocker : [blocker];
    if (!meshes.some((name) => name?.includes('SOLAR_WING'))) return label('obstruction');
    const id = instanceId && sim.api.groups[instanceId] ? instanceId : null;
    const other = type === 'WT' ? 'MT' : 'WT';
    const side = other === 'WT' ? 'TH_WENTIAN' : 'TH_MENGTIAN';
    const confirmedSide = coreId === 'TH' ? side : coreId + '/' + side;
    if (
      id === confirmedSide &&
      meshes[0]?.startsWith(type + '_SOLAR_WING') &&
      meshes[1]?.startsWith(other + '_SOLAR_WING')
    )
      return t(
        '两舱的太阳翼相交。可退出预演，在主界面将{module}的整组转动调至约 45°，再重新打开。',
        {
          module: sim.api.instanceName(id),
        }
      );
    return t('太阳翼挡住了转位路径。请退出预演，调整翼角后再试。');
  }
  function read(force = false) {
    if (!el) return;
    const s = session?.state || { phase: 'blocked', reason: runError || 'invalid-configuration' };
    const next = s.next,
      complete = s.phase === 'complete',
      blocked = s.phase === 'blocked',
      phase = s.phase;
    if (!s.canCommit) confirming = false;
    const signatureNow = [
      phase,
      next,
      s.running,
      s.paused,
      s.committed,
      s.canCommit,
      s.commitReason,
      s.reason,
      source,
      type,
      method,
      runError,
      confirming,
      gpuFailed,
    ].join('|');
    el.transProgress.value = Math.max(0, Math.min(1, s.progress || 0));
    text(el.transDistance, Number.isFinite(s.metres) ? s.metres.toFixed(3) + ' m' : '—');
    text(el.transAngle, Number.isFinite(s.degrees) ? s.degrees.toFixed(2) + '°' : '—');
    for (const [node, locked] of [
      [el.transCarrier, s.carrierLocked],
      [el.transFront, s.frontLocked],
      [el.transSide, s.sideLocked],
    ])
      text(node, typeof locked === 'boolean' ? t(locked ? '已锁定' : '已释放') : '—');
    if (!force && signatureNow === signature) return;
    signature = signatureNow;
    dialog.dataset.phase = phase;
    dialog.dataset.running = String(!!s.running);
    dialog.dataset.paused = String(!!s.paused);
    dialog.dataset.committed = String(!!s.committed);
    const locked = !!s.running || (!complete && !blocked && phase !== 'ready');
    for (const select of [el.transSource, el.transType, el.transMethod, el.transCore])
      select.disabled = locked;
    const driving = !!s.running || !!s.paused;
    const active = driving ? phase : next;
    const phaseIndex = complete ? steps.length : steps.indexOf(active);
    for (const item of el.transSteps.children) {
      const index = steps.indexOf(item.dataset.step);
      item.toggleAttribute('data-done', phaseIndex > index);
      if (!blocked && item.dataset.step === active) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    }
    const reason = runError || s.reason;
    const status = gpuFailed
      ? t('三维预演需要可用的 WebGL。')
      : reason
        ? reason === 'obstruction'
          ? obstructionText(runBlocker || s.blocker, runBlockerInstance || s.blockerInstance)
          : label(reason)
        : s.committed
          ? t('当前装配已经更新。')
          : blocked
            ? t('当前构型无法预演')
            : complete
              ? t('侧向口已锁定，执行机构已释放。')
              : s.paused
                ? t('转位预演已暂停。')
                : s.running
                  ? t('正在执行{step}。', { step: t(actions[phase]) })
                  : phase === 'ready'
                    ? t('前向口已锁定，可以抓牢实验舱。')
                    : t('本步完成，可以继续。');
    text(el.transStatus, status);
    el.transStatus.toggleAttribute('data-error', (!!reason && !s.committed) || gpuFailed);
    const shortPort = (value, fallback) =>
      t(
        ports[
          String(value || fallback)
            .split('/')
            .at(-1)
        ] || fallback
      );
    text(
      el.transPorts,
      blocked
        ? ''
        : shortPort(s.sourcePort, 'TH_FORWARD') +
            ' → ' +
            shortPort(s.destPort, type === 'WT' ? 'TH_WENTIAN' : 'TH_MENGTIAN')
    );
    text(
      el.transSourceHint,
      t(
        method === 'large'
          ? '实验舱在轨转位使用专用机构。大机械臂备用方案参考天舟二号试验，近节点工作座按公开的机械臂爬行原理重建。'
          : source === 'current'
            ? '在当前装配的副本上预演。'
            : '按历史工况重建前向对接的实验舱。'
      )
    );
    el.transHistory.hidden = !blocked || source !== 'current' || gpuFailed;
    el.transBlank.hidden = !blocked && !gpuFailed;
    el.transProgress.hidden = !driving;
    el.transNext.hidden = blocked || complete;
    el.transNext.disabled = !next || driving || gpuFailed;
    text(el.transNext, t(actions[next] || actions[phase] || '继续'));
    el.transPause.disabled = !driving;
    el.transPause.setAttribute('aria-pressed', String(!!s.paused));
    text(el.transPause, t(s.paused ? '继续' : '暂停'));
    el.transReset.disabled = !session || phase === 'ready';
    el.transCommitBlock.hidden = !complete || (!!runError && runError === s.commitReason);
    el.transCommit.hidden = !s.canCommit || s.committed || confirming;
    el.transConfirm.hidden = !confirming || !s.canCommit || s.committed;
    text(
      el.transCommitHint,
      s.committed
        ? t('当前装配已经更新。')
        : s.canCommit
          ? t('预演已完成，可将当前装配中的同一实验舱移至侧向口。')
          : label(s.commitReason)
    );
    text(
      el.transConfirmHint,
      t('将当前{core}前向口的{module}移至{port}？', {
        core: sim.api.instanceName(coreId) || t('天和核心舱'),
        module: t(type === 'WT' ? '问天实验舱' : '梦天实验舱'),
        port: shortPort(s.destPort, type === 'WT' ? 'TH_WENTIAN' : 'TH_MENGTIAN'),
      })
    );
    for (const button of dialog.querySelectorAll('[data-camera]'))
      button.disabled = blocked || gpuFailed;
  }
  function open() {
    if (dialog?.open) return Promise.resolve(true);
    if (opening) return opening;
    if (!sim.capabilities.assembly || !canEnterStationWork(sim, 'stationTransposition'))
      return Promise.resolve(false);
    // Save manual tracking before the preview suspends session autosave.
    // A confirmed move may be followed immediately by a page refresh.
    sim.sessionMemory?.save();
    mount();
    readCores();
    el.transSource.value = source;
    el.transType.value = type;
    el.transMethod.value = method;
    launcher.disabled = true;
    const ticket = ++generation;
    opening = load(ticket);
    return opening;
  }
  async function load(ticket) {
    try {
      loader ??= import('./station-transposition.js').catch((error) => {
        loader = null;
        throw error;
      });
      const module = await loader;
      if (
        ticket !== generation ||
        !sim.capabilities.assembly ||
        !canEnterStationWork(sim, 'stationTransposition')
      )
        return false;
      factory = module.createStationTransposition;
      dialog.showModal();
      translate();
      gpuFailed = false;
      try {
        gpu();
      } catch (error) {
        gpuFailed = true;
        console.error('StarOrbit transposition WebGL', error);
      }
      if (!gpuFailed) replace();
      else read(true);
      el.transViewport.focus({ preventScroll: true });
      return true;
    } catch (error) {
      if (ticket !== generation) return false;
      console.error('StarOrbit transposition', error);
      close();
      sim.api.toast('舱段转位未能载入，请重试。');
      return false;
    } finally {
      if (ticket === generation) {
        opening = null;
        launcher.disabled = false;
      }
    }
  }
  function close() {
    generation++;
    opening = null;
    launcher.disabled = false;
    confirming = false;
    controls?.dispose();
    controls = null;
    session?.dispose();
    session?.sceneRoot.removeFromParent();
    session = null;
    renderer?.domElement.remove();
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = null;
    scene = null;
    if (dialog?.open) dialog.close();
    launcher.focus({ preventScroll: true });
  }
  function tick(dt) {
    if (!dialog?.open || !session || !renderer) return;
    if (!sim.capabilities.assembly || sim.sceneBusy) {
      close();
      return;
    }
    session.update(dt * Number(el.transSpeed.value));
    resize();
    controls.update();
    renderer.render(scene, camera);
    read();
  }
  launcher.onclick = open;
  return {
    open,
    close,
    tick,
    get opening() {
      return !!opening;
    },
    get active() {
      return !!dialog?.open;
    },
  };
}
