"""Tianhe's compact, printable single-beta wing joint.

Liang et al., figures 5–9 (10.1360/SST-2021-0496) show the deployed lift
arm between the body and the central extension mechanism. The two closed
parts use the original V28 wing and station axes. One drawing unit is one
millimetre at 1:200. The plain peg/socket is a model-scale simplification.
"""
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

SOCKET_RADIUS=1.15
PEG_RADIUS=.95
SOCKET_FLOOR=7.05
SOCKET_FACE=9.19
PEG_END=7.22
OUTPUT_FACE=9.35


def inner_print_block(node_name, material_name):
    return node_name.startswith("CORE_WING_") and material_name=="Thermal_blanket_warm"


def cross_section(g,side,station,rx,rz,shape=1.,base=False):
    points=[]
    for i in range(64):
        a=math.tau*i/64
        c,s=math.cos(a),math.sin(a)
        x=rx*math.copysign(abs(c)**shape,c)
        z=-side*rz*math.copysign(abs(s)**shape,s)
        y=math.sqrt(7**2-z**2)-.044 if base else station
        points.append(g.vertex((28+x,side*y,z)))
    return points


def wall(g,back,front,material,smooth=False):
    for i in range(len(back)):
        j=(i+1)%len(back)
        g.face((back[i],back[j],front[j],front[i]),material,smooth)


def drive_geometry(make):
    for side,sg in (("L",-1),("R",1)):
        fixed=make("TH_BETA_fixed_"+side)
        # One solid saddle. Its curved back enters the pressure shell and its
        # flat front has the only opening needed for the model-scale pivot.
        back=cross_section(fixed,sg,0,2.21,1.94,.52,True)
        fixed.face(tuple(reversed(back)),"mount")
        ring=back
        for y,w,h,shape in ((7.38,2.21,1.94,.52),(7.67,2.14,1.93,.61),
                            (8.30,2.01,1.94,.84),(9.07,1.98,1.97,1.),(SOCKET_FACE,1.90,1.90,1.)):
            front=cross_section(fixed,sg,y,w,h,shape)
            wall(fixed,ring,front,"mount",True);ring=front
        throat=cross_section(fixed,sg,SOCKET_FACE,SOCKET_RADIUS,SOCKET_RADIUS)
        wall(fixed,ring,throat,"mount")
        floor=cross_section(fixed,sg,SOCKET_FLOOR,SOCKET_RADIUS,SOCKET_RADIUS)
        wall(fixed,throat,floor,"mount",True);fixed.face(tuple(floor),"mount")
        obj=fixed.finish();obj["driveType"]="body-mounted, closed lift support with beta socket"
        moving=make("TH_BETA_output_"+side)
        # Single contiguous print solid, from the bearing peg to both original
        # halves of the transverse spar. The broad shoulders are the splice.
        rows=((PEG_END,.86,.86,1.),(PEG_END+.12,PEG_RADIUS,PEG_RADIUS,1.),
              (OUTPUT_FACE,PEG_RADIUS,PEG_RADIUS,1.),(OUTPUT_FACE,1.69,1.69,1.),
              (9.51,1.72,1.72,.83),(9.92,1.58,1.30,.64),
              (10.42,1.44,.96,.43),(11.58,1.44,.91,.40),
              (12.60,1.69,.87,.45),(12.96,2.58,.83,.31),
              (13.35,2.68,.81,.29),(13.73,2.68,.72,.32))
        ring=None
        for y,w,h,shape in rows:
            front=cross_section(moving,sg,y,w,h,shape)
            if ring is None:moving.face(tuple(reversed(front)),"mount")
            else:wall(moving,ring,front,"wing_body",True)
            ring=front
        moving.face(tuple(ring),"wing_body")
        obj=moving.finish();obj["driveType"]="solid lift arm and solar-array root"
        obj["axis"]=[0,1,0]


