import bpy as b, sys, math, numpy as np
from pathlib import Path
from math import cos,sin,pi,exp,radians,sqrt
from mathutils import Matrix,Vector,Quaternion
base=Path(__file__).resolve().parent
args=sys.argv[sys.argv.index('--')+1:]
mode='idle' if args[0]=='extra' else args[0];title=mode.capitalize()
s=b.context.scene;vl=b.context.view_layer;obs=b.data.objects
rig=next(o for o in s.objects if o.type=='ARMATURE')
assert Path(b.data.filepath).name=='MuscleCat-Rig.blend'
pb=rig.pose.bones;arm=rig.data
master=rig.parent;eyes=obs[s['eye_control']]
for o in (rig,eyes):
    o.animation_data.action.use_fake_user=True
    o.animation_data.action=None
s.timeline_markers.clear()
for c in b.data.collections:
    if c.name.startswith('03 '):c.hide_viewport=False
s.camera=obs['Front'];vl.update()
for p in pb:p.matrix_basis=Matrix.Identity(4)
N={'idle':96,'walk':32,'curl':72}[mode]
s.frame_start=1;s.frame_end=N;s.render.fps=30;s.render.fps_base=1
s.name='MuscleCat • '+title
s['stage']='Motion • '+title
s['period']=N
s.render.filepath='//Render/'+title+'-'
s.render.resolution_x=s.render.resolution_y=1080
twopi=2*pi
# Global rest-axis rotations converted to local pose channels.
def turn(a,b=0,c=0):
    return Quaternion((0,0,1),radians(c)) @ Quaternion((0,1,0),radians(b)) @ Quaternion((1,0,0),radians(a))
def posebone(bn,q):
    p=pb[bn];r=p.bone.matrix_local.to_quaternion()
    local=r.inverted() @ q @ r
    if local.w<0:local.negate()
    p.rotation_quaternion=local.normalized()
def aimchain(side,directions):
    prev=Quaternion()
    for bn,vec in zip(['UpperArm.','Forearm.','Paw.'],directions):
        name=bn+side;bo=arm.bones[name]
        v=(bo.tail_local-bo.head_local).normalized()
        nextdir=Vector(vec).normalized()
        q=(prev@v).rotation_difference(nextdir)
        local=prev.inverted() @ q @ prev
        posebone(name,local)
        prev=q@prev
def vecmix(a,b,t):
    return tuple((Vector(a)*(1-t)+Vector(b)*t))

def move(bn,x,y,z):
    p=pb[bn];p.location=p.bone.matrix_local.to_3x3().inverted()@(Vector((x,y,z))/200)
def smooth(x):
    x=min(1.,max(0.,x));return x*x*(3.-2.*x)
def ramp(f,a,z):return smooth((f-a)/(z-a))
def bump(f,a,c,z):return ramp(f,a,c)-ramp(f,c,z)
def bell(f,x,w):return exp(-((f-x)/w)**2)
def gaze(x,z,pupil,blink):
    for k,val in zip(('Gaze X','Gaze Up','Dilation','Blink'),(x,z,pupil,blink)):
        eyes[k]=float(val)
def key(f):
    for p in pb:
        if p.name.startswith(('Thigh.','Shin.','Foot.','Knee_Pole.')) or p.name=='Root':continue
        if p.name=='COG' or p.name.startswith('Foot_IK.'):
            p.keyframe_insert('location',frame=f,group=p.name)
        if p.name!='COG':p.keyframe_insert('rotation_quaternion',frame=f,group=p.name)
        if p.name=='Chest':p.keyframe_insert('scale',frame=f,group=p.name)
    for name in ('Gaze X','Gaze Up','Dilation','Blink'):
        eyes.keyframe_insert(data_path='["'+name+'"]',frame=f,group='Gaze • '+title)
def chest(magnitude):
    pb['Chest'].scale=(1.+.014*magnitude,1.+.021*magnitude,1.+.024*magnitude)
def tail(i,x,y,z):
    posebone('Tail.%02d'%(i+1),turn(x,y,z))
