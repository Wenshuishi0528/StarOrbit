"""Editable six-module Blender assembly and the simulator's template layout."""
import hashlib
import json
import math
import bpy
import numpy as np
from mathutils import Matrix, Vector
from exterior_source import Source
from station_worksites import node_matrix

MODULES=("TH","WT","MT","SZ","TZ","XT")
# Three-station T, one crew vehicle forward, aft freighter. Xuntian is parked
# alongside in this editing view, since its forward port is occupied by SZ.
DISPLAY={"TH":((0,0,0),180),"WT":((0,-10.3,0),-90),"MT":((0,10.3,0),90),
         "SZ":((10.8,0,0),0),"TZ":((-76.6,0,0),180),"XT":((15,56,19),12)}


def signature(obj):
    h=hashlib.sha256()
    def add(values):h.update(np.round(values,6).astype('<f4').tobytes())
    add(np.asarray(obj.matrix_basis))
    if obj.type=="MESH":
        mesh=obj.data;co=np.empty(len(mesh.vertices)*3,dtype='f4')
        mesh.vertices.foreach_get("co",co);add(co)
        indices=np.empty(len(mesh.loops),dtype='i4');mesh.loops.foreach_get("vertex_index",indices);h.update(indices.tobytes())
        mats=np.empty(len(mesh.polygons),dtype='i4');mesh.polygons.foreach_get("material_index",mats);h.update(mats.tobytes())
        for ma in mesh.materials:
            sh=ma.node_tree.nodes.get("Principled BSDF") if ma.use_nodes else None
            if sh:
                add(np.array([*sh.inputs["Base Color"].default_value,sh.inputs["Metallic"].default_value,
                              sh.inputs["Roughness"].default_value]))
    return h.hexdigest()


def carried_parts():
    return json.loads(bpy.context.scene.get("stationSurfaceCarriers","{}"))


def retained_changed(roots,authored):
    allowed={x for r in authored for x in (r,*r.children_recursive)}
    for name in carried_parts():
        obj=bpy.data.objects.get(name)
        if obj:allowed.update((obj,*obj.children_recursive))
    retained=[o for root in roots for o in root.children_recursive if o not in allowed]
    original=set(bpy.context.scene.get("originalStationObjects","").split("|"))
    return original!={o.name for o in retained} or any(o.get("sourceFingerprint")!=signature(o) for o in retained)


