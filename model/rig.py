# MuscleCat — native Blender 5.3 armature, body weights and surface-bound fur.
import bpy as b, numpy as np, math, sys, time
from mathutils import Vector, Quaternion, Matrix
from mathutils.bvhtree import BVHTree
from pathlib import Path
from math import pi, radians, sin, cos
t0=time.monotonic()
def log(*values):print('CAT',round(time.monotonic()-t0,1),*values,flush=True)
args=sys.argv[sys.argv.index('--')+1:]
folder=Path(__file__).resolve().parent
s=b.context.scene; vl=b.context.view_layer;obs=b.data.objects
assert Path(b.data.filepath).name=='MuscleCat-Eyes.blend'
def find(prefix):return next(o for o in s.objects if o.name.startswith(prefix))
def objside(prefix,side):return next(o for o in s.objects if o.name.startswith(prefix) and o.name.endswith('.'+side))
def real(p):return Vector((p[0]/200,p[1]/200,(815-p[2])/200))
def px(v):return tuple(round(y,3) for y in (v.x*200,v.y*200,815-v.z*200))
def transform_parent(o,par,bone=None):
    mat=o.matrix_world.copy()
    o.parent=par
    o.parent_type='BONE' if bone else 'OBJECT'
    if bone:o.parent_bone=bone
    o.matrix_world=mat
def smooth(t):t=np.clip(t,0,1);return t*t*(3-2*t)
def vdata(o):
    ar=np.empty((len(o.data.vertices),3),'f')
    o.data.vertices.foreach_get('co',ar.ravel());return ar
def data_px(o):a=vdata(o)*200;a[:,2]=815-a[:,2];return a.T
def activate(o):
    b.ops.object.select_all(action='DESELECT');o.select_set(True);vl.objects.active=o
s.frame_set(1)
for col in b.data.collections:
    if col.name.startswith(('02 ','03 ')):col.hide_viewport=False
vl.update()
rigcoll=b.data.collections.new('00  |  Ginger • Rig');s.collection.children.link(rigcoll)
arm=b.data.armatures.new('Ginger • Body Rig')
rig=obs.new('MuscleCat • Armature',arm);rigcoll.objects.link(rig)
rig.show_in_front=True;arm.display_type='OCTAHEDRAL';arm.show_names=False
master=find('Ginger • Master')
rig.parent=master
groups={k:arm.collections.new(k) for k in ['01 • Root + stance','02 • Spine + neck','03 • Forelimbs FK','04 • Legs IK','05 • Ears','06 • Tail','07 • Hind limbs']}
activate(rig)
b.ops.object.mode_set(mode='EDIT')
made={};gmap={}
def bone(name,a,z,parent=None,group=2,defm=True,connected=False,roll=(0,-1,0)):
    bb=arm.edit_bones.new(name);made[name]=bb
    bb.head=real(a);bb.tail=real(z);bb.use_deform=defm
    if parent:
        bb.parent=made[parent];bb.use_connect=connected
    if roll:bb.align_roll(Vector(roll))
    gmap[name]=group
    return name
bone('Root',(0,0,815),(0,0,749),group=1,defm=False)
bone('COG',(0,0,633),(0,0,592),'Root',1,False)
bone('Pelvis',(0,0,633),(0,0,580),'COG')
bone('Spine',(0,0,580),(0,-2,520),'Pelvis',connected=True)
bone('Chest',(0,-2,520),(0,0,434),'Spine',connected=True)
bone('Neck',(0,0,434),(0,0,400),'Chest',connected=True)
bone('Head',(0,0,400),(0,0,216),'Neck',connected=True)
for side,sg in [('L',1),('R',-1)]:
    def sym(a):return (sg*a[0],a[1],a[2])
    def limb(n,a,z,p,g,connected=True,roll=(0,-1,0)):
        return bone(n+'.'+side,sym(a),sym(z),p,g,True,connected,roll)
    ear=limb('Ear',(99,-5,183),(117,-3,111),'Head',5,False)
    limb('EarTip',(117,-3,111),(130,-5,56),ear,5)
    clav=limb('Clavicle',(0,0,439),(94,0,442),'Chest',3,False)
    upper=limb('UpperArm',(94,0,442),(140,-8,499),clav,3)
    fore=limb('Forearm',(140,-8,499),(157,-24,574),upper,3)
    paw=limb('Paw',(157,-24,574),(155,-33,615),fore,3)
    hip=(70,2,634);knee=(74,-25,707);ankle=(78,0,772);ball=(81,-56,797)
    thigh=limb('Thigh',hip,knee,'Pelvis',7,False,(sg,0,0))
    shin=limb('Shin',knee,ankle,thigh,7,True,(sg,0,0))
    foot=limb('Foot',ankle,ball,shin,7,True,(0,0,1))
    limb('Toe',ball,(81,-85,804),foot,7,True,(0,0,1))
    bone('Foot_IK.'+side,sym(ankle),sym(ball),'Root',4,False,False,(0,0,1))
    bone('Knee_Pole.'+side,sym((74,-198,707)),sym((74,-198,677)),'Root',4,False)
