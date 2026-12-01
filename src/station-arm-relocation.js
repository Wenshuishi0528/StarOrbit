import { describeAssembly } from './assembly.js';

// An installed arm is saved by its host's docking path. Only references to the
// moved instance change. A different lab previously occupying the destination
// must not leave its own teaching load, boom or camera settings there.
export function relocateArmMemory(memory, from, to, sourceExercise = memory?.[from]) {
  const next = { ...(memory || {}) };
  delete next[from];
  delete next[to];
  if (sourceExercise?.type === 'WT') next[to] = structuredClone(sourceExercise);
  if (!memory?.$operations) return next;
  function moved(value) {
    if (typeof value === 'string') {
      return value === from || value.startsWith(from + ':') ? to + value.slice(from.length) : value;
    }
    if (Array.isArray(value)) return value.map(moved);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [moved(key), moved(item)])
      );
    return value;
  }
  const operations = { ...memory.$operations };
  for (const key of ['arms', 'couplers']) {
    if (!operations[key]) continue;
    operations[key] = { ...operations[key] };
    delete operations[key][to];
  }
  next.$operations = moved(operations);
  return next;
}

function references(value, id) {
  if (typeof value === 'string') return value === id || value.startsWith(id + ':');
  return (
    !!value && typeof value === 'object' && Object.values(value).some((v) => references(v, id))
  );
}
export function relocationArmBusy(snapshot, coreId, sourcePort) {
  if (!snapshot) return false;
  if (snapshot.job) return true;
  for (const [id, state] of Object.entries(snapshot.arms || {})) {
    if (id === sourcePort || id === coreId) {
      if (
        (state.base && state.base !== id + ':home-base') ||
        state.contact ||
        state.supportEnd === 'wrist' ||
        state.berthLocked === false
      )
        return true;
    }
    if (id !== sourcePort && references(state, sourcePort)) return true;
  }
  return Object.entries(snapshot.couplers || {}).some(
    ([id, c]) =>
      c.stage !== 'rack' && (id === coreId || id === sourcePort || references(c, sourcePort))
  );
}

export function relocationSignature(state) {
  if (!state?.slots) return null;
  const graph = describeAssembly(state.slots);
  const ids = graph.instances.map((i) => i.id);
  if (state.showXT) ids.push('freeXT');
  return JSON.stringify([
    graph.slots,
    ids.map((id) => ['roll', 'left', 'right'].map((k) => state.angles?.[id]?.[k] || 0)),
    !!state.showXT,
  ]);
}