def idle(t,f):
    phase=twopi*t
    lift=sin(phase-.83)+.135*sin(2*phase-1.10)
    scan=ramp(f,12,26)-ramp(f,43,57)
    settle=ramp(f,52,67)-ramp(f,74,93)
    tilt=scan-.44*settle
    ear1=bump(f,18,21,27)-.3*bump(f,26,28,35)
    ear2=bump(f,64,68,74)-.32*bump(f,73,76,82)
    move('COG',6.8*sin(phase-.6),1.9*sin(phase+.3),-1.8+1.8*lift)
    posebone('Pelvis',turn(-.75*lift,-.79*sin(phase),-.9*tilt))
    posebone('Spine',turn(-.7*lift,.83*sin(phase-.62),1.52*tilt))
    posebone('Chest',turn(-.8*lift,.96*sin(phase-.96),2.18*tilt))
    chest(lift)
    posebone('Neck',turn(.8*lift,-1.6*tilt,1.8*tilt))
    posebone('Head',turn(.76*sin(phase-1.83)-3.3*scan+2.5*settle,-5.4*scan+1.8*settle+.81*sin(phase),6.2*tilt))
    for tag,d in [('L',1),('R',-1)]:
        alert=ear1 if d>0 else ear2
        k=sin(phase-1.08+d*.45)
        posebone('Ear.'+tag,turn(2.8*k+11*alert,d*(14.5*alert+2.8*k-2*scan),d*(3*scan-12*alert)))
        posebone('EarTip.'+tag,turn(-7*alert,d*(8*alert-2*k)))
        posebone('Clavicle.'+tag,turn(0,-d*1.5*lift,-d*.74*scan))
        posebone('UpperArm.'+tag,turn(-1.65*k,-d*(1.46+.83*lift),.6*k))
        posebone('Forearm.'+tag,turn(-2.4-1.8*k,-d*.86*lift))
        posebone('Paw.'+tag,turn(.88*k,d*1.42*k))
    for i in range(7):
        a=phase-.36*i
        tail(i,2.35*sin(a+.63),-1.7*sin(a-.5)-.55*scan,4.6*sin(a+.42)+.9*sin(2*a))
    x=.66*(ramp(f,10,14)-ramp(f,40,45))-.37*(ramp(f,50,54)-ramp(f,75,81))
    up=.42*(ramp(f,11,15)-ramp(f,42,47))-.33*(ramp(f,49,54)-ramp(f,74,81))
    gaze(x,up,.62*scan-.16*settle+.15*lift,ramp(f,40,43)-ramp(f,44,49)+.08*bump(f,69,74,79))
STRIDE=156.
CONTACT=.5625
def step(u):
    # Stance moves back at exactly the speed of the optional travel track.
    half=STRIDE*CONTACT*.5
    if u<=CONTACT:
        return STRIDE*u-half,0.,0.,0.
    v=(u-CONTACT)/(1.-CONTACT)
    y=half*cos(pi*v)+STRIDE*(1-CONTACT)*sin(twopi*v)/twopi
    rise=29.*sin(pi*v)**1.52*(1+.09*cos(pi*v))
    pitch=(10.6*sin(2*pi*v)+2.05*sin(pi*v))*sin(pi*v)**.61
    return y,rise,pitch,4.2*sin(pi*v)**2
