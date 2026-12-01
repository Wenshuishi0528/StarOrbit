"""Low-profile drive covers and original inboard yokes for Shenzhou and Tianzhou."""

import bpy
import numpy as np
from mathutils import Matrix

from wing_joint_mesh import shell_joint
import tianzhou_wing


# Profiles use the V28 millimetre drawing coordinate system. The cargo vehicle's
# wide inner backing contracts to a shallow oblong housing; Shenzhou's is round.
MODELS = {
    "SZ": {
        "x": 32.829151,
        "fixed": [(5.94, 1.39, 1.36, 2), (6.46, 1.39, 1.36, 2),
                  (6.73, 1.27, 1.25, 2), (6.85, 1.14, 1.14, 2)],
        "moving": [(6.87, 1.02, 1.02, 2), (7.04, 1.02, 1.02, 2),
                   (7.38, .99, .88, 2.6), (7.82, .96, .79, 3.4)],
        "yoke": (6.55, 10.46, 1.00, .20, .12),
    },
    "TZ": {
        "x": 43.25,
        "fixed": [(6.62, 1.67, 1.40, 3.2), (7.06, 1.66, 1.40, 3.2),
                  (7.32, 1.53, 1.32, 2.7), (7.44, 1.37, 1.25, 2.3)],
        "moving": [(7.46, 1.18, 1.18, 2), (7.63, 1.18, 1.18, 2),
                   (7.99, 1.13, .98, 2.8), (8.60, 1.13, .82, 3.4)],
    },
}


def owns_legacy(code, name):
    # Previous generated rotors sit below the native pitch node on incremental rebuilds.
    code = code.removeprefix("module_")
    return name in {code + "_wing_rotor_" + s for s in ("L", "R")} or (
        code == "TZ" and name in ("TZ_SOLAR_WING_1", "TZ_SOLAR_WING_-1"))


def build_surfaces(code, station_path, Geometry, empty, palette):
    code = code.removeprefix("module_")
    spec = MODELS[code]
    collection = bpy.data.collections.new(code + " | Wing drives")
    bpy.context.scene.collection.children.link(collection)
    root = empty("SURFACE_" + code, collection)
    if code == "TZ":
        palette = tianzhou_wing.wing_materials(station_path, palette)
    for side, sign in [("L", -1), ("R", 1)]:
        if code == "TZ":
            tianzhou_wing.build_wing(Geometry, root, collection, palette, sign)
        for kind, profile in [("stator", "fixed"), ("rotor", "moving")]:
            g = Geometry(f"{code}_wing_{kind}_{side}", root, (0, 0, 0), collection, palette)
            shell_joint(g, spec["x"], sign, spec[profile], "white")
    return root


def fit_yoke(points, spec, normals=None):
    """Narrow and seat the old inboard section. Beyond the first wing frame it stays exact."""
    low, high, advance, narrow, flatten = spec["yoke"]
    y = np.abs(points[:, 1])
    if y.min() > low + .3:
        return False
    active = y < high
    p = points[active].copy()
    sign = np.sign(p[:, 1])
    u = np.clip((high - np.abs(p[:, 1])) / (high - low), 0, 1)
    weight = u * u * (3 - 2 * u)
    sx, sz = 1 - narrow * weight, 1 - flatten * weight
    dx = p[:, 0] - spec["x"]
    if normals is not None:
        derivative = -6 * u * (1 - u) * sign / (high - low)
        n = normals[active].copy()
        n[:, 0] /= sx
        n[:, 2] /= sz
        n[:, 1] = (n[:, 1] + derivative * (narrow * dx * n[:, 0] + flatten * p[:, 2] * n[:, 2])) / (
            1 + advance * sign * derivative)
        normals[active] = n / np.maximum(np.linalg.norm(n, axis=1)[:, None], 1e-12)
    p[:, 0] = spec["x"] + dx * sx
    p[:, 1] += sign * advance * weight
    p[:, 2] *= sz
    points[active] = p
    return True


def integrate_wing_drives(doc, binary):
    nodes = doc["nodes"]
    roots = {nodes[i]["name"]: nodes[i] for i in doc["scenes"][doc.get("scene", 0)]["nodes"]}

    def vec3(index):
        a = doc["accessors"][index]
        v = doc["bufferViews"][a["bufferView"]]
        return np.ndarray((a["count"], 3), "<f4", binary,
                          v.get("byteOffset", 0) + a.get("byteOffset", 0), (v.get("byteStride", 12), 4))

    for code, spec in MODELS.items():
        children = {nodes[i]["name"]: nodes[i] for i in roots["module_" + code]["children"]}
        exterior = children.get("SURFACE_" + code)
        if exterior is None:
            continue
        for side, sign in [("L", -1), ("R", 1)]:
            pivot = children[f"pitch_{code}_{side}"]
            wing_name = f"{code}_SOLAR_WING_{sign}"
            authored = {f"{code}_wing_rotor_{side}"}
            if code == "TZ":
                authored.add(wing_name)
            for child in tuple(exterior["children"]):
                if nodes[child]["name"] in authored:
                    exterior["children"].remove(child)
                    pivot["children"].append(child)
                    nodes[child]["translation"] = [-x for x in pivot["translation"]]
            if code == "TZ":
                continue
            wing = next(nodes[i] for i in pivot["children"] if nodes[i]["name"] == wing_name)
            for prim in doc["meshes"][wing["mesh"]]["primitives"]:
                attrs = prim["attributes"]
                points = vec3(attrs["POSITION"])
                if fit_yoke(points, spec, vec3(attrs["NORMAL"]) if "NORMAL" in attrs else None):
                    doc["accessors"][attrs["POSITION"]].update(min=points.min(0).tolist(), max=points.max(0).tolist())


def integrate_wing_drives_blender(scene):
    for code, spec in MODELS.items():
        for side, sign in [("L", -1), ("R", 1)]:
            rotor = scene.objects.get(f"{code}_wing_rotor_{side}")
            pivot = scene.objects.get(f"pitch_{code}_{side}")
            if not rotor or not pivot:
                continue
            wing = scene.objects[f"{code}_SOLAR_WING_{sign}"]
            for obj in ((rotor, wing) if code == "TZ" else (rotor,)):
                if obj.parent != pivot:
                    obj.parent = pivot
                    obj.matrix_basis = Matrix.Translation(-pivot.location)
            if code == "TZ":
                continue
            points = np.empty((len(wing.data.vertices), 3), dtype="f4")
            wing.data.vertices.foreach_get("co", points.ravel())
            if fit_yoke(points, spec):
                wing.data.vertices.foreach_set("co", points.ravel())
                wing.data.update()
