import { PILOT_CODES, PILOT_KEY_AXES, pilotAxes } from './pilot-controls.js';

// Jog the selected joint once per tap or at a fixed cadence when held. Browser
// key repeat varies by device; use the same simulation clock as the arm.
export function connectArmKeys(dialog, inputs, actions) {
  let hold = null;
  let fine = false;
  const down = new Set(),
    pointers = new Map(),
    pad = new Map();
  let changed = false;
  const commands = [
    ['forward', '前进'],
    ['up', '上移'],
    ['back', '后退'],
    ['left', '左移'],
    ['down', '下移'],
    ['right', '右移'],
    ['yawLeft', '左转'],
    ['pitchUp', '抬头'],
    ['yawRight', '右转'],
    ['rollLeft', '左滚'],
    ['pitchDown', '低头'],
    ['rollRight', '右滚'],
  ];
  function heldCodes() {
    return new Set([...down, ...pointers.values()]);
  }
  function displayHeld() {
    const held = heldCodes();
    for (const [code, button] of pad) button.toggleAttribute('data-held', held.has(code));
  }
  function drive(dt) {
    const held = heldCodes();
    if (!held.size || !actions.piloting()) return;
    const axes = pilotAxes(held);
    if (Object.values(axes).some(Boolean))
      changed = actions.drive(axes, dt, fine || inputs.armPilotFine.checked) || changed;
  }
  function persist() {
    if (changed || hold) actions.save();
    changed = false;
  }
  function release() {
    persist();
    hold = null;
    down.clear();
    pointers.clear();
    fine = false;
    displayHeld();
  }
  function pressed(code) {
    if (down.has(code)) return;
    down.add(code);
    displayHeld();
  }
  function released() {
    displayHeld();
    if (!down.size && !pointers.size) persist();
  }
  for (const [command, label] of commands) {
    const code = PILOT_CODES[command],
      button = document.createElement('button');
    const key = document.createElement('kbd'),
      caption = document.createElement('span');
    button.type = 'button';
    button.dataset.pilot = command;
    key.textContent = code.slice(3);
    caption.dataset.copy = label;
    button.append(caption, key);
    button.setAttribute('aria-keyshortcuts', code.slice(3));
    inputs.armPilot.querySelector('.arm-pilot-pad').append(button);
    pad.set(code, button);
    button.addEventListener('pointerdown', (e) => {
      if (button.disabled || e.button !== 0) return;
      button.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, code);
      displayHeld();
      drive(1 / 60);
    });
    button.addEventListener('lostpointercapture', (e) => {
      pointers.delete(e.pointerId);
      released();
    });
    button.addEventListener('click', (e) => {
      if (e.detail || button.disabled) return;
      pressed(code);
      drive(0.1);
      down.delete(code);
      released();
    });
  }
  function begin(id, direction) {
    persist();
    hold = null;
    if (actions.jog(direction * (fine ? 0.1 : Number(inputs.armJogStep.value)))) {
      hold = { id, direction, delay: 0.32 };
    }
  }
  function keys(open) {
    inputs.armKeyPanel.hidden = !open;
    inputs.armKeys.setAttribute('aria-expanded', String(open));
  }
  inputs.armKeys.onclick = () => keys(inputs.armKeyPanel.hidden);
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    fine = e.shiftKey;
    if (e.key === 'Escape' && !inputs.armKeyPanel.hidden) {
      e.preventDefault();
      keys(false);
      inputs.armViewport.focus({ preventScroll: true });
      return;
    }
    if (e.target.closest('input, select, textarea, [contenteditable="true"]')) return;
    if (
      e.code === 'Space' &&
      e.target.closest('button') &&
      (e.target.closest('button') === inputs.armPause || inputs.armPause.disabled)
    )
      return;
    if (actions.piloting() && PILOT_KEY_AXES[e.code]) {
      e.preventDefault();
      if (!e.repeat && !down.has(e.code)) {
        pressed(e.code);
        drive(1 / 60);
      }
      return;
    }
    const digit = /^(?:Digit|Numpad)([1-7])$/.exec(e.code);
    const handlers = {
      KeyA: () => begin('KeyA', -1),
      KeyD: () => begin('KeyD', 1),
      KeyG: actions.operate,
      Home: actions.park,
      KeyH: actions.park,
      Slash: () => keys(inputs.armKeyPanel.hidden),
      F1: () => keys(inputs.armKeyPanel.hidden),
      KeyV: actions.view,
      KeyK: () => keys(inputs.armKeyPanel.hidden),
      Space: actions.pause,
    };
    const run = digit ? () => actions.joint(Number(digit[1]) - 1) : handlers[e.code];
    if (run) {
      e.preventDefault();
      if (!e.repeat) run();
    }
  });
  dialog.addEventListener('keyup', (e) => {
    e.stopPropagation();
    fine = e.shiftKey;
    if (down.delete(e.code)) released();
    if (hold?.id === e.code) release();
  });
  for (const [button, direction] of [
    [inputs.armMinus, -1],
    [inputs.armPlus, 1],
  ]) {
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || button.disabled) return;
      fine = e.shiftKey;
      button.setPointerCapture(e.pointerId);
      begin(button.id, direction);
    });
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('click', (e) => {
      if (e.detail === 0 && actions.jog(direction * Number(inputs.armJogStep.value)))
        actions.save();
    });
  }
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) release();
  });
  return {
    close() {
      release();
      keys(false);
      fine = false;
    },
    release,
    tick(dt) {
      drive(dt);
      if (!hold || actions.releasing()) return;
      hold.delay -= dt;
      if (hold.delay > 0) return;
      hold.delay = 0.095;
      if (!actions.jog(hold.direction * (fine ? 0.1 : Number(inputs.armJogStep.value)))) release();
    },
  };
}
