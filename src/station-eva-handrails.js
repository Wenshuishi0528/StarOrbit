import {
  Box3,
  CylinderGeometry,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  TorusGeometry,
  Vector3,
} from 'three';
import { VIEW_UNITS_PER_METRE } from './missions.js';
import { nativeFrameToMetres } from './station-eva-environment.js';
import { EVA_COM } from './station-eva-rcs.js';
import { betweenEvaPoses, climbWaist, maxGripGap, tetherClear } from './station-eva-motion.js';

const range = 2.2;
const centre = (status) => EVA_COM.clone().applyQuaternion(status.quaternion).add(status.position);
const orientation = (x, y, z) =>
  new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z)).normalize();

// Print-scale rails are backed with webs. Locate the exposed crowns in
// module coordinates instead of gripping their solid backing or the lid.
// Deliberately exclude equipment handles, solar wings and moving arms.
const straight =
  /^(Attached_handrail_relief|WT_EVA_adjacent_handhold|WT_V\d+_attached_handhold_relief|MT_V\d+_attached_handrail_web|SZ_Orbital_attached_short_handle_|TZ_short_attached_handrail_)/;
function handholds(model, groups) {
  const found = [];
  const k = 1 / VIEW_UNITS_PER_METRE;
  for (const [id, group] of Object.entries(groups)) {
    const frame = nativeFrameToMetres(model, group);
    const local = new Matrix4().makeScale(k, k, k).multiply(group.matrixWorld.clone().invert());
    group.traverseVisible((mesh) => {
      const name = mesh.name,
        hoop = name === 'TH_EVA_HATCH_FLARED_GUARD_1';
      if (!mesh.isMesh || !(hoop || straight.test(name))) return;
      mesh.updateWorldMatrix(true, false);
      const matrix = local.clone().multiply(mesh.matrixWorld);
      const pos = mesh.geometry.attributes.position;
      const points = Array.from({ length: pos.count }, (_, i) =>
        new Vector3().fromBufferAttribute(pos, i).applyMatrix4(matrix)
      );
      const box = new Box3().setFromPoints(points);
      function add(p, axis, out, edge, span = 0) {
        found.push({
          id,
          name,
          span,
          edge,
          point: p.applyMatrix4(frame),
          tangent: axis.transformDirection(frame),
          normal: out.transformDirection(frame),
        });
      }
      if (hoop) {
        // Upper tier of Tianhe's flared guard. Derive the radius at
        // the crown from the actual revolved vertices. Skip the posts.
        const crown = points.find((v) => v.z >= box.max.z - 1e-5);
        const r = Math.hypot(crown.x, crown.y);
        for (const deg of [31, 84, 141, 217, 274, 328]) {
          const a = deg * MathUtils.DEG2RAD,
            x = Math.cos(a),
            y = Math.sin(a);
          add(
            new Vector3(r * x, r * y, crown.z + 0.005),
            new Vector3(-y, x, 0),
            new Vector3(0, 0, 1),
            0.02
          );
        }
        return;
      }
      const p = box.getCenter(new Vector3());
      const axis = name.startsWith('WT_EVA_') ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
      const out = new Vector3(0, p.y, p.z).projectOnPlane(axis).normalize();
      const height = Math.max(...points.map((v) => v.dot(out)));
      const lateral = out.clone().cross(axis);
      const width = Math.max(...points.map((v) => Math.abs(v.dot(lateral) - p.dot(lateral))));
      p.addScaledVector(out, height - p.dot(out) + 0.005);
      add(
        p,
        axis,
        out,
        Math.max(0, width - 0.012),
        Math.max(0, box.getSize(new Vector3()).dot(axis) / 2 - 0.085)
      );
    });
  }
  return found;
}

