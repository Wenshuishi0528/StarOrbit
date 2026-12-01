"""The six flight-covered control moment gyros on Tianhe's forward cone.

Zhang et al., fig. 3, p. 1359 (10.1360/SST-2021-0517), shows the casing.
CAST's assembly photographs (www.cast.cn/news/7487), Wang et al., fig. 6A
(10.34133/space.0035), and CMSE's three Shenzhou-16 views (2023-11-27)
constrain the exterior and cradle. Feng et al., sec. 1
(10.3969/j.issn.1673-8748.2023.06.009), describes the mounting sectors.
Sizes are photo estimates relative to the 4.2 m barrel, in 1:200 millimetres.
"""
import math

import bpy
from mathutils import Matrix, Vector


LEGACY_UNITS = tuple(f"CMG_{i:02d}_" for i in range(1, 7))
LEGACY_LOOMS = {"TH_V09_SHOULDER_ATTACHED_BUNDLE_1","TH_V09_SHOULDER_ATTACHED_BUNDLE_2"}
X, Z = Vector((1, 0, 0)), Vector((0, 0, 1))
# Module azimuth from +Y (Wentian) towards +Z (zenith). The isolated unit
# occupies IV towards I. The camera crops the crown; its bearing is estimated.
# The last two angles set the visible cover tilt, not the internal gimbal axis.
MOUNTS = (
    (-24, 13, -6), (32, 11, 14), (69, 5, -16),
    (99, 28, 76), (120, -4, -14), (157, 11, -7),
)


def join(g, lower, upper, material, smooth=False, *, reverse=False):
    for i in range(len(lower)):
        j = (i + 1) % len(lower)
        face = (lower[i], lower[j], upper[j], upper[i])
        g.face(face[::-1] if reverse else face, material, smooth)


