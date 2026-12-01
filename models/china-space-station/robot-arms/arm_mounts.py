"""Actual hull seats and removable double-sided arm coupler for StarOrbit."""
import math
import bpy
from mathutils import Matrix, Quaternion, Vector
from station_worksites import TH_SMALL_COVERS, add_fixed_connector_bank, fitted_back, link_interface

X,Y,Z=(Vector(v) for v in ((1,0,0),(0,1,0),(0,0,1)))
COUPLER_SEPARATION=1.62
TH_TREES=("Small_cylinder","Shoulder",*TH_SMALL_COVERS)
WT_TREES=("WT_Airlock_outer_fixed_platform",)
TH_RACK_TREES=("UD_FIXED_UNION_TH_AFT","TH_V22_LOWER_STEPPED_COVER_L","TH_V22_LOWER_STEPPED_COVER_R")


def aligned(name,collection,parent,pose,empty):
    obj=empty(name,collection,parent)
    obj.rotation_mode="QUATERNION"
    obj.location=pose.translation
    obj.rotation_quaternion=pose.to_quaternion()
    return obj


def contact(spec,surfaces,code,pose,support=None):
    station=Matrix.Translation(Vector(spec["anchor"]))@Quaternion(Vector(spec["rotation"][:3]),spec["rotation"][3]).to_matrix().to_4x4()
    local=station@pose
    outward=station.to_3x3()@Z
    inv=local.inverted_safe()
    trees=[surfaces[k] for k in (support or (TH_TREES if code=='TH' else WT_TREES))]
    def skin(x,y):
        # The foot lands vertically on the host even when the passive dock is tilted.
        origin=local@Vector((x,y,-.7))+outward*10
        hits=[h for tree in trees if (h:=tree.ray_cast(origin,-outward,28))[0] is not None]
        if not hits:
            raise ValueError(f"{code} mount overhangs the source hull at {tuple(round(v,4) for v in origin)}")
        return inv@(min(hits,key=lambda h:h[3])[0]-outward*.035)
    return skin


def home(root,spec,code,pose,master,which,geom,empty,surfaces,back):
    prefix=root.name
    site=aligned(prefix+"_HOME_"+which,geom.collection,root,pose,empty)
    site["siteId"]=code+"_HOME_"+which
    site["interfaceFamily"]="large" if code=="TH" else "small"
    site["interfaceType"]="fixed" if code=="TH" else "typeI"
    site["powerDataInterface"]=True
    site["module"]=code
    site["stationPhase"]="initial-stow"
    site["worksiteRole"]="initialBase" if which=="BASE" else "stowBerth"
    site["placementBasis"]="user-preserved" if code=="TH" else "documented-section" if which=="BASE" else "simulation-shared"
    if code=="TH" and which=="PARK":
        # With the wrist on the aft berth the free shoulder passes outboard of
        # the conical hull before beginning its straight 320 mm capture stroke.
        site["preferredAngles"]={"TH_RESOURCE":(118.6445944,74.2433663,134.4185561,95.9766425,22.431504,-41.1977376,161.5350234)}
        site["approachRoutes"]={"TH_RESOURCE":[(33.42034,-23.14486,-103.79435,126.03619,-15.03343,50.07153,120.02896)]}
    if code=="TH" and which=="BASE":
        # The resource berth supports the shoulder while the wrist returns
        # to this socket for a reverse-chain reach toward the zenith.
        site["preferredAngles"]={"TH_RESOURCE":(23.9117314,-2.7252579,-144.6271337,97.7266438,15.1877068,50.8293271,140.1343011)}
        site["approachRoutes"]={"TH_RESOURCE":[(23.31707,88.25711,31.42023,-137.55668,29.88962,24.98762,14.79886)]}
    if code=="WT" and which=="PARK":
        # A teaching assignment, not identification of a flight-lettered site.
        site["worksiteRole"]="stowAndWalk"
        site["walkSurveyGroup"]="WT-small-four"
    if which=="BASE":
        master.parent=site
        master.matrix_basis=Matrix.Identity(4)
    else:
        link_interface(master,site,geom.collection,code+"_HOME_PARK")
    if code=="TH":
        add_fixed_connector_bank(type(geom),site,geom.collection,geom.palette,
                                 prefix+"_HOME_"+which+"_FIXED_CONNECTORS")
    saddle=type(geom)(prefix+("_passive_fixture" if which=="BASE" else "_park_fixture"),site,(0,0,0),geom.collection,geom.palette)
    skin=contact(spec,surfaces,code,pose,TH_TREES[:2] if code=="TH" else WT_TREES)
    if code=="WT":
        # The sealed rear of each fixed socket is recessed into the airlock
        # platform. A shallow annular flange carries it at deck level, with
        # an open centre behind the three capture slots.
        profile=((.65,0.),(.78,0.),(.805,.040),(.805,.055),(.766,.087),(.65,.087))
        rings=[]
        for radius,height in profile:
            ring=[]
            for i in range(48):
                a=i*math.tau/48
                x,y=radius*math.cos(a),radius*math.sin(a)
                ring.append(saddle.vertex(skin(x,y)+Z*height))
            rings.append(ring)
        for low,high in zip(rings,rings[1:]+rings[:1]):
            for i in range(48):
                j=(i+1)%48
                saddle.face((low[i],low[j],high[j],high[i]),"paint")
        saddle.finish()
        return site
    fitted_back(saddle,back,True,lambda x,y:skin(x,y).z)
    saddle.finish()
    return site


