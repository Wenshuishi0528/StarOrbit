"""Recreate the Blender project from the offline viewer's GLB export.
blender -b --factory-startup --python studio.py -- input.glb folder [width] [samples] [cameras...]
"""
from pathlib import Path
import bpy
import math
import sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
source, target = Path(args[0]).resolve(), Path(args[1]).resolve()
is_separated = 'all' in source.stem.split('_') or '分离展示' in source.stem
is_flyby = 'flyby' in source.stem.split('_') or '绕飞构型' in source.stem
width = int(args[2]) if len(args) > 2 else 2560
samples = int(args[3]) if len(args) > 3 else 48
project_only = '--project-only' in args
shots = [arg for arg in args[4:] if arg != '--project-only'] or ['Orbit']
target.mkdir(parents=True, exist_ok=True)
assets = Path(__file__).resolve().parents[3] / 'assets'
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = '天宫  /  2023.10.30'
scene.render.engine = 'CYCLES'
scene.unit_settings.system = 'METRIC'
scene.render.resolution_x = width
scene.render.resolution_y = int(width * 9 / 16)
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.view_settings.exposure = 0.07
scene.cycles.samples = samples
scene.cycles.max_bounces = 5
scene.cycles.diffuse_bounces = 3
scene.cycles.glossy_bounces = 3
scene.cycles.use_denoising = True
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.015
scene.cycles.sample_clamp_indirect = 4
scene.cycles.seed = 2301030
scene.render.use_persistent_data = True
try:
    settings = bpy.context.preferences.addons["cycles"].preferences
    settings.compute_device_type = "OPTIX"
    settings.refresh_devices()
    if any(d.type == 'OPTIX' for d in settings.devices):
        for d in settings.devices:
            d.use = d.type == 'OPTIX'
        scene.cycles.device = "GPU"
except (RuntimeError, TypeError):
    pass

bpy.ops.import_scene.gltf(filepath=str(source), import_pack_images=True, merge_vertices=False, import_shading='NORMALS')
# Local material tuning for the glass over the cells. Keep the printed array circuitry.
for mat in bpy.data.materials:
    if mat.name.startswith(('CSS_solar_film','CSS_rigid_cells')) and mat.node_tree:
        for shader in mat.node_tree.nodes:
            if shader.type=='BSDF_PRINCIPLED':
                shader.inputs['Roughness'].default_value=.235
                shader.inputs['Specular IOR Level'].default_value=.32
root = bpy.data.objects['Tiangong']
root.name = '天宫 · Tiangong'
editorial = bpy.data.collections.new('00   /   摄影与灯光')
scene.collection.children.link(editorial)
names = dict(TH='天和核心舱',WT='问天实验舱',MT='梦天实验舱',SZ='神舟飞船',TZ='天舟货运飞船',XT='巡天望远镜')
for index,(code,title) in enumerate(names.items(),1):
    module=bpy.data.objects.get('module_'+code)
    if not module:
        continue
    if code=='SZ' and module.get('flightNumber'):
        title += ' · SZ-'+str(module['flightNumber'])
    c=bpy.data.collections.new(f'{index:02}   /   {title}')
    scene.collection.children.link(c)
    for ob in [module, *module.children_recursive]:
        for old in list(ob.users_collection):
            old.objects.unlink(ob)
        c.objects.link(ob)
        if ob.type=='EMPTY':
            ob.empty_display_size=.14
    module.name=title if module.get('flightNumber') else title+' · '+code
for ob in bpy.data.objects:
    if ob.type=='MESH':
        if len(ob.data.polygons) > 200 and ob.name.startswith('OrbitalDock_'):
            ob['note']='Exterior details inferred from photographs'
    elif ob.type=='EMPTY':
        ob.empty_display_size=.14
print('MODEL BOUNDS',flush=True)
for module in root.children:
    verts=[ob.matrix_world@Vector(c) for ob in module.children_recursive if ob.type=='MESH' for c in ob.bound_box]
    print(module.name,[(round(min(p[i] for p in verts),3),round(max(p[i] for p in verts),3)) for i in range(3)],flush=True)
print('MODEL IMAGES',[(im.name,list(im.size)) for im in bpy.data.images],flush=True)

# A finite solar disk produces contact shadows and a growing penumbra.
sun_data=bpy.data.lights.new('直射光 · 日轮 0.53°','SUN')
sun_data.energy=7.6
sun_data.angle=math.radians(.53)
sun_data.color=(1,.976,.946)
sun=bpy.data.objects.new('直射光',sun_data)
editorial.objects.link(sun)
sun.location=(21,-17,35)

world=bpy.data.worlds.new('地球反照')
world.use_nodes=True
scene.world=world
nt=world.node_tree
def add(nt,cls,x,y):
    n=nt.nodes.new('ShaderNode'+cls)
    n.location=x,y
    return n
def link(nt,a,b):
    nt.links.new(a,b)
    return b
