"""Build millimetre-sized station kits from the original manufacturing solids."""
import argparse
import hashlib
import json
from pathlib import Path

import manifold3d as md
import numpy as np
import trimesh as tm

from tianzhou_yoke import measure_yoke
from lab_turntable import lab_turntable

NAMES = dict(TH="天和", WT="问天", MT="梦天", SZ="神舟", TZ="天舟", XT="巡天")
VERSIONS = dict(TH=23, WT=24, MT=25, SZ=26, TZ=27, XT=28)
VARIANTS = {1: "正Y", -1: "负Y"}
SMALL_AXLES = {"SZ": (32.829151, 6.85), "TZ": (43.25, 7.44), "XT": (22.32, 8.76)}
ADD = md.OpType.Add


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def combine(solids):
    return md.Manifold.batch_boolean(list(solids), ADD)


def block(lo, hi):
    return md.Manifold.cube(np.subtract(hi, lo)).translate(lo)


def cyl(axis, center, start, end, r1, r2=None, segments=80):
    shape = md.Manifold.cylinder(end-start, r1, r1 if r2 is None else r2, segments)
    m = np.eye(4)
    direction = np.eye(3)[axis]
    u = np.eye(3)[(axis + 1) % 3]
    m[:3, :3] = np.column_stack([u, np.cross(direction, u), direction])
    m[:3, 3] = center
    m[axis, 3] = start
    return shape.transform(m[:3, :])


def side_axis(center_x, sign, start, end, r1, r2=None):
    shape = cyl(1, [center_x, 0, 0], start, end, r1, r2)
    return shape if sign == 1 else shape.mirror((0, 1, 0))


def as_solid(mesh, label):
    raw = mesh.copy()
    if raw.is_watertight and raw.is_winding_consistent:
        if raw.volume < 0:
            raw.invert()
        direct = md.Manifold(md.Mesh64(np.ascontiguousarray(raw.vertices,np.float64),
                                       np.ascontiguousarray(raw.faces,np.uint64)))
        if direct.status()==md.Error.NoError:
            return direct
    raw.merge_vertices(merge_tex=True, merge_norm=True, digits_vertex=7)
    raw.update_faces(raw.nondegenerate_faces(height=1.0e-10))
    raw.update_faces(raw.unique_faces())
    raw.remove_unreferenced_vertices()
    if raw.volume < 0:
        raw.invert()
    data = md.Mesh64(np.ascontiguousarray(raw.vertices, np.float64),
                     np.ascontiguousarray(raw.faces, np.uint64))
    data.merge()
    solid = md.Manifold(data)
    if solid.status() != md.Error.NoError:
        raise ValueError(f"{label}: {solid.status()} including STL seams")
    return solid


def triangulate(solid):
    data = solid.to_mesh64()
    return tm.Trimesh(data.vert_properties[:, :3], data.tri_verts, process=False)


