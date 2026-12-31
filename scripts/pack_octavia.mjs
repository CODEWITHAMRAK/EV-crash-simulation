/** Run after author_octavia.py: node scripts/pack_octavia.mjs [gltfpack executable] */
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'

const scratch = 'node_modules/.octavia-import'
const output = scratch+'/compressed.glb'
const binary = process.argv[2] || 'gltfpack'
const args = ['-i',scratch+'/authored.glb','-o',output,'-cc','-kn','-km','-ke','-vp','16']
const tool = binary.endsWith('.js') ? spawnSync(process.execPath,[resolve(binary),...args],{stdio:'inherit'}) : spawnSync(binary,args,{stdio:'inherit'})
if (tool.status !== 0) throw tool.error || Error('gltfpack failed')
const buffer = fs.readFileSync(output)
const end = 20 + buffer.readUInt32LE(12)
const asset = JSON.parse(buffer.toString('utf8',20,end))
const parts = asset.nodes.map(n=>n.name)
for (const part of ['Hood skin','Hood underside','Bumper cover','Grille','Fender L','Fender R','Headlamp lens L','Headlamp lens R','Headlamp housing L','Headlamp housing R','Radiator support','Bumper reinforcement',...Array.from({length:4},(_,i)=>'Wheel'+i)]) {
  assert(parts.includes(part),'Missing part '+part)
}
let triangles = 0, morphCount = 0
for (const mesh of asset.meshes) {
  for (const primitive of mesh.primitives) {
    triangles += asset.accessors[primitive.indices].count/3
    if (!primitive.targets) continue
    assert.deepEqual(mesh.extras.targetNames,['Light','Medium','Severe'])
    assert(Number.isInteger(primitive.attributes.NORMAL))
    assert(primitive.targets.every(t=>Number.isInteger(t.POSITION)))
    // A rigid lamp displacement has identically zero normal deltas; gltfpack
    // legally omits those accessors. Curved body panels must retain theirs.
    if (asset.materials[primitive.material].name==='Satin silver') {
      assert(primitive.targets.some(t=>Number.isInteger(t.NORMAL)))
    }
    morphCount++
  }
}
assert(morphCount>10)
assert(triangles<=200000,'Triangle budget exceeded: '+triangles)
assert(asset.extensionsRequired.includes('EXT_meshopt_compression'))
for (const material of asset.materials) {
  if (!material.occlusionTexture) continue
  // Red in this packed texture stores a finish mask. Ordinary viewers should
  // display the clean panel even when they do not implement the damage shader.
  material.occlusionTexture.strength=0
  material.extras={...material.extras,damageFinish:material.name==='Clear lens'?'lens':material.name==='Breakaway polymer'?'mount':'paint'}
}
const json=Buffer.from(JSON.stringify(asset))
const padding=Buffer.alloc((4-json.length%4)%4,32)
const header=Buffer.from(buffer.subarray(0,20))
const bin=buffer.subarray(end)
header.writeUInt32LE(20+json.length+padding.length+bin.length,8)
header.writeUInt32LE(json.length+padding.length,12)
fs.writeFileSync('public/models/octavia-crash.glb',Buffer.concat([header,json,padding,bin]))
console.log({triangles,morphCount,bytes:header.readUInt32LE(8)})