def casing(g):
    """Figure 3, p.1359: two opposed trunnions on a ribbed drum, front and back covers."""
    sectors = 20
    fractions = (0, .075, .135, .21, .50, .79, .865, .925)
    steps = len(fractions)
    angles = [(sector + u) * math.tau / sectors for sector in range(sectors) for u in fractions]
    count = len(angles)
    # The broad lands around the drive and opposite bearing interrupt the rib pattern.
    patch = steps
    boss_starts = ((-patch) % count, count // 2 - patch)
    recess = (0, 0, .28, 1, 1, 1, .28, 0)

    def rim(z, radii, skip_ports=False):
        ring = []
        for i, a in enumerate(angles):
            if skip_ports and any(0 < (i - start) % count < 2 * patch for start in boss_starts):
                ring.append(None)
                continue
            r = radii(i, a) if callable(radii) else radii
            ring.append(g.vertex((r * math.cos(a), r * math.sin(a), z)))
        return ring

    def ear(a):
        # Four cast feet on the back flange. Each has a flat tip and clipped shoulders.
        deg = math.degrees(a) % 180
        d = min(abs(deg - 36), abs(deg - 144))
        return max(0, min(1, (13.8 - d) / 7.5))

    def drum(i, a):
        return min(1.66, 1.575 / max(.001, abs(math.cos(a))))

    def belt_radius(depth):
        return lambda i, a: drum(i, a) - depth * recess[i % steps]

    def dish(base, radius, height, side, edge, material):
        # A spherical segment ends at a single pole; both covers have an actual side profile.
        sphere = (radius * radius + height * height) / (2 * height)
        arc = math.acos(1 - height / sphere)
        ring = edge
        for i in range(1, 12):
            t = arc * (1 - i / 12)
            nxt = rim(base + side * (height - sphere * (1 - math.cos(t))), sphere * math.sin(t))
            join(g, ring, nxt, material, True, reverse=side < 0)
            ring = nxt
        pole = g.vertex((0, 0, base + side * height))
        for i in range(count):
            face = (ring[i], ring[(i + 1) % count], pole)
            g.face(face if side > 0 else face[::-1], material, True)

    def fastened_ring(outer, inner, pitch, z, side, material):
        for k in range(sectors):
            span = [(k * steps + i) % count for i in range(steps + 1)]
            boundary = [outer[i] for i in span] + [inner[i] for i in reversed(span)]
            if side < 0:
                boundary.reverse()
            a = angles[span[steps // 2]]
            cx, cy = pitch * math.cos(a), pitch * math.sin(a)
            polar = [math.atan2(g.vertices[i][1] - cy, g.vertices[i][0] - cx) for i in boundary]
            ring = boundary
            for radius, dz, mat in ((.049, 0, material), (.038, -.015, "hem"), (.034, -.005, "silvercloth")):
                new = [g.vertex((cx + radius * math.cos(v), cy + radius * math.sin(v), z + side * dz)) for v in polar]
                join(g, ring, new, mat)
                ring = new
            g.face(tuple(ring), "silvercloth")

    # Rear cover and integral mounting tabs are part of the same closed casting.
    rear_inner = rim(-.92, 1.375)
    rear_outer = rim(-.92, 1.52)
    dish(-.92, 1.375, .245, -1, rear_inner, "pale")
    fastened_ring(rear_outer, rear_inner, 1.447, -.92, -1, "silvercloth")
    lower = rim(-.865, 1.53)
    join(g, rear_outer, lower, "hem")
    underside = rim(-.845, lambda i, a: drum(i, a) + .27 * ear(a))
    join(g, lower, underside, "wing_body")
    lug_edge = rim(-.775, lambda i, a: drum(i, a) + .29 * ear(a))
    join(g, underside, lug_edge, "wing_body")
    lug_face = rim(-.685, lambda i, a: drum(i, a) + .24 * ear(a))
    join(g, lug_edge, lug_face, "wing_body")

    # The recesses are rectangular bays with a floor, straight ribs and unbroken
    # front/back rails. This also leaves metal behind each rib at print scale.
    rows = [rim(-.675, drum)]
    join(g, lug_face, rows[0], "pale")
    for z, depth in ((-.605, 0), (-.562, .135), (-.505, .202),
                     (-.13, .202), (-.073, .135), (-.030, 0), (.075, 0)):
        rows.append(rim(z, belt_radius(depth), skip_ports=z < .075))
    for layer, (lower, upper) in enumerate(zip(rows, rows[1:])):
        for i in range(count):
            if any((i - start) % count < 2 * patch for start in boss_starts):
                continue
            j = (i + 1) % count
            g.face((lower[i], lower[j], upper[j], upper[i]), "wing_body", layer in (0, 6))

    for start, sign in zip(boss_starts, (1, -1)):
        indices = [(start + k) % count for k in range(2 * patch + 1)]
        boundary = ([rows[0][i] for i in indices] + [row[indices[-1]] for row in rows[1:-1]]
                    + [rows[-1][i] for i in reversed(indices)] + [row[indices[0]] for row in reversed(rows[1:-1])])
        center_z = -.300
        polar = [math.atan2(g.vertices[i][2] - center_z, sign * g.vertices[i][1]) for i in boundary]
        ring = boundary
        # Figure 3 shows a short bearing cover on one side and a stepped drive
        # housing on the other. Both centre lines are in the plane of the cover.
        short = ((1.62,.352), (1.68,.35), (1.70,.298), (1.81,.292), (1.845,.258))
        long = ((1.62,.352), (1.71,.35), (1.73,.29), (1.88,.29), (1.91,.32),
                (1.97,.32), (1.985,.260), (2.09,.254), (2.115,.218))
        for x, radius in short if sign > 0 else long:
            new = [g.vertex((sign * x, sign * radius * math.cos(v), center_z + radius * math.sin(v))) for v in polar]
            join(g, ring, new, "silvercloth" if x < 1.73 else "wing_body", x > 1.74)
            ring = new
        # A short keyed cap, softened on the rim, belongs to the bearing.
        if sign > 0:
            for x, scale in ((1.85, 1), (1.885, .91)):
                end = [g.vertex((x, .145 * scale * math.copysign(abs(math.cos(v))**.63,math.cos(v)),
                                 center_z + .085 * scale * math.copysign(abs(math.sin(v))**.63,math.sin(v)))) for v in polar]
                join(g, ring, end, "pale")
                ring = end
        g.face(tuple(ring), "wing_body")

    lip = rows[-1]
    for z, r, material in ((.09,1.62,"silvercloth"), (.105,1.59,"hem"), (.14,1.59,"hem"),
                            (.145,1.65,"silvercloth"), (.189,1.65,"silvercloth")):
        new = rim(z, r)
        join(g, lip, new, material, True)
        lip = new
    inner = rim(.189, 1.495)
    fastened_ring(lip, inner, 1.57, .189, 1, "silvercloth")
    dish(.189, 1.495, 1.015, 1, inner, "white")
    return g.finish()


def crown_cradle(g, hull, origin, rotation, radial, tangent):
    """Side mount visible below the edge-on crown CMG in the Shenzhou-16 photographs."""
    inv = rotation.inverted()
    stations = (0, .065, .205, .29, .55, .82, .885, .945, 1)
    columns = 8
    top, bottom = {}, {}
    faces = []
    # The camera sees a broad longitudinal cheek and a diagonal stay under
    # the lid. Both join the forward shoe and the cone sill as one solid.
    for i in range(len(stations) - 1):
        for j in range(columns - 1):
            if j == 3 and 2 <= i < 6:
                continue
            faces.append(((i,j), (i,j+1), (i+1,j+1), (i+1,j)))
    edges = {}
    for face in faces:
        for key in face:
            if key in top:
                continue
            i, j = key
            s = stations[i]
            back, cheek = -.91 - .35*s, -.005 - .10*s
            stay = .46 + 1.16*s
            inside = stay - (.40 + .065*s)
            across = (back,back+.12,cheek-.12,cheek,inside,inside+.075,stay-.075,stay)[j]
            radial_lift = .15 * s
            crown = (.70,.85,.81,.68,.62,.73,.72,.60)[j] + radial_lift
            sole = (-.63,-.83,-.82,-.68,.15,.075,.075,.16)[j] + radial_lift
            for store, height in ((top,crown),(bottom,sole)):
                yz = radial * (origin.dot(radial) + height) + tangent * across
                contact = hull.ray_cast(yz + 25 * X, X, 15)[0]
                if contact is None:
                    raise ValueError(f"{g.name}: cradle foot leaves the forward cone")
                front_x = origin.x + .83 + .07 * abs(height)
                end_x = contact.x + .105
                world = yz + X * (front_x + s * (end_x-front_x))
                store[key] = g.vertex(inv @ (world - origin))
        g.face(tuple(top[key] for key in face), "pale")
        g.face(tuple(bottom[key] for key in reversed(face)), "wing_body")
        for a,b in zip(face, (*face[1:],face[0])):
            if (b,a) in edges:
                del edges[b,a]
            else:
                edges[a,b] = True
    for a,b in edges:
        g.face((top[b], top[a], bottom[a], bottom[b]), "wing_body")
    return g.finish()


def saddle(g, hull, origin, rotation, radial, tangent):
    # The thermal cover over the flight bracket broadens into a clipped,
    # oblong footprint. Cast every point into the actual retained cone.
    inv = rotation.inverted()
    rows = [[] for _ in range(7)]
    for i in range(48):
        a = i * math.tau / 48
        u, v = math.cos(a), math.sin(a)
        square = (abs(u) ** 3.8 + abs(v) ** 3.8) ** (-1 / 3.8)
        yz = radial * (9.14 + 1.26 * v * square) + tangent * (1.75 * u * square)
        hit = hull.ray_cast(yz + 25 * X, X, 15)[0]
        if hit is None:
            raise ValueError(f"{g.name}: mounting foot leaves the forward cone")
        foot = inv @ (hit - origin)
        upper = Vector((1.49 * u, 1.49 * v, -.745))
        skirt = foot - inv @ (.12 * X)
        rows[0].append(g.vertex(foot + inv @ (.10 * X)))
        rows[1].append(g.vertex(skirt))
        # One broad fastening band around the otherwise smooth thermal cover.
        for row, t, raised in ((2,.36,0), (3,.38,.045), (4,.44,.045), (5,.46,0)):
            point = skirt.lerp(upper, t)
            point.x = point.x * 1.03 + raised * u
            point.y += raised * v
            rows[row].append(g.vertex(point))
        rows[-1].append(g.vertex(upper))
    # A triangulated hidden cap follows the non-planar mounting perimeter.
    lip = rows[0]
    center = g.vertex(sum((Vector(g.vertices[i]) for i in lip), Vector()) / len(lip))
    for i in range(len(lip)):
        g.face((lip[(i + 1) % len(lip)], lip[i], center), "paint")
    for lower, upper, material in zip(rows, rows[1:], ("hem","pale","pale","hem","pale","pale")):
        join(g, lower, upper, material, True)
    g.face(tuple(rows[-1]), "pale")
    return g.finish()


def shoulder_loom(g, hull, fore_angle, aft_angle, bend):
    # Two bound runs follow the cone. Their underside beds into the exterior
    # along the whole route, including the turns visible in the flight photos.
    # The cable grouping is illustrative; no connector pinout is inferred.
    samples = []
    for i in range(29):
        t = i / 28
        a = math.radians(fore_angle + (aft_angle - fore_angle) * t + bend * math.sin(math.tau * t))
        radial = Vector((0, math.cos(a), math.sin(a)))
        origin = X * (33.19 + 4.48 * t) + radial * 14
        point, normal, _, _ = hull.ray_cast(origin, -radial, 12)
        if point is None:
            raise ValueError(f"{g.name}: service loom leaves the cone")
        samples.append((point, normal if normal.dot(radial) > 0 else -normal))
    # A continuous two-lobed section, with widened keeper bands at two stations.
    profile = ((-.235,-.052),(.235,-.052),(.235,.035),(.208,.102),
               (.148,.136),(.084,.136),(.033,.104),(0,.065),(-.033,.104),
               (-.084,.136),(-.148,.136),(-.208,.102),(-.235,.035))
    previous = None
    for i, (point, normal) in enumerate(samples):
        tangent = (samples[min(i + 1, 28)][0] - samples[max(i - 1, 0)][0]).normalized()
        side = normal.cross(tangent).normalized()
        up = tangent.cross(side)
        tied = i in (6, 7, 21, 22)
        sink = .10 if i in (0, 28) else 0
        ring = [g.vertex(point + side * w * (1.15 if tied else 1)
                         + up * (h * (1.26 if tied else 1) - sink)) for w, h in profile]
        if previous is None:
            g.face(tuple(reversed(ring)), "pale")
        else:
            join(g, previous, ring, "hem" if tied else "pale", not tied)
        previous = ring
    g.face(tuple(previous), "pale")
    return g.finish()


def build(root, collection, hull, Geometry, empty, palette):
    master = None
    for i, (azimuth, radial_tilt, tangent_tilt) in enumerate(MOUNTS, 1):
        angle = math.radians(azimuth)
        radial = Vector((0, math.cos(angle), math.sin(angle)))
        tangent = Vector((0, -math.sin(angle), math.cos(angle)))
        axis = (-X + math.tan(math.radians(radial_tilt)) * radial
                + math.tan(math.radians(tangent_tilt)) * tangent).normalized()
        u = (tangent - tangent.dot(axis) * axis).normalized()
        rotation = Matrix((u, axis.cross(u), axis)).transposed().to_quaternion()
        # Seat the casting clear of the real tapered shell at every azimuth.
        # The edge-on case needs slightly more radial clearance for its back lugs.
        radius = 9.15 if i == 4 else 8.93
        origin = 32.43 * X + radius * radial
        name = f"TH_CMG_{i:02d}"
        unit = empty(name, collection, root, origin)
        unit.rotation_mode = "QUATERNION"
        unit.rotation_quaternion = rotation
        unit["equipment"] = "exteriorControlMomentGyro"
        unit["azimuthDeg"] = azimuth
        unit["placementBasis"] = "photo-estimate; documented sector"
        if master is None:
            master = casing(Geometry(name + "_HOUSING", unit, (0,0,0), collection, palette)).data
        else:
            housing = bpy.data.objects.new(name + "_HOUSING", master)
            collection.objects.link(housing)
            housing.parent = unit
        mount = crown_cradle if i == 4 else saddle
        mount(Geometry(name + "_SADDLE", unit, (0,0,0), collection, palette),
              hull, origin, rotation, radial, tangent)
    for i, (fore, aft, curve) in enumerate(((83, 85, 1.65), (183, 189, 2.1)), 1):
        g = Geometry(f"TH_SHOULDER_SERVICE_LOOM_{i}", root, (0,0,0), collection, palette)
        shoulder_loom(g, hull, fore, aft, curve)