tailpath=[(0,82,663),(11,109,681),(56,141,702),(107,170,706),(165,195,686),(204,208,649),(212,211,621),(210,202,604),(207,194,592),(203,190,585)]
tids=[0,1,2,3,4,5,6,9];tailnames=[]
for i,(a,z) in enumerate(zip(tids,tids[1:])):
    tailnames.append(bone('Tail.%02d'%(i+1),tailpath[a],tailpath[z],'Pelvis' if not i else tailnames[-1],6,True,i>0,(1,0,0)))
b.ops.object.mode_set(mode='OBJECT')
pb=rig.pose.bones
for k,g in gmap.items():
    list(groups.values())[g-1].assign(arm.bones[k])
    c=arm.bones[k].color;c.palette='CUSTOM'
    c.custom.normal=({1:(.95,.62,.11),2:(.93,.49,.13),5:(.9,.52,.69),6:(.31,.79,.50)}.get(g,(.13,.67,.99) if k.endswith('.L') else (.98,.31,.25)))
    c.custom.select=(.99,.89,.41);c.custom.active=(1,1,.82)
    pb[k].rotation_mode='QUATERNION'
    if k!='Root':
        pb[k].lock_scale=(True,)*3
        if g!=4 and k!='COG':pb[k].lock_location=(True,)*3
    if k.startswith(('Shin.','Thigh.','Foot.','Knee_Pole.')):
        pb[k].lock_rotation=(True,)*3;pb[k].lock_rotation_w=True
vl.update()
for side in ['L','R']:
    shin=pb['Shin.'+side];thigh=pb['Thigh.'+side]
    ik=shin.constraints.new('IK');ik.name='Foot plant • '+side
    ik.target=rig;ik.subtarget='Foot_IK.'+side;ik.chain_count=2;ik.use_stretch=False;ik.iterations=96
    ik.pole_target=rig;ik.pole_subtarget='Knee_Pole.'+side
    shin.ik_stretch=0.;thigh.ik_stretch=0.
    # Calibrate the pole in the authored rest plane, without resetting bone rolls.
    axis=(shin.bone.tail_local-thigh.bone.head_local).normalized()
    rest=(thigh.bone.tail_local-thigh.bone.head_local)
    rest=(rest-axis*rest.dot(axis)).normalized()
    for j in range(4):
        vl.update()
        cur=thigh.tail-thigh.head;cur=(cur-axis*cur.dot(axis)).normalized()
        err=math.atan2(axis.dot(cur.cross(rest)),cur.dot(rest))
        if abs(err)<1.e-6:break
        ik.pole_angle=(ik.pole_angle+err+pi)%(2*pi)-pi
    vl.update()
    log('IK',side,round(ik.pole_angle,5),'knee',px(thigh.tail),'ankle',px(shin.tail),'basis',round(thigh.matrix.to_quaternion().rotation_difference(thigh.bone.matrix_local.to_quaternion()).angle,5))
    foot=pb['Foot.'+side];rot=foot.constraints.new('COPY_ROTATION');rot.target=rig;rot.subtarget='Foot_IK.'+side
    rot.name='Foot orientation';rot.target_space='POSE';rot.owner_space='POSE'
vl.update()
log('BONES',len(arm.bones))

