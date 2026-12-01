"""Cut the two beta-sleeve pockets into the retained, closed Tianhe cylinder."""
import math

import bpy
import numpy as np
from mathutils import Vector

from exterior_source import Source
from station_gltf import write_glb
from tianhe_wing import SHELL_POCKET_FLOOR, SHELL_POCKET_RADIUS, SHELL_RADIUS, WING_CENTRE_X


def old_mesh(source,primitives):
    coords=[];faces=[];slots=[];normals=[];uv=[];weld={}
    for slot,primitive in enumerate(primitives):
        attrs=primitive["attributes"]
        points=source.acc(attrs["POSITION"])
        indices=source.acc(primitive["indices"]).reshape(-1,3)
        remap=[]
        for p in points:
            key=tuple(np.rint(p.astype(float)*1e5).astype(int))
            if key not in weld:
                weld[key]=len(coords);coords.append(tuple(p))
            remap.append(weld[key])
        faces.extend(np.asarray(remap)[indices].tolist())
        if "NORMAL" in attrs:
            normals.extend(source.acc(attrs["NORMAL"])[indices].reshape(-1,3).tolist())
        else:
            normals.extend([(0.,0.,0.)]*indices.size)
        if "TEXCOORD_0" in attrs:
            uv.extend(source.acc(attrs["TEXCOORD_0"])[indices].reshape(-1,2).tolist())
        else:
            uv.extend([(0.,0.)]*indices.size)
        slots.extend([slot]*len(indices))
    mesh=bpy.data.meshes.new("TH beta pocket source")
    mesh.from_pydata(coords,[],faces)
    for i in range(len(primitives)):
        mesh.materials.append(bpy.data.materials.new(f"TH beta pocket material {i}"))
    mesh.polygons.foreach_set("material_index",np.asarray(slots,dtype=np.int32))
    mesh.polygons.foreach_set("use_smooth",np.ones(len(faces),dtype=bool))
    layer=mesh.uv_layers.new(name="UVMap")
    layer.uv.foreach_set("vector",np.asarray(uv,dtype=np.float32).ravel())
    mesh.normals_split_custom_set(normals)
    mesh.update()
    return mesh


def recess_tool(inverse):
    points=[];faces=[]
    for sign in (-1,1):
        start=len(points)
        sections=((SHELL_POCKET_RADIUS,SHELL_POCKET_FLOOR,None),
                  (SHELL_POCKET_RADIUS,0,-.072),(SHELL_POCKET_RADIUS+.061,0,.006),
                  (SHELL_POCKET_RADIUS+.061,8.2,None))
        for radius,station,skin_offset in sections:
            for j in range(64):
                a=(j+.5)*math.tau/64
                z=-sign*radius*math.sin(a)
                y=station if skin_offset is None else math.sqrt(SHELL_RADIUS**2-z*z)+skin_offset
                point=Vector((WING_CENTRE_X+radius*math.cos(a),sign*y,z))
                points.append(inverse@point)
        faces.append(tuple(range(start+63,start-1,-1)))
        faces.append(tuple(range(start+192,start+256)))
        for ring in range(len(sections)-1):
            n=start+64*ring
            for j in range(64):
                k=(j+1)%64
                faces.append((n+j,n+k,n+64+k,n+64+j))
    mesh=bpy.data.meshes.new("TH two blind bores");mesh.from_pydata(points,[],faces);mesh.update()
    return mesh


def cut(original,tool):
    objects=[]
    try:
        for mesh in (original,tool):
            obj=bpy.data.objects.new(mesh.name,mesh)
            bpy.context.scene.collection.objects.link(obj);objects.append(obj)
        obj,cutter=objects
        modifier=obj.modifiers.new("Machine wing sleeve pockets","BOOLEAN")
        modifier.operation="DIFFERENCE";modifier.solver="EXACT";modifier.object=cutter
        deps=bpy.context.evaluated_depsgraph_get()
        return bpy.data.meshes.new_from_object(obj.evaluated_get(deps),preserve_all_data_layers=True,depsgraph=deps)
    finally:
        for obj in objects:bpy.data.objects.remove(obj,do_unlink=True)


