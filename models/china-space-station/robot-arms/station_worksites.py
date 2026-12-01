"""Editable, hull-fitted grapple bases for the three station modules.

GB/T 47446-2026 figures 1–2 and 10–11 specify two different mounting
interfaces. Wang Xiang's CMSA interview (2022-11-07) confirms powered large
and small footholds on Mengtian. GB/T 42042-2022 tables 5 and 9 describe
launch frames, not a list of installed foothold coordinates. The placements
below are explicitly simulator positions, in the author's V28 module frames.
"""

import math
from dataclasses import dataclass

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

from station_gltf import read_glb


Z = Vector((0, 0, 1))
LARGE = "large"
SMALL = "small"
TH_SMALL_COVERS = ("Small_cabin_blanket_section",) + tuple(
    f"Small_cabin_blanket_section.{i:03}" for i in range(1, 8))


@dataclass(frozen=True)
class Worksite:
    id: str
    family: str
    zh: str
    en: str
    x: float
    cross: float
    side: bool
    hull: str
    covers: tuple

    @property
    def module(self):
        return self.id[:2]


# 'x' is longitudinal. 'cross' is module Y on the underside and Z on a side.
# Each site names its structural shell and only the surrounding fitted covers.
# Windows, payload receptacles, EVA hatches and deployment hardware are excluded.
SITES = (
    Worksite("TH_RESOURCE", LARGE, "天和资源舱腹侧", "Tianhe resource section", 65.3, -3.7, False,
             "UD_FIXED_UNION_TH_AFT", ()),
    Worksite("TH_BARREL", LARGE, "天和大柱段腹侧", "Tianhe large barrel", 40.5, .9, False,
             "UD_FIXED_UNION_TH_AFT", ("Shoulder", "TH_V22_LOWER_STEPPED_COVER_L", "TH_V22_LOWER_STEPPED_COVER_R")),
    Worksite("TH_NODE", LARGE, "天和近节点舱小柱段", "Tianhe node-side barrel", 11.4, 1.0, False,
             "Small_cylinder", TH_SMALL_COVERS),
    Worksite("WT_FORE", LARGE, "问天前工作舱腹侧", "Wentian forward bay", 15.5, 1.0, False,
             "UD_FIXED_UNION_WT", ("WT_Working_white_cover_0_2", "WT_Working_white_cover_0_3")),
    Worksite("WT_AFT", SMALL, "问天后工作舱外侧", "Wentian aft working bay", 35.0, -4.8, True,
             "UD_FIXED_UNION_WT", ("WT_Working_white_cover_2_2",)),
    Worksite("WT_MID", SMALL, "问天中部工作舱外侧", "Wentian middle working bay", 22.4, -4.8, True,
             "UD_FIXED_UNION_WT", ("WT_Working_white_cover_1_2",)),
    Worksite("MT_FORE", LARGE, "梦天前工作舱腹侧", "Mengtian forward bay", 15.0, 1.0, False,
             "UD_FIXED_UNION_MT", ("MT_Working_white_cover_0_2", "MT_Working_white_cover_0_3")),
    Worksite("MT_MID", SMALL, "梦天中部工作舱外侧", "Mengtian middle working bay", 33.8, -3.0, True,
             "UD_FIXED_UNION_MT", ("MT_Working_white_cover_2_2",)),
)

# These are starting values for the live solver, relative to the sculpted
# stowed joint rotations. The runtime verifies forward kinematics and collisions
# against the currently assembled station before moving. IDs refer to footholds.
PREFERRED_ANGLES = {
    "TH_RESOURCE": {
        "home-base": (12.7303, 0, -132.2626, 94.9354, 37.3271, 0, -12.7303),
        "TH_BARREL": (26.9755, 0, -125.4052, 66.9134, 58.4918, 0, -26.9755),
    },
    "TH_BARREL": {"home-base": (21.3193, 0, -67.2864, 18.5875, 48.6989, 0, -21.3193)},
    "TH_NODE": {
        "home-base": (-108.21160,-67.74995,-59.98919,54.69082,5.29869,67.74994,108.21191),
        "TH_BARREL": (38.41798,78.46483,93.87790,-80.75770,-13.09599,-78.46423,-38.44222),
    },
    "WT_FORE": {"TH_NODE": (-8.27006, 82.43774, 136.86346, 72.01010, -28.87333, -97.56234, 98.26983)},
    "MT_FORE": {"TH_NODE": (153.92047, 79.42722, 88.17598, -77.95621, -10.21931, -79.42710, -63.92093)},
    "WT_AFT": {"home-base": (20.3411, 11, -118.5826, 82.3655, 36.2171, 47, -20.3411)},
    "WT_MID": {"WT_AFT": (29.6593, 11, -121.7628, 63.5255, 58.2373, 47, -29.6593)},
}

