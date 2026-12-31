/** Inspect the exported vertices with the same Meshopt decoder used on the web. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

const source=fs.readFileSync('public/models/octavia-crash.glb')
const end=20+source.readUInt32LE(12)
const manifest=JSON.parse(source.toString('utf8',20,end))
// Node has no DOM image decoder. This in-memory copy retains the geometry,
// transforms, compression, and shape keys; image shading is checked in Chrome.
delete manifest.images
delete manifest.textures
manifest.materials=manifest.materials.map(m=>({name:m.name}))
const json=Buffer.from(JSON.stringify(manifest)),pad=Buffer.alloc((4-json.length%4)%4,32)
const header=Buffer.from(source.subarray(0,20)),binary=source.subarray(end)
header.writeUInt32LE(20+json.length+pad.length+binary.length,8)
header.writeUInt32LE(json.length+pad.length,12)
const bytes=Buffer.concat([header,json,pad,binary])
const {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'')
const stages=[]
for(const [stage,depth] of [['Intact',0],['Light',.12],['Medium',.45],['Severe',.92]]){
  const point=new Vector3()
  let forward=-Infinity
  let intrusions=0
  let leastClearance=Infinity
  scene.traverse(node=>{
    if(!node.morphTargetDictionary)return
    node.morphTargetInfluences.fill(0)
    if(depth)node.morphTargetInfluences[node.morphTargetDictionary[stage]]=1
  })
  const wheel=scene.getObjectByName('Wheel3')
  const center=wheel.getWorldPosition(new Vector3())
  center.x-=.48*Math.max(0,(depth-.12)/.8)
  scene.traverse(mesh=>{
    if(!mesh.isMesh)return
    const ancestry=[]
    for(let node=mesh;node;node=node.parent)ancestry.push(node.name)
    if(ancestry.some(n=>/^Wheel[0-3]$/.test(n)))return
    const fender=ancestry.some(n=>/^Fender_[LR]/.test(n))
    for(let i=0;i<mesh.geometry.attributes.position.count;i++){
      mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld)
      forward=Math.max(forward,point.x)
      // Inspect the wheel arch within the main tire width. A 20 mm tolerance
      // ignores tangency, rounded tire shoulders, and small registration errors.
      if(!fender||Math.abs(Math.abs(point.z)-center.z)>.096||Math.abs(point.x-center.x)>.33)continue
      const clearance=Math.hypot(point.x-center.x,point.y-center.y)-.322
      leastClearance=Math.min(leastClearance,clearance)
      if(clearance<-.02)intrusions++
    }
  })
  const noseError=forward-(2.25-depth)
  assert(Math.abs(noseError)<.002,'Nose exceeds the 2 mm contact tolerance at '+stage)
  assert.equal(intrusions,0,'Fender vertices enter the tire envelope at '+stage)
  stages.push({stage,depthM:depth,noseErrorMm:+(noseError*1000).toFixed(3),fenderVerticesInWheelEnvelope:intrusions,minimumFenderEnvelopeClearanceMm:Number.isFinite(leastClearance)?+(leastClearance*1000).toFixed(1):null})
}
const report={compressedBytes:source.length,stages}
console.log(JSON.stringify(report,null,2))
if(process.argv.includes('--save'))fs.writeFileSync('review/asset-check.json',JSON.stringify(report,null,2)+'\n')

// Multi-vehicle battery clearance and Wheel0..3 verification for A45 & Tesla Roadster
const { vehicles } = await import('../vehicle.js')
const { Box3 } = await import('three')
await MeshoptDecoder.ready
for (const key of ['a45', 'roadster']) {
  const spec = vehicles[key]
  const glb = fs.readFileSync('public' + spec.modelUrl)
  const gEnd = 20 + glb.readUInt32LE(12)
  const gm = JSON.parse(glb.toString('utf8', 20, gEnd))
  delete gm.images
  delete gm.textures
  gm.materials = (gm.materials || []).map(m => ({ name: m.name, extras: m.extras }))
  const gj = Buffer.from(JSON.stringify(gm)), gp = Buffer.alloc((4 - gj.length % 4) % 4, 32)
  const gh = Buffer.from(glb.subarray(0, 20)), gb = glb.subarray(gEnd)
  gh.writeUInt32LE(20 + gj.length + gp.length + gb.length, 8)
  gh.writeUInt32LE(gj.length + gp.length, 12)
  const gBytes = Buffer.concat([gh, gj, gp, gb])
  const parsed = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(
    gBytes.buffer.slice(gBytes.byteOffset, gBytes.byteOffset + gBytes.byteLength), ''
  )
  parsed.scene.updateMatrixWorld(true)
  const carBox = new Box3().setFromObject(parsed.scene)
  assert(Math.abs(carBox.min.y) < 0.005, `${key} floor gap ${carBox.min.y}`)
  const batBox = new Box3(
    new Vector3(spec.battery.x - spec.battery.length / 2, spec.battery.y - spec.battery.height / 2, spec.battery.z - spec.battery.width / 2),
    new Vector3(spec.battery.x + spec.battery.length / 2, spec.battery.y + spec.battery.height / 2, spec.battery.z + spec.battery.width / 2),
  )
  for (let i = 0; i < 4; i++) {
    const wNode = parsed.scene.getObjectByName('Wheel' + i)
    assert(wNode, `${key} missing Wheel${i}`)
    const wBox = new Box3().setFromObject(wNode)
    assert(!batBox.intersectsBox(wBox), `${key} battery overlaps Wheel${i}`)
  }
  console.log(`${key}: ${(glb.length / 1e6).toFixed(2)} MB verified, wheels=4, battery clear of all tires`)
}


