import { onLanguageChange, t } from './i18n.js';
import { relocateArmMemory } from './station-arm-relocation.js';
import { canEnterStationWork } from './station-work-entry.js';

export const ARM_MEMORY_KEY = 'starorbit-station-arms-v1';

export function readArmMemory() {
  try {
    const value = JSON.parse(localStorage.getItem(ARM_MEMORY_KEY));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  return {};
}

// Saved arm positions can be restored without mounting the training equipment.
export function installStationArmLauncher(sim) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'openStationArm';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'stationArmWindow');
  const park = document.createElement('button');
  park.type = 'button';
  park.id = 'parkStationArms';
  park.setAttribute('aria-busy', 'false');
  document.getElementById('openXuntian').before(button, park);
  const translate = () => {
    button.textContent = t('机械臂作业');
    park.textContent = t(
      park.getAttribute('aria-busy') === 'true' ? '正在收纳机械臂…' : '双臂一键收纳'
    );
  };
  translate();
  onLanguageChange(translate);
  let pending, workspace, entry;
  function load() {
    pending ??= import('./station-arm.js')
      .then(
        ({ createStationArmWorkspace }) =>
          (workspace = createStationArmWorkspace(sim, button, (moving) => {
            park.setAttribute('aria-busy', String(moving));
            translate();
          }))
      )
      .catch((error) => {
        pending = null;
        throw error;
      });
    return pending;
  }
  async function access(id, stow) {
    const available = () => sim.capabilities.assembly && canEnterStationWork(sim, 'stationArms');
    if (entry || !available()) return false;
    const ticket = (entry = {});
    button.disabled = park.disabled = true;
    try {
      const work = await load();
      if (entry !== ticket || !available()) return false;
      return stow ? work.parkAll() : work.open(id);
    } catch (error) {
      console.error('StarOrbit station arm', error);
      sim.api.toast('机械臂作业未能载入，请重试。');
      return false;
    } finally {
      if (entry === ticket) endEntry();
    }
  }
  function endEntry() {
    entry = null;
    button.disabled = park.disabled = false;
  }
  const open = (id) => access(id, false);
  button.onclick = () => open();
  park.onclick = () => access(null, true);
  try {
    if (localStorage.getItem(ARM_MEMORY_KEY)) load().catch(console.error);
  } catch {}
  return {
    open,
    loadEva: load,
    relocationSnapshot: () =>
      workspace ? workspace.relocationSnapshot() : readArmMemory().$operations || null,
    relocateInstance(from, to, apply) {
      if (workspace) return workspace.relocateInstance(from, to, apply);
      const original = readArmMemory();
      const next = relocateArmMemory(original, from, to);
      const result = apply();
      if (result === false || result?.ok === false) return false;
      if (Object.keys(original).length) {
        try {
          localStorage.setItem(ARM_MEMORY_KEY, JSON.stringify(next));
        } catch {}
      }
      return true;
    },
    close() {
      if (entry) endEntry();
      return workspace?.close();
    },
    rebuild: () => workspace?.rebuild(),
    tick: (wall, dt) => workspace?.tick(wall, dt),
    tickReturn: (dt) => workspace?.tickReturn(dt),
    get active() {
      return !!workspace?.active;
    },
    get opening() {
      return !!entry;
    },
  };
}
