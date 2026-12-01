import { Matrix4, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { angleDistance, frameError, jointLimitViolation } from './station-arm-kinematics.js';
import { armPath, withdraw } from './station-arm-path.js';

// Each posture parks the entire arm along the top of Tianhe, with elbow room
// and joint travel available on either side for subsequent Cartesian work.
const workPoses = {
  shoulder: [-95, -5, -65, -80, -120, 80, 0],
  wrist: [0, 10, -120, -105, 130, 15, -100],
};

// Alternative elbow branches for getting from the node-facing lower berth to
// open space. All entries are seven physical joint angles in degrees. The
// last branch passes between the laboratory and the reoriented Tianhe wing.
const shoulderPassages = [
  [[-102.496, -54.009, -70.954, -125.491, -129.899, 44.815, 114.014]],
  [
    [95.544, 51.385, 122.753, 141.33, -45.276, 41.879, -99.589],
    [80.598, 68.62, 139.513, 147.26, -41.705, 43.662, -124.42],
    [75.053, 100, 106.123, 155, -67.7, 34.929, -109.834],
    [45.888, 77.033, 6.941, 51.552, -11.836, 29.342, -77.987],
    [34.967, 64.754, -19.619, 30.722, 7.009, -9.257, -58.529],
  ],
];

const wristPassages = [
  // Reversed support, leaving a native Tianhe stow socket under the wing.
  [
    [-92.103, 22.546, 45.569, -80.798, -144.771, 22.546, -17.103],
    [-81.654, 39.262, -22.551, -127.445, -123.648, 31.533, 41.34],
    [-28.686, 20.82, -21.334, -143.624, -128.935, 80.864, 57.727],
    [10.227, 0.752, -90.712, -155, -120.318, 100, 29.817],
    [28.192, 1.359, -39.175, -120.525, -15.938, 74.253, -30.887],
    [48.597, -5.833, -22.338, -77.547, 13.329, 63.176, -23.45],
  ],
  // Reversed support, leaving Mengtian.
  [
    [-72.407, 35.973, 129.175, 136.217, -85.392, 35.973, 92.593],
    [31.198, 33.607, 116.945, 47.137, -6.324, 2.765, 143.424],
    [35.474, 36.822, 118.186, 46.195, -0.324, 3.047, 143.804],
    [22.994, 40.667, 117.266, 21.195, 20.095, 1.546, 140.626],
    [48.414, 32.306, 83.041, -32.358, 45.02, 10.938, 70.141],
  ],
];

function aboveCore(arm, baseWorld, angles) {
  const { rig, kin, supportEnd } = arm;
  if (angles.some((q, i) => q < rig.joints[i].min + 3 || q > rig.joints[i].max - 3)) return false;
  rig.group.updateWorldMatrix(true, false);
  const model = rig.group.matrixWorld.clone().invert();
  const frame = model.multiply(kin.mobileWorld(angles, baseWorld, supportEnd));
  const nodes = [kin.base, ...kin.points(angles)].map((point) =>
    new Vector3()
      .setFromMatrixPosition(point)
      .applyMatrix4(frame)
      .divideScalar(VIEW_UNITS_PER_METRE)
  );
  if (supportEnd === 'wrist') nodes.reverse();
  const [base, , , firstBoom, elbow, secondBoom, , , free] = nodes;
  // Tianhe extends aft along +X. Keep both boom axes and the free end
  // inside the simulated work corridor, measured from the zenith fixture.
  const overCore = (point) =>
    Math.abs(point.y - base.y) < 1.7 && point.x > base.x - 1.9 && point.x < base.x + 11;
  return (
    [firstBoom, elbow, secondBoom, free].every(overCore) &&
    elbow.z - base.z > 1.5 &&
    free.z - base.z > 1.5 &&
    (firstBoom.z + elbow.z) / 2 - base.z > 1 &&
    (elbow.z + secondBoom.z) / 2 - base.z > 1.5
  );
}

export function inZenithWorkspace(arm, baseWorld) {
  return arm.rig.type === 'TH' && aboveCore(arm, baseWorld, arm.task.angles);
}

function unberth(arm, face, support, start) {
  const straight = withdraw(arm, face, support, start, 0.32);
  if (straight.path) return straight;
  // At the Mengtian lower berth, the shoulder boom can graze a small core
  // fitting with a minimum-joint-motion IK solution. Bias the redundant
  // swivel while keeping the wrist on the actual axis of the old socket.
  const path = [];
  let previous = start;
  for (let step = 1; step <= 10; step++) {
    const frame = face
      .clone()
      .multiply(new Matrix4().makeTranslation(0, 0, step * 0.032 * VIEW_UNITS_PER_METRE));
    const goal = arm.kin.localGoal(frame, support, arm.supportEnd);
    const seed = previous.slice();
    seed[arm.supportEnd === 'wrist' ? 6 : 0] -= step === 1 ? 9 : 3;
    const next = arm.kin.solve(goal, seed, { limit: 1, seeds: 0, precise: true })[0];
    if (!next || angleDistance(previous, next) > 12) return straight;
    const hit = arm.task.probe(previous, next);
    if (hit) return { reason: 'obstructed', blocker: hit };
    path.push(next);
    previous = next;
  }
  return { path };
}

export function planZenith(arm, baseWorld, departureWorld) {
  const start = arm.task.angles;
  const goal = workPoses[arm.supportEnd];
  if (arm.rig.type !== 'TH' || !goal || !aboveCore(arm, baseWorld, goal))
    return { reason: 'pose-unreachable' };
  const seated =
    departureWorld &&
    frameError(arm.kin.forward(start), arm.kin.localGoal(departureWorld, baseWorld, arm.supportEnd))
      .aligned;
  if (!seated && inZenithWorkspace(arm, baseWorld)) return { path: [] };
  const initialHit = arm.task.probe(start, start);
  if (initialHit) return { reason: 'obstructed', blocker: initialHit };
  const departure = seated ? unberth(arm, departureWorld, baseWorld, start) : { path: [] };
  if (!departure.path) return departure;
  const from = departure.path.at(-1) || start;
  let blocker;
  const passages = arm.supportEnd === 'shoulder' ? shoulderPassages : wristPassages;
  const edges = new Map();
  function clear(path, initial) {
    let previous = initial;
    const checked = [];
    for (const q of path) {
      if (angleDistance(previous, q) < 0.005) continue;
      if (jointLimitViolation(arm.rig.joints, q)) return null;
      const key = previous.join(',') + '|' + q.join(',');
      if (!edges.has(key))
        edges.set(key, arm.task.probe(previous, q, 1.2) || arm.task.probe(previous, q));
      const hit = edges.get(key);
      if (hit) {
        blocker = hit;
        return null;
      }
      checked.push(q.slice());
      previous = q;
    }
    return checked;
  }
  const joins = passages
    .flatMap((passage) => passage.map((_, i) => [...passage.slice(i), goal]))
    .sort((one, two) => angleDistance(from, one[0]) - angleDistance(from, two[0]));
  for (const path of [[goal], ...joins]) {
    const checked = clear(path, from);
    if (checked) return { path: [...departure.path, ...checked] };
  }
  // A pilot may have stopped off the calibrated route or moved either elbow
  // after taking over the berth. Search the current joint space for a detour
  // to the work pose; the regular arm planner verifies every accepted edge.
  const adaptive = armPath(arm, goal, [], from);
  if (adaptive.path) return { path: [...departure.path, ...adaptive.path] };
  blocker = adaptive.blocker || blocker;
  // A nearby intermediate can be reached even when a direct search all the
  // way to the top fails. Limit the extra search to one verified clear tail.
  if (!seated) {
    for (const [entry, ...tail] of joins) {
      const remainder = clear(tail, entry);
      if (!remainder) continue;
      const approach = armPath(arm, entry, [], from);
      if (approach.path) return { path: [...departure.path, ...approach.path, ...remainder] };
      blocker = approach.blocker || blocker;
      break;
    }
  }
  return { reason: 'obstructed', blocker };
}
