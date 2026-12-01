"""Check Tianhe's deployer load path and sampled beta-axis sweep in the native assembly.

    blender -b Station-Exterior.blend --python-exit-code 1 -P verify_tianhe_wings.py
    blender -b Station-Exterior.blend --python-exit-code 1 -P verify_tianhe_wings.py -- --step 1
"""
import argparse
from pathlib import Path
import math
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


def mesh_at(obj,frame):
    obj.data.calc_loop_triangles()
    xyz=np.array([tuple(v.co) for v in obj.data.vertices])
    tri=np.array([tuple(face.vertices) for face in obj.data.loop_triangles],dtype=np.int32)
    return transform(xyz,frame@obj.matrix_world),tri


def transform(xyz,matrix):
    m=np.asarray(matrix)
    return xyz@m[:3,:3].T+m[:3,3]


def tree(xyz,triangles):
    return BVHTree.FromPolygons(xyz.tolist(),triangles.tolist(),all_triangles=True)


def merged(objects,frame):
    vertices=[];faces=[];offset=0
    for obj in objects:
        if obj.type!="MESH":
            continue
        xyz,indices=mesh_at(obj,frame)
        vertices.append(xyz);faces.append(indices+offset);offset+=len(xyz)
    return tree(np.concatenate(vertices),np.concatenate(faces))


def solid_component(obj):
    # Each half must be a single closed, printable surface, with outward faces.
    import bmesh
    bm=bmesh.new();bm.from_mesh(obj.data)
    if any(not e.is_manifold or not e.is_contiguous for e in bm.edges) or bm.calc_volume(signed=True)<=0:
        bm.free();raise AssertionError(f"{obj.name} is not a closed outward solid")
    vertices=set(bm.verts);stack=[vertices.pop()]
    while stack:
        for edge in stack.pop().link_edges:
            for vert in edge.verts:
                if vert in vertices:
                    vertices.remove(vert);stack.append(vert)
    bm.free()
    if vertices:raise AssertionError(f"{obj.name} contains disconnected hardware")


def verify_connection(tongue_mesh,original_array):
    xyz,faces=tongue_mesh
    attached=tree(xyz,faces).overlap(original_array)
    if not attached:
        raise AssertionError("The output tongue floats free of the original spar")
    spans=xyz[faces[[a for a,b in attached]],0].mean(axis=1)-28
    if not ((spans<-1).any() and (spans>1).any()):
        raise AssertionError("The output tongue must bear against both sides of the original spar")


def verify_sliding_fit(fixed,tongue,sign):
    # Read the two real radial sections from the native vertices, rather
    # than accepting dimensions from object metadata.
    from tianhe_wing import SOCKET_FACE, OUTPUT_FACE
    def radii(xyz,depth):
        ring=xyz[np.isclose(sign*xyz[:,1],depth,atol=3e-4)]
        return np.hypot(ring[:,0]-28,ring[:,2])
    bore=radii(fixed,SOCKET_FACE-.038).min()
    shaft=radii(tongue,OUTPUT_FACE).min()
    depth=SOCKET_FACE-(sign*tongue[:,1]).min()
    if not (.18<bore-shaft<.22 and 1.95<depth<2.12 and .14<OUTPUT_FACE-SOCKET_FACE<.18):
        raise AssertionError(f"Unexpected print fit: bore {bore}, shaft {shaft}, engagement {depth}")


def verify_recess(pressure,stator,fixed,sign):
    def surface(shape,x,z):
        hit=shape.ray_cast(Vector((x,sign*10,z)),Vector((0,-sign,0)),9)[0]
        if hit is None:raise AssertionError("Open or missing wing pocket floor")
        return sign*hit.y
    for x,z in ((28.11,.24),(27.39,-.25),(28.61,.54)):
        assert abs(surface(pressure,x,z)-4.15)<.012, "Uncut original pressure wall in the socket"
        assert abs(surface(stator,x,z)-4.435)<.012, "Open sleeve bottom or wrong seat depth"
    assert 6.96<surface(pressure,30,.1)<7.02, "Parent wall outside the pocket was removed"
    for x,z in ((29.22,.05),(28.03,1.46),(26.64,-.18)):
        assert abs(surface(stator,x,z)-6.70)<.012, "Socket land must be a single recessed plane"
    shell_level=np.sqrt(7**2-fixed[:,2]**2)
    assert (shell_level-sign*fixed[:,1]).min()>.09, "The entire fixed sleeve must lie inside the skin"


def main(step):
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    scene=bpy.context.scene;th=scene.objects["module_TH"]
    frame=th.matrix_world.inverted()
    stators=[scene.objects["TH_BETA_fixed_"+side] for side in ("L","R")]
    cylinder=scene.objects["Small_cylinder"]
    solid_component(cylinder)
    pressure=merged([cylinder],frame)
    for stator in stators:
        solid_component(stator)
        if not merged([stator],frame).overlap(pressure):
            raise AssertionError(f"{stator.name} is detached from its pressure-shell saddle")
    exclusions={*stators}
    for root_name in ("ARM_TH","WORKSITES_TH","pitch_TH_L","pitch_TH_R"):
        root=scene.objects[root_name];exclusions.update((root,*root.children_recursive))
    obstacles={"stationary beta housings":merged(stators,frame),
               "Tianhe hull":merged((o for o in th.children_recursive if o not in exclusions),frame)}
    for code in ("TH","WT"):
        obstacles[code+" parked arm"]=merged(scene.objects["ARM_"+code+"_MOBILE"].children_recursive,frame)
    sample=sorted({*range(-180,181,step),0,180})
    for side,sign in (("L",-1),("R",1)):
        pivot=scene.objects["pitch_TH_"+side];fork=scene.objects["TH_BETA_output_"+side]
        array=scene.objects[f"CORE_WING_{sign}_PRINT_CANDIDATE"]
        if fork.parent!=pivot or array.parent!=pivot:
            raise AssertionError(f"{side}: both members must be children of the beta axis")
        members=[mesh_at(fork,frame),mesh_at(array,frame)]
        solid_component(fork)
        solid_component(array)
        fixed=mesh_at(scene.objects["TH_BETA_fixed_"+side],frame)
        verify_recess(pressure,tree(*fixed),fixed[0],sign)
        verify_sliding_fit(fixed[0],members[0][0],sign)
        verify_connection(members[0],tree(*members[1]))
        base=frame@pivot.matrix_world
        for angle in sample:
            rot=base@Matrix.Rotation(math.radians(angle),4,"Y")@base.inverted()
            for xyz,triangles in members:
                rotated=tree(transform(xyz,rot),triangles)
                for label,obstacle in obstacles.items():
                    if rotated.overlap(obstacle):
                        raise AssertionError(f"{side}: beta {angle} degrees intersects {label}")
        print(f"Tianhe {side}: closed machined hull and flush sleeve, fitted shaft, both spar halves and {len(sample)} beta poses passed")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--step",type=int,default=2,choices=range(1,31),metavar="DEGREES")
    opts=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    main(opts.step)
