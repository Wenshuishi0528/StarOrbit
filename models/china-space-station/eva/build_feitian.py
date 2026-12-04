"""Create the editable Feitian EVA suit, independent restraint and Three.js GLB.

Blender -b -P build_feitian.py. Source proportions follow the 2023 National
Museum Feitian exhibit and CMSA's Shenzhou-12 photos. The optional cold-gas
attachment is a simulator design informed by NASA's SAFER, not flight equipment.
"""
import math
from pathlib import Path

import bpy
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree


HERE = Path(__file__).resolve().parent
ASSET = HERE.parents[2] / "assets" / "spacecraft" / "feitian-eva.glb"
ROOTS = []
MATS = {}
UP = Vector((0,0,1))


def v(point):
    # Author x, forward, height. Standard Blender glTF export maps -Y to +Z.
    return Vector((point[0], -point[1], point[2]))


def material(name, color, metal=0., rough=.65):
    mat=bpy.data.materials.new(name)
    mat.diffuse_color=(*color,1)
    mat.use_nodes=True
    shader=mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value=(*color,1)
    shader.inputs["Metallic"].default_value=metal
    shader.inputs["Roughness"].default_value=rough
    MATS[name]=mat


def node(name, parent=None, point=(0,0,0)):
    obj=bpy.data.objects.new(name,None)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent=parent
    obj.location=v(point) - (Vector(parent["_author_origin"]) if parent else Vector((0,0,0)))
    obj["_author_origin"]=tuple(v(point))
    obj.empty_display_size=.06
    if parent is None:
        ROOTS.append(obj)
    return obj


def attach(obj,parent,point):
    obj.parent=parent
    obj.location=Vector(point)-Vector(parent["_author_origin"])
    return obj


def mesh(name, parent, coords, faces, mat, smooth=True, per_face=None):
    geo=bpy.data.meshes.new(name)
    origin=Vector(parent["_author_origin"])
    geo.from_pydata([p-origin for p in coords],[],faces)
    geo.update()
    obj=bpy.data.objects.new(name,geo)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent=parent
    names=mat if isinstance(mat,tuple) else (mat,)
    for style in names:
        geo.materials.append(MATS[style])
    for i,face in enumerate(geo.polygons):
        face.use_smooth=smooth
        if per_face:
            face.material_index=per_face[i]
    return obj


def axes(direction):
    n=direction.normalized()
    u=Vector((1,0,0)) if abs(n.x)<.86 else Vector((0,1,0))
    u=(u-n*n.dot(u)).normalized()
    return u,n.cross(u)


def loft(name,parent,first,last,sections,mat,wrinkle=0.,phase=0.,sides=28,panels=None,clock=None):
    """Variable elliptical sections along a seam, with restrained fabric folds."""
    a,b=v(first),v(last)
    u,w=axes(b-a)
    coords=[];faces=[];indices=[]
    for t,rx,ry in sections:
        cross=math.sin(math.pi*t)**.7 if 0<t<1 else 0.
        c=a.lerp(b,t)
        for i in range(sides):
            h=math.tau*i/sides+(clock(t) if clock else 0.)
            # Slow lateral meander, compressed ridges and fine irregular
            # crumples. The integer angular harmonics close at the seam.
            crease=t*31+2.8*math.sin(h*2+phase+t*6)+1.4*math.sin(h*4-t*9)
            ridge=math.sin(crease)+.31*math.cos(2*crease)+.12*math.sin(3*crease)
            cloth=noise.noise(Vector((4.2*math.cos(h),4.2*math.sin(h),15*t+phase)))
            fold=wrinkle*cross*(.51*ridge+.76*cloth+.26*math.sin(t*61+2.3*math.sin(h*3-5*t)))
            coords.append(c+u*((rx+fold)*math.cos(h))+w*((ry+fold)*math.sin(h)))
    for j in range(len(sections)-1):
        for i in range(sides):
            k=(i+1)%sides
            faces.append((j*sides+i,j*sides+k,(j+1)*sides+k,(j+1)*sides+i))
            indices.append(panels((sections[j][0]+sections[j+1][0])*.5,math.tau*(i+.5)/sides) if panels else 0)
    faces.extend((tuple(reversed(range(sides))),tuple(range(len(coords)-sides,len(coords)))))
    return mesh(name,parent,coords,faces,mat,per_face=indices+[0,0])


def sections(profile,steps):
    result=[]
    for n in range(steps+1):
        t=n/steps
        j=next(i for i in range(len(profile)-1) if t<=profile[i+1][0]+1e-8)
        a,b=profile[j:j+2]
        f=(t-a[0])/(b[0]-a[0])
        result.append((t,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f))
    return result


def box(name,parent,where,size,mat,bevel=.009):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o=bpy.context.object;o.name=name
    for vert in o.data.vertices:
        vert.co.x*=size[0];vert.co.y*=size[1];vert.co.z*=size[2]
    attach(o,parent,v(where));o.data.materials.append(MATS[mat])
    if bevel:
        mod=o.modifiers.new("Edge radii","BEVEL")
        mod.width=bevel;mod.segments=3
        bpy.ops.object.modifier_apply(modifier=mod.name)
        mod=o.modifiers.new("Panel normals","WEIGHTED_NORMAL")
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return o


