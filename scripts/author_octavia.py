"""Build the editable crash pack from the supplied OBJ archive in Blender 4.5.

blender -b -t 4 --factory-startup -P scripts/author_octavia.py -- <archive.zip>
Run pack_octavia.mjs afterwards with a gltfpack executable.
"""
import math
import sys
import tempfile
import zipfile
from collections import defaultdict
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "node_modules/.octavia-import"
WORK.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
archive = Path(sys.argv[sys.argv.index("--")+1])
with zipfile.ZipFile(archive) as src, tempfile.TemporaryDirectory() as tmp:
    for entry in src.infolist():
        dest = (Path(tmp) / entry.filename).resolve()
        if not dest.is_relative_to(Path(tmp).resolve()):
            raise ValueError("Unexpected archive member")
        src.extract(entry, tmp)
    bpy.ops.wm.obj_import(filepath=str(next(Path(tmp).rglob("*.obj"))))

# The source's native local coordinates are mm, with +Z forward and Y up.
# Work in Blender metres, X forward, Y left, Z up throughout authoring.
S = 4.5 / 4709.
groups = defaultdict(list)
wheel_centres = [(x*S,y*S,.337*1000*S) for x,y in
                [(-1240.5,787.6),(1446.5,787.6),(-1240.5,-789.4),(1446.5,-789.4)]]
palette = {
    "Satin silver": ((.42,.46,.49),.62,.24), "Clear lens": ((.38,.48,.53),.38,.13),
    "Privacy glass": ((.047,.073,.085),.27,.095), "EPDM rubber": ((.012,.014,.017),0,.89),
    "Machined alloy": ((.58,.61,.64),.88,.26), "Graphite": ((.035,.043,.049),.69,.33),
    "Textured polymer": ((.018,.023,.026),.04,.57), "Ruby lens": ((.37,.008,.009),.22,.19),
    "Caliper red": ((.42,.017,.012),.42,.35), "Bare steel": ((.22,.24,.25),.82,.39),
    "Breakaway polymer": ((.020,.025,.028),.05,.55), "Cabin charcoal": ((.025,.03,.031),0,.84), "Lamp reflector": ((.71,.76,.8),.93,.16),
}
mats={}
for label,(color,metal,rough) in palette.items():
    m=bpy.data.materials.new(label); m.use_nodes=True
    bs=m.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value=(*color,1)
    bs.inputs["Roughness"].default_value=rough
    bs.inputs["Metallic"].default_value=metal
    if label in ("Satin silver","Clear lens","Privacy glass"):
        bs.inputs["Coat Weight"].default_value=.85
        bs.inputs["Coat Roughness"].default_value=.13
    m.diffuse_color=(*color,1); mats[label]=m

def classify(i,mat):
    if i<=100:
        if "rubber" in mat: return "Tire","EPDM rubber"
        if mat=="rouge": return "Brake","Caliper red"
        return "Rim","Machined alloy" if "ral1" in mat else "Graphite"
    if i==132: return "Hood skin","Satin silver"
    if i==131: return "Fender","Satin silver"
    if i in (167,172,154,160,165,173,147): return "Bumper cover","Satin silver" if i==167 else "Breakaway polymer"
    if i in (151,152,155,164,166,175): return "Grille","Graphite"
    if i==161: return "Headlamp lens","Clear lens"
    if i in (153,156,157,158,168,169,170,171,174,108,109,110,111): return "Headlamp housing","Lamp reflector" if i in (108,109,110,157,169) else "Graphite"
    if i==124 or "ral5" in mat: return "Body paint","Satin silver"
    if i in (143,141,149,123): return "Cabin glazing","Privacy glass"
    if "Ruby" in mat or i==176: return "Rear lighting","Ruby lens"
    if "metal" in mat or mat=="FrontColor": return "Brightwork","Machined alloy"
    return "Exterior trim","Textured polymer"

def add_batch(label,material,points,faces):
    used,remap=np.unique(faces.reshape(-1),return_inverse=True)
    groups[(label,material)].append((points[used],remap.reshape(-1,3)))

