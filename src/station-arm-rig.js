import { Box3, Group, Line3, MathUtils, Matrix4, Quaternion, Ray, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { disposeHardware } from './station-arm-hardware.js';
import { createTrainingCourse } from './station-arm-course.js';
import { jointLimitViolation, relativeFrame } from './station-arm-kinematics.js';
import { bindTianheTerminal, terminalPhases } from './station-arm-terminal.js';
import { meshBoundsTree } from './mesh-bounds-tree.js';
import { armPath, ARM_SWEEP_DEGREES } from './station-arm-path.js';

const { clamp, degToRad, radToDeg } = MathUtils;
const targets = ['rack', 'A', 'B'];
const zero = () => Array(7).fill(0);
const poseArray = (v) => Array.isArray(v) && v.length === 7 && v.every(Number.isFinite);
const maxDelta = (a, b) => Math.max(...a.map((n, i) => Math.abs(n - b[i])));
const qDelta = new Quaternion(),
  globalAxis = new Vector3(0, 0, 1);

export function deploymentPoses(rig) {
  const { transit, rendezvous } = rig.poses;
  const poses = [transit];
  // A symmetric elbow fold keeps Wentian clear of Tianhe's tracking wings.
  // The end moves 1.42 m out along the berth normal; wrist roll presents the
  // foot restraint sideways, leaving room for the astronaut's helmet and pack.
  if (rig.type === 'WT') poses.push([0, 0, -20, 40, -20, 0, 90]);
  if (poseArray(rendezvous)) poses.push(transit.map((q, i) => q * 0.65 + rendezvous[i] * 0.35));
  return poses;
}

export function readArmRig(group, type) {
  if (!['TH', 'WT'].includes(type)) return null;
  const prefix = 'ARM_' + type;
  const root = group.getObjectByName(prefix);
  if (!root) return null;
  const nodes = Array.from({ length: 7 }, (_, i) => root.getObjectByName(prefix + '_J' + (i + 1)));
  const tip = root.getObjectByName(prefix + '_TIP'),
    wrist = root.getObjectByName(prefix + '_WRIST_CAMERA');
  const poses = root.userData.taskPoses;
  if (
    !tip ||
    !wrist ||
    nodes.some((node) => !node || !Array.isArray(node.userData.axis)) ||
    ![...targets, 'transit'].every((key) => poseArray(poses?.[key]))
  )
    return null;
  const joints = nodes.map((node) => ({
    node,
    rest: node.quaternion.clone(),
    axis: new Vector3(...node.userData.axis).normalize(),
    min: node.userData.minDeg,
    max: node.userData.maxDeg,
  }));
  const grips = [1, 2, 3]
    .map((i) => root.getObjectByName(prefix + '_GRIP_' + i))
    .filter((node) => Array.isArray(node?.userData.closure))
    .map((node) => ({
      node,
      origin: Array.isArray(node.userData.restPosition)
        ? new Vector3(...node.userData.restPosition)
        : node.position.clone(),
      shift: new Vector3(...node.userData.closure),
    }));
  const terminal = type === 'TH' ? bindTianheTerminal(root) : null;
  let mobile = root.getObjectByName(prefix + '_MOBILE');
  if (!mobile) {
    mobile = new Group();
    mobile.name = prefix + '_MOBILE';
    for (const child of [...root.children])
      if (
        child === nodes[0] ||
        child.name.includes('_BASE_') ||
        child.name === prefix + '_shoulder_terminal'
      )
        mobile.add(child);
    root.add(mobile);
  }
  let baseTip = root.getObjectByName(prefix + '_BASE_TIP');
  if (!baseTip) {
    baseTip = new Group();
    baseTip.name = prefix + '_BASE_TIP';
    baseTip.position.z = terminal?.source.position.z ?? 0.36;
    mobile.add(baseTip);
  }
  const baseCamera = root.getObjectByName(prefix + '_BASE_CAMERA') || wrist;
  const passive = root.getObjectByName(prefix + '_ADAPTER');
  return {
    type,
    root,
    mobile,
    nativeMobile: relativeFrame(root, mobile),
    baseTip,
    baseCamera,
    tip,
    wrist,
    joints,
    grips,
    poses,
    group,
    terminal,
    passive,
  };
}

export function putArmPose(rig, angles) {
  rig.joints.forEach(({ node, rest, axis, min, max }, i) => {
    node.quaternion
      .copy(rest)
      .multiply(qDelta.setFromAxisAngle(axis, degToRad(clamp(angles[i], min, max))));
  });
  rig.place?.(angles);
  rig.root.updateWorldMatrix(true, true);
  rig.follow?.();
}

const obstacleSites = new WeakMap(),
  obstacleBoxes = new WeakMap();
function obstacleBox(mesh) {
  let old = obstacleBoxes.get(mesh);
  if (!old) {
    old = { matrix: new Matrix4(), box: new Box3(), fresh: true };
    obstacleBoxes.set(mesh, old);
  }
  if (old.fresh || !old.matrix.equals(mesh.matrixWorld)) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    old.matrix.copy(mesh.matrixWorld);
    old.box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    old.fresh = false;
  }
  return old.box;
}
// Include visible pressure shells, external equipment, docks, spacecraft and
// rotating panels. Both articulated arms are checked against one another
// separately, as is the coupler when carried by either arm.
export function stationObstacles(groups, wingRigs) {
  const colliders = new Set();
  for (const [id, module] of Object.entries(groups)) {
    if (id === 'freeXT' || !module.visible) continue;
    function visit(node, site) {
      if (!node.visible || /^ARM_(TH|WT)_MOBILE$|^StationArm|^CSS_COUPLER$/.test(node.name)) return;
      // v1.78 and earlier embedded the active parts directly under the arm.
      if (/^ARM_(TH|WT)$/.test(node.name) && !node.getObjectByName(node.name + '_MOBILE')) return;
      if (node.userData.stationWorksite || /^ARM_(TH|WT)_HOME_(BASE|PARK)$/.test(node.name))
        site = node;
      if (node.isMesh && !node.userData.solarDisplay) {
        meshBoundsTree(node.geometry);
        colliders.add(node);
        if (site) obstacleSites.set(node, site);
      }
      for (const child of node.children) visit(child, site);
    }
    visit(module, null);
    for (const wing of [wingRigs[id]?.left, wingRigs[id]?.right])
      wing?.traverse((mesh) => {
        if (mesh.isMesh && !mesh.userData.solarDisplay) colliders.add(mesh);
      });
  }
  return [...colliders];
}

