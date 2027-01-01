# Blender 5.3 — replace only the eyes in the existing MuscleCat.blend, saving a new file.
import bpy as B, numpy as N, bmesh, os, sys, time
from math import sin,cos,pi,sqrt,exp,radians
from mathutils import Vector
from pathlib import Path
HERE=Path(__file__).resolve().parent
args=sys.argv[sys.argv.index('--')+1:]
VERSION=args[0]
scene=B.context.scene
face=next(c for c in B.data.collections if 'Eyes + expression' in c.name)
neck=B.data.objects['Head pivot']
unit=.005
def real(p): return (p[0]*unit,p[1]*unit,(815-p[2])*unit)
def vec(p):return Vector(real(p))

def obj(name,dat,coll):
    o=B.data.objects.new(name,dat);coll.objects.link(o);return o

def attach(o,p):
    if p:
        o.parent=p;o.matrix_parent_inverse=p.matrix_world.inverted()
def lin(hex):
    if type(hex)!=str:return hex
    s=N.array(list(bytes.fromhex(hex.strip('#'))))/255.
    return tuple(N.where(s<.04045,s/12.92,((s+.055)/1.055)**2.4))
def mat(name,c,rough=.6,spec=.25,attr=False,sheen=0,noise=0,emit=0,coatw=0):
    m=B.data.materials.new(name);m.use_nodes=True
    col=(*lin(c),1);m.diffuse_color=col;nodes=m.node_tree.nodes;link=m.node_tree.links.new
    bs=nodes.get('Principled BSDF');bs.inputs['Base Color'].default_value=col;bs.inputs['Roughness'].default_value=rough;bs.inputs['Specular IOR Level'].default_value=spec;bs.inputs['Sheen Weight'].default_value=sheen
    bs.inputs['Coat Weight'].default_value=coatw;bs.inputs['Coat Roughness'].default_value=.12
    if attr:
        a=nodes.new('ShaderNodeAttribute');a.attribute_name='Pigment';a.location=(-550,285);link(a.outputs['Color'],bs.inputs['Base Color'])
    if emit:
        bs.inputs['Emission Strength'].default_value=emit;bs.inputs['Emission Color'].default_value=col
        if attr:link(a.outputs['Color'],bs.inputs['Emission Color'])
    if noise:
        tex=nodes.new('ShaderNodeTexNoise');tex.location=(-590,-160);tex.inputs['Scale'].default_value=noise;tex.inputs['Detail'].default_value=3
        bump=nodes.new('ShaderNodeBump');bump.location=(-275,-145);bump.inputs['Strength'].default_value=.29;bump.inputs['Distance'].default_value=.004
        link(tex.outputs['Fac'],bump.inputs['Height']);link(bump.outputs[0],bs.inputs['Normal'])
    return m

def interp(controls,n):
    p=N.array(controls,float)
    r=[]
    for j in range(len(p)-1):
        a,b=p[j:j+2];u=p[max(j-1,0)];v=p[min(j+2,len(p)-1)]
        for f in N.arange(n)/n:
            r.append(a+(b-a)*f*f*(3-2*f)+.5*f*(1-f)*((1-f)*(b-u)-f*(v-a)))
    return N.array(r+[p[-1]])
def unitv(a):return a/N.maximum(N.linalg.norm(a,axis=1,keepdims=True),1e-8)
def mix(a,b,t):return a+(b-a)*N.clip(t,0,1)[...,None]
def S(x):x=N.clip(x,0,1);return x*x*(3-2*x)
def bell(x):return N.exp(-x*x)
def rgb(s):return N.array(lin(s))

def pigm(d,c,domain='POINT'):
    a=d.attributes.new('Pigment','FLOAT_COLOR',domain)
    a.data.foreach_set('color',N.column_stack([c,N.ones(len(c))]).astype('f').ravel())
    if domain=='POINT':
        d.color_attributes.active_color=d.color_attributes['Pigment']
        d.color_attributes.render_color_index=0

