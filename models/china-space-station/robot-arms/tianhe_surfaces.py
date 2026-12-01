"""Tianhe's articulated wing hardware at the V28 mounting axes.

The as-authored cabin shells, covers and exterior equipment are raw V1.79
meshes in HULL_TH. Only the two operating wing joints are constructed here.
"""
import math
import bpy
from mathutils import Vector
from exterior_source import Source
from tianhe_wing import drive_geometry, build_arrays


def owns_legacy(code, name):
    return code == "TH" and name in ("SURFACE_TH","TH_V02_RELOCATION_BASE_MENGTIAN",
                                     "TH_V02_RELOCATION_BASE_WENTIAN")


def pigment(name,rgb,metal,rough):
    m=bpy.data.materials.new("TH_Print_"+name);m.use_nodes=True;m.diffuse_color=(*rgb,1)
    sh=m.node_tree.nodes.get("Principled BSDF")
    sh.inputs["Base Color"].default_value=(*rgb,1)
    sh.inputs["Metallic"].default_value=metal;sh.inputs["Roughness"].default_value=rough
    return m


def eva_guard(g):
    """Open outward-flared guard around the node zenith hatch.

    Outline and rail tiers follow the Shenzhou-12 panorama D flight photo
    of 20 August 2021. Tube gauges are enlarged for the 1:200 print model.
    """
    z = Vector((0,0,1))
    for level,radius,tube in ((5.81,2.78,.154),(6.57,3.01,.16),(7.62,3.33,.193)):
        pipe=[(tube*math.sin(math.tau*k/12),radius+tube*math.cos(math.tau*k/12))
              for k in range(12)]
        g.revolve((0,0,level),z,pipe,"guard_rail",80,close=True)
    for deg in (-8,8,55,112,171,189,246,302):
        a=math.radians(deg)
        radial=Vector((math.cos(a),math.sin(a),0))
        foot=radial*2.72+z*5.47
        top=radial*3.33+z*7.62
        g.cuff(foot+z*.07,z,.24,.24,"paint",24)
        g.tube(foot+z*.10,top,.17,"guard_rail",16)
    obj=g.finish()
    obj["role"]="evaHatchGuard"
    obj["reference"]="CMSA Shenzhou-12 EVA, panorama D, 2021-08-20"
    obj["geometryBasis"]="photo-proportions; scale-adjusted rails"
    obj["printScale"]=200


def build_surfaces(code, station_path, Geometry, empty, palette):
    if code != "TH":
        raise ValueError(code)
    collection = bpy.data.collections.new("Tianhe · wing mechanisms")
    bpy.context.scene.collection.children.link(collection)
    root = empty("SURFACE_TH", collection)
    materials = dict(palette)
    for key, name, color, metal, rough in (
        ("mount","mount",(.59,.612,.59),.23,.56),
        ("guard_rail","EVA_guard",(.82,.82,.785),.38,.49),
        ("wing_body","wing_housing",(.78,.794,.764),.13,.57),
        ("splice","spar_splice",(.695,.704,.68),.23,.57)):
        materials[key] = pigment(name,color,metal,rough)
    def make(name):
        return Geometry(name, root, (0,0,0), collection, materials)
    eva_guard(make("TH_EVA_HATCH_FLARED_GUARD"))
    drive_geometry(make)
    build_arrays(Source(station_path), root, collection, materials["splice"])
    root["stationModule"] = code
    root["stationOrigin"] = (0.,0.,0.)
    root["stationRotation"] = (1.,0.,0.,0.)
    return root
