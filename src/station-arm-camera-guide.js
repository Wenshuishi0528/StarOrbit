const seats = ['A', 'B'];
const sources = ['rack', 'held', ...seats];
const commands = {
  enable: 'enable',
  'return-base': 'park',
  unberth: 'unberth',
  'align-source': 'align',
  'pick-up': 'operate',
  'align-destination': 'align',
  install: 'operate',
};

// The exercise owns the cargo, destination and in-progress locks. Reading
// those on every action also handles manual operation and restored saves.
export function readCameraGuide({ task, state, tool, moving, paused, active = true }) {
  const source = task?.payloadAt ?? null;
  const destination = task?.destination ?? null;
  let phase;
  let canChooseDestination = false;
  if (!active || !state?.base || !tool || !sources.includes(source) || !seats.includes(destination))
    phase = 'unavailable';
  else if (paused || state.paused) phase = 'paused';
  else if (moving || state.busy || task.transfer) phase = 'working';
  else {
    canChooseDestination = true;
    if (!task.teaching) phase = 'enable';
    else if (source === destination) phase = 'complete';
    else if (!state.cameraAvailable) phase = 'return-base';
    else if (state.berthLocked || (source !== 'held' && tool.needsDeploy)) phase = 'unberth';
    else if (source === 'held') phase = task.metrics().seated ? 'install' : 'align-destination';
    else phase = task.metrics().seated ? 'pick-up' : 'align-source';
  }
  return {
    phase,
    action: commands[phase] ? phase : null,
    source,
    destination,
    canChooseDestination,
  };
}

export function chooseCameraDestination(context, destination) {
  if (!seats.includes(destination)) return { ok: false, reason: 'invalid-destination' };
  const view = readCameraGuide(context);
  if (!view.canChooseDestination) return { ok: false, reason: view.phase };
  context.task.setDestination(destination);
  return { ok: true };
}

export function advanceCameraGuide(context, handlers) {
  const { phase, action } = readCameraGuide(context);
  if (!action) return { ok: false, reason: phase };
  const command = commands[action];
  const perform = handlers[command];
  if (!perform) return { ok: false, reason: 'unavailable' };
  let result;
  if (command === 'align') {
    const task = context.task;
    const goal = task.rig.poses[task.targetKey()];
    if (!goal) return { ok: false, reason: 'pose-unreachable' };
    // Leave the wrist at the hard-seat tolerance before offering the lock.
    // The host uses its normal swept planner and checks each animation frame.
    result = perform(goal, 1e-5);
  } else result = perform();
  if (result === false) return { ok: false, reason: command === 'align' ? 'obstructed' : 'busy' };
  return result === true || result == null ? { ok: true } : result;
}
