import { t } from './i18n.js';
import { PILOT_CODES } from './pilot-controls.js';
import { armCaptureLimits } from './station-arm-capture.js';
import {
  armCaptureGuidance,
  clearArmSightline,
  nearestArmCapture,
} from './station-arm-guidance.js';
import { reasonText } from './station-arm-workpanel.js';

const directions = {
  right: [
    ['left', '左移'],
    ['right', '右移'],
  ],
  up: [
    ['down', '下移'],
    ['up', '上移'],
  ],
  forward: [
    ['back', '后退'],
    ['forward', '前进'],
  ],
  pitch: [
    ['pitchDown', '低头'],
    ['pitchUp', '抬头'],
  ],
  yaw: [
    ['yawRight', '右转'],
    ['yawLeft', '左转'],
  ],
  roll: [
    ['rollLeft', '左滚'],
    ['rollRight', '右滚'],
  ],
};

function directionText(axes, units, keys) {
  if (!axes) return t('已对准');
  const [axis, value] = Object.entries(axes).reduce((a, b) =>
    Math.abs(a[1]) >= Math.abs(b[1]) ? a : b
  );
  const [command, name] = directions[axis][value < 0 ? 0 : 1];
  return (
    t(name) + ' ' + units(Math.abs(value)) + (keys ? ' · ' + PILOT_CODES[command].slice(3) : '')
  );
}