def walk(t,f):
    a=twopi*t;beat=2*a-.46
    sway=sin(a-.24);bob=-cos(beat)
    move('COG',17.2*sway,-2.65*cos(beat-.63),-5.7+4.55*bob)
    posebone('Pelvis',turn(1.4+.69*sin(beat),2.18*sway,-5.85*cos(a-.17)))
    posebone('Spine',turn(1.72+.78*cos(beat-.28),-2.35*sway,5.1*cos(a-.11)))
    posebone('Chest',turn(1.27-.61*bob,-1.07*sin(a-.55),6.42*cos(a-.22)))
    posebone('Neck',turn(-1.25+.81*sin(beat-.7),.69*sway,-2.*cos(a-.3)))
    posebone('Head',turn(-4.28+1.77*cos(beat-.86),1.64*sin(a-.91),-3.13*cos(a-.57)))
    for tag,d in [('L',1),('R',-1)]:
        u=(t+(0 if d==1 else .5))%1.
        y,rise,pitch,out=step(u)
        move('Foot_IK.'+tag,d*out,y,rise)
        posebone('Foot_IK.'+tag,turn(pitch,0,d*1.9*rise/29))
        posebone('Toe.'+tag,turn(-.28*pitch))
        follow=cos(a-.17)*d
        posebone('Clavicle.'+tag,turn(0,-d*(.8+1.25*bob),3.55*cos(a-.35)))
        posebone('UpperArm.'+tag,turn(20.6*follow-3.6,-d*(2.+1.13*bob),0))
        posebone('Forearm.'+tag,turn(-7.2+6.7*cos(a-.48)*d,-d*1.4))
        posebone('Paw.'+tag,turn(-2.4+5.4*cos(a-.90)*d,d*1.5))
        posebone('Ear.'+tag,turn(3.65*sin(beat-.49),d*(2.43*bob+1.89*sway)))
        posebone('EarTip.'+tag,turn(3.25*cos(beat-.37),-d*2.8*sin(beat-.89)))
    for i in range(7):
        p=a-i*.38
        tail(i,1.87*sin(2*p-.51)+1.26*cos(p),-1.32+1.52*cos(p),4.1*sin(p-.95))
    gaze(.095*sin(a),.081*sin(beat-.49),.2+.12*bob,.076*(1.-bob)*.5)
# Turned metal and rubber dumbbell, mounted on a live palm constraint.
if mode=='curl':
    col=b.data.collections.new('05  |  Dumbbell');s.collection.children.link(col)
    def part(n,data):
        o=obs.new(n,data);col.objects.link(o);return o
    prop=part('Grip • balance',None);prop.empty_display_size=.06
    prop.rotation_mode='QUATERNION'
    cn=prop.constraints.new('COPY_LOCATION');cn.name='Right palm anchor'
    cn.target=rig;cn.subtarget='Paw.R';cn.head_tail=.58;cn.target_space='WORLD';cn.owner_space='WORLD'
    def mat(n,c,metal,rough):
        m=b.data.materials.new(n)
        m.use_nodes=True;m.diffuse_color=(*c,1)
        a=m.node_tree.nodes.get('Principled BSDF')
        a.inputs['Base Color'].default_value=m.diffuse_color
        a.inputs['Metallic'].default_value=metal;a.inputs['Roughness'].default_value=rough
        return m
    iron=mat('Graphite • rubber grip',(.045,.048,.059),.33,.36)
    rim=mat('Edge • satin pewter',(.137,.151,.159),.8,.265)
    steel=mat('Steel • handle',(.365,.42,.45),.87,.235)
    brass=mat('Accent • copper',(.78,.356,.093),.64,.26)
    inset=mat('Badge • deep green',(.015,.083,.054),.23,.31)
    def shape(name,verts,faces,m):
        me=b.data.meshes.new(name)
        me.from_pydata([tuple(vv/200 for vv in v) for v in verts],[],faces);me.update()
        ob=part(name,me);ob.parent=prop;me.materials.append(m)
        colors=me.color_attributes.new('Base','FLOAT_COLOR','POINT')
        colors.data.foreach_set('color',np.tile(np.asarray(m.diffuse_color,'f'),len(verts)))
        me.color_attributes.active_color=me.color_attributes['Base']
        me.polygons.foreach_set('use_smooth',np.ones(len(me.polygons),dtype=bool))
        return ob
    def lathe(name,start,end,r,bevel,m):
        start,end=sorted([start,end])
        n=72;profile=[]
        for q in range(6):
            a=q*pi/10.
            profile.append((start+bevel*(1-cos(a)),r-bevel*(1-sin(a))))
        profile.extend([(end+start-x,k) for x,k in reversed(profile.copy())])
        pts=[(x,k*cos(t*twopi/n),k*sin(t*twopi/n)) for x,k in profile for t in range(n)]
        ii=(len(profile)-1)*n
        fs=[(i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j) for i in range(len(profile)-1) for j in range(n)]
        fs.extend([tuple(reversed(range(n))),tuple(range(ii,ii+n))])
        ob=shape(name,pts,fs,m)
        for p in ob.data.polygons[-2:]:p.use_smooth=False
        return ob
    lathe('Bar.Grip',-55,55,9.6,1.7,steel)
    for d in (-1,1):
        lathe('Sleeve.'+str(d),d*36,d*48,13.,1.4,rim)
        lathe('Trim.'+str(d),d*39,d*41.25,13.75,.7,brass)
        lathe('Plate.'+str(d),d*44,d*83,44.,4.7,iron)
        lathe('Inlay.'+str(d),d*52,d*55.3,44.48,.82,rim)
        lathe('Band.'+str(d),d*70.5,d*73,44.42,.81,rim)
        lathe('Bezel.'+str(d),d*82,d*85.6,34.7,1.5,rim)
        lathe('Gold bevel.'+str(d),d*85,d*86.5,29.8,.65,brass)
        lathe('Medallion.'+str(d),d*86,d*87.3,27.9,.58,inset)
        for j,(cy,cz,ry,rz) in enumerate([(0,-5,10.,7.85),(-12,2,3.7,4.9),(-4.55,9,3.7,5.1),(4.55,9,3.7,5.1),(12,2,3.7,4.9)]):
            n=24
            vs=[(d*87.15+sin(q)*1.8,cy+ry*cos(q)*cos(2*pi*t/n),cz+rz*cos(q)*sin(2*pi*t/n)) for q in np.linspace(-1.55,1.55,11) for t in range(n)]
            fs=[(i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j) for i in range(10) for j in range(n)]
            fs.extend([tuple(reversed(range(n))),tuple(range(10*n,11*n))])
            shape('Paw engraving '+str(d)+' / '+str(j),vs,fs,brass)
