/**
 * Convert and Meshopt-compress the added vehicles into normalized, crash-ready GLBs:
 *   node scripts/prepare_cars.mjs [--only=a45|roadster]
 *
 * Canonical coordinate frame matching Octavia & Rapier:
 *   +X forward, +Y up, +Z right, metres, floor contact at y = 0, centered on X/Z.
 *   Wheel0 = RL (x<0, z<0), Wheel1 = FL (x>0, z<0), Wheel2 = RR (x<0, z>0), Wheel3 = FR (x>0, z>0).
 */
import fs from 'node:fs'
import path from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
import { EXTMeshoptCompression } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import initOcct from 'occt-import-js'

await MeshoptEncoder.ready
await MeshoptSimplifier.ready

const onlyFlag = process.argv.find(a => a.startsWith('--only='))?.slice(7) || 'all'
const sourceDir = 'authoring/model-sources'
if (!fs.existsSync(sourceDir)) {
  throw new Error('Extract the original vehicle files into authoring/model-sources first. See authoring/README.md.')
}

function computeBounds(positions) {
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2]
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  }
}

function invertMat3FromMat4(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2]
  const a10 = m[4], a11 = m[5], a12 = m[6]
  const a20 = m[8], a21 = m[9], a22 = m[10]
  const b01 = a22 * a11 - a12 * a21
  const b11 = -a22 * a10 + a12 * a20
  const b21 = a21 * a10 - a11 * a20
  let det = a00 * b01 + a01 * b11 + a02 * b21
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  det = 1 / det
  // Return normal matrix (inverse transpose, row-major 3x3 for normal vector transformation)
  return [
    b01 * det, (-a22 * a01 + a02 * a21) * det, (a12 * a01 - a02 * a11) * det,
    b11 * det, (a22 * a00 - a02 * a20) * det, (-a12 * a00 + a02 * a10) * det,
    b21 * det, (-a21 * a00 + a01 * a20) * det, (a11 * a00 - a01 * a10) * det,
  ]
}

function buildPrimitive(doc, { positions, normals, uvs, indices, material }) {
  const prim = doc.createPrimitive()
  const posAcc = doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(doc.getRoot().listBuffers()[0])
  prim.setAttribute('POSITION', posAcc)
  if (normals?.length) {
    prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(doc.getRoot().listBuffers()[0]))
  }
  if (uvs?.length) {
    prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(doc.getRoot().listBuffers()[0]))
  }
  if (indices?.length) {
    const use32 = positions.length / 3 > 65535
    const idxArr = use32 ? new Uint32Array(indices) : new Uint16Array(indices)
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(doc.getRoot().listBuffers()[0]))
  }
  if (material) prim.setMaterial(material)
  return prim
}

function getMeshPartsSummary(doc, label) {
  const root = doc.getRoot()
  const stats = { label, tris: 0, wheels: {}, bounds: null }
  let gMin = [Infinity, Infinity, Infinity], gMax = [-Infinity, -Infinity, -Infinity]
  for (const node of root.listNodes()) {
    const mesh = node.getMesh()
    if (!mesh) continue
    const t = node.getTranslation()
    let nMin = [Infinity, Infinity, Infinity], nMax = [-Infinity, -Infinity, -Infinity]
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices()
      const pos = prim.getAttribute('POSITION')
      stats.tris += idx ? idx.getCount() / 3 : pos.getCount() / 3
      const arr = pos.getArray()
      for (let i = 0; i < arr.length; i += 3) {
        const wx = arr[i] + t[0], wy = arr[i + 1] + t[1], wz = arr[i + 2] + t[2]
        nMin = [Math.min(nMin[0], wx), Math.min(nMin[1], wy), Math.min(nMin[2], wz)]
        nMax = [Math.max(nMax[0], wx), Math.max(nMax[1], wy), Math.max(nMax[2], wz)]
        gMin = [Math.min(gMin[0], wx), Math.min(gMin[1], wy), Math.min(gMin[2], wz)]
        gMax = [Math.max(gMax[0], wx), Math.max(gMax[1], wy), Math.max(gMax[2], wz)]
      }
    }
    if (/^Wheel[0-3]$/.test(node.getName())) {
      stats.wheels[node.getName()] = {
        hub: t.map(v => +v.toFixed(4)),
        size: nMin.map((v, k) => +(nMax[k] - v).toFixed(4)),
      }
    }
  }
  stats.tris = Math.round(stats.tris)
  stats.bounds = {
    min: gMin.map(v => +v.toFixed(4)),
    max: gMax.map(v => +v.toFixed(4)),
    size: gMin.map((v, k) => +(gMax[k] - v).toFixed(4)),
  }
  return stats
}

