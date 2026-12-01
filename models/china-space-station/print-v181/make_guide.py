"""Render the assembly guide from the actual quantised printable meshes."""
import argparse
import json
from pathlib import Path

import numpy as np
import trimesh as tm
from PIL import Image, ImageDraw, ImageFont


MODULES=[("TH","天和",28,8.7),("WT","问天",85.5,2.5),("MT","梦天",85.4,2.5),
         ("SZ","神舟",32.829,6.85),("TZ","天舟",43.25,7.44),("XT","巡天",22.32,8.76)]
COLORS={"body":(202,205,203),"wing":(103,133,166),"root":(222,160,90),"aux":(117,150,140)}


def unit(v):
    return np.array(v)/np.linalg.norm(v)


def render(parts,pixels,pos=None,half=None):
    width,height=pixels
    direction=unit([.40,.53,.75])
    span=unit(np.cross([0,0,1],direction))
    up=np.cross(direction,span)
    basis=np.vstack([span,-up,direction]).T
    triangles=np.concatenate([p.triangles for p,c in parts])
    colors=np.vstack([c for p,c in parts])
    normals=np.concatenate([p.face_normals for p,c in parts])
    uvz=triangles@basis
    if pos is None:
        lo=np.min(uvz[:,:,:2],axis=(0,1));hi=np.max(uvz[:,:,:2],axis=(0,1))
        center=(lo+hi)/2
        scale=min((width-12)/(hi[0]-lo[0]),(height-13)/(hi[1]-lo[1]))
    else:
        center=(np.asarray(pos)@basis)[:2]
        scale=min(width,height)/(2*half)
    uv=(uvz[:,:,:2]-center)*scale+[width/2,height/2]
    keep=(normals@direction>.002)&(uv[:,:,0].max(1)>0)&(uv[:,:,1].max(1)>0)&(uv[:,:,0].min(1)<width)&(uv[:,:,1].min(1)<height)
    order=np.flatnonzero(keep)
    order=order[np.argsort(uvz[order,:,2].mean(1))]
    shade=np.clip(.77+.23*(normals@unit([-.40,-.22,.89])),.45,1.0)
    colors=(colors*shade[:,None]).astype(np.uint8)
    image=Image.new("RGB",(width,height),(246,246,242))
    draw=ImageDraw.Draw(image)
    for i in order:
        draw.polygon([tuple(q) for q in np.rint(uv[i]).astype(int)],fill=tuple(colors[i]))
    return image


def run(root,font):
    report=json.loads((root/"制造与几何校验.json").read_text(encoding="utf-8"))
    heading=ImageFont.truetype(str(font),38);body=ImageFont.truetype(str(font),20)
    sub=ImageFont.truetype(str(font),25);small=ImageFont.truetype(str(font),17)
    sheet=Image.new("RGB",(1580,1100),(246,246,242));g=ImageDraw.Draw(sheet)
    g.text((36,20),"六舱装配位置与翼根",font=heading,fill="#252b2e")
    g.text((38,73),"按实际 STL 回装绘制。蓝色为独立太阳翼，橙色标出转动接头，绿色为另装附件。每幅小图放大正 Y 一侧。",font=body,fill="#3f494c")
    for index,(code,label,x,y) in enumerate(MODULES):
        parts=[]
        for file,spec in report["parts"].items():
            if not file.startswith(code+"_"):continue
            mesh=tm.load_mesh(root/file)
            mesh.apply_transform(np.linalg.inv(spec["module_to_stl"]))
            wing="太阳翼_" in file
            kind="wing" if wing else "body" if "舱体" in file else "root" if "回转台" in file else "aux"
            colors=np.tile(COLORS[kind],(len(mesh.faces),1))
            if wing:
                yt=np.abs(mesh.triangles_center[:,1])
                colors[yt<y+(8.2 if code in ("MT","WT") else 3.8)]=COLORS["root"]
            parts.append((mesh,colors))
        col=index%3;row=index//3;sx,sy=27+col*516,130+row*463
        g.text((sx+9,sy),label,font=sub,fill="#283135")
        overview=render(parts,(480,211));sheet.paste(overview,(sx+4,sy+44))
        target=(x,y,0)
        detail=render(parts,(230,142),target,6.2 if code in ("MT","WT") else 3.9)
        sheet.paste(detail,(sx+6,sy+280))
        g.rectangle((sx+6,sy+279,sx+236,sy+422),outline="#97a29e",width=1)
        g.text((sx+255,sy+296),"回转台＋左右翼轴" if code in ("WT","MT") else "每侧一个转轴",font=small,fill="#36494b")
        g.text((sx+255,sy+331),("沿舱轴插入转台" if code in ("WT","MT") else "压住舱侧固定座"),font=small,fill="#526064")
        g.text((sx+255,sy+364),"沿轴线插入翼板",font=small,fill="#526064")
        g.line((sx+5,sy+438,sx+488,sy+438),fill="#b8c0bc",width=1)
    g.text((36,1067),"单色打印件的颜色由所用耗材决定。双翼不可作为扶手。试片、公差与旧件改装见《先读》。",font=small,fill="#485357")
    sheet.save(root/"六舱装配图.png",optimize=True)


if __name__=="__main__":
    ap=argparse.ArgumentParser(__doc__)
    ap.add_argument("kit",type=Path)
    ap.add_argument("--font",type=Path,default=Path("C:/Windows/Fonts/msyh.ttc"))
    args=ap.parse_args();run(args.kit,args.font)
