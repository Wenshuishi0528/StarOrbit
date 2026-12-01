"""Recover editable 3MF solids in their module's millimetre assembly frame."""
import xml.etree.ElementTree as ET

import numpy as np
import trimesh as tm


def project_parts(project, manifest, group, names):
    # A Bambu component's transform restores its source STL placement. The
    # slicer's top-level bed rotation and placement belong to the plate only.
    config = ET.fromstring(project.read("Metadata/model_settings.config"))
    main = ET.fromstring(project.read("3D/3dmodel.model"))
    objects = {obj.get("id"): obj for obj in main.findall("{*}resources/{*}object")}
    found = {}
    for obj in config.findall("object"):
        name = obj.find("metadata[@key='name']").get("value")
        if name not in names:
            continue
        comp = objects[obj.get("id")].find("{*}components/{*}component")
        subpath = next(value for key, value in comp.attrib.items() if key.endswith("}path"))
        sub = ET.fromstring(project.read(subpath.lstrip("/")))
        node = sub.find("{*}resources/{*}object[@id='" + comp.get("objectid") + "']/{*}mesh")
        vertices = [[float(v.get(d)) for d in ("x", "y", "z")] for v in node.findall("{*}vertices/{*}vertex")]
        faces = [[int(t.get(i)) for i in ("v1", "v2", "v3")] for t in node.findall("{*}triangles/{*}triangle")]
        mesh = tm.Trimesh(vertices=vertices, faces=faces)
        component = np.eye(4)
        component[:3] = np.fromstring(comp.get("transform"), sep=" ").reshape(4, 3).T
        to_stl = manifest["parts"][group + "/" + name]["module_to_stl"]
        found[name] = mesh.apply_transform(np.linalg.inv(to_stl) @ component)
    if set(found) != set(names):
        raise ValueError(f"{group} sliced plate is missing {set(names) - set(found)}")
    return found