def assemble(source_path,authored,replacements,empty,drive_hooks=(),skip_primitive=None):
    source=Source(source_path);doc=source.doc
    original_names=[];cache={};materials={}
    active={o.name:o for root in authored for o in (root,*root.children_recursive)}
    def material(i):
        if i not in materials:
            info=doc["materials"][i];m=bpy.data.materials.new(info["name"]);m.use_nodes=True
            sh=m.node_tree.nodes.get("Principled BSDF");d=info.get("pbrMetallicRoughness",{})
            color=d.get("baseColorFactor",(1,1,1,1))
            m.diffuse_color=color;sh.inputs["Base Color"].default_value=color
            sh.inputs["Metallic"].default_value=d.get("metallicFactor",1)
            sh.inputs["Roughness"].default_value=d.get("roughnessFactor",1)
            materials[i]=m
        return materials[i]
    def native_mesh(i,node_name):
        if i in cache:return cache[i]
        original=doc["meshes"][i];m=bpy.data.meshes.new(original.get("name","Station hardware"))
        xyz=[];tri=[];normals=[];indices=[];n=0
        for part in original["primitives"]:
            if skip_primitive and skip_primitive(node_name,doc["materials"][part["material"]]["name"]):
                continue
            pp=source.acc(part["attributes"]["POSITION"]);ff=source.acc(part["indices"]).astype(np.int32).reshape(-1,3)
            xyz.append(pp);tri.append(ff+n);n+=len(pp)
            if "NORMAL" in part["attributes"]:normals.append(source.acc(part["attributes"]["NORMAL"]))
            index=len(m.materials);m.materials.append(material(part["material"]))
            indices.append(np.full(len(ff),index,dtype=np.int32))
        points=np.concatenate(xyz);faces=np.concatenate(tri);m.vertices.add(len(points))
        m.vertices.foreach_set("co",np.ascontiguousarray(points).ravel())
        m.loops.add(3*len(faces));m.loops.foreach_set("vertex_index",np.ascontiguousarray(faces).ravel())
        m.polygons.add(len(faces));m.polygons.foreach_set("loop_start",np.arange(0,len(faces)*3,3,dtype=np.int32))
        m.polygons.foreach_set("material_index",np.concatenate(indices));m.update(calc_edges=True)
        if normals and sum(len(a) for a in normals)==len(points):
            m.normals_split_custom_set_from_vertices(np.concatenate(normals).tolist())
            m.polygons.foreach_set("use_smooth",np.ones(len(faces),dtype=bool))
        cache[i]=m
        return m
    def original(i,parent,collection,code):
        n=source.nodes[i];name=n["name"]
        if name in active or name.startswith("TH_V10_ARM_") or name=="WT_V03_SMALL_ARM_STOWED_SINGLE_SOLID":return
        if code in replacements and replacements[code](code,name):return
        obj=bpy.data.objects.new(name,native_mesh(n["mesh"],name) if "mesh"in n else None)
        collection.objects.link(obj);obj.parent=parent;obj.matrix_basis=node_matrix(n)
        for k,v in n.get("extras",{}).items():obj[k]=v
        original_names.append(obj.name)
        for child in n.get("children",()):original(child,obj,collection,code)
    hosts=[]
    for code in MODULES:
        coll=bpy.data.collections.new("Flight assembly · "+code);bpy.context.scene.collection.children.link(coll)
        root=empty("module_"+code,coll);hosts.append(root)
        for i in source.nodes[source.roots[code]].get("children",()):original(i,root,coll,code)
        for part in authored:
            if part.name.rsplit("_",1)[1]==code:part.parent=root
        pos,deg=DISPLAY[code];root.location=pos;root.rotation_euler.z=math.radians(deg)
    scene=bpy.context.scene
    surface_children={o.name:(o.parent.name,np.asarray(o.matrix_basis).tolist())
                      for r in authored if r.name.startswith("SURFACE_") for o in r.children_recursive}
    for hook in drive_hooks:hook(scene)
    carriers={name:[parent,old,np.asarray(scene.objects[name].matrix_basis).tolist()]
              for name,(parent,old) in surface_children.items() if scene.objects[name].parent.name!=parent}
    scene["stationSurfaceCarriers"]=json.dumps(carriers,separators=(",",":"))
    for name in original_names:
        scene.objects[name]["sourceFingerprint"]=signature(scene.objects[name])
    scene["originalStationObjects"]="|".join(sorted(original_names))
    return hosts


def restore_authoring_parents():
    # Preserve edited geometry or a new authored local pose. In the unchanged
    # case restore the exact neutral transform, avoiding Euler/quaternion drift.
    scene=bpy.context.scene
    bpy.context.view_layer.update()
    for name,(parent,original,mounted) in carried_parts().items():
        obj=scene.objects.get(name)
        if not obj:continue
        neutral=np.array_equal(np.asarray(obj.matrix_basis),np.asarray(mounted))
        world=obj.matrix_world.copy()
        obj.parent=scene.objects[parent]
        if neutral:obj.matrix_basis=Matrix(original)
        else:obj.matrix_world=world


def viewing(distance,center,look):
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type!="VIEW_3D":continue
            space=area.spaces.active;space.overlay.show_extras=False;space.overlay.show_floor=False
            space.overlay.show_axis_x=False;space.overlay.show_axis_y=False
            space.shading.type="SOLID";space.shading.color_type="MATERIAL";space.shading.light="STUDIO"
            space.shading.show_cavity=True;space.shading.cavity_type="WORLD"
            space.region_3d.view_perspective="ORTHO";space.region_3d.view_distance=distance
            space.region_3d.view_location=center
            space.region_3d.view_rotation=Vector(look).to_track_quat("Z","Y")


def save_full(roots,path):
    # In an assembled editing view only the open, unmated ports show their caps.
    for name in ("UD_CAP_TH_WENTIAN","UD_CAP_WT_INBOARD","UD_CAP_TH_MENGTIAN","UD_CAP_MT_INBOARD",
                 "UD_CAP_TH_AFT","UD_CAP_TZ_FORWARD","UD_CAP_TH_FORWARD","UD_CAP_SZ_FORWARD"):
        ob=bpy.data.objects.get(name)
        if ob:ob.hide_set(True)
    viewing(185,(-14,3,2),(.48,-.80,.62))
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.preferences.filepaths.save_version=0;bpy.ops.wm.save_as_mainfile(filepath=str(path),compress=True)


def template_pose(roots):
    for root in roots:root.matrix_basis=Matrix.Identity(4)
