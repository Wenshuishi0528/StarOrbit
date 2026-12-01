"""Two parallel-axis lab relocation joints and the separate node-mounted receiver.

External arrangement follows Liu et al. (Manned Spaceflight 2023, issue 5),
the CMSA Wentian relocation photographs, and CJSS 44(5), figs. 1, 2 and 4.
Hardpoints are fitted to the simulator's actual V28 ports, in 200 mm units.
"""
import math
from mathutils import Matrix, Vector


Z = Vector((0, 0, 1))


def datum_frame(horizontal, normal):
    tangent = Vector((-horizontal.y, horizontal.x, 0))
    return Matrix((tangent, normal.cross(tangent), normal)).transposed().to_quaternion()


def build(code, parent, collection, Geometry, empty, palette):
    for lab in (("WT", "MT") if code == "TH" else (code,)):
        sign = 1 if lab == "WT" else -1
        name = "RELOC_" + lab + "_"
        def part(label, owner):
            return Geometry(name+label, owner, (0,0,0), collection, palette)
        def pivot(label, owner, where):
            return empty(name+label, collection, owner, where)

        # The two assembly poses are opposite 90-degree rotations about Tianhe.
        # Choose W on the perpendicular bisector of the terminal shoulder points.
        shoulder = Vector((4.5, -sign*2.8, 9.05))
        distance = 10.3 + shoulder.x
        wrist_y = 4.*(distance+2.8)/(distance-2.8)
        wrist = Vector((-4., sign*wrist_y, shoulder.z))
        seat = Vector((-3.15, sign*3.15, 6.30))
        out = (wrist-seat).normalized()
        head = Vector((seat.x-wrist.x, seat.y-wrist.y, 0)).normalized()
        length = (Vector((-distance, sign*2.8, shoulder.z))-wrist).length
        cone_depth = (wrist-seat).length

        if code == "TH":
            node = pivot("CORE_SOCKET", parent, seat)
            node.rotation_mode = "QUATERNION"
            node.rotation_quaternion = datum_frame(head, out)
            node["relocationRole"] = "captureSocket"
            node["labType"] = lab
            g = part("PASSIVE_RECEIVER", node)
            # A hollow tapered receiver on the radial shell, with a fastened base.
            g.revolve((0,0,0),Z,[(-1.24,.50),(-.74,.79),(-.49,.79),(-.42,.57),
                      (-.09,.72),(.04,.77),(.09,.73),(.08,.62),(-.10,.50),
                      (-.42,.31),(-.65,.26),(-.77,.26),(-.79,.38)],"paint",48,close=True)
            g.hoop((0,0,.055),Z,.751,.635,.072,"silver",48)
            for k in range(6):
                a=k*math.tau/6
                g.cuff((.70*math.cos(a),.70*math.sin(a),-.495),Z,.065,.065,"silver",12)
            g.finish()
            continue

        foot = pivot("SHOULDER_MOUNT", parent, shoulder)
        foot["relocationRole"] = "labShoulderMount"
        foot["labType"] = lab
        g = part("SHOULDER_PEDESTAL", foot)
        # Curved fore-cone skin is approximately z=7.05 at this off-centre pad.
        g.box((0,0,-2.20),(1.58,1.68,.36),"paint",.12)
        g.revolve((0,0,0),Z,[(-2.24,.75),(-1.90,.75),(-1.44,.56),
                  (-.70,.49),(-.54,.66),(-.35,.66)],"paint",36)
        g.hoop((0,0,-.36),Z,.67,.47,.13,"silver",32)
        g.finish()
        arm=pivot("SHOULDER_JOINT",foot,(0,0,0))
        # Fold across the inboard end shield; both modules carry mirrored units.
        arm.rotation_euler.z=sign*math.radians(92)
        arm["relocationRole"]="shoulderJoint"
        g=part("SWING_ARM",arm)
        for x in (0,length):
            g.cuff((x,0,0),Z,.81,.67,"paint",36)
            g.cuff((x,0,.41),Z,.07,.53,"silver",32)
            g.cuff((x,0,.46),Z,.04,.34,"graphite",28)
        # The flight photographs show a thermal cover over a single long beam.
        g.box((length*.5,0,0),(length-.72,.82,.68),"silvercloth",.145)
        for t in (.13,.32,.68,.87):
            g.box((length*t,0,0),(.085,.859,.719),"hem",.03)
        g.tube((.62,-.407,-.19),(length-.62,-.407,-.19),.052,"wire",12)
        g.finish()
        end=pivot("WRIST_JOINT",arm,(length,0,0))
        end.rotation_euler.z=sign*math.radians(176)
        end["relocationRole"]="wristJoint"
        radial=math.hypot(seat.x-wrist.x,seat.y-wrist.y)
        local_tip=Vector((radial,0,seat.z-wrist.z))
        normal=-local_tip.normalized()
        g=part("WRIST_HOUSING",end)
        g.cuff((0,0,-.09),Z,.65,.58,"paint",36)
        g.tube((0,0,-.10),local_tip*.53,.39,"paint",32)
        g.cuff(local_tip*.52,normal,.20,.49,"silver",32)
        g.revolve(local_tip,normal,[(.42,.205),(.58,.33),(.78,.40),
                  (cone_depth*.53,.40),(cone_depth*.56,.32)],"paint",32)
        g.finish()
        rod=pivot("CAPTURE_ROD",end,(0,0,0))
        rod["retractTravel"]=.78
        rod["retractAxis"]=tuple(normal)
        rod.location=normal*.78
        g=part("ACTIVE_PROBE",rod)
        g.revolve(local_tip,normal,[(-.52,.065),(-.46,.14),(-.14,.19),(.02,.18),
                  (.17,.29),(.30,.29),(.43,.225),(.70,.215)],"silver",32)
        g.hoop(local_tip+normal*.29,normal,.32,.22,.08,"graphite",32)
        g.finish()
        datum=pivot("CAPTURE_DATUM",rod,local_tip)
        datum.rotation_mode="QUATERNION"
        datum.rotation_quaternion=datum_frame(Vector((1,0,0)),normal)
        datum["relocationRole"]="captureDatum"
