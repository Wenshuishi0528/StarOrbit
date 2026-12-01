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
SHELL_RADIUS=7.0
SHELL_POCKET_RADIUS=1.65
SHELL_POCKET_FLOOR=4.15
SOCKET_FLOOR=4.435
SOCKET_FACE=6.70
PEG_END=4.665
OUTPUT_FACE=6.85
# Deployed span of Tianhe in its original two-wing configuration, CMSA 2023.
# Distances below are millimetres on the 1:200 model in the module frame.
TIP_STATION=71.0
BETA_DATUM=8.0
SPLICE_LIMIT=14.0
WING_CENTRE_X=28.0
HALF_WIDTH=13.25
SPAR_HALF_WIDTH=2.7


def inner_print_block(node_name, material_name):
    return node_name.startswith("CORE_WING_") and material_name=="Thermal_blanket_warm"


def cross_section(g,side,station,rx,rz,*,chamfer=None):
    points=[]
    for i in range(64):
        a=math.tau*i/64
        c,s=math.cos(a),math.sin(a)
        if chamfer is None:
            x,z=rx*c,-side*rz*s
        else:
            # Intersect each ray with the four flat faces and clipped corners.
            scale=min(rx/max(abs(c),1e-12),rz/max(abs(s),1e-12),
                      (rx+rz-chamfer)/(abs(c)+abs(s)))
            x,z=scale*c,-side*scale*s
        points.append(g.vertex((WING_CENTRE_X+x,side*station,z)))
    return points


def wall(g,back,front,material,smooth=False):
    for i in range(len(back)):
        j=(i+1)%len(back)
        g.face((back[i],back[j],front[j],front[i]),material,smooth)


