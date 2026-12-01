"""Slice each complete assembly group and check all exported project instances."""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path


PLATES = [
    ("TH_天和","01_天和"),("WT_问天","02_问天"),("MT_梦天","03_梦天"),
    ("SZ_神舟","04_神舟"),("TZ_天舟","05_天舟"),("XT_巡天","06_巡天"),
    ("DOCK_统一接口","07_舱段连接帽"),("UPGRADE_既有舱体","08_旧舱贴座"),
    ("TEST_试片","00_轴孔间隙试片"),
]


def one_plate(exe, directory, work, inputs, machine, process, filament, display):
    dest=directory/(display+".3mf")
    command=[str(exe),"--debug","2","--load-settings",str(machine)+";"+str(process),
             "--load-filaments",str(filament),"--orient","0","--arrange","1",
             "--slice","0","--export-3mf",str(dest),*map(str,inputs)]
    result=subprocess.run(command,cwd=work,timeout=600,capture_output=True)
    detail=work/"result.json"
    if result.returncode or not detail.exists():
        why=detail.read_text(encoding="utf-8")[:900] if detail.exists() else result.stderr[-600:]
        raise RuntimeError(f"{display}: slicer {result.returncode}, {why}")
    summary=json.loads(detail.read_text(encoding="utf-8"))
    if summary.get("return_code")!=0 or len(summary.get("sliced_plates",[]))!=1:
        raise ValueError(f"{display} slicer response: {summary}")
    plate=summary["sliced_plates"][0]
    if len(plate["objects"])!=len(inputs):
        raise ValueError(f"{display}: {len(inputs)} expected objects, {len(plate['objects'])} sliced")
    with zipfile.ZipFile(dest) as package:
        if package.testzip() is not None:
            raise ValueError(f"{display}: damaged 3MF container")
        model=ET.fromstring(package.read("Metadata/model_settings.config"))
        if len(model.findall("./plate/model_instance"))!=len(inputs):
            raise ValueError(f"{display}: missing printable instances")
        gcode=package.read("Metadata/plate_1.gcode")
        checksum=package.read("Metadata/plate_1.gcode.md5").strip().decode().lower()
        if hashlib.md5(gcode).hexdigest()!=checksum:
            raise ValueError(f"{display}: toolpath checksum does not match the project")
        text=gcode.decode("utf-8",errors="replace")
        layers=int(re.search(r"^; total layer number:\s*(\d+)",text,re.M)[1])
        if layers<2 or not re.search(r"^G1\s+[^\r\n]*?\bE[1-9.]", text,re.M):
            raise ValueError(f"{display}: missing printable extrusion moves")
        system=re.search(r"^; BambuStudio ([^\r\n]+)",text,re.M)[1]
    return {"project":dest.name,"slicer":system,"objects":len(inputs),
            "layers":layers,"filament_g":round(sum(f["total_used_g"] for f in plate["filaments"]),2),
            "estimated_minutes":round(plate["total_predication"]/60,1),"gcode_bytes":len(gcode),
            "support_minutes":round(sum(v for k,v in plate["feature_type_times"].items() if "support" in k.lower())/60,2),
            "warnings":plate.get("warning_message",[]),"sha256":hashlib.sha256(dest.read_bytes()).hexdigest()}


def run(model,legacy,exe):
    manifest=json.loads((model/"制造与几何校验.json").read_text(encoding="utf-8"))
    directory=model/"P2S_已切片工程"
    directory.mkdir(exist_ok=True)
    profiles=legacy/"制造/齐平接口V15/问天切片检查"
    report={"machine":"Bambu Lab P2S","filament":"Generic PLA","nozzle_mm":.4,
            "layer_mm":.12,"bed_mm":[256,256],"groups":[]}
    ledger=model/"切片实测.json"
    previous={row["project"]:row for row in json.loads(ledger.read_text(encoding="utf-8"))["groups"]} if ledger.exists() else {}
    with tempfile.TemporaryDirectory(prefix="starorbit-plates-") as td:
        root=Path(td)
        process=root/"process.json"
        config=json.loads((profiles/"process.json").read_text(encoding="utf-8"))
        config.update(name="StarOrbit station kit 1-200 PLA 0.12 mm",
                      enable_support="1",support_type="normal(auto)",brim_type="outer_only",brim_width="3")
        process.write_text(json.dumps(config,ensure_ascii=False),encoding="utf-8")
        for group,display in PLATES:
            work=root/group
            work.mkdir()
            files=[]
            inputs={}
            for part in sorted((model/group).glob("*.stl")):
                item=manifest["parts"][part.relative_to(model).as_posix()]
                count=item["quantity"]
                inputs[part.name]=[item["sha256"],count]
                if count==1:
                    files.append(part)
                else:
                    for number in range(1,count+1):
                        item=work/(part.stem+"_"+str(number).zfill(2)+".stl")
                        shutil.copyfile(part,item)
                        files.append(item)
            candidate=directory/(display+".3mf")
            old=previous.get(candidate.name)
            if (old and old.get("input_sha256_and_copies")==inputs and candidate.exists()
                    and old["sha256"]==hashlib.sha256(candidate.read_bytes()).hexdigest()):
                entry=old
            else:
                entry=one_plate(exe,directory,work,files,profiles/"machine.json",process,
                                profiles/"filament.json", display)
                entry["input_sha256_and_copies"]=inputs
            report["groups"].append(entry)
            ledger.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
            print(display,entry["objects"],entry["layers"],entry["filament_g"],"g",flush=True)
    expected=sum(p["quantity"] for p in manifest["parts"].values())
    if sum(p["objects"] for p in report["groups"])!=expected:
        raise ValueError("A production, upgrade or test part is missing from the plates")
    ledger.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")


if __name__=="__main__":
    ap=argparse.ArgumentParser(__doc__)
    for arg in ("kit","legacy","slicer"):ap.add_argument("--"+arg,required=True,type=Path)
    args=ap.parse_args()
    run(args.kit.resolve(),args.legacy.resolve(),args.slicer.resolve())
