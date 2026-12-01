"""Visual reconstruction of Tianhe's two large-arm end effectors.

Hu et al. (10.1360/SST-2021-0507), figures 2, 3, 35, 36, 37; Zhu et al.
(10.16708/j.cnki.1000-758X.2023.0071), figs. 4, 7; and Zhang et al.
(10.15918/j.tbit1001-0645.2023.059), figs. 1–2. Nested sections, shell
proportions and exposed thermal finishes are reconstructed, not engineering CAD.
Dimensions here are StarOrbit drawing units (5 per metre).
"""

import math
from mathutils import Matrix, Quaternion, Vector
from mathutils.geometry import delaunay_2d_cdt
from tianhe_blanket import cover

X, Y, Z = (Vector(v) for v in ((1, 0, 0), (0, 1, 0), (0, 0, 1)))
TAU = math.tau
DRAW = .25
WIRE_Z = .57
WIRE_R = .016
PIN_R = .064
RING_R = .80
START_ANGLE = 86
TWIST = 116
ADAPTER_BACK = -.665
PIN_TIP = 1.3525
ADAPTER_R = 1.5375
LOCK_ANGLES = tuple(math.radians(i) for i in (45, 135, 225, 315))
FIDUCIAL = Vector((-1.325,.300,.055))
LATCH_R = 1.116
LATCH_TRAVEL = -.126
ROLLER_R = .029
SPREAD_DEG = 13


def interface():
    return {"drawTravel": DRAW, "wireOpenZ": WIRE_Z, "capturePinGrooveZ": WIRE_Z + DRAW,
            "capturePinRadius": PIN_R, "capturePinTipZ": PIN_TIP, "adapterBackZ": ADAPTER_BACK,
            "adapterRadius": ADAPTER_R}


def radial(angle):
    return Vector((math.cos(angle), math.sin(angle), 0))


def arc_solid(g, c, angle, span, profile, material, seg=16):
    """Machined arc or thermal shroud: a radial/axial section swept through an angle."""
    c = Vector(c)
    rows = []
    for j in range(seg + 1):
        r = radial(angle + span*(j/seg - .5))
        rows.append([g.vertex(c + r*radius + Z*z) for radius, z in profile])
    for a, b in zip(rows, rows[1:]):
        for i in range(len(a)):
            k = (i+1) % len(a)
            g.face((a[i], b[i], b[k], a[k]), material, abs(profile[k][1]-profile[i][1]) > .06)
    g.face(tuple(reversed(rows[0])), material)
    g.face(tuple(rows[-1]), material)


def fasteners(g, c, radius, count, axis, extent, color):
    for i in range(count):
        g.cuff(c + radial(TAU*i/count)*radius, axis, .021, extent, color, 8)


def make_wrist_eye(g, c, base, make_child, parent, origin):
    # Figure 3 separates the stereoscopic heads and their lamps. Set the real
    # camera at an optical pupil and keep a direct view of the off-axis target.
    # GB/T 47446 (2026), figure 7: the left measurement lens optical axis passes
    # through the eccentric fiducial's projection, 265 by 60 mm from the pin.
    eye = c + Vector((FIDUCIAL.x,0,2.05))
    forward = -Z
    right = Y.cross(-forward).normalized()
    up = (-forward).cross(right)
    orientation = Matrix((right, up, -forward)).transposed().to_quaternion()
    # Braced camera shelf; the connector and cable loop occupy one service valley.
    g.box(eye + Vector((.35,0,.27)), (.81,.89,.11), "silver", .04)
    for y in (-.38,.38):
        g.tube(c+Vector((-.94,y,1.42)), eye+Vector((.03,y,.25)), .055,"chassis",12)
    for sign in (-1,1):
        e = eye + Y*(FIDUCIAL.y*sign)
        g.box(e - forward*.12, (.44,.40,.36), "paint", .065)
        g.cuff(e,forward,.12,.143,"dark",24)
        g.hoop(e+forward*.07,forward,.148,.101,.052,"silver",28)
        g.cuff(e+forward*.082,forward,.018,.100,"optics",24)
        lamp = e + Vector((-.19,0,.31))
        g.tube(e+Z*.09,lamp,.064,"chassis",12)
        g.cuff(lamp,forward,.14,.178,"paint",24)
        g.hoop(lamp+forward*.084,forward,.177,.141,.034,"chassis",24)
        g.cuff(lamp+forward*.086,forward,.014,.14,"lamp",24)
    g.polyline([eye+Y*.40+Z*.20,eye+Y*.54+Z*.14,eye+Y*.57-Z*.02,
                c+Vector((-1.18,.50,.74)),c+Vector((-.99,.43,.96))],.032,"fabric")
    point = eye + Y*FIDUCIAL.y + forward*.11
    camera = make_child("BASE_CAMERA" if base else "WRIST_CAMERA",parent,point-origin)
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = orientation


