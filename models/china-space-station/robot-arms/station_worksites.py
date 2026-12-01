"""Editable, hull-fitted grapple bases for the three station modules.

GB/T 47446-2026 figs. 1, 9 and 10 define the interfaces. Luo, Ji & Wu
(2023, Shanghai Aerospace, pp. 4, 10) report two folding large and four
small adaptors on Mengtian. Exact transforms are reconstructions in V28
module coordinates. The evidence field qualifies each site's placement.
"""

import math
from dataclasses import dataclass, replace

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

from station_gltf import read_glb
from tianhe_terminal import folding_pin
import relocation_mechanism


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
    face: str | float
    hull: str
    covers: tuple
    evidence: str
    folding: bool = False
    clocking: float = 0.

    @property
    def module(self):
        return self.id[:2]


# x increases from the docking end. Cross is the second local face coordinate.
# The two oblique faces use the local cap normal and the resource berth view.
NORMALS = {
    "bottom": (0, 0, -1), "top": (0, 0, 1),
    "port": (0, -1, 0), "starboard": (0, 1, 0),
    "aftFlank": (0, -.81915, -.57358), "flagFlank": (0, -.892, .452),
}


def lab_covers(code, bay):
    return tuple(f"{code}_Working_white_cover_{bay}_{quadrant}" for quadrant in range(4))


SITES = (
    Worksite("TH_RESOURCE", LARGE, "天和资源舱侧后停泊位", "Tianhe aft resource berth", 64.8, 0, "aftFlank",
             "UD_FIXED_UNION_TH_AFT", (), "documented-section"),
    Worksite("TH_BARREL", LARGE, "天和小柱段天顶 · 天线前", "Tianhe zenith, ahead of antenna", 14.7, 0, 100.,
             "Small_cylinder", TH_SMALL_COVERS, "illustration-inference", clocking=-60.),
    Worksite("WT_FORE", LARGE, "问天近节点端腹侧 · 大臂适配器", "Wentian nodeward underside · large-arm fixture", 15.5, 1.0, "bottom",
             "UD_FIXED_UNION_WT", lab_covers("WT", 0), "illustration-inference"),
    Worksite("WT_AFT", SMALL, "问天工作舱后部外侧", "Wentian aft working bay", 35.0, -4.8, "port",
             "UD_FIXED_UNION_WT", lab_covers("WT", 2), "simulated"),
    Worksite("WT_MID", SMALL, "问天工作舱中部外侧", "Wentian middle working bay", 22.4, -4.8, "port",
             "UD_FIXED_UNION_WT", lab_covers("WT", 1), "simulated"),
    Worksite("WT_DORSAL", SMALL, "问天工作舱后部上外侧", "Wentian aft upper flank", 39.0, 0, 20.,
             "UD_FIXED_UNION_WT", lab_covers("WT", 2), "simulated"),
    Worksite("MT_FORE", LARGE, "梦天近节点端腹侧", "Mengtian nodeward underside", 15.0, 1.0, "bottom",
             "UD_FIXED_UNION_MT", lab_covers("MT", 0), "illustration-inference", True),
    Worksite("MT_FLAG", LARGE, "梦天工作舱国旗旁", "Mengtian working bay, beside flag", 25.5, 0, -5.,
             "UD_FIXED_UNION_MT", lab_covers("MT", 1), "photo-inference", True),
    Worksite("MT_MID", SMALL, "梦天工作舱中后部外侧", "Mengtian mid-aft working bay", 33.8, -3.0, "port",
             "UD_FIXED_UNION_MT", lab_covers("MT", 2), "simulated"),
    Worksite("MT_FORE_SMALL", SMALL, "梦天工作舱前部外侧", "Mengtian forward flank", 14.6, 0, "port",
             "UD_FIXED_UNION_MT", lab_covers("MT", 0), "simulated"),
    Worksite("MT_AFT_SMALL", SMALL, "梦天工作舱后部腹侧", "Mengtian aft underside", 38.3, 0, -60.,
             "UD_FIXED_UNION_MT", lab_covers("MT", 2), "simulated"),
    Worksite("MT_DORSAL", SMALL, "梦天工作舱上侧", "Mengtian upper working bay", 28.8, 0, 55.,
             "UD_FIXED_UNION_MT", lab_covers("MT", 1)+lab_covers("MT", 2), "simulated"),
)