def ellipsoid(name,parent,where,radii,mat):
    extent=max(radii)
    segments,rings=(36,20) if extent>.14 else (24,12) if extent>.055 else (16,9)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments,ring_count=rings)
    o=bpy.context.object;o.name=name
    for vert in o.data.vertices:
        vert.co.x*=radii[0];vert.co.y*=radii[1];vert.co.z*=radii[2]
    attach(o,parent,v(where));o.data.materials.append(MATS[mat])
    for face in o.data.polygons:face.use_smooth=True
    return o


def path(name,parent,points,r,mat,sides=10,closed=False):
    line=[v(p) for p in points];coords=[];faces=[]
    if closed:
        line.append(line[0])
    for i,pt in enumerate(line):
        f=(line[min(i+1,len(line)-1)]-line[max(i-1,0)]).normalized()
        if closed and (i==0 or i==len(line)-1): f=(line[1]-line[-2]).normalized()
        u,w=axes(f)
        for k in range(sides):
            a=k*math.tau/sides
            coords.append(pt+r*(u*math.cos(a)+w*math.sin(a)))
    for j in range(len(line)-1):
        for i in range(sides):
            k=(i+1)%sides;faces.append((j*sides+i,j*sides+k,(j+1)*sides+k,(j+1)*sides+i))
    return mesh(name,parent,coords,faces,mat)


def ellipse(name,parent,c,rx,ry,tube,mat):
    path(name,parent,[(c[0]+rx*math.cos(t*math.tau/52),c[1]+ry*math.sin(t*math.tau/52),c[2]) for t in range(52)],tube,mat,closed=True)


def start():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version=0
    for name,tone,metal,rough in [
        ("Outer weave",(.78,.768,.72),.02,.84),("Joint fabric",(.70,.72,.725),.12,.70),
        ("Piping",(.585,.595,.605),.12,.68),("Restrained red",(.57,.012,.024),.03,.61),
        ("Warm fabric",(.90,.885,.822),.08,.72),("Ceramic white",(.82,.839,.845),.18,.40),
        ("Charcoal rubber",(.045,.054,.061),.05,.77),("Alloy",(.43,.49,.52),.68,.37),
        ("Polished rim",(.65,.68,.65),.72,.25),("Visor gold",(.80,.397,.079),.90,.085),
        ("Glass",(.034,.106,.155),.32,.18),("Signal red",(.84,.018,.028),.02,.55),
        ("Flag gold",(.98,.70,.034),.05,.46),("Tether orange",(.93,.265,.048),.06,.52),
    ]:material(name,tone,metal,rough)
    return node("EVA_SUIT")