for obj in list(bpy.context.scene.objects):
    i=int(obj.name.removeprefix("Mesh"))
    material=obj.data.materials[0].name
    label,finish=classify(i,material)
    mod=obj.modifiers.new("Web topology","DECIMATE")
    mod.ratio=.14 if i<=100 else .20
    mod.use_collapse_triangulate=True
    ev=obj.evaluated_get(bpy.context.evaluated_depsgraph_get()); mesh=ev.to_mesh()
    verts=np.empty(len(mesh.vertices)*3,np.float32)
    mesh.vertices.foreach_get("co",verts)
    u,h,v=verts.reshape(-1,3).T
    points=np.column_stack([(v+2354.5)*S,(u-1054.386)*S,h*S])
    mesh.calc_loop_triangles()
    triangles=np.empty(len(mesh.loop_triangles)*3,np.int32)
    mesh.loop_triangles.foreach_get("vertices",triangles)
    triangles=triangles.reshape(-1,3)
    centers=points[triangles].mean(axis=1)
    if i<=100:
        add_batch(f"Wheel{(i-1)//25} {label}",finish,points,triangles)
    elif label in ("Hood skin","Fender","Headlamp housing","Headlamp lens"):
        side=centers[:,1]>0
        active=centers[:,0]>(.78 if label=="Hood skin" else .60)
        if (~active).any(): add_batch("Body paint" if i in (131,132) else label,finish,points,triangles[~active])
        if label=="Hood skin": add_batch(label,finish,points,triangles[active])
        else:
            for mask,suffix in [(side," L"),(~side," R")]:
                subset=triangles[active & mask]
                if len(subset): add_batch(label+suffix,finish,points,subset)
    else: add_batch(label,finish,points,triangles)
    ev.to_mesh_clear()
    bpy.data.objects.remove(obj,do_unlink=True)

def make_mesh(label,finish,points,faces):
    mesh=bpy.data.meshes.new(label)
    mesh.from_pydata(points.tolist(),[],faces.tolist())
    mesh.materials.append(mats[finish])
    mesh.update()
    mesh.polygons.foreach_set("use_smooth",np.ones(len(mesh.polygons),bool))
    mesh.set_sharp_from_angle(angle=math.radians(44))
    obj=bpy.data.objects.new(label,mesh); bpy.context.collection.objects.link(obj)
    obj["label"]=label
    return obj

# The same planar UVs are used for all stages; the upper strip of the atlas
# is reserved for fractured lenses. Bake fold wear into red of the ORM image.
N=2048
rng=np.random.default_rng(37)
v,u=np.mgrid[0:N,0:N].astype(np.float32)/(N-1)
noise=rng.random((N,N),dtype=np.float32)
x=u*1.6+.65
side=(v/.72-.5)*2
line1=np.abs(x-(1.39+.13*side-.12*side**2))
line2=np.abs(x-(1.78-.14*side+.055*np.sin(side*4)))
wear=np.exp(-np.minimum(line1,line2)**2/.00015)*np.clip((noise-.20)*1.8,0,1)
mount=(v>=.70)&(v<=.75)
mount_mask=np.maximum(0,1-np.abs(u-.58)*5)*np.clip((noise-.32)*2,0,1)
wear[mount]=mount_mask[mount]
lamp=v>.75
lx=(u-.59)*1.7; ly=(v-.87)*3.5
angle=np.arctan2(ly,lx); rad=np.hypot(lx,ly)
cracks=np.abs(np.sin(8*angle+1.7*np.sin(rad*15)+.25*np.sin(17*angle)))
wear[lamp]=(np.exp(-cracks[lamp]*38)+.55*np.exp(-np.abs(np.sin(rad[lamp]*31+.6*np.sin(angle[lamp]*5)))*40))*np.exp(-rad[lamp]*2)
rgba=np.stack([np.clip(wear,0,1),np.where(lamp,.13,np.where(mount,.55,.24))+.015*noise,np.where(lamp,.35,np.where(mount,.05,.62)),np.ones_like(u)],axis=-1).astype(np.float32)
atlas=bpy.data.images.new("Octavia panel finish 2K",width=N,height=N,alpha=False)
atlas.colorspace_settings.name="Non-Color"; atlas.pixels.foreach_set(rgba.ravel())
atlas.filepath_raw=str(WORK/"panel-finish.png"); atlas.file_format="PNG"; atlas.save(); atlas.pack()
for name in ("Satin silver","Clear lens","Breakaway polymer"):
    m=mats[name]; nodes=m.node_tree.nodes; links=m.node_tree.links; bs=nodes.get("Principled BSDF")
    tex=nodes.new("ShaderNodeTexImage"); tex.image=atlas
    sep=nodes.new("ShaderNodeSeparateColor"); links.new(tex.outputs["Color"],sep.inputs[0])
    links.new(sep.outputs["Green"],bs.inputs["Roughness"])
    links.new(sep.outputs["Blue"],bs.inputs["Metallic"])
    # Explicitly export all three channels including the baked wear mask.
    tree=bpy.data.node_groups.get("glTF Material Output") or bpy.data.node_groups.new("glTF Material Output","ShaderNodeTree")
    if not tree.interface.items_tree.get("Occlusion"):
        tree.interface.new_socket(name="Occlusion",in_out="INPUT",socket_type="NodeSocketFloat")
    output=nodes.new("ShaderNodeGroup"); output.node_tree=tree; links.new(sep.outputs["Red"],output.inputs["Occlusion"])

