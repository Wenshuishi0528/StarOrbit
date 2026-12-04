import { armPath } from './station-arm-path.js';
import { pairedSweep } from './station-arm-pair.js';
import { angleDistance } from './station-arm-kinematics.js';

// IK branches taught against the actual hatch grips. The hands reach the
// upper Tianhe guard at 328 degrees or the forward Wentian handrail.
// The foot adapter changes the six-axis tool goal between mountings.
const barrel = {
  side: [35.9896, -3.5156, -83.8817, 14.3935, 69.4981, 3.5171, -142.9896],
  axial: [85.2319, -4.8086, -53.1919, 11.6605, -47.4275, -12.1883, 175],
};
const reverseBarrel = {
  side: [37.2583, -8.8662, -85.7371, -14.3943, 100.1325, 8.8658, 69.7496],
  axial: [30.0751, -44.0936, -150, -18.4456, 100.4116, -21.0904, 58.7706],
};
const wentian = {
  side: [-138.1991, -34.6349, -3.7097, -83.0635, 144.3316, -37.8331, -168.9783],
  axial: [26.9309, -74.5198, 108.9982, 91.7303, -84.6432, 6.9432, 41.1301],
};

// The joined arms leave Wentian with the small arm's shoulder free.
// To reach Tianhe they first clear the airlock platform, fold around
// the station and lower the boot frame towards the node guard.
// Each row is a continuous joint target: TH J1..7 followed by WT J1..7.
const pairedTianhe = {
  side: [
    [
      31.1528, 91.3365, 34.9137, -44.7, -12.7467, 42.4205, -42.574, -151.3369, 29.8298, -20.5972,
      -96.9887, 57.7165, 5.9546, 53.9491,
    ],
    [
      -83.3319, 63.8888, -103.8643, 2.084, 36.2868, 49.9836, 21.1493, -77.6328, 12.075, -49.0307,
      22.8193, -44.3712, 13.0353, 0.6684,
    ],
    [
      -49.6884, 8.2366, -66.1061, -32.9451, 51.9331, 43.6226, 29.6634, -95.8956, -55.925, -104.3658,
      -39.0479, -27.1362, 8.7691, 5.0866,
    ],
    [
      -39.214, -2.3083, -14.7341, -69.4044, 99.0808, 20.0131, 11.564, -80.0369, -67.2709, -139.8138,
      -65.5749, -33.2703, 6.9203, 29.7061,
    ],
    [
      -50.7859, 11.1949, -2.0201, -83.5958, 96.0514, 54.0131, -14.8055, -88.5095, -72.8534, -145,
      -53.5825, -35.545, 35.1956, 10.8429,
    ],
  ],
  axial: [
    [
      35.1449, 71.7533, -37.5841, 90.7263, -38.6256, -1.3345, -64.512, 87.8364, -21.075, -32.9696,
      -36.7369, -34.2332, 47.4657, 35.4742,
    ],
    [
      67.7387, 29.1106, -4.7065, 74.3499, 5.3065, -8.5364, -53.8599, 66.5065, -64.1629, -54.2403,
      -23.6513, 15.0813, 45.9897, 51.328,
    ],
    [
      63.2277, 48.922, 38.6864, 83.5773, 37.4577, -19.5065, -37.4728, 87.7172, -60.8066, -66.6588,
      -56.4353, 2.4967, 19.6766, -28.3679,
    ],
    [
      19.9324, 64.4001, 57.4153, 60.9134, 114.0799, -58.3232, -23.8144, 110.0137, -8.3159, 6.1085,
      -118.8831, 6.9514, -14.3301, -38.3112,
    ],
    [
      12.4742, 68.6226, 53.2741, 85.9602, 122.0216, -92.3232, -39.6475, 101.2196, -27.2683, -6.3344,
      -121.0067, 24.6612, -0.1038, -44.2737,
    ],
  ],
};
const pairedWentian = {
  'side': [
    [
      37.795, 98.53, 21.517, -155, 49.8253, 44.2139, -27.1734, -51.1264, -22.2859, -145, -127,
      -46.062, 55.6831, 99.2535,
    ],
  ],
  'axial': [
    [
      6.7127, 83.8113, 33.871, -145.6592, 60.2605, 62.9447, 10.3888, -63.166, 0.2394, -93.2036,
      -127, -24.7645, 10.762, 33.9613,
    ],
  ],
};

function pairPickup(arm, carrier, mounting, blocked, pickup) {
  if (
    carrier.base !== carrier.home ||
    carrier.supportEnd !== 'shoulder' ||
    arm.supportEnd !== 'wrist'
  )
    return;
  const route = (
    pickup.hatchId === carrier.id ? pairedTianhe : pickup.hatchId === arm.id ? pairedWentian : null
  )?.[mounting];
  if (!route) return;
  const start = [...carrier.task.angles, ...arm.task.angles],
    goal = route.at(-1);
  function pose(q) {
    return (
      carrier.task.applyCoordinatedPose(q.slice(0, 7)) && arm.task.applyCoordinatedPose(q.slice(7))
    );
  }
  try {
    if (!pose(goal) || carrier.task.obstruction() || blocked(true)) return;
  } finally {
    pose(start);
    blocked();
  }
  if (angleDistance(start, goal) < 0.001) return [];
  // A repositioned arm may already be beyond one or more waypoints.
  // Validate the remaining edges against the live scene. Execution
  // rechecks at the normal fine single-arm resolution before each move.
  for (let i = route.length - 1; i >= 0; i--) {
    if (pairedSweep(carrier, arm, start, route[i])) continue;
    for (let j = i + 1; j < route.length; j++)
      if (pairedSweep(carrier, arm, route[j - 1], route[j])) return;
    return route.slice(i).map((q) => q.slice());
  }
}

export function pickupPath(arm, carrier, mounting, blocked, pickup) {
  if (!pickup) return;
  if (carrier) return pairPickup(arm, carrier, mounting, blocked, pickup);
  if (pickup.hatchId !== arm.id) return;
  let taught;
  if (arm.base === arm.home && arm.supportEnd === 'shoulder' && arm.rig.type === 'WT')
    taught = wentian;
  if (arm.base === arm.id + ':TH_BARREL')
    taught = arm.supportEnd === 'shoulder' ? barrel : reverseBarrel;
  const goal = taught?.[mounting];
  if (!goal) return;
  const start = arm.task.angles;
  try {
    if (!arm.task.applyCoordinatedPose(goal) || arm.task.obstruction() || blocked(true)) return;
  } finally {
    arm.task.applyCoordinatedPose(start);
    blocked();
  }
  // Replan the elbow clearance from the live pose. Docked spacecraft,
  // wings and the other arm may have moved since the goal was taught.
  return armPath(arm, goal, [], start).path;
}
