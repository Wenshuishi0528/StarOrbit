"""Generate StarOrbit's articulated arms with Blender and graft them onto V28.

    blender -b -P models/china-space-station/robot-arms/build_arms.py
    blender -b -P models/china-space-station/robot-arms/build_arms.py -- --from-blend

The second invocation exports edits to Station-Arms.blend. The .blend display
placements are separate from the measured installation points in the station.
"""

import argparse
import math
import sys
import tempfile
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from station_gltf import rebuild_station
from station_worksites import MENGTIAN_COMBINED_ROUTE, create_worksites, housing_surfaces
import arm_mounts
import tianhe_terminal
import wentian_terminal
import tianhe_surfaces
import tianhe_wing
import lab_surfaces
import mengtian_flag
import xuntian_surfaces
import xuntian_yoke
import vehicle_wing_surfaces
import station_native
import station_hulls

TAU = math.tau
X, Y, Z = (Vector(v) for v in ((1, 0, 0), (0, 1, 0), (0, 0, 1)))
# In the folded rig both booms run along X; the three pitch bearings stay parallel.
AXES = (Z, X, Y, Y, Y, X, Z)
LIMITS = ((-165, 165), (-100, 100), (-145, 140), (-155, 155), (-145, 145), (-100, 100), (-175, 175))
PARTS = ("shoulder_roll", "shoulder_yaw", "shoulder_pitch", "elbow_pitch", "wrist_pitch", "wrist_yaw", "wrist_roll")
SPECS = {
    "TH": {
        # The Mac V11 placement centres the folded booms below the small barrel.
        # Hu Fig. 5's resource-section operational berth is a separate worksite.
        "anchor": (32.30, -3.575, -7.20), "rotation": (0, 1, 0, math.pi),
        # The matched boom spans are inferred. With both offset terminal stacks
        # the reconstructed chain extends to the published 10.37 m overall span.
        "boom": 21.95, "boom_r": .69, "housing": .99, "elbow_span": 3.05,
        "extension": 2.75, "offset": 2.05, "rise": 3.18, "roll": 2.10, "face": .48,
        # Keep the three camera seats at their hull positions after lowering
        # the arm by 0.32 model units. Its local +Z points away from the hull.
        "sites": {"rack": (-9, 10, 3.82), "A": (-17, 10, 3.82), "B": (-25, 10, 3.82),
                  "transit": (10, 6.2, 12.2),"couplerRack":(-18.,1.575,5.45)},
    },
    "WT": {
        "anchor": (49.7, -7.16, -6.0), "rotation": (1, 0, 0, math.pi / 2),
        # Liu et al., Machines 14, 284, Table 1: 2080 mm links, 430 mm wrist/shoulder
        # offsets, 387 mm elbow offset, 716.1 mm terminal dimension. Five units/metre.
        "boom": 10.4, "boom_r": .46, "housing": .70, "elbow_span": 1.935,
        "extension": 2.15, "offset": 2.15, "rise": 3.5805, "roll": 1.71, "face": .36,
        # Both terminals stow normally to the same flat side of the airlock.
        "fold": (0,0,0,0,0,0,0),
        # These three brackets and the clearance waypoint stay at their
        # existing hull-relative positions as both stow berths recess 78 mm.
        "sites": {"rack": (13.5, 3, 1.19), "A": (16.5, 6, 1.99), "B": (18, 1.5, 1.19), "transit": (8.5, 2.3, 8.39)},
    },
}


