import { t, onLanguageChange } from './i18n.js';
import { canEnterStationWork } from './station-work-entry.js';
import { payloadSpec } from './payload-catalog.js';
import { payloadSites } from './station-lab-platforms.js';

export function installPayloadLab(sim, options) {
  const button = document.createElement('button');
  button.id = 'openPayloadLab';
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'payloadLab');
  document.getElementById('openXuntian').before(button);
  const translate = () => {
    button.textContent = t('舱外实验');
  };
  onLanguageChange(translate);
  translate();
  let work, pending, graphics;
  const attached = new Map();
  const { state, groups, types } = sim.api;
  function sync() {
    if (!graphics) return;
    const devices = state.lab?.devices || [];
    for (const [id, g] of attached) {
      const d = devices.find((p) => p.id === id);
      if (!d || g.parent !== groups[d.owner] || g.userData.manifest !== d.site + '/' + d.type) {
        g.removeFromParent();
        graphics.disposePayload(g);
        attached.delete(id);
      }
    }
    for (const p of devices) {
      if (attached.has(p.id)) continue;
      const site = payloadSites(types[p.owner]).find((s) => s.id === p.site);
      if (!site) continue;
      const g = graphics.makePayload(payloadSpec(p));
      g.userData.realOnly = true;
      g.visible = state.realistic;
      g.userData.manifest = p.site + '/' + p.type;
      g.traverse((o) => {
        o.userData.stationDetail = o.userData.solarDisplay = true;
      });
      g.applyMatrix4(site.matrix);
      groups[p.owner].add(g);
      attached.set(p.id, g);
    }
    if (sim.shadowCache) sim.shadowCache.dirty = true;
  }
  function rebuild() {
    if (graphics || !state.lab?.devices.length) return sync();
    import('./payload-model.js')
      .then((m) => {
        graphics = m;
        sync();
      })
      .catch(console.error);
  }
  const available = () => sim.capabilities.assembly && canEnterStationWork(sim, 'payloadLab');
  async function open() {
    if (pending || work?.active || !available()) return false;
    const token = (pending = {});
    button.disabled = true;
    try {
      const [m, g] = await Promise.all([
        import('./payload-workbench.js'),
        import('./payload-model.js'),
      ]);
      if (token !== pending || !available()) return false;
      graphics = g;
      work ??= m.createWorkbench(sim, options, sync);
      return work.open();
    } catch (error) {
      console.error('StarOrbit experiments', error);
      work?.close();
      sim.api.toast('实验工作台载入失败。');
      return false;
    } finally {
      if (token === pending) {
        pending = null;
        button.disabled = false;
      }
    }
  }
  button.onclick = open;
  rebuild();
  return {
    open,
    close() {
      pending = null;
      button.disabled = false;
      work?.close();
    },
    rebuild,
    tick: (wall, dt) => work?.tick(wall, dt),
    get active() {
      return !!work?.active;
    },
    get opening() {
      return !!pending;
    },
  };
}
