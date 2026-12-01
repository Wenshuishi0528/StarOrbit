"""Create the editable Feitian EVA suit, independent restraint and Three.js GLB.

Blender -b -P build_feitian.py. Source proportions follow the 2023 National
Museum Feitian exhibit and CMSA's Shenzhou-12 photos. The optional cold-gas
attachment is a simulator design informed by NASA's SAFER, not flight equipment.
"""
import math
from pathlib import Path

import bpy
from mathutils import Vector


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
            fold=wrinkle*cross*(.55+.45*math.sin(1.9*h+phase+t*5)**2)*(
                .63*math.sin(t*36+1.45*math.sin(3*h+t*4+phase)+1.8*math.sin(7*t+phase))
                +.37*math.sin(t*57-2.4*math.sin(2*h-t*3+phase)))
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
        ("Outer weave",(.855,.852,.805),.06,.80),("Joint fabric",(.70,.72,.725),.12,.70),
        ("Piping",(.585,.595,.605),.12,.68),("Restrained red",(.67,.025,.045),.05,.62),
        ("Warm fabric",(.90,.885,.822),.08,.72),("Ceramic white",(.82,.839,.845),.18,.40),
        ("Charcoal rubber",(.045,.054,.061),.05,.77),("Alloy",(.43,.49,.52),.68,.37),
        ("Polished rim",(.65,.68,.65),.72,.25),("Visor gold",(.80,.397,.079),.66,.15),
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
        shape=lambda z: math.copysign(abs(z)**.82,z)
        return (.174*t*shape(math.cos(h)),front+.127*math.sqrt(max(0,1-.90*t*t)),zc+.157*t*shape(math.sin(h)))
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
        brightness=.67+.19*h+.15*math.sin(h*2.5+.2)-.15*math.exp(-((h+.22)/.17)**2)
        color.data[i].color=(brightness,.52*brightness,.115*brightness,1)
    border=[point(i*math.tau/80,1) for i in range(80)]
    path("Gold seal",helmet,border,.0068,"Polished rim",closed=True)
    outer=[(x*1.047,y-.008,zc+(h-zc)*1.047) for x,y,h in border]
    path("Face opening gasket",helmet,outer,.012,"Charcoal rubber",closed=True)
    outer=[(x*1.09,y-.019,zc+(h-zc)*1.086) for x,y,h in border]
    path("Helmet aperture hem",helmet,outer,.012,"Warm fabric",closed=True)