def angles(n):return N.arange(n)*(2*pi/n)
skull=interp([(124,1,1,3),(128,44,40,3),(138,79,67,5),(158,115,94,4),(184,142,117,3),(215,157,138,2),(251,176,150,1),(282,187,154,1),(311,194,155,1),(336,190,153,0),(361,172,144,-1),(385,146,129,-3),(402,105,104,-4),(416,55,63,-3),(422,2,2,0)],6)
def profile(z,tab):return tuple(N.interp(z,tab[:,0],tab[:,i]) for i in (1,2,3))
def cranium(t,z):
    rx,ry,c=profile(z,skull);x=rx*N.sin(t);y=c-ry*N.cos(t)
    ax=N.abs(x)
    delta=9*bell((ax-74)/39)*bell((z-278)/39)-4*bell((ax-82)/50)*bell((z-235)/20)
    delta-=12*bell(x/29)*bell((z-298)/30)
    delta-=14*bell((ax-24)/43)*bell((z-336)/33)
    delta-=10*bell(x/41)*bell((z-366)/31)
    y+=S((-y-36)/59)*delta
    return N.stack(N.broadcast_arrays(x,y,z),axis=-1)
def frontY(x,z):
    rx,ry,c=profile(z,skull)
    return cranium(N.arcsin(N.clip(x/rx,-.998,.998)),z)[...,1]

def shell(name,xyz,material,colors):
    n,m,_=xyz.shape
    p=xyz.reshape(-1,3)
    fs=[(i*m+j,i*m+(j+1)%m,(i+1)*m+(j+1)%m,(i+1)*m+j) for i in range(n-1) for j in range(m)]
    fs+=[tuple(range(m-1,-1,-1)),tuple(range((n-1)*m,n*m))]
    data=B.data.meshes.new(name)
    data.from_pydata([real(a) for a in p],[],fs);data.update()
    bm=bmesh.new();bm.from_mesh(data)
    if bm.calc_volume(signed=True)<0:bmesh.ops.reverse_faces(bm,faces=bm.faces[:])
    bm.to_mesh(data);bm.free();data.update()
    o=obj(name,data,face);attach(o,neck)
    data.polygons.foreach_set('use_smooth',N.ones(len(data.polygons),dtype=bool))
    data.materials.append(material)
    pigm(data,colors.reshape(-1,3))
    return o
def path(name,pts,rad,material,col=face,parent=None,closed=False):
    d=B.data.curves.new(name,'CURVE');d.dimensions='3D';d.resolution_u=5
    d.bevel_depth=unit;d.bevel_resolution=3;d.use_fill_caps=True
    s=d.splines.new('POLY');s.points.add(len(pts)-1);s.use_cyclic_u=closed
    for i,(p,pt) in enumerate(zip(pts,s.points)):
        pt.co=(*real(p),1);pt.radius=float(rad[i] if isinstance(rad,(list,N.ndarray)) else rad)
    o=obj(name,d,col);attach(o,parent or neck);d.materials.append(material);return o

def sat(t):return N.clip(t,0,1)
def blend(a,b,t):return a+(b-a)*sat(t)[...,None]
def rear(front,depth):
    ring=front[-1:].copy()
    ring[:,:,1]+=depth
    return N.concatenate((front,ring))
def swatch(col):return N.concatenate((col,col[-1:]))
def gpu():
    p=B.context.preferences.addons['cycles'].preferences;p.compute_device_type='OPTIX';p.refresh_devices()
    for d in p.devices:d.use=(d.type=='OPTIX')
    scene.cycles.device='GPU' if any(d.use for d in p.devices) else 'CPU'
try:
    gpu()
except (TypeError,RuntimeError):
    scene.cycles.device='CPU'