# Flexible regions use dual-quaternion skinning. The face stays on its original pivot.
def rigid(o,bn):
    world=o.matrix_world.copy()
    o.parent=rig;o.parent_type='BONE';o.parent_bone=bn
    x=rig.matrix_world @ pb[bn].matrix @ Matrix.Translation((0,arm.bones[bn].length,0))
    o.matrix_parent_inverse=x.inverted()
    o.matrix_basis=world
    vl.update()
    assert np.allclose(np.array(world),np.array(o.matrix_world),atol=.00001),o.name
rigid(find('Head pivot'),'Head')
rigid(find('D03 '),'Forearm.L')
skins=[]
def bind(o,weights):
    arr=np.stack(list(weights.values())).astype(float);arr[arr<.00002]=0
    assert arr.shape[1]==len(o.data.vertices) and np.min(arr.sum(axis=0))>.99
    arr/=arr.sum(axis=0)[None,:]
    # Quantize homogeneous regions for compact vertex group writes.
    for bn,w in zip(weights,arr):
        assert bn in arm.bones
        vg=o.vertex_groups.new(name=bn)
        ids=np.where(w>.999999)[0];vg.add(ids.tolist(),1.,'REPLACE') if len(ids) else None
        for i in np.where((w>0)&(w<=.999999))[0]:vg.add([int(i)],float(w[i]),'REPLACE')
    o.parent=rig;o.parent_type='OBJECT';o.matrix_parent_inverse=Matrix.Identity(4);o.matrix_basis=Matrix.Identity(4)
    mod=o.modifiers.new('Ginger • volume skinning','ARMATURE')
    mod.object=rig;mod.use_deform_preserve_volume=True;mod.use_bone_envelopes=False
    o.add_rest_position_attribute=True
    if o.name.startswith(('C01 ','C02 ')):
        x0,y0,z0=data_px(o)
        influence=(smooth((z0-569)/50)*smooth((784-z0)/39)) if o.name.startswith('C01 ') else smooth((615-z0)/20)*smooth((z0-433)/33)
        g=o.vertex_groups.new(name='Flex • Corrective')
        for i in np.where(influence>0)[0]:g.add([int(i)],float(influence[i]),'REPLACE')
        smoothmod=o.modifiers.new('Ginger • relax joints','CORRECTIVE_SMOOTH')
        smoothmod.vertex_group=g.name;smoothmod.factor=.68;smoothmod.iterations=12;smoothmod.smooth_type='LENGTH_WEIGHTED'
        smoothmod.use_only_smooth=False;smoothmod.rest_source='ORCO'
    skins.append(o)
for side in ['L','R']:
    o=objside('A02 ',side)
    x,y,z=data_px(o)
    ear=smooth((193-z)/49);tip=smooth((135-z)/43)
    bind(o,{'Head':1-ear,'Ear.'+side:ear-tip,'EarTip.'+side:tip})
    o=objside('C02 ',side)
    x,y,z=data_px(o)
    # Gradual clavicle-to-shoulder transition, stiff cuff zone, short paw.
    d=z+.23*(np.abs(x)-103.)
    upper=smooth((d-426)/33)
    elbow=smooth((z+.28*(np.abs(x)-139.)-455)/80)
    wrist=smooth((z-560)/39)
    edge=smooth((np.abs(x)-65.)/28)
    upper=np.maximum(upper,elbow)
    bind(o,{'Chest':(1-upper)*(1-edge)*.63,'Clavicle.'+side:(1-upper)*(.37+.63*edge),'UpperArm.'+side:upper-elbow,'Forearm.'+side:elbow-wrist,'Paw.'+side:wrist})
o=find('C03 ');x,y,z=data_px(o)
pr=np.arange(len(x))//56/5.
tw={};left=np.ones(len(x));assert len(x)==46*56
for i,n in enumerate(tailnames[:-1]):
    k=tids[i+1];w=smooth((pr-k+.68)/1.36)
    tw[n]=left-w;left=w