def wire_path(start_angle, fraction, level_offset):
    delta = math.radians(START_ANGLE + TWIST*fraction)
    r = PIN_R + WIRE_R
    tangent_angle = math.acos(r/RING_R)
    start, end = RING_R*radial(start_angle), RING_R*radial(start_angle+delta)
    arc = max(0, delta-2*tangent_angle)
    flat_len = math.sqrt(RING_R*RING_R-r*r)
    first = radial(start_angle+tangent_angle)*r
    last = radial(start_angle+delta-tangent_angle)*r
    line_len = 2*flat_len + arc*r
    # Fixed endpoints stay on the fixed and rotary rings. When a rod is inside,
    # the taut middle portion follows its circumference. Increase sampling near
    # the bending zone without moving either end off its ring.
    path = []
    for j in range(33):
        u = j/32
        u = .5 + math.copysign(.5*(2*abs(u-.5))**1.65,u-.5)
        travel = u*line_len
        if arc == 0:
            p = start.lerp(end,u)
        elif travel < flat_len:
            p = start.lerp(first,travel/flat_len)
        elif travel <= flat_len+arc*r:
            p = radial(start_angle+tangent_angle+(travel-flat_len)/r)*r
        else:
            p = last.lerp(end,(travel-flat_len-arc*r)/flat_len)
        path.append(p + Z*(WIRE_Z+level_offset+(u-.5)*.086))
    return path


def wire_vertices(path):
    vertices = []
    for i, c in enumerate(path):
        tangent = (path[min(i+1,len(path)-1)]-path[max(i-1,0)]).normalized()
        u = tangent.cross(Z).normalized()
        v = tangent.cross(u)
        for k in range(10):
            a = TAU*k/10
            vertices.append(c+WIRE_R*(u*math.cos(a)+v*math.sin(a)))
    return vertices


