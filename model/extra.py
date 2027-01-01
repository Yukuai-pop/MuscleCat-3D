"""Companion action poses. Run through actions.py with -- extra.
The clip player reads the inbound poses backwards for the return to rest.
"""
import json
s.camera=cam=obs['Front']
s.render.resolution_x=s.render.resolution_y=320
s.render.resolution_percentage=100
s.render.film_transparent=True
s.render.image_settings.file_format='PNG'
s.render.image_settings.color_mode='RGBA'
s.render.image_settings.color_depth='8'
s.render.use_persistent_data=True
s.render.use_stamp_filename=False
s.cycles.samples=5
s.cycles.use_animated_seed=False
s.cycles.use_denoising=True
s.cycles.adaptive_threshold=.047
s.cycles.device='CPU'
try:
    pref=b.context.preferences.addons['cycles'].preferences
    pref.compute_device_type='OPTIX'
    pref.refresh_devices()
    for d in pref.devices:d.use=d.type=='OPTIX'
    if any(d.use for d in pref.devices):s.cycles.device='GPU'
except (TypeError,RuntimeError):pass
for o in list(s.objects):
    if o.name.startswith('Ground'):o.hide_render=True
for c in b.data.collections:
    if c.name.startswith(('02 ','03 ')):c.hide_viewport=False
output=base.parent/'out'/'poses'
output.mkdir(exist_ok=True,parents=True)

def material(name,rgb,metal=0.):
    m=b.data.materials.new(name)
    m.diffuse_color=(*rgb,1.)
    m.use_nodes=True
    node=m.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value=m.diffuse_color
    node.inputs['Roughness'].default_value=.32
    node.inputs['Metallic'].default_value=metal
    return m
jade=material('Jade',(.02,.22,.15),.18)
orange=material('Mandarin',(.9,.27,.04),.25)
gold=material('Honey',(.97,.55,.13),.42)
cream=material('Porcelain',(.96,.86,.65))
steel=material('Steel',(.42,.45,.47),.85)
rubber=material('Rubber',(.04,.05,.07),.2)
red=material('Ribbon',(.79,.078,.04))
def group(name):
    ob=obs.new(name,None);s.collection.objects.link(ob);return ob
def part(parent,mat,xyz,dims,kind='box'):
    if kind=='box':b.ops.mesh.primitive_cube_add(size=1)
    elif kind=='ball':b.ops.mesh.primitive_uv_sphere_add(radius=.5)
    elif kind=='ring':b.ops.mesh.primitive_torus_add(major_radius=.42,minor_radius=.08)
    else:b.ops.mesh.primitive_cylinder_add(vertices=48,radius=.5,depth=1)
    o=b.context.object;o.parent=parent;o.location=xyz;o.scale=dims
    if kind=='axle':o.rotation_euler.y=pi/2
    o.data.materials.append(mat)
    if kind in ('ring','ball'):
        for p in o.data.polygons:p.use_smooth=True
    else:
        bev=o.modifiers.new('Soft edges','BEVEL');bev.width=.065;bev.segments=4
    return o

bar=group('Barbell')
part(bar,steel,(0,0,0),(.076,.076,3.4),'axle')
for d in (-1,1):
    for x,diam,width,mat in [(1.2,.22,.105,gold),(1.35,.65,.20,rubber),(1.49,.57,.08,jade),
                             (1.55,.52,.055,rubber),(1.59,.23,.055,orange)]:
        part(bar,mat,(d*x,0,0),(diam,diam,width),'axle')
bench=group('Incline bench')
part(bench,jade,(0,0,0),(1.13,3.47,.24))
part(bench,gold,(0,0,-.125),(1.05,3.31,.05))
for d in (-1,1):
    part(bench,rubber,(0,d*1.16,-.36),(.22,.19,.54))
    part(bench,steel,(0,d*1.16,-.63),(1.23,.23,.14))
bottle=group('Sports bottle')
for z,dia,height,mat in [(-.34,.37,.52,jade),(-.16,.38,.065,gold),(-.065,.33,.095,cream),(0,.145,.085,orange)]:
    part(bottle,mat,(0,0,z),(dia,dia,height),'tube')
giftbox=group('Gift box')
part(giftbox,red,(0,0,0),(.85,.63,.61))
part(giftbox,orange,(0,0,.26),(.9,.7,.15))
part(giftbox,gold,(0,0,.02),(.14,.71,.66))
for d in (-1,1):
    bow=part(giftbox,gold,(d*.14,0,.42),(.39,.22,.24),'ring')
    bow.rotation_euler=(pi/2,-d*.48,0)
bowl=group('Empty bowl')
part(bowl,red,(0,0,-.1),(.8,.8,.21),'tube')
part(bowl,cream,(0,0,.015),(.85,.85,.68),'ring')
part(bowl,rubber,(0,0,.009),(.65,.65,.012),'tube')
props=[bar,bench,bottle,giftbox,bowl]
def show(obj,pos,scale):
    obj.location=pos
    obj.scale=(max(.001,scale),)*3
    for child in obj.children:child.hide_render=scale<.015