def torso(suit):
    body=node("EVA_TORSO",suit,(0,0,.91))
    loft("Hard upper torso thermal cover",body,(0,-.005,.76),(0,.006,1.53),
         sections([(0,.171,.142),(.10,.201,.158),(.23,.190,.164),(.35,.197,.173),
         (.50,.215,.181),(.69,.232,.181),(.81,.246,.166),(.91,.220,.148),(1,.143,.127)],36),
         "Outer weave",.009,phase=.30,sides=44)
    for h,rx,ry in ((.85,.194,.159),(.97,.195,.168),(1.43,.174,.155)):
        ellipse("Structural torso seam",body,(0,0,h),rx,ry,.007,"Piping")
    for side in (-1,1):
        x=side*.168
        box("Waist utility pouch",body,(x,.134,1.003),(.106,.076,.105),"Outer weave",.017)
        box("Fold-over pouch flap",body,(x,.177,1.027),(.105,.025,.043),"Warm fabric",.008)
        path("Shoulder cover seam",body,[(side*.145,.112,1.449),(side*.173,.106,1.398),
             (side*.205,.096,1.31),(side*.217,.070,1.236)],.0055,"Piping")
    face=node("EVA_CHEST_CONTROL",body,(.014,.183,1.22))
    box("Instrument carrier",face,(.012,.174,1.233),(.218,.077,.220),"Warm fabric",.027)
    box("Instrument fascia",face,(.012,.217,1.225),(.178,.014,.161),"Ceramic white",.010)
    box("Display bezel",face,(.009,.230,1.258),(.099,.017,.047),"Charcoal rubber",.004)
    box("Display glass",face,(.009,.241,1.259),(.079,.004,.027),"Glass",.002)
    for x in (-.034,.01,.054):
        ellipsoid("Tactile instrument key",face,(x,.236,1.204),(.011,.009,.011),"Alloy")
    box("Emergency control cover",face,(.066,.233,1.247),(.021,.013,.031),"Signal red",.004)
    box("Instrument brow",face,(.008,.234,1.291),(.142,.024,.010),"Alloy",.004)
    for x in (-.066,.071):
        for h in (1.164,1.285):ellipsoid("Fastener",face,(x,.228,h),(.004,.006,.004),"Alloy")
    path("Oxygen service hose",body,[(-.099,.177,1.198),(-.138,.190,1.18),(-.152,.185,1.141),
         (-.143,.174,1.105),(-.122,.166,1.078)],.012,"Charcoal rubber")
    for side in (-1,1):
        x=side*.145
        path("Chest harness underlay",body,[(side*.104,.104,1.476),(side*.131,.133,1.424),
             (x,.151,1.350),(x,.155,1.279)],.011,"Piping")
        path("Webbing stitch",body,[(side*.104,.114,1.476),(side*.131,.143,1.424),
             (x,.161,1.350),(x,.165,1.279)],.006,"Warm fabric")
        ellipsoid("Lower chest umbilical flange",body,(side*.082,.171,1.072),(.029,.012,.027),"Alloy")
        ellipsoid("Service valve cap",body,(side*.082,.182,1.074),(.020,.009,.019),
                  "Glass" if side>0 else "Charcoal rubber")
        path("Pocket flap seam",body,[(side*.118,.187,1.022),(side*.151,.191,1.016),
             (side*.181,.186,1.015),(side*.203,.182,1.020)],.0022,"Piping")
    box("Waist belt buckle",body,(0,.176,.977),(.072,.026,.038),"Alloy",.007)
    box("Buckle gate",body,(0,.192,.978),(.044,.008,.022),"Charcoal rubber",.003)
    path("Tether lanyard",body,[(-.150,.135,1.008),(-.183,.158,.939),(-.190,.174,.829),
         (-.184,.169,.790),(-.164,.167,.774),(-.146,.163,.807),(-.144,.159,.849)],
         .009,"Tether orange")
    ellipsoid("Lanyard steel clasp",body,(-.144,.16,.854),(.014,.012,.025),"Alloy")
    helmet=node("EVA_HELMET",body,(0,-.014,1.429))
    ellipse("Pressure neck bearing",helmet,(0,-.003,1.434),.154,.151,.018,"Alloy")
    ellipse("Padded neck seal",helmet,(0,-.002,1.449),.163,.153,.016,"Warm fabric")
    ellipsoid("Pressure helmet",helmet,(0,-.010,1.616),(.196,.177,.188),"Ceramic white")
    visor(node("EVA_CLOSED_VISOR",helmet,(0,.10,1.61)))
    for side in (-1,1):
        ear=(side*.187,.027,1.622)
        box("Helmet systems fairing",helmet,ear,(.055,.122,.137),"Outer weave",.016)
        for h in (1.58,1.622,1.665):
            ellipsoid("Helmet lamp rim",helmet,(side*.202,.084,h),(.022,.018,.021),"Alloy")
            ellipsoid("Helmet lamp lens",helmet,(side*.203,.097,h),(.017,.008,.016),"Glass")
    return body


def flag_patch(parent,side):
    # Cloth appliqué with all five embroidered stars, correctly clocked
    # toward the large star. A small raised edge keeps the flag readable.
    x=side*.264;f=.103;z0=1.333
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


