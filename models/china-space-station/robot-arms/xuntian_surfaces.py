"""CSST exterior in station-local axes. The aperture faces +X (five units per metre).

Gong et al., CSST Collaboration, figure 1 (arXiv:2507.04618), the NAOC
2026 science release rendering and the two NMC exhibit photographs in the
author's reference collection constrain the two sections and asymmetry.
Blanket boundaries, fasteners and optical coating are visual reconstructions.
"""

import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from station_gltf import read_glb
from wing_joint_mesh import shell_joint


OPTICAL = "XT_asymmetric_optical_housing"
PLATFORM = "UD_FIXED_UNION_XT"


def owns_legacy(code, name):
    if code.removeprefix("module_") != "XT":
        return False
    return name in {"XT_curved_back_thermal_cover", "XT_primary_optical_reference_D10",
                    "XT_lid_static_hinge", "XT_open_aperture_lid"} or name.startswith((
        "XT_V28_COVER_", "XT_V28_SIDE_SHORT_RAIL_", "XT_V28_PLATFORM_COVER_",
        "XT_equipment_", "XT_museum_", "XT_platform_shallow_thermal_zone_",
        "XT_offset_internal_stop_", "XT_rear_disk_low_attachment_",
    ))


def shell_trees(path):
    """Only the active XT root. A previous print export has a second dormant copy."""
    doc, data = read_glb(path)
    roots = doc["scenes"][doc.get("scene", 0)]["nodes"]
    root, = (doc["nodes"][i] for i in roots if doc["nodes"][i]["name"] == "module_XT")

    def values(i, width):
        acc = doc["accessors"][i]
        view = doc["bufferViews"][acc["bufferView"]]
        dt = np.dtype({5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[acc["componentType"]])
        return np.ndarray((acc["count"], width), dt, data,
                          view.get("byteOffset", 0) + acc.get("byteOffset", 0),
                          (view.get("byteStride", dt.itemsize * width), dt.itemsize))

    trees = {}
    for i in root["children"]:
        obj = doc["nodes"][i]
        if obj["name"] not in (OPTICAL, PLATFORM):
            continue
        assert not {"translation", "rotation", "scale", "matrix"}.intersection(obj)
        verts, faces = [], []
        for primitive in doc["meshes"][obj["mesh"]]["primitives"]:
            faces.extend((values(primitive["indices"], 1).reshape(-1, 3).astype(int) + len(verts)).tolist())
            verts.extend(values(primitive["attributes"]["POSITION"], 3).tolist())
        trees[obj["name"]] = BVHTree.FromPolygons(verts, faces, all_triangles=True)
    return trees[OPTICAL], trees[PLATFORM]


def coating(name, color, metallic, roughness):
    material = bpy.data.materials.new("CSST_" + name)
    material.diffuse_color = (*color, 1)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    for key, value in [("Base Color", (*color, 1)), ("Metallic", metallic), ("Roughness", roughness)]:
        shader.inputs[key].default_value = value
    return material


def on_shell(tree, x, angle, height):
    a = math.radians(angle)
    radial = Vector((0, math.cos(a), math.sin(a)))
    hit = tree.ray_cast(Vector((x, 0, 0)) + 35 * radial, -radial, 45)[0]
    if hit is None:
        raise ValueError(f"CSST cover outside shell at X={x}, azimuth={angle}")
    return hit + radial * height


def cover(g, tree, start, end, lo, hi, material, *, height=.12, quilt=False):
    """Individual fitted cover with a turned-down hem. Gaps expose the substructure."""
    nx = max(2, math.ceil((end - start) / 1.5))
    na = max(3, math.ceil((hi - lo) / 5))
    top = []
    for i in range(nx + 1):
        u = i / nx
        x = start + (end - start) * u
        row = []
        for j in range(na + 1):
            v = j / na
            # Shallow drape, bounded on all edges by the blanket's attachment seam.
            lift = .065 * math.sin(math.pi*u) * math.sin(math.pi*v) * math.cos(1.3*i + .46*j) if quilt else 0
            row.append(g.vertex(on_shell(tree, x, lo + (hi-lo)*v, height + lift)))
        top.append(row)
    for i in range(nx):
        for j in range(na):
            g.face((top[i][j], top[i][j+1], top[i+1][j+1], top[i+1][j]), material, True)
    boundary = top[0] + [row[-1] for row in top[1:]] + top[-1][-2::-1] + [row[0] for row in top[-2:0:-1]]
    inner = []
    for ix in boundary:
        v = Vector(g.vertices[ix])
        inner.append(g.vertex(v - Vector((0, v.y, v.z)).normalized() * (height + .025)))
    for i, ix in enumerate(boundary):
        j = (i + 1) % len(boundary)
        g.face((ix, inner[i], inner[j], boundary[j]), "hem")


WING_X = 22.32


def solar_drives(part, bus):
    """Conformal low circular platform and a single ivory tongue into the native broad yoke."""
    for sign, side in [(-1, "L"), (1, "R")]:
        def back(x, z):
            hit = bus.ray_cast(Vector((x, 30 * sign, z)), Vector((0, -sign, 0)), 40)[0]
            if hit is None:
                raise ValueError("Missing CSST wing attachment surface")
            return hit.y - sign * .15

        shell_joint(part("wing_stator_" + side), WING_X, sign,
                    [(0, 1.56, 1.56, 2), (8.46, 1.56, 1.56, 2),
                     (8.66, 1.46, 1.46, 2), (8.76, 1.33, 1.33, 2)], "white",
                    back_surface=back)
        shell_joint(part("wing_rotor_" + side), WING_X, sign,
                    [(8.78, 1.17, 1.17, 2), (8.93, 1.17, 1.17, 2),
                     (9.33, 1.13, .91, 2.6), (9.98, 1.02, .69, 3.2)], "white")


def integrate_wing_drives(doc, binary):
    """Move new rotors to the existing native pitch pivots, in their correct local frame."""
    nodes = doc["nodes"]
    host = next(nodes[i] for i in doc["scenes"][doc.get("scene",0)]["nodes"] if nodes[i]["name"]=="module_XT")
    direct = {nodes[i]["name"]:nodes[i] for i in host["children"]}
    exterior = direct.get("SURFACE_XT")
    if not exterior:
        return
    for side in ("L","R"):
        pivot = direct["pitch_XT_"+side]
        name = "CSST_wing_rotor_"+side
        rotor = next((i for i in exterior["children"] if nodes[i]["name"]==name),None)
        if rotor is not None:
            exterior["children"].remove(rotor)
            pivot["children"] = [i for i in pivot["children"] if nodes[i]["name"]!=name] + [rotor]
            nodes[rotor]["translation"] = [-v for v in pivot["translation"]]


def integrate_wing_drives_blender(scene):
    for side in ("L","R"):
        rotor = scene.objects.get("CSST_wing_rotor_"+side)
        pivot = scene.objects.get("pitch_XT_"+side)
        if not rotor or not pivot:
            continue
        if rotor.parent != pivot:
            rotor.parent = pivot
            rotor.matrix_basis = Matrix.Translation(-pivot.location)


def build_surfaces(code, station_path, Geometry, empty, palette):
    if code.removeprefix("module_") != "XT":
        raise ValueError(code)
    optical, bus = shell_trees(station_path)
    collection = bpy.data.collections.new("CSST | Optical facility and platform")
    bpy.context.scene.collection.children.link(collection)
    root = empty("SURFACE_XT", collection)
    mats = {**palette,
            "blanket": coating("white_thermal_blanket", (.77, .76, .735), .12, .64),
            "panel": coating("service_panel", (.60, .63, .62), .28, .53),
            "foil": coating("aluminised_insulation", (.43, .46, .45), .60, .45),
            "hem": coating("bound_edge", (.35, .37, .36), .28, .62),
            "baffle": coating("optical_black", (.012, .014, .016), .04, .91),
            "mirror": coating("primary_coating", (.22, .27, .30), .89, .17)}

    def part(name):
        return Geometry("CSST_" + name, root, (0, 0, 0), collection, mats)

    solar_drives(part, bus)

    # Platform service wraps. The side wing bearings, dorsal antenna and the
    # rear servicing ring each have their own reserved envelope in the native hull.
    g = part("platform_service_panels")
    for x0,x1 in [(7.3, 13.92), (14.33, 19.74), (19.89, 23.82)]:
        for lo, hi in [(-155,-112),(-111,-68),(-67,-24),(24,66),(112,156)]:
            cover(g,bus,x0,x1,lo,hi,"foil" if hi < -60 else "panel",height=.115,quilt=True)
        for lo,hi in [(-23,23),(157,203)]:
            if x1 < 20:
                cover(g,bus,x0,x1,lo,hi,"blanket",height=.13)
        for lo,hi in [(67,87),(93,111)]:
            if x1 < 14 or x0 > 19:
                cover(g,bus,x0,x1,lo,hi,"blanket",height=.115)
    g.finish()

    # The four existing shoulder wells are actual recesses in the optical chassis.
    # Covers stop on either side so none of their mouths is roofed over.
    g = part("optical_thermal_blankets")
    for x0,x1 in [(26.65,28.60),(32.15,37.30),(37.43,43.20),(43.33,48.26),(48.39,53.57)]:
        for lo,hi in [(20,55.8),(56.45,89.7),(90.3,123.55),(124.2,160)]:
            cover(g,optical,x0,x1,lo,hi,"blanket",height=.20,quilt=True)
    for lo,hi in [(60,89.7),(90.3,120)]:
        cover(g,optical,28.71,32.05,lo,hi,"blanket",height=.20,quilt=True)
    g.finish()

    g = part("optical_service_bays")
    for x0,x1 in [(27.1,33.36),(33.53,40.08),(40.25,46.0),(46.17,52.55)]:
        # Low lateral equipment doors under the edge of the roof. Lower bands
        # change outline with the optical housing instead of circling the tube.
        for lo,hi in [(-19,18),(162,199)]:
            cover(g,optical,x0,x1,lo,hi,"panel" if x0 < 40 else "foil",height=.125)
            for x in (x0+.40,x1-.40):
                for angle in (lo+4,hi-4):
                    f=on_shell(optical,x,angle,.143)
                    g.cuff(f,Vector((0,f.y,f.z)).normalized(),.034,.072,"hem",8)
    for x0,x1 in [(32.25,39.46),(39.62,46.12),(46.28,52.65)]:
        for lo,hi in [(-157,-115),(-114,-66),(-65,-23)]:
            cover(g,optical,x0,x1,lo,hi,"foil",height=.14,quilt=True)
    g.finish()

    # Short raised handrails on the accessible platform-facing part of the
    # optical facility, as seen on the NMC mock-up. No rail across a service door.
    g = part("service_handrails")
    for start,end,a in [(32.9,36.5,34),(37.9,41.6,34),(33.1,36.7,146),(33.7,36.9,205)]:
        path=[on_shell(optical,x,a,h) for x,h in [(start,.12),(start+.24,.45),(end-.24,.45),(end,.12)]]
        g.polyline(path,.090,"rail")
    g.finish()

    # Internal knife-edge stops. They remain outside the 2 m clear aperture.
    g=part("stray_light_vanes")
    for x in (56.1,59.0,62.2,65.4,68.4):
        g.revolve((x,0,4),(1,0,0),[(-.065,6.25),(.065,6.25),(.014,5.53),(-.010,5.53)],
                  "baffle",64,close=True)
    g.finish()
    g=part("off_axis_primary")
    rings=[]
    # A two-metre pupil in the source assembly's five CAD units per metre.
    for r in (.32,1.25,2.50,3.75,5.00):
        rings.append([g.vertex((54.27+.21*(r/5)**2,r*math.cos(math.tau*j/64),4+r*math.sin(math.tau*j/64))) for j in range(64)])
    g.face(tuple(rings[0]),"mirror",True)
    for a,b in zip(rings,rings[1:]):
        for j in range(64):
            k=(j+1)%64
            g.face((a[j],b[j],b[k],a[k]),"mirror",True)
    g.finish()

    g=part("aperture_door")
    axis=Vector((1,0,1)).normalized()
    centre=Vector((74.14,0,-7.44))
    g.revolve(centre,axis,[(-.15,6.43),(-.075,6.57),(.045,6.57),(.12,6.44)],"blanket",72)
    g.cuff(centre+.13*axis,axis,.045,6.22,"baffle",72)
    hinge=Vector((69.73,0,-2.44))
    g.tube(hinge+Vector((0,-2.22,0)),hinge+Vector((0,2.22,0)),.16,"silver",20)
    for y in (-2.7,2.7):
        g.cuff(hinge+Vector((0,y,0)),(0,1,0),.80,.34,"panel",20)
    g.finish()
    root["reference"] = "CSST Collaboration 2025 Fig. 1; NMC mock-up; NAOC 2026-01"
    return root
