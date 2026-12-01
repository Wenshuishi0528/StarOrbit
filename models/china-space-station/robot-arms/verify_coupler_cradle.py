"""Verify the complete axial transfer between the removable coupler and its rack.

    blender -b Station-Arms.blend --python-exit-code 1 -P verify_coupler_cradle.py

Optional arguments after `--`: --travel-mm 240 --output results.json.
"""
import argparse
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def mesh_parts(root, frame):
    parts = []
    for obj in root.children_recursive:
        if obj.type != "MESH":
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        matrix = np.asarray(frame @ obj.matrix_world, dtype=np.float64)
        local = np.array([tuple(v.co) for v in mesh.vertices], dtype=np.float64)
        world = local @ matrix[:3, :3].T + matrix[:3, 3]
        indices = np.array([tuple(p.vertices) for p in mesh.loop_triangles], dtype=np.int32)
        parts.append((obj.name, world, indices))
    return parts


def swept_triangles(p, q, travel):
    """Intersect time intervals on the separating axes of one vs N triangles.

    Every projection of a translating triangle is affine in the displacement.
    A common overlap interval on all axes is a continuous surface intersection.
    Plane/edge normals also handle coplanar triangles.
    """
    edge_p = np.roll(p, -1, axis=0) - p
    edge_q = np.roll(q, -1, axis=1) - q
    normal_p = np.cross(edge_p[0], edge_p[1])
    normal_q = np.cross(edge_q[:, 0], edge_q[:, 1])
    count = len(q)
    axes = np.concatenate((
        np.broadcast_to(normal_p, (count, 1, 3)), normal_q[:, None, :],
        np.cross(edge_p[None, :, None, :], edge_q[:, None, :, :]).reshape(count, 9, 3),
        np.broadcast_to(np.cross(normal_p, edge_p), (count, 3, 3)),
        np.cross(normal_q[:, None, :], edge_q),
    ), axis=1)
    norms = np.linalg.norm(axes, axis=2)
    axes /= np.maximum(norms[:, :, None], 1e-16)
    a = np.einsum("njk,ik->nji", axes, p)
    b = np.einsum("njk,nik->nji", axes, q)
    lo = b.min(axis=2) - a.max(axis=2) - 1e-7
    hi = b.max(axis=2) - a.min(axis=2) + 1e-7
    speed = axes[:, :, 2]
    moving = np.abs(speed) > 1e-11
    fixed_separation = ((lo > 0) | (hi < 0)) & ~moving & (norms > 1e-14)
    safe_speed = np.where(moving, speed, 1)
    enter = np.where(moving, np.minimum(lo/safe_speed, hi/safe_speed), -np.inf)
    leave = np.where(moving, np.maximum(lo/safe_speed, hi/safe_speed), np.inf)
    first = np.maximum(0, enter.max(axis=1))
    last = np.minimum(travel, leave.min(axis=1))
    return (~fixed_separation.any(axis=1)) & (first <= last)


def inspect(travel_mm):
    dock = bpy.data.objects["CSS_COUPLER_DOCK"]
    coupler = bpy.data.objects["CSS_COUPLER"]
    frame = dock.matrix_world.inverted_safe()
    scale_mm = 1000 * bpy.data.objects["ARM_TH"]["unitMetres"]
    travel = travel_mm / scale_mm
    moving = mesh_parts(coupler, frame)
    fixed = mesh_parts(dock, frame)
    assert moving and fixed, "Coupler or holder geometry is missing"
    candidate_count = 0
    nearest, crossings = (float("inf"), "", ""), []
    for fixed_name, fixed_xyz, fixed_indices in fixed:
        q = fixed_xyz[fixed_indices]
        qlo, qhi = q.min(axis=1), q.max(axis=1)
        fixed_tree = BVHTree.FromPolygons(fixed_xyz, fixed_indices, all_triangles=True)
        for name, xyz, indices in moving:
            tree = BVHTree.FromPolygons(xyz, indices, all_triangles=True)
            distance = min(
                min(fixed_tree.find_nearest(Vector(v))[3] for v in xyz),
                min(tree.find_nearest(Vector(v))[3] for v in fixed_xyz))
            nearest = min(nearest, (distance * scale_mm, name, fixed_name))
            hits = 0
            for tri in xyz[indices]:
                low, high = tri.min(axis=0), tri.max(axis=0)
                high[2] += travel
                near = np.all((qlo <= high+1e-7) & (qhi >= low-1e-7), axis=1)
                if not near.any():
                    continue
                candidate_count += int(near.sum())
                hits += int(swept_triangles(tri, q[near], travel).sum())
            if hits:
                crossings.append({"moving": name, "fixed": fixed_name, "triangle_pairs": hits})
    return {
        "travel_mm": travel_mm, "direction": "CSS_COUPLER_DOCK +Z; reverse for insertion",
        "continuous_sweep": True, "tested_moving_meshes": len(moving),
        "all_triangle_pairs": sum(len(t) for _,_,t in moving) * sum(len(t) for _,_,t in fixed),
        "candidate_triangle_pairs": candidate_count,
        "closest_seated_vertex_to_face_gap_mm": round(nearest[0], 5),
        "closest_moving_mesh": nearest[1], "closest_fixed_mesh": nearest[2],
        "intersections": crossings,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--travel-mm", type=float, default=240)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if args.travel_mm <= 0:
        parser.error("travel must be positive")
    report = inspect(args.travel_mm)
    result = json.dumps(report, ensure_ascii=False, indent=2)
    print(result)
    if args.output:
        args.output.write_text(result+"\n", encoding="utf-8")
    if report["intersections"]:
        raise RuntimeError("Moving and fixed hardware intersect along the insertion path")
