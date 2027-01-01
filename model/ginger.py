# MuscleCat | measured turn-around study, Blender 5
import bpy as B, math, os, sys, time, numpy as N, bmesh
from math import sin,cos,pi,sqrt,exp,radians
from mathutils import Vector, Quaternion
from pathlib import Path
HERE=Path(__file__).resolve().parent
args=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
VERSION=args[0] if args else 'look'
PROD='final' in args
FUR=float(os.environ.get('CAT_FUR','.84' if PROD else '.33'))
T=time.time()
def note(*a): print('cat %.1f'%(time.time()-T),*a,flush=True)
B.ops.wm.read_factory_settings(use_empty=True)
scene=B.context.scene
scene.name='MuscleCat | Character studio'
unit=.005
def real(p): return (p[0]*unit,p[1]*unit,(815-p[2])*unit)
def vec(p):return Vector(real(p))
def collection(name,parent=None):
    c=B.data.collections.new(name); (parent or scene.collection).children.link(c);return c
char=collection('01  |  MuscleCat')
head=collection('A  |  Head + ears',char)
face=collection('B  |  Eyes + expression',char)
body=collection('C  |  Body + limbs',char)
wear=collection('D  |  Forest green sports set',char)
coat=collection('E  |  Short fur • Curves',char)
stage=collection('02  |  Studio')
cams=collection('03  |  Orthographic cameras')
def obj(name,dat,coll):
    o=B.data.objects.new(name,dat);coll.objects.link(o);return o
def pivot(name,coll,p,parent=None):
    o=obj(name,None,coll);o.empty_display_type='CIRCLE';o.empty_display_size=.13;o.location=real(p);o.hide_render=True
    if parent:
        o.parent=parent;o.matrix_parent_inverse=parent.matrix_world.inverted()
    B.context.view_layer.update()
    return o
root=pivot('Ginger • Master',char,(0,0,815));root.empty_display_size=1
neck=pivot('Head pivot',head,(0,0,405),root)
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
pelt=mat('01  /  Ginger • painted undercoat','E7984C',.74,.13,True,.045,108)
velvet=mat('02  /  Soft sable tips','EFA659',.72,.145,True,.055,emit=.042)
rose=mat('03  /  Rose leather','FE9183',.38,.32,noise=33)
lip=mat('04  /  Warm umber','612E27',.6,.16)
inner=mat('05  /  Nostril','8C3B33',.8,.06)
band=mat('06  /  Pine terrycloth','2F6346',.81,.11,False,.13,152)
hem=mat('07  /  Bound edge','244E36',.8,.16,noise=120)
ivory=mat('08  /  Whisker silk','FFF2D8',.56,.27,emit=.25)
eyeedge=mat('09  /  Dark lash line','4A240F',.46,.12)
iris=mat('10  /  Amber radial iris','CD7621',.24,.091,True,emit=.085,coatw=.13)
black=mat('11  /  Espresso pupil','1A0D07',.21,.13,coatw=.12)
glint=mat('12  /  Catchlight','FFFDF9',.28,.27,emit=1.45)
floorM=mat('13  /  Porcelain seamless paper','F5EDE2',.88,.12)
# Smooth lofts sampled from the silhouette at measured vertical stations.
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
ging=rgb('E99143'); light=rgb('FFB569'); dark=rgb('AD511D'); cream=rgb('FFE5BF'); pink=rgb('ED927D')
rng=N.random.default_rng(81)
def pigm(d,c,domain='POINT'):
    a=d.attributes.new('Pigment','FLOAT_COLOR',domain)
    a.data.foreach_set('color',N.column_stack([c,N.ones(len(c))]).astype('f').ravel())
    if domain=='POINT':
        d.color_attributes.active_color=d.color_attributes['Pigment']
        d.color_attributes.render_color_index=0
