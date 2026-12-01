"""Editable, hull-fitted grapple bases for the three station modules.

GB/T 47446-2026 figs. 1, 9 and 10 define the interfaces. Luo, Ji & Wu
(2023, Shanghai Aerospace, pp. 4, 10) report two folding large and four
small adaptors on Mengtian. Exact transforms are reconstructions in V28
module coordinates. The evidence field qualifies each site's placement.
"""

import math
from dataclasses import dataclass

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

from station_gltf import read_glb
from tianhe_terminal import folding_pin, front_outline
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
    "aftFlank": (0, -.81915, -.57358),
}


def lab_covers(code, bay):
    return tuple(f"{code}_Working_white_cover_{bay}_{quadrant}" for quadrant in range(4))


SITES = (
    Worksite("TH_RESOURCE", LARGE, "天和资源舱侧后停泊位", "Tianhe aft resource berth", 64.8, 0, "aftFlank",
             "UD_FIXED_UNION_TH_AFT", (), "documented-section"),
    # On the zenith meridian the unclocked local X follows the module's +X.
    Worksite("TH_BARREL", LARGE, "天和小柱段天顶 · 天线前", "Tianhe zenith, ahead of antenna", 14.95, 0, "top",
             "Small_cylinder", TH_SMALL_COVERS, "illustration-inference", clocking=75.),
    Worksite("WT_FORE", LARGE, "问天近节点端腹侧 · 大臂适配器", "Wentian nodeward underside · large-arm fixture", 15.5, 0, "bottom",
             "UD_FIXED_UNION_WT", lab_covers("WT", 0), "illustration-inference"),
    # The nodeward of the two original circular caps is centered on this
    # starboard meridian. Its use as a grapple site is a simulator placement.
    Worksite("WT_NODE_FLANK", LARGE, "问天近节点端侧面 · 大臂适配器", "Wentian nodeward flank · large-arm fixture", 18.5, 0, "starboard",
             "UD_FIXED_UNION_WT", lab_covers("WT", 0), "user-reconstruction"),
    Worksite("WT_AFT", SMALL, "问天工作舱后部外侧", "Wentian aft working bay", 35.0, -4.8, "port",
             "UD_FIXED_UNION_WT", lab_covers("WT", 2), "simulated"),
    Worksite("WT_MID", SMALL, "问天工作舱中部外侧", "Wentian middle working bay", 22.4, -4.8, "port",
             "UD_FIXED_UNION_WT", lab_covers("WT", 1), "simulated"),
    Worksite("WT_DORSAL", SMALL, "问天工作舱后部上外侧", "Wentian aft upper flank", 39.0, 0, 20.,
             "UD_FIXED_UNION_WT", lab_covers("WT", 2), "simulated"),
    Worksite("MT_FORE", LARGE, "梦天近节点端腹侧", "Mengtian nodeward underside", 15.0, 0, "bottom",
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
    "TH_RESOURCE": {
        "home-base": (25.630369, -31.846589, -136.530226, 105.954502, -44.032859, 68.437542, 91.102496),
        "home-park": (-164.9679249, -28.7564724, -21.2101552, -107.3680469, 142.1002376, -24.6837931, -14.491641),
    },
    "WT_FORE": {
        "home-base": (1.4176576, 83.3137675, 18.6752769, -126.5093944, -72.1537252, -96.6861505, 88.5702224),
        "home-park": (-100.8779254, -83.1551604, -88.0909111, -105.9505531, 14.041979, 96.8448414, 10.8784459),
    },
    "WT_NODE_FLANK": {"WT_FORE": (-117.1314537, 8.3793384, 2.5777492, -55.7420713, 147.4350028, -26.8185287, 80.6019959)},
    "MT_FORE": {
        "home-base": (-71.6560640, -63.5839522, -7.9843012, 122.3315044, -114.3468221, 63.5839737, 161.6564376),
        "home-park": (-.7498145, -84.1680249, -80.4045992, -128.0900991, 28.4938549, 95.8319783, 90.7489556),
    },
    "MT_FLAG": {"MT_FORE": (-121.7171219, -37.5550526, -20.6418905, -58.4334474, 144.4563507, -21.2273261, -46.3406216)},
    "TH_BARREL": {
        "MT_FORE": (96.7768909, 35.6004168, 113.4319774, 115.5478713, -48.9798404, 35.6004186, -98.2230910),
        "home-base": (-122.1882780, 8.0248608, 13.1254451, -68.5289489, -124.5964975, 8.0248581, -47.1882817),
    },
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
    "WT_NODE_FLANK": {"WT_FORE": [
        [15.8393181, 63.1368344, 5.7841749, -113.8028526, -100.0085344, -99.7665127, 117.9712181],
    ]},
    "TH_BARREL": {"home-base": [
        [21.2615639, -17.2644064, -144.9913099, 99.9948183, 2.2323307, 64.0567137, 127.6697844],
        [-47.4525361, -56.3799926, -77.3590117, 29.6403073, -22.6774922, 75.0317196, 75.0067926],
        [-126.7984968, .3401052, 8.3986904, -65.8659845, -117.9831680, 88.0169935, 65.9001847],
        [-96.6708368, -23.8015943, 39.7655881, -130.3639397, -142.2792344, 33.7244367, -24.8789996],
        [-121.3229046, -31.0682425, 23.6815827, -118.2132181, -128.9381995, 7.8986916, -44.5025548],
        [-125.0242638, -21.6326535, 15.2794241, -102.2132181, -128.0087905, 7.7865522, -42.8207275],
    ], "MT_FORE": [
        [-98.2007254, -53.307659, 25.1106041, 81.9252179, -50.9400921, 84.2193062, 93.2127769],
        [-42.5465576, 10.8270299, 23.5177182, 13.4800281, 44.7471889, 10.6963398, 19.5451833],
        [47.3847935, 41.3858081, -1.9302412, 42.1654491, 57.4783787, 9.0420644, -62.9558747],
        [25.4603688, 52.2287394, 10.7418725, 39.3074798, 43.9894924, -6.4287657, -69.7145777],
        [17.4757544, 23.2287394, 5.2236441, 54.1490914, 17.1530083, -3.5138589, -55.1246894],
        [93.1350172, 30.7181592, 104.395926, 113.6998681, -45.9130936, 31.0750505, -93.1271066],
    ]},
    "MT_FORE": {"home-park": [
        [-.750007, -43.472632, -40.045951, -64.493549, 14.536199, 8.528313, 45.746796],
    ]},
    "MT_FLAG": {"MT_FORE": [
        [-91.7586716, -17.3283333, -4.6596178, 46.3885264, -83.8779991, 81.7899664, 128.8251438],
        [-77.887651, -51.5187889, 14.0446544, 35.1486559, 18.1220009, 58.3734100, 49.9107918],
        [-105.8823547, -53.9025248, -22.8650114, -8.9495063, 42.4328050, 7.8196645, 16.1005929],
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
    [23.76082, 88.9836, 31.56815, -137.99949, 30.97267, 24.66954, 15.50655,
     -155.69955, -11.04249, -53.77016, -114.62984, 19.46839, -47.38474, 0.16145],
    [24.79901, 89.60331, 33.39596, -134.70679, 28.99324, 24.11673, 15.48491,
     -153.95215, -11.00187, -52.68952, -112.49302, 20.22824, -48.93161, 0.68604],
    # Lift Tianhe J2 clear of its solar wing before unfolding the coupled arms.
    [12.09022, 92.69256, 37.93979, -80.61167, 33.01321, 4.986, 25.65708,
     -146.05613, -33.38607, -46.55796, -105.31321, 16.46522, -33.18789, 35.23345],
    [3.34958, 88.91005, 41.06487, -43.40701, 35.778, -8.17142, 32.65312,
     -140.62554, -48.78111, -42.3409, -100.3752, 13.87714, -22.35994, 58.9939],
    [-8.40114, 82.21676, 33.27646, 4.09902, 40.8788, 1.71615, 56.03362,
     -139.36995, -55.41483, -36.97889, -100.2498, -13.40055, -16.26055, 84.05464],
    [-21.34162, 39.97237, 6.72177, 32.77794, 49.39827, 17.57218, 62.6221,
     -125.19822, -53.18894, -61.02913, -96.63219, -37.47326, 18.37827, 100.07368],
    [-92.07991, -13.79764, 18.12758, 70.80161, 45.44375, 6.89857, 137.08713,
     -144.28628, -64.13678, -93.70967, -79.99483, -93.0394, 65.59711, 115.65084],
    [-57.01593, -36.00513, 12.88792, 130.86042, 66.41771, 37.67852, 112.92857,
     -164.03794, -100, -87.52455, -71.25932, -103.721, 78.24345, 175],
    [-57.98967, -35.7699, 13.7801, 128.84626, 66.4692, 38.30993, 112.05616,
     -163.11077, -100, -88.12945, -70.33081, -103.24219, 78.03416, 175],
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


def fitted_back(g, back, large, at_hull):
    # Continue the two-flat large housing or round small housing down to the
    # curved host. Its lower edge is cut to the hull with an open service bore.
    outline = front_outline(1.453,-1.288,1.268) if large else circular(.749,64)
    if large:
        # Intersections with each flat can leave a long straight edge in the
        # face outline. Subdivide it to follow the curved hull at the foot.
        points=[]
        for i,(x,y) in enumerate(outline):
            u,v=outline[(i+1)%len(outline)]
            count=max(1,math.ceil(math.hypot(u-x,v-y)/.095))
            points.extend((x+(u-x)*j/count,y+(v-y)*j/count) for j in range(count))
        outline=points
    bore_scale = .56 if large else .72
    outside = [g.vertex((x,y,back+.005)) for x,y in outline]
    inside = [g.vertex((x*bore_scale,y*bore_scale,back+.005)) for x,y in outline]
    last = outside
    for ratio in np.linspace(1.,bore_scale,9):
        foot=[]
        for x,y in outline:
            u,v=x*ratio,y*ratio
            # An edge of the Tianhe shoulder can change slope within one face.
            # The low neighbouring sample keeps the narrow contact band seated.
            z=min(at_hull(u+dx,v+dy) for dx,dy in ((0,0),(.045,0),(-.045,0),(0,.045),(0,-.045)))
            foot.append(g.vertex((u,v,z)))
        bridge(g,foot,last,"pale" if large else "paint",last is outside)
        last=foot
    bridge(g,inside,last,"chassis")
    bridge(g,outside,inside,"chassis",False)


def build_seat(g, frame, face_offset, back, large):
    mounting_ring(g, back, large)
    fitted_back(g,back,large,
                lambda x,y: frame.height(x,y,covers=False)-face_offset-.035)


def blanket(g, frame, face_offset, large, variant):
    # Narrow bonded edge of the insulation, following the native housing. Do
    # not stack a second square cover under the already-fitted target adaptor.
    radius=1.17 if large else .68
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
    surfaces = housing_surfaces(station_path, ("UD_FIXED_UNION_TH_NODE",))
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
        relocation_mechanism.build(code,root,collection,Geometry,empty,palette,surfaces)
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
                seat["walkFromHome"] = ["MT_FORE"]
                # With no Mengtian, the wrist takes the original home base.
                # Turn the left solar wing edge-on for the final reach.
                seat["walkAlternatives"] = {"core": ["home-park", "TH_RESOURCE", "home-base"]}
            if site.id == "MT_FLAG":
                seat["walkFromHome"] = ["MT_FORE"]
            if site.id == "WT_NODE_FLANK":
                seat["walkFromHome"] = ["WT_FORE"]
            if site.id == "WT_MID":
                seat["walkFromHome"] = ["WT_AFT"]
            if site.id == "MT_MID":
                seat["coordinatedPath"] = MENGTIAN_COMBINED_ROUTE
            saddle=Geometry("CSS_"+site.id+"_SADDLE",seat,(0,0,0),collection,palette)
            build_seat(saddle,frame,face_offset,back,large)
            saddle.finish()
            fabric=Geometry("CSS_"+site.id+"_INSULATION",seat,(0,0,0),collection,palette)
            blanket(fabric,frame,face_offset,large,("TH","WT","MT").index(code))
            fabric.finish()
            face=link_interface(master,seat,collection,site.id,site.folding)
            if site.folding:
                folding_pin(face,collection,site.id,Geometry,empty,palette)
            if large:
                bank_name = "CSS_" + site.id + ("_FOLDING_CONNECTORS" if site.folding else "_FIXED_CONNECTORS")
                add_fixed_connector_bank(Geometry,seat,collection,palette,bank_name,site.folding)
    return roots
