const workspaces = ['payloadLab', 'stationArms', 'stationTransposition', 'eva', 'freeFlight'];

// The station has one camera, keyboard and animation loop. A lazy-loading
// workspace owns its entry from the initiating click until it becomes active.
export function canEnterStationWork(sim, owner) {
  return (
    !sim.sceneBusy &&
    !sim.missions?.busy &&
    workspaces.every((key) => key === owner || (!sim[key]?.opening && !sim[key]?.active))
  );
}