def curl(t,f):
    a=twopi*t
    load=bump(f,0,6,15)
    up=.94*ramp(f,5,29)+.06*ramp(f,25,34)-ramp(f,38,68)
    lift=ramp(f,3,25)-ramp(f,41,70)
    force=bump(f,5,14,34)+.38*bump(f,47,59,68)
    watch=ramp(f,4,16)-ramp(f,37,55)
    press=sin(a*6)*bump(f,22,32,44)
    move('COG',5.+7.*lift,4.+4.2*up,-1.5-8.8*load+1.4*up-3.6*bump(f,56,64,72))
    posebone('Pelvis',turn(-1.8*load,.83*lift,-.94*lift))
    posebone('Spine',turn(1.9*load-1.7*up,1.6*lift,-1.45*lift))
    posebone('Chest',turn(1.5-3.2*up+1.6*force,-1.6*lift,1.85*up))
    chest(.48*sin(a-.19)-.37*up)
    posebone('Neck',turn(1.6*force+1.5*watch,1.6*lift,-1.2*watch))
    posebone('Head',turn(1.2+2.1*watch-3.6*up+1.1*load,2.5*up-.95*force,-4.4*watch))
    posebone('Clavicle.R',turn(0,1.5+2.4*lift,1.6*up))
    upper=vecmix((-57,-37,-34),(-56,-50,-32),lift)
    # Forearm rotates in an arc; wrist remains aligned with the load.
    phase=radians(-51.+77.*up+.82*press)
    bend=(-32+7*up,-68*cos(phase),68*sin(phase))
    hand=(-12+6*up,-40*cos(phase-.07),40*sin(phase-.07))
    aimchain('R',[upper,bend,hand])
    posebone('Clavicle.L',turn(0,-2.5-.72*lift,-4.2))
    aimchain('L',[(63,-3,-42),(-6,-41,-66),(-20,-21,-28)])
    prop.rotation_quaternion=turn(-4+5*lift,6.1-4*up+.51*press,-20.2-2.8*lift)
    prop.keyframe_insert('rotation_quaternion',frame=f+1,group='Balance')
    for tag,d in [('L',1),('R',-1)]:
        twitch=bump(f,47,50,56)*(1 if d==1 else .35)
        posebone('Ear.'+tag,turn(5.6*force+4*twitch,d*(3.7*force+10*twitch+2*up),d*5*lift))
        posebone('EarTip.'+tag,turn(-2.6*force-3*twitch,d*3*force))
    for i in range(7):
        k=a-.29*i
        tail(i,1.85*sin(k-.16)+1*lift,-1.96*lift+1.13*cos(k),3.4*sin(k+.44)+2*force)
    blink=ramp(f,33,36)-ramp(f,37,41)
    gaze(-.79*(ramp(f,3,9)-ramp(f,34,41)),-.65*watch+.35*up,.45*up-.55*force,blink+(1-blink)*(.25*force+.045*up))
