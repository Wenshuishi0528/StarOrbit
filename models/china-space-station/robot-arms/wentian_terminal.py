"""Wentian's three-finger interface and compact roll wrist in 200 mm model units.

The Type-I target follows GB/T 47446—2026, figs. 10, 11, 17 and 18. The flight
configuration and capture principle come from HIT's August 2022 flight images
and Zhang et al., 10.13973/j.cnki.robot.240251, fig. 25. Internal drive shapes,
distances and phases without published dimensions are reconstructed.
"""
import math
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

X,Y,Z=(Vector(v) for v in ((1,0,0),(0,1,0),(0,0,1)))
ANGLES=tuple(math.radians(i) for i in (90,210,330))
ADAPTER_BACK=-.825
FIDUCIAL=Vector((0,.940,.075))
FINGER_RADIAL=.1435
FINGER_AXIAL=.112


def radial(a):
    return Vector((math.cos(a),math.sin(a),0))


def outline(cx,cy,r,b=.8,n=36):
    return [(cx+math.cos(i*math.tau/n)*r,cy+math.sin(i*math.tau/n)*r*b) for i in range(n)]


def plate(g,edge,holes,top,back,face,side,project=lambda x,y,z:(x,y,z)):
    paths=[edge,*holes]
    pts,eds=[],[]
    for path in paths:
        start=len(pts)
        pts.extend(Vector(v) for v in path)
        eds.extend((start+i,start+(i+1)%len(path)) for i in range(len(path)))
    v,_,fs,*_=delaunay_2d_cdt(pts,eds,[],0,.0000001)
    hi=[g.vertex(project(p.x,p.y,top)) for p in v]
    lo=[g.vertex(project(p.x,p.y,back)) for p in v]
    def inside(p,loop):
        crosses=False
        for i,(x,y) in enumerate(loop):
            xx,yy=loop[i-1]
            if (y>p.y)!=(yy>p.y) and p.x<(xx-x)*(p.y-y)/(yy-y)+x:crosses=not crosses
        return crosses
    for tri in fs:
        c=sum((v[i] for i in tri),Vector((0,0)))/len(tri)
        if not inside(c,edge) or any(inside(c,h) for h in holes):continue
        g.face(tuple(hi[i] for i in tri),face)
        g.face(tuple(lo[i] for i in reversed(tri)),side)
    for i,path in enumerate(paths):
        a=[g.vertex(project(x,y,back)) for x,y in path];b=[g.vertex(project(x,y,top)) for x,y in path]
        for j in range(len(path)):
            k=(j+1)%len(path)
            quad=(a[j],a[k],b[k],b[j])
            g.face(quad if i==0 else tuple(reversed(quad)),side,i==0)


def socket(a,inner,outer,width):
    n,t=radial(a),radial(a+math.pi/2)
    return [tuple((n*r+t*s).xy) for r,s in ((inner,-width),(outer,-width),(outer,width),(inner,width))]


