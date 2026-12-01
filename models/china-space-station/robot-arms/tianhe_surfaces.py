"""Tianhe's articulated wing hardware at the V28 mounting axes.

The as-authored cabin shells, covers and exterior equipment are raw V1.79
meshes in HULL_TH. Only the two operating wing joints are constructed here.
"""
import bpy
from exterior_source import Source
from tianhe_wing import drive_geometry, build_arrays


def owns_legacy(code, name):
    return code == "TH" and name == "SURFACE_TH"


def pigment(name,rgb,metal,rough):
    m=bpy.data.materials.new("TH_Print_"+name);m.use_nodes=True;m.diffuse_color=(*rgb,1)
    sh=m.node_tree.nodes.get("Principled BSDF")
    sh.inputs["Base Color"].default_value=(*rgb,1)
    sh.inputs["Metallic"].default_value=metal;sh.inputs["Roughness"].default_value=rough
    return m


def build_surfaces(code, station_path, Geometry, empty, palette):
    if code != "TH":
        raise ValueError(code)
    collection = bpy.data.collections.new("Tianhe · wing mechanisms")
    bpy.context.scene.collection.children.link(collection)
    root = empty("SURFACE_TH", collection)
    materials = dict(palette)
    for key, name, color, metal, rough in (
        ("mount","mount",(.59,.612,.59),.23,.56),
        ("wing_body","wing_housing",(.78,.794,.764),.13,.57),
        ("splice","spar_splice",(.695,.704,.68),.23,.57)):
        materials[key] = pigment(name,color,metal,rough)
    def make(name):
        return Geometry(name, root, (0,0,0), collection, materials)
    drive_geometry(make)
    build_arrays(Source(station_path), root, collection, materials["splice"])
    root["stationModule"] = code
    root["stationOrigin"] = (0.,0.,0.)
    root["stationRotation"] = (1.,0.,0.,0.)
    return root