def arm(body,side):
    lab="L" if side>0 else "R"
    sh=(side*.216,-.003,1.384);el=(side*.295,.007,1.105)
    wr=(side*.313,.074,.905)
    upper=node("EVA_SHOULDER_"+lab,body,sh)
    elbow=node("EVA_ELBOW_"+lab,upper,el)
    glove=node("EVA_HAND_"+lab,elbow,wr)
    upper_profile=[(0,.073,.091),(.12,.107,.104),(.32,.108,.103),(.56,.093,.092),(.78,.083,.082),(1,.069,.068)]
    def bands(t,h):
        return 1 if .31<t<.39 or .48<t<.58 else 0
    loft("Upper sleeve with rank bands",upper,sh,el,sections(upper_profile,33),
         ("Outer weave","Restrained red"),.006,side,panels=bands)
    if side>0:flag_patch(upper,side)
    else:
        box("Gold flight badge",upper,(side*.280,.075,1.330),(.074,.012,.033),"Flag gold",.004)
        box("Flight badge embroidery",upper,(side*.280,.082,1.329),(.045,.004,.006),"Restrained red",.002)
    ellipsoid("Elbow pressure bellows",elbow,el,(.079,.081,.078),"Joint fabric")
    loft("Forearm thermal cover",elbow,el,wr,sections([(0,.071,.073),(.17,.085,.089),
         (.50,.079,.084),(.73,.069,.072),(1,.056,.059)],25),"Outer weave",.008,-side)
    loft("Glove locking ring",glove,(wr[0],wr[1]-.008,wr[2]+.026),(wr[0],wr[1]+.006,wr[2]-.004),
         [(0,.061,.060),(.2,.065,.062),(.72,.065,.062),(1,.057,.057)],"Alloy")
    ellipsoid("Gauntlet palm",glove,(wr[0],wr[1]+.021,.859),(.055,.042,.065),"Warm fabric")
    for i in range(4):
        f=wr[1]+.033-i*.015
        x=wr[0]+side*(.017+i*.002)
        ellipsoid("Articulated glove finger",glove,(x,f,.814+i*.003),(.027,.010,.035-i*.002),"Warm fabric")
        ellipsoid("Fingertip grip",glove,(x-side*.010,f+.004,.787+i*.004),(.014,.008,.012),"Charcoal rubber")
    ellipsoid("Thumb",glove,(wr[0]-side*.040,wr[1]+.039,.847),(.022,.022,.040),"Warm fabric")


def leg(suit,side):
    lab="L" if side>0 else "R";x=side*.112
    hip=(x,-.005,.881);knee=(side*.123,.009,.475);ankle=(side*.119,.001,.157)
    thigh=node("EVA_HIP_"+lab,suit,hip);shin=node("EVA_KNEE_"+lab,thigh,knee)
    boot=node("EVA_BOOT_"+lab,shin,ankle)
    def stripe_clock(t):
        theta=1.39-.88*math.sin(math.pi*t)
        return theta if side>0 else math.pi-theta
    def red(t,a):
        return int(.11<t<.90 and abs(math.atan2(math.sin(a),math.cos(a)))<.16)
    loft("Thigh cover and identification stripe",thigh,hip,knee,sections([(0,.097,.119),
         (.12,.106,.123),(.43,.101,.113),(.75,.089,.099),(1,.077,.084)],34),
         ("Outer weave","Restrained red"),.007,side,sides=44,panels=red,clock=stripe_clock)
    ellipsoid("Knee bellows",shin,knee,(.083,.085,.080),"Joint fabric")
    loft("Lower leg cover",shin,knee,ankle,sections([(0,.081,.083),(.16,.087,.093),
         (.45,.086,.096),(.72,.075,.083),(1,.064,.074)],32),"Outer weave",.008,phase=.9*side)
    loft("Boot ankle gaiter",boot,(ankle[0],0,.089),(ankle[0],.002,.205),
         sections([(0,.066,.079),(.30,.073,.077),(.7,.067,.072),(1,.069,.077)],12),
         "Warm fabric",.003)
    ellipsoid("Insulated shoe",boot,(ankle[0],.048,.082),(.072,.123,.067),"Warm fabric")
    box("Moulded boot sole",boot,(ankle[0],.048,.022),(.146,.240,.044),"Piping",.014)
    for f in (-.048,-.016,.018,.054,.095,.137):box("Sole tread",boot,(ankle[0],f,.006),(.122,.009,.010),"Charcoal rubber",.003)
    path("Toe seam",boot,[(ankle[0]-.066,.064,.065),(ankle[0]-.047,.128,.070),
         (ankle[0],.153,.069),(ankle[0]+.047,.128,.070),(ankle[0]+.066,.064,.065)],.0035,"Piping")


