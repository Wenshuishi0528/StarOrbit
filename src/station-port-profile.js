// Distance from the authored port frame to the hard-contact plane, in
// drawing units (five per metre). The node's fabric sleeve is already
// modelled on the core. These are visual fits, not flight interface specs.
// Local z of the guide ring in the open approach configuration, relative
// to its fixed flange. The throw is a visual estimate, not telemetry.
export const extendedRing = 1.18;
export const seatedRing = -0.064;
export const strutBase = -0.224;
export const upperPin = 0.19;

export function realDockReach(type, portName) {
  if (type !== 'TH') return 1.95;
  return portName === 'TH_AFT' ? 1.55 : 0.6;
}
