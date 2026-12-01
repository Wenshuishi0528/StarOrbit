"""Restore the original three station hulls without a Blender import/export cycle.

The compact source contains 167 V28 exterior meshes/instances copied from the
v1.79 station (SHA256 2fd4137aaa975673a24bd704a495b9153f21d70a22dad634ff108a2c308cad52).
Their indices, attributes, materials and local transforms are preserved. Hulls
already present in an editable or previously rebuilt station remain its source.
"""
import gzip
from pathlib import Path

from station_gltf import read_glb, rebuild_station
from tianhe_wing_shell import prepare as prepare_wing_pockets


def restore(station, workspace):
    doc, _ = read_glb(station)
    nodes = doc["nodes"]
    hosts = {nodes[i]["name"]: nodes[i] for i in doc["scenes"][doc.get("scene", 0)]["nodes"]}
    if all(any(nodes[i]["name"] == "HULL_" + code for i in hosts["module_" + code]["children"])
           for code in ("TH", "WT", "MT")):
        return prepare_wing_pockets(station, workspace)
    original = workspace / "v179-hulls.glb"
    original.write_bytes(gzip.decompress(Path(__file__).with_name("v179-hulls.glb.gz").read_bytes()))
    restored = workspace / "with-original-hulls.glb"
    rebuild_station(station, original, restored)
    return prepare_wing_pockets(restored, workspace)