if 'old' not in args:
    assert Path(B.data.filepath).name=='MuscleCat.blend'
    for o in list(face.objects):
        if o.name.startswith(('B01 ','B02 ','B03 ')):
            B.data.objects.remove(o,do_unlink=True)
    ctrl=obj('Eye controls • Gaze',None,face)
    ctrl.empty_display_type='SPHERE';ctrl.empty_display_size=.055;ctrl.location=real((0,-230,277));attach(ctrl,neck)
    for prop,desc in [('Gaze X','正面看，正值看向画面右侧'),('Gaze Up','正值向上看'),('Dilation','正值放大瞳孔，负值缩小瞳孔')]:
        ctrl[prop]=0.
        ctrl.id_properties_ui(prop).update(min=-1.,max=1.,default=0.,description=desc)
    ctrl['Blink']=0.
    ctrl.id_properties_ui('Blink').update(min=0.,max=1.,default=0.,description='闭眼程度，0 睁眼，1 闭眼')
    # A lacquered iris sits just below a fixed reflection layer.
    amber=mat('Eye 01 • Golden iris and pupil','B1641E',.26,.022,True,emit=.084)
    lid=mat('Eye 02 • Warm upper lash','321814',.51,.12)
    lower=mat('Eye 03 • Lower lash','5B2B14',.37,.23)
    glint=mat('Eye 04 • Softbox','FFFDF7',.13,.23,emit=2.8)
    spark=mat('Eye 05 • Pinpoint','FFF2DB',.22,.31,emit=1.35)
    film=mat('Eye 06 • Corneal sheen','FCFFFF',.22,.25,True)
    nd=film.node_tree.nodes;connect=film.node_tree.links.new
    bs=nd.get('Principled BSDF')
    glass=nd.new('ShaderNodeBsdfTransparent');glass.location=(-180,0)
    light=nd.new('ShaderNodeEmission');light.location=(-180,165)
    connect(next(a for a in nd if a.type=='ATTRIBUTE').outputs['Color'],light.inputs['Color'])
    spec=nd.new('ShaderNodeBsdfAnisotropic');spec.location=(-180,-175)
    spec.inputs['Color'].default_value=(.0031,.0031,.0031,1);spec.inputs['Roughness'].default_value=.26
    a=nd.new('ShaderNodeAddShader');a.location=(40,125)
    b=nd.new('ShaderNodeAddShader');b.location=(225,70)
    connect(glass.outputs[0],a.inputs[0]);connect(light.outputs[0],a.inputs[1])
    connect(a.outputs[0],b.inputs[0]);connect(spec.outputs[0],b.inputs[1])
    connect(b.outputs[0],nd.get('Material Output').inputs['Surface'])
    nd.get('Material Output').location=(430,70);nd.remove(bs)
    for sign,side in [(-1,'R'),(1,'L')]:
        X=73.6*sign;Z=276.5
        def surface(u,v,lift=0):
            x=X+35.7*u*(1-.025*v)
            z=Z+34.1*v*(1-.055*v)-1.44*sign*u
            y=frontY(x,z)-1.95-15.8*(1-u*u-v*v)-lift
            return N.stack([x,y,z],axis=-1)
        def irisdata(dx=0,up=0,openp=0):
            # Concentric mesh loops. Fade pupil offsets out before the eyelid.
            r=N.linspace(.001,1,86)[:,None];angle=angles(192)[None,:]
            ct,st=N.cos(angle),N.sin(angle)
            fade=1-sat((r-.742)/.258)
            u=ct*r+fade*(-.081*sign+.091*dx+.042*openp*r*ct)
            v=st*r+fade*(-.056-.074*up+(.027+.028*openp)*r*st)
            p=surface(u,v)
            strand=N.sin(angle*73+3.5*r+.57*N.sin(21*angle))*.119+N.sin(angle*47+.7*N.sin(164*r))*.074+N.sin(angle*25+23*r)*.052
            golden=blend(rgb('763007'),rgb('FF9D23'),.5+st*.56)
            fire=bell((r-.857)/.092)*(.75+.31*st)
            golden=golden*(.425+.80*fire+1.4*strand)[...,None]
            golden=blend(golden,rgb('FFDA78'),.28*bell((r-.87)/.038)*S((st-.44)/.54))
            golden=blend(golden,rgb('411A0B'),.86*S((r-.90)/.092))
            golden=blend(golden,rgb('1F100B'),.8*S((r-.958)/.04))
            pupil=blend(rgb('0B0709'),rgb('3B1B0C'),S((v-.03)/.61))
            pupil=blend(pupil,rgb('824119'),.49*bell((r-.663)/.068)*S((st-.27)/.61))
            col=blend(pupil,golden,S((r-.743)/.022))
            return rear(p,23),swatch(col)
        xyz,col=irisdata()
        eye=shell('B01  •  Honey iris.'+side,xyz,amber,col)
        eye.shape_key_add(name='Basis',from_mix=False)
        for prop,delta in [('Gaze X',(1,0,0)),('Gaze Up',(0,1,0)),('Dilation',(0,0,1))]:
            key=eye.shape_key_add(name=prop,from_mix=False)
            key.slider_min=-1.;key.slider_max=1.
            q,_=irisdata(*delta);q[:,:,2]=815-q[:,:,2];q*=unit
            key.data.foreach_set('co',q.astype('f').ravel())
            driver=key.driver_add('value').driver;driver.type='AVERAGE'
            var=driver.variables.new();var.name='look';var.type='SINGLE_PROP';var.targets[0].id=ctrl;var.targets[0].data_path='["'+prop+'"]'
        # Transparent convex shell with a soft skylight reflection and amber caustic.
        a=angles(176)[None,:];r=N.linspace(.001,1,54)[:,None]
        u,v=r*N.cos(a),r*N.sin(a)
        window=bell((u+.18)/.63)*bell((v+.44+.16*u*u)/.257)*S((.892-r)/.25)
        halo=bell((u+.33)/.233)*bell((v+.38)/.237)
        gold=bell((r-.824)/.032)*bell((u-.19)/.48)*S((v-.22)/.45)
        refl=(.052*window+.068*halo)[...,None]*N.array([.83,.942,1.05])+gold[...,None]*N.array([.49,.224,.04])
        cap=surface(u,v,.96)
        # The second side of the lens sits behind the opaque eye.
        filmob=shell('B03  •  Tear film.'+side,rear(cap,27),film,swatch(refl))
        filmob.hide_viewport=True
        filmob.visible_shadow=False;filmob.visible_diffuse=False;filmob.visible_glossy=False
        # Tapered lid margins and one asymmetric key light with reflected points.
        # Upper and lower lids sweep independently over the convex cornea.
        # The leading edge is a fixed-width band, so the lash line stays slim in motion.
        def blinking(o,build):
            o.shape_key_add(name='Basis',from_mix=False)
            for k in range(1,5):
                key=o.shape_key_add(name='Lid %d'%k,from_mix=False)
                q=build(k/4).reshape(-1,3)
                q[:,2]=815-q[:,2];q*=unit
                key.data.foreach_set('co',q.astype('f').ravel())
                drv=key.driver_add('value').driver
                var=drv.variables.new();var.name='blink';var.type='SINGLE_PROP';var.targets[0].id=ctrl;var.targets[0].data_path='["Blink"]'
                drv.type='SCRIPTED';drv.expression='max(0,1-abs(4*blink-%d))'%k
        for h,tag in [(-1,'Upper'),(1,'Lower')]:
            def limit(u,b):
                curve=N.sqrt(N.maximum(1.-u*u,0.))
                seam=.207*(1.-u*u)-.022*sign*u
                return (1-b)*curve*(1.001 if h<0 else .977)*h+b*(seam-h*.018)
            def cover(u,v,b):
                u=u*(1.+.146*b*S((N.abs(u)-.896)/.108))
                return surface(u,v,2.45+1.1*S((1.-N.sqrt(u*u+v*v))/.19)-1.65*S((N.abs(u)-.965)/.085))
            us=N.sin(N.linspace(-1.545,1.545,93))[:,None]
            depth=N.linspace(.0,1,25)[None,:]
            thick=.098 if h<0 else .04
            width=thick*(.35+.65*(1.-us*us)**.4)
            def build_lid(b):
                # Return the lid under the face around the far edges.
                z0=limit(us,b)
                root=h*N.sqrt(1.27**2-us**2)
                edge=z0+h*width*(1.-.14*b)
                v=edge+(root-edge)*depth
                v=N.concatenate([z0,z0+(edge-z0)*.73,v],axis=1)
                u=us+0*v
                front=cover(u,v,b)
                front[:,:,1]+=.15*N.cos(v*pi*3.25)*N.sin(u*19)
                front[:,0,1]+=.35
                back=front[:,::-1,:].copy();back[:,:,1]+=4.
                return N.concatenate((front,back),axis=1)
            skin=mat('Eye 07 • '+tag+' velour.'+side,'DB8337',.75,.12,True,sheen=.077,noise=126)
            xyz=build_lid(0)
            col=N.zeros_like(xyz)
            c=blend(rgb('D57934'),rgb('F7A453'),.36+.26*N.cos(us*7)*sign+(h+1)*.135)
            col[:]=c
            col[:,:2,:]=rgb('311411' if h<0 else '51230F')
            col[:,2:3,:]=rgb('6F2B0B' if h<0 else '8D421B')
            col[:,-2:,:]=rgb('35180B')
            ob=shell('B02  •  '+tag+' lid.'+side,xyz,skin,col)
            blinking(ob,build_lid)
            # Individual tapered tufts follow the deforming eyelid and blend into the cheek.
            rnd=N.random.default_rng(963+sign+h*9)
            number=3850 if h<0 else 3420
            horiz=rnd.uniform(-.997,.997,number)
            frac=rnd.uniform(.016,1.,number)
            length=rnd.uniform(.076,.187,number)
            slope=rnd.normal(.15*h,.225,number)
            bits=rnd.uniform(.121,.255,number)
            height=rnd.uniform(.64,1.86,number)
            def groom_lid(b):
                border=limit(horiz,b)
                width=thick*(.35+.65*(1.-horiz*horiz)**.4)
                base=border+h*width*(.83-.09*b)
                outside=N.sqrt(1.20**2-horiz*horiz)*h
                v=base+frac*(outside-base)
                root=cover(horiz,v,b)
                length2=length*(.595+.405*b)
                # Flow away from the nose and along the lash line.
                u1=horiz+sign*length2
                v1=v+slope*length2
                v1=h*N.maximum(h*v1,h*limit(N.clip(u1,-.997,.997),b)+width*.82)
                root[:,1]+=.15
                tip=cover(u1,v1,b)
                tip[:,1]-=height
                delta=tip-root
                cross=N.stack((-delta[:,2],N.zeros(number),delta[:,0]),axis=1)
                w=cross*bits[:,None]/N.maximum(N.linalg.norm(cross,axis=1,keepdims=True),.001)
                mid=(root+tip)*.5
                mid[:,1]-=.29
                side1=mid-w;side2=mid+w
                down=mid.copy();down[:,1]+=bits*1.55
                return N.stack((root,side1,side2,tip,down),axis=1)
            furxyz=groom_lid(0)
            hairfaces=N.array([[0,1,2],[0,2,4],[0,4,1],[3,2,1],[3,4,2],[3,1,4]])[None,:,:]+5*N.arange(number)[:,None,None]
            if sign<0:hairfaces=hairfaces[:,:,::-1]
            hairmesh=B.data.meshes.new('Blink fur '+tag+'.'+side)
            hairmesh.from_pydata([real(p) for p in furxyz.reshape(-1,3)],[],hairfaces.reshape(-1,3).tolist());hairmesh.update()
            bm=bmesh.new();bm.from_mesh(hairmesh)
            if bm.calc_volume(signed=True)<0:bmesh.ops.reverse_faces(bm,faces=bm.faces[:])
            bm.to_mesh(hairmesh);bm.free()
            hairmesh.polygons.foreach_set('use_smooth',N.ones(len(hairmesh.polygons),dtype=bool))
            hairmesh.materials.append(B.data.materials['02  /  Soft sable tips'])
            color=blend(rgb('DD7930'),rgb('FFB467'),rnd.uniform(.02,1,number))
            color*=N.clip(rnd.normal(1.04,.29,(number,1)),.38,1.81)
            color=blend(color,rgb('FFE6C5'),.53*S((-sign*horiz-.22)/.64)*frac if h>0 else N.zeros(number))
            pigm(hairmesh,N.repeat(color,5,axis=0))
            hairpiece=obj('B02  •  '+tag+' down.'+side,hairmesh,face)
            attach(hairpiece,neck)
            blinking(hairpiece,groom_lid)
        for i,(cx,cy,rx,ry,rot,m) in enumerate([(-.32,-.38,.164,.172,.54,glint),(.236,-.482,.066,.067,0,spark),(.398,.428,.036,.035,-.32,spark)]):
            cx-=.045*sign
            a=angles(48)[None,:];r=N.linspace(.016,1,8)[:,None]
            u=cx+r*(rx*N.cos(a)*cos(rot)-ry*N.sin(a)*sin(rot))
            v=cy+r*(rx*N.cos(a)*sin(rot)+ry*N.sin(a)*cos(rot))
            xyz=rear(surface(u,v,1.16+.37*(1-r*r)),1.35)
            gl=shell('B03  •  Catchlight '+str(i+1)+'.'+side,xyz,m,N.ones_like(xyz))
            gl.visible_shadow=False;gl.visible_diffuse=False;gl.visible_glossy=False
    scene['stage']='Look development • eyes v2'
    if 'animate' in args:
        scene.render.fps=30;scene.frame_start=1;scene.frame_end=96
        # Each pair of identical keys holds a fixation but lets the pupils react a beat later.
        keys={
            'Gaze X':[(1,0),(13,0),(17,.9),(20,.81),(38,.81),(42,-.71),(45,-.62),(62,-.62),(66,.025),(69,0),(96,0)],
            'Gaze Up':[(1,0),(13,0),(17,.82),(20,.75),(38,.75),(42,.18),(45,.26),(62,.26),(66,-.11),(69,0),(96,0)],
            'Dilation':[(1,0),(14,0),(22,.78),(36,.78),(44,-.78),(48,-.49),(59,-.49),(68,.53),(70,.53),(77,0),(96,0)],
            'Blink':[(1,0),(12,0),(17,.023),(20,0),(36,0),(39,.76),(40,1),(41,1),(44,.225),(48,0),(60,0),(63,.06),(68,0),(96,0)]
        }
        for prop,frames in keys.items():
            for f,x in frames:
                ctrl[prop]=float(x);ctrl.keyframe_insert(data_path='["'+prop+'"]',frame=f,group='Eyes')
        ctrl.animation_data.action.name='Look around • 3.2s'
        scene.frame_set(1)
        for nm,f in [('Calm',1),('Curious',17),('Blink',40),('Refocus',45),('Return',66)]:
            scene.timeline_markers.new(nm,frame=f)
        cam=B.data.objects['Front'].copy();cam.data=cam.data.copy();cam.name='Eyes • Portrait'
        B.data.objects['Front'].users_collection[0].objects.link(cam);cam.location.z+=.98;cam.data.ortho_scale=2.56
        scene.camera=cam
        scene.render.resolution_x=1280;scene.render.resolution_y=1020
        scene.render.filepath='//Eye-study/'
        scene['preview_notes']='Frame 1 neutral, F40 blink, F45 refocus. Hero and Front show the full character.'
        # New editable copy. Leave the master unmodified.

    scene['eye_control']=ctrl.name
    B.context.view_layer.update()
    if 'save' in args:
        assert VERSION!='MuscleCat'
        B.context.preferences.filepaths.save_version=0
        B.ops.wm.save_as_mainfile(filepath=str(HERE/(VERSION+'.blend')),compress=True)
def lookcam(view):
    cam=B.data.objects[view];scene.camera=cam
    if 'close' in args:
        cam.data.ortho_scale=2.31
        cam.location.z+=.87
        scene.render.resolution_x=910
        scene.render.resolution_y=610
    else:
        scene.render.resolution_x=scene.render.resolution_y=810
scene.cycles.samples=8
scene.render.use_persistent_data=True
for k in args[1:]:
    if k in ['narrow','shut','awake','look']:
        cam=B.data.objects['Front'];scene.camera=cam
        ctrl=B.data.objects['Eye controls • Gaze']
        for key,x in zip(['Blink','Gaze X','Gaze Up','Dilation'],{'shut':(1.,0.,0.,0.),'narrow':(.52,0.,0.,0.),'awake':(0.,0.,0.,0.),'look':(.05,.95,.74,.6)}[k]):ctrl[key]=x
        ctrl.update_tag();B.context.view_layer.update()
        scene.render.filepath=str(HERE/(VERSION+'-'+k+'.png'))
        B.ops.render.render(write_still=True)
    elif k in ['Front','Profile','Hero','Right 3Q']:
        lookcam(k)
        scene.render.filepath=str(HERE/(VERSION+'-'+k+'.png'))
        B.ops.render.render(write_still=True)