# Between the axial release and approach portions, lower the folded wrist
# clear of the neutral Tianhe wing before extending toward Wentian's barrel.
APPROACH_ROUTES = {
    "WT_AFT": {"home-base": [
        [-86.71145, 20.85021, 20.78289, 9.67357, 15.68363, 44.23848, -26.0],
        [13.39254, 51.01090, -57.41722, 46.53650, -53.56281, 59.69767, -40.02284],
    ]}
}


# From the as-assembled home fixtures to the Mengtian shoulder berth. Each row
# gives Tianhe J1–J7, then Wentian J1–J7 while their wrists hold the coupler.
# These are simulator solutions. The operator rechecks the assembled geometry.
MENGTIAN_COMBINED_ROUTE = [
    [23.31707, 88.25711, 31.42023, -137.55668, 29.88962, 24.98762, 14.79886,
     -156.21492, 0, -53.96492, -115.13728, 19.29983, 0, 0],
    [24.80799, 89.20895, 33.39665, -134.77087, 28.95442, 24.07899, 15.3992,
     -153.70766, 0.0232, -52.66064, -112.53846, 20.22657, -1.89365, 0.60033],
    [3.35805, 88.33927, 41.03727, -43.60507, 35.83743, -8.24432, 32.62419,
     -140.87687, -37.88192, -42.01454, -100.34598, 13.98446, 24.78932, 58.96497],
    [-8.29435, 82.25534, 33.34542, 3.81443, 41.02108, 1.19957, 55.75676,
     -140.30205, -44.33302, -37.04709, -100.53955, -13.38691, 30.66195, 83.77778],
    [-21.31191, 40.11544, 6.72269, 32.23182, 49.2638, 17.24034, 62.38039,
     -125.73055, -41.97584, -60.85765, -96.75855, -37.38838, 65.35097, 99.83197],
    [-92.25926, -14.02881, 18.62, 70.4398, 45.21088, 6.86719, 136.9783,
     -144.26523, -52.76463, -93.88975, -79.98613, -92.99057, 112.6388, 115.54201],
    [-56.80246, -35.97674, 13.31604, 130.92103, 66.31624, 37.51758, 112.90757,
     -163.84114, -89, -87.6421, -71.35173, -103.63334, 125.34156, 175],
    [-57.77303, -35.72855, 14.2334, 128.89255, 66.3642, 38.12737, 112.03407,
     -162.89901, -89, -88.2555, -70.42566, -103.14808, 125.13044, 175],
]


def node_matrix(node):
    if "matrix" in node:
        return Matrix(np.array(node["matrix"]).reshape(4, 4).T)
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    return Matrix.LocRotScale(Vector(node.get("translation", (0, 0, 0))),
                              Quaternion((w, x, y, z)), Vector(node.get("scale", (1, 1, 1))))


