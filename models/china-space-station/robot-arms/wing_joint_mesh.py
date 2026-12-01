"""Closed, gently eased wing-root sections in station coordinates (1 unit = 1 print mm)."""

import math


def shell_joint(g, center_x, sign, profiles, material, *, back_surface=None):
    """Loft a single socket or output tongue. Profiles give Y, two half-widths and exponent."""
    loops = []
    count = 40
    for index, (depth, width, height, exponent) in enumerate(profiles):
        ring = []
        for j in range(count):
            angle = -sign * math.tau * j / count
            c, s = math.cos(angle), math.sin(angle)
            dx = width * math.copysign(abs(c) ** (2 / exponent), c)
            z = height * math.copysign(abs(s) ** (2 / exponent), s)
            x = center_x + dx
            y = back_surface(x, z) if index == 0 and back_surface else sign * depth
            ring.append(g.vertex((x, y, z)))
        loops.append(ring)
    g.face(tuple(reversed(loops[0])), material)
    for a, b in zip(loops, loops[1:]):
        for j in range(count):
            k = (j + 1) % count
            g.face((a[j], a[k], b[k], b[j]), material, True)
    g.face(tuple(loops[-1]), material)
    return g.finish()