def backpack(body):
    pack=node("EVA_LIFE_SUPPORT",body,(0,-.153,1.26))
    box("PLSS structural envelope",pack,(0,-.208,1.258),(.478,.240,.647),"Piping",.044)
    box("Quilted rear loading hatch",pack,(0,-.246,1.286),(.467,.232,.624),"Outer weave",.041)
    box("Upper thermal flap",pack,(0,-.244,1.550),(.452,.224,.110),"Warm fabric",.033)
    box("Lower service panel",pack,(0,-.362,1.122),(.373,.028,.166),"Warm fabric",.016)
    for x in (-.171,.171):
        for h in (1.083,1.154):box("Hatch keeper",pack,(x,-.382,h),(.018,.012,.033),"Alloy",.003)
    # Red textile shoulder/back identifiers are distinct from the gas equipment.
    for sign in (-1,1):
        for i in range(2):
            strip=box("Rear red chevron",pack,(sign*.104,-.365,1.43+i*.048),(.174,.008,.027),"Restrained red",.003)
            strip.rotation_euler.y=sign*math.radians(17)
    box("Cold gas attachment carrier",pack,(0,-.262,1.012),(.463,.194,.133),"Alloy",.020)
    box("Rescue electronics cover",pack,(0,-.345,1.040),(.396,.065,.158),"Ceramic white",.015)
    for side,lab in ((1,"L"),(-1,"R")):
        wing=node("EVA_PACK_"+lab,pack,(side*.231,-.201,1.10))
        wing["role"]="simulatedColdGasPack"
        wing["deploymentAxisThree"]="Y"
        wing["openAngleDeg"]=-side*68.
        ellipsoid("Deployment hinge",wing,(side*.230,-.201,1.10),(.025,.030,.128),"Alloy")
        box("Rescue jet enclosure",wing,(side*.249,-.287,1.101),(.090,.194,.249),"Ceramic white",.022)
        box("Rescue box thermal skin",wing,(side*.297,-.277,1.102),(.012,.144,.173),"Warm fabric",.004)
        for z0 in (1.035,1.169):
            box("Thruster outlet recess",wing,(side*.249,-.385,z0),(.056,.009,.043),"Charcoal rubber",.006)
            ellipsoid("Thruster nozzle",wing,(side*.249,-.391,z0),(.016,.007,.014),"Alloy")
            ellipsoid("Nozzle throat",wing,(side*.249,-.397,z0),(.009,.003,.008),"Charcoal rubber")
        for f in (-.230,-.335):
            box("Rescue panel retaining screw",wing,(side*.304,f,1.176),(.007,.011,.011),"Alloy",.003)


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
        reach=(1-t if clip=="EVA_Ingress" else t) if clip in ("EVA_Exit","EVA_Ingress") else 0.
        result={"EVA_HELMET":(4*air+.7*breath,0,(2+6*air)*breath),"EVA_TORSO":(0,0,0)}
        for side,lab in ((1,"L"),(-1,"R")):
            shoulder=8+.8*breath if not air else (28+12*side+43*reach+6*breath)
            knee=(18-6*side+5*breath)*air+(14+3*side)*reach
            result["EVA_SHOULDER_"+lab]=(-shoulder,-side*(3+13*air+11*reach),-side*7*reach)
            result["EVA_ELBOW_"+lab]=(-9-34*air-9*breath*air-12*reach,0,side*7*air)
            result["EVA_HAND_"+lab]=(4*air+4*reach,0,side*5*air)
            result["EVA_HIP_"+lab]=(-air*(10-4*side)-18*reach,-side*5*air,0)
            result["EVA_KNEE_"+lab]=(knee,0,0)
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
        export_cameras=False,export_lights=False)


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
    choreograph()
    export()