def weld_editable_shell(obj):
    # glTF splits positions at UV, material and normal seams. Keep those
    # face-corner attributes while joining the editable cylinder for printing.
    old=obj.data;xyz=[];lookup={};remap=[]
    for v in old.vertices:
        key=tuple(round(value,5) for value in v.co)
        if key not in lookup:
            lookup[key]=len(xyz);xyz.append(v.co.copy())
        remap.append(lookup[key])
    if len(xyz)==len(remap):
        return
    normals=[n.vector.copy() for n in old.corner_normals]
    faces=[[remap[i] for i in poly.vertices] for poly in old.polygons]
    mesh=bpy.data.meshes.new(old.name+" · machined")
    mesh.from_pydata(xyz,[],faces)
    for mat in old.materials:mesh.materials.append(mat)
    mesh.polygons.foreach_set("material_index",np.asarray([p.material_index for p in old.polygons],dtype=np.int32))
    mesh.polygons.foreach_set("use_smooth",np.asarray([p.use_smooth for p in old.polygons]))
    for layer in old.uv_layers:
        data=np.empty(len(old.loops)*2,dtype=np.float32)
        layer.uv.foreach_get("vector",data)
        mesh.uv_layers.new(name=layer.name).uv.foreach_set("vector",data)
    mesh.normals_split_custom_set(normals);mesh.update()
    obj.data=mesh
    if not old.users:bpy.data.meshes.remove(old)


def replace_primitives(doc,binary,result,primitive_defs):
    def accessor(values,kind):
        dtype=('<u2' if max(values)<65536 else '<u4') if kind=="SCALAR" else '<f4'
        data=np.asarray(values,dtype=dtype)
        binary.extend(bytes(-len(binary)%4))
        offset=len(binary);binary.extend(data.tobytes())
        doc["bufferViews"].append({"buffer":0,"byteOffset":offset,"byteLength":data.nbytes,
                                   "target":34963 if kind=="SCALAR" else 34962})
        acc={"bufferView":len(doc["bufferViews"])-1,"componentType":{"<u2":5123,"<u4":5125,"<f4":5126}[dtype],
             "count":len(data),"type":kind}
        if kind=="VEC3":
            acc.update(min=data.min(axis=0).tolist(),max=data.max(axis=0).tolist())
        doc["accessors"].append(acc)
        return len(doc["accessors"])-1

    result.calc_loop_triangles()
    texcoord=result.uv_layers.active
    definitions=[]
    for slot,source_primitive in enumerate(primitive_defs):
        lookup={};xyz=[];normals=[];uv=[];indices=[]
        for tri in result.loop_triangles:
            if tri.material_index!=slot:continue
            for loop in tri.loops:
                i=result.loops[loop].vertex_index
                normal=tuple(result.corner_normals[loop].vector)
                tex=tuple(texcoord.uv[loop].vector)
                key=(i,normal,tex)
                if key not in lookup:
                    lookup[key]=len(xyz)
                    xyz.append(tuple(result.vertices[i].co));normals.append(normal);uv.append(tex)
                indices.append(lookup[key])
        if not indices:
            raise ValueError("The Tianhe pocket cut removed an original material region")
        attrs={"POSITION":accessor(xyz,"VEC3"),"NORMAL":accessor(normals,"VEC3")}
        if "TEXCOORD_0" in source_primitive["attributes"]:
            attrs["TEXCOORD_0"]=accessor(uv,"VEC2")
        definitions.append({**source_primitive,"attributes":attrs,"indices":accessor(indices,"SCALAR")})
    return definitions


def prepare(station,workspace):
    source=Source(station)
    index,frame=source.named["TH","Small_cylinder"]
    node=source.nodes[index]
    if node.get("extras",{}).get("betaPocketVersion")==2:
        return station
    document=source.doc
    owner=document["meshes"][node["mesh"]]
    original=old_mesh(source,owner["primitives"])
    materials=list(original.materials)
    tool=recess_tool(frame.inverted())
    result=None
    try:
        result=cut(original,tool)
        binary=bytearray(source.buffer)
        owner["primitives"]=replace_primitives(document,binary,result,owner["primitives"])
        node.setdefault("extras",{})["betaPocketVersion"]=2
        target=workspace/"tianhe-with-wing-pockets.glb"
        write_glb(document,binary,target)
        return target
    finally:
        for mesh in (original,tool,result):
            if mesh is not None:bpy.data.meshes.remove(mesh)
        for mat in materials:
            if not mat.users:bpy.data.materials.remove(mat)