coords=add(nt,'TexCoord',-840,200)
sep=add(nt,'SeparateXYZ',-630,200)
link(nt,coords.outputs['Generated'],sep.inputs[0])
nadir=add(nt,'MapRange',-426,180)
link(nt,sep.outputs['Z'],nadir.inputs[0])
nadir.inputs[1].default_value=-.329
nadir.inputs[2].default_value=-.351
nadir.inputs[3].default_value=.025
nadir.inputs[4].default_value=1.0
back=nt.nodes.get('Background')
back.inputs['Color'].default_value=(.22,.325,.50,1)
link(nt,nadir.outputs[0],back.inputs['Strength'])

def earth():
    # Earth reduced to 10 scene units/km. Its texture is an illustrative
    # sampled cloud field, not a geolocation or weather reconstruction.
    bpy.ops.mesh.primitive_uv_sphere_add(segments=384, ring_count=192, radius=1, location=(0,0,-67710))
    ob=bpy.context.object
    ob.name='地球 · 示意云场'
    ob.scale=(63710,)*3
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    editorial.objects.link(ob)
    ob.visible_shadow=ob.visible_diffuse=ob.visible_glossy=ob.visible_transmission=False
    ob.hide_select=True
    ob.display_type='WIRE'
    for p in ob.data.polygons:p.use_smooth=True
    mat=bpy.data.materials.new('大气与云  /  Solar System Scope · CC BY 4.0')
    mat.use_nodes=True
    nt=mat.node_tree
    nt.nodes.clear()
    def mix(a,b,fac,x,y):
        n=add(nt,'MixRGB',x,y)
        for i,v in enumerate((fac,a,b)):
            if isinstance(v,(list,tuple,int,float)):n.inputs[i].default_value=v
            else:link(nt,v,n.inputs[i])
        return n.outputs[0]
    def mathnode(op,a,b,x,y):
        n=add(nt,'Math',x,y)
        n.operation=op
        for i,v in enumerate((a,b)):
            if isinstance(v,(int,float)):n.inputs[i].default_value=v
            else:link(nt,v,n.inputs[i])
        return n.outputs[0]
    coords=add(nt,'TexCoord',-1640,155)
    vec=coords.outputs['Object']
    vector=add(nt,'VectorMath',-1440,448)
    vector.operation='MULTIPLY_ADD'
    vector.inputs[1].default_value=(1.96,1.02,1.78)
    vector.inputs[2].default_value=(.035,.02,-.047)
    rotate=add(nt,'VectorRotate',-1610,718)
    rotate.rotation_type='X_AXIS'
    rotate.inputs['Angle'].default_value=1.45
    link(nt,vec,rotate.inputs['Vector'])
    link(nt,rotate.outputs[0],vector.inputs[0])
    clouds=add(nt,'TexEnvironment',-1180,451)
    clouds.image=bpy.data.images.load(str(assets/'earth/high/cloud.jpg'))
    clouds.image.colorspace_settings.name='Non-Color'
    link(nt,vector.outputs[0],clouds.inputs[0])
    noise=add(nt,'TexNoise',-1190,0)
    link(nt,vec,noise.inputs[0])
    noise.inputs['Scale'].default_value=443
    noise.inputs['Detail'].default_value=9
    noise.inputs['Roughness'].default_value=.634
    noise.inputs['Distortion'].default_value=.33
    strength=mathnode('MULTIPLY',clouds.outputs[0],.83,-886,455)
    grain=mathnode('MULTIPLY',noise.outputs[0],1.72,-886,140)
    disturbed=mathnode('ADD',strength,grain,-652,330)
    blend=add(nt,'MapRange',-460,455)
    link(nt,disturbed,blend.inputs[0])
    blend.inputs[1].default_value=1.16
    blend.inputs[2].default_value=1.72
    colour=mix((.003,.028,.113,1),(.66,.75,.9,1),blend.outputs[0],-202,430)
    angle=add(nt,'LayerWeight',-751,-78)
    angle.inputs['Blend'].default_value=.5
    haze=mathnode('POWER',angle.outputs['Facing'],3.4,-478,-40)
    limb=mathnode('POWER',angle.outputs['Facing'],20,-468,-290)
    colour=mix(colour,(.068,.225,.69,1),haze,27,306)
    colour=mix(colour,(.52,.86,1.56,1),limb,238,268)
    emit=add(nt,'Emission',460,264)
    link(nt,colour,emit.inputs['Color'])
    emit.inputs['Strength'].default_value=.94
    link(nt,emit.outputs[0],add(nt,'OutputMaterial',674,251).inputs[0])
    ob.data.materials.append(mat)
    return ob