async function prepareA45() {
  console.log('\n--- Converting 2023 Mercedes-Benz A45 S AMG ---')
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression]).registerDependencies({
    'meshopt.decoder': MeshoptEncoder,
    'meshopt.encoder': MeshoptEncoder,
  })
  const doc = await io.read(path.join(sourceDir, '2023_mercedes-benz_a45_s_amg_4matic/scene.gltf'))
  const root = doc.getRoot()
  const srcScene = root.getDefaultScene()

  // Collect flattened world-transformed primitives in canonical metres (+X fwd, +Y up, +Z right)
  const items = []
  let gMin = [Infinity, Infinity, Infinity], gMax = [-Infinity, -Infinity, -Infinity]
  const wheelMatRe = /Tyre1|Rim1|Brake1/i

  function visitNode(node) {
    const mesh = node.getMesh()
    if (mesh) {
      const m = node.getWorldMatrix()
      const nm = invertMat3FromMat4(m)
      const name = node.getName() || ''
      for (const prim of mesh.listPrimitives()) {
        const posArr = prim.getAttribute('POSITION')?.getArray()
        if (!posArr) continue
        const normArr = prim.getAttribute('NORMAL')?.getArray()
        const uvArr = prim.getAttribute('TEXCOORD_0')?.getArray()
        const idxArr = prim.getIndices()?.getArray()
        const mat = prim.getMaterial()
        const matName = mat?.getName() || ''

        const newPos = new Float32Array(posArr.length)
        for (let i = 0; i < posArr.length; i += 3) {
          const x = posArr[i], y = posArr[i + 1], z = posArr[i + 2]
          const rx = (m[0] * x + m[4] * y + m[8] * z + m[12]) * 100
          const ry = (m[1] * x + m[5] * y + m[9] * z + m[13]) * 100
          const rz = (m[2] * x + m[6] * y + m[10] * z + m[14]) * 100
          // Rotate +Z forward -> +X forward (det = +1)
          const cx = rz, cy = ry, cz = -rx
          newPos[i] = cx; newPos[i + 1] = cy; newPos[i + 2] = cz
          if (cx < gMin[0]) gMin[0] = cx; if (cx > gMax[0]) gMax[0] = cx
          if (cy < gMin[1]) gMin[1] = cy; if (cy > gMax[1]) gMax[1] = cy
          if (cz < gMin[2]) gMin[2] = cz; if (cz > gMax[2]) gMax[2] = cz
        }

        let newNorm = null
        if (normArr) {
          newNorm = new Float32Array(normArr.length)
          for (let i = 0; i < normArr.length; i += 3) {
            const x = normArr[i], y = normArr[i + 1], z = normArr[i + 2]
            const nrx = nm[0] * x + nm[1] * y + nm[2] * z
            const nry = nm[3] * x + nm[4] * y + nm[5] * z
            const nrz = nm[6] * x + nm[7] * y + nm[8] * z
            const cx = nrz, cy = nry, cz = -nrx
            const len = Math.hypot(cx, cy, cz) || 1
            newNorm[i] = cx / len; newNorm[i + 1] = cy / len; newNorm[i + 2] = cz / len
          }
        }

        const bounds = computeBounds(newPos)
        items.push({
          nodeName: name,
          matName,
          material: mat,
          positions: newPos,
          normals: newNorm,
          uvs: uvArr ? new Float32Array(uvArr) : null,
          indices: idxArr ? Array.from(idxArr) : null,
          bounds,
          isWheel: wheelMatRe.test(matName) || /Wheel|Tyre|Disc_Scale|Brake/i.test(name),
          isTyre: /Tyre1/i.test(matName),
        })
      }
    }
    for (const ch of node.listChildren()) visitNode(ch)
  }

  for (const rootNode of srcScene.listChildren()) visitNode(rootNode)

  const offX = -(gMin[0] + gMax[0]) / 2
  const offY = -gMin[1]
  const offZ = -(gMin[2] + gMax[2]) / 2

  for (const it of items) {
    for (let i = 0; i < it.positions.length; i += 3) {
      it.positions[i] += offX
      it.positions[i + 1] += offY
      it.positions[i + 2] += offZ
    }
    it.bounds = computeBounds(it.positions)
  }

  // Locate exact wheel hub centers from tyre meshes
  const wheelHubs = items
    .filter(it => it.isTyre)
    .map(it => it.bounds.center)
  if (wheelHubs.length !== 4) {
    throw new Error(`Expected 4 A45 tyre meshes, found ${wheelHubs.length}`)
  }
  const hubFor = corner => {
    // Wheel0: RL (x<0,z<0), Wheel1: FL (x>0,z<0), Wheel2: RR (x<0,z>0), Wheel3: FR (x>0,z>0)
    const wantFront = corner === 1 || corner === 3
    const wantRight = corner === 2 || corner === 3
    return wheelHubs.find(c => (c[0] > 0) === wantFront && (c[2] > 0) === wantRight)
  }

  // Rebuild clean document preserving materials + textures from source
  const newScene = doc.createScene('Scene')
  for (const oldNode of root.listNodes()) oldNode.dispose()
  for (const oldMesh of root.listMeshes()) oldMesh.dispose()
  for (const oldAcc of root.listAccessors()) {
    // Keep image/texture buffers intact; clear geometry accessors safely after recreating
    void oldAcc
  }
  for (const s of root.listScenes()) {
    if (s !== newScene) s.dispose()
  }
  root.setDefaultScene(newScene)

  // Tag materials semantically for CrashVehicle
  for (const mat of root.listMaterials()) {
    const mn = mat.getName()
    if (mn === 'A45MI_1236020001_002') {
      mat.setExtras({ ...mat.getExtras(), crashPart: 'Body_paint', damageFinish: 'paint' })
    } else if (mn === 'A45MI_Glass_In_WindowGlass1') {
      mat.setExtras({ ...mat.getExtras(), crashPart: 'Cabin_glazing' })
      mat.setAlphaMode('BLEND').setAlpha(.35)
    } else if (/Glass_Light/i.test(mn)) {
      mat.setExtras({ ...mat.getExtras(), crashPart: 'Exterior_trim', damageFinish: 'lens' })
    }
  }

  const corners = [0, 1, 2, 3].map(id => {
    const hub = hubFor(id)
    const mesh = doc.createMesh(`Wheel${id}_mesh`)
    const node = doc.createNode(`Wheel${id}`).setTranslation(hub).setMesh(mesh)
    newScene.addChild(node)
    return { id, hub, mesh, node }
  })

  const hoodMesh = doc.createMesh('Hood_skin_mesh')
  const bodyMesh = doc.createMesh('Body_paint_mesh')
  const glassMesh = doc.createMesh('Cabin_glazing_mesh')
  const rearMesh = doc.createMesh('Rear_lighting_mesh')
  const trimMesh = doc.createMesh('Exterior_trim_mesh')

  const groupNodes = [
    ['Hood_skin', hoodMesh],
    ['Body_paint', bodyMesh],
    ['Cabin_glazing', glassMesh],
    ['Rear_lighting', rearMesh],
    ['Exterior_trim', trimMesh],
  ]
  for (const [name, mesh] of groupNodes) {
    newScene.addChild(doc.createNode(name).setMesh(mesh))
  }

  for (const it of items) {
    if (it.isWheel) {
      let best = corners[0], bestDist = Infinity
      for (const c of corners) {
        const d = Math.hypot(it.bounds.center[0] - c.hub[0], it.bounds.center[1] - c.hub[1], it.bounds.center[2] - c.hub[2])
        if (d < bestDist) { bestDist = d; best = c }
      }
      if (bestDist < .55) {
        const relPos = new Float32Array(it.positions.length)
        for (let i = 0; i < relPos.length; i += 3) {
          relPos[i] = it.positions[i] - best.hub[0]
          relPos[i + 1] = it.positions[i + 1] - best.hub[1]
          relPos[i + 2] = it.positions[i + 2] - best.hub[2]
        }
        best.mesh.addPrimitive(buildPrimitive(doc, { ...it, positions: relPos }))
        continue
      }
    }

    const prim = buildPrimitive(doc, it)
    if (/SK_Hood/i.test(it.nodeName)) {
      hoodMesh.addPrimitive(prim)
    } else if (it.matName === 'A45MI_Glass_In_WindowGlass1') {
      glassMesh.addPrimitive(prim)
    } else if (it.matName === 'A45MI_1236020001_002') {
      bodyMesh.addPrimitive(prim)
    } else if (/Light1/i.test(it.matName) && it.bounds.center[0] < -1.2) {
      rearMesh.addPrimitive(prim)
    } else {
      trimMesh.addPrimitive(prim)
    }
  }

  await doc.transform(
    prune(),
    dedup(),
    weld({ tolerance: 1e-4 }),
    simplify({ simplifier: MeshoptSimplifier, ratio: .28, error: .0025 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  )

  const outPath = 'public/models/a45-crash.glb'
  await io.write(outPath, doc)
  const outBytes = fs.statSync(outPath).size
  const summary = getMeshPartsSummary(doc, 'a45')
  console.log('Saved', outPath, `(${(outBytes / 1e6).toFixed(2)} MB)`, JSON.stringify(summary, null, 2))
}

async function prepareRoadster() {
  console.log('\n--- Converting Tesla Roadster.STEP ---')
  const occt = await initOcct()
  const buf = fs.readFileSync(path.join(sourceDir, 'Tesla+Roadster+Files/Tesla Roadster Files/Tesla Roadster.STEP'))
  const res = occt.ReadStepFile(buf, {
    linearUnit: 'meter',
    linearDeflectionType: 'bounding_box_ratio',
    linearDeflection: .0035,
    angularDeflection: .5,
  })
  if (!res.success) throw new Error('OCCT STEP import failed')

  // Map mesh index -> assembly product name
  const meshParentName = new Array(res.meshes.length).fill('Body')
  function mapTree(node, inheritedName = '') {
    const name = node.name || inheritedName
    for (const idx of node.meshes || []) meshParentName[idx] = name
    for (const ch of node.children || []) mapTree(ch, name)
  }
  mapTree(res.root)

  // Inspect raw bounds to normalize (+Z fwd -> +X fwd, grounded at y = 0, centered on X/Z)
  let rawMin = [Infinity, Infinity, Infinity], rawMax = [-Infinity, -Infinity, -Infinity]
  const rawTransformed = res.meshes.map((m, idx) => {
    const pos = m.attributes.position.array
    const norm = m.attributes.normal?.array
    const indices = m.index?.array
    const newPos = new Float32Array(pos.length)
    for (let i = 0; i < pos.length; i += 3) {
      const cx = pos[i + 2], cy = pos[i + 1], cz = -pos[i]
      newPos[i] = cx; newPos[i + 1] = cy; newPos[i + 2] = cz
      if (cx < rawMin[0]) rawMin[0] = cx; if (cx > rawMax[0]) rawMax[0] = cx
      if (cy < rawMin[1]) rawMin[1] = cy; if (cy > rawMax[1]) rawMax[1] = cy
      if (cz < rawMin[2]) rawMin[2] = cz; if (cz > rawMax[2]) rawMax[2] = cz
    }
    let newNorm = null
    if (norm) {
      newNorm = new Float32Array(norm.length)
      for (let i = 0; i < norm.length; i += 3) {
        const cx = norm[i + 2], cy = norm[i + 1], cz = -norm[i]
        const len = Math.hypot(cx, cy, cz) || 1
        newNorm[i] = cx / len; newNorm[i + 1] = cy / len; newNorm[i + 2] = cz / len
      }
    }
    const baseColor = m.color || m.brep_faces?.[0]?.color || null
    return {
      idx,
      asmName: meshParentName[idx],
      positions: newPos,
      normals: newNorm,
      indices: indices ? Array.from(indices) : null,
      baseColor,
    }
  })

  const offX = -(rawMin[0] + rawMax[0]) / 2
  const offY = -rawMin[1]
  const offZ = -(rawMin[2] + rawMax[2]) / 2
  for (const m of rawTransformed) {
    for (let i = 0; i < m.positions.length; i += 3) {
      m.positions[i] += offX
      m.positions[i + 1] += offY
      m.positions[i + 2] += offZ
    }
    m.bounds = computeBounds(m.positions)
  }

  // Locate 4 wheel hub centers from the 4 largest wheel tire rings
  const tireCandidates = rawTransformed.filter(
    m => /Wheel/i.test(m.asmName) && Math.max(m.bounds.size[1], m.bounds.size[2]) > .60,
  )
  const wheelCorners = [0, 1, 2, 3].map(id => {
    const wantFront = id === 1 || id === 3
    const wantRight = id === 2 || id === 3
    const match = tireCandidates.find(m => (m.bounds.center[0] > 0) === wantFront && (m.bounds.center[2] > 0) === wantRight)
    if (!match) throw new Error(`Missing Tesla Roadster tyre candidate for Wheel${id}`)
    return { id, hub: match.bounds.center }
  })

  const doc = new Document()
  doc.createBuffer()
  const scene = doc.createScene('Scene')
  doc.getRoot().setDefaultScene(scene)

  const mkMat = (name, rgba, metallic, roughness, extras = {}, alpha = false) => {
    const mat = doc.createMaterial(name)
      .setBaseColorFactor(rgba)
      .setMetallicFactor(metallic)
      .setRoughnessFactor(roughness)
      .setDoubleSided(true)
    if (alpha) mat.setAlphaMode('BLEND')
    if (Object.keys(extras).length) mat.setExtras(extras)
    return mat
  }

  const mats = {
    body: mkMat('Roadster_crimson', [.46, .024, .032, 1], .46, .24, { crashPart: 'Body_paint', damageFinish: 'paint' }),
    glass: mkMat('Privacy_glass', [.035, .055, .07, .82], .22, .08, { crashPart: 'Cabin_glazing' }, true),
    trim: mkMat('Carbon_graphite', [.032, .038, .044, 1], .18, .48, { crashPart: 'Exterior_trim' }),
    diffuser: mkMat('Matte_diffuser', [.07, .08, .09, 1], .12, .62, { crashPart: 'Exterior_trim' }),
    taillight: mkMat('Ruby_tail_lens', [.68, .015, .015, 1], .20, .18, { crashPart: 'Rear_lighting' }).setEmissiveFactor([.22, .005, .005]),
    headlight: mkMat('Headlight_LED', [.78, .86, .92, .45], .45, .14, { crashPart: 'Exterior_trim', damageFinish: 'lens' }, true),
    badge: mkMat('Brushed_alloy', [.66, .70, .74, 1], .90, .24, { crashPart: 'Brightwork' }),
    tire: mkMat('Tire_rubber', [.022, .025, .028, 1], 0, .86),
    rim: mkMat('Forged_alloy', [.09, .10, .11, 1], .82, .26),
    disc: mkMat('Brake_steel', [.32, .35, .37, 1], .85, .36),
    caliper: mkMat('Caliper_gold', [.62, .44, .04, 1], .45, .34),
  }

  const wheelMeshes = wheelCorners.map(({ id, hub }) => {
    const mesh = doc.createMesh(`Wheel${id}_mesh`)
    scene.addChild(doc.createNode(`Wheel${id}`).setTranslation(hub).setMesh(mesh))
    return { id, hub, mesh }
  })

  for (const m of rawTransformed) {
    if (!m.positions.length || !m.indices?.length) continue
    if (!/Wheel/i.test(m.asmName)) continue
    let best = wheelMeshes[0], bestDist = Infinity
    for (const wc of wheelMeshes) {
      const d = Math.hypot(m.bounds.center[0] - wc.hub[0], m.bounds.center[1] - wc.hub[1], m.bounds.center[2] - wc.hub[2])
      if (d < bestDist) { bestDist = d; best = wc }
    }
    const relPos = new Float32Array(m.positions.length)
    for (let i = 0; i < relPos.length; i += 3) {
      relPos[i] = m.positions[i] - best.hub[0]
      relPos[i + 1] = m.positions[i + 1] - best.hub[1]
      relPos[i + 2] = m.positions[i + 2] - best.hub[2]
    }
    const maxDim = Math.max(m.bounds.size[1], m.bounds.size[2])
    let wMat = mats.caliper
    if (maxDim > .62) wMat = mats.tire
    else if (maxDim > .50) wMat = mats.rim
    else if (maxDim > .32 && m.bounds.size[0] < .10) wMat = mats.disc
    best.mesh.addPrimitive(buildPrimitive(doc, { ...m, positions: relPos, material: wMat }))
  }

  // Simplify only dense wheel meshes so CAD body/glass surfaces keep exact curvature
  await doc.transform(
    weld({ tolerance: 2e-4 }),
    simplify({ simplifier: MeshoptSimplifier, ratio: .24, error: .0035 }),
  )

  const groupDefs = {
    Body_paint: doc.createMesh('Body_paint_mesh'),
    Cabin_glazing: doc.createMesh('Cabin_glazing_mesh'),
    Rear_lighting: doc.createMesh('Rear_lighting_mesh'),
    Brightwork: doc.createMesh('Brightwork_mesh'),
    Exterior_trim: doc.createMesh('Exterior_trim_mesh'),
  }
  for (const [name, mesh] of Object.entries(groupDefs)) {
    scene.addChild(doc.createNode(name).setMesh(mesh))
  }

  for (const m of rawTransformed) {
    if (!m.positions.length || !m.indices?.length || /Wheel/i.test(m.asmName)) continue

    // Body & trim classification based on SolidWorks STEP indices & assembly names
    let targetMesh = groupDefs.Body_paint
    let mat = mats.body
    if (/Windows/i.test(m.asmName) || m.idx === 36 || m.idx === 38) {
      targetMesh = groupDefs.Cabin_glazing
      mat = mats.glass
    } else if (/Front Grid/i.test(m.asmName) || m.idx === 0 || m.idx === 3 || m.idx === 6 || m.idx === 21 || m.idx === 26) {
      targetMesh = groupDefs.Exterior_trim
      mat = mats.trim
    } else if (/Rear Bumper/i.test(m.asmName)) {
      if (m.idx === 41 || m.idx === 43) {
        targetMesh = groupDefs.Rear_lighting
        mat = mats.taillight
      } else {
        targetMesh = groupDefs.Exterior_trim
        mat = mats.diffuser
      }
    } else if (m.idx === 1 || m.idx === 4) {
      targetMesh = groupDefs.Rear_lighting
      mat = mats.taillight
    } else if (/Headlights/i.test(m.asmName)) {
      targetMesh = groupDefs.Exterior_trim
      mat = mats.headlight
    } else if (m.idx >= 7 && m.idx <= 17) {
      targetMesh = groupDefs.Brightwork
      mat = mats.badge
    }
    targetMesh.addPrimitive(buildPrimitive(doc, { ...m, material: mat }))
  }

  await doc.transform(
    prune(),
    dedup(),
    weld({ tolerance: 1e-4 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  )

  const io = new NodeIO().registerExtensions([EXTMeshoptCompression]).registerDependencies({
    'meshopt.decoder': MeshoptEncoder,
    'meshopt.encoder': MeshoptEncoder,
  })
  const outPath = 'public/models/tesla-roadster-crash.glb'
  await io.write(outPath, doc)
  const outBytes = fs.statSync(outPath).size
  const summary = getMeshPartsSummary(doc, 'roadster')
  console.log('Saved', outPath, `(${(outBytes / 1e6).toFixed(2)} MB)`, JSON.stringify(summary, null, 2))
}

if (onlyFlag === 'all' || onlyFlag === 'a45') await prepareA45()
if (onlyFlag === 'all' || onlyFlag === 'roadster') await prepareRoadster()
