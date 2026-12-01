"""The two independent bearings of each laboratory's deployed solar-array drive.

WT and MT have a common roll about the pressure module axis and an independent
pitch bearing for each wing. Flight dimensions of the bearing housings are not
public. The existing pivots, outer arrays, face normals and colors are retained.
See Wang et al., Space 2023, 0035, fig. 8B, and the CMSA interview of 2022-11-06.
"""

import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.geometry import delaunay_2d_cdt
from exterior_source import Source


def wing_drive_parents(code):
    return ((code+"_Flight_wing_turntable", "roll_"+code),
            (code+"_Flight_wing_rotor_L", "pitch_"+code+"_L"),
            (code+"_Flight_wing_rotor_R", "pitch_"+code+"_R"))


def owns_wing_geometry(code,name):
    return name in {code+"_Tail_"+part for part in ("box_casing","central_structure","deployed_cross_support")} or (
        name in {code+"_SOLAR_WING_-1",code+"_SOLAR_WING_1"} or
        any(name==part for part,pivot in wing_drive_parents(code)))


def original_material(info):
    name=info["name"]
    old=bpy.data.materials.get(name)
    if old:
        return old
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    sh=mat.node_tree.nodes.get("Principled BSDF")
    data=info.get("pbrMetallicRoughness",{})
    color=data.get("baseColorFactor",(1,1,1,1))
    mat.diffuse_color=color
    sh.inputs["Base Color"].default_value=color
    sh.inputs["Metallic"].default_value=data.get("metallicFactor",1)
    sh.inputs["Roughness"].default_value=data.get("roughnessFactor",1)
    return mat


X = Vector((1,0,0))
Y = Vector((0,1,0))
Z = Vector((0,0,1))

# Millimetres on the 1:200 print. These reinforced dimensions are modelling
# choices. Both working shaft diameters and the flight-style axes are retained.
PITCH_FACE = 4.12
PITCH_FLOOR = 1.06
PITCH_BORE_RADIUS = 1.45
PITCH_PIN_RADIUS = 1.20
ROLL_JOURNAL_RADIUS = 1.46


def rectangle(half_width, half_height, bevel):
    w,h,b=half_width,half_height,bevel
    return [(w,-h+b),(w,h-b),(w-b,h),(-w+b,h),
            (-w,h-b),(-w,-h+b),(-w+b,-h),(w-b,-h)]


def loop(g, origin, u, v, outline):
    return [g.vertex(origin+u*x+v*y) for x,y in outline]


def circle(g,origin,u,v,radius):
    return loop(g,origin,u,v,[(radius*math.cos(i*math.tau/48),
                              radius*math.sin(i*math.tau/48)) for i in range(48)])


def walls(g,a,b,material,smooth=False):
    for i in range(len(a)):
        j=(i+1)%len(a)
        g.face((a[i],a[j],b[j],b[i]),material,smooth)


def transition(g,a,b,center,u,v,material):
    # Match different cross-section tessellations without coincident caps or
    # unwelded T-junctions. The two input rings have the same winding.
    def projected(ids):
        return np.array([[(Vector(g.vertices[k])-center).dot(axis) for axis in (u,v)] for k in ids])
    aa,bb=projected(a),projected(b)
    ua=aa/np.maximum(np.linalg.norm(aa,axis=1,keepdims=True),1e-8)
    ub=bb/np.maximum(np.linalg.norm(bb,axis=1,keepdims=True),1e-8)
    i,j=np.unravel_index(int(np.argmax(ua@ub.T)),(len(a),len(b)))
    a=a[i:]+a[:i];b=b[j:]+b[:j]
    def lengths(ids):
        p=projected(ids)
        row=np.cumsum(np.linalg.norm(np.roll(p,-1,axis=0)-p,axis=1))
        return np.append(row/row[-1],math.inf)
    la,lb=lengths(a),lengths(b)
    i=j=0
    while i<len(a) or j<len(b):
        left,right=a[i%len(a)],b[j%len(b)]
        if la[i]<=lb[j]:
            g.face((left,a[(i+1)%len(a)],right),material);i+=1
        else:
            g.face((left,b[(j+1)%len(b)],right),material);j+=1


def bearing_face(g,outer,inner,center,u,v,material):
    # A constrained planar annulus keeps the two pitch sockets open right up to
    # the shroud face. The input vertices also belong to the mating side walls.
    ids=outer+inner
    coords=[Vector(tuple((Vector(g.vertices[i])-center).dot(e) for e in (u,v))) for i in ids]
    borders=[]
    for start,count in ((0,len(outer)),(len(outer),len(inner))):
        borders+= [(start+j,start+(j+1)%count) for j in range(count)]
    vertices,_,faces,sources,_,_=delaunay_2d_cdt(coords,borders,[],0,1e-7)
    polygon=coords[len(outer):]
    def determinant(a,b):return a.x*b.y-a.y*b.x
    for face in faces:
        c=sum((vertices[j] for j in face),Vector((0,0)))/len(face)
        signs=[determinant(b-a,c-a) for a,b in zip(polygon,polygon[1:]+polygon[:1])]
        if min(signs)>=-1e-7 or max(signs)<=1e-7:continue
        tri=[ids[sources[j][0]] for j in face]
        a,b,c=[vertices[j] for j in face]
        if determinant(b-a,c-a)<0:tri.reverse()
        g.face(tri,material)