def drive_geometry(make):
    for side,sg in (("L",-1),("R",1)):
        fixed=make("TH_BETA_fixed_"+side)
        # This blind sleeve sits inside the matching pocket in Small_cylinder.
        # The entire flat land lies below the barrel's cylindrical skin.
        # The narrow entrance chamfer belongs to the original pressure wall.
        back=cross_section(fixed,sg,4.025,1.56,1.56)
        fixed.face(tuple(reversed(back)),"mount")
        ring=back
        for y,r in ((4.15,1.615),(6.664,1.615),(SOCKET_FACE,1.591)):
            front=cross_section(fixed,sg,y,r,r)
            wall(fixed,ring,front,"mount",True);ring=front
        inner=cross_section(fixed,sg,SOCKET_FACE,1.187,1.187)
        wall(fixed,ring,inner,"wing_body")
        throat=cross_section(fixed,sg,SOCKET_FACE-.038,SOCKET_RADIUS,SOCKET_RADIUS)
        wall(fixed,inner,throat,"mount")
        floor=cross_section(fixed,sg,SOCKET_FLOOR,SOCKET_RADIUS,SOCKET_RADIUS)
        wall(fixed,throat,floor,"mount",True);fixed.face(tuple(floor),"mount")
        obj=fixed.finish();obj["driveType"]="recessed beta sleeve with planar land"
        moving=make("TH_BETA_output_"+side)
        # Single contiguous print solid, from the bearing peg to both original
        # halves of the transverse spar. The broad shoulders are the splice.
        rows=((PEG_END,.85,.85,None),(PEG_END+.13,PEG_RADIUS,PEG_RADIUS,None),
              (OUTPUT_FACE,PEG_RADIUS,PEG_RADIUS,None),
              (6.94,1.16,.68,.14),(12.52,1.16,.68,.14),
              (12.91,1.54,.70,.14),(13.29,2.66,.76,.19),(13.73,2.66,.72,.19))
        ring=None
        for y,w,h,chamfer in rows:
            front=cross_section(moving,sg,y,w,h,chamfer=chamfer)
            if ring is None:moving.face(tuple(reversed(front)),"mount")
            else:wall(moving,ring,front,"wing_body",chamfer is None)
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
            transform=np.asarray(world);normal_matrix=np.linalg.inv(transform[:3,:3])
            extents=[]
            for prim in original["primitives"]:
                xyz=source.acc(prim["attributes"]["POSITION"])@transform[:3,:3].T+transform[:3,3]
                extents.append((np.max(sign*xyz[:,1]),np.max(np.abs(xyz[:,0]-WING_CENTRE_X))))
            original_tip,original_half_width=np.max(extents,axis=0)
            span_scale=(TIP_STATION-SPLICE_LIMIT)/(original_tip-SPLICE_LIMIT)
            width_scale=(HALF_WIDTH-SPAR_HALF_WIDTH)/(original_half_width-SPAR_HALF_WIDTH)
            def vertex(pos):
                # Leave the printable output tongue and both spar shoulders intact.
                # Measuring the input extent also permits rebuilding from this GLB.
                if sign*pos[1]>SPLICE_LIMIT and abs(span_scale-1)>1e-7:
                    pos=pos.copy()
                    pos[1]=sign*(SPLICE_LIMIT+(sign*pos[1]-SPLICE_LIMIT)*span_scale)
                dx=pos[0]-WING_CENTRE_X
                if abs(dx)>SPAR_HALF_WIDTH and abs(width_scale-1)>1e-7:
                    pos=pos.copy()
                    pos[0]=WING_CENTRE_X+math.copysign(SPAR_HALF_WIDTH+(abs(dx)-SPAR_HALF_WIDTH)*width_scale,dx)
                key=tuple(np.rint(np.asarray(pos,dtype=np.float64)*1e5).astype(np.int64))
                if key not in lookup:
                    lookup[key]=len(points);points.append(pos)
                return lookup[key]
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
                if abs(span_scale-1)>1e-7:
                    outside=sign*xyz[:,1]>SPLICE_LIMIT
                    normals[outside,1]/=span_scale
                if abs(width_scale-1)>1e-7:
                    flank=np.abs(xyz[:,0]-WING_CENTRE_X)>SPAR_HALF_WIDTH
                    normals[flank,0]/=width_scale
                if abs(span_scale-1)>1e-7 or abs(width_scale-1)>1e-7:
                    outside=(sign*xyz[:,1]>SPLICE_LIMIT)|(np.abs(xyz[:,0]-WING_CENTRE_X)>SPAR_HALF_WIDTH)
                    normals[outside]/=np.linalg.norm(normals[outside],axis=1)[:,None]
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
    materials=document["materials"]
    hull_paint=next(i for i,m in enumerate(materials) if m["name"]=="Thermal_white")
    copied_coatings=set()
    for side in ("L","R"):
        pivot=byname["pitch_TH_"+side]
        sign=-1 if side=="L" else 1
        # A reference point may slide along its own rotation axis. Record the
        # common 12.6 m wing datum inside the existing beta bearing.
        pivot["translation"][1]=sign*BETA_DATUM
        stator=next(nodes[i] for i in surface["children"] if nodes[i]["name"]=="TH_BETA_fixed_"+side)
        for p in document["meshes"][stator["mesh"]]["primitives"]:
            slot=p["material"]
            if materials[slot]["name"].startswith("TH_Print_wing_housing"):
                p["material"]=hull_paint
            elif slot!=hull_paint and materials[slot]==materials[hull_paint]:
                # The editable file already shares this coating with the hull.
                # Exporting its authored branch alone temporarily copies it.
                copied_coatings.add(slot)
                p["material"]=hull_paint
        for name in ("TH_BETA_output_"+side,f"CORE_WING_{sign}_PRINT_CANDIDATE"):
            ix=next((i for i in surface["children"] if nodes[i]["name"]==name),None)
            if ix is None:continue
            surface["children"].remove(ix);pivot.setdefault("children",[]).append(ix)
            nodes[ix]["translation"]=[-v for v in pivot["translation"]]
    if copied_coatings:
        primitives=[p for mesh in document["meshes"] for p in mesh["primitives"] if "material" in p]
        unused=copied_coatings.difference(p["material"] for p in primitives)
        for index in sorted(unused,reverse=True):
            materials.pop(index)
            for p in primitives:
                if p["material"]>index:p["material"]-=1


def integrate_wing_drives_blender(scene):
    from tianhe_wing_shell import weld_editable_shell
    cylinder=scene.objects["Small_cylinder"];weld_editable_shell(cylinder)
    coating=next(m for m in cylinder.data.materials if m.name.startswith("Thermal_white"))
    for side in ("L","R"):
        fixed=scene.objects["TH_BETA_fixed_"+side]
        for slot in fixed.material_slots:
            if slot.material.name.startswith("TH_Print_wing_housing"):
                slot.material=coating
        sign=-1 if side=="L" else 1;pivot=scene.objects["pitch_TH_"+side]
        pivot.location.y=sign*BETA_DATUM
        for name in ("TH_BETA_output_"+side,f"CORE_WING_{sign}_PRINT_CANDIDATE"):
            part=scene.objects.get(name)
            if part:
                part.parent=pivot;part.matrix_basis=Matrix.Translation(-pivot.location)
