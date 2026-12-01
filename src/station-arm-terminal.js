import { MathUtils, Quaternion, Vector3 } from 'three';

const Z = new Vector3(0, 0, 1);
const sampleNames = ['SNARE_25', 'SNARE_50', 'SNARE_75', 'SNARED'];

// Sampled cable shapes keep the fixed and rotating ends on their respective
// rings. Crossfade adjacent Blender keys, which are all relative to Basis.
function setCable(mesh, fraction) {
  const step = fraction * sampleNames.length;
  for (let i = 0; i < sampleNames.length; i++) {
    const key = mesh.morphTargetDictionary[sampleNames[i]];
    mesh.morphTargetInfluences[key] = Math.max(0, 1 - Math.abs(step - (i + 1)));
  }
}

export function terminalPhases(value) {
  // Display timing for the three operations; the load moves with the captured
  // pin during draw-in and the four structural locks engage after seating.
  return {
    snare: MathUtils.smoothstep(value, 0, 0.43),
    draw: MathUtils.smoothstep(value, 0.43, 0.76),
    lock: MathUtils.smoothstep(value, 0.76, 1),
  };
}

export function bindTianheTerminal(root, base = false) {
  const prefix = base ? 'ARM_TH_BASE_' : 'ARM_TH_';
  const source = root.getObjectByName('ARM_TH_ADAPTER');
  const carriage = root.getObjectByName(prefix + 'DRAW');
  if (!source?.getObjectByName('ARM_TH_ADAPTER_TARGET') || !carriage) return null;
  const twistRing = root.getObjectByName(prefix + 'SNARE_RING');
  const rings = [1, 2, 3].map((index) => root.getObjectByName(prefix + 'GRIP_' + index));
  const wires = [];
  for (const ring of rings) {
    const meshes = [];
    ring?.traverse((node) => {
      if (
        node.morphTargetDictionary &&
        sampleNames.every((name) => name in node.morphTargetDictionary)
      )
        meshes.push(node);
    });
    if (!meshes.length) return null;
    wires.push(...meshes);
  }
  const locks = [1, 2, 3, 4].map((i) => root.getObjectByName(prefix + 'LOCK_' + i));
  if (!twistRing || locks.some((item) => !Array.isArray(item?.userData.closure))) return null;
  const actuators = locks.map((node) => ({
    node,
    origin: Array.isArray(node.userData.restPosition)
      ? new Vector3(...node.userData.restPosition)
      : node.position
          .clone()
          .addScaledVector(
            new Vector3(...node.userData.closure),
            -(node.userData.restClosure || 0)
          ),
    travel: new Vector3(...node.userData.closure),
  }));
  const hinges = locks
    .flatMap((lock) =>
      ['LEFT', 'RIGHT'].map((side) => lock.getObjectByName(lock.name + '_' + side))
    )
    .filter(Boolean);
  if (
    hinges.length &&
    (hinges.length !== 8 ||
      hinges.some(
        (node) =>
          !Array.isArray(node.userData.axis) ||
          node.userData.axis.length !== 3 ||
          !node.userData.axis.every(Number.isFinite) ||
          !Number.isFinite(node.userData.spreadDeg)
      ))
  )
    return null;
  const rollers = hinges.map((node) => ({
    node,
    rest: node.quaternion.clone(),
    axis: new Vector3(...node.userData.axis).normalize(),
    radians: MathUtils.degToRad(node.userData.spreadDeg),
  }));
  const origin = Array.isArray(carriage.userData.restPosition)
      ? new Vector3(...carriage.userData.restPosition)
      : carriage.position
          .clone()
          .addScaledVector(Z, -(carriage.userData.restClosure || 0) * carriage.userData.drawTravel),
    rest = twistRing.quaternion.clone(),
    rotation = new Quaternion();
  const stroke = carriage.userData.drawTravel;
  const angle = MathUtils.degToRad(twistRing.userData.twistDeg);
  if (twistRing.userData.restClosure)
    rest.multiply(new Quaternion().setFromAxisAngle(Z, -angle * twistRing.userData.restClosure));
  for (const roller of rollers)
    if (roller.node.userData.restClosure)
      roller.rest.multiply(
        new Quaternion().setFromAxisAngle(
          roller.axis,
          -roller.radians * roller.node.userData.restClosure
        )
      );
  if (!Number.isFinite(stroke) || stroke <= 0 || !Number.isFinite(angle)) return null;
  return {
    source,
    stroke,
    carriage,
    twistRing,
    wires,
    locks,
    rollers,
    apply({ snare, draw, lock }) {
      for (const wire of wires) setCable(wire, snare);
      twistRing.quaternion.copy(rest).multiply(rotation.setFromAxisAngle(Z, angle * snare));
      carriage.position.copy(origin).addScaledVector(Z, stroke * draw);
      // Each roller pair enters its matching slot before the hinged links
      // spread against the two internal shoulders. Reverse the same sequence
      // to stow the rollers before withdrawing the carriers.
      const advance = rollers.length ? MathUtils.smoothstep(lock, 0, 0.62) : lock;
      const spread = MathUtils.smoothstep(lock, 0.62, 1);
      for (const item of actuators)
        item.node.position.copy(item.origin).addScaledVector(item.travel, advance);
      for (const roller of rollers)
        roller.node.quaternion
          .copy(roller.rest)
          .multiply(rotation.setFromAxisAngle(roller.axis, roller.radians * spread));
    },
  };
}
