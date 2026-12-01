"""Articulated solar drives on the archived original WT/MT cabin exteriors."""
import bpy
import mengtian_flag
from lab_wings import (build_wings, integrate_wing_drives, integrate_wing_drives_blender,
                       owns_wing_geometry, wing_drive_parents)


def owns_legacy(code, name):
    # These two individual legacy covers occupied the reconstructed sockets.
    # Wentian's second round cover remains on the next working-bay panel.
    return (name == "SURFACE_" + code or owns_wing_geometry(code, name)
            or name == code + "_V02_RELOCATION_STOWED_SINGLE_SOLID"
            or (code == "WT" and name == "WT_V24_WORKING_CIRCULAR_CAP_FORE")
            or (code == "MT" and name in ("MT_V25_MIDDLE_CIRCULAR_CAP", mengtian_flag.OLD_MARKING)))


MATERIALS = {
    "enamel": ((.79,.80,.77), .11, .59),
    "ivory": ((.79,.765,.70), .10, .72),
    "bound": ((.53,.55,.52), .20, .61),
    "alloy": ((.41,.46,.47), .73, .38),
    "charcoal": ((.11,.137,.142), .35, .65),
}


def lab_palette(shared):
    p = dict(shared)
    for key, (rgb,metal,rough) in MATERIALS.items():
        name = "Lab_" + key
        mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        mat.diffuse_color = (*rgb, 1.)
        mat.use_nodes = True
        shader = mat.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value = (*rgb,1.)
        shader.inputs["Metallic"].default_value = metal
        shader.inputs["Roughness"].default_value = rough
        p[key] = mat
    return p


def build_surfaces(code, station_path, Geometry, empty, palette):
    if code not in ("WT", "MT"):
        raise ValueError(code)
    coll = bpy.data.collections.new(code + " · wing mechanisms")
    bpy.context.scene.collection.children.link(coll)
    root = empty("SURFACE_" + code, coll)
    root["stationModule"] = code
    build_wings(code,station_path,root,coll,Geometry,empty,lab_palette(palette))
    if code == "MT":
        mengtian_flag.build(station_path,root,coll,palette)
    return root