const inv = new Matrix4(),
  segment = new Line3(),
  broad = new Box3(),
  lengthRay = new Ray(),
  hit = new Vector3(),
  direction = new Vector3();
function nearShell(mesh, a, b, radius) {
  const g = mesh.geometry;
  if (!g.boundsTree) return false;
  inv.copy(mesh.matrixWorld).invert();
  segment.start.copy(a).applyMatrix4(inv);
  segment.end.copy(b).applyMatrix4(inv);
  const r = radius * inv.getMaxScaleOnAxis();
  broad.makeEmpty().expandByPoint(segment.start).expandByPoint(segment.end).expandByScalar(r);
  if (g.boundingBox && !broad.intersectsBox(g.boundingBox)) return false;
  direction.subVectors(segment.end, segment.start);
  const lengthSq = direction.lengthSq();
  lengthRay.set(segment.start, direction.normalize());
  return g.boundsTree.shapecast({
    intersectsBounds: (box) => box.intersectsBox(broad),
    intersectsTriangle: (tri) =>
      (!!lengthRay.intersectTriangle(tri.a, tri.b, tri.c, false, hit) &&
        hit.distanceToSquared(segment.start) <= lengthSq) ||
      tri.closestPointToSegment(segment) <= r,
  });
}

// Both the capture drum and the flared passive adapter extend well past the
// wrist centerline. First check their world bounds, then their actual meshes.
const triangleBounds = new Box3(),
  otherTriangleBounds = new Box3();
