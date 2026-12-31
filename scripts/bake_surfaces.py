"""Bake diffuse occlusion on the static bay floor and generate the coated steel finish."""
import math
import struct
import zlib
from pathlib import Path
import numpy as np

OUT = Path(__file__).resolve().parents[1] / "public/materials"

def png(name, data):
    image=np.ascontiguousarray(np.clip(data,0,255),dtype=np.uint8)
    height,width=image.shape[:2]
    def chunk(kind,payload):
        return struct.pack(">I",len(payload))+kind+payload+struct.pack(">I",zlib.crc32(kind+payload))
    scan=b"".join(b"\0"+row.tobytes() for row in image)
    (OUT/name).write_bytes(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",width,height,8,2 if image.ndim==3 else 0,0,0,0))+chunk(b"IDAT",zlib.compress(scan,9))+chunk(b"IEND",b""))

# Cosine-weighted hemisphere visibility. Boxes are the opaque architecture in
# CrashHall, including columns, instrument-room sill, rig feet and impact block.
z,x=np.mgrid[-18:18:384j,-27:27:576j]
boxes=[(-27,0,-18,27,9,-17.88),(-27,0,17.88,27,9,18),
       (-27,0,-18,-26.88,9,18),(26.88,0,-18,27,9,18),
       (5.55,0,-1.8,6.45,2.1,1.8),(-9.15,0,-11.15,5.15,1,-10.85)]
for sx in range(-24,25,6):
    for sz in (-17.7,17.7): boxes.append((sx-.32,0,sz-.33,sx+.32,.34,sz+.33))
for sx,sz in [(2.8,-4.25),(-4.9,-4.8)]:
    boxes.append((sx-.13,1.45,sz-.21,sx+.13,1.81,sz+.21))
    for angle in (0,2.094,4.189):
        px=sx+.32*math.cos(angle);pz=sz+.32*math.sin(angle)
        boxes.append((px-.045,0,pz-.045,px+.045,.7,pz+.045))
visibility=np.zeros_like(x)
for i in range(80):
    r=math.sqrt((i+.5)/80); a=(i+.5)*2.399963
    dx,dz=r*math.cos(a),r*math.sin(a);dy=math.sqrt(1-r*r)
    nearest=np.full_like(x,4.)
    for x0,y0,z0,x1,y1,z1 in boxes:
        xa,xb=sorted((x0/dx,x1/dx));za,zb=sorted((z0/dz,z1/dz))
        t=np.maximum.reduce([xa-x/dx,za-z/dz,np.full_like(x,max(0,(y0-.006)/dy))])
        far=np.minimum.reduce([xb-x/dx,zb-z/dz,np.full_like(x,(y1-.006)/dy)])
        nearest=np.where((t<far)&(t<nearest),t,nearest)
    visibility+=np.minimum(1,nearest/4)
png("hall-floor-ao.png",255*(.25+.75*visibility/80))

n=2048
v,u=np.mgrid[0:n,0:n]/n
rng=np.random.default_rng(129)
fine=rng.normal(0,1,(n,n))
grain=.6*np.sin(2*math.pi*(420*v+2*np.sin(2*math.pi*u)))+fine
scratches=np.zeros_like(u)
for _ in range(105):
    cx,cy=rng.uniform(.06,.94,2);span=rng.uniform(.006,.10)
    slope=rng.uniform(-1.2,1.2)
    scar=np.maximum(0,1-np.abs(v-cy-(u-cx)*slope)/.0007)*np.maximum(0,1-np.abs(u-cx)/span)
    scratches=np.maximum(scratches,scar)
mottle=np.sin(2*math.pi*u)*np.cos(4*math.pi*v)*1.7
base=np.array([106,117,120])+((grain*1.6+mottle+scratches*29)[:,:,None])
png("impact_plate_Diffuse.png",base)
png("impact_plate_Rough.png",157+grain*3-scratches*43)
du,dv=np.gradient(scratches*.40+fine*.018)
png("impact_plate_nor_gl.png",np.stack([128+du*100,128+dv*100,np.full_like(u,255)],axis=-1))