def brushcolor(p,n,kind,q):
    x,y,v=p.T;ax=N.abs(x);front=S((-y+8)/62);back=S((y+8)/65)
    var=.5+.17*N.sin(x*.118+y*.071+v*.027)*N.sin(.063*v-.161*y)+.09*N.cos(.54*x+.49*v-.08*y)
    stripe=N.zeros_like(x);bib=stripe.copy()
    base=mix(ging,light,var*.77)
    if kind=='face':
        # Tabby forehead, eyes and temple bands.
        stripe=N.maximum(bell(x/(7+5*S((228-v)/78)))*S((245-v)/49),
             bell((ax-(24+.32*(216-v)))/10)*S((253-v)/38))*front
        stripe+=.83*bell((ax-54)/11)*S((207-v)/49)*front
        fade=S((ax-102+31*S((y-48)/64))/33)*(1.-.16*S((y+52)/110))
        bend=.08*(ax-140)-2*S((y+63)/157)
        stripe+=fade*(1.01*bell((v-286-bend)/10.3)+1.0*bell((v-331-bend-4*N.cos(y*.019))/11.2))
        stripe+=S((209-v)/50)*back*(.87*bell(x/12)+.73*bell((ax-25)/10))
        bib=front*S((1.12-((x/79)**2+((v-336)/48)**2))/.65)
        bib=N.maximum(bib,.39*front*bell(x/83)*bell((v-378)/30))
        base=mix(base,rgb('FFA650'),.31*front*bell((v-252)/70))
        base=mix(base,rgb('763212'),.98*front*bell((ax-73)/41)*bell((v-271)/39))
    elif kind=='ear':
        side=N.sign(x);h=N.clip((v-50)/165,0,1)
        s=N.abs(ax-(134-43*h))/(9+72*N.sqrt(h))
        blush=S((q-.69)/.17)*S((v-82)/21)*S((191-v)/30)
        base=mix(base,pink,blush)
        base=mix(base,cream,.54*bell((q-.717)/.115)*S((v-74)/21))
    elif kind=='body':
        bib=S((1.13-((x/(111+.062*(v-559)))**2+((v-549)/181)**2))/.67)*front
        bib=N.maximum(bib,.27*front*bell((v-420)/58)*bell(x/71))
        for j,h in enumerate([456,509,557,612,661,702]):
            stripe+=bell((v-h-.055*ax-3*N.sin(.047*x+j*2))/12)*(.82*back+.58*S((ax-91)/28))
        stripe+=.25*back*bell(x/28)
        bib=N.maximum(bib,S((v-752)/24)*(.37+.62*front))
    elif kind=='arm':
        stripe=.72*bell((v-468+.25*(ax-133))/10)+.81*bell((v-514+.28*(ax-143))/10)
        bib=S((v-550)/30)
    elif kind=='tail':
        stripe=bell((q-.32)/.068)+bell((q-.58)/.066)+bell((q-.838)/.068)
        base=mix(base,light,.22)
    elif kind=='pad':
        base=mix(cream,rgb('FFF7E7'),var)
    elif kind=='cloth':
        return mix(rgb('224A32'),rgb('48865D'),var)
    elif kind=='brow':return mix(ging,rgb('FFC68D'),var)
    col=mix(base,dark,N.minimum(1,stripe)*(.88+.25*var))
    col=mix(col,cream,bib)
    if kind=='arm':
        div=(bell((ax-165)/2.9)+bell((ax-145)/3.3))*S((v-579)/31)*S((-y-38)/14)
        col=mix(col,rgb('B96F3C'),div*.44)
    if kind=='body':
        div=(bell((ax-98)/4.7)+bell((ax-69)/4.3))*S((v-766)/20)*S((-y-28)/30)
        col=mix(col,rgb('B96F3C'),div*.41)
    return col