const triangleContact = {
  intersectsTriangles(one, two) {
    // A pair of BVH leaves still contains many non-overlapping triangles.
    // Their boxes are in the same local frame. Keep a round-off margin for
    // the exact test at edges and coplanar faces.
    return (
      triangleBounds
        .setFromPoints(one.points)
        .expandByScalar(1e-10)
        .intersectsBox(otherTriangleBounds.setFromPoints(two.points)) && one.intersectsTriangle(two)
    );
  },
};
export function collisionEnvelope(object, stopAt) {
  const parts = [],
    bounds = new Box3(),
    partBounds = new Box3(),
    world = new Box3();
  const inverse = new Matrix4(),
    transform = new Matrix4(),
    localBounds = new Box3();
  const contacts = new WeakMap();
  function visit(part) {
    if (part.userData.solarDisplay || (part !== object && stopAt?.has(part))) return;
    if (part.isMesh && !part.morphTargetInfluences) {
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
      meshBoundsTree(part.geometry);
      parts.push(part);
    }
    for (const child of part.children) visit(child);
  }
  visit(object);
  function measure() {
    object.updateWorldMatrix(true, true);
    inverse.copy(object.matrixWorld).invert();
    bounds.makeEmpty();
    for (const part of parts) {
      transform.multiplyMatrices(inverse, part.matrixWorld);
      bounds.union(partBounds.copy(part.geometry.boundingBox).applyMatrix4(transform));
    }
  }
  measure();
  return {
    measure,
    object,
    parts,
    world,
    updateWorld() {
      world.copy(bounds).applyMatrix4(object.matrixWorld);
    },
    intersects(mesh, obstacleBounds) {
      if (!world.intersectsBox(obstacleBounds)) return false;
      inverse.copy(mesh.matrixWorld).invert();
      let previous = contacts.get(mesh);
      if (!previous) {
        previous = new WeakMap();
        contacts.set(mesh, previous);
      }
      for (const part of parts) {
        partBounds.copy(part.geometry.boundingBox).applyMatrix4(part.matrixWorld);
        if (!partBounds.intersectsBox(obstacleBounds)) continue;
        transform.multiplyMatrices(inverse, part.matrixWorld);
        let record = previous.get(part);
        if (
          !record ||
          transform.elements.some((n, i) => Math.abs(n - record.matrix.elements[i]) > 1e-8)
        ) {
          record ??= { matrix: new Matrix4() };
          record.matrix.copy(transform);
          const tree = mesh.geometry.boundsTree;
          // A hollow shell may fill the world AABB and still be well away
          // from the tool. Its surface has to enter the part's oriented box
          // before it can meet any of the triangles inside it.
          localBounds.copy(part.geometry.boundingBox).expandByScalar(1e-8);
          record.hit =
            tree.intersectsBox(localBounds, transform) &&
            tree.bvhcast(part.geometry.boundsTree, transform, triangleContact);
          previous.set(part, record);
        }
        if (record.hit) return true;
      }
      return false;
    },
  };
}