def passive(g,c,make_child,parent,name="ADAPTER"):
    anchor=make_child(name,parent,c)
    anchor["adapterBackZ"]=ADAPTER_BACK
    anchor["interfaceFamily"]="small"
    body=type(g)(anchor.name+"_body",anchor,(0,0,0),g.collection,g.palette)
    body.revolve((0,0,0),Z,[(ADAPTER_BACK,.677),(-.803,.713),(-.750,.723),
                 (-.658,.690),(-.263,.696),(-.216,.749),(-.178,.750),(-.178,.702),
                 (-.310,.676),(-.382,.659),(-.413,.590),(ADAPTER_BACK,.590)],"paint",48,close=True)
    body.cuff(-Z*.418,Z,.049,.676,"shadow",48)
    # Perforated front and fastening slots instead of a large-arm grappling pin.
    plate(body,outline(0,0,.750,1,64),[socket(a,.281,.685,.108) for a in ANGLES],
          0,-.185,"chassis","graphite")
    body.hoop(-Z*.168,Z,.761,.698,.044,"silver",56)
    for i,a in enumerate(ANGLES):
        n,t=radial(a),radial(a+math.pi/2)
        node=make_child(name+"_LOCK_"+str(i+1),anchor,(0,0,0))
        jaw=type(g)(node.name+"_seat",node,(0,0,0),g.collection,g.palette)
        jaw.revolve(n*.3975-Z*.133,t,[(-.104,.0395),(-.099,.044),(0,.044),
                    (.099,.044),(.104,.0395)],"silver",48)
        for edge in (-1,1):
            jaw.box(n*.479+t*edge*.122-Z*.102,(.405,.028,.212),"graphite",.010,a)
        jaw.finish()
    # Recessed webs of the machined Type-I face and its visible fastener circle.
    for i in range(24):
        a=i*math.tau/24
        if min(abs(math.atan2(math.sin(a-q),math.cos(a-q))) for q in ANGLES)<.19:continue
        n,t=radial(a),radial(a+math.pi/2)
        body.box(n*.345+Z*.004,(.113,.039,.011),"shadow",.003,a)
        body.box(n*.488+Z*.005,(.093,.063,.012),"shadow",.003,a)
        body.cuff(n*.690+Z*.004,Z,.015,.019,"silver",10)
    body.hoop(Z*.004,Z,.245,.231,.012,"silver",36)
    body.hoop(Z*.003,Z,.140,.127,.012,"graphite",32)
    for a in (math.radians(210),math.radians(330)):
        n=radial(a)
        # Mounting ears determine the 375 mm transverse envelope (fig. 10).
        # Their inboard webs carry them onto the machined body.
        point=n*.854+X*math.copysign(.058175,n.x)
        body.box(n*.812-Z*.164,(.202,.173,.256),"paint",.025,a)
        body.box(point-Z*.167,(.250,.221,.365),"paint",.027,a)
        body.hoop(point+Z*.009,Z,.087,.043,.043,"silver",20)
    marker=make_child(name+"_TARGET",anchor,FIDUCIAL)
    g2=type(g)(marker.name+"_optical_marker",marker,(0,0,0),g.collection,g.palette)
    # The curved board and raised central target are 188 mm off the coupling axis.
    edge=[(-.49,-.222),(-.48,.131),(-.30,.190),(0,.224),(.30,.190),(.48,.131),
          (.49,-.222),(.29,-.160),(0,-.140),(-.29,-.160)]
    plate(g2,list(reversed(edge)),[],-.017,-.066,"shadow","graphite")
    g2.hoop(-Z*.011,Z,.075,.060,.014,"white",32)
    g2.cuff(-Z*.006,Z,.012,.022,"white",24)
    for sign in (-1,1):
        g2.cuff(X*(sign*.267)-Z*.010,Z,.009,.016,"white",16)
        g2.box(X*(sign*.267)-Y*.093-Z*.010,(.178,.018,.010),"white",.003)
    for x in (-.30,.30):
        body.tube(Vector((x,.63,-.29)),Vector((x,.91,.012)),.061,"paint",12)
    g2.finish();body.finish()
    return anchor


def active(g,center,spec,base,make_child,parent,origin):
    c=Vector(center)
    prefix="BASE_" if base else ""
    face=make_child(prefix+"FACE",parent,c-origin)
    head=type(g)(face.name+"_mechanism",face,(0,0,0),g.collection,g.palette)
    # Flight photographs show a short, wide mechanism, a distinct roll bearing,
    # a side hand-eye box and EVA bars. The 716.1 mm kinematic offset includes
    # the adjoining wrist and is not a cylindrical motor casing.
    head.revolve((0,0,0),Z,[(.202,.750),(.258,.778),(.487,.788),(.731,.720),
                 (.849,.626),(.972,.545),(.972,.465),(.700,.530),(.475,.687),
                 (.392,.712),(.202,.712)],"paint",48,close=True)
    # The external insulation has its own soft fold normals. The internal
    # housing stays circular and clears all three sliders throughout the stroke.
    rows=[]
    for k,(z,rad) in enumerate(((.258,.794),(.285,.804),(.360,.812),(.462,.818),
                 (.552,.801),(.645,.777),(.728,.747),(.810,.688),(.852,.637))):
        row=[]
        for j in range(48):
            a=j*math.tau/48
            wrinkle=(.014*math.sin(4*a+k*.55)-.019*max(0,math.cos(3*a+k*.39))**5)
            row.append(head.vertex(radial(a)*(rad+wrinkle)+Z*(z+.010*math.sin(3*a+k*.41))))
        rows.append(row)
    for lo,hi in zip(rows,rows[1:]):
        for j in range(48):
            k=(j+1)%48
            head.face((lo[j],lo[k],hi[k],hi[j]),"pale",True)
    plate(head,outline(0,0,.749,1,56),[socket(a,.258,.713,.112) for a in ANGLES],
          .209,.022,"graphite","chassis")
    head.hoop(Z*.087,Z,.765,.709,.070,"silver",48)
    head.hoop(Z*.918,Z,.571,.478,.074,"silver",48)
    for i,a in enumerate(ANGLES):
        n,t=radial(a),radial(a+math.pi/2)
        suffix=prefix+"GRIP_"+str(i+1)
        travel=-n*FINGER_RADIAL+Z*FINGER_AXIAL
        rest=c-origin
        node=make_child(suffix,parent,rest+(travel if base else Vector((0,0,0))))
        node["closure"]=tuple(travel)
        node["restPosition"]=tuple(rest)
        node["restClosure"]=1 if base else 0
        jaw=type(g)(node.name+"_member",node,(0,0,0),g.collection,g.palette)
        centerline=n*.630
        jaw.box(centerline+Z*.037,(.064,.126,.476),"chassis",.02,a)
        jaw.box(centerline-Z*.202,(.062,.105,.090),"silver",.012,a)
        jaw.box(n*.610-Z*.245,(.050,.103,.065),"silver",.009,a)
        jaw.cuff(n*.630-Z*.207,t,.119,.029,"graphite",16)
        jaw.finish()
        for sign in (-1,1):
            p=n*.563+sign*t*.120
            head.box(p+Z*.161,(.267,.026,.100),"paint",.008,a)
    # The mission datum and actual glass pupil share the national target's
    # transverse coordinates. The lamp is off the visual axis.
    eye=Vector((0,FIDUCIAL.y,.605))
    head.box(eye+Z*.208,(.524,.438,.492),"fabric",.062)
    head.box(eye-Y*.240+Z*.282,(.365,.321,.106),"silver",.035)
    head.cuff(eye-Z*.018,-Z,.121,.119,"chassis",28)
    head.hoop(eye-Z*.082,-Z,.124,.094,.027,"silver",28)
    head.cuff(eye-Z*.091,-Z,.015,.094,"optics",28)
    lamp=eye+X*.171+Z*.099
    head.cuff(lamp,-Z,.109,.075,"chassis",20)
    head.cuff(lamp-Z*.052,-Z,.019,.057,"lamp",20)
    for sign in (-1,1):
        # Raised U-handles follow the wrist shroud's side, as in the in-orbit views.
        x=sign*.716
        pts=[(x,-.17,.398),(x+sign*.127,-.19,.435),(x+sign*.169,-.18,.759),
             (x+sign*.165,.158,.836),(x+sign*.070,.254,.778),(x,.255,.706)]
        head.polyline([Vector(v) for v in pts],.032,"rail")
    cam=make_child("BASE_CAMERA" if base else "WRIST_CAMERA",parent,c+eye-Z*.100-origin)
    cam.rotation_mode="QUATERNION"
    head.finish()


