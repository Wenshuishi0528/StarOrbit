"""Inlay Mengtian's national flag in the original working-bay cover triangles."""
import math

import bpy
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

from exterior_source import Source
from lab_wings import original_material
from station_gltf import write_glb


PANEL = "MT_Working_white_cover_1_1"
OLD_MARKING = "CSS_MT_FLAG_HULL_MARKING"
INLAY = "nationalFlagInlay"
NORMAL = np.array((0., -.892, .452))
NORMAL /= np.linalg.norm(NORMAL)
UP = np.array((0., NORMAL[2], -NORMAL[1]))


def outlines():
    # The hoist, original 480 x 320 mm footprint and five stars retain the
    # registration of the existing photographed marking in module space.
    loops = [[(0., 0.), (30., 0.), (30., 20.), (0., 20.)]]
    for x, y, r in ((5, 15, 3), (10, 18, 1), (12, 16, 1), (12, 13, 1), (10, 11, 1)):
        first = math.pi/2 if r == 3 else math.atan2(15-y, 5-x)
        star = []
        for k in range(10):
            a = first + k*math.pi/5
            radius = r if k % 2 == 0 else r*.381966
            star.append((x+radius*math.cos(a), y+radius*math.sin(a)))
        loops.append(star)
    return [[((x-15)*.080, (y-10)*.080) for x, y in loop] for loop in loops]


def split_triangle(uv, boundaries):
    # CDT retains both the paint outlines and the original triangle boundary.
    # Each returned corner can therefore be lifted back to its own flight panel
    # facet with its original position and interpolated shading normal.
    points, paths = [], []
    for loop in (uv, *boundaries):
        paths.append(list(range(len(points), len(points)+len(loop))))
        points.extend(Vector(p) for p in loop)
    verts, _, faces, _, _, regions = delaunay_2d_cdt(points, [], paths, 0, 1e-6)
    inv = np.linalg.inv(np.vstack((uv.T, np.ones(3))))
    bary = [inv @ (p.x, p.y, 1.) for p in verts]
    for face, inside in zip(faces, regions):
        if 0 in inside:
            color = "flagYellow" if any(i > 1 for i in inside) else "flagRed" if 1 in inside else None
            yield [bary[i] for i in face], color


def build(station_path, parent, collection, palette):
    source = Source(station_path)
    node_id, world = source.named["MT", PANEL]
    node = source.nodes[node_id]
    host = source.named["MT", "module_MT"][1].inverted_safe() @ world
    to_module = np.array(host)
    already_painted = node.get("extras", {}).get("surfaceMarking") == INLAY
    paths = outlines()
    coords, normals, tris, slots = [], [], [], []
    materials, index = [], {}

    def corner(position, normal):
        # The constrained cuts on opposite sides of an existing edge must
        # share the same point. Keep hard shading splits from the source.
        key = tuple(np.round(position, 6)), tuple(np.round(normal, 6))
        if key not in index:
            index[key] = len(coords)
            coords.append(position)
            normals.append(normal)
        return index[key]

    def face(indices, mat):
        if mat not in materials:
            materials.append(mat)
        tris.append(indices)
        slots.append(materials.index(mat))

    for primitive in source.doc["meshes"][node["mesh"]]["primitives"]:
        pos = source.acc(primitive["attributes"]["POSITION"]).astype(float)
        nrm = source.acc(primitive["attributes"]["NORMAL"]).astype(float)
        native = original_material(source.doc["materials"][primitive["material"]])
        points = pos @ to_module[:3, :3].T + to_module[:3, 3]
        uv = np.column_stack((points[:, 0]-21.05, points @ UP))
        for ids in source.acc(primitive["indices"]).reshape(-1, 3):
            flat = uv[ids]
            outer = ((flat[:, 0].min() < 1.2 and flat[:, 0].max() > -1.2)
                     and (flat[:, 1].min() < .8 and flat[:, 1].max() > -.8))
            if not already_painted and outer:
                a, b, c = points[ids]
                normal = np.cross(b-a, c-a)
                outer = normal @ NORMAL > .85*np.linalg.norm(normal)
            if already_painted or not outer:
                face(tuple(corner(pos[i], nrm[i]) for i in ids), native)
                continue
            for weights, ink in split_triangle(flat, paths):
                triangle = []
                for w in weights:
                    normal = w @ nrm[ids]
                    triangle.append(corner(w @ pos[ids], normal / np.linalg.norm(normal)))
                face(tuple(triangle), palette[ink] if ink else native)
    mesh = bpy.data.meshes.new(PANEL)
    mesh.from_pydata(coords, [], tris)
    for mat in materials:
        mesh.materials.append(mat)
    mesh.polygons.foreach_set("material_index", np.asarray(slots, dtype=np.int32))
    mesh.polygons.foreach_set("use_smooth", np.ones(len(tris), dtype=bool))
    mesh.normals_split_custom_set_from_vertices(normals)
    mesh.update()
    obj = bpy.data.objects.new(PANEL, mesh)
    collection.objects.link(obj)
    obj.parent = parent
    obj.matrix_basis = host
    obj["surfaceMarking"] = INLAY


