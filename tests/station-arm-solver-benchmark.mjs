import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { readArmRig } from '../src/station-arm-rig.js';
import { VIEW_UNITS_PER_METRE } from '../src/missions.js';

// Run the same targets against the working tree or an earlier algorithm directory:
// node tests/station-arm-solver-benchmark.mjs [path-to-src]
const implementation = process.argv[2]
  ? pathToFileURL(path.resolve(process.argv[2]) + path.sep)
  : new URL('../src/', import.meta.url);
const { createArmKinematics, relativeFrame, frameError } = await import(
  new URL('station-arm-kinematics.js', implementation)
);
const { combinedKinematics } = await import(new URL('station-arm-pair.js', implementation));
const { servoStep } = await import(new URL('station-arm-servo.js', implementation));
const bytes = await readFile(new URL('../assets/station.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  ''
);
scene.updateMatrixWorld(true);
const rigs = Object.fromEntries(
  ['TH', 'WT'].map((type) => [type, readArmRig(scene.getObjectByName('module_' + type), type)])
);
function arm(type, supportEnd) {
  const rig = rigs[type];
  return { rig, kin: createArmKinematics(rig), supportEnd, task: { angles: rig.poses.transit } };
}
function chain(type, reverse, combined) {
  const active = arm(type, reverse ? 'wrist' : 'shoulder'),
    carrier = combined ? arm('TH', 'shoulder') : active,
    support = new Matrix4(),
    coupler = {
      smallFromLarge: relativeFrame(
        scene.getObjectByName('CSS_COUPLER_LARGE'),
        scene.getObjectByName('CSS_COUPLER_SMALL')
      ),
    };
  const pair = combined && combinedKinematics(carrier, active, coupler, support);
  const { kin, rig, supportEnd } = active;
  const optics = reverse
    ? relativeFrame(rig.baseTip, rig.baseCamera)
    : relativeFrame(rig.tip, rig.wrist);
  const forward = pair
    ? pair.forward
    : (q) => kin.mobileWorld(q, support, supportEnd).multiply(reverse ? kin.base : kin.forward(q));
  return {
    forward,
    optical: (q) => forward(q).multiply(optics),
    columns(q, frame, weight) {
      const point = new Vector3().setFromMatrixPosition(frame);
      return pair
        ? pair.jacobian(q, point, weight, 1 / VIEW_UNITS_PER_METRE)
        : kin.jacobian(q, support, supportEnd, point, weight, 1 / VIEW_UNITS_PER_METRE);
    },
    solve: pair
      ? (goal, q) => pair.solve(goal, q, 1)
      : (goal, q) =>
          kin.solve(kin.localGoal(goal, support, supportEnd), q, { limit: 1, seeds: 12 }),
    pose: (key) => (combined ? [...carrier.rig.poses[key], ...rig.poses[key]] : rig.poses[key]),
    joints: combined ? [...carrier.rig.joints, ...rig.joints] : rig.joints,
  };
}
let salt = 0xabc78534;
function random() {
  salt = (Math.imul(salt, 1664525) + 1013904223) >>> 0;
  return salt / 4294967296;
}
function medianBatch(run) {
  run();
  const samples = [];
  let result;
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    result = run();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { ms: Number(samples[3].toFixed(2)), ...result };
}
const output = [];
for (const [type, reverse, combined] of [
  ['TH', false, false],
  ['WT', false, false],
  ['WT', true, false],
  ['WT', true, true],
]) {
  const k = chain(type, reverse, combined);
  const starts = ['transit', 'rack', 'A', 'B', 'rendezvous'].map(k.pose);
  for (let i = 0; i < 60; i++) {
    const seed = k.pose(i % 2 ? 'transit' : 'rendezvous');
    starts.push(
      k.joints.map(({ min, max }, j) =>
        Math.min(max, Math.max(min, seed[j] + (random() - 0.5) * (i < 30 ? 40 : 220)))
      )
    );
  }
  const axes = ['right', 'up', 'forward', 'pitch', 'yaw', 'roll'];
  const directions = axes.flatMap((key) => [1, -1].map((sign) => ({ [key]: sign })));
  const wrist = medianBatch(() => {
    let moved = 0;
    for (const q of starts)
      for (const input of directions)
        if (servoStep(k.optical, k.joints, q, input, 0.08, false, undefined, k.columns).moved)
          moved++;
    return { inputs: starts.length * directions.length, moved };
  });
  // Count usable commands separately from speed: an incorrect direction
  // should not score better than a safe stop. Measure the achieved twist in
  // the initial camera frame, with the solver's 0.55 m/rad angular weight.
  wrist.withinOnePercent = 0;
  let worstDrift = 0;
  for (const q of starts)
    for (const input of directions) {
      const out = servoStep(k.optical, k.joints, q, input, 0.08, false, undefined, k.columns);
      if (!out.moved) continue;
      const m = k.optical(q).invert().multiply(k.optical(out.angles));
      const r = new Quaternion().setFromRotationMatrix(m).normalize();
      const omega = new Vector3(r.x, r.y, r.z);
      omega.setLength(2 * Math.atan2(omega.length(), r.w) * 0.55);
      const twist = [
        ...new Vector3().setFromMatrixPosition(m).divideScalar(VIEW_UNITS_PER_METRE).toArray(),
        ...omega.toArray(),
      ];
      const [axis] = Object.keys(input),
        index = axes.indexOf(axis);
      const travel = input[axis] * twist[index] * (index % 3 === 2 ? -1 : 1);
      assert(travel > 0, 'A step must progress along the requested direction');
      twist[index] = 0;
      const drift = Math.hypot(...twist) / travel;
      worstDrift = Math.max(worstDrift, drift);
      if (drift <= 0.01) wrist.withinOnePercent++;
    }
  wrist.worstOffAxisPercent = +(worstDrift * 100).toFixed(3);
  if (!process.argv[2]) assert.equal(wrist.withinOnePercent, wrist.moved);
  const jobs = starts.slice(0, 5).map((q, i) => {
    const neighbor = starts[(i + 1) % 5];
    return { start: q, goal: k.forward(q.map((value, j) => value + (neighbor[j] - value) * 0.35)) };
  });
  const unreachable = k.forward(starts[0]);
  unreachable.elements[12] += 40 * VIEW_UNITS_PER_METRE;
  const targets = medianBatch(() => {
    let worstMm = 0,
      worstDegrees = 0;
    for (const { goal, start } of jobs) {
      const q = k.solve(goal, start)[0];
      assert(q, 'Authored intermediate pose must remain reachable');
      const error = frameError(k.forward(q), goal);
      worstMm = Math.max(worstMm, error.metres * 1000);
      worstDegrees = Math.max(worstDegrees, error.degrees);
    }
    assert.equal(k.solve(unreachable, starts[0]).length, 0);
    return {
      reachable: jobs.length,
      unreachable: 1,
      worstMm: +worstMm.toFixed(4),
      worstDegrees: +worstDegrees.toFixed(5),
    };
  });
  output.push({
    type,
    joints: k.joints.length,
    support: reverse ? 'wrist' : 'shoulder',
    wrist,
    targets,
  });
}
console.log(JSON.stringify(output, null, 2));
