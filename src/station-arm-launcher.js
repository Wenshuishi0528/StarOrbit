import { onLanguageChange, t } from './i18n.js';

export const ARM_MEMORY_KEY = 'starorbit-station-arms-v1';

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
  let pending, workspace;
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
    if (sim.sceneBusy || sim.missions?.busy || !sim.capabilities.assembly) return false;
    button.disabled = park.disabled = true;
    try {
      const work = await load();
      return stow ? work.parkAll() : work.open(id);
    } catch (error) {
      console.error('StarOrbit station arm', error);
      sim.api.toast('机械臂作业未能载入，请重试。');
      return false;
    } finally {
      button.disabled = park.disabled = false;
    }
  }
  const open = (id) => access(id, false);
  button.onclick = () => open();
  park.onclick = () => access(null, true);
  try {
    if (localStorage.getItem(ARM_MEMORY_KEY)) load().catch(console.error);
  } catch {}
  return {
    open,
    close: () => workspace?.close(),
    rebuild: () => workspace?.rebuild(),
    tick: (wall, dt) => workspace?.tick(wall, dt),
    tickReturn: (dt) => workspace?.tickReturn(dt),
    get active() {
      return !!workspace?.active;
    },
  };
}