def mesh(name,pts,fs,coll,material,parent=None,kind=None,guide=None,density=0,coords=None,smooth=True):
    data=B.data.meshes.new(name)
    p=N.array(pts,float);data.from_pydata([real(a) for a in p],[],fs);data.update()
    bm=bmesh.new();bm.from_mesh(data);bmesh.ops.recalc_face_normals(bm,faces=bm.faces[:])
    if bm.calc_volume(signed=True)<0:bmesh.ops.reverse_faces(bm,faces=bm.faces[:])
    bm.to_mesh(data);bm.free();data.update()
    o=obj(name,data,coll);attach(o,parent)
    if smooth:data.polygons.foreach_set('use_smooth',N.ones(len(data.polygons),dtype=bool))
    data.materials.append(material)
    if kind:
        q=N.array(guide,float) if guide is not None else N.zeros(len(p))
        if kind!='cloth':pigm(data,brushcolor(p,None,kind,q))
        if density>0 and FUR>0:groom(o,p,q,kind,density)
    if coords is not None:
        uv=data.uv_layers.new(name='GroomUV')
        values=N.asarray(coords)
        for poly in data.polygons:
            l=poly.loop_indices;u=values[list(poly.vertices)].copy()
            if N.ptp(u[:,0])>.5:u[u[:,0]<.5,0]+=1
            for j,k in enumerate(l):uv.data[k].uv=u[j]
    return o
def loft(name,rings,coll,matl=pelt,parent=None,kind=None,density=0,cyclic=False,**kw):
    n,m=len(rings),len(rings[0]);pts=N.reshape(rings,(-1,3))
    fs=[(i*m+j,i*m+(j+1)%m,(i+1)%n*m+(j+1)%m,(i+1)%n*m+j) for i in range(n if cyclic else n-1) for j in range(m)]
    if not cyclic:fs+=[tuple(range(m-1,-1,-1)),tuple(range((n-1)*m,n*m))]
    return mesh(name,pts,fs,coll,matl,parent,kind,N.tile(N.cos(angles(m)),n) if kind=="ear" else N.repeat(N.linspace(0,1,n),m),density,**kw)
def path(name,pts,rad,material,col=face,parent=None,closed=False):
    d=B.data.curves.new(name,'CURVE');d.dimensions='3D';d.resolution_u=5
    d.bevel_depth=unit;d.bevel_resolution=3;d.use_fill_caps=True
    s=d.splines.new('POLY');s.points.add(len(pts)-1);s.use_cyclic_u=closed
    for i,(p,pt) in enumerate(zip(pts,s.points)):
        pt.co=(*real(p),1);pt.radius=float(rad[i] if isinstance(rad,(list,N.ndarray)) else rad)
    o=obj(name,d,col);attach(o,parent or neck);d.materials.append(material);return o