def pose(clip,t):
    for p in pb:p.matrix_basis=Matrix.Identity(4)
    master.location=(0,0,0);master.rotation_euler=(0,0,0)
    for o in props:show(o,(0,0,0),0)
    idle(0,0)
    u=smooth(t);lift=smooth(t*1.9);dip=smooth((t-.32)/.68)
    smile=clip in ('success','pet','gift')
    low=clip in ('failed','quota_empty','sleep')
    benching=clip=='bench_press'
    lean={'pet':-12,'sleep':14,'thinking':-10,'waiting':7,'failed':11,'quota_empty':-7,'success':-6}.get(clip,0)
    nod={'pet':-8,'drink':-10,'sleep':16,'failed':13,'gift':5,'quota_empty':10,'thinking':-6,'waiting':-4}.get(clip,0)
    angle=9
    if clip=='squat':
        move('COG',0,29*dip,-49*dip)
        posebone('Pelvis',turn(-4*dip))
        posebone('Spine',turn(8*dip))
        posebone('Chest',turn(7*dip))
        nod=-9*dip
    elif benching:
        angle=9+53*lift
        master.rotation_euler.x=-1.42*lift
        master.location=(0,-1.86*lift,1.28*lift)
        show(bench,(0,0,.69),lift)
        bench.rotation_euler.x=.15*lift
        nod=13
    elif low or clip=='pet':
        move('COG',0,21*u,-(40 if clip=='sleep' else 23)*u)
        posebone('Chest',turn(4*u))
    posebone('Head',turn(nod*u,lean*u,(8 if clip=='waiting' else -4)*u))
    posebone('Neck',turn(0,lean*.25*u))
    for i in range(7):tail(i,1.8*u,(-4 if low else 3)*u,-54*lift if benching and i==0 else 4*u*sin(t*3-i*.36))
    gaze((.68 if clip in ('thinking','waiting') else -.28)*u,(-.75 if low else .58)*u,
         (.65 if smile else -.18)*u, u*(1 if clip in ('pet','sleep') else 1 if clip=='success' else .37 if low else .06))
    for side,d in [('L',1),('R',-1)]:
        posebone('Ear.'+side,turn(10*u if low else 2*u,d*(24 if low or clip=='pet' else -6)*u,0))
        posebone('EarTip.'+side,turn(-12*u if low else 2*u))
        start=[(46*d,-8,-57),(17*d,-16,-75),(-2*d,-9,-41)]
        end=None
        if benching:
            end=[(d*(70-53*dip),-31-52*dip,-25),(-d*(45-45*dip),-72,-10),(-d*4,-41,0)]
        elif clip=='squat':end=[(d*59,-42,-12),(-d*13,-55,52),(-d*9,-37,15)]
        elif clip=='success' or (clip=='waiting' and d==1):
            end=[(66*d,-37,2),(d*38,-46,56),(d*18,-19,36)]
        elif clip in ('gift','quota_empty'):end=[(36*d,-48,-46),(-d*48,-61,0),(-d*29,-29,9)]
        elif clip=='drink' and d==-1:end=[(-33,-55,-35),(40,-54,40),(26,-25,23)]
        elif clip=='thinking' and d==1:end=[(42,-52,-33),(-53,-54,29),(-26,-21,24)]
        elif clip=='pet':end=[(d*41,-37,-49),(-d*22,-56,-41),(-d*18,-28,-19)]
        if end:aimchain(side,[vecmix(a,z,smooth(t*3.2) if clip in ('squat','bench_press') else u) for a,z in zip(start,end)])
    rig.update_tag();eyes.update_tag();vl.update()
    palm=lambda side:rig.matrix_world@pb['Paw.'+side].head.lerp(pb['Paw.'+side].tail,.64)
    center=(palm('L')+palm('R'))/2
    if benching or clip=='squat':show(bar,center,smooth((t-.19)*6.5))
    if clip=='drink':
        bottle.rotation_euler=(-.16-.88*u,.95*u,0)
        show(bottle,palm('R')+Vector((.23*u,-.26,.39)),smooth(t*3))
    if clip=='gift':show(giftbox,center+Vector((0,-.17,.04)),smooth(t*2))
    bowl.rotation_euler.x=.46*u
    if clip=='quota_empty':show(bowl,center+Vector((0,-.17,.03)),smooth(t*2))
    a=radians(angle);cam.data.ortho_scale=4.6+.31*lift*benching
    cam.location=(11*sin(a),-11*cos(a),2.32+3.35*lift*benching)
    cam.rotation_euler=(Vector((0,0,1.9-.31*lift*benching))-cam.location).to_track_quat('-Z','Y').to_euler()

clips=dict(pet=14,success=19,thinking=19,waiting=18,failed=18,sleep=29,gift=24,quota_empty=22,drink=30,squat=36,bench_press=41)
for name,count in clips.items():
    if '--only' in args and name not in args:continue
    folder=output/name;folder.mkdir(exist_ok=True)
    order=[count]+list(range(1,count))
    if '--sample' in args:order=[count]
    for i in order:
        path=folder/('%03d.png'%(i-1))
        if path.exists() and '--resume' in args:continue
        pose(name,i/count)
        s.render.filepath=str(path);b.ops.render.render(write_still=True)