def fixed_bearing(g,tail):
    # One closed housing section with a real central bore. Its leading lip
    # intersects the fixed cone. Only the narrow working seam is visible.
    g.revolve((tail,0,0),X,[(-.21,2.97),(-.075,3.02),(.15,2.93),(1.28,2.51),
              (1.62,2.43),(1.68,2.37),(1.68,1.78),(1.59,1.72),(-.21,1.72)],
              "ivory",64,close=True)


def turntable(g,center,tail):
    # Single watertight shroud. A short axial journal and two blind transverse
    # bores are part of this mesh, so a cut section also shows how it assembles.
    rings=[]
    for x,hy,hz,b in ((center-2.58,3.78,2.87,.69),(center-2.40,PITCH_FACE,3.14,.64),
                       (center+3.27,PITCH_FACE,3.14,.64),(center+3.60,3.82,2.86,.70)):
        rings.append(loop(g,X*x,Y,Z,rectangle(hy,hz,b)))
    walls(g,rings[0],rings[1],"ivory")
    walls(g,rings[2],rings[3],"ivory")
    g.face(tuple(rings[-1]),"ivory")
    for j in range(8):
        k=(j+1)%8
        face=[rings[1][j],rings[1][k],rings[2][k],rings[2][j]]
        if j not in (0,4):
            g.face(face,"ivory")
            continue
        side=1 if j==0 else -1
        u=-side*X
        mouth=X*center+side*PITCH_FACE*Y
        rim=circle(g,mouth,u,Z,1.49)
        bearing_face(g,face,rim,mouth,u,Z,"ivory")
        bore=circle(g,mouth-side*.095*Y,u,Z,PITCH_BORE_RADIUS)
        bottom=circle(g,X*center+side*PITCH_FLOOR*Y,u,Z,PITCH_BORE_RADIUS)
        walls(g,rim,bore,"bound")
        walls(g,bore,bottom,"enamel",True)
        g.face(tuple(bottom),"enamel")
    shaft=[]
    # Keep the original bearing gauge. The gradual increase behind the fixed
    # collar reinforces the shoulder where the journal enters the housing.
    for x,r in ((tail+.23,1.34),(tail+.36,ROLL_JOURNAL_RADIUS),
                (tail+1.68,ROLL_JOURNAL_RADIUS),(tail+1.76,1.49),
                (tail+1.83,1.56),(center-2.58,1.70)):
        shaft.append(circle(g,X*x,Y,Z,r))
    g.face(tuple(reversed(shaft[0])),"alloy")
    for a,b in zip(shaft,shaft[1:]):
        walls(g,a,b,"alloy",True)
    bearing_face(g,rings[0],shaft[-1],X*(center-2.58),-Y,Z,"ivory")


def sleeve(g,center,side):
    # The solid covered root leads straight into the extension beam between
    # the two blankets in fig. 8B. The deployed shoulder has no external rods.
    u=-side*X
    def at(y):return X*center+Y*(side*y)
    pin=[circle(g,at(y),u,Z,r) for y,r in
         ((PITCH_FLOOR+.26,1.09),(PITCH_FLOOR+.40,PITCH_PIN_RADIUS),
          (PITCH_FACE+.22,PITCH_PIN_RADIUS))]
    g.face(tuple(reversed(pin[0])),"alloy")
    walls(g,pin[0],pin[1],"alloy",True);walls(g,pin[1],pin[2],"alloy",True)
    body=[loop(g,at(y),u,Z,rectangle(w,h,b)) for y,w,h,b in
          ((PITCH_FACE+.24,1.61,1.35,.48),(4.65,1.82,1.40,.42),(5.35,1.85,1.37,.37),
           (6.12,1.62,1.05,.25),(9.26,1.59,1.00,.22),(10.86,2.39,.90,.18))]
    bearing_face(g,body[0],pin[-1],at(PITCH_FACE+.24),-u,Z,"ivory")
    for a,b in zip(body,body[1:]):walls(g,a,b,"ivory")
    return body[-1]