globe=earth()
# target, normalized viewing direction, full frame width in metres, sun vector
cameras={
    'Xuntian': ((47,7.5,0),(0,-.13,1),34.2,(.55,.72,1)),
    'Entry': ((11.82,0,-.92),(.09,.255,-1),4.64,(.65,-.6,-.74)),
    'Mast': ((4.91,18.8,0),(1,.34,-.23),2.75,(.5,-.73,.62)),
    'Tip': ((25.65,18.74,0),(.036,-.20,1),12.25,(.44,.81,1)),
    'Windward': ((1.1,-12.75,.595),(1,.06,.54),7.36,(.94,-.36,.75)),
    'Orbit': ((-1,-1.1,0),(.42,-1.69,.89),80,(.68,-.17,.93)),
    'Detail': ((-4.2,.31,0),(.62,-.89,.66),30,(-.25,-.77,.91)),
    'Survey': ((-.68,-.31,0),(0,-.043,1),94,(-.91,-.47,.83)),
    'MTbay': ((0,15.98,.26),(-.21,-.15,1),7.36,(-.86,-.39,.81)),
    'WTbay': ((0,-15.81,.32),(.33,.09,1),7.65,(.74,.49,.86)),
    'Node': ((-.4,0,0),(.92,-.56,-.87),12,(.87,.28,-.52)),
    'Tianhe': ((-6.75,-.35,0),(.23,-1,.36),23.5,(.25,-.23,1)),
    'Wide': ((-.52,-.19,0),(.75,-1.26,.57),82,(-.57,-.79,.85)),
    'Wentian': ((.51,-12.37,.48),(.74,-.28,1),7.82,(-.34,.46,1)),
    'Mengtian': ((.43,11.98,.68),(.57,.42,1),8.15,(.85,-.25,1)),
    'Bridge': ((0,-19,0),(.2,-.48,1),15,(.6,.42,.95)),
    'Isolated': ((12,-1.4,0),(.023,-.82,1),137,(-.55,-.56,1)),
    'Shoulder': ((-6.7,-.1,1.55),(.88,-.72,.67),7.25,(.66,-.45,.457)),
    'Coupling': ((1.53,.42,-.31),(.03,.72,-1),4.42,(.28,.81,-.57)),
    'Solar': ((0,18.62,0),(.38,.57,1),14.6,(-.65,.24,.91)),
    'Root': ((-5.6,-3.05,0),(.38,-.39,1),8.5,(-.52,-.33,.72)),
    'Capture': ((9.966,0,.128),(-.295,-.182,.984),4.5,(-.97,-.46,.36)),
    'Shenzhou': ((9.786,0,0),(-1,-.31,.29),4.24,(-.87,-.23,.48)),
    'Dock': ((1.5,0,0),(1,-.39,.24),5.68,(.78,.53,.62)),
}
def select(name):
    centre,offset,span,direction=cameras[name]
    centre=Vector(centre)
    cam=bpy.data.objects.get('CAM · '+name)
    if cam is None:
        data=bpy.data.cameras.new(name)
        data.lens=48 if name=='Dock' else 127 if name=='Survey' else 53 if name in ('Orbit','Wide') else 84
        data.clip_start=.04
        data.clip_end=160000
        cam=bpy.data.objects.new('CAM · '+name,data)
        cam['sun_direction']=direction
        cam['show_earth']=name in ('Wide','Survey','Orbit','Bridge','Detail')
        editorial.objects.link(cam)
        cam.location=centre+Vector(offset).normalized()*(span*data.lens/36)
        cam.rotation_euler=(centre-cam.location).to_track_quat('-Z','Y').to_euler()
    scene.camera=cam
    sun.rotation_euler=(-Vector(direction)).to_track_quat('-Z','Y').to_euler()
    globe.hide_render=name not in ('Wide','Survey','Orbit','Bridge','Detail')
    globe.hide_viewport=True
    return cam
for name in (['Dock','Isolated','Capture','Shenzhou','Entry','Xuntian','Shoulder','Root'] if is_separated else ['Orbit','Wide','Detail','Survey','Node','Bridge','Tianhe','Shoulder','Solar','Root','Coupling','Wentian','Mengtian','MTbay','WTbay','Mast','Tip','Windward']):
    select(name)
select(shots[0])
bpy.context.view_layer.update()
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            space=area.spaces.active
            space.region_3d.view_distance=81 if is_separated else 53
            space.region_3d.view_rotation=scene.camera.matrix_world.to_quaternion()
            space.overlay.show_overlays=False
            space.shading.color_type='MATERIAL'
            space.clip_start=.025
            space.clip_end=160000
bpy.ops.object.select_all(action='DESELECT')
if is_separated: scene.name='天宫 · 六型独立展示'
scene['description']='天宫外观复原 / 星轨 v2.02 · '+scene.name
scene['credits']='Wenshuishi / StarOrbit · CC BY-NC 4.0. Cloud map: Solar System Scope / INOVE, CC BY 4.0 https://www.solarsystemscope.com/textures/ · illustrative cloud field.'
scene['units']='1 m per Blender unit. Appearance only. Docking geometry estimated from photographs.'
bpy.ops.file.pack_all()
bpy.context.view_layer.update()
scene.render.filepath='//星轨_渲染.png'
if width>=2000 and (is_flyby or is_separated):
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(target/('天宫_绕飞构型.blend' if is_flyby else '天宫_分离展示.blend')),compress=True)
for name in ([] if project_only else shots):
    select(name)
    scene.render.filepath=str(target/(name+'.png'))
    bpy.ops.render.render(write_still=True)