def roll_support(g,face,cross):
    # The flight installation has a compact covered drive and a cross-axis
    # bearing immediately above it. The two lugs carry the load to the axle.
    # Liu et al.'s 716.1 mm dimension runs to that axle from the mating face.
    g.revolve(face,Z,[(.973,.48),(.995,.55),(1.068,.56),(1.104,.53)],"chassis",40)
    g.revolve(face,Z,[(1.092,.53),(1.17,.64),(1.31,.70),(1.96,.70),
              (2.16,.65),(2.29,.53)],"pale",40,fabric=True)
    g.hoop(face+Z*1.27,Z,.70,.66,.047,"hem",36)
    g.hoop(face+Z*2.16,Z,.656,.610,.055,"silver",40)
    g.revolve(face,Z,[(2.265,.49),(2.30,.525),(2.45,.525),(2.50,.49)],
              "silver",40)
    g.box(face+Z*2.60,(1.56,.87,.42),"paint",.085)
    pivot_z=cross.z-face.z
    pivot=face+Z*pivot_z
    radius=.34
    edge=[(-.34,2.44),(.34,2.44),(.40,2.62),(.32,pivot_z-.34)]
    edge.extend((radius*math.cos(a*math.pi/16),pivot_z+radius*math.sin(a*math.pi/16)) for a in range(17))
    edge.extend(((-.32,pivot_z-.34),(-.40,2.62)))
    hole=outline(0,pivot_z,.198,1,28)
    for sign in (-1,1):
        lo,hi=sorted((sign*.492,sign*.799))
        plate(g,edge,[hole],hi,lo,"pale","paint",lambda y,z,x:face+Vector((x,y,z)))
        g.hoop(pivot+X*(sign*.804),X,.255,.196,.042,"silver",32)


def yaw_shaft(g,motor,offset):
    # The input trunnion and the motor centre occupy different points on the
    # same longitudinal yaw axle. Its journal goes through both clevis ears.
    p=motor-X*offset
    g.revolve(p,X,[(-.849,.169),(-.82,.193),(.84,.193),(.87,.235),
              (.93,.288),(1.01,.303),(offset-.60,.303),(offset-.57,.366),
              (offset-.46,.366)],"paint",36)
    g.revolve(p,X,[(-.478,.275),(-.451,.427),(-.37,.49),(.37,.49),
              (.451,.427),(.478,.275)],"pale",36)
    g.hoop(p+X*(offset-.64),X,.328,.292,.06,"silver",32)


def pitch_coupling(g,yaw,pitch):
    # Across the stowed arm the two gear housings are on one transverse line.
    # End collars bear against both gear cases as the links are articulated.
    direction=pitch-yaw
    length=direction.length
    g.revolve(yaw,direction,[(.49,.30),(.59,.39),(.67,.405),(.78,.351),
              (length-.75,.351),(length-.67,.405),(length-.55,.405),
              (length-.50,.33)],"pale",32)
    g.hoop(yaw+direction.normalized()*(length-.70),direction,.404,.363,.062,"silver",32)