def orb(name,pos,scale,material,coll=face,parent=None,n=56,kind=None,density=0):
    x,y,z=pos;rx,ry,rz=scale
    rings=[[(x+rx*cos(u)*sin(a),y-ry*cos(u)*cos(a),z+rz*sin(u)) for a in angles(n)] for u in N.linspace(-pi/2+.008,pi/2-.008,n//2+1)]
    return loft(name,rings,coll,material,parent or neck,kind,density)
def angles(n):return N.arange(n)*(2*pi/n)

haircount=0
def groom(o,P,Q,kind,density):
    global haircount
    d=o.data;d.calc_loop_triangles()
    ids=N.empty(len(d.loop_triangles)*3,dtype='i');d.loop_triangles.foreach_get('vertices',ids);ids=ids.reshape((-1,3))
    tr=P[ids];areas=N.linalg.norm(N.cross(tr[:,1]-tr[:,0],tr[:,2]-tr[:,0]),axis=1)*.5
    num=int(areas.sum()*FUR*density)
    if num<4:return
    chosen=rng.choice(len(areas),num,p=areas/areas.sum());inds=ids[chosen]
    u=rng.random((num,2));u[u.sum(axis=1)>1]=1-u[u.sum(axis=1)>1]
    w=N.c_[u,1-u.sum(axis=1)]
    pos=(P[inds]*w[:,:,None]).sum(axis=1);q=(Q[inds]*w).sum(axis=1)
    vn=N.empty(len(d.vertices)*3,dtype='f');d.vertices.foreach_get('normal',vn);vn=vn.reshape((-1,3));vn[:,2]*=-1
    norm=unitv((vn[inds]*w[:,:,None]).sum(axis=1))
    x,y,z=pos.T;side=N.sign(x);r=rng.standard_normal(pos.shape)
    flow=N.zeros_like(pos);flow[:,2]=1
    length=N.full(num,9.0);thick=.35;lift=.48;scatter=.21
    if kind=='face':
        flow[:,0]=N.tanh(x/56)*1.8*(1.-1.34*S((y-70)/66))
        flow[:,1]=.83-.4*S((y-40)/90)
        flow[:,2]=.35+N.tanh((z-305)/94)*.67+1.1*bell(x/100)*S((z-300)/63)
        eye=bell((N.abs(x)-73)/42)*bell((z-277)/39)*S((-y-60)/35)
        length=(8.8+5.8*S((N.abs(x)-88)/76))*(1-.84*eye)
        length*=1-.42*bell((z-179-52*S((y+108)/246))/18)
        length*=1-.48*S((z-395)/23)
        thick=.295;lift=.42
    if kind=='body':
        flow[:,0]=N.tanh(x/60)*.23;flow[:,1]=.24
        length=12.7-8.4*S((z-696)/88);thick=.32
    if kind=='arm':
        flow[:,0]=side*.25;length=(9.2-5.1*S((z-540)/55))*(1-.84*S((z-511)/11)*S((565-z)/10)*S(x/66));thick=.32
    if kind=='tail':
        flow=N.column_stack((.35+.9*N.sin(q*pi),.78-q*.76,.42-1.55*q))
        length[:]=10.1;thick=.34
    if kind=='pad':
        flow=N.column_stack((N.tanh(x/18),N.zeros(num),N.full(num,.52)));length[:]=3.45;thick=.22
    if kind=='ear':
        flow[:,2]=-1;flow[:,0]=.46*side-N.tanh((x-side*118)/22)*q*.54
        length=6.1+8.6*bell((q-.75)/.116)*S((z-72)/32);thick=.235;scatter=.38
    if kind=='cloth':
        scatter=1.25;length[:]=2.82;lift=1.18;thick=.33
    # Randomly break up the combing at the roots and soften the tips.
    tangent=flow+scatter*r;tangent=unitv(tangent-(tangent*norm).sum(axis=1,keepdims=True)*norm)
    length=length*N.clip(rng.normal(1,.21,num),.46,1.87)
    radii=thick*rng.uniform(.67,1.27,num)*min(1.55,FUR**-.28)
    colors=brushcolor(pos,norm,kind,q)
    colors*=N.clip(rng.normal(1.045,.308,(num,1)),.39,1.85)
    cloud=N.empty((num,4,3),dtype='f')
    for j,a in enumerate((0,.32,.69,1)):
        cloud[:,j]=pos+(tangent*(a*.94)+norm*(lift*a*(1.46-.51*a))+.065*r*a*a)*length[:,None]-norm*.58
    cloud[:,:,2]=815-cloud[:,:,2];cloud*=unit
    h=B.data.hair_curves.new('Fur | '+o.name)
    h.add_curves([4]*num);h.position_data.foreach_set('vector',cloud.ravel())
    radi=h.attributes.new('radius','FLOAT','POINT')
    radi.data.foreach_set('value',(unit*radii[:,None]*[.81,1,.56,.052]).astype('f').ravel())
    pigm(h,colors,'CURVE')
    h.materials.append(velvet);h.surface=o
    hair=obj('Fur | '+o.name,h,coat);hair.parent=o
    hair['static_groom']=True;haircount+=num
    note('groom',kind,num)

# Head sculpt. Each cross section is interpolated in depth as well as width.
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
theta=angles(144)
loft('A01  •  Cheek volume', [cranium(theta,z) for z in skull[:,0]],head,pelt,neck,'face',.61)
# Rimmed ear shells with a recessed concha and convex back.
for sign,side in [(-1,'R'),(1,'L')]:
    ear=[]
    for z,axis,rx,ry,cy in interp([(56,130,1,1,-7),(61,130,17,13,-5),(78,125,32,25,-4),(104,118,44,36,-2),(137,113,49,48,-1),(170,110,50,52,-5),(200,99,54,51,-5),(221,102,34,25,-2),(229,105,3,3,2)],6):
        a=angles(80);e=N.sin(a)
        hx=sign*(axis+rx*e-14*S((z-134)/68))
        hy=cy-ry*N.cos(a)+(10+15*S((z-57)/46))*e+ry*.81*S((N.cos(a)-.55)/.39)*S((z-71)/33)*S((204-z)/38)
        ear.append(N.c_[hx,hy,N.full(len(a),z)])
    loft('A02  •  Ear.'+side,ear,head,pelt,neck,'ear',.98)
# The continuous arced sweatband is contoured over the forehead.
def band_points(a,f,g):
    z=207-34*N.cos(a)+f*16.6
    p=cranium(a,z);off=5+g*5.6+5*N.sin(a)**4
    return p+N.stack([off*N.sin(a),-off*N.cos(a),N.zeros_like(a)],axis=-1)
bandSection=[(-1,-.66),(-1,.2),(-.92,.74),(-.72,.97),(-.34,1),(.34,1),(.72,.97),(.92,.74),(1,.2),(1,-.68),(.79,-1),(-.79,-1)]
loft('D01  •  Pine headband',[band_points(theta,u,v) for u,v in bandSection],wear,band,neck,'cloth',1.68,True)
for idx,f in enumerate([-.87,.87]):
    path('D02  •  Knit selvedge '+str(idx+1),band_points(theta,f,.83),.74,hem,wear,neck,True)
# The face is sculpted without flat projection cards. The iris follows the curvature.
for sign,side in [(-1,'R'),(1,'L')]:
    X=sign*74.;Z=277.
    def eyep(a,r):
        x=X+34.6*r*N.cos(a);z=Z+33.3*r*N.sin(a)
        y=frontY(x,z)-2.0-10*(1-r*r)
        return N.stack([x,y,z],axis=-1)
    rings=[];colors=[]
    for r in N.linspace(.001,1.025,48):
        rings.append(eyep(theta,r))
        col=mix(rgb('89400C'),rgb('FFA324'),.5+.48*N.sin(theta))
        star=N.sin(theta*68+.84*N.sin(theta*17))*.074+N.sin(theta*43)*.052
        col=col*(.81+star[:,None])*float(.57+.64*bell((r-.808)/.138))
        if r<.706:
            north=-r*N.sin(theta)
            col=mix(rgb('0E0806'),rgb('402315'),.47+.48*N.sin(theta))*float(.79+.21*r)
            window=S((north+.03+.082*N.cos(theta)**2)/.21)*S((.7-r)/.17)
            col=mix(col,rgb('80878C'),window*(.133+.048*N.cos(theta)))
        if r>.974:col=N.tile(rgb('361801'),(len(theta),1))
        colors.extend(col)
    # Only surface in view. Close the lens behind the face with a return ring.
    w=eyep(theta,1.025);w[:,1]+=22;rings.append(w);colors.extend([rgb('391B0B')]*len(theta))
    o=loft('B01  •  Amber iris.'+side,rings,face,iris,neck)
    pigm(o.data,N.array(colors))
    edge=eyep(theta,1.028);edge[:,1]-=.9
    path('B02  •  Lid.'+side,edge,.76+2.7*((1-N.sin(theta))*.5)**1.8,eyeedge,face,neck,True)
    for i,(off,z,r) in enumerate([(-11,-11,4.8),(12,-12,3.9)]):
        Y=frontY(X+off,Z+z)-2.0-10*(1-(off/34.6)**2-(z/33.5)**2)
        orb('B03  •  Glint '+side+str(i),(X+off,Y-1.05,Z+z),(r,2.1,r),glint,n=24)
    orb('B04  •  Cream muzzle.'+side,(sign*27,-152,327),(39.5,29,24),pelt,face,neck,52,'pad',1.6)
# Soft triangular nose with indented bottom corners.
nose=[]
for z,w,d,y in interp([(298,1,1,-172),(300,12,7,-174),(304,18,10,-174),(310,17,10,-174),(314,11,8,-175),(320,4,6,-175),(321,.8,.6,-174)],4):
    nose.append([(w*sin(a),y-d*cos(a),z) for a in angles(56)])
loft('B05  •  Pink nose',nose,face,rose,neck)
for s in [-1,1]:
    orb('B06  •  Nostril '+str(s),(s*10.4,-182.25,311.2),(3.4,1.57,1.9),inner,n=28)
    path('B07  •  Smile '+str(s),interp([(0,-174,332),(4*s,-175,336),(10*s,-175,339),(18*s,-173,341),(34*s,-164,340)],5),N.linspace(1.06,.19,21),lip)
    for j,(start,end,depth) in enumerate([(321,321,-111),(327,352,-106),(333,385,-92)]):
        pts=[];r=[]
        for u in N.linspace(0,1,24):
            pts.append((s*(41+154*u-j*10*u),-175+(depth+175)*u**1.62-5*sin(u*pi),start+(end-start)*u-(9+2*j)*sin(u*pi)))
            r.append(.88*(1-u)**.72+.045)
        path('B08  •  Whisker '+str(s)+' / '+str(j+1),pts,r,ivory)
    for i in range(2):
        pts=interp([(s*(55+i*14),frontY(55+i*14,231)+3,231),(s*(68+i*16),-139+i*7,213+i*6),(s*(93+i*19),-143+i*7,196+i*7),(s*(110+i*25),-145+i*7,187+i*11)],7)
        path('B10  •  Brow whisker '+str(s)+' / '+str(i+1),pts,N.linspace(.41,.018,len(pts)),ivory)
path('B09  •  Philtrum',[(0,-180,317),(0,-176.8,321),(0,-174.3,328),(0,-174,332)],[1,1,.85,.76],lip)
note('face done')

# Single continuous belly, pelvis, legs and feet. The inner leg loops share a saddle at the crotch.
P=[];Fs=[]
def vtx(p):P.append(tuple(p));return len(P)-1
def bridge(a,b):
    m=len(a)
    for i in range(m):Fs.append((a[i],a[(i+1)%m],b[(i+1)%m],b[i]))
sides=128
trunk=interp([(364,1,1,4),(376,56,50,4),(401,86,77,2),(434,100,92,0),(484,105,110,-1),(535,117,120,-4),(588,127,128,-6),(633,133,125,-4),(664,134,117,-1)],5)
last=None
for v,rx,ry,y in trunk:
    loop=[vtx((sin(a)*rx,y-cos(a)*ry,v)) for a in angles(sides)]
    if last is None:Fs.append(tuple(reversed(loop)))
    else:bridge(last,loop)
    last=loop
inside=24
saddle=[vtx((0,-1+117*cos(a),664+52*sin(a)**.63)) for a in N.arange(1,inside)*pi/inside]
for s in (1,-1):
    begin=[last[(s*i)%sides] for i in range(65)]+saddle
    seedP=N.array([P[i] for i in begin])
    ang=N.concatenate([N.linspace(-pi*.24,pi*1.24,65),N.linspace(pi*1.24,pi*1.76,inside+1)[1:-1]])
    prev=begin
    for v,c,rx,ry,y in interp([(664,73,70,110,-1),(691,73,67,100,0),(718,74,59,82,3),(744,75,49,66,3),(764,77,45,61,1),(777,79,49,69,-9),(793,81,53,74,-14),(805,82,48,68,-13),(811,82,37,52,-11),(813,82,1,1,-10)],4)[1:]:
        t=S((v-664)/73);w=(v-664)/73
        pts=N.stack((s*(c+rx*N.sin(ang)),y-ry*N.cos(ang),N.full(len(ang),v)),axis=-1)
        toe=S((v-757)/26)*S((-.24-N.cos(ang)*-1)/.4)
        digits=bell((N.sin(ang)-.31)/.105)+bell((N.sin(ang)+.24)/.113)
        pts[:,1]+=digits*toe*8.4;pts[:,2]+=digits*toe*(1.8-5.5*S((v-795)/15))
        if v<737:
            pts[:,:2]=seedP[:,:2]*(1-t)+pts[:,:2]*t
            pts[:,2]=seedP[:,2]+(737-seedP[:,2])*w
        nxt=[vtx(p) for p in pts]
        bridge(prev,nxt);prev=nxt
    Fs.append(tuple(prev))
# Relax the bridge between the two thigh loops without shifting the belly or the feet.
P=N.array(P,float)
edges=N.vstack([N.stack([f,N.roll(f,1)],axis=-1) for f in Fs])
edges=N.vstack([edges,edges[:,::-1]])
src,dst=edges.T
strength=(S((P[:,2]-601)/54)*S((758-P[:,2])/29)*.58)[:,None]
count=N.bincount(src)
for _ in range(15):
    avg=N.stack([N.bincount(src,weights=coord[dst])/count for coord in P.T],axis=1)
    P+=strength*(avg-P)
mesh('C01  •  Body / continuous hips and feet',P,Fs,body,pelt,root,'body',density=.49)
arms=[]
def arm_pos(z):
    return N.interp(z,armshape[:,0],armshape[:,1]),N.interp(z,armshape[:,0],armshape[:,4])
armshape=interp([(422,87,2,3,3),(428,93,24,30,0),(442,105,34,39,-1),(467,122,39,43,-6),(507,143,38,40,-12),(543,154,34,38,-16),(574,157,34,39,-23),(595,157,32,35,-29),(610,156,23,29,-32),(618,155,10,15,-33),(619,155,1,1,-33)],5)
for s,tag in [(1,'L'),(-1,'R')]:
    arm=pivot('Shoulder.'+tag,body,(s*97,0,438),root);arms.append(arm)
    rings=[]
    for v,c,rx,ry,y in armshape:
        a=angles(80);u=N.sin(a)
        dy=(bell((u-.24)/.11)+bell((u+.33)/.105))*S((v-578)/20)*S(N.cos(a)/.55)
        rings.append(N.stack([s*(c+rx*u),y-ry*N.cos(a)+5.6*dy,v+dy*(2.6-6.2*S((v-602)/14))],axis=-1))
    loft('C02  •  Foreleg.'+tag,rings,body,pelt,arm,'arm',.62)
    if s==1:
        rings=[]
        for f,g in bandSection:
            a=angles(88);z=546+f*19-6*N.sin(a)
            c,y=arm_pos(z)
            rings.append(N.stack((c+(35.6+g*3.5)*N.sin(a),y-(39.2+g*3.5)*N.cos(a),z),axis=1))
        loft('D03  •  Wristband.L',rings,wear,band,arm,'cloth',1.84,True)
# Gently curling tail with rotation-minimising section frames.
track=interp([(0,82,663,12),(11,109,681,29),(56,141,702,35),(107,170,706,36),(165,195,686,36),(204,208,649,35),(212,211,621,34),(210,202,604,29),(207,194,592,21),(203,190,585,1.1)],5)
tan=unitv(N.gradient(track[:,:3],axis=0));N0=N.array([0.,0.,1.]);rings=[]
for ((x,y,z,r),t) in zip(track,tan):
    N0-=N0.dot(t)*t;N0/=N.linalg.norm(N0);N1=N.cross(t,N0)
    rings.append([N.array([x,y,z])+r*(N0*cos(a)+N1*sin(a)) for a in angles(56)])
tailRoot=pivot('Tail base',body,(0,86,666),root)
loft('C03  •  Ringed tail',rings,body,pelt,tailRoot,'tail',.65)
note('body done, fibres',haircount)

# Lighting in metres, photographed with long orthographic lenses.
def aim(o,p):o.rotation_euler=(Vector(p)-o.location).to_track_quat('-Z','Y').to_euler()
def camera(name,angle,tilt=0):
    d=B.data.cameras.new(name);d.type='ORTHO';d.ortho_scale=4.57
    cam=obj(name,d,cams)
    cam.location=(11*sin(radians(angle)),-11*cos(radians(angle)),1.9+tilt)
    aim(cam,(0,0,1.9));return cam
views={k:camera(k,a,h) for k,a,h in [('Front',0,0),('Profile',90,0),('Back',180,0),('Hero',26,.65),('Right 3Q',-32,.54)]}
scene.camera=views['Hero']
def light(name,xyz,size,power,tint):
    d=B.data.lights.new(name,'AREA');d.shape='DISK';d.size=size;d.energy=power;d.color=tint
    l=obj(name,d,stage);l.location=xyz;aim(l,(0,0,1.85))
light('Softbox • left',(-3.8,-5.4,6.6),3.95,505,(1,.90,.81))
light('Softbox • right',(4.5,-3.5,4.4),3.7,258,(.91,.97,1))
light('Rim • high',(1.6,3.4,6.6),3.5,343,(1,.88,.75))
light('Bounce • back',(-3.2,4.5,3.6),4.3,268,(1,.96,.9))
world=scene.world=B.data.worlds.new('Warm white studio')
world.use_nodes=True
bg=world.node_tree.nodes.get('Background');bg.inputs[0].default_value=(.94,.93,.95,1);bg.inputs[1].default_value=.31
floor=mesh('Ground • shadow catcher',[(-5000,-5000,815),(5000,-5000,815),(5000,5000,815),(-5000,5000,815)],[(0,1,2,3)],stage,floorM)
floor.is_shadow_catcher=True
scene.render.film_transparent=True
scene.render.engine='CYCLES';scene.cycles.samples=18 if PROD else 5
scene.cycles.use_denoising=True;scene.cycles.max_bounces=4;scene.cycles.diffuse_bounces=2;scene.cycles.transparent_max_bounces=7
scene.cycles.use_adaptive_sampling=True;scene.cycles.adaptive_threshold=.021
scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGBA';scene.render.resolution_percentage=100
scene.view_settings.view_transform='AgX';scene.view_settings.look='AgX - Medium High Contrast'
try:
    p=B.context.preferences.addons['cycles'].preferences;p.compute_device_type='OPTIX';p.refresh_devices()
    for d in p.devices:d.use=(d.type=='OPTIX')
    if any(d.use for d in p.devices):scene.cycles.device='GPU'
except Exception as e:note(str(e))
scene.render.resolution_x=1400 if PROD else 660;scene.render.resolution_y=scene.render.resolution_x
scene.render.fps=30
scene.render.filepath='//Render.png'
scene['character']='MuscleCat / Ginger'
scene['coat_strands']=haircount
scene['stage']='Model and groom | neutral stance'
# A light, coloured Workbench view. Keep the full groom available for F12.
for ob in scene.objects:
    if ob.type=='MESH' and not ob.data.color_attributes.get('Pigment'):
        pigm(ob.data,N.tile(ob.active_material.diffuse_color[:3],(len(ob.data.vertices),1)))
coat.hide_viewport=True
stage.hide_viewport=True
cams.hide_viewport=True
if 'save' in args:
    B.context.preferences.filepaths.save_version=0
    for ar in B.context.screen.areas:
        if ar.type=='VIEW_3D':
            s=ar.spaces.active;s.overlay.show_overlays=False
            s.clip_start=.01;s.clip_end=100;s.shading.type='SOLID';s.shading.light='STUDIO';s.shading.color_type='VERTEX';s.shading.show_specular_highlight=False;s.shading.show_cavity=True;s.shading.cavity_type='WORLD';s.shading.curvature_ridge_factor=.6
            s.region_3d.view_location=(0,0,1.9);s.region_3d.view_distance=6.4;s.region_3d.view_perspective='ORTHO'
            s.region_3d.view_rotation=Quaternion((0,0,1),radians(18)) @ Quaternion((1,0,0),radians(87))
    B.ops.wm.save_as_mainfile(filepath=str(HERE/(VERSION+'.blend')),compress=True)
note('rendering',scene.cycles.device)
for key in args:
    if key in views:
        scene.camera=views[key]
        scene.render.filepath=str(HERE/(VERSION+'-'+key+'.png'))
        B.ops.render.render(write_still=True)
        note('rendered',key)