// Fixed final reach in the suit frame. Solve the two rigid links once,
// without translating bones or stretching the sleeve. Glove +Z follows
// the bar, with curled fingertips over its edge and thumb inward.
function reach(actor, hand) {
  const side = hand === 'L' ? 1 : -1;
  const [a, b, c] = ['SHOULDER', 'ELBOW', 'HAND'].map((key) =>
    actor.suit.getObjectByName('EVA_' + key + '_' + hand)
  );
  const shoulder = actor.suit.worldToLocal(a.getWorldPosition(new Vector3()));
  const palm = new Vector3(side * 0.212, 1.356, 0.56);
  const glove = orientation(
    new Vector3(0, side * 0.8, -side * 0.6),
    new Vector3(0, -0.6, -0.8),
    new Vector3(-side, 0, 0)
  );
  const pad = new Vector3(-side * 0.04, -0.118, 0.023);
  const rig = { a, b, c, shoulder, hand, side, glove, pad };
  return { ...solveGrip(rig, palm, glove), rig };
}
function solveGrip({ a, b, c, shoulder, hand, side, pad }, palm, glove) {
  const wrist = palm.clone().sub(pad.clone().applyQuaternion(glove));
  const delta = wrist.clone().sub(shoulder);
  const d = delta.length(),
    axis = delta.normalize();
  const l = b.position.length(),
    r = c.position.length();
  if (d >= l + r || d <= Math.abs(l - r)) return null;
  const along = (l * l - r * r + d * d) / (2 * d);
  const bend = new Vector3(side, -1, 0).projectOnPlane(axis).normalize();
  const upper = axis
    .clone()
    .multiplyScalar(along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, l * l - along * along)));
  const elbow = shoulder.clone().add(upper);
  const lower = wrist.clone().sub(elbow);
  const q1 = new Quaternion().setFromUnitVectors(b.position.clone().normalize(), upper.normalize());
  const forearm = c.position.clone().normalize();
  const q2 = new Quaternion().setFromUnitVectors(forearm, lower.normalize());
  // Put most of the axial twist into the forearm instead of rotating
  // the wrist alone. This leaves elbow, wrist and grip points invariant.
  const residual = q2.clone().invert().multiply(glove);
  const axisPart = forearm.multiplyScalar(forearm.dot(residual));
  const twist = new Quaternion(axisPart.x, axisPart.y, axisPart.z, residual.w).normalize();
  q2.multiply(new Quaternion().slerp(twist, 0.78));
  return {
    hand,
    palm,
    shoulder,
    elbow,
    wrist,
    bones: [
      [a, q1],
      [b, q1.clone().invert().multiply(q2)],
      [c, q2.clone().invert().multiply(glove)],
    ],
  };
}

// Keep the palm on the selected exposed edge as the torso moves. Use
// wrist rotation to extend reach without ever lengthening either sleeve.
function grasp(arm, pose, point) {
  const palm = point.clone().sub(pose.p).applyQuaternion(pose.q.clone().invert());
  const { rig } = arm;
  const aim = palm.clone().sub(rig.shoulder);
  if (aim.length() > 0.625 || aim.z < -0.1 || palm.x * rig.side < -0.14) return null;
  const straight = solveGrip(rig, palm, rig.glove);
  if (straight) return straight;
  // Rotate the glove only far enough to stay inside the reach sphere.
  // This keeps the elbow and wrist continuous near full extension.
  const forward = rig.pad.clone().normalize().applyQuaternion(rig.glove);
  const distance = aim.length(),
    length = rig.pad.length();
  const armLength = rig.b.position.length() + rig.c.position.length() - 0.0002;
  const limit = Math.acos(
    MathUtils.clamp(
      (distance * distance + length * length - armLength * armLength) / (2 * distance * length),
      -1,
      1
    )
  );
  const angle = forward.angleTo(aim);
  if (angle <= limit) return null;
  const glove = new Quaternion()
    .rotateTowards(new Quaternion().setFromUnitVectors(forward, aim.normalize()), angle - limit)
    .multiply(rig.glove);
  return solveGrip(rig, palm, glove);
}

function armClear(contact, arm, sweep) {
  const project = (v) => v.clone().applyQuaternion(contact.q).add(contact.p);
  const elbow = project(arm.elbow),
    wrist = project(arm.wrist);
  return !(sweep(project(arm.shoulder), elbow, 0.101) || sweep(elbow, wrist, 0.078));
}

function transferClear(a, b, clear, sweep) {
  // Between adjacent grips a short restraint stays clipped to the
  // previous bar. Require a nearby real support at both ends.
  if (a.point.distanceTo(b.point) > maxGripGap || !clear(a, b, b.passage)) return false;
  const n = Math.max(2, Math.ceil(a.q.angleTo(b.q) / 0.18), Math.ceil(a.p.distanceTo(b.p) / 0.16));
  for (let i = 0; i <= n; i++) {
    const pose = betweenEvaPoses(a, b, i / n);
    if (!tetherClear(pose, a, b.passage, sweep)) return false;
  }
  return true;
}