# These are starting values for the live solver, relative to the sculpted
# stowed joint rotations. The runtime verifies forward kinematics and collisions
# against the currently assembled station before moving. IDs refer to footholds.
PREFERRED_ANGLES = {
    "TH_RESOURCE": {"home-base": (25.630369, -31.846589, -136.530226, 105.954502, -44.032859, 68.437542, 91.102496)},
    "WT_FORE": {
        "home-base": (1.490012, 83.296888, 19.609576, -130.635996, -68.97519, -96.703119, 88.511591),
        "home-park": (-100.995568, -83.216518, -85.465819, -109.409676, 14.871481, 96.783479, 10.991564),
    },
    "MT_FORE": {"home-park": (-1.814675, -84.080381, -82.787055, -123.890548, 26.70422, 95.919706, 91.841251)},
    "MT_FLAG": {"MT_FORE": (-127.338516, -27.557884, -17.390474, -60.836325, 143.977118, -29.693324, -54.233881)},
    "TH_BARREL": {"home-park": (-164.979183, 21.884338, 137.1560351, 71.595376, -21.4622789, 14.6605617, -42.6864867)},
    "WT_AFT": {"home-base": (22.979662, -9.800662, -113.721704, 82.362853, 31.359136, 9.800816, -22.979662)},
    "WT_MID": {"WT_AFT": (29.6593, 0, -121.7628, 63.5255, 58.2373, 0, -29.6593)},
    "WT_DORSAL": {"home-base": (-0.008159, 71.120152, 91.792008, -87.92076, -3.807401, -91.119422, -0.056266)},
    "MT_AFT_SMALL": {"MT_MID": (-147.711022, 27.81595, 41.891725, -83.08919, 118.928907, -61.742639, 86.333908)},
    "MT_DORSAL": {"MT_MID": (-18.932391, -90.34535, -89.951265, 108.496477, -37.555087, 35.345199, -0.136333)},
    "MT_FORE_SMALL": {"MT_MID": (11.971263, -24.443612, -142.855065, 124.466909, 18.389051, 24.443796, -11.970969)},
}

# After hand-off at MT_MID the shoulder is supporting the small arm. Fold the
# wrist outboard before slewing to the other three sites around the barrel.
SMALL_OUTBOARD_CLEAR = [-119.78126, 0, -67.40908, 56.53474, 10.87434, 0, 0]
APPROACH_ROUTES = {
    "WT_FORE": {"home-base": [
        [.967092, 43.263716, 8.893778, 8.280776, -35.180173, -46.736955, 44.038608],
    ]},
    "TH_BARREL": {"home-park": [
        [.65448, -57.15463, 72.58498, -24.2332, 80.6767, 28.58315, -10.1898],
        [-71.43468, 26.84537, 114.68837, 44.37731, 32.03777, 15.5043, -51.86175],
        [-124.56609, 34.88086, 116.51335, 73.11897, 11.04797, -19.13008, -23.02961],
    ]},
    "MT_FORE": {"home-park": [
        [-.750007, -43.472632, -40.045951, -64.493549, 14.536199, 8.528313, 45.746796],
    ]},
    "MT_FLAG": {"MT_FORE": [
        [-145.307415, -48.950112, -55.884639, -11.640421, 63.230489, 21.344358, -80.513808],
    ]},
    "WT_AFT": {"home-base": [
        [-68.82829, 34.23857, -4.2876, -12.42298, -43.86179, -61.43405, 13.22418],
        [2.59376, 23.05779, -70.07493, 92.49202, 33.44066, -14.63916, -9.61979],
    ]},
    "WT_DORSAL": {"home-base": [
        [-95, 0, 0, 0, 0, 0, 0],
        SMALL_OUTBOARD_CLEAR,
    ]},
    "MT_AFT_SMALL": {"MT_MID": [SMALL_OUTBOARD_CLEAR]},
    "MT_DORSAL": {"MT_MID": [SMALL_OUTBOARD_CLEAR]},
    "MT_FORE_SMALL": {"MT_MID": [SMALL_OUTBOARD_CLEAR]},
}


