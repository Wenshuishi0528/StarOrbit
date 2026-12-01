"""Replace the folded, overlapping inner faces of the two V28 CSST wing yokes.

All photovoltaic triangles and the outboard rail keep their original attributes.
The small seam archive holds the last 0.495 print mm of the original attachment
to the panel rail. Its inboard cross-section is the archived rectangular yoke
at |Y| = 22.95. Coordinates are millimetres in the 1:200 model.
"""
from pathlib import Path

import numpy as np
from station_gltf import read_glb, write_glb


CENTER = 22.32
PANEL_EDGE = 23.145
SEAM = 22.95
SEAM_WIDTH = 5.103852
VERSION = 1


def weld_apron(points):
    """Snap only the original Boolean's microscopic slivers at the rail joint."""
    result=points.copy()
    y=np.abs(result[:,1])
    dx=result[:,0]-CENTER
    band=(y>=SEAM-.00003)&(y<=23.44505)&(np.abs(dx)<5.202)
    corners=(band & (abs(y-23.445)<.0008) & (abs(abs(dx)-5.2)<.0005) &
             (abs(abs(result[:,2])-.65)<.00006))
    result[corners,0]=CENTER+np.sign(dx[corners])*5.2
    result[corners,1]=np.sign(result[corners,1])*23.445
    result[corners,2]=np.sign(result[corners,2])*.65
    return result


def yoke_triangles(side, archive):
    label = "R" if side > 0 else "L"
    points = archive[label + "points"].astype(float).tolist()
    # Work in the +Y half; reflect the whole shape once at the end.
    raw = archive[label + "faces"]
    faces = [list(f if side > 0 else f[::-1]) for f in raw]
    ring = archive[label + "ring"].tolist()

    def vertex(x, y, z):
        points.append((CENTER+x,y,z))
        return len(points)-1

    def add(a,b,c):
        if len({a,b,c}) == 3:
            faces.append([a,b,c])

    def section(y, width, height, bevel):
        corners = ((-width+bevel,-height),(width-bevel,-height),
                   (width,-height+bevel),(width,height-bevel),
                   (width-bevel,height),(-width+bevel,height),
                   (-width,height-bevel),(-width,-height+bevel))
        ids = {q:vertex(q[0],y,q[1]) for q in dict.fromkeys(corners)}
        return [ids[q] for q in corners]

    # A narrow land enters the output tongue. A short bevel separates the flat
    # upper/lower plates from the two side faces even at tangential views.
    stations = ((9.86,1.035,.535,.075),(10.08,1.10,.545,.078),
                (13.25,2.11,.573,.078),(16.55,3.155,.602,.074),
                (20.05,4.245,.633,.055),(22.61,5.001,.65,.026),
                (22.78,5.052,.65,0.))
    prev = None
    for y,width,height,bevel in stations:
        row = section(y,width,height,bevel)
        if prev is None:
            center = vertex(0,y,0)
            for a,b in zip(row,row[1:]+row[:1]):
                add(center,a,b)
        else:
            for i in range(8):
                j=(i+1)%8
                add(prev[i],row[i],row[j]);add(prev[i],row[j],prev[j])
        prev = row

    # Match every original section vertex, including the splits introduced by
    # the etched rail at the first array. Four coplanar strips fill the short
    # transition; no faces project across a neighbouring side.
    corners = [prev[i] for i in (0,1,3,5)]
    corner_coords = [(-SEAM_WIDTH,-.65),(SEAM_WIDTH,-.65),(SEAM_WIDTH,.65),(-SEAM_WIDTH,.65)]
    def nearest(target):
        return min(range(len(ring)),key=lambda j:
                   (points[ring[j]][0]-CENTER-target[0])**2+(points[ring[j]][2]-target[1])**2)
    ends = [nearest(a) for a in corner_coords]
    for i,c in enumerate(corners):
        j=(i+1)%4
        a,b=ends[i],ends[j]
        edge=ring[a:b+1] if a < b else ring[a:]+ring[:b+1]
        for x,z in zip(edge,edge[1:]):
            add(c,x,z)
        add(c,edge[-1],corners[j])
    p=np.array(points,dtype='<f4')
    p[:,1]*=side
    p=weld_apron(p)
    f=np.array(faces,dtype=np.int32)
    if side < 0:
        f=f[:,::-1]
    xyz=p[f].astype(float)
    normal=np.cross(xyz[:,1]-xyz[:,0],xyz[:,2]-xyz[:,0])
    length=np.linalg.norm(normal,axis=1)
    weld=np.rint(xyz*1.e5).astype(np.int64)
    unique=np.any(weld!=np.roll(weld,1,axis=1),axis=2).all(1)
    ok=(length>2.e-8)&unique
    flat=(normal[ok]/length[ok,None]).astype('<f4')
    return p[f[ok]].reshape(-1,3),np.repeat(flat,3,axis=0)