def export_mesh(solid, target, orientation):
    # Simplification is applied in model space. Validate the delivered binary
    # STL itself after its single-precision quantisation and bed transform.
    components=sorted(solid.decompose(),key=lambda m:abs(m.volume()),reverse=True)
    if any(abs(p.volume())>.002 for p in components[1:]):
        raise ValueError(f"{target.name}: disconnected physical parts {[(round(p.volume(),4),p.bounding_box()) for p in components[1:]]}")
    solid=components[0]
    micro_welds=0
    for tolerance in (0.00002, 0.00015, 0.0006, 0.001, 0.0012):
        mesh = triangulate(solid.as_original().simplify(tolerance))
        if orientation is None:
            transform = np.eye(4)
        else:
            transform = np.array(orientation).copy()
            mesh.apply_transform(transform)
        lower = mesh.bounds[0].copy()
        mesh.apply_translation(-lower)
        transform[:3, 3] -= lower
        target.parent.mkdir(parents=True, exist_ok=True)
        mesh.export(target)
        result = tm.load_mesh(target)
        if not result.is_watertight:
            result.update_faces(result.nondegenerate_faces(height=1.e-10))
            result.update_faces(result.unique_faces())
            result.remove_unreferenced_vertices()
            if result.is_volume and result.body_count==1:
                result.export(target)
                result=tm.load_mesh(target)
        edges = np.bincount(result.edges_unique_inverse)
        if (target.name.startswith("天和_V23舱体") and not micro_welds and
                0<np.count_nonzero(edges!=2)<=12 and np.all(np.isin(edges,[2,4]))):
            # Two source flanges are exactly tangent along a line after STL
            # coordinate rounding. Give those junctions a 0.045 mm radius
            # weld, below half a layer, and verify the new exterior afresh.
            rounded=result.vertices[result.edges_unique[edges!=2]]
            dock=tm.transform_points(rounded.reshape(-1,3),np.linalg.inv(transform)).reshape(-1,2,3)
            if np.max(np.linalg.norm(dock[:,1]-dock[:,0],axis=1))<2.4:
                bead=md.Manifold.sphere(.045,12)
                solid=combine([solid,*[md.Manifold.batch_hull([bead.translate(a),bead.translate(b)]) for a,b in dock]])
                micro_welds=len(dock)
                continue
        if result.is_volume and result.body_count == 1 and np.all(edges == 2):
            return {
                "sha256": sha(target), "facets": len(result.faces), "shells": 1,
                "open_or_nonmanifold_edges": int(np.count_nonzero(edges != 2)),
                "volume_mm3": round(result.volume, 4), "size_mm": result.extents.round(4).tolist(),
                "module_to_stl": transform.round(8).tolist(),
                "simplify_tolerance_mm": tolerance,
                "subresolution_cavity_volume_mm3": round(sum(abs(p.volume()) for p in components[1:]),8),
                "subresolution_flange_welds": micro_welds,
            }
    raise ValueError(f"{target.name}: final STL has {result.body_count} shells, "
                     f"{int(np.count_nonzero(edges != 2))} non-two-face edges, volume={result.is_volume}")


