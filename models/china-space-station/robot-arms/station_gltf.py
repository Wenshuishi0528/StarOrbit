"""Graft editable geometry onto the six active, module-local station templates."""

import json
import struct
from pathlib import Path


def read_glb(path):
    data = Path(path).read_bytes()
    magic, version, length, json_len, kind = struct.unpack_from("<4sIII4s", data)
    if (magic, version, length, kind) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError(f"Invalid GLB header: {path}")
    document = json.loads(data[20 : 20 + json_len])
    size, kind = struct.unpack_from("<I4s", data, 20 + json_len)
    if kind != b"BIN\0" or len(document["buffers"]) != 1:
        raise ValueError("Expected one embedded binary buffer")
    return document, memoryview(data)[28 + json_len : 28 + json_len + size]


def write_glb(document, binary, path):
    document["buffers"] = [{"byteLength": len(binary)}]
    header = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    header += b" " * (-len(header) % 4)
    binary.extend(b"\0" * (-len(binary) % 4))
    with Path(path).open("wb") as f:
        f.write(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(binary), len(header), b"JSON"))
        f.write(header)
        f.write(struct.pack("<I4s", len(binary), b"BIN\0"))
        f.write(binary)


def copy_scene(doc, buffer, result, binary, skip_node=None, skip_material=None):
    """Copy the reachable glTF graph and its original, unmodified binary attributes."""
    tables = ("nodes", "meshes", "accessors", "bufferViews", "materials")
    if set(doc).difference(tables, ("asset", "extensionsUsed", "extensionsRequired", "scene", "scenes", "buffers")):
        raise ValueError("Unsupported station GLB sections; expand remapping before editing the asset")
    cache = {key: {} for key in tables}

    def copy(key, idx, module=None, owner_name=""):
        if idx in cache[key]:
            return cache[key][idx]
        entry = dict(doc[key][idx])
        new = len(result[key])
        result[key].append(entry)
        cache[key][idx] = new
        if key == "nodes":
            if "mesh" in entry:
                entry["mesh"] = copy("meshes", entry["mesh"],module,entry["name"])
            if entry.get("children"):
                children=[]
                for child in entry["children"]:
                    name=doc["nodes"][child]["name"]
                    if skip_node and skip_node(module, name):
                        continue
                    children.append(copy("nodes",child,module))
                entry["children"]=children
        elif key == "meshes":
            prims = []
            for src in entry["primitives"]:
                if (skip_material and "material" in src and
                        skip_material(owner_name, doc["materials"][src["material"]]["name"])):
                    continue
                if "extensions" in src:
                    raise ValueError("Unsupported compressed geometry")
                prim = dict(src)
                prim["attributes"] = {k: copy("accessors", v) for k, v in src["attributes"].items()}
                if "indices" in src:
                    prim["indices"] = copy("accessors", src["indices"])
                if "material" in src:
                    prim["material"] = copy("materials", src["material"])
                if "targets" in src:
                    prim["targets"] = [
                        {k: copy("accessors", accessor) for k, accessor in target.items()}
                        for target in src["targets"]
                    ]
                prims.append(prim)
            entry["primitives"] = prims
        elif key == "accessors":
            if "sparse" in entry:
                raise ValueError("Unsupported sparse accessor")
            entry["bufferView"] = copy("bufferViews", entry["bufferView"])
        elif key == "bufferViews":
            size, offset = entry["byteLength"], entry.get("byteOffset", 0)
            binary.extend(b"\0" * (-len(binary) % 4))
            entry["byteOffset"] = len(binary)
            binary.extend(buffer[offset : offset + size])
        return new

    roots = []
    for scene in doc["scenes"]:
        roots.append([copy("nodes", i, doc["nodes"][i]["name"].removeprefix("module_")) for i in scene["nodes"]])
    return roots



def rebuild_station(station_path, arms_path, destination, replacements=None, drive_hooks=(), skip_primitive=None):
    """Replace explicitly authored branches while preserving raw retained meshes.

    The V28 asset has rigid, untextured static meshes and no animations/skins.
    Abort on format extensions that would require more reference remapping.
    Replacing an already rebuilt station is supported and removes its old rig.
    """
    replacements = replacements or {}
    station, station_binary = read_glb(station_path)
    arms, arm_binary = read_glb(arms_path)
    part_roots=arms["scenes"][arms.get("scene",0)]["nodes"]
    incoming={arms["nodes"][i]["name"] for i in part_roots}
    known={"HULL_TH","HULL_WT","HULL_MT","ARM_TH","ARM_WT","WORKSITES_TH","WORKSITES_WT","WORKSITES_MT",
           "SURFACE_TH","SURFACE_WT","SURFACE_MT","SURFACE_XT","SURFACE_SZ","SURFACE_TZ"}
    if not incoming or incoming-known:
        raise ValueError(f"Unknown authored roots: {incoming-known}")
    # Moving hardware in a previously rebuilt asset is parented to its real
    # pitch/roll axis, outside the surface author's group. Replace it there too.
    authored={}
    def descendants(i):
        yield arms["nodes"][i]["name"]
        for child in arms["nodes"][i].get("children",()):
            yield from descendants(child)
    for i in part_roots:
        code=arms["nodes"][i]["name"].rsplit("_",1)[1]
        authored.setdefault(code,set()).update(descendants(i))
    result = {k: v for k, v in station.items() if k in ("asset", "extensionsUsed", "extensionsRequired", "scene", "scenes")}
    tables = ("nodes", "meshes", "accessors", "bufferViews", "materials")
    result.update({name: [] for name in tables})
    binary = bytearray()

    def skip_node(module, name):
        old_arm = (name.startswith("TH_V10_ARM_") and "ARM_TH" in incoming or
                   name == "WT_V03_SMALL_ARM_STOWED_SINGLE_SOLID" and "ARM_WT" in incoming)
        owner = replacements.get(module)
        return name in authored.get(module, ()) or old_arm or (owner and owner(module, name))

    scenes = copy_scene(station, station_binary, result, binary, skip_node,
                        skip_primitive if "SURFACE_TH" in incoming else None)
    result["scenes"] = [{**original, "nodes": roots} for original, roots in zip(station["scenes"], scenes)]
    roots = copy_scene(arms, arm_binary, result, binary)[arms.get("scene", 0)]
    hosts={result["nodes"][j]["name"]: result["nodes"][j] for j in scenes[station.get("scene",0)]}
    for idx in roots:
        module = "module_" + result["nodes"][idx]["name"].rsplit("_",1)[1]
        host=hosts[module]
        host["children"].append(idx)
    for category in ("extensionsUsed", "extensionsRequired"):
        available = sorted(set(station.get(category, [])) | set(arms.get(category, [])))
        if available:
            result[category] = available
    for hook in drive_hooks:
        hook(result,binary)
    output = Path(destination)
    temp = output.with_suffix(".building.glb")
    try:
        write_glb(result, binary, temp)
        temp.replace(output)
    finally:
        temp.unlink(missing_ok=True)