def visor(helmet):
    # Domed tinted shell clipped to a softly squared opening. The optical
    # coating is vertex-coloured so it remains legible in unlit orbit views.
    gold=MATS["Visor gold"]
    attr=gold.node_tree.nodes.new("ShaderNodeVertexColor");attr.layer_name="Coating"
    gold.node_tree.links.new(attr.outputs["Color"],gold.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
    front=.089;zc=1.605
    def point(h,t):
        shape=lambda z: math.copysign(abs(z)**.94,z)
        return (.174*t*shape(math.cos(h)),front+.15*math.sqrt(max(0,1-.90*t*t)),zc+.160*t*shape(math.sin(h)))
    loops=18;sides=64;coords=[v(point(0,0))];polys=[]
    for j in range(1,loops+1):
        for i in range(sides):coords.append(v(point(i*math.tau/sides,j/loops)))
    for i in range(sides):polys.append((0,1+i,1+(i+1)%sides))
    for j in range(1,loops):
        for i in range(sides):
            k=(i+1)%sides;lo=1+(j-1)*sides;hi=lo+sides
            polys.append((lo+i,hi+i,hi+k,lo+k))
    o=mesh("Gold optical sunshade",helmet,coords,polys,"Visor gold")
    color=o.data.color_attributes.new(name="Coating",type="FLOAT_COLOR",domain="POINT")
    for i,pt in enumerate(coords):
        h=(pt.z-zc)/.157
        brightness=.67+.24*h-.14*math.exp(-((h+.18)/.18)**2)
        color.data[i].color=(brightness,.605*brightness,.22*brightness,1)
    border=[point(i*math.tau/80,1) for i in range(80)]
    path("Gold seal",helmet,border,.0068,"Polished rim",closed=True)
    outer=[(x*1.047,y-.008,zc+(h-zc)*1.047) for x,y,h in border]
    path("Face opening gasket",helmet,outer,.012,"Charcoal rubber",closed=True)
    outer=[(x*1.09,y-.019,zc+(h-zc)*1.086) for x,y,h in border]
    path("Helmet aperture hem",helmet,outer,.012,"Warm fabric",closed=True)


def drum(name,parent,x,f,h,r,depth,mat,sides=24):
    # Turned part facing forward, with chamfered edges.
    return loft(name,parent,(x,f-depth/2,h),(x,f+depth/2,h),
                [(0,.88*r,.88*r),(.12,r,r),(.86,r,r),(1,.90*r,.90*r)],mat,sides=sides)


def ring(name,parent,center,rx,rz,r,mat):
    x,f,h=center
    pts=[(x+rx*math.cos(a*math.tau/36),f,h+rz*math.sin(a*math.tau/36)) for a in range(36)]
    path(name,parent,pts,r,mat,8,True)


def torso(suit):
    body=node("EVA_TORSO",suit,(0,0,.91))
    loft("Hard upper torso thermal cover",body,(0,-.005,.76),(0,.006,1.53),
         sections([(0,.174,.127),(.1,.209,.163),(.27,.202,.167),(.40,.213,.178),
         (.6,.228,.187),(.82,.246,.155),(.89,.220,.128),(.94,.196,.107),(1,.157,.099)],59),
         "Outer weave",.016,phase=.30,sides=68)
    ellipse("Waist join",body,(0,0,.914),.206,.168,.007,"Piping")
    for side in (-1,1):
        pts=[(side*x,f,h) for x,f,h in [(.125,.129,1.449),(.154,.137,1.406),
              (.163,.14,1.34),(.165,.145,1.265),(.163,.134,1.192)]]
        path("Reinforced shoulder seam",body,pts,.009,"Warm fabric")
        path("Shoulder topstitch",body,[(x,f+.008,h) for x,f,h in pts],.0017,"Piping",6)
    # Offset chest unit, guarded selector and lower service manifold.
    face=node("EVA_CHEST_CONTROL",body,(-.040,.178,1.286))
    box("Chest pocket backing",face,(-.042,.171,1.277),(.179,.081,.203),"Warm fabric",.025)
    box("Recessed selector well",face,(-.035,.219,1.252),(.102,.025,.068),"Piping",.012)
    drum("Selector barrel",face,-.035,.234,1.251,.023,.016,"Charcoal rubber")
    for i in range(4):
        a=i*math.pi/2
        end=(-.035+.026*math.cos(a),.247,1.251+.026*math.sin(a))
        loft("Fluted selector",face,(-.035,.247,1.251),end,
             [(0,.010,.007),(.64,.005,.007),(1,.003,.005)],"Ceramic white",sides=8)
    drum("Temperature setting rim",face,-.035,.217,1.316,.023,.017,"Alloy")
    drum("Setting knob",face,-.035,.230,1.316,.015,.018,"Ceramic white")
    box("Status glass",face,(-.094,.212,1.310),(.037,.007,.043),"Glass",.003)
    for i in range(4):
        box("Meter graduations",face,(-.098,.2165,1.296+i*.008),(.022-i*.003,.003,.002),"Warm fabric",.0004)
    for side in (-1,1):
        for i in range(4):
            box("Collar hinge segment",body,(side*(i+.5)*.017,.159,1.403),(.015,.030,.027),"Alloy",.003)
    box("Guarded oxygen block",body,(.107,.168,1.097),(.15,.087,.106),"Joint fabric",.015)
    for j in range(3):
        x=.062+j*.049
        drum("Oxygen control socket",body,x,.213,1.115,.022,.02,"Alloy")
        drum("Control",body,x,.228,1.115,.015,.02,["Warm fabric","Charcoal rubber","Glass"][j])
        box("Guard",body,(x,.218,1.074),(.042,.034,.029),"Ceramic white",.006)
        box("Valve index",body,(x,.236,1.074),(.009,.002,.005),"Signal red" if j==2 else "Charcoal rubber",.0007)
    drum("Harness anchor",body,.083,.176,1.273,.027,.022,"Charcoal rubber")
    path("Harness hook",body,[(.078,.20,1.291),(.069,.20,1.276),(.118,.208,1.220),
         (.135,.21,1.237),(.103,.201,1.267),(.080,.201,1.276)],.006,"Polished rim")
    path("Controller line",body,[(.124,.20,1.228),(.161,.194,1.197),(.169,.182,1.14)],.006,"Charcoal rubber")
    box("Utility bag",body,(-.125,.143,1.081),(.113,.073,.120),"Outer weave",.024)
    flap=box("Diagonal flap",body,(-.120,.179,1.094),(.022,.014,.104),"Warm fabric",.004)
    flap.rotation_euler.y=.52
    drum("Lower chest service bearing",body,0,.179,1.010,.035,.029,"Alloy")
    drum("Pressure service cap",body,0,.201,1.01,.027,.025,"Glass")
    helmet=node("EVA_HELMET",body,(0,-.014,1.429))
    ellipse("Pressure neck bearing",helmet,(0,-.003,1.434),.154,.151,.018,"Alloy")
    ellipse("Padded neck seal",helmet,(0,-.002,1.449),.163,.153,.016,"Warm fabric")
    ellipsoid("Pressure helmet",helmet,(0,-.010,1.616),(.196,.177,.188),"Ceramic white")
    visor(node("EVA_CLOSED_VISOR",helmet,(0,.10,1.61)))
    for side in (-1,1):
        x=side*.196
        box("Lamp fairing cover",helmet,(x,.026,1.624),(.054,.133,.151),"Warm fabric",.013)
        box("Inset lamp tray",helmet,(x,.095,1.624),(.047,.016,.132),"Alloy",.008)
        for i in range(4):
            h=1.576+.032*i
            drum("Sealed light socket",helmet,x,.108,h,.014,.014,"Charcoal rubber",18)
            ring("Lens bezel",helmet,(x,.116,h),.012,.012,.0016,"Polished rim")
            ellipsoid("Lamp lens",helmet,(x,.116,h),(.010,.006,.010),"Glass" if i>=2 else "Ceramic white")
        for h in (1.567,1.681):
            for dx in (-.016,.016):
                drum("Tray pin",helmet,x+dx,.105,h,.0026,.004,"Polished rim",8)
        ellipsoid("Visor pivot",helmet,(x,.028,1.716),(.014,.019,.018),"Alloy")
        path("Lamp lock",helmet,[(x,.080,1.692),(x,.072,1.711),(x,.030,1.717),
             (side*.166,.024,1.717)],.005,"Alloy")
        pts=[(side*.201*math.cos(a*math.pi/36),.028,1.618+.187*math.sin(a*math.pi/36)) for a in range(2,19)]
        path("Crown edging",helmet,pts,.005,"Warm fabric",8)
    return body


def flag_patch(parent,side):
    # Cloth appliqué with all five embroidered stars, correctly clocked
    # toward the large star. A small raised edge keeps the flag readable.
    x=side*.264;f=.104;z0=1.333
    box("Flag patch white hem",parent,(x,f-.002,z0),(.096,.010,.066),"Warm fabric",.004)
    box("National flag field",parent,(x,f+.004,z0),(.091,.008,.061),"Signal red",.002)
    for cx,cy,r in ((5,5,3),(10,2,1),(12,4,1),(12,7,1),(10,9,1)):
        angle=math.pi/2 if r==3 else math.atan2(cy-5,5-cx)
        tx=x+(cx-15)*.003;tz=z0+(10-cy)*.003
        boundary=[]
        for k in range(10):
            a=angle+k*math.pi/5;rad=.003*r*(1 if k%2==0 else .381966)
            boundary.append(v((tx+rad*math.cos(a),f+.0085,tz+rad*math.sin(a))))
        mesh("Embroidered star",parent,[v((tx,f+.0086,tz)),*boundary],
             [(0,k+1,(k+1)%10+1) for k in range(10)],"Flag gold",False)


def mission_patch(parent):
    x=-.264;f=.106;h=1.334
    box("Feitian embroidered patch",parent,(x,f,h),(.087,.010,.049),"Flag gold",.005)
    # 飞天 in raised red thread, no font or texture dependencies.
    strokes=[[(-8,3),(-4,3),(-4,0),(-3,-3),(-2,-4),(-1,-2)],
             [(-1,2),(-3,.5)],[(-3.4,0),(-1.4,-1)],
             [(1,3),(7,3)],[(.25,.5),(8,.5)],[(4,3),(3.7,.4),(3,-1.5),(1.7,-3),(.3,-4)],
             [(4,.4),(5.4,-2),(7.9,-3.7)]]
    for pts in strokes:
        path("Red silk script",parent,[(x+.0043*a,f+.006,h+.0043*b) for a,b in pts],
             .00165,"Restrained red",6)


def hand(glove,side,wr):
    x,f,h=wr
    # Padded back tapering towards the knuckles. Finger tubes have separate
    # bent phalanges, a smaller little finger, grip inserts and an opposed thumb.
    loft("Pressure gauntlet",glove,wr,(x,f+.022,h-.095),
         sections([(0,.057,.057),(.24,.053,.057),(.65,.045,.061),
                   (.92,.035,.055),(1,.026,.047)],15),"Outer weave",.005,side,sides=30)
    for i,drop in enumerate((.071,.077,.069,.055)):
        y=f+.061-i*.025
        base=(x+side*.009,y,h-.078)
        hinge=(x+side*.012,y+.006,h-.080-.64*drop)
        end=(x-side*.020,y+.007,h-.08-drop)
        loft("Finger proximal pad",glove,base,hinge,
             [(0,.022,.014),(.45,.023,.013),(.55,.019,.012),(1,.017,.012)],
             "Warm fabric",sides=12)
        ellipsoid("Finger flex",glove,hinge,(.017,.012,.016),"Outer weave")
        loft("Distal phalanx",glove,hinge,end,
             [(0,.013,.015),(.65,.013,.014),(.81,.012,.013),(1,.009,.009)],"Warm fabric",sides=12)
        ellipsoid("Silicone finger pad",glove,end,(.013,.011,.012),"Charcoal rubber" if i<2 else "Piping")
        path("Finger welting",glove,[(x+side*.030,y,h-.088),(x+side*.031,y+.003,h-.080-.33*drop),
             (x+side*.028,y+.006,hinge[2])],.0018,"Piping",6)
    pts=[(x+side*u,f+df,h-.051) for u,df in [(.025,-.040),(.044,-.016),(.049,.011),(.045,.035),(.032,.059)]]
    path("Sewn knuckle binding",glove,pts,.0028,"Warm fabric",8)
    thumb=[(x-side*.022,f+.043,h-.029),(x-side*.047,f+.074,h-.060),
           (x-side*.052,f+.068,h-.10)]
    for a,b in zip(thumb,thumb[1:]):
        loft("Thumb gusset",glove,a,b,[(0,.022,.019),(.64,.020,.017),(1,.014,.014)],
             "Warm fabric",sides=14)
    ellipsoid("Thumb bend",glove,thumb[1],(.019,.017,.018),"Outer weave")
    ellipsoid("Thumb grip",glove,thumb[2],(.014,.014,.013),"Charcoal rubber")


def arm(body,side):
    lab="L" if side>0 else "R"
    sh=(side*.216,-.003,1.384);el=(side*.295,.007,1.105)
    wr=(side*.313,.074,.905)
    upper=node("EVA_SHOULDER_"+lab,body,sh)
    elbow=node("EVA_ELBOW_"+lab,upper,el)
    glove=node("EVA_HAND_"+lab,elbow,wr)
    upper_profile=[(0,.073,.091),(.12,.107,.104),(.32,.108,.103),(.55,.098,.10),(.73,.096,.092),(1,.080,.079)]
    def bands(t,h):
        return 1 if .32<t<.42 or .51<t<.61 else 0
    loft("Upper sleeve with rank bands",upper,sh,el,sections(upper_profile,53),
         ("Outer weave","Restrained red"),.012,side,panels=bands,sides=40)
    label=node("EVA_INSIGNIA_"+lab,upper,(side*.264,.104,1.333))
    if side>0:flag_patch(label,side)
    else:mission_patch(label)
    label.rotation_euler.z=side*.27
    ellipsoid("Elbow pressure bellows",elbow,el,(.085,.085,.083),"Outer weave")
    loft("Forearm thermal cover",elbow,el,wr,sections([(0,.082,.080),(.17,.089,.090),
         (.5,.086,.085),(.68,.081,.081),(.86,.074,.073),(1,.061,.065)],46),
         "Outer weave",.015,-side,sides=40)
    loft("Turned-back cuff",glove,(wr[0],wr[1]-.012,wr[2]+.044),(wr[0],wr[1]+.002,wr[2]+.006),
         sections([(0,.080,.080),(.18,.082,.083),(.9,.067,.069),(1,.066,.067)],9),
         "Outer weave",.004,side,sides=32)
    loft("Glove locking ring",glove,(wr[0],wr[1]-.008,wr[2]+.026),(wr[0],wr[1]+.006,wr[2]-.004),
         [(0,.061,.060),(.2,.065,.062),(.72,.065,.062),(1,.057,.057)],"Alloy")
    hand(glove,side,wr)


def leg(suit,side):
    lab="L" if side>0 else "R";x=side*.112
    hip=(x,-.005,.881);knee=(side*.123,.009,.475);ankle=(side*.119,.001,.157)
    thigh=node("EVA_HIP_"+lab,suit,hip);shin=node("EVA_KNEE_"+lab,thigh,knee)
    boot=node("EVA_BOOT_"+lab,shin,ankle)
    def stripe_clock(t):
        theta=.36+1.38*min(1,math.sin(t*math.pi)*1.2)
        return theta if side>0 else math.pi-theta
    def red(t,a):
        return int(.035<t<.97 and abs(math.atan2(math.sin(a),math.cos(a)))<.20)
    loft("Thigh cover and identification stripe",thigh,hip,knee,sections([(0,.103,.121),
         (.12,.115,.126),(.51,.116,.122),(.8,.108,.112),(1,.098,.100)],57),
         ("Outer weave","Restrained red"),.013,side,sides=54,panels=red,clock=stripe_clock)
    loft("Knee bellows",shin,(knee[0],.006,.38),(knee[0],.007,.572),
         sections([(0,.050,.057),(.2,.084,.092),(.44,.108,.112),(.58,.105,.111),
                   (.79,.086,.094),(1,.046,.054)],31),"Outer weave",.006,phase=side,sides=40)
    loft("Calf insulation",shin,(knee[0],.009,.514),ankle,sections([(0,.101,.106),
         (.15,.109,.112),(.46,.101,.105),(.75,.094,.101),(.91,.091,.094),(1,.075,.079)],49),
         "Outer weave",.013,phase=.9*side,sides=40)
    path("Side seam",shin,[(side*(.123+dx),.015,h) for dx,h in
         [(.102,.502),(.109,.45),(.108,.392),(.095,.35),(.10,.315),(.095,.252),(.088,.195)]],
         .0036,"Warm fabric",8)
    ellipse("Ankle binding",shin,(ankle[0],.001,.191),.092,.095,.004,"Piping")
    if side<0:
        # The clipped webbing travels with the leg so it cannot swing free.
        ring("Safety D ring",thigh,(-.182,.103,.838),.018,.024,.004,"Alloy")
        strap=[(-.184,.107,.831),(-.194,.128,.80),(-.213,.131,.73),(-.231,.119,.627),
               (-.225,.108,.57),(-.218,.120,.552),(-.208,.134,.546),(-.194,.145,.551),
               (-.185,.15,.567),(-.175,.15,.64)]
        path("Orange restraint loop",thigh,strap,.012,"Tether orange",10)
        ring("Tether latch",thigh,(-.173,.152,.656),.016,.020,.004,"Polished rim")
        box("High visibility webbing",thigh,(-.174,.144,.747),(.023,.014,.145),"Tether orange",.004)
        box("Lock pawl",thigh,(-.173,.152,.683),(.032,.015,.019),"Alloy",.003)
    loft("Boot ankle gaiter",boot,(ankle[0],0,.089),(ankle[0],.002,.205),
         sections([(0,.066,.079),(.30,.073,.077),(.7,.067,.072),(1,.069,.077)],12),
         "Warm fabric",.003)
    ellipsoid("Insulated shoe",boot,(ankle[0],.048,.082),(.072,.123,.067),"Warm fabric")
    # Rounded toe and narrower heel. Preserve the measured contact plane.
    coords=[];faces=[];ids=[]
    for j,(z,k) in enumerate(((.002,.91),(.007,.985),(.019,1),(.023,.98),(.038,.996),(.047,.956),(.063,.90))):
        for i in range(44):
            a=i*math.tau/44
            s=math.sin(a);c=math.cos(a)
            x=.071*(1.-.05*s)*k*math.copysign(abs(c)**.65,c)
            f=-.120*k*math.copysign(abs(s)**.76,s)
            coords.append(v((ankle[0]+x,.048+f,z)))
            if j:
                idx=(j-1)*44+i;adj=idx+1 if i<43 else idx-43
                faces.append((idx,adj,adj+44,idx+44))
                ids.append(0 if j<3 else (1 if j==3 else 2))
    faces.extend((tuple(reversed(range(44))),tuple(range(264,308))))
    mesh("Boot edge and rolled rand",boot,coords,faces,("Piping","Alloy","Warm fabric"),per_face=ids+[0,2])
    for f in (-.045,-.016,.018,.054,.095,.132):
        width=.091 if abs(f-.048)>.08 else .114
        box("Sole tread",boot,(ankle[0],f,.005),(width,.009,.010),"Charcoal rubber",.003)
    pts=[(ankle[0]+.063*math.cos(a*math.pi/22),.104,.08+.061*math.sin(a*math.pi/22))
         for a in range(23)]
    path("Boot toe binding",boot,pts,.0025,"Piping",8)
    for s in (-1,1):
        path("Boot gaiter stitching",boot,[(ankle[0]+s*dx,f,z) for dx,f,z in
             [(.068,-.002,.172),(.074,.010,.134),(.066,.03,.107),(.072,.054,.087),(.07,.070,.060)]],
             .0024,"Piping",8)


def rcs(suit,side,lab):
    # Folded position in boot coordinates. In the application the carriage
    # slides on the diagonal rail until the nozzle rectangle centres on the
    # virtual rigid-body COM. See station-eva-rcs.js and station-eva-scene.mjs.
    fold=(side*.285,-.18,1.10)
    origin=(side*.216,-.249,1.10)
    pod=node("EVA_PACK_"+lab,suit,fold)
    pod["role"]="simulatedColdGasPack"
    pod["deployedXYZ"]=[side*.405,1.10,-.06]
    rail=node("EVA_RAIL_"+lab,suit,origin)
    delta=v(fold)-v(origin)
    box("Sliding supply beam",rail,(origin[0],origin[1],origin[2]+delta.length/2),
        (.037,.036,delta.length),"Alloy",.004)
    box("Rail guide",rail,(origin[0],origin[1],origin[2]+delta.length*.23),
        (.049,.048,delta.length*.46),"Ceramic white",.005)
    rail.rotation_euler=UP.rotation_difference(delta.normalized()).to_euler()
    box("Gas distribution manifold",pod,fold,(.058,.058,.148),"Ceramic white",.007)
    box("Manifold stripe",pod,fold,(.059,.059,.013),"Restrained red",.003)
    for j in (-1,1):
        pt=(fold[0],fold[1],1.10+j*.083)
        box("RCS valve block",pod,pt,(.059,.059,.059),"Charcoal rubber",.007)
        for k,axis in enumerate(((side,0,0),(0,0,j),(0,1,0),(0,-1,0))):
            p=v(pt);n=v(axis);u,w=axes(n)
            coords=[];faces=[];mats=[];sides=16
            for distance,radius in [(.028,.014),(.042,.022),(.045,.022),(.045,.019),(.032,.008)]:
                for idx in range(sides):
                    a=math.tau*idx/sides
                    coords.append(p+n*distance+radius*(math.cos(a)*u+math.sin(a)*w))
            for ring_id in range(4):
                for idx in range(sides):
                    a=ring_id*sides+idx
                    b=ring_id*sides+((idx+1)%sides)
                    faces.append((a,b,b+sides,a+sides))
                    mats.append(0)
            faces.append(tuple(range(4*sides,5*sides)))
            mats.append(1)
            mesh("RCS nozzle lip and throat",pod,coords,faces,("Polished rim","Charcoal rubber"),
                 per_face=mats)
            idx=(8 if side>0 else 0)+(4 if j>0 else 0)+k
            aperture=node("EVA_JET_%02d"%idx,pod,[a+.045*b for a,b in zip(pt,axis)])
            aperture.rotation_euler=UP.rotation_difference(n).to_euler()
            aperture.empty_display_size=.006


def backpack(body):
    pack=node("EVA_LIFE_SUPPORT",body,(0,-.153,1.26))
    box("PLSS structural envelope",pack,(0,-.209,1.33),(.482,.23,.747),"Piping",.037)
    box("Rear loading hatch",pack,(0,-.232,1.356),(.462,.220,.752),"Outer weave",.043)
    box("Upper thermal flap",pack,(0,-.224,1.683),(.452,.218,.118),"Warm fabric",.036)
    box("Lower service panel",pack,(0,-.341,1.110),(.370,.028,.169),"Warm fabric",.016)
    # Stitched quilt with diamond cells on the broad flat panel.
    coords=[];faces=[]
    for row in range(46):
        for col in range(37):
            x=(col-18)*.010;h=1.205+row*.010
            d=math.sin((col+row)*math.pi/12)*math.sin((col-row)*math.pi/12)
            puff=.0055*abs(d)**.58+.0017*noise.noise(Vector((x*67,h*36,5)))
            coords.append(v((x,-.344-puff,h)))
            if row and col:
                i=row*37+col
                faces.append((i,i-37,i-38,i-1))
    mesh("Quilted insulation",pack,coords,faces,"Outer weave")
    for side in (-1,1):
        x=side*.096
        drum("Vent recess",pack,x,-.355,1.116,.032,.009,"Charcoal rubber")
        ring("Service vent bezel",pack,(x,-.361,1.116),.032,.032,.003,"Polished rim")
        for j in (-1,0,1):
            box("Grille bar",pack,(x,-.361,1.116+.013*j),(.056,.006,.004),"Alloy",.001)
        path("Rear edge binding",pack,[(side*.187,-.344,1.04),(side*.187,-.344,1.66),
             (side*.172,-.341,1.692),(0,-.341,1.692)],.005,"Piping")
        box("Hatch side seam",pack,(side*.241,-.249,1.349),(.010,.016,.637),"Alloy",.003)
        for h in (1.265,1.536,1.642):
            box("Keeper foot",pack,(side*.188,-.346,h),(.029,.012,.051),"Charcoal rubber",.003)
            box("Rear keeper",pack,(side*.188,-.351,h),(.026,.015,.030),"Alloy",.003)
            box("Hinge pad",pack,(side*.242,-.249,h),(.015,.042,.039),"Alloy",.006)
            box("Side catch",pack,(side*.250,-.249,h),(.012,.025,.021),"Ceramic white",.004)
        for i in range(2):
            strip=box("Rear red chevron",pack,(side*.091,-.350,1.52+i*.048),
                      (.157,.008,.026),"Restrained red",.003)
            strip.rotation_euler.y=side*math.radians(17)
    box("Cold gas attachment carrier",pack,(0,-.23,1.015),(.463,.188,.128),"Alloy",.024)
    box("Rescue electronics cover",pack,(0,-.331,1.029),(.361,.051,.07),"Ceramic white",.014)
    for side,lab in ((1,"L"),(-1,"R")):rcs(body.parent,side,lab)


def restraint():
    deck=node("EVA_FOOT_RESTRAINT")
    deck["units"]="metres"
    deck["soleContacts"]=[-.119,.119]
    mount=node("EVA_ARM_MOUNT_DATUM",deck,(0,0,-.230))
    mount["mountConvention"]="Three.js +Y toward astronaut and +Z forward; feet at Y=0"
    loft("Arm side mounting boss",deck,(0,0,-.23),(0,0,-.199),
         [(0,.084,.084),(.12,.090,.090),(.85,.090,.090),(1,.080,.080)],"Alloy")
    loft("Footstand stalk",deck,(0,0,-.204),(0,.007,-.075),
         [(0,.058,.058),(.16,.064,.064),(.25,.046,.046),(.87,.044,.044),(1,.062,.062)],"Ceramic white")
    box("Footstand crossbeam",deck,(0,.013,-.053),(.388,.062,.063),"Alloy",.010)
    for side in (-1,1):
        x=side*.119
        box("Heel plate",deck,(x,-.037,-.017),(.159,.091,.034),"Alloy",.008)
        box("Toe plate",deck,(x,.124,-.017),(.160,.103,.034),"Alloy",.008)
        for across in (-.069,.069):
            box("Open footplate rail",deck,(x+across,.04,-.025),(.020,.134,.030),"Alloy",.006)
        # Follow the instep above the boot rather than crossing its insulation.
        path("Toe bail",deck,[(x-.083,.135,-.010),(x-.083,.136,.048),(x-.065,.126,.105),
             (x-.047,.123,.132),(x-.025,.123,.146),(x+.025,.123,.146),(x+.047,.123,.132),
             (x+.065,.126,.105),(x+.083,.136,.048),(x+.083,.135,-.010)],.0085,"Ceramic white",12)
        path("Heel retainer",deck,[(x-.080,-.066,-.008),(x-.087,-.069,.012),
             (x-.081,-.094,.046),(x+.081,-.094,.046),(x+.087,-.069,.012),
             (x+.080,-.066,-.008)],.008,"Alloy",12)
        box("Release tab",deck,(x+side*.084,-.042,.018),(.020,.045,.015),"Tether orange",.004)


def choreograph():
    # Local rotations only. The application controls the astronaut's root path.
    # Primary flex is about local X. The polarities follow Blender's -Y front.
    controls={o.name:o for o in bpy.data.objects if o.name.startswith(('EVA_SHOULDER_','EVA_ELBOW_',
              'EVA_HAND_','EVA_HIP_','EVA_KNEE_','EVA_BOOT_','EVA_HELMET','EVA_TORSO'))}
    def pose(clip,t):
        breath=math.sin(t*math.tau)
        air=0. if clip=="EVA_Stand" else 1.
        floating=clip=="EVA_Float"
        result={"EVA_HELMET":(0,0,0),"EVA_TORSO":(0,0,0)}
        for side,lab in ((1,"L"),(-1,"R")):
            wave=math.sin(t*math.tau+side)
            # Keep elbows ahead of the jets. Tuck hands and hips for
            # passage through the narrow Tianhe rim. Stand has fixed boots.
            result["EVA_SHOULDER_"+lab]=(-(23+6*side if floating else 10)+wave,side*3,0)
            result["EVA_ELBOW_"+lab]=(-(40+4*side if floating else 21)+2*wave,side*8,-28*side)
            result["EVA_HAND_"+lab]=(4*air,0,side*5*air)
            result["EVA_HIP_"+lab]=(air*((-20+10*side if floating else -9+3*side)+2*wave),
                                    -side*3 if floating else 0,0)
            result["EVA_KNEE_"+lab]=(air*((38-9*side if floating else 15-4*side)+3*wave),0,0)
            result["EVA_BOOT_"+lab]=(-4*air-3*air*breath,0,0)
        return result
    for clip in ("EVA_Exit","EVA_Float","EVA_Stand","EVA_Ingress"):
        for name,o in controls.items():
            anim=o.animation_data_create()
            anim.action=bpy.data.actions.new(clip+" "+name)
            action=anim.action
            for f in (1,13,25,37,49):
                o.rotation_mode="XYZ"
                o.rotation_euler=tuple(math.radians(x) for x in pose(clip,(f-1)/48)[name])
                o.keyframe_insert("rotation_euler",frame=f,group="Suit movement")
            anim.action=None
            track=anim.nla_tracks.new()
            track.name=clip
            track.strips.new(clip,1,action)
            o.rotation_euler=(0,0,0)
    for o in controls.values():
        o.animation_data.use_nla=False
        o.rotation_euler=(0,0,0)
    bpy.context.scene.frame_start=1
    bpy.context.scene.frame_end=49
    bpy.context.scene.render.fps=24
    bpy.context.scene.frame_set(1)


def finish_suit(suit):
    # Bake short-range self-occlusion into the fabric's vertex albedo. Keep
    # articulated limbs in separate visibility groups so, for example, an
    # arm's shadow is not painted onto the chest when the arm moves.
    parts=[o for o in suit.children_recursive if o.type=="MESH"]
    groups={}
    for o in parts:
        branch=o
        while branch.parent!=suit and not branch.name.startswith(("EVA_SHOULDER_",)):
            branch=branch.parent
        groups.setdefault(branch,[]).append(o)
    samples=[]
    for i in range(28):
        az=i*2.39996323
        r=math.sqrt((i+.5)/28)
        samples.append((r*math.cos(az),r*math.sin(az),math.sqrt(1-r*r)))
    materials={}
    for name,metal,rough in [("Thermal cover",.02,.77),("Couplings",.54,.32),
                             ("Optical elements",.35,.20)]:
        material(name,(1.,1.,1.),metal,rough)
        m=MATS[name]
        attr=m.node_tree.nodes.new("ShaderNodeVertexColor")
        attr.layer_name="Coating"
        m.node_tree.links.new(attr.outputs["Color"],m.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
        materials[name]=m
    bpy.context.view_layer.update()
    for group in groups.values():
        points=[];faces=[]
        for o in group:
            o.data.calc_loop_triangles()
            start=len(points)
            points.extend(o.matrix_world @ p.co for p in o.data.vertices)
            faces.extend(tuple(start+i for i in tri.vertices) for tri in o.data.loop_triangles)
        tree=BVHTree.FromPolygons(points,faces,all_triangles=True)
        for o in group:
            data=o.data
            if data.materials[0].name=="Visor gold":continue
            occlusion=[]
            for vert in data.vertices:
                p=o.matrix_world @ vert.co
                n=(o.matrix_world.to_3x3() @ vert.normal).normalized()
                u,w=axes(n)
                p+=.0006*n
                hits=0
                for x,y,z in samples:
                    _,_,_,d=tree.ray_cast(p,x*u+y*w+z*n,.105)
                    if d is not None:hits+=1-d/.105
                occlusion.append(max(.32,1.-1.32*hits/len(samples)))
            # Smooth the finite-sample estimate while retaining tight seams.
            sums=occlusion.copy()
            weights=[1.]*len(sums)
            for edge in data.edges:
                i,j=edge.vertices
                weight=.12*min(1.,.015/max(1e-5,(data.vertices[i].co-data.vertices[j].co).length))
                sums[i]+=weight*occlusion[j]
                sums[j]+=weight*occlusion[i]
                weights[i]+=weight;weights[j]+=weight
            coating=data.color_attributes.new(name="Coating",type="FLOAT_COLOR",domain="CORNER")
            for poly in data.polygons:
                base=data.materials[poly.material_index].diffuse_color
                for index in poly.loop_indices:
                    vi=data.loops[index].vertex_index
                    ao=sums[vi]/weights[vi]
                    coating.data[index].color=(base[0]*ao,base[1]*ao,base[2]*ao,1)
            for i,src in enumerate(list(data.materials)):
                style="Thermal cover"
                if src.name in ("Polished rim","Alloy"):style="Couplings"
                if src.name=="Glass":style="Optical elements"
                data.materials[i]=materials[style]


def export():
    bpy.context.scene.world=bpy.data.worlds.new("Suit studio")
    bpy.context.scene.world.color=(.23,.25,.27)
    # Each named control is editable in Blender. Merge decorative meshes only
    # in the runtime asset to keep the number of draw calls low.
    for obj in bpy.data.objects:
        if "_author_origin" in obj:del obj["_author_origin"]
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active=bpy.data.objects["EVA_SUIT"]
    for area in bpy.context.screen.areas:
        if area.type=="VIEW_3D":
            area.spaces.active.region_3d.view_distance=2.7
            area.spaces.active.region_3d.view_location=(0,0,.95)
            area.spaces.active.region_3d.view_rotation=(.735,.603,-.197,-.238)
            area.spaces.active.shading.color_type="MATERIAL"
            area.spaces.active.overlay.show_extras=False
    bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"Feitian-EVA.blend"),compress=True)
    for parent in [o for o in bpy.data.objects if o.type == "EMPTY"]:
        children=[o for o in parent.children if o.type=="MESH"]
        if len(children)<2:continue
        bpy.ops.object.select_all(action="DESELECT")
        for o in children:o.select_set(True)
        bpy.context.view_layer.objects.active=children[0]
        bpy.ops.object.join()
        bpy.context.object.name=parent.name+"_geometry"
    ASSET.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(ASSET),export_format="GLB",export_yup=True,
        export_extras=True,export_animations=True,export_animation_mode="NLA_TRACKS",
        export_optimize_animation_keep_anim_object=True,
        export_cameras=False,export_lights=False,export_texcoords=False)


if __name__=="__main__":
    suit=start()
    suit["units"]="metres"
    suit["lifeSupport"]="Feitian-inspired orbital EVA suit"
    suit["coldGasPack"]="simulated optional rescue equipment"
    body=torso(suit)
    backpack(body)
    for side in (-1,1):
        arm(body,side)
        leg(suit,side)
    restraint()
    finish_suit(suit)
    choreograph()
    export()