def with_uv(obj,points,finish):
    mesh=obj.data; uv=mesh.uv_layers.new(name="Panel finish")
    indices=np.empty(len(mesh.loops),np.int32); mesh.loops.foreach_get("vertex_index",indices)
    if finish=="Breakaway polymer":
        coords=np.column_stack([(points[:,0]-1.3)/.95,.708+.034*np.minimum(1,np.abs(points[:,1]))])
    elif finish=="Clear lens":
        coords=np.column_stack([(np.abs(points[:,1])-.28)/.64,.75+.24*(points[:,2]-.50)/.31])
    else: coords=np.column_stack([(points[:,0]-.65)/1.6,.36+.36*points[:,1]])
    uv.data.foreach_set("uv",np.clip(coords[indices],.001,.999).astype(np.float32).ravel())

def deform(points,label,depth):
    x,y,z=points.T; result=points.copy()
    t=np.clip((x-.88)/(2.25-.88),0,1)
    toe=np.clip((x-1.55)/.70,0,1)
    d=depth/.92
    fraction=np.interp(depth,[0,.12,.45,.92],[0,0,.63,1])
    stroke=depth*((1-fraction)*toe+fraction*t)
    if label.startswith("Headlamp"):
        # Mounts yield as a single unit: keep the lens curvature and reflector cavity.
        stroke=depth*.90
        result[:,2]-=.07*fraction
        result[:,1]+=np.sign(y)*.028*fraction
    elif label.startswith("Hood"):
        # Two oblique folds with fixed rear attachment, distributed over the skin.
        h1=np.maximum(0,1-np.abs(x-(1.39+.13*y-.12*y*y))/.34)
        h2=np.maximum(0,1-np.abs(x-(1.78-.14*y+.055*np.sin(y*4)))/.22)
        result[:,2]+=fraction*(.195*h1-.145*h2+.062*np.sin(4*y)*t)-.145*d*toe
        result[:,0] += fraction*(.082*h1-.058*h2)*np.minimum(1,t*4)
    elif label.startswith("Fender"):
        arch=np.exp(-((x-1.48)/.42)**2)
        result[:,1]+=np.sign(y)*fraction*arch*(.075+.06*np.cos((z-.5)*13))
        result[:,2]+=fraction*arch*.10*np.sin(9*x+z*3)
    elif label.startswith("Bumper"):
        corner=np.clip((np.abs(y)-.55)/.32,0,1)
        result[:,1]+=np.sign(y)*corner*.095*fraction
        result[:,2]-=corner*.13*fraction
        result[:,2]+=.047*d*toe*np.sin(13*y+4*z)
    elif label.startswith("Grille"):
        result[:,2]+=.07*fraction*toe*np.cos(6*y)
    result[:,0]-=stroke
    # Every stage has a flat contact envelope at the fixed barrier plane.
    result[:,0]=np.minimum(result[:,0],2.25-depth)
    if label.startswith("Fender"):
        # Roll the arch over the retreating tire. Blend the relief outside
        # the sidewall instead of pushing lower lip vertices through the hub.
        axle=wheel_centres[1][0]-.48*max(0,(depth-.12)/.8)
        radius=np.hypot(result[:,0]-axle,result[:,2]-wheel_centres[1][2])
        blend=np.clip((.43-radius)/.086,0,1)
        relief=np.maximum(0,.903-np.abs(result[:,1]))
        result[:,1]+=np.sign(y)*relief*blend
    return result

def add_keys(obj,points,label):
    obj.shape_key_add(name="Basis")
    for name,depth in [("Light",.12),("Medium",.45),("Severe",.92)]:
        key=obj.shape_key_add(name=name)
        key.data.foreach_set("co",deform(points,label,depth).astype(np.float32).ravel())