tw[tailnames[-1]]=left;bind(o,tw)
o=find('C01 ');x,y,z=data_px(o)
neck=smooth((451.-z)/68.)
chest=smooth((559.-z)/83.)
spine=smooth((623.-z)/90.)
# Soft transition along the crotch saddle. Keep toe pads and contact zone planted.
hip=smooth((z-603.)/105.)*(.21+.79*smooth((np.abs(x)-5.)/51.))
hip=hip+(1.-hip)*smooth((z-696.)/39.)
knee=smooth((z-666.)/93.)
ankle=smooth((z-728.)/59.)
toe=smooth((-y-38.)/34.)*smooth((z-759.)/27.)
w={'Neck':neck,'Chest':chest-neck,'Spine':spine-chest,'Pelvis':1.-spine-hip}
for side,sg in [('L',1),('R',-1)]:
    sideamt=smooth((x*sg+13.)/26.)*hip
    w.update({'Thigh.'+side:sideamt*(1.-knee),'Shin.'+side:sideamt*knee*(1.-ankle),'Foot.'+side:sideamt*knee*ankle*(1.-toe),'Toe.'+side:sideamt*knee*ankle*toe})
bind(o,w)
for name in ['Tail base','Shoulder.L','Shoulder.R']:
    old=obs[name];assert len(old.children)==0
    obs.remove(old,do_unlink=True)
vl.update()
dg=b.context.evaluated_depsgraph_get()
for o in skins:
    e=o.evaluated_get(dg);delta=np.max(np.abs(vdata(e)-vdata(o)))
    log('SKIN',o.name,'max rest error',round(delta,6))
    assert delta<.0001

# Native surface deformation for Curves. Each polygon has an independent UV island;
# per-strand barycentric attachment avoids sliding through seams or across limb gaps.
def hairpos(o):
    d=o.data;pos=np.empty((len(d.points),3),'f');d.position_data.foreach_get('vector',pos.ravel());return pos
