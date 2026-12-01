"""Measure the laboratory array turntable in its module assembly frame."""
import numpy as np


def lab_turntable(table, positive_wing, centre_x):
    # The journal steps up to a 1.70 mm radius at the body. The wider
    # chamfered square is the load-bearing case itself.
    case_vertices = table.vertices[np.abs(table.vertices[:, 1]) > 1.75]
    length, width, height = np.ptp(case_vertices, axis=0)
    if min(length, height) < 6.0 or width < 8.0:
        raise ValueError(f"The enlarged lab turntable is missing: {length}, {width}, {height}")

    position = positive_wing.vertices
    radius = np.hypot(position[:, 0] - centre_x, position[:, 2])
    tip = position[:, 1].min()
    full_journal = position[np.abs(radius - 1.20) < .001, 1].min()
    sleeve_face = position[radius > 1.25, 1].min()
    case_face = table.bounds[1, 1]
    bottoms = []
    for side in (-1, 1):
        hits = table.ray.intersects_location([[centre_x, 0, 0]], [[0, side, 0]])[0]
        bottoms.append(float(np.min(np.abs(hits[:, 1]))))
    partition = sum(bottoms)
    if partition < 2.0 or tip <= bottoms[1] or sleeve_face <= case_face:
        raise ValueError("Lab pitch journal has insufficient clearance at the two blind bores")
    return {
        "carriage_axial_width_height_mm": np.round([length, width, height], 4).tolist(),
        "pitch_bore_partition_mm": round(partition, 4),
        "pitch_engagement_mm": round(case_face - full_journal, 4),
        "pitch_insertion_including_tip_mm": round(case_face - tip, 4),
        "pitch_blind_end_gap_mm": round(tip - bottoms[1], 4),
        "pitch_shoulder_face_gap_mm": round(sleeve_face - case_face, 4),
    }