pivots=[]
for i,centre in enumerate(wheel_centres):
    obj=bpy.data.objects.new(f"Wheel{i}",None); bpy.context.collection.objects.link(obj)
    obj.location=centre; obj["label"]=("Rear" if i%2==0 else "Front")+(" left wheel" if i<2 else " right wheel")
    pivots.append(obj)
for (label,finish),batch in groups.items():
    idx=0; faces=[]
    for pts,tri in batch:
        faces.append(tri+idx); idx+=len(pts)
    points=np.concatenate([pair[0] for pair in batch]); faces=np.concatenate(faces)
    # Orient sheet panels outward; many source CAD surfaces have reversed normals.
    if label.startswith(("Hood","Fender","Cabin glazing","Body paint","Bumper cover","Headlamp lens")):
        corners=points[faces]; normals=np.cross(corners[:,1]-corners[:,0],corners[:,2]-corners[:,0])
        direction=corners.mean(axis=1)-np.array([0,0,.48])
        reverse=(normals*direction).sum(axis=1)<0
        faces[reverse]=faces[reverse][:,[0,2,1]]
    obj=make_mesh(label,finish,points,faces)
    if finish in ("Satin silver","Clear lens","Breakaway polymer"): with_uv(obj,points,finish)
    if label.startswith("Wheel"):
        number=int(label[5]); obj.parent=pivots[number]
        obj.data.transform(Matrix.Translation(-pivots[number].location))
    elif points[:,0].max()>.88: add_keys(obj,points,label)
    if label=="Hood skin":
        underside=make_mesh("Hood underside","Graphite",points-[0,0,.018],faces[:,[0,2,1]])
        add_keys(underside,points-[0,0,.018],"Hood underside")

def block(name,centre,size,finish,bevel=.015,damage=True):
    bpy.ops.mesh.primitive_cube_add(size=1,location=centre)
    obj=bpy.context.object; obj.name=name; obj.dimensions=size
    bpy.ops.object.transform_apply(location=True,rotation=False,scale=True)
    obj.data.materials.append(mats[finish]); obj["label"]=name
    mod=obj.modifiers.new("Stamped edges","BEVEL"); mod.width=bevel; mod.segments=2
    bpy.ops.object.modifier_apply(modifier=mod.name)
    if damage:
        points=np.array([list(v.co) for v in obj.data.vertices])
        add_keys(obj,points,name)
    return obj
block("Bumper reinforcement",(1.99,0,.48),(.115,1.46,.13),"Bare steel")
block("Radiator support",(1.73,0,.61),(.13,1.16,.47),"Graphite")
for z in np.linspace(.425,.80,18):
    block("Radiator fin",(1.806,0,z),(.018,1.09,.009),"Bare steel",.002)
for side in (-1,1):
    block("Front rail",(1.54,side*.51,.44),(.78,.12,.13),"Bare steel")
    # Wheel tubs follow the inner tire arc.
    th=np.linspace(0,np.pi,24)
    pts=np.array([(1.38+.365*math.cos(a),side*w,.319+.365*math.sin(a)) for a in th for w in (.58,.79)])
    faces=np.array([[2*j,2*j+1,2*j+2] for j in range(23)]+[[2*j+1,2*j+3,2*j+2] for j in range(23)])
    liner=make_mesh("Front wheel liner","Textured polymer",pts,faces)
    add_keys(liner,pts,"Fender liner")
    block("Seat back",(-.23,side*.36,.85),(.19,.43,.42),"Cabin charcoal",.075,False)
    block("Head restraint",(-.29,side*.36,1.14),(.13,.26,.17),"Cabin charcoal",.045,False)
block("Dashboard silhouette",(.59,0,.91),(.31,1.37,.14),"Cabin charcoal",.045,False)
# Interior is deliberately simple, visible behind lightly tinted coated glazing.
glass=mats["Privacy glass"].node_tree.nodes.get("Principled BSDF")
glass.inputs["Alpha"].default_value=.82
mats["Privacy glass"].surface_render_method="DITHERED"
bpy.ops.object.select_all(action="DESELECT")
bpy.context.scene.unit_settings.system="METRIC"
for area in bpy.context.screen.areas:
    if area.type=="VIEW_3D":
        area.spaces.active.region_3d.view_distance=6
        area.spaces.active.clip_start=.01
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/"authoring/octavia-crash.blend"),compress=True)
bpy.ops.export_scene.gltf(filepath=str(WORK/"authored.glb"),export_format="GLB",export_extras=True,export_morph=True,export_morph_normal=True,export_animations=False)