def build_arrays(source,root,collection,splice_material):
    """Retain the V28 flight cells and frames; close their original inboard cut.

    The earlier visual asset removed its entire warm print-block primitive,
    leaving three open boundaries. The 2.5 KB splice stores only V28 triangles
    at and outboard of |Y|=13 and the new planar closure at that same station.
    A welded edge topology and independent corner normals preserve the original
    photovoltaic faces and their shading while providing one closed print body.
    """
    patch=Path(__file__).with_name("tianhe_inboard_splice.npz")
    with np.load(patch,allow_pickle=False) as splice:
        for side,sign in (("L",-1),("R",1)):
            name=f"CORE_WING_{sign}_PRINT_CANDIDATE"
            src,world=source.named["TH",name]
            original=source.doc["meshes"][source.nodes[src]["mesh"]]
            mesh=bpy.data.meshes.new(name)
            points=[];triangles=[];faces_normals=[];styles=[];lookup={}
            def vertex(pos):
                key=tuple(np.rint(np.asarray(pos,dtype=np.float64)*1e5).astype(np.int64))
                if key not in lookup:
                    lookup[key]=len(points);points.append(pos)
                return lookup[key]
            transform=np.asarray(world);normal_matrix=np.linalg.inv(transform[:3,:3])
            for prim in original["primitives"]:
                info=source.doc["materials"][prim["material"]]
                if info["name"] in ("Thermal_blanket_warm","TH_Print_spar_splice"):
                    continue
                material=bpy.data.materials.get(info["name"])
                if material is None:
                    material=bpy.data.materials.new(info["name"]);material.use_nodes=True
                    spec=info["pbrMetallicRoughness"];shader=material.node_tree.nodes.get("Principled BSDF")
                    color=spec.get("baseColorFactor",(1,1,1,1));material.diffuse_color=color
                    shader.inputs["Base Color"].default_value=color
                    shader.inputs["Metallic"].default_value=spec.get("metallicFactor",1.)
                    shader.inputs["Roughness"].default_value=spec.get("roughnessFactor",1.)
                slot=len(mesh.materials);mesh.materials.append(material)
                attrs=prim["attributes"];xyz=source.acc(attrs["POSITION"])@transform[:3,:3].T+transform[:3,3]
                normals=source.acc(attrs["NORMAL"])@normal_matrix
                faces=source.acc(prim["indices"]).reshape(-1,3);indices=[vertex(v) for v in xyz]
                for face in faces:
                    triangles.append([indices[i] for i in face]);styles.append(slot)
                    faces_normals.extend(normals[face].tolist())
            slot=len(mesh.materials);mesh.materials.append(splice_material)
            xyz=splice[side+"_vertices"].astype(np.float64)
            inds=[vertex(v) for v in xyz]
            for face in splice[side+"_triangles"]:
                pa,pb,pc=xyz[face];n=np.cross(pb-pa,pc-pa);n/=np.linalg.norm(n)
                triangles.append([inds[i] for i in face]);styles.append(slot);faces_normals.extend([n]*3)
            mesh.from_pydata(points,[],triangles);mesh.update()
            mesh.polygons.foreach_set("material_index",np.asarray(styles,dtype=np.int32))
            mesh.polygons.foreach_set("use_smooth",np.ones(len(styles),dtype=bool))
            mesh.normals_split_custom_set(faces_normals)
            array=bpy.data.objects.new(name,mesh);collection.objects.link(array);array.parent=root


def integrate_wing_drives(document,binary):
    nodes=document["nodes"]
    host=next(nodes[i] for i in document["scenes"][document.get("scene",0)]["nodes"] if nodes[i]["name"]=="module_TH")
    byname={nodes[i]["name"]:nodes[i] for i in host["children"]}
    surface=byname.get("SURFACE_TH")
    if surface is None:return
    for side in ("L","R"):
        pivot=byname["pitch_TH_"+side]
        sign=-1 if side=="L" else 1
        for name in ("TH_BETA_output_"+side,f"CORE_WING_{sign}_PRINT_CANDIDATE"):
            ix=next((i for i in surface["children"] if nodes[i]["name"]==name),None)
            if ix is None:continue
            surface["children"].remove(ix);pivot.setdefault("children",[]).append(ix)
            nodes[ix]["translation"]=[-v for v in pivot["translation"]]


def integrate_wing_drives_blender(scene):
    for side in ("L","R"):
        sign=-1 if side=="L" else 1;pivot=scene.objects["pitch_TH_"+side]
        for name in ("TH_BETA_output_"+side,f"CORE_WING_{sign}_PRINT_CANDIDATE"):
            part=scene.objects.get(name)
            if part:
                part.parent=pivot;part.matrix_basis=Matrix.Translation(-pivot.location)