export function createHandrails(actor, model, groups, site) {
  const bars = handholds(model, groups);
  const arms = { L: reach(actor, 'L'), R: reach(actor, 'R') };
  let climbSweep;
  function planClimb(status, contact, foot, clear, sweep) {
    climbSweep = sweep;
    const hatch = status.mode === 'holding';
    if (!foot || (hatch ? !site : status.mode !== 'on-rail' || !contact)) return null;
    const initial = { p: status.position.clone(), q: status.quaternion.clone() };
    const goal = {
      p: new Vector3().setFromMatrixPosition(foot),
      q: new Quaternion().setFromRotationMatrix(foot).normalize(),
      passage: 'foot',
    };
    const targets = [],
      steps = [];
    for (const rail of bars) {
      for (const sign of [1, -1]) {
        const z = rail.normal.clone().negate(),
          x = rail.tangent.clone().multiplyScalar(sign);
        const y = z.clone().cross(x);
        for (const offset of rail.span ? [-rail.span, 0, rail.span] : [0]) {
          const point = rail.point.clone().addScaledVector(y, rail.edge).addScaledVector(x, offset);
          for (const arm of Object.values(arms)) {
            const hold = { ...rail, point, hand: arm.hand };
            const grip = grasp(arm, goal, point);
            if (grip && armClear(goal, grip, sweep)) targets.push({ ...hold, ...goal });
            const q = orientation(x, y, z);
            steps.push({ ...hold, q, p: point.clone().sub(arm.palm.clone().applyQuaternion(q)) });
          }
        }
      }
    }
    if (!targets.length || !clear(goal, goal, 'foot')) return null;
    // Search from real handholds, including the two supports held in
    // the hatch. Only the upright withdrawal can use the hatch opening.
    const queue = [];
    if (hatch) {
      const frame = nativeFrameToMetres(model, site.module, site.pose);
      for (const side of [-1, 1]) {
        const point = new Vector3(
          side * (site.type === 'TH' ? 0.666 : 0.55),
          site.type === 'TH' ? 0.374 : 0.24,
          0
        ).applyMatrix4(frame);
        const source = { ...initial, point, hand: side > 0 ? 'L' : 'R', hatch: true };
        for (const height of [0.55, 0.72, 0.9]) {
          const exposed = {
            ...source,
            p: new Vector3(0, height, 0).applyMatrix4(frame),
            passage: 'hatch',
          };
          if (transferClear(source, exposed, clear, sweep)) queue.push([source, exposed]);
        }
      }
    } else queue.push([{ ...contact, ...initial }]);
    const used = new Set();
    steps.sort(
      (a, b) =>
        a.p.distanceTo(goal.p) +
        0.3 * a.q.angleTo(goal.q) -
        b.p.distanceTo(goal.p) -
        0.3 * b.q.angleTo(goal.q)
    );
    for (const path of queue) {
      const here = path.at(-1);
      // After leaving the throat, take a real exterior grip before
      // putting feet into the catches.
      if (!here.hatch)
        for (const target of targets) {
          if (transferClear(here, target, clear, sweep)) return [...path, target];
        }
      for (const node of steps) {
        if (used.has(node) || node.point.distanceTo(here.point) > maxGripGap) continue;
        if (!armClear(node, arms[node.hand], sweep) || !transferClear(here, node, clear, sweep))
          continue;
        used.add(node);
        queue.push([...path, node]);
      }
    }
    return null;
  }
  const mark = new Group();
  const material = new MeshBasicMaterial({ color: 0x43ffdf, toneMapped: false });
  mark.name = 'EVA_RAIL_TARGET';
  const ring = new Mesh(new TorusGeometry(0.145, 0.008, 8, 40), material);
  const line = new Mesh(new CylinderGeometry(0.016, 0.016, 0.21, 12), material);
  line.rotation.z = Math.PI / 2;
  mark.add(ring, line);
  mark.visible = false;
  actor.metres.add(mark);
  const tether = new Mesh(
    new CylinderGeometry(0.007, 0.007, 1, 10),
    new MeshBasicMaterial({ color: 0xe6903a })
  );
  tether.name = 'EVA_CLIMB_TETHER';
  tether.visible = false;
  actor.metres.add(tether);
  const saved = new Map();
  const extension = { L: 0, R: 0 };
  let last = null;
  function restore() {
    for (const [node, rotation] of saved) node.quaternion.copy(rotation);
    saved.clear();
  }
  function find(status, railClear, sweep) {
    if (status.mode !== 'free' || status.departing) return null;
    const com = centre(status),
      now = performance.now();
    if (
      last &&
      last.clear === railClear &&
      now - last.at < 180 &&
      com.distanceToSquared(last.com) < 0.01 &&
      status.quaternion.angleTo(last.q) < 0.13 &&
      (!last.contact || com.distanceTo(last.contact.point) <= range)
    ) {
      if (last.contact) last.contact.distance = com.distanceTo(last.contact.point);
      return last.contact;
    }
    last = { com, q: status.quaternion, at: now, clear: railClear, contact: null };
    const candidates = [];
    for (const rail of bars) {
      const { tangent, normal, span } = rail;
      const delta = com.clone().sub(rail.point);
      if (delta.dot(normal) < -0.05) continue;
      const crown = rail.point
        .clone()
        .addScaledVector(tangent, MathUtils.clamp(delta.dot(tangent), -span, span));
      if (com.distanceTo(crown) > range + rail.edge) continue;
      for (const sign of [1, -1]) {
        const x = tangent.clone().multiplyScalar(sign),
          z = normal.clone().negate();
        // The thumb touches the crown while the longer curled fingers
        // pass over its exposed edge, clear of the printed support web.
        const y = z.clone().cross(x),
          point = crown.clone().addScaledVector(y, rail.edge);
        const distance = com.distanceTo(point);
        if (distance > range) continue;
        const q = orientation(x, y, z);
        for (const { palm, hand } of Object.values(arms)) {
          const p = point.clone().sub(palm.clone().applyQuaternion(q));
          const gap = com.distanceTo(EVA_COM.clone().applyQuaternion(q).add(p));
          const score = gap + 0.23 * q.angleTo(status.quaternion);
          candidates.push({ ...rail, point, hand, p, q, distance, score });
        }
      }
    }
    candidates.sort((a, b) => a.score - b.score);
    for (const c of candidates) {
      if (armClear(c, arms[c.hand], sweep) && railClear(c)) {
        last.contact = c;
        return c;
      }
    }
    return null;
  }
  function pose(status, contact, dt = 1 / 60) {
    tether.visible = !!status.climb;
    if (status.climb) {
      mark.visible = false;
      extension.L = extension.R = 0;
      climbPose(status);
      return;
    }
    const closing = status.mode === 'grabbing',
      held = status.mode === 'on-rail';
    mark.visible = !!contact && (closing || status.mode === 'free');
    if (contact) contact.distance = centre(status).distanceTo(contact.point);
    if (mark.visible) {
      mark.position.copy(contact.point).addScaledVector(contact.normal, 0.035);
      mark.quaternion.copy(contact.q);
    }
    const active = (closing || held) && contact;
    for (const { hand, bones } of Object.values(arms)) {
      if (active && contact.hand === hand) {
        const error = status.position.distanceTo(contact.p) + status.quaternion.angleTo(contact.q);
        extension[hand] = held ? 1 : Math.max(0, 1 - error / 0.4);
      } else extension[hand] = Math.max(0, extension[hand] - dt / 0.2);
      if (!extension[hand]) continue;
      const t = MathUtils.smoothstep(extension[hand], 0, 1);
      for (const [node, goal] of bones) {
        saved.set(node, node.quaternion.clone());
        node.quaternion.slerp(goal, t);
      }
    }
  }
  function climbPose({ position: p, quaternion: q, climb: { from, to, t } }) {
    const pose = { p, q },
      belt = climbWaist(pose, from);
    tether.position.lerpVectors(belt, from.point, 0.5);
    tether.scale.y = belt.distanceTo(from.point);
    tether.quaternion.setFromUnitVectors(
      new Vector3(0, 1, 0),
      from.point.clone().sub(belt).normalize()
    );
    const solve = (arm, point) => {
      const grip = grasp(arm, pose, point);
      return grip && armClear(pose, grip, climbSweep) ? grip : null;
    };
    const next = solve(arms[to.hand], to.point);
    const blend = next ? MathUtils.smoothstep(t, 0.35, 0.85) : 0;
    for (const arm of Object.values(arms)) {
      // Leave one hand on the restraint between widely spaced holds.
      // Slide the palm down the line as the bar leaves arm's reach.
      const holding = from.hand === arm.hand,
        incoming = to.hand === arm.hand;
      if (!holding && !incoming) continue;
      let grip = holding && solve(arm, from.point);
      if (holding && !grip) {
        const shoulder = arm.shoulder.clone().applyQuaternion(q).add(p);
        const line = belt.clone().sub(from.point);
        const offset = from.point.clone().sub(shoulder);
        // Intersect the restraint with the shoulder's reach sphere.
        const dot = offset.dot(line),
          len = line.lengthSq();
        const disc = dot * dot - len * (offset.lengthSq() - 0.59 ** 2);
        if (disc >= 0 && len > 1e-8) {
          const u = MathUtils.clamp((-dot - Math.sqrt(disc)) / len, 0, 1);
          grip = solve(arm, from.point.clone().addScaledVector(line, u));
        }
      }
      for (let i = 0; i < arm.bones.length; i++) {
        const [node] = arm.bones[i];
        saved.set(node, node.quaternion.clone());
        if (grip) node.quaternion.slerp(grip.bones[i][1], incoming ? 1 : 1 - blend);
        if (incoming && next) node.quaternion.slerp(next.bones[i][1], blend);
      }
    }
  }
  return {
    find,
    planClimb,
    pose,
    restore,
    dispose() {
      restore();
      tether.removeFromParent();
      tether.geometry.dispose();
      tether.material.dispose();
      mark.removeFromParent();
      ring.geometry.dispose();
      line.geometry.dispose();
      material.dispose();
    },
  };
}
