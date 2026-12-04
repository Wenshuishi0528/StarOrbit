import { Box3, MathUtils } from 'three';
import { meshBoundsTree } from './mesh-bounds-tree.js';
import { collisionEnvelope } from './station-arm-rig.js';
import { wrap } from './orbit.js';

export const wingDelta = (from, to) => wrap(to - from);

export function createArmWingDrive(groups, drive) {
  const byGroup = new WeakMap();
  function wing(id, side) {
    const group = groups[id];
    if (!group || (side !== 'left' && side !== 'right')) return null;
    if (!byGroup.has(group)) {
      const wings = {};
      for (const [key, suffix] of [
        ['left', 'L'],
        ['right', 'R'],
      ]) {
        const joint = group.getObjectByName('pitch_TH_' + suffix);
        if (joint)
          wings[key] = { joint, bearing: group.getObjectByName('TH_BETA_fixed_' + suffix) };
      }
      byGroup.set(group, wings);
    }
    return byGroup.get(group)[side];
  }
  function pose(joint, radians) {
    joint.rotation.y = radians;
    joint.updateWorldMatrix(true, true);
  }
  function preview(id, degrees, inspect, side = 'left') {
    const part = wing(id, side);
    if (!part || !Number.isFinite(degrees)) return null;
    const before = part.joint.rotation.y;
    try {
      pose(part.joint, MathUtils.degToRad(degrees));
      return inspect();
    } finally {
      pose(part.joint, before);
    }
  }
  function scan(id, from, delta, arms, side) {
    const part = wing(id, side);
    if (!part || !Number.isFinite(from) || !Number.isFinite(delta)) return null;
    const { joint, bearing } = part;
    joint.updateWorldMatrix(true, true);
    const moving = (part.envelope ??= collisionEnvelope(joint));
    if (!moving.parts.length) return null;
    if (!part.swept) {
      // The two Tianhe wings rotate independently around their local Y axes.
      // Bound an entire revolution so a mid-sweep visitor remains a candidate.
      const inverse = joint.matrixWorld.clone().invert(),
        local = new Box3();
      for (const mesh of moving.parts) {
        const relative = inverse.clone().multiply(mesh.matrixWorld);
        local.union(mesh.geometry.boundingBox.clone().applyMatrix4(relative));
      }
      const radius = Math.hypot(
        Math.max(-local.min.x, local.max.x),
        Math.max(-local.min.z, local.max.z)
      );
      local.min.x = local.min.z = -radius;
      local.max.x = local.max.z = radius;
      part.swept = local;
      part.step = Math.min(0.35, MathUtils.radToDeg(0.12 / Math.max(0.12, radius)));
    }
    const bounds = part.swept.clone().applyMatrix4(joint.matrixWorld);
    const active = [...arms.values()],
      ignored = new Set([joint, bearing]),
      nearby = [];
    for (const arm of active) if (arm.rig?.mobile) ignored.add(arm.rig.mobile);
    function visit(node) {
      if (!node.visible || node.userData.solarDisplay || ignored.has(node)) return;
      if (node.isMesh) {
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const box = node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld);
        if (bounds.intersectsBox(box)) nearby.push({ mesh: node, box });
      }
      for (const child of node.children) visit(child);
    }
    for (const group of Object.values(groups)) {
      if (!group.visible) continue;
      group.updateWorldMatrix(true, true);
      visit(group);
    }
    // Use the rig's collision links, including everything it is carrying.
    const armBounds = bounds.clone().expandByScalar(0.5);
    const nearbyArms = active.filter(
      ({ task }) =>
        !task.collisionLinks ||
        task.collisionLinks().some((link) => {
          link.updateWorld();
          return armBounds.intersectsBox(link.world);
        })
    );
    if (!nearby.length && !nearbyArms.length) return null;
    const steps = Math.max(1, Math.ceil(Math.abs(delta) / part.step));
    const before = joint.rotation.y;
    try {
      for (let i = 0; i <= steps; i++) {
        pose(joint, MathUtils.degToRad(from + (delta * i) / steps));
        moving.updateWorld();
        const clear = from + (delta * Math.max(0, i - 1)) / steps;
        for (const arm of nearbyArms) {
          const hit = arm.task.obstruction(false, moving.parts);
          if (hit) return { hit: arm.rig?.mobile || hit, clear };
        }
        for (const { mesh, box } of nearby) {
          if (!moving.world.intersectsBox(box)) continue;
          meshBoundsTree(mesh.geometry);
          if (moving.intersects(mesh, box)) return { hit: mesh, clear };
        }
      }
      return null;
    } finally {
      pose(joint, before);
    }
  }
  function stepToward(id, side, from, target, budget, arms, route) {
    const delta = wingDelta(from, target);
    if (Math.abs(delta) < 1e-7 || !(budget > 0)) return { angle: from };
    const part = wing(id, side);
    if (!part) return { angle: from };
    // Keep the chosen sense of rotation while going around an obstruction.
    // As soon as the target passes behind the wing, use its new shorter arc.
    const opposite = delta - Math.sign(delta) * 360;
    let distance = delta;
    if (route.direction === Math.sign(opposite) && Math.abs(wingDelta(route.target, target)) < 45)
      distance = opposite;
    else route.direction = 0;
    const step = (d) => Math.sign(d) * Math.min(Math.abs(d), budget);
    const direct = scan(id, from, step(distance), arms, side);
    if (!direct) return { angle: wrap(from + step(distance)) };
    // A nearby arm can obstruct only one arc. Test the complete alternative
    // before committing to it. Always recheck the next step against live geometry.
    const now = performance.now();
    if (now >= (route.retryAt ?? 0) || Math.abs(wingDelta(route.target ?? target, target)) > 2) {
      route.retryAt = now + 700;
      route.target = target;
      const other = distance === delta ? opposite : delta;
      if (!scan(id, target, 0, arms, side) && !scan(id, from, other, arms, side)) {
        route.direction = Math.sign(other);
        return { angle: wrap(from + step(other)) };
      }
    }
    return { angle: wrap(direct.clear), hit: direct.hit };
  }
  return {
    available: (id, side = 'left') => !!wing(id, side),
    read(id, side = 'left') {
      const part = wing(id, side);
      return part ? MathUtils.radToDeg(part.joint.rotation.y) : null;
    },
    preview,
    sweep: (id, from, to, arms, side = 'left') =>
      scan(id, from, wingDelta(from, to), arms, side)?.hit || null,
    stepToward,
    set(id, degrees, side = 'left') {
      const part = wing(id, side);
      if (!part || (degrees !== null && !Number.isFinite(degrees))) return false;
      if (drive) return drive(id, degrees, side) !== false;
      if (degrees !== null) pose(part.joint, MathUtils.degToRad(degrees));
      return true;
    },
  };
}