def make_wire(g, node, angle, level, base):
    mesh = type(g)(node.name+"_tendon",node,(0,0,0),g.collection,g.palette)
    vertices = wire_vertices(wire_path(angle,0,level))
    for v in vertices:
        mesh.vertex(v)
    for i in range(len(vertices)//10 - 1):
        for k in range(10):
            a, b = 10*i+k, 10*i+(k+1)%10
            mesh.face((a,b,b+10,a+10),"wire",True)
    mesh.face(tuple(reversed(range(10))), "wire")
    mesh.face(tuple(range(len(vertices)-10,len(vertices))),"wire")
    obj=mesh.finish()
    obj.shape_key_add(name="Basis")
    for progress, name in ((.25,"SNARE_25"),(.5,"SNARE_50"),(.75,"SNARE_75"),(1,"SNARED")):
        key=obj.shape_key_add(name=name)
        key.value=1 if base and name=="SNARED" else 0
        for pt, v in zip(key.data,wire_vertices(wire_path(angle,progress,level))):
            pt.co=v


def grapple(g, c, base, make_child, parent, origin):
    prefix = "BASE_" if base else ""
    draw = make_child(prefix+"DRAW",parent,c-origin+Z*(DRAW if base else 0))
    draw["drawTravel"]=DRAW
    draw["restPosition"]=tuple(c-origin)
    draw["restClosure"]=int(base)
    carriage=type(g)(draw.name+"_carriage",draw,(0,0,0),g.collection,g.palette)
    # The fixed and rotating annuli occupy a relieved track in the bore. Their
    # exposed inner walls support both ends of every taut cable at each stage.
    carriage.hoop(Z*(WIRE_Z-.068),Z,.911,.725,.122,"chassis",64)
    carriage.hoop(Z*(WIRE_Z-.116),Z,.764,.716,.019,"paint",64)
    rotor=make_child(prefix+"SNARE_RING",draw,(0,0,0))
    rotor["twistDeg"]=TWIST
    rotor["restQuaternion"]=(0.,0.,0.,1.)
    rotor["restClosure"]=int(base)
    if base:
        rotor.rotation_euler.z=math.radians(TWIST)
    rotary=type(g)(rotor.name+"_metal",rotor,(0,0,0),g.collection,g.palette)
    rotary.hoop(Z*(WIRE_Z+.074),Z,.911,.728,.132,"chassis",64)
    rotary.hoop(Z*(WIRE_Z+.127),Z,.764,.721,.019,"paint",64)
    for i in range(3):
        a = math.radians(30)+i*TAU/3
        normal=radial(a)
        fixed=normal*.760 + Z*(WIRE_Z+(i-1)*.025-.043)
        carriage.box(fixed,(.074,.107,.036),"graphite",.007,a)
        stop=a+math.radians(START_ANGLE)
        c0 = radial(stop)*.761 + Z*(WIRE_Z+(i-1)*.025+.046)
        rotary.box(c0,(.073,.102,.036),"graphite",.007,stop)
        node=make_child(prefix+"GRIP_"+str(i+1),draw,(0,0,0))
        make_wire(g,node,a,(i-1)*.025,base)
    rotary.finish()
    carriage.finish()


def latch(g,c,base,i,a,make_child,parent,origin):
    n,t=radial(a),radial(a+math.pi/2)
    suffix=("BASE_LOCK_" if base else "LOCK_")+str(i+1)
    node=make_child(suffix,parent,c-origin+Z*(LATCH_TRAVEL if base else 0))
    node["closure"]=(0.,0.,LATCH_TRAVEL)
    node["restPosition"]=tuple(c-origin)
    node["restClosure"]=int(base)
    head=type(g)(node.name+"_roller_carrier",node,(0,0,0),g.collection,g.palette)
    # An open yoke with two side cheeks is visible in each petal-shaped pocket.
    # The upper flared section stays behind the face after the full lock stroke.
    # The backbone steps outwards behind the pivot pair so that its inner edge
    # clears the barrel lip during the final axial stroke.
    head.box(n*(LATCH_R+.046) + Z*.346,(.286,.420,.137),"chassis",.034,a)
    for edge in (-1,1):
        head.box(n*LATCH_R+t*(edge*.170)+Z*.246,(.160,.052,.175),"paint",.017,a)
    head.box(n*LATCH_R+Z*.188,(.152,.300,.072),"graphite",.018,a)
    for sign, side in ((-1,"LEFT"),(1,"RIGHT")):
        pivot=n*(LATCH_R+sign*.040)+Z*.140
        spread=-sign*SPREAD_DEG
        joint=make_child(suffix+"_"+side,node,pivot)
        joint["axis"]=tuple(t)
        joint["spreadDeg"]=spread
        joint["restQuaternion"]=(0.,0.,0.,1.)
        joint["restClosure"]=int(base)
        if base:
            joint.rotation_mode="QUATERNION"
            joint.rotation_quaternion=Quaternion(t,math.radians(spread))
        delta=n*sign*.010-Z*.110
        link=type(g)(joint.name+"_link",joint,(0,0,0),g.collection,g.palette)
        for edge in (-1,1):
            off=t*(.074*edge)
            link.tube(off,delta+off,.022,"chassis",16)
            link.cuff(off,t,.024,.033,"silver",20)
            link.cuff(delta+off,t,.019,.020,"silver",16)
        link.finish()
        roller=type(g)(joint.name+"_roller",joint,(0,0,0),g.collection,g.palette)
        roller.cuff(delta,t,.130,ROLLER_R,"paint",64)
        roller.finish()
    head.finish()


def latch_seat(g,n,t,side):
    # The inner sloping surface is tangent to the actual spread roller at hard
    # dock. A roller entering axially clears it before spreading under the lip.
    tilt=math.radians(SPREAD_DEG)
    end_r=.040+.010*math.cos(tilt)+.110*math.sin(tilt)
    end_z=.140+LATCH_TRAVEL+.010*math.sin(tilt)-.110*math.cos(tilt)
    contact_r=end_r+ROLLER_R*math.cos(math.pi/4)
    contact_z=end_z-ROLLER_R*math.sin(math.pi/4)
    za,zb=contact_z-.022,contact_z+.032
    section=[(contact_r+za-contact_z,za),(.149,za),(.149,zb),
             (contact_r+zb-contact_z,zb)]
    edges=[]
    for end in (-.212,.212):
        edges.append([g.vertex(n*(LATCH_R+side*r)+t*end+Z*z) for r,z in section])
    lo,hi=edges
    for i in range(len(lo)):
        j=(i+1)%len(lo)
        face=(lo[i],lo[j],hi[j],hi[i])
        g.face(face if side<0 else tuple(reversed(face)),"paint")
    g.face(tuple(lo) if side>0 else tuple(reversed(lo)),"chassis")
    g.face(tuple(hi) if side<0 else tuple(reversed(hi)),"chassis")


def pod_face(g, c, a):
    # In the July 2021 in-orbit face-on view each longitudinal volume ends in a
    # separate, dark rounded lobe. Its bright, thin perimeter is plainly visible.
    n, t = radial(a), radial(a+math.pi/2)
    # Each silver-edged lobe is an actual recessed lock pocket. The cold dark
    # bases, the thin foil lip, the machined return and the fork are different
    # layers. The circumferential face can be seen even at a grazing angle.
    rows = []
    shape=((1.245,.508,.436,.235,1),(1.245,.498,.423,.130,1),
           (1.24,.479,.406,.121,1),(1.203,.356,.301,.183,.79),
           (1.196,.342,.285,.268,.73),(1.235,.311,.266,.407,.73),
           (1.235,.285,.228,.465,.75))
    for center_radius,rx,ry,z,power in shape:
        pts=[]
        for i in range(48):
            w=TAU*i/48
            x=math.copysign(abs(math.cos(w))**power,math.cos(w))
            y=math.copysign(abs(math.sin(w))**power,math.sin(w))
            pts.append(g.vertex(c+n*(center_radius+rx*x)+t*ry*y+Z*(z+.011*x*y)))
        rows.append(pts)
    for row,mat in enumerate(("hem","silver","graphite","chassis","shadow","chassis")):
        a0,b0=rows[row],rows[row+1]
        for i in range(48):
            j=(i+1)%48
            g.face((a0[i],b0[i],b0[j],a0[j]),mat,row in (0,3,4,5))
    # Only the back of the cavity is capped; the lock carrier extends out of it.
    g.face(tuple(reversed(rows[-1])),"shadow")
    for sign in (-1,1):
        p=c+n*1.209+t*(sign*.246)
        g.box(p+Z*.369,(.340,.041,.084),"chassis",.012,a)
        p=c+n*1.440+t*(sign*.143)
        g.cuff(p+Z*.299,Z,.036,.041,"chassis",18)
        g.cuff(p+Z*.282,Z,.005,.021,"graphite",12)


def front(g, c):
    # The video frame at 26.3 s shows a shallow dark disk in front of the four
    # pod ends; the aperture sits down inside its rim. No gold funnel or square
    # guide blocks project in front of the ring.
    for a in LOCK_ANGLES:
        pod_face(g,c,a)
    g.revolve(c,Z,[(.014,.842),(.050,.876),(.112,.893),(.24,.875),(.27,.733),
                   (.13,.719),(.049,.724),(.014,.733)],"chassis",64,close=True)
    g.hoop(c+Z*.039,Z,.859,.833,.032,"graphite",64)
    g.hoop(c+Z*.016,Z,.777,.746,.022,"graphite",64)
    fasteners(g,c+Z*.025,.812,30,Z,.018,"graphite")
    # A stepped internally dark recess. Its far wall is BEHIND the target pin;
    # the pin, the capture carriage and the steel ropes occupy actual open space.
    g.revolve(c,Z,[(.145,.783),(.394,.923),(.420,.929),(.420,.759),
                   (.396,.748),(.373,.753),(.351,.739),(.270,.732),
                   (.186,.727),(.145,.724)],"graphite",64,close=True)
    g.hoop(c+Z*.387,Z,.817,.746,.022,"chassis",64)
    # Real clearance for both annuli through their entire 50 mm draw stroke.
    # At a grazing camera angle their bearings cast an edge against the dark
    # relief wall; the formerly uninterrupted liner hid the cable attachments.
    g.revolve(c,Z,[(.394,.947),(.99,.947),(1.014,.930),(1.014,.914),
                   (.973,.923),(.460,.923),(.423,.915),(.394,.916)],
              "shadow",64,close=True)
    g.revolve(c,Z,[(.985,.935),(1.60,.893),(1.61,.780),(1.52,.757),
                   (1.36,.769),(1.06,.773),(1.016,.788),(.985,.809)],
              "graphite",64,close=True)


def core_terminal(g,center,spec,base,make_child,parent,origin):
    c=Vector(center)
    prefix="BASE_" if base else ""
    # Core barrel and the taper to the six-axis force sensor and quick connector.
    # The front snare mouth, cutouts between the petals, and silver rear neck
    # read separately even at station viewing distance.
    g.revolve(c,Z,[(.31,.941),(.42,.997),(2.43,.99),(2.74,.971),(2.92,.85),(2.97,.70),
                   (2.97,.56),(1.83,.57),(1.755,.881),(1.56,.918),(1.53,.936),
                   (.37,.936),(.31,.935)],"paint",64,close=True)
    # A shallow, blind recess protects the mechanism behind the maximum pin
    # insertion. The visible floor recedes gently into that volume.
    g.revolve(c,Z,[(1.550,.790),(1.771,.790),(1.795,.76),(1.795,.004),
                   (1.738,.004),(1.736,.053),(1.730,.170),(1.715,.315),
                   (1.687,.422),(1.652,.545),(1.636,.638),(1.612,.670),
                   (1.578,.730),(1.556,.785)],"shadow",64,close=True)
    for i,a in enumerate(LOCK_ANGLES):
        cover(g,c,a,i)
        latch(g,c,base,i,a,make_child,parent,origin)
    for a in (0, math.pi/2, 3*math.pi/2):
        n, w = radial(a), radial(a+math.pi/2)
        g.box(c+n*1.073+Z*1.55,(.18,.24,1.96),"paint",.045,a)
        for sign in (-1,1):
            g.box(c+n*1.022+w*sign*.095+Z*1.26,(.024,.034,.94),"chassis",.007,a)
        g.box(c+n*1.04+Z*1.04,(.052,.14,.31),"chassis",.016,a)
        for z in (.69,2.38):
            g.cuff(c+n*1.03+Z*z,n,.023,.043,"silver",12)
    # The one exposed long closure strip visible in the flight video sits
    # between the blankets. Only its service clips break the silver outline.
    g.box(c-Y*1.218+Z*1.69,(.091,.070,1.62),"graphite",.018)
    g.box(c-Y*1.256+Z*1.40,(.119,.033,.185),"chassis",.013)
    g.box(c-Y*1.254+Z*2.15,(.110,.030,.086),"paint",.011)
    g.revolve(c,Z,[(2.86,.78),(2.95,.75),(3.01,.657),(3.09,.64),(3.14,.73),
                   (3.29,.73),(3.34,.67),(3.42,.63)],"fabric",32,fabric=True)
    g.hoop(c+Z*3.045,Z,.686,.625,.065,"chassis",40)
    g.hoop(c+Z*3.20,Z,.762,.685,.095,"silver",40)
    g.hoop(c+Z*3.36,Z,.726,.63,.074,"paint",40)
    node=make_child(prefix+"FACE",parent,c-origin)
    plate=type(g)(node.name+"_mouth",node,(0,0,0),g.collection,g.palette)
    front(plate,Vector((0,0,0)))
    plate.finish()
    grapple(g,c,base,make_child,parent,origin)
    make_wrist_eye(g,c,base,make_child,parent,origin)


def extrusion(g, outline, lower, upper, side, front_material):
    a=[g.vertex((x,y,lower)) for x,y in outline]
    b=[g.vertex((x,y,upper)) for x,y in outline]
    g.face(tuple(reversed(a)),side)
    g.face(tuple(b),front_material)
    for i in range(len(a)):
        j=(i+1)%len(a)
        g.face((a[i],a[j],b[j],b[i]),side)


def front_outline(radius, x_min, x_max):
    # Intersect a round blank with two flats without ever stretching its boundary.
    points=[(radius*math.cos(i*TAU/96),radius*math.sin(i*TAU/96)) for i in range(96)]
    for sign, edge in ((-1,x_min),(1,x_max)):
        clipped=[]
        for i,b in enumerate(points):
            a=points[i-1]
            before, after=sign*(a[0]-edge)<=0, sign*(b[0]-edge)<=0
            if before!=after:
                f=(edge-a[0])/(b[0]-a[0])
                clipped.append((edge,a[1]+f*(b[1]-a[1])))
            if after:
                clipped.append(b)
        points=clipped
    return points


def adapter_skin(g):
    # Four real recesses, so an advanced lock roller never passes through an
    # unperforated face. A fifth central well carries the passive pin and guides.
    outline=front_outline(1.478,-1.309,1.307)
    pockets=[]
    for a in LOCK_ANGLES:
        n,t=radial(a),radial(a+math.pi/2)
        corners=[n*(1.116+dr)+t*du for dr,du in ((-.111,-.263),(.111,-.263),(.111,.263),(-.111,.263))]
        pockets.append([(v.x,v.y) for v in corners])
    pockets.append([(math.cos(i*TAU/64)*.737,math.sin(i*TAU/64)*.737) for i in range(64)])
    pts,edges=[],[]
    for ring in [outline,*pockets]:
        begin=len(pts)
        pts.extend(Vector(p) for p in ring)
        edges.extend((begin+i,begin+(i+1)%len(ring)) for i in range(len(ring)))
    vs,_,faces,*_=delaunay_2d_cdt(pts,edges,[],0,1e-7)
    ix=[g.vertex((p.x,p.y,0)) for p in vs]
    for tri in faces:
        mid=sum((vs[i] for i in tri),Vector((0.,0.)))/len(tri)
        if mid.length < .736:
            continue
        p=Vector((mid.x,mid.y,0))
        if any(abs(p.dot(radial(a))-1.116)<.111 and abs(p.dot(radial(a+math.pi/2)))<.263 for a in LOCK_ANGLES):
            continue
        g.face(tuple(ix[i] for i in tri),"shadow")
    for i,ring in enumerate([outline,*pockets]):
        bottom=[g.vertex((x,y,-.19)) for x,y in ring]
        top=[g.vertex((x,y,0)) for x,y in ring]
        for j in range(len(ring)):
            k=(j+1)%len(ring)
            face=(bottom[j],bottom[k],top[k],top[j])
            g.face(face if i==0 else tuple(reversed(face)),"chassis")


def adapter(g,c,make_child,parent):
    # The passive interface is a separate object. Operator payloads instantiate
    # this same fixture. It can also be inspected on the attached shoulder.
    anchor=make_child("ADAPTER",parent,c)
    geo=type(g)("ARM_TH_adapter_body",anchor,(0,0,0),g.collection,g.palette)
    outline=front_outline(1.47,-1.305,1.285)
    extrusion(geo,outline,ADAPTER_BACK,-.19,"pale","shadow")
    adapter_skin(geo)
    # Top plate machined annulus and the central reliefs surround the pin.
    geo.hoop(-Z*.0172,Z,.873,.770,.044,"chassis",64)
    # The flight target has a ring of bright fixing heads. Their crowns sit
    # above the target's contact band and below the corresponding active relief.
    fasteners(geo,Z*.0008,.816,40,Z,.019,"silver")
    for i in range(3):
        a = i*TAU/3
        n=radial(a)
        # Three rounded, inclined guide bosses sit on the passive face.
        arc_solid(geo,(0,0,0),a,.72,[(.34,-.19),(.61,-.19),(.60,.08),(.54,.248),
                                     (.42,.323),(.36,.29)],"silver",14)
        for w in (-.63,.63):
            b = radial(a+w)
            geo.revolve(b*.59,Z,[(-.19,.125),(-.022,.125),(.006,.115)],"chassis",20)
    for i,a in enumerate(LOCK_ANGLES):
        n,t = radial(a),radial(a+math.pi/2)
        node=make_child("ADAPTER_LOCK_"+str(i+1),anchor,(0,0,0))
        slot=type(g)(node.name+"_slot",node,(0,0,0),g.collection,g.palette)
        # Sockets accept a pair of rollers on the active carrier. Keep the slot
        # open, with the characteristic two long silver rails on its edges.
        for side in (-1,1):
            slot.box(n*(1.116+side*.125)+Z*.028,(.051,.604,.073),"silver",.015,a)
            slot.box(n*1.116+t*(side*.299)+Z*.037,(.222,.046,.056),"paint",.010,a)
            latch_seat(slot,n,t,side)
        slot.finish()
    for s in (-1,1):
        geo.cuff(Y*(s*1.4809)+Z*.012,Y,.111,.06,"silver",14)
    pnode=make_child("ADAPTER_PIN",anchor,(0,0,0))
    pin=type(g)(pnode.name+"_rod",pnode,(0,0,0),g.collection,g.palette)
    pin.revolve((0,0,0),Z,[(-.185,.171),(.045,.169),(.296,.128),(.362,.137),
                            (.408,PIN_R), (PIN_TIP-.151,PIN_R),(PIN_TIP-.132,.093),
                            (PIN_TIP-.105,.098),(PIN_TIP-.055,.097),(PIN_TIP-.019,.068),
                            (PIN_TIP,.053)],"silver",32)
    pin.finish()
    marker=make_child("ADAPTER_TARGET",anchor,FIDUCIAL)
    mark=type(g)(marker.name+"_optical_marker",marker,(0,0,0),g.collection,g.palette)
    # Geometry of the contrasting bar, ring, raised central target and smaller
    # fiducials follows the layout of GB/T 47446-2026 figures 6/7.
    points=[(-.034,-.443),(.096,-.443),(.115,-.414),(.115,.414),(.096,.443),
            (-.034,.443),(-.09,.322),(-.09,-.322)]
    # Clip only the bar's outer corners to the standard's circular envelope.
    # The fiducial centre and the opposite-flat dimensions stay on their datum.
    origin=FIDUCIAL.xy
    outline=[]
    for x,y in points:
        absolute=origin+Vector((x,y))
        if absolute.length>ADAPTER_R-.001:
            absolute.normalize()
            absolute*=ADAPTER_R-.001
        outline.append(tuple(absolute-origin))
    extrusion(mark,outline,-.028,0,"chassis","shadow")
    mark.cuff((0,0,.007),Z,.029,.093,"shadow",32)
    mark.hoop((0,0,.023),Z,.079,.068,.013,"white",32)
    mark.cuff((0,0,.041),Z,.048,.028,"white",20)
    for y in (-.36,-.121,.121,.36):
        mark.hoop((.060,y,.01),Z,.030,.016,.008,"white",20)
    for y in (-.238,.238):
        mark.cuff((.008,y,.012),Z,.01,.027,"white",20)
    mark.box((0,-.083,.013),(.01,.049,.015),"white",.003)
    mark.box((0,.083,.013),(.01,.049,.015),"white",.003)
    mark.finish()
    geo.finish()
    return anchor


def folding_pin(parent, collection, site_id, Geometry, empty, palette):
    """On-orbit flight state of a Fig. 9 folding adaptor, in the mating frame.

    Only the capture rod folds into the face valley. The latch holes and the
    five side connectors keep their positions. The hinge itself is inferred.
    """
    name = "CSS_" + site_id
    bearing_z = .158
    # Between two of the three guide bosses, the rod can stow against the face.
    direction = radial(math.radians(60))
    axle = Z.cross(direction)
    bracket = Geometry(name+"_FOLDING_CLEVIS", parent, (0,0,0), collection, palette)
    bracket.revolve((0,0,0), Z, [(-.188,.173),(-.096,.174),(-.078,.153),(.045,.121)], "chassis", 32)
    for sign in (-1,1):
        centre = axle*(sign*.115)
        bracket.tube(centre+Z*.011, centre+Z*bearing_z, .066, "silver", 20)
    bracket.cuff(Z*bearing_z, axle, .343, .054, "chassis", 24)
    bracket.finish()
    joint = empty(name+"_FOLDING_PIN_PIVOT", collection, parent, (0,0,bearing_z))
    joint["hingeAxis"] = tuple(axle)
    joint["launchAngleDeg"] = 90.
    joint["deployedAngleDeg"] = 0.
    joint["foldedEnvelopeMm"] = (615., 203.7)
    joint["deployedEnvelopeMm"] = (615., 403.5)
    joint.rotation_mode = "AXIS_ANGLE"
    joint.rotation_axis_angle = (0., *axle)
    rod = Geometry(name+"_FOLDING_CAPTURE_ROD", joint, (0,0,0), collection, palette)
    rod.cuff((0,0,0), axle, .162, .079, "silver", 24)
    profile = [(.155,.079),(.282,.099),(.345,.107),(.378,.078),(.408,PIN_R),
               (PIN_TIP-.151,PIN_R),(PIN_TIP-.132,.093),(PIN_TIP-.105,.098),
               (PIN_TIP-.055,.097),(PIN_TIP-.019,.068),(PIN_TIP,.053)]
    rod.revolve((0,0,0), Z, [(height-bearing_z, radius) for height,radius in profile], "silver", 32)
    rod.finish()