def hair_uv(o,hair):
    d=o.data;d.calc_loop_triangles()
    size=int(math.ceil(math.sqrt(len(d.polygons))))
    uv=np.empty((len(d.loops),2),'f')
    for p in d.polygons:
        k=p.index;n=p.loop_total
        cx,cy=(k%size+.5),(k//size+.5)
        for j in range(n):
            a=2*pi*j/n
            uv[p.loop_start+j]=((cx+.435*cos(a))/size,(cy+.435*sin(a))/size)
    layer=d.uv_layers.new(name='GroomAtlas')
    layer.uv.foreach_set('vector',uv.ravel());d.update();d.calc_loop_triangles()
    triangles=np.zeros((len(d.loop_triangles),3),np.int32);loops=triangles.copy()
    d.loop_triangles.foreach_get('vertices',triangles.ravel());d.loop_triangles.foreach_get('loops',loops.ravel())
    verts=vdata(o).astype(float)
    tree=BVHTree.FromPolygons(verts.tolist(),triangles.tolist(),all_triangles=True)
    roots=hairpos(hair)[::4]
    assert len(roots)==len(hair.data.curves)
    near=[tree.find_nearest(r) for r in roots.tolist()]
    points=np.array([list(val[0]) for val in near]);idx=np.array([val[2] for val in near],np.int32)
    a,c,e=verts[triangles[idx]].transpose(1,0,2)
    d1,d2,q=c-a,e-a,points-a
    def dot(x,y):return (x*y).sum(axis=1)
    i,j,k,m,n=dot(d1,d1),dot(d1,d2),dot(d2,d2),dot(d1,q),dot(d2,q)
    denom=np.maximum(i*k-j*j,1.e-25)
    cwt=(k*m-j*n)/denom;ewt=(i*n-j*m)/denom
    weight=np.stack((1.-cwt-ewt,cwt,ewt),axis=1)
    weight=np.clip(weight,2e-4,1.);weight/=weight.sum(axis=1)[:,None]
    coords=(uv[loops[idx]]*weight[:,:,None]).sum(axis=1)
    h=hair.data;h.surface=o;h.surface_uv_map=layer.name
    attr=h.attributes.get('surface_uv_coordinate') or h.attributes.new('surface_uv_coordinate','FLOAT2','CURVE')
    attr.data.foreach_set('vector',coords.astype('f').ravel())
    mod=hair.modifiers.new('Ginger • Attach to skin','NODES')
    mod.node_group=gn
    log('Attachment',o.name,len(roots),'max root depth',round(float(np.linalg.norm(roots-points,axis=1).max()),6))
gn=b.data.node_groups.new('MuscleCat • Follow deformed skin','GeometryNodeTree')
gn.interface.new_socket(name='Geometry',in_out='INPUT',socket_type='NodeSocketGeometry')
gn.interface.new_socket(name='Geometry',in_out='OUTPUT',socket_type='NodeSocketGeometry')
gi=gn.nodes.new('NodeGroupInput');gi.location=(-240,0)
defnode=gn.nodes.new('GeometryNodeDeformCurvesOnSurface')
go=gn.nodes.new('NodeGroupOutput');go.location=(240,0)
gn.links.new(gi.outputs[0],defnode.inputs[0]);gn.links.new(defnode.outputs[0],go.inputs[0])
coat=next(c for c in b.data.collections if c.name.startswith('E  |'))
defhairs=[h for h in coat.objects if h.parent in skins]
if 'bald' not in args:
    for h in defhairs:hair_uv(h.parent,h)
    coat.hide_viewport=False;vl.update()
    dg=b.context.evaluated_depsgraph_get()
    for h in defhairs:
        hh=h.evaluated_get(dg);base=hairpos(h);deformed=hairpos(hh)
        error=np.linalg.norm(base-deformed,axis=1).max()
        log('Groom rest drift',h.name,round(float(error),8))
        assert error<.0001
coat.hide_viewport=True

# Pose controllers: foot and knee targets stay in root space. Other chains are FK.
widgets=b.data.collections.new('04  |  Widgets (hidden)');s.collection.children.link(widgets)
widgets.hide_render=True
def widget(bn,lines):
    m=b.data.meshes.new('Widget.'+bn)
    pts=[];edges=[]
    for ln in lines:
        start=len(pts);pts.extend(ln)
        edges.extend([(i,i+1) for i in range(start,len(pts)-1)])
    m.from_pydata(pts,edges,[]);o=obs.new('WGT.'+bn,m);widgets.objects.link(o)
    o.hide_render=True;o.hide_select=True
    p=pb[bn];p.custom_shape=o;p.use_custom_shape_bone_size=False
    p.custom_shape_rotation_euler=p.bone.matrix_local.to_3x3().inverted().to_euler()
    if hasattr(p,'custom_shape_wire_width'):p.custom_shape_wire_width=2.5
def ring(rx,ry,z=0,y=0):
    return [(rx*sin(i*pi/32),y-ry*cos(i*pi/32),z) for i in range(65)]
widget('Root',[ring(1.04,.91),[(-.095,-.906,0),(0,-1.05,0),(.095,-.906,0)]])
widget('COG',[ring(.79,.72),[(-.823,0,0),(-.75,0,.075),(-.677,0,0),(-.75,0,-.075),(-.823,0,0)],[(.823,0,0),(.75,0,.075),(.677,0,0),(.75,0,-.075),(.823,0,0)]])
for side in ['L','R']:
    widget('Foot_IK.'+side,[ring(.313,.462,-.19,-.061),[(-.1,-.497,-.19),(0,-.593,-.19),(.1,-.497,-.19)]])
    widget('Knee_Pole.'+side,[[(0,0,.095),(.09,0,0),(0,0,-.095),(-.09,0,0),(0,0,.095)],[(0,0,.095),(0,-.06,0),(0,0,-.095),(0,.06,0),(0,0,.095)]])
widgets.hide_viewport=True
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
def gesture(frame,wave=0,swing=0,dip=0,lean=0,breath=0,tail=0,twitch=0,turnhead=0,prep=0):
    for p in pb:p.matrix_basis=Matrix.Identity(4)
    pb['COG'].location=pb['COG'].bone.matrix_local.to_3x3().inverted()@Vector((-.064*lean,.092*dip,(-.141*dip-.018*prep+.012*breath)))
    posebone('Pelvis',turn(-3*dip,1.4*lean,2*lean))
    posebone('Spine',turn(5.5*dip+.75*breath,-2*lean,1.8*wave))
    posebone('Chest',turn(6*dip-2*wave-.95*breath,-1.7*lean,-4.5*wave))
    posebone('Neck',turn(-3*dip+.8*prep,1.8*lean,turnhead*3))
    posebone('Head',turn(-4.4*dip-2.1*wave+.8*breath,-5.8*wave-1.1*lean+1.7*twitch,turnhead*8))
    for side,sg in [('L',1),('R',-1)]:
        l=1 if side=='L' else 0
        posebone('Ear.'+side,turn(3*breath+6*prep,sg*(3.8*wave+9*dip+(11 if l else 2)*twitch),-7*sg*twitch))
        posebone('EarTip.'+side,turn(-6*twitch,-sg*(6*twitch+4*dip)))
        posebone('Clavicle.'+side,turn(0,sg*(-4*dip-5*wave*l),-sg*(7*dip+2*wave*l)))
        a=(46*sg,-8,-57);f=(17*sg,-16,-75);hand=(-2*sg,-9,-41)
        if l:
            out=vecmix(a,(65,-46,-5),wave)
            bend=vecmix(f,(40+15*swing,-54,43-6*swing),wave)
            fingers=vecmix(hand,(19+19*swing,-21,32),wave)
        else:
            out=vecmix(a,(-54,-11,-49),wave)
            bend=vecmix(f,(-31,-8,-71),wave)
            fingers=vecmix(hand,(-8,-9,-42),wave)
        out=vecmix(out,(42*sg,-57,-28),dip)
        bend=vecmix(bend,(6*sg,-74,17),dip)
        fingers=vecmix(fingers,(-6*sg,-40,3),dip)
        aimchain(side,[out,bend,fingers])
    for i,name in enumerate(tailnames):
        sway=tail*(1.-i*.075)
        posebone(name,turn(2.6*dip+1.7*wave+(i/6)*sway,-1.65*wave-2.9*dip+1.4*sway,(4.1-i*.27)*sway))
    for p in pb:
        if p.name=='COG':p.keyframe_insert('location',frame=frame,group=p.name)
        elif gmap[p.name] in (2,3,5,6):p.keyframe_insert('rotation_quaternion',frame=frame,group=p.name)
s.frame_start=1;s.frame_end=96;s.render.fps=30
for row in [
# frame / raised paw / swing / squat / weight / breath / tail / ear / gaze / anticipation
(1,0,0,0,0,0,0,0,0,0),
(8,0,0,0,.22,-.2,.2,0,.05,1),
(14,.32,0,0,.59,.15,.46,.32,.28,.35),
(19,.8,.4,0,.88,.56,.69,.85,.7,0),
(23,1,1,0,1,.81,.76,.24,.89,0),
(29,1,-1,0,.98,.98,.72,-.06,.82,0),
(35,1,.87,0,.93,.76,.59,.19,.58,0),
(41,.98,-.83,0,.79,.5,.32,.03,.18,0),
(46,.84,.15,0,.59,.06,.12,0,-.09,0),
(51,.46,.18,0,.28,-.18,-.08,0,-.15,.15),
(56,.02,0,0,.04,-.06,-.33,0,-.11,.41),
(60,0,0,0,0,.22,-.47,.21,-.08,0),
(66,0,0,.39,0,.11,-.68,0,0,0),
(73,0,0,1,0,-.12,-.81,-.14,0,0),
(77,0,0,.97,0,-.02,-.68,.01,0,0),
(84,0,0,.26,0,.44,-.44,.54,0,0),
(89,0,0,0,0,.8,-.19,-.08,0,0),
(96,0,0,0,0,0,0,0,0,0)
]:gesture(*row)
act=rig.animation_data.action;act.name='Ginger • Wave and squat';act.use_fake_user=True
s.frame_set(1)
for m in list(s.timeline_markers):s.timeline_markers.remove(m)
for nm,fr in [('Rest',1),('Raise',14),('Wave',23),('Blink',40),('Settle',56),('Squat',73),('Return',89)]:s.timeline_markers.new(nm,frame=fr)
s.camera=obs['Front'];s.render.resolution_x=s.render.resolution_y=1080
s.render.filepath='//Render/Ginger_'
s['stage']='Armature • FK arms, ears and tail • IK legs • Blink and gaze'
s['default_pose']='Frame 1 and 96 are neutral'

for c in b.data.collections:
    if c.name.startswith(('02 ','03 ')):c.hide_viewport=True
for e in [master,find('Head pivot'),find('Eye controls')]:
    e.empty_display_size=.004
guide=b.data.texts.new("使用说明 | Rig guide")
guide.write("小橘猫  /  全身骨骼 v1\n======================\n\n文件用 Blender 5.3.1 制作。打开后在姿态模式按空格播放，时间轴 1 至 96 帧，30 帧每秒。\n第 1 帧和第 96 帧都是原始站姿。第 23 帧抬左爪，第 40 帧眨眼，第 73 帧下蹲。\n视口中默认隐藏高密度绒毛和透明反光层，按 F12 查看完整渲染。\n可用视口右上方的叠加层菜单显示或隐藏骨骼。\n\n主要控制\n--------\nRoot         地面大圈。移动或旋转整只猫，连同双脚和膝盖目标。\nCOG          腰部圈。沿 Z 轴移动来控制下蹲。保留膝盖向前弯曲的余量。\nPelvis       调整髋部方向。Spine、Chest、Neck、Head 分别调整腰背、胸口、脖子和头。\nFoot_IK.L/R  用 G 移动脚部目标，用 R 旋转脚掌。Knee_Pole.L/R 控制膝盖朝向。\nToe.L/R      转动脚趾。脚部和小腿的主要姿势由脚底目标解算。\nClavicle     肩带。UpperArm、Forearm、Paw 依次控制上臂、肘部和前爪，使用 R 旋转。\nEar / EarTip 左右耳朵可分别调整。Tail.01 到 Tail.07 从尾根延伸到尾尖。\nEye controls • Gaze   自定义属性保留眼神第二版的视线、瞳孔和眨眼动画。\n\n.L 和 .R 分别代表角色自己的左、右。绿色护腕在左前臂。\n骨骼分成 7 组，支持从骨架属性中单独显示或隐藏。动作和眼神有各自的关键帧。\n新建动作时建议先另存一份。身体演示动作名为 Ginger • Wave and squat，保留了假用户标记。\n\n毛发和网格\n----------\n耳朵、双前肢、腹部与双后腿、尾巴共 6 张网格使用保体积蒙皮，带 GroomAtlas 的 UV 用于短绒跟随。\n头部、面部和发带跟随头骨，护腕随左前臂刚性移动。不要随意删改毛发所用 UV 和曲面拓扑。\n保持初版独立。当前模型用于 Blender 动画制作，尚未接入桌面宠物。\n")
activate(rig)
b.ops.object.mode_set(mode='POSE')
b.ops.pose.select_all(action='DESELECT')
for ar in b.context.screen.areas:
    if ar.type=='VIEW_3D':
        z=ar.spaces.active;z.overlay.show_overlays=True
        z.overlay.show_floor=False;z.overlay.show_axis_x=False;z.overlay.show_axis_y=False
        z.overlay.show_relationship_lines=False;z.overlay.show_extras=False;z.overlay.show_cursor=False
        z.overlay.show_bones=True;z.overlay.show_text=True
        z.region_3d.view_rotation=Quaternion((0,0,1),radians(16)) @ Quaternion((1,0,0),radians(83))
        z.region_3d.view_distance=6.8;z.region_3d.view_location=(0,0,1.93)
s.frame_set(1);vl.update()
if 'save' in args:
    b.context.preferences.filepaths.save_version=0
    out=folder/(args[0]+'.blend')
    b.ops.wm.save_as_mainfile(filepath=str(out),compress=True)
    log('Saved',out.name)

if 'test' in args:
    prefs=b.context.preferences.addons['cycles'].preferences;prefs.compute_device_type='OPTIX';prefs.refresh_devices()
    for d in prefs.devices:d.use=d.type=='OPTIX'
    s.cycles.device='GPU';s.cycles.samples=5;s.render.use_persistent_data=True
    s.render.resolution_x=s.render.resolution_y=690
    for v,f in [('Front',29),('Front',23),('Profile',73),('Hero',73)]:
        s.frame_set(f);s.camera=obs[v]
        s.render.filepath=str(folder/(args[0]+'-'+v+str(f)+'.png'))
        b.ops.render.render(write_still=True)
        log('Pose',v,f,px(pb['Paw.L'].tail))