def prepare(station, workspace):
    doc,view=read_glb(station)
    nodes=doc["nodes"]
    host=next(nodes[i] for i in doc["scenes"][doc.get("scene",0)]["nodes"] if nodes[i]["name"]=="module_XT")
    pivots={nodes[i]["name"]:nodes[i] for i in host["children"]}
    wings={side:next(nodes[i] for i in pivots["pitch_XT_"+label]["children"]
                     if nodes[i]["name"]=="XT_SOLAR_WING_"+str(side)) for side,label in ((-1,"L"),(1,"R"))}
    if all(n.get("extras",{}).get("closedYokeVersion")==VERSION for n in wings.values()):
        return station
    binary=bytearray(view)

    def read(i):
        a=doc["accessors"][i];v=doc["bufferViews"][a["bufferView"]]
        n={"SCALAR":1,"VEC2":2,"VEC3":3,"VEC4":4}[a["type"]]
        dt=np.dtype({5121:"u1",5123:"<u2",5125:"<u4",5126:"<f4"}[a["componentType"]])
        return np.ndarray((a["count"],n),dt,view,v.get("byteOffset",0)+a.get("byteOffset",0),
                          (v.get("byteStride",n*dt.itemsize),dt.itemsize))

    def write(values, kind):
        data=np.ascontiguousarray(values)
        idx=len(doc["accessors"]);start=len(binary)+(-len(binary))%4
        binary.extend(bytes(start-len(binary)));binary.extend(data.tobytes())
        doc["bufferViews"].append({"buffer":0,"byteOffset":start,"byteLength":data.nbytes,
                                   "target":34963 if kind=="SCALAR" else 34962})
        item={"bufferView":len(doc["bufferViews"])-1,"componentType":5123 if kind=="SCALAR" else 5126,
              "count":len(data),"type":kind}
        if kind=="VEC3":
            item.update(min=data.min(0).tolist(),max=data.max(0).tolist())
        doc["accessors"].append(item)
        return idx

    with np.load(Path(__file__).with_name("xuntian_yoke_seam.npz"),allow_pickle=False) as archive:
        for side,node in wings.items():
            if node.get("extras",{}).get("closedYokeVersion")==VERSION:
                continue
            mesh=doc["meshes"][node["mesh"]]
            silver,= (q for q in mesh["primitives"] if doc["materials"][q["material"]]["name"]=="XT02_edge_silver")
            positions=read(silver["attributes"]["POSITION"])
            triangles=read(silver["indices"]).reshape(-1,3)
            keep=np.all(abs(positions[triangles,1])>=PANEL_EDGE-.0001,axis=1)
            fixed=weld_apron(positions)
            t=fixed[triangles].astype(np.float64)
            seam=np.any(fixed!=positions,axis=1)[triangles].any(1)
            keep &= ~seam | (np.linalg.norm(np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]),axis=1)>2.e-8)
            used,remap=np.unique(triangles[keep].ravel(),return_inverse=True)
            for key,i in list(silver["attributes"].items()):
                data=fixed if key=="POSITION" else read(i)
                silver["attributes"][key]=write(data[used],doc["accessors"][i]["type"])
            silver["indices"]=write(remap.astype("<u2"),"SCALAR")
            points,normals=yoke_triangles(side,archive)
            mesh["primitives"].append({"attributes":{"POSITION":write(points,"VEC3"),"NORMAL":write(normals,"VEC3")},
                                       "indices":write(np.arange(len(points),dtype="<u2"),"SCALAR"),
                                       "material":silver["material"]})
            node.setdefault("extras",{})["closedYokeVersion"]=VERSION
    target=workspace/"xuntian-wing-yokes.glb"
    write_glb(doc,binary,target)
    return target