class Kit:
    def __init__(self, legacy, glb, metadata, out):
        self.legacy, self.out = legacy, out
        self.scene = tm.load_scene(glb, process=False, merge_primitives=True, skip_materials=True)
        self.meta = json.loads(metadata.read_text(encoding="utf-8"))["modules"]
        self.report = dict(units="mm", scale="1:200", source_glb_sha256=sha(glb),
                           parts={}, interfaces={}, joints={}, original_inputs={})
        self.bodies, self.built = {}, {}
        self.wings = {}

    def locate(self, pattern):
        files = list(self.legacy.glob(pattern))
        if len(files) != 1:
            raise ValueError(f"Expected one manufacturing source for {pattern}: {files}")
        return files[0]

    def original(self, path, code=None, big_shell=False):
        self.report["original_inputs"][path.relative_to(self.legacy).as_posix()] = sha(path)
        mesh = tm.load_mesh(path)
        if code:
            mesh.apply_transform(np.linalg.inv(self.meta[code]["matrix"]))
        if big_shell and mesh.body_count > 1:
            shells = sorted(mesh.split(only_watertight=False),key=lambda m:abs(m.volume),reverse=True)
            if sum(abs(m.volume) for m in shells[1:]) > .00020:
                raise ValueError("Unrecognised cavity in the Tianhe structural core")
            mesh = shells[0]
        return as_solid(mesh, path.name)

    def authored(self, name):
        matrix, geometry = self.scene.graph[name]
        mesh=self.scene.geometry[geometry].copy().apply_transform(matrix)
        mesh.merge_vertices(merge_tex=True,merge_norm=True,digits_vertex=7)
        # One material node can carry several independent pieces of relief.
        # The backed handrails have reversed visual winding; treat each
        # independent component as a solid before welding it to the body.
        if mesh.body_count>1:
            return combine([as_solid(part,name) for part in mesh.split(only_watertight=False)])
        return as_solid(mesh, name)

    def part(self, code, name, solid, orientation=None, quantity=1):
        path = self.out / (code+"_"+NAMES[code] if code in NAMES else code) / (name+".stl")
        record = export_mesh(solid, path, orientation)
        record["quantity"] = quantity
        self.report["parts"][path.relative_to(self.out).as_posix()] = record
        return solid

    def base(self, code):
        name, ver = NAMES[code], VERSIONS[code]
        path = self.locate(f"设计/**/{name}_V{ver}_统一本体.stl")
        self.bodies[code] = self.original(path, code, code == "TH")
        return self.bodies[code]

    def mounted_body(self, code, seats):
        # The original V23/V24/V25 manufacturing bodies carry the exterior
        # and docking sockets. Add only the wing seats and eight work sites.
        original = self.bodies[code]
        work_sites = self.fixed_sites(code)
        contacts = {}
        for name, pad in work_sites.items():
            joint = (original ^ pad).volume()
            exposed = (pad - original).volume()
            if min(joint, exposed) < .1:
                raise ValueError(f"{name}: pad embedded {joint:.3f}mm³, exposed {exposed:.3f}mm³")
            contacts[name] = {"embedded_mm3": round(joint, 4), "exposed_mm3": round(exposed, 4)}
        body = combine([original, *seats, *work_sites.values()])
        self.report.setdefault("restored_shells", {})[code] = {
            "manufacturing_revision": VERSIONS[code], "original_mm3": round(original.volume(), 4),
            "local_additions_mm3": round(body.volume() - original.volume(), 4),
            "permanent_work_sites": contacts,
        }
        return body

    def fixed_sites(self,code):
        pads={}
        for name in sorted(n for n in self.scene.graph.nodes if n.startswith("CSS_SITE_"+code+"_")):
            frame,_=self.scene.graph[name]
            large=not name.endswith(("_MID","_AFT"))
            radius=1.53 if large else 1.045
            cone=cyl(2,[0,0,0],-2.80,-.23,radius*.73,radius*.89)
            face=cyl(2,[0,0,0],-.48,.01,radius)
            solid=cone+face
            # Hardened integral representations of the four keys and pin on
            # the large interface, or of the three slots on the small one.
            count=4 if large else 3
            for i in range(count):
                a=2*np.pi*(i+.5)/count
                r=radius*(.72 if large else .76)
                notch=cyl(2,[r*np.cos(a),r*np.sin(a),0],-.31,.18,.30 if large else .28)
                solid=solid-notch
            if large:
                solid=combine([solid,cyl(2,[0,0,0],-.15,.72,.44,.40),
                               cyl(2,[0,0,0],.70,1.03,.41,.27)])
            pads[name] = solid.transform(frame[:3,:])
        return pads

    def old_mount(self, code, side, fixed):
        # Same visible outer part. Its glue surface is the negative impression
        # of the previously printed hull; no handed measurement or drilling.
        old = self.bodies[code]
        contact = (fixed ^ old).volume()
        if contact < .12:
            raise ValueError(f"{code} {side}: inadequate overlap at original shell {contact}")
        name = code+"_旧舱贴座_"+side
        direction=1 if side=="正Y" else -1
        orientation=(tm.transformations.rotation_matrix(np.radians(90*direction),[1,0,0])
                     if side!="尾端" else tm.transformations.rotation_matrix(-np.pi/2,[0,1,0]))
        self.part("UPGRADE_既有舱体", name, fixed-old,orientation)
        return round(contact, 4)

    def th(self):
        code="TH"
        self.base(code)
        seats=[]
        for sign,suff in ((1,"R"),(-1,"L")):
            fixed=self.authored("TH_BETA_fixed_"+suff)
            seats.append(fixed)
            self.old_mount(code, VARIANTS[sign],fixed)
            old=self.authored(f"CORE_WING_{sign}_PRINT_CANDIDATE")
            arm=self.authored("TH_BETA_output_"+suff)
            self.wings[code,sign]=self.part(code,"太阳翼_"+VARIANTS[sign],combine([old,arm]))
        self.built[code]=self.part(code,"天和_V23舱体及两侧轴座",self.mounted_body(code,seats),stand_body())
        self.report["joints"][code]=dict(pin_diameter_mm=1.90,bore_diameter_mm=2.30,
                                        radial_gap_mm=.20,axial_tip_gap_mm=.17,insertion_mm=1.97)

    def labs(self,code):
        self.base(code)
        fixed=self.authored(code+"_Flight_wing_fixed_bearing")
        self.old_mount(code,"尾端",fixed)
        self.built[code]=self.part(code,NAMES[code]+"_舱体及尾端固定座",self.mounted_body(code,[fixed]),stand_body())
        table=self.authored(code+"_Flight_wing_turntable")
        self.turntables[code]=self.part(code,"尾部回转台",table,stand_body())
        for sign in (1,-1):
            wing=self.authored(f"{code}_SOLAR_WING_{sign}")
            self.wings[code,sign]=self.part(code,"太阳翼_"+VARIANTS[sign],wing)
        self.report["joints"][code]=dict(roll_pin_diameter_mm=2.92,roll_bore_diameter_mm=3.44,
                                      pitch_pin_diameter_mm=2.40,pitch_bore_diameter_mm=2.90,
                                      **lab_turntable(triangulate(table), triangulate(self.wings[code,1]),
                                                      85.50 if code == "WT" else 85.40))

    def visitors(self,code):
        x,datum=SMALL_AXLES[code]
        old=self.base(code)
        body=old
        for sign,suff in [(1,"R"),(-1,"L")]:
            prefix="CSST" if code=="XT" else code
            surface=self.authored(f"{prefix}_wing_stator_{suff}")
            # The axle retracts into a blind hole inside the hull. Only a
            # short native stator and tapered tongue remain above its shell.
            flange=side_axis(x,sign,datum-.37,datum-.10,1.40,1.36)
            recessed=side_axis(x,sign,datum-.10,datum+1.2,2.5)
            bore=side_axis(x,sign,datum-2.52,datum+.18,.975)
            mouth=side_axis(x,sign,datum-.34,datum-.08,.975,1.045)
            fixed=(surface+flange)-combine([recessed,bore,mouth])
            retrofit=fixed
            if code=="SZ":
                # The native Shenzhou pad projects only 0.35 mm from the
                # old flat deck. A low wider land lets the separate retrofit
                # print and gives adhesive a footprint. The new body uses
                # the compact native seat above, without this optional land.
                land=side_axis(x,sign,datum-.64,datum-.16,1.80)
                retrofit=(fixed+land)-combine([bore,mouth])
            self.old_mount(code,VARIANTS[sign],retrofit)
            body=(body+fixed)-combine([bore,mouth])
            rotor=self.authored(f"{prefix}_wing_rotor_{suff}")
            native=f"{code}_SOLAR_WING_{sign}"
            if code=="XT":
                # Apply the optical telescope's documented yoke fit to the
                # original watertight V28 manufacturing mesh, including both
                # material faces. Beyond 14 mm every blanket vertex is exact.
                n=NAMES[code]
                path=self.locate(f"设计/**/打印候选/独立件/{n}_V{VERSIONS[code]}_太阳翼_{VARIANTS[sign]}.stl")
                mesh=triangulate(self.original(path,code))
                v=mesh.vertices.copy()
                u=np.clip((14-abs(v[:,1]))/(14-8.218),0,1)
                weight=u*u*(3-2*u)
                v[:,0]=x+(v[:,0]-x)*(1-.60*weight)
                v[:,1]+=np.sign(v[:,1])*1.415*weight
                v[:,2]*=1-.25*weight
                mesh.vertices=v
                wing=as_solid(mesh,path.name+" · fitted yoke")
            else:
                wing=self.authored(native)
            if code=="TZ":
                wing=self.cell_strings(wing,sign)
            peg=combine([side_axis(x,sign,datum-2.29,datum-2.03,.56,.765),
                         side_axis(x,sign,datum-2.04,datum+.42,.765)])
            wing=combine([wing,rotor,peg])
            if code == "TZ":
                self.report.setdefault("tianzhou_yokes", {})[VARIANTS[sign]] = measure_yoke(
                    triangulate(wing), sign)
            self.wings[code,sign]=self.part(code,"太阳翼_"+VARIANTS[sign],wing)
        self.built[code]=self.part(code,NAMES[code]+"_舱体及内藏轴孔",body,stand_body())
        self.report["joints"][code]=dict(pin_diameter_mm=1.53,bore_diameter_mm=1.95,
                                      radial_gap_mm=.21,axial_tip_gap_mm=.23,nominal_face_gap_mm=.12)

    def cell_strings(self,wing,sign):
        # The native solid carries material boundaries. Etch two long and one
        # transverse string break into each side of each field for monochrome
        # FDM. Leave its original white margins and both folding rails intact.
        centre,tip,pitch,half=43.25,37.2975,8.35,6.98
        first=tip-3*pitch
        cutters=[]
        for i in range(3):
            lo,hi=first+i*pitch+.78,first+(i+1)*pitch-.78
            paths=[(centre+d-.20,lo,centre+d+.20,hi) for d in (-half/3,half/3)]
            paths.append((centre-half+.20,(lo+hi)/2-.20,centre+half-.20,(lo+hi)/2+.20))
            for x0,y0,x1,y1 in paths:
                for bottom,top in [(.505,1.20),(-1.20,-.505)]:
                    ys=sorted([sign*y0,sign*y1])
                    cutters.append(block([x0,ys[0],bottom],[x1,ys[1],top]))
        etched=wing-combine(cutters)
        mesh=triangulate(etched)
        for i in range(3):
            ys=sign*(first+i*pitch+2.2)
            for x,expect in [(centre+half/3,1.01),(centre,1.22)]:
                hits=mesh.ray.intersects_location([[x,ys,4]],[[0,0,-1]])[0]
                measured=np.ptp(hits[:,2])
                if abs(measured-expect)>.002:
                    raise ValueError(f"Tianzhou field {i+1}: measured thickness {measured}")
        self.report["tianzhou_string_lines"]={"width_mm":.4,"depth_each_face_mm":.105,
            "measured_field_mm":1.22,"measured_remaining_mm":1.01,"leaves_per_wing":3}
        return etched

    def accessories(self):
        # V20 loose attachment files are already bed-oriented; later frozen
        # components are in Blender assembly space and use the module transform.
        catalog=json.loads((self.legacy/"制造/装配修整V20/附件清单.json").read_text(encoding="utf-8"))
        by_name={(r["module"],Path(r["path"]).name):r for r in catalog}
        fixed = {"TH":["收纳机械臂","天线","转位基座_1","转位基座_2"],
                 "WT":["收纳小机械臂","资源舱天线","转位机构"]}
        for code,names in fixed.items():
            for label in names:
                p=self.locate("制造/装配修整V20/"+NAMES[code]+"/"+label+"_V20.stl")
                item=by_name[("01_TIANHE" if code=="TH" else "02_WENTIAN",p.name)]
                part=self.original(p)
                offset=np.array(item["local_bounds"][0])-np.array(part.bounding_box()[:3])
                posed=part.translate(offset)
                self.fixed_attachment(code,label,posed)
        for code,labels in {"MT":["上展开平台","下展开平台","资源舱天线","转位机构收拢件"],"XT":["固定开盖含铰链"]}.items():
            for label in labels:
                p=self.locate(f"设计/**/打印候选/独立件/{NAMES[code]}_V{VERSIONS[code]}_{label}.stl")
                self.fixed_attachment(code,label,self.original(p,code))
        cap=self.locate("制造/统一对接口V06/直接互插帽V06_宽三瓣_法向间隙0.12_渐缩双平柄5.0.stl")
        self.part("DOCK_统一接口","三瓣对接帽_双平柄5毫米",self.original(cap),quantity=10)

    def fixed_attachment(self,code,label,solid):
        # Recover the V20 part's saved module-space installation coordinates.
        # A negative impression of the new hull makes the glue face fit its
        # pressure shield and permanent work sites without punching the body.
        body=self.built[code]
        overlap=max(0,(solid ^ body).volume())
        fitted=solid-body if overlap>1.e-6 else solid
        self.part(code,label,fitted)
        self.report.setdefault("fixed_attachment_fit",{})[code+"_"+label]={
            "removed_from_back_mm3":round(overlap,6),
            "original_volume_mm3":round(solid.volume(),4),
            "module_bounds_mm":[round(v,3) for v in fitted.bounding_box()],
        }

    def coupons(self):
        # Actual axle and bore diameters. Duplicate sockets differ only by
        # 0.05 mm radial clearance; each one is a separate printable solid.
        families = [("天和",.95,.20),("实验舱翼轴",1.20,.25),
                    ("实验舱回转轴",1.46,.26),("三艘飞行器",.765,.21)]
        for family_number,(family,radius,nominal) in enumerate(families,1):
            def round_marks(edge):
                return [cyl(2,[edge,-1.8+j*1.2,0],-.10,5,.45,segments=24)
                        for j in range(family_number)]

            for i,radial in enumerate([nominal-.05,nominal,nominal+.05],1):
                hole=cyl(2,[0,0,0],.8,4.9,radius+radial)
                mouth=cyl(2,[0,0,0],4.40,4.80,radius+radial,radius+radial+.25)
                lug=block([-3.7,-3.7,0],[3.7,3.7,4.72])
                square_marks=[block([-1.5+j*1.35,3.03,-.10],[-.89+j*1.35,3.85,5])
                              for j in range(i)]
                seat=lug-combine([hole,mouth,*round_marks(-3.58),*square_marks])
                self.part("TEST_试片",f"{family}_孔座{i}_单侧{radial:.2f}毫米",seat)
            knob=block([-3,-2.7,0],[3,2.7,2])-combine(round_marks(-2.88))
            pin=combine([knob,cyl(2,[0,0,0],1.8,4.46,radius),
                         cyl(2,[0,0,0],4.45,4.70,radius,radius-.16)])
            self.part("TEST_试片",family+"_轴规",pin)

    def verify(self):
        for code,body in self.built.items():
            old=self.bodies[code]
            for port,mat in self.meta[code]["ports"].items():
                # Five-mm handle sweeps through the original mouth. Radius
                # 3.4 contains the entire keyed bore but excludes external trim.
                mask=cyl(2,[0,0,0],-5.42,.55,3.40).transform(np.array(mat)[:3,:])
                a,b=old ^ mask,body ^ mask
                err=(a-b).volume()+(b-a).volume()
                self.report["interfaces"][port]=round(err,7)
                if err>.001:
                    raise ValueError(f"{port} original socket changed {err:.5f} mm3")
            x=28 if code=="TH" else 85.50 if code=="WT" else 85.40 if code=="MT" else SMALL_AXLES[code][0]
            peak=0
            for sign in [1,-1]:
                wing=self.wings[code,sign]
                for d in range(0,360,15):
                    turn=tm.transformations.rotation_matrix(np.radians(d),(0,1,0),(x,0,0))
                    moving=wing.transform(turn[:3,:])
                    peak=max(peak,abs((moving ^ body).volume()))
                    if code in self.turntables:
                        peak=max(peak,abs((moving ^ self.turntables[code]).volume()))
            self.report["joints"][code]["pitch_samples"]=48
            self.report["joints"][code]["max_static_overlap_mm3"]=round(peak,7)
            if peak>.002:
                raise ValueError(f"{code}: wing interference {peak:.6f} mm3")
            if code in self.turntables:
                errors=[abs((self.turntables[code].rotate((d,0,0)) ^ body).volume()) for d in range(0,360,15)]
                self.report["joints"][code]["roll_samples"]=len(errors)
                self.report["joints"][code]["max_roll_overlap_mm3"]=round(max(errors),7)
                if max(errors)>.002:
                    raise ValueError(f"{code}: roll housing interference {max(errors):.6f} mm3")

    def build(self):
        self.turntables={}
        self.th()
        for lab in ("WT","MT"):self.labs(lab)
        for visitor in ("SZ","TZ","XT"):self.visitors(visitor)
        self.accessories()
        self.coupons()
        self.verify()
        (self.out/"制造与几何校验.json").write_text(json.dumps(self.report,ensure_ascii=False,indent=2),encoding="utf-8")
        print(f"Verified {len(self.report['parts'])} printable solids and {len(self.report['interfaces'])} original sockets.")


def stand_body():
    # Largest cylindrical axis on Z: ports on the original faces stay round.
    return tm.transformations.rotation_matrix(np.radians(90),(0,1,0))


if __name__ == "__main__":
    parser=argparse.ArgumentParser(__doc__)
    for arg in ["legacy","glb","metadata","out"]:parser.add_argument("--"+arg,type=Path,required=True)
    args=parser.parse_args()
    Kit(args.legacy,args.glb,args.metadata,args.out).build()