def housing_surfaces(path, extra_names=()):
    """Read the actual native GLB indices in V28 module-local axes (no Y-up conversion)."""
    doc, data = read_glb(path)
    named = {n["name"]: i for i, n in enumerate(doc["nodes"]) if "name" in n}
    names = {n for site in SITES for n in (site.hull, *site.covers)}
    names.update(extra_names)
    surfaces = {}

    def accessor(index, size):
        item = doc["accessors"][index]
        view = doc["bufferViews"][item["bufferView"]]
        dtype = np.dtype({5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[item["componentType"]])
        return np.ndarray((item["count"], size), dtype=dtype, buffer=data,
                          offset=view.get("byteOffset", 0) + item.get("byteOffset", 0),
                          strides=(view.get("byteStride", size * dtype.itemsize), dtype.itemsize))

    def visit(index, matrix):
        node = doc["nodes"][index]
        matrix = matrix @ node_matrix(node)
        if node.get("name") in names:
            vertices, triangles = [], []
            for primitive in doc["meshes"][node["mesh"]]["primitives"]:
                positions = accessor(primitive["attributes"]["POSITION"], 3)
                points = positions @ np.array(matrix.to_3x3()).T + np.array(matrix.translation)
                faces = accessor(primitive["indices"], 1).reshape(-1, 3)
                triangles.extend((faces.astype(np.int32) + len(vertices)).tolist())
                vertices.extend(points.tolist())
            surfaces[node["name"]] = BVHTree.FromPolygons(vertices, triangles, all_triangles=True)
        for child in node.get("children", ()):
            visit(child, matrix)

    for code in ("TH", "WT", "MT"):
        for child in doc["nodes"][named["module_" + code]].get("children", ()):
            visit(child, Matrix.Identity(4))
    if not names.issubset(surfaces):
        raise ValueError("Missing V28 housing meshes: " + ", ".join(sorted(names - surfaces.keys())))
    return surfaces


class SurfaceFrame:
    def __init__(self, site, surfaces):
        self.site = site
        self.structural = surfaces[site.hull]
        self.covers = [surfaces[x] for x in site.covers]
        self.normal = Vector((0, -1, 0) if site.side else (0, 0, -1))
        up = Vector((0, 0, 1) if site.side else (0, 1, 0))
        self.right = up.cross(self.normal).normalized()
        self.up = up
        self.rotation = Matrix((self.right, up, self.normal)).transposed().to_quaternion()
        self.origin = Vector((site.x, 0, site.cross) if site.side else (site.x, site.cross, 0))
        self.origin += self.normal * self.height(0, 0)

    def height(self, x, y, covers=True):
        probe = self.origin + self.right*x + self.up*y + self.normal*30
        layers = (self.structural, *self.covers) if covers else (self.structural,)
        hits = [tree.ray_cast(probe, -self.normal) for tree in layers]
        distances = [h[3] for h in hits if h[0] is not None]
        if not distances:
            raise ValueError(f"{self.site.id} has no support under ({x:.2f}, {y:.2f})")
        return 30 - min(distances)


def circular(radius, n=64):
    return [(radius*math.cos(i*math.tau/n), radius*math.sin(i*math.tau/n)) for i in range(n)]


def mounting_ring(g, top, large):
    # Dimensions in 200 mm drawing units. The fixed target sits on this face.
    # Fig. 2's four 10-degree pairs and cardinal holes are not equally spaced.
    if large:
        outer, inner, pitch, bore = 1.065, .815, 1.0, .015
        angles = [0,90,180,270] + [base+sign*a for base in (0,180) for sign in (-1,1) for a in (28,38,58,68)]
    else:
        outer, inner, pitch, bore = .754, .574, .6875, .0125
        angles = [90+a for a in (-154,-86,-60,-34,34,60,86,154,180)]
    outline = circular(outer)
    holes = [circular(inner)]
    for a in angles:
        cx, cy = pitch*math.cos(math.radians(a)), pitch*math.sin(math.radians(a))
        holes.append([(cx+x, cy+y) for x,y in circular(bore, 10)])
    pts, edges = [], []
    for loop in (outline, *holes):
        start = len(pts)
        pts.extend(Vector(p) for p in loop)
        edges.extend((start+i, start+(i+1)%len(loop)) for i in range(len(loop)))
    verts, _, faces, *_ = delaunay_2d_cdt(pts, edges, [], 0, 1e-8)
    depth = .09
    low = [g.vertex((v.x,v.y,top-depth)) for v in verts]
    high = [g.vertex((v.x,v.y,top)) for v in verts]
    centers = [Vector((pitch*math.cos(math.radians(a)),pitch*math.sin(math.radians(a)))) for a in angles]
    for tri in faces:
        p = sum((verts[i] for i in tri), Vector((0,0))) / len(tri)
        if p.length < inner or any((p-c).length < bore for c in centers):
            continue
        g.face(tuple(high[i] for i in tri), "silver")
        g.face(tuple(low[i] for i in reversed(tri)), "chassis")
    for j,loop in enumerate((outline, *holes)):
        lo = [g.vertex((x,y,top-depth)) for x,y in loop]
        hi = [g.vertex((x,y,top)) for x,y in loop]
        for i in range(len(loop)):
            k=(i+1)%len(loop)
            face=(lo[i],lo[k],hi[k],hi[i])
            g.face(face if j==0 else tuple(reversed(face)), "chassis" if j else "silver", True)


def bridge(g, lower, upper, material, smooth=True):
    for i in range(len(upper)):
        j = (i+1) % len(upper)
        g.face((lower[i],lower[j],upper[j],upper[i]), material, smooth)


def build_seat(g, frame, face_offset, back, large):
    top = back
    mounting_ring(g, top, large)
    # The load ring and skirts reach the actual pressure-body surface through
    # the insulation. A thin annular lip meets the machined mounting ring.
    radius = 1.035 if large else .735
    rings = []
    for r, level in ((radius*1.15,0), (radius*1.12,1), (radius*.98,2)):
        ring = []
        for x,y in circular(r):
            skin = frame.height(x,y,covers=False)-face_offset
            z = (skin-.025, skin+.050, top-.089)[level]
            ring.append(g.vertex((x,y,z)))
        rings.append(ring)
    g.face(tuple(reversed(rings[0])), "chassis")
    for low,high in zip(rings,rings[1:]):
        bridge(g, low, high, "paint")
    g.face(tuple(rings[-1]), "graphite")
    # The harness enters the stationary back housing below the mating face.
    # Connector pinout and routing under the blanket are not published geometry.
    r = radius
    g.box((-.34*r,.77*r,top-.27),(.54*r,.36*r,.31), "chassis",.04)
    for x in (-.46*r,-.23*r):
        a=Vector((x,.79*r,top-.27))
        b=Vector((x,.99*r,top-.31))
        c=Vector((x,1.13*r,frame.height(x,1.13*r)-face_offset+.025))
        g.tube(a,b,.047 if large else .035,"dark",12)
        g.tube(b,c,.047 if large else .035,"dark",12)


def blanket(g, frame, face_offset, large, variant):
    # Narrow bonded edge of the insulation, following the native housing. Do
    # not stack a second square cover under the already-fitted target adaptor.
    radius=1.17 if large else .835
    rows=[]
    for ratio,dz in ((.965,-.012),(1.004,.043),(1.069,.047),(1.135,.026),(1.16,-.009)):
        row=[]
        for x,y in circular(radius*ratio,80):
            height=frame.height(x,y)-face_offset
            row.append(g.vertex((x,y,height+dz)))
        rows.append(row)
    for j in range(len(rows)-1):
        bridge(g,rows[j+1],rows[j],"hem" if j in (0,len(rows)-2) else "fabric")


def link_interface(original, parent, collection, site_id):
    """Link existing master mesh data. Editing either family updates every socket."""
    def duplicate(source, new_parent):
        copy = source.copy()
        suffix = source.name.removeprefix(original.name).strip("_") or "FACE"
        copy.name = "CSS_" + site_id + "_" + suffix
        collection.objects.link(copy)
        copy.parent = new_parent
        if source == original:
            copy.matrix_parent_inverse = Matrix.Identity(4)
            copy.matrix_basis = Matrix.Identity(4)
        for child in source.children:
            duplicate(child, copy)
        return copy
    return duplicate(original, parent)


def add_fixed_connector_bank(Geometry, parent, collection, palette, name):
    """Outboard JYII connector bank on the powered fixed-type large adaptor.

    GB/T 47446-2026 Fig. 1 shows five receptacles opposite the visual target.
    Fig. 8's purely mechanical carrier lacks this bank. Across both flats the
    fixed type measures 562.5 mm, including the target-side edge at X=-283.6
    mm. The connector insert and protective lip profiles are approximations.
    """
    g = Geometry(name, parent, (0,0,0), collection, palette)
    outer_x = 1.3945
    g.box((1.300,0,-.352),(.059,1.070,.508),"paint",.017)
    for sign in (-1,1):
        g.box((1.342,sign*.521,-.352),(.075,.033,.500),"silver",.009)
        g.cuff((1.344,sign*.482,-.552),Vector((1,0,0)),.021,.023,"silver",12)

    def bevel_rect(y,z,half_w,half_h,corner):
        return [(y+v,z+w) for v,w in (
            (-half_w+corner,-half_h),(half_w-corner,-half_h),(half_w,-half_h+corner),
            (half_w,half_h-corner),(half_w-corner,half_h),(-half_w+corner,half_h),
            (-half_w,half_h-corner),(-half_w,-half_h+corner))]

    for index in range(5):
        y = (index-2)*.205
        # A recessed side-facing insert in a metal shield. The geometric return
        # and dark back are visible from oblique wrist-camera views.
        outer = bevel_rect(y,-.338,.071,.164,.018)
        hole = bevel_rect(y,-.338,.048,.134,.012)
        shield = [g.vertex((outer_x,a,b)) for a,b in outer]
        flange = [g.vertex((1.323,a,b)) for a,b in outer]
        opening = [g.vertex((outer_x,a,b)) for a,b in hole]
        back = [g.vertex((1.342,a,b)) for a,b in hole]
        bridge(g,flange,shield,"silver",False)
        bridge(g,shield,opening,"silver",False)
        bridge(g,opening,back,"graphite",False)
        g.face(tuple(back),"shadow")
        g.box((1.349,y,-.340),(.017,.033,.175),"graphite",.004)
    node = g.finish()
    node["fixedAdapterServices"] = True
    node["connectorFamily"] = "JYII"
    node["connectorCount"] = 5
    return node


def create_worksites(station_path, Geometry, empty, palette):
    bpy.context.view_layer.update()
    surfaces = housing_surfaces(station_path)
    masters = {LARGE:bpy.data.objects["ARM_TH_ADAPTER"], SMALL:bpy.data.objects["ARM_WT_ADAPTER"]}
    roots = []
    for code in ("TH","WT","MT"):
        collection = bpy.data.collections.new("Worksites · " + code)
        bpy.context.scene.collection.children.link(collection)
        root = empty("WORKSITES_" + code, collection)
        root["stationOrigin"] = (0., 0., 0.)
        root["stationRotation"] = (1., 0., 0., 0.)
        root["stationModule"] = code
        roots.append(root)
        for site in (s for s in SITES if s.module == code):
            large = site.family == LARGE
            master = masters[site.family]
            # Master data are expressed in the simulator's TIP mating frame.
            descendants=[o for o in master.children_recursive if o.type=="MESH"]
            to_master=master.matrix_world.inverted_safe()
            back=min((to_master @ o.matrix_world @ Vector(c)).z
                     for o in descendants for c in o.bound_box)
            frame=SurfaceFrame(site,surfaces)
            rad=1.2 if large else .85
            high=max(frame.height(x,y) for x,y in circular(rad,40))
            face_offset=max(0.,high)-back+.065
            if large:
                # Fig. 3 keeps a 900 mm diameter free from the rear mounting
                # plane. An upright shoe over a sloping hull may need more rise.
                low_clearance=max(frame.height(x,y) for r in (.75,1.5,2.25) for x,y in circular(r,64))
                face_offset=max(face_offset,low_clearance-back+.025)
            # Retain the surveyed mating planes while each structural saddle
            # reaches the actual rebuilt pressure hull beneath its debris shield.
            datum={"WT_FORE":11.52976,"MT_FORE":11.52976,"WT_AFT":10.89774,
                   "WT_MID":10.89773,"MT_MID":11.43550,"TH_NODE":7.81845808,
                   "TH_BARREL":11.43382072,"TH_RESOURCE":10.94983101}.get(site.id)
            if datum is not None:
                face_offset=max(face_offset,datum-frame.origin.dot(frame.normal))
            seat=empty("CSS_SITE_"+site.id, collection, root, frame.origin+frame.normal*face_offset)
            seat.rotation_mode="QUATERNION"
            seat.rotation_quaternion=frame.rotation
            seat["stationWorksite"]=True
            seat["siteId"],seat["module"],seat["interfaceFamily"]=site.id,code,site.family
            seat["purpose"],seat["placementConfidence"]="grapple","simulation"
            seat["nameZh"],seat["nameEn"]=site.zh,site.en
            seat["hostSurface"],seat["phase"]=site.hull,"onOrbit"
            seat["interfaceType"]="fixed" if large else "typeI"
            seat["powerDataInterface"]=True
            seat["installationBackZ"]=back
            seat["mountBoreCount"]=20 if large else 9
            seat["mountBoltCircleMm"]=400. if large else 275.
            seat["nominalUnitM"]=.2
            if site.id in PREFERRED_ANGLES:
                seat["preferredAngles"] = PREFERRED_ANGLES[site.id]
            if site.id in APPROACH_ROUTES:
                seat["approachRoutes"] = APPROACH_ROUTES[site.id]
            if site.id == "MT_MID":
                seat["coordinatedPath"] = MENGTIAN_COMBINED_ROUTE
            saddle=Geometry("CSS_"+site.id+"_SADDLE",seat,(0,0,0),collection,palette)
            build_seat(saddle,frame,face_offset,back,large)
            saddle.finish()
            fabric=Geometry("CSS_"+site.id+"_INSULATION",seat,(0,0,0),collection,palette)
            blanket(fabric,frame,face_offset,large,("TH","WT","MT").index(code))
            fabric.finish()
            link_interface(master,seat,collection,site.id)
            if large:
                add_fixed_connector_bank(Geometry,seat,collection,palette,"CSS_"+site.id+"_FIXED_CONNECTORS")
    return roots