def coupler(root,palette,Geometry,empty,spec,surfaces):
    """Two passive families joined back-to-back on a removable intermediate body."""
    coll=root.users_collection[0]
    position=Vector(spec["sites"]["couplerRack"])
    theta=math.radians(root["taskPoses"]["couplerRack"][0])
    pose=Matrix.Translation(position)@Matrix.Rotation(theta,4,"Z")
    dock=aligned("CSS_COUPLER_DOCK",coll,root,pose,empty)
    dock["phase"]="onOrbit"
    dock["placementBasis"]="user-requested"
    dock["hostSurface"]="UD_FIXED_UNION_TH_AFT"
    piece=aligned("CSS_COUPLER",coll,root,pose,empty)
    piece["largeToSmallSeparation"]=COUPLER_SEPARATION
    piece["powerDataInterface"]=True
    piece["placementConfidence"]="simulation"
    big=empty("CSS_COUPLER_LARGE",coll,piece)
    little=empty("CSS_COUPLER_SMALL",coll,piece,(0,0,-COUPLER_SEPARATION))
    little.rotation_euler.y=math.pi
    big["interfaceFamily"]="large"
    little["interfaceFamily"]="small"
    link_interface(bpy.data.objects["ARM_TH_ADAPTER"],big,coll,"COUPLER_B")
    link_interface(bpy.data.objects["ARM_WT_ADAPTER"],little,coll,"COUPLER_S")
    core=Geometry("CSS_COUPLER_INTERBODY",piece,(0,0,0),coll,palette)
    core.revolve((0,0,0),Z,[(-.795,.690),(-.784,.738),(-.760,.844),(-.724,1.06),
                 (-.696,1.16),(-.665,1.16)],"paint",56)
    # Two external engagement shoes slide in the fixed suspension frame.
    for sign in (-1,1):
        x=sign*1.15
        core.box((x,0,-.70),(.38,.55,.16),"silver",.033)
        core.box((x+sign*.13,0,-.715),(.14,.43,.15),"chassis",.018)
    core.finish()
    # The fixed guides open along +Z. Their ledges support the two sliding
    # shoes from behind; neither the ledges nor the guide walls project into
    # the axial extraction volume. The smaller adaptor is clear between them.
    holder=Geometry("CSS_COUPLER_RACK",dock,(0,0,0),coll,palette)
    skin=contact(spec,surfaces,"TH",pose,TH_RACK_TREES)
    for sign in (-1,1):
        x=sign*1.49
        for y in (-.31,.31):
            ground=skin(x,y)
            upper=Vector((x,y,-.845))
            holder.tube(ground,upper,.075,"silver",16)
            holder.cuff(ground+Z*.055,Z,.11,.143,"paint",20)
        # Trapezoidal lead-in machined into the inner side of each rail. The
        # shoe's outer extent is 1.35 units. The narrowest guide is at 1.398.
        section=((1.398,-.868),(1.552,-.868),(1.552,-.627),
                 (1.530,-.605),(1.462,-.605),(1.398,-.701))
        rings=[[holder.vertex((sign*rad,y,z)) for rad,z in section] for y in (-.38,.38)]
        front,back=rings
        def winding(indices):return tuple(indices) if sign>0 else tuple(reversed(indices))
        holder.face(winding(front),"paint")
        holder.face(winding(back[::-1]),"paint")
        for i in range(len(section)):
            k=(i+1)%len(section)
            holder.face(winding((front[i],back[i],back[k],front[k])),"paint")
        # Top of the inset wear strip sits 2 mm below the moving shoe's base.
        # Keep the mounting web behind it and outside the smaller adaptor.
        holder.box((sign*1.349,0,-.858),(.348,.470,.076),"paint",.012)
        holder.box((sign*1.277,0,-.820),(.143,.392,.040),"chassis",.006)
    holder.finish()
