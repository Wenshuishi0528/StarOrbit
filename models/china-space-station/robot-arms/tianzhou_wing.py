"""Tianzhou's two three-leaf, semi-rigid arrays, in the V27 1:200 print coordinates.

Lei et al., Space 2023, Fig. 1 (doi:10.34133/space.0006) gives a 14.919 m
span and a 1.670 m leaf pitch. The inboard diagonal members run to both ends
of the first crossbeam. Two bevelled openings pass all the way through the
inboard yoke. The same watertight moving wing is used for the STL kit.
"""

import math
from exterior_source import Source
from lab_wings import original_material


CENTER_X = 43.25
TIP = 37.2975
LEAF = 8.35
FIRST = TIP - 3 * LEAF
HALF_WIDTH = 7.50
FIELD_EDGE = 6.98
ROOT_Y = 8.32
ROOT_HALF_WIDTH = 1.05
DIAGONAL_FACE_WIDTH = .86
DIAGONAL_THROAT_WIDTH = .99


def inner_diagonal(y, normal_width):
    """Locate the hole edge at constant perpendicular distance from the spar edge."""
    slope=(HALF_WIDTH-ROOT_HALF_WIDTH)/(FIRST-ROOT_Y)
    return ROOT_HALF_WIDTH+slope*(y-ROOT_Y)-normal_width*math.hypot(1,slope)


def wing_materials(station_path, palette):
    materials = {entry["name"]: entry for entry in Source(station_path).doc["materials"]}
    return {**palette, "frame": original_material(materials["TZ02_thermal_white"]),
            "cell": original_material(materials["TZ02_solar_blue"])}


def build_wing(Geometry, root, collection, palette, side):
    g = Geometry(f"TZ_SOLAR_WING_{side}", root, (0, 0, 0), collection, palette)
    indices = {}

    def vertex(x, y, z):
        # Exactly the same seam vertices belong to the webs, cells, and edge walls.
        point = (round(CENTER_X + x, 6), round(side * y, 6), round(z, 6))
        if point not in indices:
            indices[point] = g.vertex(point)
        return indices[point]

    def face(coords, material, reverse=False):
        vs = [vertex(*p) for p in coords]
        g.face(tuple(reversed(vs)) if ((side < 0) != reverse) else tuple(vs), material)

    def quad_between(a, b, material):
        for i in range(len(a) - 1):
            face([a[i], a[i+1], b[i+1], b[i]], material)

    # Split the flared yoke around its stiff centre web. On the prototype the
    # two diagonals land on the outer rail, not halfway into the cell laminate.
    for lateral in (1, -1):
        shape = [(0, ROOT_Y), (ROOT_HALF_WIDTH, ROOT_Y), (HALF_WIDTH, FIRST), (0, FIRST)]
        opening = [(.47, 9.32), (inner_diagonal(9.32,DIAGONAL_FACE_WIDTH),9.32),
                   (inner_diagonal(FIRST-.60,DIAGONAL_FACE_WIDTH),FIRST-.60),(.47,FIRST-.60)]
        throat = [(.57, 9.46), (inner_diagonal(9.46,DIAGONAL_THROAT_WIDTH),9.46),
                  (inner_diagonal(FIRST-.75,DIAGONAL_THROAT_WIDTH),FIRST-.75),(.57,FIRST-.75)]
        for up in (1, -1):
            def platform(loop, height):
                return [(lateral*x, y, up*height) for x,y in loop]
            o = platform(shape, .81)
            m = platform(opening, .81)
            f = platform(throat, .57)
            reverse = lateral*up < 0
            for i in range(4):
                j = (i+1) % 4
                if i == 2:
                    # The wing deck joins this edge at its actual frame/field boundary.
                    divider = (lateral*FIELD_EDGE, FIRST, up*.81)
                    for tri in [(o[i], divider, m[i]), (divider, m[j], m[i]), (divider, o[j], m[j])]:
                        face(tri, "frame", reverse)
                else:
                    face([o[i], o[j], m[j], m[i]], "frame", reverse)
                face([m[i], m[j], f[j], f[i]], "frame", reverse)
        # The aperture's inside wall joins both bevels. The centre web, outer
        # diagonal, and end crossbeam remain continuous print material.
        for i in range(len(throat)):
            j=(i+1)%len(throat)
            xi,yi=throat[i];xj,yj=throat[j]
            face([(lateral*xi,yi,.57),(lateral*xj,yj,.57),
                  (lateral*xj,yj,-.57),(lateral*xi,yi,-.57)],"frame",lateral<0)
        a = [(0,ROOT_Y,-.81),(lateral*ROOT_HALF_WIDTH,ROOT_Y,-.81),
             (lateral*HALF_WIDTH,FIRST,-.81)]
        b = [(x,y,.81) for x,y,z in a]
        for i in (0, 1):
            face([a[i],a[i+1],b[i+1],b[i]],"frame",lateral<0)

    # A single closed backing continues across all three rigid panels. Tapered
    # cross rails pick out the two folding lines on both faces in a one-colour print.
    span_rows = [(FIRST, HALF_WIDTH, .81, .81, False)]
    for leaf in range(3):
        y0 = FIRST + leaf*LEAF
        y1 = y0 + LEAF
        span_rows.extend([(y0+.42,HALF_WIDTH,.74,.74,False),
                          (y0+.58,HALF_WIDTH,.74,.61,False),
                          (y1-.58,HALF_WIDTH,.74,.61,True),
                          (y1-.42,HALF_WIDTH,.74,.74,False)])
        span_rows.append((y1, HALF_WIDTH if leaf!=2 else HALF_WIDTH-.19,
                          .59 if leaf!=2 else .68, .59 if leaf!=2 else .68, False))
    prev = None
    for y,w,edge_h,field_h,solar in span_rows:
        # The cell field has its own real border and hard edge, on front and rear.
        coords = [(-w,edge_h),(-FIELD_EDGE,field_h),(0,field_h),(FIELD_EDGE,field_h),(w,edge_h)]
        top = [(x,y,h) for x,h in coords]
        bottom = [(x,y,-h) for x,h in coords]
        if prev is not None:
            old_top,old_bottom = prev
            for j in range(4):
                mat = "cell" if solar and j in (1,2) else "frame"
                face([old_top[j],old_top[j+1],top[j+1],top[j]],mat)
                face([old_bottom[j],old_bottom[j+1],bottom[j+1],bottom[j]],mat,True)
            face([old_bottom[0],old_top[0],top[0],bottom[0]],"frame")
            face([old_top[-1],old_bottom[-1],bottom[-1],top[-1]],"frame")
        prev = (top,bottom)
    top,bottom = prev
    quad_between(top,bottom,"frame")
    obj = g.finish()
    obj["stationModule"] = "TZ"
    obj["inboardStructure"] = "full-width yoke with two through apertures, centre web and diagonal spars"
    obj["rigidLeaves"] = 3
    return obj