def material(name, color, metal, rough):
    mat = bpy.data.materials.new("Arm_" + name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    p = mat.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = rough
    return mat


def make_materials():
    return {
        "fabric": material("Silica_cloth", (.73, .72, .665), .06, .79),
        "pale": material("White_insulation", (.83, .82, .77), .04, .76),
        "seam": material("Stitched_binding", (.49, .49, .455), .08, .68),
        "silver": material("Machined_aluminium", (.48, .53, .55), .75, .34),
        "white": material("Ceramic_coating", (.72, .75, .73), .16, .43),
        "dark": material("Motor_seal", (.065, .075, .081), .30, .60),
        "rail": material("EVA_handrail", (.18, .19, .178), .58, .42),
        "gold": material("Anodised_insert", (.59, .39, .145), .67, .37),
        "optics": material("Camera_lens", (.019, .065, .098), .44, .14),
        "lamp": material("Lamp_diffuser", (.83, .80, .62), .10, .30),
        "mark": material("Identification_tile", (.018, .05, .13), .10, .54),
        "chassis": material("Core_end_coated_charcoal", (.205,.222,.231), .20,.62),
        "shadow": material("Core_end_blackened_face", (.080,.090,.098), .11,.72),
        "graphite": material("Core_end_graphite_inset", (.133,.143,.153), .18,.68),
        "paint": material("Core_end_service_panels", (.51,.52,.50), .24,.51),
        "silvercloth": material("Core_end_silver_grey_thermal_shield", (.61,.635,.652), .23,.63),
        "hem": material("Core_end_thermal_hem", (.67,.68,.68), .20,.65),
        "wire": material("Core_end_stainless_cable", (.38,.40,.39), .79,.38),
        "flagRed": material("Mengtian_painted_flag_red", (.64,.016,.024), .02,.79),
        "flagYellow": material("Mengtian_painted_flag_yellow", (.98,.72,.014), .02,.75),
    }


def empty(name, collection, parent=None, local=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    collection.objects.link(obj)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = .42
    obj.parent = parent
    obj.location = local
    return obj


def basis(direction):
    n = Vector(direction).normalized()
    helper = X if abs(n.x) < .85 else Y
    u = n.cross(helper).normalized()
    return u, n.cross(u), n


class Geometry:
    """A logical rigid part. Its indexed mesh is built in folded arm coordinates."""

    def __init__(self, name, parent, origin, collection, palette):
        self.name, self.parent, self.origin = name, parent, Vector(origin)
        self.collection, self.palette = collection, palette
        self.vertices, self.faces, self.styles = [], [], []

    def vertex(self, position):
        self.vertices.append(tuple(Vector(position) - self.origin))
        return len(self.vertices) - 1

    def face(self, indices, mat, smooth=False):
        self.faces.append(indices)
        self.styles.append((mat, smooth))

    def revolve(self, origin, direction, profile, mat, sides=24, *, close=False, smooth=True, fabric=False):
        """Lathe an axial/radial cross-section; closed profiles make hollow rings."""
        origin = Vector(origin)
        u, v, normal = basis(direction)
        rings = []
        for i, (at, radius) in enumerate(profile):
            ring = []
            for j in range(sides):
                angle = TAU * j / sides
                wrinkle = 1
                if fabric and i not in (0, len(profile) - 1):
                    # Nonuniform, oblique folds in an external thermal blanket.
                    # These are real vertices and normals, also visible offline.
                    pleat = max(0, math.cos(i*.93 + angle*3 + .65*math.sin(angle*2)))**6
                    wrinkle += .032*math.sin(i*1.37+angle*5) + .026*math.cos(angle*3-i*.39) - .093*pleat
                ring.append(self.vertex(origin + at * normal + radius * wrinkle * (u * math.cos(angle) + v * math.sin(angle))))
            rings.append(ring)
        for i in range(len(profile) if close else len(profile) - 1):
            a, b = rings[i], rings[(i + 1) % len(rings)]
            # Keep chamfers crisp while leaving smooth circumferential shading.
            side_smooth = smooth and abs(profile[(i + 1) % len(profile)][0] - profile[i][0]) > .001
            for j in range(sides):
                k = (j + 1) % sides
                self.face((a[j], a[k], b[k], b[j]), mat, side_smooth)
        if not close:
            self.face(tuple(reversed(rings[0])), mat)
            self.face(tuple(rings[-1]), mat)

    def tube(self, a, b, radius, mat, sides=16):
        a, b = Vector(a), Vector(b)
        self.revolve(a, b - a, [(0, radius), ((b - a).length, radius)], mat, sides)

    def cuff(self, c, axis, height, radius, mat, sides=24):
        t = min(height * .22, radius * .10)
        self.revolve(c, axis, [(-height / 2, radius - t), (-height / 2 + t, radius),
                               (height / 2 - t, radius), (height / 2, radius - t)], mat, sides)

    def hoop(self, c, axis, radius, inner, height, mat, sides=32):
        h = height / 2
        bevel = min(height * .27, (radius - inner) * .27)
        profile = [(-h, radius - bevel), (-h + bevel, radius), (h - bevel, radius),
                   (h, radius - bevel), (h, inner + bevel), (h - bevel, inner),
                   (-h + bevel, inner), (-h, inner + bevel)]
        self.revolve(c, axis, profile, mat, sides, close=True)

    def box(self, c, size, mat, bevel=.045, rotation=0):
        # Clipped corners and two inset caps give the housing a real edge highlight.
        c, s = Vector(c), Vector(size) * .5
        t = min(bevel, *[e * .37 for e in s])
        q = Quaternion(Z, rotation)
        rows = []
        for z, cut in ((-s.z, t), (-s.z + t, 0), (s.z - t, 0), (s.z, t)):
            x, y = s.x - cut, s.y - cut
            d = min(2 * t, x * .43, y * .43)
            ring = [(x-d, -y), (x, -y+d), (x, y-d), (x-d, y),
                    (-x+d, y), (-x, y-d), (-x, -y+d), (-x+d, -y)]
            rows.append([self.vertex(c + q @ Vector((i, j, z))) for i, j in ring])
        self.face(tuple(reversed(rows[0])), mat)
        self.face(tuple(rows[-1]), mat)
        for a, b in zip(rows, rows[1:]):
            for j in range(8):
                k = (j + 1) % 8
                self.face((a[j], a[k], b[k], b[j]), mat)

    def polyline(self, vertices, radius, mat):
        for a, b in zip(vertices, vertices[1:]):
            self.tube(a, b, radius, mat, 9)

    def finish(self):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        names = list(dict.fromkeys(mat for mat, _ in self.styles))
        for name in names:
            mesh.materials.append(self.palette[name])
        for polygon, (mat, smooth) in zip(mesh.polygons, self.styles):
            polygon.material_index = names.index(mat)
            polygon.use_smooth = smooth
        obj = bpy.data.objects.new(self.name, mesh)
        self.collection.objects.link(obj)
        obj.parent = self.parent
        return obj


def boom(g, start, end, radius, big):
    a, b = Vector(start), Vector(end)
    normal = (b - a).normalized()
    length = (b - a).length
    inset = radius * .68
    g.tube(a, b, radius * .86, "silver", 24)
    strips = 48 if big else 36
    profile = []
    for i in range(strips + 1):
        t = i / strips
        profile.append((inset + (length - 2 * inset) * t,
                        radius * (1.005 + .031 * math.sin(i * 2.77) + .018 * math.cos(i * 1.29))))
    g.revolve(a, normal, profile, "pale" if big else "fabric", 24, fabric=True)
    for t in ((.10, .27, .45, .62, .80, .92) if big else (.13, .36, .63, .86)):
        c = a.lerp(b, t)
        g.hoop(c, normal, radius * 1.060, radius * .94, radius * .10, "seam", 24)
    for t in (inset / length, 1 - inset / length):
        g.cuff(a.lerp(b, t), normal, radius * .43, radius * 1.095, "silver")
    # A low longitudinal blanket fold with repeating attachment patches.
    edge = Z * radius * .98
    g.tube(a.lerp(b, .12) + edge, a.lerp(b, .87) + edge, radius * .038, "seam", 8)
    for t in ((.22, .53, .75) if big else (.21, .72)):
        c = a.lerp(b, t) + edge
        g.box(c, (radius * .8, radius * .36, radius * .09), "fabric")
    if big:
        # A small, schematic optical marker on the blanket, with high-contrast
        # quadrants that read at wrist-camera range rather than only in a render.
        c = a.lerp(b, .24) + edge*1.04
        g.box(c, (1.10*radius,.61*radius,.072*radius), "white", .022*radius)
        for sign in (-1, 1):
            g.box(c+Vector((sign*.22,sign*.103,.040))*radius,
                    (.42*radius,.20*radius,.020*radius), "mark", .004*radius)


def housing(g, center, axis, radius, kind):
    c, n, r = Vector(center), Vector(axis), radius
    g.revolve(c, n, [(-.70*r,.63*r),(-.60*r,.91*r),(-.45*r,r),(.37*r,r),(.53*r,.92*r),(.59*r,.76*r)],
              "pale", 16 if kind == "WT" else 20, fabric=True)
    for sign in (-1, 1):
        end = c + n * r * (.60 if sign > 0 else -.65)
        g.cuff(end, n, r * .13, r * .82, "silver")
        g.cuff(end + n * sign * r * .091, n, r * .070, r * .71, "dark")
        g.cuff(end + n * sign * r * .138, n, r * .080, r * .64, "white", 20)
        u, v, _ = basis(n)
        for i in range(6):
            d = u * math.cos(i * TAU / 6) + v * math.sin(i * TAU / 6)
            g.cuff(end + n * sign * r * .191 + d * r * .48, n, r * .028, r * .038, "dark", 8)


def harness(g, c, r, sign):
    c = Vector(c)
    g.polyline([c + Vector((-.55, sign*.76, .22))*r, c + Vector((-.79, sign*.97, .68))*r,
                c + Vector((-.62, sign*.98, .90))*r, c + Vector((.46, sign*.98, .90))*r,
                c + Vector((.75, sign*.95, .66))*r, c + Vector((.55, sign*.72, .23))*r], .059*r, "rail")


def task_poses(spec):
    # In the folded frame, the two equal booms form an exact planar 2R chain.
    # Stand-off is defined at the grapple face; J5 keeps the face normal to the deck.
    width = 2 * spec["offset"] + spec["elbow_span"]
    poses = {}
    for label, (x, y, z) in spec["sites"].items():
        sx = -math.sqrt(x*x + y*y - width*width)
        dz = z - spec["face"]
        half = math.asin(math.hypot(sx, dz) / (2 * spec["boom"]))
        j3 = math.atan2(sx, dz) - half
        j1 = math.atan2(y, x) - math.atan2(width, sx)
        poses[label] = [round(math.degrees(a), 5) for a in (j1, 0, j3, 2*half, -j3-2*half, 0, 0)]
    return poses


def make_eye(g, c, direction, r, lamp=False):
    c, n = Vector(c), Vector(direction).normalized()
    g.cuff(c - n*r*.18, n, r*.58, r, "silver", 20)
    g.hoop(c + n*r*.10, n, r, .75*r, .23*r, "dark", 24)
    g.cuff(c + n*r*.16, n, .05*r, r*.71, "lamp" if lamp else "optics", 24)


def camera_rotation(direction):
    forward = Vector(direction).normalized()
    right = Y.cross(-forward).normalized()
    above = (-forward).cross(right)
    return Matrix((right, above, -forward)).transposed().to_quaternion()


def create_arm(code, palette,surfaces):
    spec = SPECS[code]
    big = code == "TH"
    collection = bpy.data.collections.new("Tianhe • core arm" if big else "Wentian • experiment arm")
    bpy.context.scene.collection.children.link(collection)
    prefix = "ARM_" + code
    root = empty(prefix, collection)
    moving=empty(prefix+"_MOBILE",collection,root)
    moving["armMotionRoot"]=True
    root.empty_display_size = 1.2
    root["armRig"] = code
    poses = task_poses(spec)
    if not big:
        # Rotate clear beneath Tianhe's neutral solar wing before unfolding.
        poses["clear"] = [-51.18375,-1.06974,-47.1081,12.47812,-10.89585,-7.19319,9.11682]
    fold=spec.get("fold",(0,)*7)
    root["taskPoses"]={k:[round(a-b,5) for a,b in zip(values,fold)] for k,values in poses.items()}
    # Use the same paired IK state to finish coupling and begin the transfer.
    # Angles are offsets from the visible controls' folded zero pose.
    meeting=MENGTIAN_COMBINED_ROUTE[0]
    root["taskPoses"]["rendezvous"]=meeting[:7] if big else meeting[7:]
    if not big:
        root["rendezvousApproach"]=[[-73.45126,27.86205,-9.57861,-10.79068,-28.91676,-31.79898,-44.91287]]
    root["foldAnglesDeg"]=fold
    root["stationOrigin"] = spec["anchor"]
    axis_angle = spec["rotation"]
    root["stationRotation"] = tuple(Quaternion(Vector(axis_angle[:3]), axis_angle[3]))
    root["unitMetres"] = .2
    root["boomLengthMetres"] = spec["boom"]*.2
    if big:
        root["terminalInterface"] = tianhe_terminal.interface()
    else:
        root["terminalInterface"]={"adapterBackZ":wentian_terminal.ADAPTER_BACK,
                                   "targetOffset":tuple(wentian_terminal.FIDUCIAL),
                                   "family":"typeI"}
    fixture = Geometry(prefix+"_mounts", root, (0, 0, 0), collection, palette)

    sx, sy, elbow, length, face = (spec[k] for k in ("extension", "offset", "elbow_span", "boom", "face"))
    high, roll = spec["rise"]+face, spec["roll"]
    width = 2*sy + elbow
    xyz = [Vector(pos) for pos in (
        (0,0,roll), (sx,0,high), (sx,sy,high), (sx+length,sy,high),
        (sx,sy+elbow,high), (sx,width,high), (0,width,roll))]
    parent, prev = moving, Vector((0,0,0))
    joints = []
    for index, (origin, axis, limits) in enumerate(zip(xyz, AXES, LIMITS)):
        if big and index in (2,4):
            # Symmetric shoulder/wrist pitch work limits for this simulation.
            # CN116408802A Table 1 models the seven-axis CMM with ±270°.
            # The Wentian flank approach uses +147.435° at the free wrist.
            limits = (-150, 150)
        if not big and index == 3:
            # Simulation limit, not a flight stop. Retain the published link
            # offsets while keeping the training reach close to the quoted 5.6 m.
            limits = (-127, 127)
        j = empty(prefix+"_J"+str(index+1), collection, parent, origin-prev)
        j["axis"], j["minDeg"], j["maxDeg"], j["role"] = tuple(axis), limits[0]-fold[index],limits[1]-fold[index],PARTS[index]
        j.rotation_mode = "XYZ"
        j.lock_rotation = tuple(abs(v) < .5 for v in axis)
        j.lock_location = j.lock_scale = (True, True, True)
        j.empty_display_type = "ARROWS"
        j.empty_display_size = spec["housing"]*.83
        j.rotation_euler=axis*math.radians(fold[index])
        parent, prev = j, origin
        joints.append(j)

    def child(suffix, parent, local):
        return empty(prefix+"_"+suffix, collection, parent, local)

    def mesh(label, idx):
        return Geometry(prefix+"_"+label, joints[idx], xyz[idx], collection, palette)

    r = spec["housing"]
    base_pose=Matrix.Translation(Vector((0,0,face)))
    master=(tianhe_terminal.adapter if big else wentian_terminal.passive)(fixture,Vector((0,0,0)),child,root)
    arm_mounts.home(root,spec,code,base_pose,master,"BASE",fixture,empty,surfaces,
                    tianhe_terminal.ADAPTER_BACK if big else wentian_terminal.ADAPTER_BACK)
    child("BASE_TIP",moving,(0,0,face))
    for i in (0, 6):
        socket = moving if i == 0 else joints[i]
        socket_origin = Vector((0,0,0)) if i == 0 else xyz[i]
        label = "shoulder_terminal" if i == 0 else "wrist_terminal"
        g = Geometry(prefix+"_"+label, socket, socket_origin, collection, palette)
        face_center = Vector((0, 0 if i == 0 else width, face))
        build_terminal = tianhe_terminal.core_terminal if big else wentian_terminal.active
        build_terminal(g, face_center, spec, i == 0, child, socket, socket_origin)
        if g.faces:
            g.finish()
    tip = child("TIP", joints[-1], Vector((0,width,face))-xyz[-1])
    tip.empty_display_type = "SINGLE_ARROW"
    bpy.context.view_layer.update()
    arm_mounts.home(root,spec,code,root.matrix_world.inverted()@tip.matrix_world,master,
                    "PARK",fixture,empty,surfaces,
                    tianhe_terminal.ADAPTER_BACK if big else wentian_terminal.ADAPTER_BACK)

    # Yaw-yoke is carried by roll. Each elbow-shaped adapter connects an entire
    # motor face to the next axis. Merely spinning seven decoration discs would
    # leave the load-bearing pieces hanging from the station.
    for idx in (0,5):
        g = mesh("shoulder_extensions" if idx == 0 else "wrist_extensions", idx)
        end = xyz[0] if idx == 0 else xyz[6]
        pivot = xyz[1] if idx == 0 else xyz[5]
        if big:
            # On the same roll axis, the quick-release rear flange meets an
            # offset extension. Keep the original flight-workspace pivots and
            # both mating frames; the casing extends up to the real rear neck.
            collar = Vector((end.x,end.y,face+3.47))
            g.cuff(collar,Z,.14,.676,"silver",36)
            g.cuff(collar+Z*.13,Z,.19,.61,"paint",32)
            g.tube(collar+X*.24,pivot,.55,"fabric",24)
            g.hoop(collar.lerp(pivot,.53),pivot-collar,.59,.53,.12,"silver")
            g.finish()
            continue
        wentian_terminal.roll_support(g,Vector((end.x,end.y,face)),pivot)
        g.finish()
    for i in (1,2,3,4,5):
        g = mesh(PARTS[i]+"_motor", i)
        housing(g, xyz[i], AXES[i], r*(1.05 if i == 3 else 1), code)
        if not big:
            harness(g, xyz[i], r, -1 if i < 4 else 1)
            if i in (1,5):
                wentian_terminal.yaw_shaft(g,xyz[i],sx)
        g.finish()
    for idx, following in ((1,2),(4,5)):
        g = mesh("shoulder_yoke" if idx == 1 else "wrist_yoke", idx)
        a, b = xyz[idx], xyz[following]
        if big:
            g.tube(a, b, .53*r, "fabric")
            g.hoop(a.lerp(b,.52), Y, .58*r,.51*r,.13*r,"silver")
        else:
            yaw,pitch=(a,b) if idx==1 else (b,a)
            wentian_terminal.pitch_coupling(g,yaw,pitch)
        g.finish()
    elbow_end = xyz[3] + Y*elbow
    g = mesh("boom_A", 2)
    boom(g, xyz[2], xyz[3], spec["boom_r"], big)
    g.finish()
    g = mesh("boom_B", 3)
    boom(g, elbow_end, xyz[4], spec["boom_r"], big)
    g.finish()
    g = mesh("elbow_return", 3)
    g.tube(xyz[3], elbow_end, r*(.66 if big else .58), "silver")
    g.box(elbow_end, (1.52*r,1.3*r,1.45*r), "fabric", .20*r)
    if big:
        # The onboard central controller and separate steerable monocular head
        # are documented together on the far elbow housing (Hu et al., Fig. 2).
        g.box(elbow_end+Y*.65*r, (1.06*r,.28*r,1.01*r), "white", .10*r)
        c = elbow_end + Vector((.82,.90,.82))*r
        g.polyline([elbow_end, elbow_end+Y*.88*r, c], .18*r, "silver")
        g.cuff(c, Z, .52*r, .46*r, "silver")
        g.box(c+Z*.39*r, (.81*r,.90*r,.64*r), "pale", .11*r)
        look = Vector((-.7,-.07,.15)).normalized()
        lens = c+Vector((-.44,.12,.38))*r
        make_eye(g, lens, look, .27*r)
        make_eye(g, lens-Y*.30*r, look, .105*r, lamp=True)
        camera = child("ELBOW_CAMERA", joints[3], lens-xyz[3])
        camera.rotation_mode = "QUATERNION"
        camera.rotation_quaternion = camera_rotation(look)
    else:
        harness(g, elbow_end, r, 1)
        # The Wentian elbow head has a low profile beside the return link,
        # unlike Tianhe's projecting camera gimbal. Its shroud is illustrative.
        c = elbow_end + Vector((.60,.44,.42))*r
        g.box(c, (.66*r,.64*r,.57*r), "pale", .09*r)
        for sign in (-1, 1):
            direction = Vector((sign,0,.12)).normalized()
            lens = c + direction*.34*r
            make_eye(g, lens, direction, .18*r)
            camera = child("ELBOW_CAMERA" + ("_AFT" if sign > 0 else ""), joints[3], lens-xyz[3])
            camera.rotation_mode = "QUATERNION"
            camera.rotation_quaternion = camera_rotation(direction)
    g.finish()
    return root


def station_placement(root):
    root.rotation_mode = "QUATERNION"
    root.rotation_quaternion = Quaternion(root.get("stationRotation",(1,0,0,0)))
    root.location = root.get("stationOrigin",(0,0,0))


def save_editable(roots, path):
    roots[0].location = (-13, -8, 0)
    roots[1].location = (-5, 5, 0)
    for index,root in enumerate(roots[2:]):
        root.location=(-28,37+index*27,0)
    for root in roots:
        root.rotation_mode = "QUATERNION"
        root.rotation_quaternion = Quaternion()
    # A clean three-quarter view, with separate outliner collections for each arm.
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.overlay.show_extras = False
                view.overlay.show_floor = False
                view.overlay.show_axis_x = False
                view.overlay.show_axis_y = False
                view.shading.type = "SOLID"
                view.shading.color_type = "MATERIAL"
                view.shading.light = "STUDIO"
                view.shading.show_cavity = True
                view.shading.cavity_type = "WORLD"
                view.region_3d.view_perspective = "ORTHO"
                view.region_3d.view_location = (0, 1, 2)
                view.region_3d.view_distance = 35
                view.region_3d.view_rotation = Vector((-.29,-.58,1)).to_track_quat("Z","Y")
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)


BUILDERS={"TH":tianhe_surfaces,"WT":lab_surfaces,"MT":lab_surfaces,"XT":xuntian_surfaces,
          "SZ":vehicle_wing_surfaces,"TZ":vehicle_wing_surfaces}
OWNERS={code:mod.owns_legacy for code,mod in BUILDERS.items()}
RIGS=("ARM_TH","ARM_WT","WORKSITES_TH","WORKSITES_WT","WORKSITES_MT")
DRIVES=(tianhe_wing,lab_surfaces,xuntian_surfaces,vehicle_wing_surfaces)


def wing_hooks(name):
    return tuple(getattr(module,name) for module in DRIVES if hasattr(module,name))


def graft(station,parts,destination):
    mengtian_flag.preserve_export(station,parts)
    rebuild_station(station,parts,destination,OWNERS,wing_hooks("integrate_wing_drives"),
                    tianhe_wing.inner_print_block)


def export_selection(roots,path):
    bpy.ops.object.select_all(action="DESELECT")
    for root in roots:
        for obj in (root,*root.children_recursive):
            obj.hide_set(False)
            obj.select_set(True)
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=str(path),export_format="GLB",export_yup=False,
        use_selection=True,export_extras=True,export_animations=False,export_try_sparse_sk=False,
        export_morph_normal=False,export_cameras=False,export_lights=False,export_materials="EXPORT")


