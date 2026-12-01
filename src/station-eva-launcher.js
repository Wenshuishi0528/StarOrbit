import { installEvaPanel } from './station-eva-panel.js';
import { canEnterStationWork } from './station-work-entry.js';

export function installStationEva(sim) {
  let session, loading, panel, entry;
  async function open(id) {
    const available = () => sim.capabilities.assembly && canEnterStationWork(sim, 'eva');
    if (entry || !available()) return false;
    const ticket = (entry = {});
    try {
      loading ??= import('./station-eva.js')
        .then(({ createEvaSession }) => (session = createEvaSession(sim, () => panel?.refresh())))
        .catch((e) => {
          loading = null;
          throw e;
        });
      const work = await loading;
      if (entry !== ticket || !available()) return false;
      return await work.open(id);
    } finally {
      if (entry === ticket) entry = null;
    }
  }
  const handlers = {
    open,
    close() {
      entry = null;
      return session?.close();
    },
    command: (action) => session?.command(action),
    selectHatch: (id) => session?.selectHatch(id),
    selectSupport: (id) => session?.selectSupport(id),
    input: (axes) => session?.input(axes),
    view: (id) => session?.view(id),
    read: () => session?.read() || { active: false },
  };
  panel = installEvaPanel(sim, handlers);
  return {
    ...handlers,
    tick: (dt) => session?.tick(dt),
    beforeAssembly() {
      entry = null;
      return session?.abortForAssembly();
    },
    get active() {
      return !!session?.active;
    },
    get opening() {
      return !!entry;
    },
  };
}
