"""The two dedicated, parallel-axis laboratory transposition mechanisms.

Liu Yan et al. (Manned Spaceflight 2023, issue 5) describe the commissioning
sequence. Liu Hanwu et al. (10.11728/cjss2024.05.2023-0087), figs. 1, 4 and
15–16, distinguish the beam, bearings, capture connection and stow supports.
Envelope widths are estimates from the 2022 CMSA Wentian flight photographs.
Dimensions are model millimetres at 1:200; the port and motion datums are fixed.
"""
import math

from mathutils import Matrix, Vector


X = Vector((1, 0, 0))
Y = Vector((0, 1, 0))
Z = Vector((0, 0, 1))


def datum_frame(horizontal, normal):
    tangent = Vector((-horizontal.y, horizontal.x, 0))
    return Matrix((tangent, normal.cross(tangent), normal)).transposed().to_quaternion()


def rect(width, depth, radius):
    """Eight corners around a chamfered rectangular section."""
    w, h = width / 2, depth / 2
    return ((-w+radius, -h), (w-radius, -h), (w, -h+radius), (w, h-radius),
            (w-radius, h), (-w+radius, h), (-w, h-radius), (-w, -h+radius))


def bridge(g, a, b, material, smooth=False):
    for i in range(len(a)):
        j = (i + 1) % len(a)
        g.face((a[i], a[j], b[j], b[i]), material, smooth)


def solid(g, contours, material):
    rows = [[g.vertex(v) for v in contour] for contour in contours]
    g.face(tuple(reversed(rows[0])), material)
    for bottom, top in zip(rows, rows[1:]):
        bridge(g, bottom, top, material)
    g.face(tuple(rows[-1]), material)


def section(center, u, v, width, depth, radius):
    return [center + u*x + v*y for x, y in rect(width, depth, radius)]


def body(g, axis, across, origin, stations, material):
    other = axis.cross(across)
    rings = [section(origin + axis*distance, across, other, width, depth, radius)
             for distance, width, depth, radius in stations]
    solid(g, rings, material)


def hull_foot(g, hull, origin, rotation, foot, upper, material):
    """Seat every bottom corner on the source pressure shell."""
    normal = rotation @ Z
    inv = rotation.inverted()
    rim = []
    for p in foot:
        world = origin + rotation @ p
        hit = hull.ray_cast(world + normal*7, -normal, 18)[0]
        if hit is None:
            raise ValueError(f"{g.name}: mounting foot misses its pressure shell")
        rim.append(inv @ (hit-origin) - .105*Z)
    # The cut here follows the cone and the upper surface is a rigid load flange.
    lip = [point + .20*Z for point in rim]
    previous = lip
    for ring in upper:
        for p, prior in zip(ring, previous):
            p.z = max(p.z, prior.z+.105)
        previous = ring
    solid(g, [rim, lip, *upper], material)


def pedestal(g, hull, shoulder, length, sign):
    # The lab fore-cone rises nearly two millimetres across one millimetre of X.
    # The shoe sits just forward of the rotary axis. Its lower edge follows
    # the actual triangles of each lab, including the difference in cone plating.
    center = Vector((.005,0,0))
    foot = section(center, X, Y, 1.42, 2.13, .23)
    hull_foot(g, hull, shoulder, Matrix.Identity(3), foot, [
        section(Vector((-.06,0,-.64)), X,Y,1.42,1.66,.28),
        section(Vector((0,0,-.33)), X,Y,1.35,1.36,.25),
    ], "paint")
    g.revolve((0,0,0), Z, [(-.52,.65),(-.43,.78),(-.15,.79),(-.08,.72),
              (.16,.72),(.23,.66)], "silver", 48)

    # Captive middle launch-restraint saddle under the folded beam (fig. 15).
    along = Vector((math.cos(math.radians(92)), sign*math.sin(math.radians(92)), 0))
    across = Z.cross(along)
    mid = along * (.45*length)
    for side in (-1,1):
        bottom = mid+.15*X+along*(side*.44)
        foot = section(bottom,along,across,.58,1.08,.13)
        hull_foot(g,hull,shoulder,Matrix.Identity(3),foot,[
            section(mid+.07*X+along*(side*.36)-.55*Z,along,across,.46,.81,.10),
            section(mid+along*(side*.32)-.082*Z,along,across,.42,.66,.09),
        ],"paint")
    g.box(mid-.095*Z, (1.27,.86,.18), "paint", .06, sign*math.radians(92))
    g.box(mid+.022*Z, (1.13,.78,.15), "chassis", .05, sign*math.radians(92))