export function createArmCapturePanel(
  inputs,
  operations,
  memory,
  save,
  run,
  { obstacles = () => [] } = {}
) {
  const angles = Object.fromEntries(
    ['large', 'small'].map((family) => {
      const stored = memory.$captureDegrees?.[family];
      const rounded = Number.isFinite(stored) ? Math.round(stored * 2) / 2 : undefined;
      return [family, armCaptureLimits(family, rounded).degrees];
    })
  );
  let arm = '',
    family = 'large',
    choices = [],
    motionLocked = false,
    aimed = '',
    manualTarget = false,
    searchReason = '',
    instanceLabel,
    sightTarget,
    sightTime = -Infinity,
    visible = true;
  const target = inputs.armCaptureTarget,
    armed = inputs.armCaptureArmed;
  const angle = inputs.armCaptureDegrees,
    panel = inputs.armCapturePanel;
  const show = (output, value) => {
    if (output.textContent !== value) output.textContent = value;
  };
  const metres = (n) => (Math.abs(n) < 1 ? Math.round(n * 1000) + ' mm' : n.toFixed(2) + ' m');
  function clear() {
    aimed = '';
    manualTarget = false;
    searchReason = '';
    sightTarget = null;
    target.value = '';
    armed.checked = false;
    inputs.armCaptureBadge.textContent = '';
  }
  function select(id, reveal = true) {
    if (![...target.options].some((opt) => opt.value === id)) {
      clear();
      return;
    }
    target.value = id;
    if (!reveal || aimed !== id || !id) armed.checked = false;
    aimed = id;
    manualTarget = !!id && reveal;
    searchReason = '';
    sightTarget = null;
    if (id && reveal) {
      panel.open = true;
      inputs.armViewport.focus({ preventScroll: true });
    }
    read();
  }
  function refresh(id, type, instanceName) {
    if (arm !== id) clear();
    searchReason = '';
    arm = id;
    instanceLabel = instanceName;
    family = type === 'TH' ? 'large' : 'small';
    const previous = target.value;
    choices = operations.captureTargets(id);
    const options = choices.map((site) => {
      const camera = site.kind === 'camera';
      const label = camera
        ? { rack: '相机货架', A: '安装座 A', B: '安装座 B' }[site.label] || '舱外相机'
        : site.label;
      const repeat = choices.some(
        (other) => other.moduleId !== site.moduleId && other.label === site.label
      );
      return new Option(
        (site.moduleId && (site.kind !== 'grapple' || repeat)
          ? instanceName(site.moduleId) + ' · '
          : '') + t(label),
        site.id
      );
    });
    target.replaceChildren(new Option(t('选择捕获目标'), ''), ...options);
    if (choices.some((site) => site.id === previous)) target.value = previous;
    else clear();
    const limits = armCaptureLimits(family, angles[family]);
    angle.min = limits.minDegrees;
    angle.max = limits.maxDegrees;
    angle.value = limits.degrees;
    read();
  }
  function read(locked = motionLocked) {
    motionLocked = locked;
    const id = target.value;
    const limits = armCaptureLimits(family, angles[family]);
    const label = target.selectedOptions[0]?.textContent || '';
    show(inputs.armCaptureAngle, limits.degrees + '°');
    angle.setAttribute('aria-valuetext', inputs.armCaptureAngle.textContent);
    show(
      inputs.armCaptureLimits,
      t('允许横偏 {radial} mm，轴向 0–{axial} mm，偏转和滚转各 ≤ {angle}°。', {
        radial: Math.round(1000 * limits.lateralMetres),
        axial: Math.round(1000 * limits.axialMetres),
        angle: limits.degrees,
      })
    );
    show(inputs.armCaptureBadge, id ? label : '');
    target.disabled = locked;
    inputs.armCaptureNearest.disabled = locked;
    armed.disabled = locked || !id;
    inputs.armCaptureNow.disabled = locked || !id;
    inputs.armCaptureNow.lastElementChild.hidden = !id;
    if (id) inputs.armCaptureNow.setAttribute('aria-keyshortcuts', 'G');
    else inputs.armCaptureNow.removeAttribute('aria-keyshortcuts');
    if (!panel.open) return;
    const probe = id ? operations.captureProbe(arm, id, angles[family]) : null;
    const measured = Number.isFinite(probe?.lateralMetres);
    inputs.armCaptureError.hidden = !measured;
    if (measured) {
      show(inputs.armCaptureLateral, metres(probe.lateralMetres));
      show(inputs.armCaptureAxial, metres(probe.axialMetres));
      show(inputs.armCaptureTilt, probe.tiltDegrees.toFixed(1) + '°');
      show(inputs.armCaptureRoll, probe.rollDegrees.toFixed(1) + '°');
    }
    const site = choices.find((s) => s.id === id),
      end = measured && operations.tool(arm);
    const guide = end && site && armCaptureGuidance(end, site.object, probe);
    if (guide && !guide.behind && !probe.inside && !locked) {
      const now = performance.now();
      if (sightTarget !== site.object || now - sightTime > 300) {
        visible = clearArmSightline(end, site, obstacles());
        sightTime = now;
        sightTarget = site.object;
      }
    }
    const occluded = !!guide && !guide.behind && !probe.inside && !visible;
    inputs.armCaptureGuide.hidden = !guide || guide.behind || occluded || locked;
    if (!inputs.armCaptureGuide.hidden) {
      const keys =
        inputs.armBasis.value === 'camera' && panel.closest('dialog')?.dataset.view === 'wrist';
      show(inputs.armCaptureGuideMove, directionText(guide.move, metres, keys));
      show(
        inputs.armCaptureGuideTurn,
        directionText(guide.turn, (n) => n.toFixed(1) + '°', keys)
      );
    }
    const status =
      searchReason === 'no-nearby-site'
        ? '附近没有可从正面接近的抓点。'
        : searchReason
          ? reasonText(searchReason)
          : probe?.inside
            ? '已进入捕获范围。'
            : guide?.behind
              ? '腕端位于接口背面，请先绕到正面。'
              : occluded
                ? '目标与腕部镜头之间有遮挡。'
                : probe?.reason
                  ? reasonText(probe.reason)
                  : '';
    show(inputs.armCaptureStatus, t(status));
    inputs.armCaptureStatus.toggleAttribute('data-ready', !searchReason && !!probe?.inside);
  }
  panel.addEventListener('toggle', () => read());
  target.onchange = () => select(target.value);
  inputs.armCaptureNearest.onclick = () => {
    if (!arm || motionLocked) return;
    const found = nearestArmCapture(operations, arm, family, angles[family], obstacles());
    if (!found.site) {
      searchReason = found.reason;
      read();
      return;
    }
    if (!choices.some((site) => site.id === found.site.id))
      refresh(arm, family === 'large' ? 'TH' : 'WT', instanceLabel);
    select(found.site.id);
  };
  armed.onchange = () => {
    manualTarget = !!target.value;
    searchReason = '';
    read();
    if (armed.checked) inputs.armViewport.focus({ preventScroll: true });
  };
  angle.oninput = () => {
    angles[family] = armCaptureLimits(family, Math.round(Number(angle.value) * 2) / 2).degrees;
    read();
  };
  angle.onchange = () => {
    memory.$captureDegrees = { ...angles };
    save();
  };
  inputs.armCaptureNow.onclick = () => {
    if (!target.value || inputs.armCaptureNow.disabled) return;
    const outcome = operations.capture(arm, target.value, angles[family]);
    if (outcome.ok) clear();
    run(outcome);
  };
  return {
    clear,
    select,
    refresh,
    read,
    get activeSite() {
      return target.value ? choices.find((site) => site.id === target.value) : null;
    },
    get selected() {
      return target.value;
    },
    get manualTarget() {
      return manualTarget && !!target.value;
    },
    get options() {
      return {
        capture: armed.checked && !!target.value,
        targetId: target.value || null,
        captureDegrees: angles[family],
      };
    },
  };
}
