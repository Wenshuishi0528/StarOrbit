"""Read the two physical through-holes in each Tianzhou wing yoke, in millimetres."""
import numpy as np
import trimesh as tm
from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize
from read_project import project_parts


CENTER_X = 43.25
ROOT_Y = 8.32
FIRST_RAIL_Y = 12.2475


def measure_yoke(mesh, side):
    # A single closed solid with two tunnels has Euler characteristic −2.
    if mesh.euler_number != -2:
        raise ValueError(f"Tianzhou wing {side}: expected two through-holes, got Euler {mesh.euler_number}")

    segments = tm.intersections.mesh_plane(mesh, (0, 0, 1), (0, 0, 0))
    outlines = polygonize([LineString(np.round(line[:, :2], 5)) for line in segments])
    body_section = max(outlines, key=lambda polygon: polygon.area)
    openings = sorted((Polygon(ring) for ring in body_section.interiors),
                      key=lambda shape: shape.centroid.x)
    if len(openings) != 2:
        raise ValueError(f"Tianzhou wing {side}: found {len(openings)} holes in the yoke midplane")

    outer_widths = []
    clear_rays = []
    for across, hole in zip((-1, 1), openings):
        center = hole.centroid
        if not (ROOT_Y < side*center.y < FIRST_RAIL_Y
                and (center.x-CENTER_X)*across > 0 and hole.area > 3.3):
            raise ValueError(f"Tianzhou wing {side}: misplaced or undersized hole at {center}")
        diagonal = LineString([(CENTER_X+across*1.05, side*ROOT_Y),
                               (CENTER_X+across*7.50, side*FIRST_RAIL_Y)])
        outer_widths.append(hole.distance(diagonal))
        clear_rays.extend([(center.x, center.y),
                           (CENTER_X+across*1.50, side*10.50),
                           (CENTER_X+across*2.50, side*11.10)])
    central_width = openings[0].distance(openings[1])
    if min(*outer_widths, central_width) < .78:
        raise ValueError(f"Tianzhou wing {side}: thin yoke member {outer_widths}, {central_width}")

    # The entire opening must pass straight through. Closed skins on either
    # face can survive a midplane-section or topology-only check.
    for start in (-3, 3):
        rays = [[x, y, start] for x, y in clear_rays]
        directions = [[0, 0, -np.sign(start)]] * len(rays)
        if mesh.ray.intersects_any(rays, directions).any():
            raise ValueError(f"Tianzhou wing {side}: a yoke through-hole has a solid cap")
    # Confirm the central web and both diagonals still connect either face.
    beam_points = [(CENTER_X, side*10.52), (CENTER_X-3.10, side*10.15),
                   (CENTER_X+3.10, side*10.15)]
    for x, y in beam_points:
        hits = mesh.ray.intersects_location([[x, y, 3]], [[0, 0, -1]])[0]
        if len(hits) != 2 or np.ptp(hits[:, 2]) < 1.5:
            raise ValueError(f"Tianzhou wing {side}: yoke beam missing at ({x}, {y})")
    return {
        "through_holes": len(openings),
        "midplane_clear_area_per_hole_mm2": [round(p.area, 4) for p in openings],
        "midplane_outer_spar_width_mm": [round(w, 4) for w in outer_widths],
        "midplane_central_web_width_mm": round(central_width, 4),
        "unobstructed_rays_from_both_faces": 2*len(clear_rays),
    }


def measure_sliced_wings(project, manifest):
    wings = project_parts(project, manifest, "TZ_天舟", ("太阳翼_正Y.stl", "太阳翼_负Y.stl"))
    return {name: measure_yoke(mesh, 1 if "正Y" in name else -1) for name, mesh in wings.items()}
