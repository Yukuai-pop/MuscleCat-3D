"""Render genuine transparent poses and reversible transitions between loops."""
import bpy as b
import json, math, sys
from mathutils import Vector, Quaternion
from pathlib import Path

base=Path(__file__).resolve().parent
out=base.parent/'assets'
s=b.context.scene
mode=s['body_demo'].lower()
rig=next(o for o in s.objects if o.type=='ARMATURE')
eye=b.data.objects[s['eye_control']]
gaze=('Gaze X','Gaze Up','Dilation','Blink')
for col in b.data.collections:
    if col.name.startswith(('02 ','03 ')): col.hide_viewport=False
for obj in s.objects:
    if obj.name.startswith('Ground'): obj.hide_render=True
s.camera=cam=b.data.objects['Front']
cam.data.ortho_scale=4.6
s.render.resolution_x=s.render.resolution_y=320
s.render.resolution_percentage=100
s.render.film_transparent=True
# Omit machine-specific paths and timestamps from published frames.
s.render.use_stamp_filename=False
s.render.use_stamp_date=False
s.render.use_stamp_render_time=False
s.render.image_settings.file_format='PNG'
s.render.image_settings.color_mode='RGBA'
s.render.image_settings.color_depth='8'
s.render.use_persistent_data=True
s.cycles.samples=5
s.cycles.adaptive_threshold=.047
s.cycles.use_denoising=True
s.cycles.use_animated_seed=False
s.cycles.device='CPU'
p=b.context.preferences.addons['cycles'].preferences
try:
    p.compute_device_type='OPTIX';p.refresh_devices()
    for d in p.devices:d.use=d.type=='OPTIX'
    if any(d.use for d in p.devices):s.cycles.device='GPU'
except (TypeError,RuntimeError):pass

def render(name,num,angle):
    a=math.radians(angle)
    cam.location=(11*math.sin(a),-11*math.cos(a),2.32)
    cam.rotation_euler=(Vector((0,0,1.9))-cam.location).to_track_quat('-Z','Y').to_euler()
    dest=out/name/('%03d.png'%num)
    if dest.is_file() and '--resume' in sys.argv:return
    dest.parent.mkdir(parents=True,exist_ok=True)
    s.render.filepath=str(dest)
    b.ops.render.render(write_still=True)

def pose():
    return {'eyes':[eye[k] for k in gaze],'pose':{p.name:[list(p.location),list(p.rotation_quaternion),list(p.scale)] for p in rig.pose.bones}}

angles={'idle':{'idle':9},'walk':{'left':51,'right':-51},'curl':{'curl':12}}
s.frame_set(1)
anchor=base/'anchor.json'
if mode=='idle':anchor.write_text(json.dumps(pose()))
for clip,angle in angles[mode].items():
    for f in range(1,s.frame_end+1):
        s.frame_set(f)
        render(clip,f-1,angle)
if mode!='idle':
    s.frame_set(1)
    a=json.loads(anchor.read_text())
    z=pose()
    rig.animation_data.action=None
    eye.animation_data.action=None
    prop=b.data.objects.get('Grip • balance')
    for clip,angle in angles[mode].items():
        count=14 if clip=='right' else 11
        for i in range(count):
            t=(i+1)/(count+1)
            u=t*t*(3-2*t)
            for p in rig.pose.bones:
                v,q,w=a['pose'][p.name];V,Q,W=z['pose'][p.name]
                p.location=Vector(v).lerp(Vector(V),u)
                p.rotation_quaternion=Quaternion(q).slerp(Quaternion(Q),u)
                p.scale=Vector(w).lerp(Vector(W),u)
            for k,x,y in zip(gaze,a['eyes'],z['eyes']):eye[k]=x+(y-x)*u
            if prop:prop.scale=(max(.001,min(1,1.28*u)),)*3
            rig.update_tag();eye.update_tag();b.context.view_layer.update()
            render('to-'+clip,i,9+(angle-9)*u)