# From the as-assembled home fixtures to the Mengtian shoulder berth. Each row
# gives Tianhe J1–J7, then Wentian J1–J7 while their wrists hold the coupler.
# These are simulator solutions. The operator rechecks the assembled geometry.
MENGTIAN_COMBINED_ROUTE = [
    [23.31707, 88.25711, 31.42023, -137.55668, 29.88962, 24.98762, 14.79886,
     -156.21492, -11, -53.96492, -115.13728, 19.29983, -47, 0],
    [24.80799, 89.20895, 33.39665, -134.77087, 28.95442, 24.07899, 15.3992,
     -153.70766, -10.9768, -52.66064, -112.53846, 20.22657, -48.89365, 0.60033],
    [3.35805, 88.33927, 41.03727, -43.60507, 35.83743, -8.24432, 32.62419,
     -140.87687, -48.88192, -42.01454, -100.34598, 13.98446, -22.21068, 58.96497],
    [-8.29435, 82.25534, 33.34542, 3.81443, 41.02108, 1.19957, 55.75676,
     -140.30205, -55.33302, -37.04709, -100.53955, -13.38691, -16.33805, 83.77778],
    [-21.31191, 40.11544, 6.72269, 32.23182, 49.2638, 17.24034, 62.38039,
     -125.73055, -52.97584, -60.85765, -96.75855, -37.38838, 18.35097, 99.83197],
    [-92.25926, -14.02881, 18.62, 70.4398, 45.21088, 6.86719, 136.9783,
     -144.26523, -63.76463, -93.88975, -79.98613, -92.99057, 65.6388, 115.54201],
    [-56.80246, -35.97674, 13.31604, 130.92103, 66.31624, 37.51758, 112.90757,
     -163.84114, -100, -87.6421, -71.35173, -103.63334, 78.34156, 175],
    [-57.77303, -35.72855, 14.2334, 128.89255, 66.3642, 38.12737, 112.03407,
     -162.89901, -100, -88.2555, -70.42566, -103.14808, 78.13044, 175],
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
        if isinstance(site.face, str):
            self.normal = Vector(NORMALS[site.face]).normalized()
        else:
            # Elevation from the outboard (-Y) meridian, positive toward zenith.
            a = math.radians(site.face)
            self.normal = Vector((0, -math.cos(a), math.sin(a)))
        up = Vector((0, 1, 0)) if abs(self.normal.z) > .99 else (Z-self.normal*self.normal.z).normalized()
        self.origin = Vector((site.x, 0, 0)) + up * site.cross
        key_rotation = Quaternion(self.normal, math.radians(site.clocking))
        self.right = key_rotation @ up.cross(self.normal).normalized()
        self.up = key_rotation @ up
        self.rotation = Matrix((self.right, self.up, self.normal)).transposed().to_quaternion()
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


def link_interface(original, parent, collection, site_id, folding=False):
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
            if not (folding and child.name == "ARM_TH_ADAPTER_PIN"):
                duplicate(child, copy)
        return copy
    return duplicate(original, parent)


def flag_marking(geom, frame, face_offset):
    """A single conformal painted surface on the existing white panel."""
    # The coloured landmark restores the registration point visible in the
    # 2023 elbow-camera view. All five stars are inlaid in the same triangles
    # as the field, so the two colours cannot shimmer against one another.
    outline = [(0,0), (30,0), (30,20), (0,20)]
    points = [Vector(p) for p in outline]
    boundaries = [[0,1,2,3]]
    for x,y,r in ((5,15,3),(10,18,1),(12,16,1),(12,13,1),(10,11,1)):
        first = math.pi/2 if r==3 else math.atan2(15-y, 5-x)
        boundaries.append(list(range(len(points),len(points)+10)))
        for k in range(10):
            angle = first + math.pi*k/5
            radius = r if k%2==0 else r*.381966
            points.append(Vector((x+radius*math.cos(angle),y+radius*math.sin(angle))))
    # Keep the tessellation fine enough to follow the bent cover between tips.
    points.extend(Vector((x,y)) for x in range(0,31,3) for y in range(0,21,2))
    vertices,_,faces,_,_,membership = delaunay_2d_cdt(points, [], boundaries, 0, 1e-6)
    indices = []
    for vertex in vertices:
        x = -4.45 + (vertex.x-15)*.080
        y = (vertex.y-10)*.080
        indices.append(geom.vertex((x,y,frame.height(x,y)-face_offset+.012)))
    for face, regions in zip(faces,membership):
        if 0 in regions:
            geom.face(tuple(indices[i] for i in face), "flagYellow" if len(regions)>1 else "flagRed")
    return geom.finish()


def add_fixed_connector_bank(Geometry, parent, collection, palette, name, folding=False):
    """Outboard JYII connector bank on the powered large adaptor.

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
    node["fixedAdapterServices"] = not folding
    node["adapterType"] = "folding" if folding else "fixed"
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
        relocation_mechanism.build(code,root,collection,Geometry,empty,palette)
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
                   "WT_MID":10.89773,"MT_MID":11.43550}.get(site.id)
            if datum is not None:
                face_offset=max(face_offset,datum-frame.origin.dot(frame.normal))
            seat=empty("CSS_SITE_"+site.id, collection, root, frame.origin+frame.normal*face_offset)
            seat.rotation_mode="QUATERNION"
            seat.rotation_quaternion=frame.rotation
            seat["stationWorksite"]=True
            seat["siteId"],seat["module"],seat["interfaceFamily"]=site.id,code,site.family
            seat["purpose"],seat["placementConfidence"]="grapple","simulation"
            seat["placementBasis"]=site.evidence
            if code in ("WT","MT") and not large:
                seat["walkSurveyGroup"]=code+"-small-four"
            if site.folding:
                seat["walkSurveyGroup"]="MT-large-two"
            seat["nameZh"],seat["nameEn"]=site.zh,site.en
            seat["hostSurface"],seat["phase"]=site.hull,"onOrbit"
            seat["interfaceType"]="folding" if site.folding else "fixed" if large else "typeI"
            seat["powerDataInterface"]=True
            seat["installationBackZ"]=back
            seat["mountBoreCount"]=20 if large else 9
            seat["mountBoltCircleMm"]=400. if large else 275.
            seat["nominalUnitM"]=.2
            if site.id in PREFERRED_ANGLES:
                seat["preferredAngles"] = PREFERRED_ANGLES[site.id]
            if site.id in APPROACH_ROUTES:
                seat["approachRoutes"] = APPROACH_ROUTES[site.id]
            if site.id == "TH_BARREL":
                seat["walkFromHome"] = ["home-park"]
            if site.id == "MT_FLAG":
                seat["walkFromHome"] = ["MT_FORE"]
            if site.id == "MT_MID":
                seat["coordinatedPath"] = MENGTIAN_COMBINED_ROUTE
            saddle=Geometry("CSS_"+site.id+"_SADDLE",seat,(0,0,0),collection,palette)
            build_seat(saddle,frame,face_offset,back,large)
            saddle.finish()
            fabric=Geometry("CSS_"+site.id+"_INSULATION",seat,(0,0,0),collection,palette)
            blanket(fabric,frame,face_offset,large,("TH","WT","MT").index(code))
            fabric.finish()
            face=link_interface(master,seat,collection,site.id,site.folding)
            if site.id=="MT_FLAG":
                # The photographed national marking stays on its specific panel;
                # the independently placed simulator foothold is further ventral.
                flag_frame=SurfaceFrame(replace(site,face="flagFlank"),surfaces)
                marking=Geometry("CSS_MT_FLAG_HULL_MARKING",root,(0,0,0),collection,palette)
                paint=flag_marking(marking,flag_frame,0.)
                paint.location=flag_frame.origin
                paint.rotation_mode="QUATERNION"
                paint.rotation_quaternion=flag_frame.rotation
            if site.folding:
                folding_pin(face,collection,site.id,Geometry,empty,palette)
            if large:
                bank_name = "CSS_" + site.id + ("_FOLDING_CONNECTORS" if site.folding else "_FIXED_CONNECTORS")
                add_fixed_connector_bank(Geometry,seat,collection,palette,bank_name,site.folding)
    return roots
