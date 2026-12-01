"""Reimport the delivered STL and 3MF files and measure the manufactured joints."""
import argparse
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

import numpy as np
import trimesh as tm
from build import Kit, NAMES, SMALL_AXLES, VERSIONS, as_solid, combine, cyl
from lab_turntable import lab_turntable
from tianzhou_yoke import measure_sliced_wings, measure_yoke
from read_project import project_parts


def ring(mesh,point,axis):
    u=np.eye(3)[(axis+1)%3];v=np.eye(3)[(axis+2)%3]
    angles=np.arange(16)*np.pi/8
    dirs=np.cos(angles[:,None])*u+np.sin(angles[:,None])*v
    origins=np.tile(point,(len(dirs),1))
    pts,ids,_=mesh.ray.intersects_location(origins,dirs)
    return np.array([np.linalg.norm(pts[ids==i]-point,axis=1).min() for i in range(len(dirs))])


def joint(body,moving,point,axis,nominal):
    clear=ring(body,point,axis)-ring(moving,point,axis)
    if abs(clear.mean()-nominal)>.015 or clear.min()<nominal-.025:
        raise ValueError(f"Printed register at {point}: measured {clear}, expected {nominal}")
    return [round(clear.min(),5),round(clear.max(),5)]


def run(folder,legacy,glb,metadata):
    manifest=json.loads((folder/"制造与几何校验.json").read_text(encoding="utf-8"))
    slices=json.loads((folder/"切片实测.json").read_text(encoding="utf-8"))
    if hashlib.sha256(glb.read_bytes()).hexdigest()!=manifest["source_glb_sha256"]:
        raise ValueError("Wrong reference model for this print kit")
    result={"source_glb_sha256":manifest["source_glb_sha256"],"faces_checked":0,
            "printed_interfaces":{},"printed_joint_clearance_ranges_mm":{},
            "printed_full_rotation_max_overlap_mm3":{},"projects":{}}
    groups={}
    for rel,spec in manifest["parts"].items():
        path=folder/rel
        if hashlib.sha256(path.read_bytes()).hexdigest()!=spec["sha256"]:
            raise ValueError(f"{rel}: failed delivery hash")
        mesh=tm.load_mesh(path)
        if not mesh.is_volume or mesh.body_count!=1 or not np.all(np.bincount(mesh.edges_unique_inverse)==2):
            raise ValueError(f"{rel}: failed printable mesh check")
        result["faces_checked"]+=len(mesh.faces)
        code=rel.split("_",1)[0]
        if code in NAMES:
            groups.setdefault(code,{})[path.stem]=mesh.apply_transform(np.linalg.inv(spec["module_to_stl"]))
    original=Kit(legacy,glb,metadata,folder)
    for code,parts in groups.items():
        mesh=next(m for k,m in parts.items() if "舱体" in k)
        solid=as_solid(mesh,code)
        legacy_body=original.base(code)
        if code in ("TH", "WT", "MT"):
            seats = (["TH_BETA_fixed_L", "TH_BETA_fixed_R"] if code == "TH" else
                     [code + "_Flight_wing_fixed_bearing"])
            work_sites = original.fixed_sites(code)
            intended = combine([legacy_body, *[original.authored(n) for n in seats], *work_sites.values()])
            lost = abs((legacy_body - solid).volume())
            extra = abs((solid - intended).volume())
            missing = abs((intended - solid).volume())
            # The final STL uses single-precision vertices and a small surface
            # simplification; compare via volumes over the entire original hull.
            if max(lost, extra, missing) > legacy_body.volume() * 0.000005:
                raise ValueError(f"{code} body diverges from V{VERSIONS[code]} plus mounts: {lost}, {extra}, {missing}")
            result.setdefault("restored_manufacturing_bodies", {})[code] = {
                "original_revision": VERSIONS[code], "original_volume_mm3": round(legacy_body.volume(), 4),
                "lost_original_mm3": round(lost, 6), "outside_original_and_mounts_mm3": round(extra, 6),
                "missing_from_expected_stl_mm3": round(missing, 6), "work_sites": sorted(work_sites),
            }
            if code in ("WT", "MT"):
                result.setdefault("printed_lab_turntables", {})[code] = lab_turntable(
                    parts["尾部回转台"], parts["太阳翼_正Y"], 85.50 if code == "WT" else 85.40)
        for port,frame in original.meta[code]["ports"].items():
            region=cyl(2,[0,0,0],-5.42,.55,3.40).transform(np.array(frame)[:3,:])
            a=solid ^ region;b=legacy_body ^ region
            err=abs((a-b).volume())+abs((b-a).volume())
            if err>.006:raise ValueError(f"{port} delivered socket drift {err}")
            result["printed_interfaces"][port]=round(err,7)
        x=28 if code=="TH" else 85.5 if code=="WT" else 85.4 if code=="MT" else SMALL_AXLES[code][0]
        peak=0
        for sign,side in [(1,"正Y"),(-1,"负Y")]:
            wing=parts["太阳翼_"+side];ws=as_solid(wing,"wing")
            if code == "TZ":
                result.setdefault("tianzhou_stl_yokes", {})["太阳翼_"+side+".stl"] = measure_yoke(wing, sign)
            table=parts.get("尾部回转台")
            y=8.3 if code=="TH" else 2.2 if table is not None else SMALL_AXLES[code][1]-1.15
            clearance=.20 if code=="TH" else .25 if table is not None else .21
            for angle in range(0,360,15):
                rot=tm.transformations.rotation_matrix(np.radians(angle),(0,1,0),(x,0,0))
                rotated=ws.transform(rot[:3,:])
                peak=max(peak,abs((rotated ^ solid).volume()))
                if table is not None:
                    peak=max(peak,abs((rotated ^ as_solid(table,"table")).volume()))
            result["printed_joint_clearance_ranges_mm"][code+"_"+side]=joint(
                table if table is not None else mesh,wing,[x,sign*y,0],1,clearance)
        if "尾部回转台" in parts:
            table=parts["尾部回转台"]
            ts=as_solid(table,"table")
            for d in range(0,360,15):peak=max(peak,abs((ts.rotate([d,0,0]) ^ solid).volume()))
            result["printed_joint_clearance_ranges_mm"][code+"_共轴"]=joint(
                mesh,table,[81.9 if code=="WT" else 81.8,0,0],0,.26)
        if peak>.002:raise ValueError(f"{code}: delivered parts intersect {peak}")
        result["printed_full_rotation_max_overlap_mm3"][code]=round(peak,7)
        if code=="TH":
            samples=[]
            for i in range(1,7):
                dome=original.authored(f"CMG_{i:02d}_convex_front_dome")
                samples.append(round((solid ^ dome).volume()/dome.volume(),6))
            if min(samples)<.99:raise ValueError("Tianhe shoulder device missing")
            result["six_CMG_dome_volume_retained_fraction"]=samples
    count=0
    for plate in slices["groups"]:
        path=folder/"P2S_已切片工程"/plate["project"]
        if hashlib.sha256(path.read_bytes()).hexdigest()!=plate["sha256"]:raise ValueError(path.name)
        with zipfile.ZipFile(path) as z:
            lab = {"02_问天.3mf": "WT", "03_梦天.3mf": "MT"}.get(plate["project"])
            if lab:
                values = project_parts(z, manifest, lab+"_"+NAMES[lab], ("尾部回转台.stl", "太阳翼_正Y.stl"))
                dimensions = lab_turntable(values["尾部回转台.stl"], values["太阳翼_正Y.stl"],
                                          85.50 if lab == "WT" else 85.40)
                exported = result["printed_lab_turntables"][lab]
                if any(not np.allclose(value, exported[key], atol=.001) for key, value in dimensions.items()):
                    raise ValueError(f"{lab} turntable dimensions differ between the STL and sliced project")
                result.setdefault("sliced_lab_turntables", {})[lab] = dimensions
            if plate["project"] == "05_天舟.3mf":
                yokes = measure_sliced_wings(z, manifest)
                for name, values in yokes.items():
                    source = result["tianzhou_stl_yokes"][name]["midplane_clear_area_per_hole_mm2"]
                    if not np.allclose(values["midplane_clear_area_per_hole_mm2"], source, atol=.001):
                        raise ValueError(f"Tianzhou STL and sliced opening disagree: {name}")
                result["tianzhou_sliced_yokes"] = yokes
            model=ET.fromstring(z.read("3D/3dmodel.model"))
            if model.get("unit","millimeter")!="millimeter":raise ValueError(path.name+" units")
            items=model.findall("{*}build/{*}item")
            for item in items:
                v=list(map(float,item.get("transform").split()))
                if max(abs(np.linalg.svd(np.array(v[:9]).reshape(3,3),compute_uv=False)-1))>.00001:
                    raise ValueError(path.name+" was scaled in the slicer")
            if len(items)!=plate["objects"]:raise ValueError(path.name+" instance count")
            count+=len(items)
            result["projects"][path.name]={"source_instances":len(items),"mm_scale":1}
    if count!=sum(p["quantity"] for p in manifest["parts"].values()):raise ValueError("Missing parts")
    result["unique_stl_files"]=len(manifest["parts"]);result["instances_in_slicer"]=count
    (folder/"成品回读.json").write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print("Verified delivered meshes, original ports, radial clearances, all 3MF scales and",count,"sliced parts.")


if __name__=="__main__":
    ap=argparse.ArgumentParser(__doc__)
    for name in ["kit","legacy","glb","metadata"]:ap.add_argument("--"+name,type=Path,required=True)
    args=ap.parse_args();run(args.kit,args.legacy,args.glb,args.metadata)
