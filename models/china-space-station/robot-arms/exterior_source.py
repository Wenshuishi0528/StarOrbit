"""Read the active six glTF templates in the station's original module frames."""
import numpy as np
from mathutils import Matrix
from mathutils.bvhtree import BVHTree
from station_gltf import read_glb
from station_worksites import node_matrix


class Source:
    def __init__(self,path):
        self.doc,self.buffer=read_glb(path)
        self.nodes=self.doc["nodes"]
        self.roots={self.nodes[i]["name"].removeprefix("module_"):i
                    for i in self.doc["scenes"][self.doc.get("scene",0)]["nodes"]}
        self.named={}
        for code,root in self.roots.items():
            for i,world in self.walk(root,Matrix.Identity(4)):
                self.named[code,self.nodes[i]["name"]]=(i,world)

    def walk(self,i,parent):
        world=parent@node_matrix(self.nodes[i])
        yield i,world
        for child in self.nodes[i].get("children",()):
            yield from self.walk(child,world)

    def acc(self,index):
        item=self.doc["accessors"][index];view=self.doc["bufferViews"][item["bufferView"]]
        size={"VEC3":3,"SCALAR":1,"VEC2":2,"VEC4":4}[item["type"]]
        dtype=np.dtype({5121:"u1",5123:"<u2",5125:"<u4",5126:"<f4"}[item["componentType"]])
        return np.ndarray((item["count"],size),dtype=dtype,buffer=self.buffer,
                          offset=view.get("byteOffset",0)+item.get("byteOffset",0),
                          strides=(view.get("byteStride",size*dtype.itemsize),dtype.itemsize))

    def primitives(self,code,name):
        i,world=self.named[code,name];mat=np.array(world)
        mesh=self.doc["meshes"][self.nodes[i]["mesh"]]
        for p in mesh["primitives"]:
            xyz=self.acc(p["attributes"]["POSITION"])
            tri=self.acc(p["indices"]).reshape(-1,3)
            yield xyz@mat[:3,:3].T+mat[:3,3],tri,self.doc["materials"][p["material"]]["name"]

    def tree(self,code,name):
        points=[];faces=[]
        for xyz,tri,_ in self.primitives(code,name):
            faces.extend((tri.astype(np.int32)+len(points)).tolist());points.extend(xyz.tolist())
        return BVHTree.FromPolygons(points,faces,all_triangles=True)