def create_surfaces(station,palette):
    return [model.build_surfaces(code,station,Geometry,empty,palette) for code,model in BUILDERS.items()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--station", type=Path, default=HERE.parents[2]/"assets"/"station.glb")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--blend", type=Path, default=HERE/"Station-Arms.blend")
    parser.add_argument("--exterior-blend",type=Path,default=HERE/"Station-Exterior.blend")
    parser.add_argument("--from-exterior",action="store_true")
    parser.add_argument("--from-blend", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    with tempfile.TemporaryDirectory(prefix="starorbit-arms-") as temp:
        tmp=Path(temp);part_file=tmp/"authored.glb";shells=tmp/"station-with-exterior.glb"
        station = xuntian_yoke.prepare(station_hulls.restore(args.station, tmp), tmp)
        if args.from_exterior:
            bpy.ops.wm.open_mainfile(filepath=str(args.exterior_blend))
            hosts=[bpy.data.objects["module_"+code] for code in station_native.MODULES]
            roots=[bpy.data.objects[name] for name in RIGS]
            exterior=[bpy.data.objects["SURFACE_"+code] for code in BUILDERS]
            edited=station_native.retained_changed(hosts,roots+exterior)
            station_native.template_pose(hosts)
            if edited:
                # Edits to original equipment are exported along with the rest
                # of the six templates. Each native joint remains a real node.
                export_selection(hosts,part_file)
                import shutil
                dest=args.output or args.station
                staged=dest.with_suffix(".building.glb");shutil.copyfile(part_file,staged);staged.replace(dest)
                print("Rebuilt complete edited StarOrbit station:",dest)
                return
            station_native.restore_authoring_parents()
            for part in roots+exterior:part.parent=None
        else:
            bpy.ops.wm.read_factory_settings(use_empty=True)
            exterior=create_surfaces(station,make_materials())
            export_selection(exterior,part_file)
            graft(station,part_file,shells)
            if args.from_blend:
                bpy.ops.wm.open_mainfile(filepath=str(args.blend))
                roots=[bpy.data.objects[name] for name in RIGS]
                # Older arm-only scenes carry the separate decal under
                # WORKSITES_MT. The exterior below now supplies its painted panel.
                decal=bpy.data.objects.get(mengtian_flag.OLD_MARKING)
                if decal is not None:
                    bpy.data.objects.remove(decal,do_unlink=True)
                palette=make_materials()
                # Reuse the already edited rig palette for the new exterior.
                for key,ma in palette.items():
                    original=bpy.data.materials.get(ma.name.rsplit(".",1)[0])
                    if original and original!=ma:palette[key]=original
            else:
                bpy.ops.wm.read_factory_settings(use_empty=True)
                palette=make_materials()
                surfaces=housing_surfaces(shells,(*arm_mounts.TH_TREES,*arm_mounts.WT_TREES,*arm_mounts.TH_RACK_TREES))
                roots=[create_arm(code,palette,surfaces) for code in SPECS]
                arm_mounts.coupler(roots[0],palette,Geometry,empty,SPECS["TH"],surfaces)
                roots.extend(create_worksites(shells,Geometry,empty,palette))
                save_editable(roots,args.blend)
            for root in roots:station_placement(root)
            exterior=create_surfaces(station,palette)
        for root in roots+exterior:station_placement(root)
        export_selection(roots+exterior,part_file)
        dest=args.output or args.station
        # Build the full editable view from the original coordinates before an
        # in-place GLB export can replace its input.
        if not args.from_exterior:
            hosts=station_native.assemble(station,roots+exterior,OWNERS,empty,
                                          wing_hooks("integrate_wing_drives_blender"),tianhe_wing.inner_print_block)
            station_native.save_full(hosts,args.exterior_blend)
        graft(station,part_file,dest)
    print("Rebuilt both StarOrbit arm rigs:", args.output or args.station)


if __name__ == "__main__":
    main()