if args[0]=='extra':
    import runpy
    runpy.run_path(str(base/'extra.py'), init_globals=globals())
else:
    for i in range(N+1):
        t=i/N
        for p in pb:p.matrix_basis=Matrix.Identity(4)
        globals()[mode](t,i)
        key(i+1)
    for ob,tag in [(rig,'Body'),(eyes,'Eyes')]:
        act=ob.animation_data.action
        act.name=title+' • '+tag;act.use_fake_user=True
        for layer in act.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for fc in bag.fcurves:
                        for pt in fc.keyframe_points:pt.interpolation='LINEAR'
                        fc.modifiers.new('CYCLES')
    if mode=='walk':
        master.animation_data_create()
        for fr,dist in [(1,0.),(N+1,-STRIDE/200)]:
            master.location.y=dist
            master.keyframe_insert(data_path='location',index=1,frame=fr)
        a=master.animation_data.action;a.name='Walk • forward travel';a.use_fake_user=True
        for fc in a.layers[0].strips[0].channelbags[0].fcurves:
            for pt in fc.keyframe_points:pt.interpolation='LINEAR'
            fc.extrapolation='LINEAR'
        master.animation_data.action=None;master.location.y=0.
        master['Travel']=0.
        master.id_properties_ui('Travel').update(min=0.,max=1.,default=0.,description='0 原地循环，1 前进一个步幅')
        d=master.driver_add('location',1).driver;d.type='SCRIPTED';d.expression='-travel*(frame-1)*0.024375'
        var=d.variables.new();var.type='SINGLE_PROP';var.name='travel';var.targets[0].id=master;var.targets[0].data_path='["Travel"]'
    for m,fr in {'idle':[('Breathe',1),('Left ear',22),('Blink',44),('Right ear',69)],'walk':[('Left contact',1),('Pass',9),('Right contact',17),('Pass',25)],'curl':[('Set',1),('Pull',14),('Hold',33),('Lower',46),('Settle',65)]}[mode]:
        s.timeline_markers.new(m,frame=fr)
    s.frame_set(1);vl.update()
    for c in b.data.collections:
        if c.name.startswith('03 '):c.hide_viewport=True
    s['motion_info']='30 fps • frames 1 to %d • loop closure at %d'%(N,N+1)
    s['body_demo']=title
    s['default_pose']='Use MuscleCat-Rig.blend for the neutral pose'
    for ar in b.context.screen.areas:
        if ar.type=='VIEW_3D':
            z=ar.spaces.active
            z.overlay.show_overlays=False
            z.region_3d.view_rotation=Quaternion((0,0,1),radians({'idle':12,'walk':52,'curl':12}[mode]))@Quaternion((1,0,0),radians(85))
            z.region_3d.view_distance=6.4
    for text in list(b.data.texts):
        if 'Rig guide' in text.name:text.clear();text.write('MuscleCat • '+title+'\n本动作按 30 帧每秒循环。空格播放，Shift + Alt + Z 可切换显示叠加层。F12 查看毛发渲染。\n'.replace('Shift + Alt + Z 可切换显示叠加层。','点击右上角叠加层图标可显示骨骼。')+'身体和眼神分别使用独立动作。原始挥爪和下蹲保留在MuscleCat-Rig.blend 中。\n'+('走路默认原地循环。将 Ginger • Master 的自定义属性 Travel 改为 1 即可让前进轨道生效。\n' if mode=='walk' else ''))
    b.context.preferences.filepaths.save_version=0
    b.ops.wm.save_as_mainfile(filepath=str(base/('MuscleCat-'+title+'.blend')),compress=True)
    print('Saved',title,N,'frames',rig.animation_data.action.name,eyes.animation_data.action.name)
