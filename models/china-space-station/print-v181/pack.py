"""Package the checked STL solids and editable, sliced 3MF projects."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import zipfile


def checksum(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def pack(kit, license_path, output, copy_to):
    instructions = Path(__file__).with_name("先读_打印与装配.md")
    shutil.copyfile(instructions, kit / instructions.name)
    shutil.copyfile(license_path, kit / "LICENSE.txt")
    with (kit / "制造与几何校验.json").open(encoding="utf-8") as stream:
        model = json.load(stream)
    with (kit / "切片实测.json").open(encoding="utf-8") as stream:
        sliced = json.load(stream)
    with (kit / "成品回读.json").open(encoding="utf-8") as stream:
        tested = json.load(stream)
    parts = {name: data["sha256"] for name, data in model["parts"].items()}
    projects = {"P2S_已切片工程/" + row["project"]: row["sha256"] for row in sliced["groups"]}
    actual_parts = {path.relative_to(kit).as_posix() for path in kit.rglob("*.stl")}
    actual_projects = {path.relative_to(kit).as_posix() for path in kit.rglob("*.3mf")}
    if parts.keys() != actual_parts or projects.keys() != actual_projects:
        raise ValueError("Extra or missing printable files in the delivery directory")
    if (tested["source_glb_sha256"] != model["source_glb_sha256"]
            or tested["unique_stl_files"] != len(parts)
            or tested["instances_in_slicer"] != sum(row["objects"] for row in sliced["groups"])
            or tested["projects"].keys() != {Path(name).name for name in projects}):
        raise ValueError("Geometry, slicing and reimport records refer to different deliveries")
    originals = tested.get("restored_manufacturing_bodies", {})
    if {name: item["original_revision"] for name, item in originals.items()} != {"TH":23, "WT":24, "MT":25}:
        raise ValueError("Original V23/V24/V25 manufacturing bodies have not been compared")
    if set(tested.get("sliced_lab_turntables", {})) != {"WT", "MT"}:
        raise ValueError("Both enlarged lab turntables must be measured from the sliced projects")
    for field in ("tianzhou_stl_yokes", "tianzhou_sliced_yokes"):
        wings = tested.get(field, {})
        if set(wings) != {"太阳翼_正Y.stl", "太阳翼_负Y.stl"} or any(
                wing["through_holes"] != 2 for wing in wings.values()):
            raise ValueError("The v1.82 Tianzhou through-hole verification is missing")
    checklist = {
        name: checksum(kit / name) for name in [
            instructions.name, "六舱装配图.png", "LICENSE.txt",
            "制造与几何校验.json", "切片实测.json", "成品回读.json",
        ]
    }
    checklist.update(parts)
    checklist.update(projects)
    output.parent.mkdir(parents=True, exist_ok=True)
    handle, temp_name = tempfile.mkstemp(suffix=".zip", dir=output.parent)
    os.close(handle)
    temp_path = Path(temp_name)
    try:
        with zipfile.ZipFile(temp_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            for name in checklist:
                z.write(kit / name, name)
        with zipfile.ZipFile(temp_path) as z:
            for name, expected in checklist.items():
                if hashlib.sha256(z.read(name)).hexdigest() != expected:
                    raise ValueError(f"Packaged bytes do not match the verified file: {name}")
        temp_path.replace(output)
    finally:
        temp_path.unlink(missing_ok=True)
    digest = checksum(output)
    if copy_to:
        copy_to.mkdir(parents=True, exist_ok=True)
        target = copy_to / output.name
        handle, temp_name = tempfile.mkstemp(suffix=".zip", dir=copy_to)
        os.close(handle)
        transfer = Path(temp_name)
        try:
            shutil.copyfile(output, transfer)
            if checksum(transfer) != digest:
                raise ValueError("Published copy differs from the verified archive")
            transfer.replace(target)
        finally:
            transfer.unlink(missing_ok=True)
    print(f"{output}: {output.stat().st_size:,} bytes, {len(parts)} STLs, {len(projects)} 3MFs, SHA-256 {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument("--kit", type=Path, required=True)
    parser.add_argument("--license", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--copy-to", type=Path)
    args = parser.parse_args()
    pack(args.kit, args.license, args.output, args.copy_to)