def connect_native_array(g,source,code,side,throat):
    # The original V28 central spar meets each native wing differently. Remove
    # precisely the old inboard faces, weld the original material seams by XYZ
    # and stitch the remaining single open edge loop directly to the new sleeve.
    # No transition triangle has all vertices at |Y| >= 11, so rebuilding this
    # file again also recovers exactly the original array faces.
    name=code+"_SOLAR_WING_"+str(side)
    index,world=source.named[code,name]
    trans=np.asarray(world)
    center=source.named[code,"roll_"+code][1].translation.x
    records=[]
    mesh=source.doc["meshes"][source.nodes[index]["mesh"]]
    for prim in mesh["primitives"]:
        xyz=source.acc(prim["attributes"]["POSITION"])@trans[:3,:3].T+trans[:3,3]
        triangles=source.acc(prim["indices"]).reshape(-1,3)
        native=source.doc["materials"][prim["material"]]
        for face in triangles[(side*xyz[triangles,1]>=10.999).all(axis=1)]:
            raw=xyz[face]
            key=native["name"]
            central=np.abs(raw[:,0]-center).max()<=1.92 and np.min(side*raw[:,1])>=13.29
            if key=="Lab_charcoal" or central and ("wing_edge" in key or "cover_white" in key):
                key="charcoal"
            elif key not in g.palette:
                g.palette[key]=original_material(native)
            vertices=[tuple(map(float,p)) for p in raw.astype(np.float32)]
            first=min(range(3),key=vertices.__getitem__)
            records.append((key,vertices[first:]+vertices[:first]))
    # glTF groups by material and may rotate triangle indices. Use the same
    # cyclic starting corner and order when rebuilding independently of that
    # grouping. The original photovoltaic and frame faces are flat-shaded.
    cache={};edges={}
    for material,points in sorted(records):
        verts=[]
        for coord in points:
            pt=tuple(round(v,4) for v in coord)
            if pt not in cache:cache[pt]=g.vertex(coord)
            verts.append(cache[pt])
        g.face(tuple(verts),material)
        for a,b in zip(verts,verts[1:]+verts[:1]):
            if (b,a) in edges:del edges[b,a]
            else:edges[a,b]=True


    forward=dict(edges.keys())
    if not forward or len(forward)!=len(edges):
        raise ValueError(f"Invalid original wing opening in {name}")
    border=[next(iter(forward))]
    while forward[border[-1]]!=border[0]:
        border.append(forward[border[-1]])
        if len(border)>len(edges):raise ValueError(f"Unclosed native wing boundary in {name}")
    if len(border)!=len(edges):raise ValueError(f"Multiple native wing openings in {name}")
    transition(g,throat,border,X*center,-side*X,Z,"ivory")
    obj=g.finish()
    obj["surfaceFunction"]="retained-photovoltaic-wing"
    obj["inboardStructure"]="integral pitch journal, covered support, web and original span"
    return obj


def build_wings(code,station_path,root,coll,Geometry,empty,colors):
    source=Source(station_path)
    center=source.named[code,"roll_"+code][1].translation.x
    tail=81.0 if code=="WT" else 80.92
    def geom(name,parent=root):
        return Geometry(name,parent,(0,0,0),coll,colors)
    fixed=geom(code+"_Flight_wing_fixed_bearing")
    fixed_bearing(fixed,tail)
    fixed.finish()["surfaceFunction"]="solar-fixed-stator"
    moving=geom(wing_drive_parents(code)[0][0])
    turntable(moving,center,tail)
    moving.finish()["surfaceFunction"]="solar-module-axis-turntable"
    for label,side in (("L",-1),("R",1)):
        group=empty(code+"_Flight_wing_rotor_"+label,coll,root)
        group["surfaceFunction"]="solar-wing-pitch-assembly"
        wing=geom(code+"_SOLAR_WING_"+str(side),group)
        throat=sleeve(wing,center,side)
        connect_native_array(wing,source,code,side,throat)



def integrate_wing_drives(doc,binary):
    nodes=doc["nodes"]
    named={n["name"]:i for i,n in enumerate(nodes)}
    for code in ("WT","MT"):
        if "SURFACE_"+code not in named:
            continue
        ext=nodes[named["SURFACE_"+code]]
        for name,driver in wing_drive_parents(code):
            moving=named.get(name)
            if moving is None or moving not in ext.get("children",()):
                continue
            roll=nodes[named["roll_"+code]]
            pivot=nodes[named[driver]]
            offset=Vector(roll["translation"])
            if pivot is not roll:
                offset+=Vector(pivot["translation"])
            ext["children"].remove(moving)
            pivot.setdefault("children",[]).append(moving)
            nodes[moving]["translation"]=list(-offset)


def integrate_wing_drives_blender(scene):
    for code in ("WT","MT"):
        roll=scene.objects.get("roll_"+code)
        if not roll:
            continue
        for name,driver in wing_drive_parents(code):
            obj=scene.objects.get(name)
            pivot=scene.objects.get(driver)
            if obj and pivot and obj.parent!=pivot:
                offset=roll.location.copy()
                if pivot!=roll:offset+=pivot.location
                obj.parent=pivot
                obj.matrix_basis=Matrix.Translation(-offset)