def beam(g, length):
    # The in-plane width is measured normal to the arm in Fig. 15, and checked
    # on the CMSE oblique flight image W020221010358310264395. The centre is a
    # boxed spine. The slightly wider, deeper end fittings seat the bearings.
    stations = (
        (.05,1.61,1.01,.20,.59), (.84,1.98,1.15,.23,.67),
        (1.48,1.95,1.16,.22,.69), (2.21,1.79,1.11,.20,.66),
        (length-2.22,1.68,1.06,.19,.59), (length-1.26,1.81,1.11,.20,.56),
        (length-.42,1.66,1.07,.21,.51), (length-.04,1.49,.96,.18,.48),
    )
    solid(g, [section(Vector((x,0,z)),Y,Z,w,h,r) for x,w,h,r,z in stations], "white")

    # The two terminal collars are integral edge returns of the jacket.
    for x,w,h,r,z in (stations[2], stations[-2]):
        body(g,X,Y,Vector((x,0,z)),[(-.065,w+.035,h+.035,r),
             (-.034,w+.065,h+.065,r),(.046,w+.065,h+.065,r),
             (.070,w+.015,h+.015,r)], "hem")

    # Shoulder drive is long axially, with a broad reducer cover above its
    # attachment; wrist carries a shallower bearing ring and a separate head.
    g.revolve((0,0,0),Z,[(-.12,.71),(-.08,.81),(.13,.91),(.26,1.075),
              (.45,1.13),(.98,1.13),(1.14,1.08),(1.21,.93)],"paint",56)
    g.revolve((0,0,0),Z,[(1.18,.91),(1.205,.965),(1.235,.955)],"chassis",56)
    g.revolve((0,0,0),Z,[(1.219,.92),(1.255,.965),(1.31,.94),(1.335,.75),
              (1.292,.67),(1.296,.45),(1.33,.38)],"silvercloth",56)
    g.revolve((length,0,0),Z,[(.00,.67),(.12,.87),(.25,.935),(.70,.935),
              (.96,.90),(1.03,.78)],"paint",48)
    g.revolve((length,0,0),Z,[(.99,.71),(1.039,.817),(1.067,.801)],"chassis",48)
    g.revolve((length,0,0),Z,[(1.053,.75),(1.105,.83),(1.15,.79),(1.166,.62),
              (1.129,.535)],"silvercloth",48)
    for x, radius, height in ((0,.855,1.332),(length,.715,1.159)):
        for k in range(6):
            a = (k+.5)*math.tau/6
            g.cuff((x+radius*math.cos(a),radius*math.sin(a),height),Z,.052,.080,"paint",12)


def wrist_head(g, tip, normal, span, sign):
    # A stout bevelled wrist casting joins the bearing to the capture body.
    # Its lower body is faceted above a round locking flange (Figs. 1 and 4).
    g.revolve((0,0,0),Z,[(-.42,.62),(-.36,.76),(-.17,.82),(.10,.82),
              (.22,.74),(.25,.64)],"paint",48)
    # The side facing the node hatch has a relieved flat. Keep the capture
    # axis centred while the casting sweeps past the real conical EVA guard.
    across = normal.cross(Y)

    def perimeter(contour):
        return [a.lerp(contour[(i+1)%len(contour)], j/4)
                for i,a in enumerate(contour) for j in range(4)]

    directions = [p.normalized() for p in perimeter(section(Vector(),Y,across,1,1,.21))]

    def circular(d, radius):
        return [g.vertex(tip+normal*d+p*radius) for p in directions]

    # The front land seats against the rim of the passive cone. The same
    # casting has a blind bore deep enough for the pilot at full retraction.
    stations = ((.104,.688),(.119,.710),(.218,.704),(.294,.618),
                (.363,.542),(.433,.66),(.48,.685),(.55,.665),(.58,.59))
    bottom = circular(*stations[0])
    last = bottom
    for d,radius in stations[1:]:
        ring=circular(d,radius)
        bridge(g,last,ring,"silver",True)
        last=ring
    casting = (
        (.595,1.08,1.11,.20,.055,"paint"),(.72,1.15,1.21,.24,.11,"white"),
        (1.51,1.15,1.19,.24,.125,"white"),(1.54,1.18,1.205,.24,.132,"hem"),
        (1.605,1.18,1.205,.24,.132,"hem"),(1.635,1.135,1.17,.235,.132,"hem"),
        (1.86,.93,1.01,.19,.075,"white"),(2.16,.83,.92,.17,.045,"white"),
        (span-.71,.90,1.00,.18,.045,"white"),(span-.31,1.05,1.08,.20,.015,"white"),
        (span-.02,1.08,.86,.16,0,"white"),
    )
    for d,w,h,r,offset,material in casting:
        outline=section(tip+normal*d-Y*(sign*offset),Y,across,w,h,r)
        ring=[g.vertex(p) for p in perimeter(outline)]
        bridge(g,last,ring,material)
        last=ring
    g.face(tuple(last),"white")
    bore=circular(.104,.472)
    bridge(g,bore,bottom,"silver")
    for distance,radius in ((.16,.446),(1.61,.438),(1.69,.397)):
        ring=circular(distance,radius)
        bridge(g,ring,bore,"chassis",True)
        bore=ring
    g.face(tuple(reversed(bore)),"chassis")