def preserve_export(station_path, exported_path):
    # Blender reorders vertices by material and quantizes its split normals on
    # each import. Reuse an unchanged painted panel's exact source attributes.
    seed = Source(station_path)

    def painted(source):
        node = next((n for n in source.nodes if n.get("name") == PANEL), None)
        if node and node.get("extras", {}).get("surfaceMarking") == INLAY:
            return source.doc["meshes"][node["mesh"]]["primitives"]
        return None

    original = painted(seed)
    if not original:
        return
    exported = Source(exported_path)
    updated = painted(exported)
    if not updated or len(original) != len(updated):
        return

    def faces(source, primitive):
        ids = source.acc(primitive["indices"]).reshape(-1, 3)
        p = source.acc(primitive["attributes"]["POSITION"])[ids]
        # Compare oriented triangles irrespective of index or face order.
        first = np.lexsort((p[:,:,2],p[:,:,1],p[:,:,0]), axis=1)[:,0]
        corners = ids[np.arange(len(ids))[:,None],(first[:,None]+np.arange(3))%3]
        p = source.acc(primitive["attributes"]["POSITION"])[corners].reshape(-1,9)
        order = np.lexsort(p.T[::-1])
        return p[order], source.acc(primitive["attributes"]["NORMAL"])[corners[order]]

    copies = []
    for a,b in zip(original,updated):
        if (set(a["attributes"]) != {"POSITION","NORMAL"} or set(a["attributes"]) != set(b["attributes"])
                or seed.doc["materials"][a["material"]]["name"] != exported.doc["materials"][b["material"]]["name"]):
            return
        pa,na = faces(seed,a)
        pb,nb = faces(exported,b)
        if not np.array_equal(pa,pb) or not np.allclose(na,nb,rtol=0,atol=.0004):
            return
        for ai,bi in zip((a["indices"],*a["attributes"].values()),
                         (b["indices"],*(b["attributes"][key] for key in a["attributes"]))):
            old = seed.doc["accessors"][ai]
            new = exported.doc["accessors"][bi]
            view = exported.doc["bufferViews"][new["bufferView"]]
            raw = seed.acc(ai)
            if (any(old[k] != new[k] for k in ("count","type","componentType"))
                    or new.get("byteOffset",0) or view["byteLength"] != raw.nbytes):
                return
            copies.append((old,new,view.get("byteOffset",0),raw.tobytes()))
    binary = bytearray(exported.buffer)
    for old,new,start,raw in copies:
        binary[start:start+len(raw)] = raw
        for key in ("min","max"):
            if key in old:
                new[key] = old[key]
    write_glb(exported.doc,binary,exported_path)