export function createArmExercise(rig, saved, colliders) {
  const { root, tip, type, terminal } = rig;
  const fold = poseArray(root.userData.foldAnglesDeg) ? root.userData.foldAnglesDeg : zero();
  let angles = zero(),
    payloadAt = 'rack',
    destination = 'A',
    pan = 0,
    tilt = 20,
    transfer = null;
  if (saved?.type === type) {
    if (poseArray(saved.angles)) {
      // Before v1.85 the Wentian display zero included two additional folded
      // joint angles. Keep the physical pose of a working wrist or payload.
      const oldFold = poseArray(saved.foldAnglesDeg)
        ? saved.foldAnglesDeg
        : type === 'WT'
          ? [0, -11, 0, 0, 0, -47, 0]
          : zero();
      const stowed =
        saved.angles.every((n) => Math.abs(n) < 1e-6) &&
        saved.payloadAt !== 'held' &&
        !saved.transfer;
      if (!stowed)
        angles = saved.angles.map((n, i) =>
          clamp(n + oldFold[i] - fold[i], rig.joints[i].min, rig.joints[i].max)
        );
    }
    if (['rack', 'held', 'A', 'B'].includes(saved.payloadAt)) payloadAt = saved.payloadAt;
    if (saved.destination === 'B') destination = 'B';
    if (Number.isFinite(saved.pan)) pan = clamp(saved.pan, -120, 120);
    if (Number.isFinite(saved.tilt)) tilt = clamp(saved.tilt, -45, 75);
    const pending = saved.transfer;
    if (
      pending?.from === payloadAt &&
      ((pending.to === 'held' && targets.includes(pending.from)) ||
        (pending.from === 'held' && ['A', 'B'].includes(pending.to))) &&
      Number.isFinite(pending.progress) &&
      pending.progress >= 0 &&
      pending.progress < 1
    )
      transfer = { from: pending.from, to: pending.to, progress: pending.progress };
  }
  let course = null,
    teaching = false,
    servicing = false,
    cargo = null;
  const obstacleBounds = new Box3();
  const points = rig.joints.map(() => new Vector3()).concat(new Vector3());
  const jointsSet = new Set([...rig.joints.map((j) => j.node), tip]);
  function buildCourse() {
    if (course) return;
    course = createTrainingCourse(rig, (mesh, frame) => {
      obstacleSites.set(mesh, frame);
      meshBoundsTree(mesh.geometry);
    });
    cargo = collisionEnvelope(course.payload.object);
  }
  function displayCourse(show, service) {
    teaching = show;
    servicing = service;
    if (teaching || servicing) buildCourse();
    if (!course) return;
    course.setVisible(teaching);
    if (!teaching && !servicing) {
      if (course.payload.object.parent === tip) course.payload.object.removeFromParent();
      return;
    }
    attach();
    if (heldByCamera()) applyTerminal();
  }
  const movingLinks = rig.joints.map(({ node }) => collisionEnvelope(node, jointsSet));
  if (rig.mobile !== root) movingLinks.push(collisionEnvelope(rig.mobile, jointsSet));
  const chainLinks =
    rig.mobile !== root ? [movingLinks.at(-1), ...movingLinks.slice(0, -1)] : movingLinks;
  const nonNeighbours = [];
  for (let i = 0; i < chainLinks.length; i++)
    for (let j = i + 3; j < chainLinks.length; j++)
      nonNeighbours.push([chainLinks[i], chainLinks[j]]);
  function contactBetween(first, second) {
    if (!first.world.intersectsBox(second.world)) return null;
    for (const part of second.parts) {
      obstacleBounds.copy(part.geometry.boundingBox).applyMatrix4(part.matrixWorld);
      if (first.intersects(part, obstacleBounds)) return part;
    }
    return null;
  }
  const armBounds = new Box3();
  let externalLoad = null;
  const tipQ = new Quaternion(),
    targetQ = new Quaternion(),
    tipP = new Vector3(),
    targetP = new Vector3();
  let blockedMesh = null;
  const relative = new Matrix4(),
    soft = new Matrix4(),
    socketRotation = new Quaternion(),
    socketScale = new Vector3(),
    identity = new Quaternion();
  function attach() {
    if (!course || (!teaching && !servicing)) return;
    const { fixtures, payload } = course;
    const parent = payloadAt === 'held' ? course.tool() : fixtures[payloadAt];
    parent.add(payload.object);
    payload.object.position.set(0, 0, payloadAt === 'held' ? 0 : -(terminal?.stroke || 0));
    payload.object.quaternion.identity();
    payload.point(pan, tilt);
    payload.object.updateWorldMatrix(true, true);
    cargo?.measure();
    for (const part of cargo.parts) {
      if (payloadAt === 'held') obstacleSites.delete(part);
      else obstacleSites.set(part, fixtures[payloadAt]);
    }
  }
  function furniture() {
    if (!course || (!teaching && !servicing)) return [];
    return payloadAt === 'held' ? course.parts : [...course.parts, ...cargo.parts];
  }
  const targetKey = () => (payloadAt === 'held' ? destination : payloadAt);
  function applyTerminal() {
    const closing = transfer?.to === 'held';
    const amount = transfer
      ? closing
        ? transfer.progress
        : 1 - transfer.progress
      : Number(payloadAt === 'held');
    if (!terminal) {
      // Wentian seats on three matching pins. The camera stays supported
      // until all three jaws have completed their radial and axial stroke.
      for (const g of rig.grips) g.node.position.copy(g.origin).addScaledVector(g.shift, amount);
      rig.mobile.updateWorldMatrix(true, true);
      return;
    }
    const phase = terminalPhases(amount);
    terminal.apply(phase);
    if (!transfer || !course || (!teaching && !servicing)) return;
    const { fixtures, payload } = course;
    const site = fixtures[closing ? transfer.from : transfer.to];
    // The payload stays in its cradle while the three cables take up slack.
    // Draw the captured shaft along with the carriage; reverse the cycle
    // onto the selected mounting seat before opening the capture cables.
    const object = payload.object;
    if (phase.draw === 0) {
      if (object.parent !== site) site.add(object);
      object.position.set(0, 0, -terminal.stroke);
      object.quaternion.identity();
    } else {
      const tool = course.tool();
      if (object.parent !== tool) tool.add(object);
      tip.updateWorldMatrix(true, false);
      site.updateWorldMatrix(true, false);
      soft.makeTranslation(0, 0, -terminal.stroke).premultiply(site.matrixWorld);
      relative.copy(tip.matrixWorld).invert().multiply(soft);
      relative.decompose(object.position, socketRotation, socketScale);
      object.position.multiplyScalar(1 - phase.draw);
      object.quaternion.copy(socketRotation).slerp(identity, phase.draw);
    }
    object.updateWorldMatrix(true, true);
  }
  function metrics() {
    const station = course?.fixtures[targetKey()];
    if (!station || (!teaching && !servicing))
      return { metres: Infinity, degrees: Infinity, aligned: false, seated: false };
    const metres =
      tip.getWorldPosition(tipP).distanceTo(station.getWorldPosition(targetP)) /
      VIEW_UNITS_PER_METRE;
    const degrees = radToDeg(
      tip.getWorldQuaternion(tipQ).angleTo(station.getWorldQuaternion(targetQ))
    );
    const aligned = metres <= 0.08 && degrees <= 7;
    // The action is available in the assisted alignment window. Before the
    // displayed cables tighten, their intended contact must be on the shaft.
    const seated = metres <= 0.001 && degrees <= 0.15;
    return { metres, degrees, aligned, seated };
  }
  function capture() {
    if (
      transfer ||
      (!teaching && !servicing) ||
      rig.cameraOwnsWrist?.() === false ||
      !metrics().seated
    )
      return false;
    const to = payloadAt === 'held' ? destination : 'held';
    transfer = { from: payloadAt, to, progress: 0 };
    applyTerminal();
    return true;
  }
  function updateGrip(dt) {
    // Older saves can contain a manual grip stroke without a queued program.
    // Once started, the stroke also finishes with the training hardware hidden.
    if (!transfer || !Number.isFinite(dt) || dt <= 0) return false;
    transfer.progress = Math.min(1, transfer.progress + dt / (terminal ? 1.45 : 0.65));
    applyTerminal();
    if (transfer.progress < 1) return false;
    payloadAt = transfer.to;
    transfer = null;
    attach();
    return true;
  }
  function obstruction(withOthers = true, movingObstacles = null) {
    if (servicing && !teaching) course?.sync();
    rig.joints.forEach(({ node }, i) => points[i].setFromMatrixPosition(node.matrixWorld));
    points[7].setFromMatrixPosition(tip.matrixWorld);
    const radius = VIEW_UNITS_PER_METRE * (type === 'TH' ? 0.1 : 0.055);
    armBounds.makeEmpty();
    for (const link of movingLinks) {
      link.updateWorld();
      armBounds.union(link.world);
    }
    if (!movingObstacles)
      for (const [one, two] of nonNeighbours) {
        const hit = contactBetween(one, two);
        if (hit) return hit;
      }
    externalLoad?.updateWorld();
    if (carrying()) cargo.updateWorld();
    if (externalLoad) armBounds.union(externalLoad.world);
    if (carrying()) armBounds.union(cargo.world);
    armBounds.expandByScalar(radius);
    const mating = new Map();
    function pairedEnd(site, object) {
      if (!site) return false;
      const end = object === rig.mobile ? rig.baseTip : object === rig.joints[6].node ? tip : null;
      if (!end) return false;
      const fam = site.userData.interfaceFamily || (/_TH_/.test(site.name) ? 'large' : 'small');
      if (fam !== (type === 'TH' ? 'large' : 'small')) return false;
      let set = mating.get(site);
      if (!set) {
        set = new Map();
        mating.set(site, set);
      }
      if (!set.has(end))
        set.set(
          end,
          end.getWorldPosition(tipP).distanceTo(site.getWorldPosition(targetP)) <
            0.38 * VIEW_UNITS_PER_METRE &&
            end.getWorldQuaternion(tipQ).angleTo(site.getWorldQuaternion(targetQ)) < degToRad(12)
        );
      return set.get(end);
    }
    const hardware = rig.exerciseHardware?.() || furniture();
    for (const mesh of movingObstacles || colliders.concat(hardware)) {
      const site = obstacleSites.get(mesh);
      if (mesh.geometry.boundsTree) {
        obstacleBounds.copy(obstacleBox(mesh));
        if (!armBounds.intersectsBox(obstacleBounds)) continue;
        if (
          movingLinks.some(
            (link) =>
              link.world.intersectsBox(obstacleBounds) &&
              !pairedEnd(site, link.object) &&
              link.intersects(mesh, obstacleBounds)
          ) ||
          externalLoad?.intersects(mesh, obstacleBounds) ||
          (carrying() &&
            !pairedEnd(site, rig.joints[6].node) &&
            cargo.intersects(mesh, obstacleBounds))
        )
          return mesh;
      }
      if (site) continue;
      for (let i = 2; i < 7; i++) {
        if (nearShell(mesh, points[i], points[i + 1], radius)) return mesh;
      }
    }
    return (withOthers && rig.extraObstruction?.()) || null;
  }
  // Sweep large slider jumps too. A thin solar panel must not be crossed
  // merely because two consecutive pointer events supplied distant angles.
  function move(next, checkRider) {
    if (transfer || rig.canMove?.() === false) return false;
    const from = angles,
      to = next.map((v, i) => clamp(v, rig.joints[i].min, rig.joints[i].max));
    const steps = Math.max(1, Math.ceil(maxDelta(from, to) / ARM_SWEEP_DEGREES));
    blockedMesh = null;
    for (let step = 1; step <= steps; step++) {
      const at = from.map((n, i) => n + ((to[i] - n) * step) / steps);
      putArmPose(rig, at);
      blockedMesh = obstruction() || checkRider?.(step, steps) || null;
      if (blockedMesh) {
        if (checkRider) angles = from;
        putArmPose(rig, angles);
        if (!checkRider) rig.recordManualMove?.(from, angles);
        return false;
      }
      angles = at;
    }
    rig.recordManualMove?.(from, angles);
    return true;
  }
  // Test complete routes against today's actual wing positions before starting.
  // The optional clearance waypoint unfolds the small arm along its narrow bay.
  function plan(goal, tolerance = 0.01) {
    if (transfer) return null;
    const start = angles,
      clear = rig.poses.clear,
      transit = rig.poses.transit;
    if (maxDelta(start, goal) < tolerance) return [];
    const home = maxDelta(goal, zero()) < 0.01;
    const departing = maxDelta(start, zero()) < maxDelta(start, transit);
    const routes = [[transit, goal], [goal]];
    if (poseArray(clear)) {
      if (home) routes.unshift([transit, clear, goal], [clear, goal]);
      else if (departing) routes.unshift([clear, transit, goal]);
      else routes.splice(1, 0, [clear, transit, goal]);
    }
    if (maxDelta(start, goal) <= 14) routes.unshift([goal]);
    for (const route of routes) {
      const path = route.filter((at, i) => maxDelta(i ? route[i - 1] : start, at) > tolerance);
      let prior = start;
      const clearPath = path.every((q) => {
        blockedMesh = probe(prior, q);
        prior = q;
        return !blockedMesh;
      });
      if (clearPath) return path;
    }
    const arm = { rig, task: { probe, angles: start } };
    if (type === 'WT' && departing) {
      // After the 14 cm axial unberthing stroke the camera rack lies across
      // the Tianhe wing. Find a safe elbow path into the bay before crossing.
      for (const via of deploymentPoses(rig)) {
        if (maxDelta(via, goal) < tolerance) continue;
        const first = armPath(arm, via, [], start);
        if (!first.path) continue;
        const last = armPath(arm, goal, [], via);
        if (last.path) {
          blockedMesh = null;
          return [...first.path, ...last.path];
        }
      }
    }
    // The stowed solar wing can divide the workspace between two otherwise
    // reachable camera seats. Verify alternate intermediate joint positions.
    const detour = armPath(arm, goal, [], start);
    blockedMesh = detour.blocker || null;
    return detour.path || null;
  }
  function probe(from, to, stepSize = ARM_SWEEP_DEGREES) {
    const limit = jointLimitViolation(rig.joints, from) || jointLimitViolation(rig.joints, to);
    if (limit) return limit.node;
    const steps = Math.max(1, Math.ceil(maxDelta(from, to) / stepSize));
    let collision = null;
    for (let i = 1; i <= steps && !collision; i++) {
      putArmPose(
        rig,
        from.map((v, j) => v + (to[j] - v) * (i / steps))
      );
      collision = obstruction();
    }
    putArmPose(rig, angles);
    return collision;
  }
  function reset() {
    transfer = null;
    payloadAt = 'rack';
    destination = 'A';
    pan = 0;
    tilt = 20;
    blockedMesh = null;
    attach();
    if (rig.cameraOwnsWrist?.() !== false) applyTerminal();
  }
  function heldByCamera() {
    return payloadAt === 'held' || !!transfer;
  }
  function carrying() {
    return !!cargo && (teaching || servicing) && payloadAt === 'held';
  }
  putArmPose(rig, angles);
  if (heldByCamera()) applyTerminal();
  return {
    rig,
    get fixtures() {
      return course?.fixtures || {};
    },
    get payload() {
      return course?.payload || null;
    },
    get teaching() {
      return teaching;
    },
    setTraining(value) {
      displayCourse(!!value, servicing);
    },
    setServicing(value) {
      if (servicing !== !!value) displayCourse(teaching, !!value);
    },
    opticalTarget() {
      return !teaching
        ? null
        : payloadAt === 'held'
          ? course.targets[destination]
          : course.payload.target;
    },
    get kit() {
      return course?.kit || null;
    },
    get framePoints() {
      return course?.framePoints || [];
    },
    metrics,
    capture,
    move,
    plan,
    probe,
    obstruction,
    furniture,
    applyCoordinatedPose(q) {
      if (jointLimitViolation(rig.joints, q)) return false;
      angles = q.slice();
      putArmPose(rig, angles);
      return true;
    },
    setExternalLoad(object) {
      externalLoad = object ? collisionEnvelope(object) : null;
    },
    collisionLinks() {
      return externalLoad
        ? [...movingLinks, externalLoad]
        : carrying()
          ? [...movingLinks, cargo]
          : movingLinks;
    },
    hitsArm(other, allowContact) {
      const theirs = other.collisionLinks();
      for (const link of theirs) link.updateWorld();
      for (const first of this.collisionLinks()) {
        first.updateWorld();
        for (const second of theirs) {
          if (
            !first.world.intersectsBox(second.world) ||
            allowContact?.(first.object, second.object)
          )
            continue;
          const hit = contactBetween(first, second);
          if (hit) return hit;
        }
      }
      return null;
    },
    reset,
    recoverPayload() {
      // A save without a valid physical support cannot retain a load in
      // space. Preserve installed fixtures and the camera's commanded aim.
      if (payloadAt === 'held')
        payloadAt = transfer?.to === 'A' || transfer?.to === 'B' ? transfer.to : 'rack';
      transfer = null;
      attach();
    },
    updateGrip,
    get transfer() {
      return transfer && { ...transfer };
    },
    get transferPhase() {
      if (!transfer) return '';
      const closing = transfer.to === 'held',
        value = closing ? transfer.progress : 1 - transfer.progress;
      if (!terminal) return closing ? '正在锁紧接口。' : '正在释放接口。';
      if (value < 0.43) return closing ? '绳索捕获' : '释放捕获索';
      if (value < 0.76) return closing ? '牵引适配器' : '送回安装座';
      return closing ? '机械锁紧' : '解除机械锁紧';
    },
    targetKey,
    setObstacles(value) {
      colliders = value;
    },
    get angles() {
      return angles;
    },
    get payloadAt() {
      return payloadAt;
    },
    get destination() {
      return destination;
    },
    get blockedBy() {
      return blockedMesh?.name || blockedMesh?.uuid || null;
    },
    get blockedMesh() {
      return blockedMesh;
    },
    get pan() {
      return pan;
    },
    get tilt() {
      return tilt;
    },
    setDestination(value) {
      if (!transfer && (value === 'A' || value === 'B')) destination = value;
    },
    point(p, t) {
      pan = clamp(p, -120, 120);
      tilt = clamp(t, -45, 75);
      course?.payload.point(pan, tilt);
      cargo?.measure();
    },
    snapshot() {
      return {
        type,
        angles: [...angles],
        foldAnglesDeg: [...fold],
        payloadAt,
        destination,
        pan,
        tilt,
        ...(transfer ? { transfer: { ...transfer } } : {}),
      };
    },
    dispose() {
      if (course) {
        disposeHardware(course.payload.object);
        disposeHardware(course.kit);
        course = null;
        cargo = null;
      }
    },
  };
}

export function indicateJoint(ring, joint, type) {
  joint.node.getWorldPosition(ring.position);
  joint.node.getWorldQuaternion(ring.quaternion);
  ring.quaternion.multiply(qDelta.setFromUnitVectors(globalAxis, joint.axis));
  ring.scale.setScalar(VIEW_UNITS_PER_METRE * (type === 'TH' ? 0.36 : 0.23));
}