def probe(g, tip, normal):
    # The short pilot advances into the conical receiver. Its guide sleeve
    # continues inside the moving axis over the complete 0.78 mm travel.
    g.revolve(tip,normal,[(-.55,.09),(-.46,.18),(-.22,.23),(-.10,.27),
              (.05,.27),(.13,.34),(.21,.35),(.27,.295),(.77,.295)],
              "silver",48)
    g.hoop(tip+normal*.20,normal,.38,.27,.085,"paint",40)


def receiver(g, hull, origin, rotation):
    # A thick closed-back socket with a continuous conical inner wall. The
    # neck is relieved on the hatch side and the upper mounting face is cut to
    # the node shell; a single void still accepts the active pilot.
    n=56
    rings = [[] for _ in range(14)]
    inv = rotation.inverted()
    normal = rotation @ Z
    for j in range(n):
        a=math.tau*j/n
        u,v=math.cos(a),math.sin(a)
        p=Vector((.93*u,.54*v+.10,0))
        hit=hull.ray_cast(origin+rotation@p + normal*5,-normal,12)[0]
        if hit is None:
            raise ValueError("Transposition socket misses the node shell")
        base=inv@(hit-origin)-.11*Z
        rings[0].append(g.vertex(base))
        for k,(z,rx,ry,dy) in enumerate((
            (-.56,.82,.69,.07),(-.46,.77,.68,.05),(-.35,.66,.66,0),
            (-.13,.77,.77,0),(-.055,.83,.83,0),(.055,.83,.83,0),
            (.108,.775,.775,0),(.108,.653,.653,0),(.045,.615,.615,0),
            (-.21,.44,.44,0),(-.39,.30,.30,0),(-.55,.253,.253,0),
            (-.70,.247,.247,0)),1):
            rings[k].append(g.vertex((rx*u,ry*v+dy,z)))
    g.face(tuple(reversed(rings[0])), "paint")
    for i,(a,b) in enumerate(zip(rings,rings[1:])):
        bridge(g,a,b,"silver" if i in (5,6,7,8) else "paint" if i<9 else "chassis",True)
    g.face(tuple(rings[-1]),"chassis")


def build(code, parent, collection, Geometry, empty, palette, surfaces):
    for lab in (("WT","MT") if code=="TH" else (code,)):
        sign = 1 if lab=="WT" else -1
        name = "RELOC_" + lab + "_"

        def part(label, owner):
            return Geometry(name+label, owner, (0,0,0), collection, palette)

        def pivot(label, owner, where):
            return empty(name+label, collection, owner, where)

        # These axial and radial docking solutions are opposite 90° rotations.
        shoulder = Vector((4.5,-sign*2.8,9.05))
        distance = 10.3+shoulder.x
        wrist_y = 4.*(distance+2.8)/(distance-2.8)
        wrist = Vector((-4.,sign*wrist_y,shoulder.z))
        seat = Vector((-3.15,sign*3.15,6.30))
        out = (wrist-seat).normalized()
        head = Vector((seat.x-wrist.x,seat.y-wrist.y,0)).normalized()
        length = (Vector((-distance,sign*2.8,shoulder.z))-wrist).length
        if code == "TH":
            node=pivot("CORE_SOCKET",parent,seat)
            node.rotation_mode="QUATERNION"
            node.rotation_quaternion=datum_frame(head,out)
            node["relocationRole"]="captureSocket"
            node["labType"]=lab
            g=part("PASSIVE_RECEIVER",node)
            receiver(g,surfaces["UD_FIXED_UNION_TH_NODE"],seat,node.rotation_quaternion)
            g.finish()
            continue

        foot=pivot("SHOULDER_MOUNT",parent,shoulder)
        foot["relocationRole"]="labShoulderMount"
        foot["labType"]=lab
        g=part("SHOULDER_PEDESTAL",foot)
        pedestal(g,surfaces["UD_FIXED_UNION_"+lab],shoulder,length,sign)
        g.finish()
        arm=pivot("SHOULDER_JOINT",foot,(0,0,0))
        arm.rotation_euler.z=sign*math.radians(92)
        arm["relocationRole"]="shoulderJoint"
        g=part("SWING_ARM",arm)
        beam(g,length)
        g.finish()
        end=pivot("WRIST_JOINT",arm,(length,0,0))
        end.rotation_euler.z=sign*math.radians(176)
        end["relocationRole"]="wristJoint"
        tip=Vector((math.hypot(seat.x-wrist.x,seat.y-wrist.y),0,seat.z-wrist.z))
        normal=-tip.normalized()
        g=part("WRIST_HOUSING",end)
        wrist_head(g,tip,normal,tip.length,sign)
        g.finish()
        rod=pivot("CAPTURE_ROD",end,(0,0,0))
        rod["retractTravel"]=.78
        rod["retractAxis"]=tuple(normal)
        rod.location=normal*.78
        g=part("ACTIVE_PROBE",rod)
        probe(g,tip,normal)
        g.finish()
        datum=pivot("CAPTURE_DATUM",rod,tip)
        datum.rotation_mode="QUATERNION"
        datum.rotation_quaternion=datum_frame(X,normal)
        datum["relocationRole"]="captureDatum"
