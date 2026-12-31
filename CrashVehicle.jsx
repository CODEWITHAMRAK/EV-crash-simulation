import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useLoader } from '@react-three/fiber'
import { Color, DoubleSide, MeshDepthMaterial, MeshPhysicalMaterial, RGBADepthPacking } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { maxCrush, frontWheelSetback, rearWheelSetback } from './crushResponse.js'
import { vehicles } from './vehicle.js'
import { CabinInterior } from './CabinInterior.jsx'

const stages = ['Light', 'Medium', 'Severe']
const depths = [0, .12, .45, maxCrush]
const damagedRadiatorColor = new Color('#191c1e')

function toPhysicalMaterial(src, extra = {}) {
  const mat = new MeshPhysicalMaterial({
    color: src.color?.clone(),
    map: src.map || null,
    normalMap: src.normalMap || null,
    normalScale: src.normalScale?.clone(),
    roughnessMap: src.roughnessMap || null,
    metalnessMap: src.metalnessMap || null,
    emissive: src.emissive?.clone(),
    emissiveMap: src.emissiveMap || null,
    emissiveIntensity: src.emissiveIntensity ?? 1,
    roughness: src.roughness ?? .5,
    metalness: src.metalness ?? 0,
    opacity: src.opacity ?? 1,
    transparent: src.transparent ?? false,
    depthWrite: src.depthWrite ?? true,
    side: src.side,
    alphaTest: src.alphaTest ?? 0,
    ...extra,
  })
  mat.userData = { ...src.userData, _baseClearcoat: extra.clearcoat ?? 0 }
  return mat
}

function panelZone(mesh) {
  for (let node = mesh; node; node = node.parent) {
    if (/(?:^|\s)L(?:\.\d+)?$/.test(node.name)) return 'left'
    if (/(?:^|\s)R(?:\.\d+)?$/.test(node.name)) return 'right'
  }
  return 'center'
}

function classifyPart(mesh) {
  const matExtra = mesh.material?.userData?.crashPart
  if (matExtra) return matExtra
  if (/Privacy glass|WindowGlass/i.test(mesh.material?.name || '')) return 'Cabin_glazing'
  for (let p = mesh; p; p = p.parent) {
    if (['Cabin_glazing', 'Body_paint', 'Exterior_trim', 'Brightwork', 'Rear_lighting'].includes(p.name)) {
      return p.name
    }
  }
  return ''
}

function prepareCar(scene, spec) {
  const model = scene.clone(true)
  model.updateMatrixWorld(true)
  const damage = { value: 0 }
  const leftDamage = { value: 0 }
  const rightDamage = { value: 0 }
  const sideDamage = { value: 0 }
  const sideWidth = { value: .45 }
  const rearDamage = { value: 0 }
  const rearSetbackU = { value: 0 }
  const xrayFlag = { value: 0 }
  const materialEntries = []
  const materials = new Map()
  const panels = []
  const depthMaterials = []

  const halfLen = (spec.length / 2).toFixed(4)
  const sideCenter = (spec.sideImpactCenter ?? .15).toFixed(4)
  const frontStart = (spec.frontCrushStart ?? .92).toFixed(4)
  const rearStart = (spec.rearCrushStart ?? -1.00).toFixed(4)
  const rearSpan = Math.max(.45, spec.length / 2 + (spec.rearCrushStart ?? -1.00)).toFixed(4)
  const frontSpan = Math.max(.45, spec.length / 2 - (spec.frontCrushStart ?? .92)).toFixed(4)
  const rearAxleX = spec.wheelMounts[0].x.toFixed(4)
  const frontAxleX = spec.wheelMounts[1].x.toFixed(4)
  const rearR = (spec.wheelMounts[0].radius ?? spec.tireRadius).toFixed(4)
  const frontR = (spec.wheelMounts[1].radius ?? spec.tireRadius).toFixed(4)
  const rearArchRad = ((spec.wheelMounts[0].radius ?? spec.tireRadius) + .063).toFixed(4)
  const frontArchRad = ((spec.wheelMounts[1].radius ?? spec.tireRadius) + .065).toFixed(4)
  const halfBodyZ = (spec.width * .48).toFixed(4)
  const hoodLoY = (spec.height * .42).toFixed(4)
  const hoodHiY = (spec.height * .68).toFixed(4)
  const roofLoY = (spec.height * .72).toFixed(4)
  const roofHiY = (spec.height * .90).toFixed(4)
  const wsX = ((spec.hoodStart ?? .78) + .10).toFixed(4)

  const frontalProcVertexGlsl = spec.hasMorphs ? '' : `
    float ft = clamp((carPos.x - ${frontStart}) / ${frontSpan}, 0.0, 1.0);
    float sideZBlend = smoothstep(-.35, .35, carPos.z);
    float fZoneCrush = mix(crushLeft, crushRight, sideZBlend);
    fZoneCrush = mix(fZoneCrush, crushDepth, 1.0 - smoothstep(.15, .65, abs(carPos.z)));
    float targetNoseX = ${halfLen} - fZoneCrush;
    float cNewX = min(targetNoseX, carPos.x - fZoneCrush * pow(ft, 1.25));
    ${spec.id === 'a45' ? `
    // The wheel arch travels with its wheel. Compress the metal ahead of it
    // and ease the displacement into the door behind it.
    float setback = max(0.0, .48 * ((fZoneCrush - .12) / .80));
    float archTravel = setback * smoothstep(.18, ${frontAxleX} - ${frontArchRad}, carPos.x);
    float ahead = clamp((carPos.x - ${frontAxleX} - ${frontArchRad}) /
      (${halfLen} - ${frontAxleX} - ${frontArchRad}), 0.0, 1.0);
    float outer = smoothstep(.46, .68, abs(carPos.z)) * (1.0 - smoothstep(.71, 1.04, carPos.y));
    cNewX = mix(cNewX, carPos.x - mix(archTravel, fZoneCrush, ahead), outer);
    ` : ''}
    transformed.x += (cNewX - carPos.x) / carLocalScale;
    float fHoodMask = sin(ft * 3.14159) * smoothstep(${hoodLoY}, ${hoodHiY}, carPos.y) * smoothstep(${frontStart}, ${frontStart} + .22, carPos.x);
    transformed.y += (fZoneCrush * .15 * fHoodMask) / carLocalScale;
    if (fZoneCrush > .04 && carPos.x > ${frontStart} - .15 && abs(carPos.z) > .42) {
      float fSb = max(0.0, .48 * ((fZoneCrush - .12) / .80));
      float dxFW = cNewX - (${frontAxleX} - fSb);
      float dyFW = carPos.y - ${frontR};
      float radFW = length(vec2(dxFW, dyFW));
      float fRelief = max(0.0, ${frontArchRad} - radFW);
      transformed.z += (sign(carPos.z) * fRelief * .48) / carLocalScale;
      transformed.y += (fRelief * .38) / carLocalScale;
    }
  `

  // Shared across all non-wheel exterior panels so fenders, doors, pillars, and trim deform seamlessly together.
  const sideRearVertexGlsl = `
    ${frontalProcVertexGlsl}
    float poleEnv = exp(-pow(abs(carPos.x - ${sideCenter}) / max(.25, sideWidth * 1.15), 2.0));
    float sideMask = smoothstep(.20, ${halfBodyZ}, carPos.z);
    float indentZ = sideCrush * poleEnv * sideMask;
    transformed.z -= indentZ / carLocalScale;
    float roofRack = smoothstep(${roofLoY}, ${roofHiY}, carPos.y) * sideCrush * .09 * poleEnv;
    transformed.z -= roofRack / carLocalScale;
    transformed.y += (sideCrush * .09 * poleEnv * sideMask * sin((carPos.y - .55) * 7.5)) / carLocalScale;

    float rt = clamp((${rearStart} - carPos.x) / ${rearSpan}, 0.0, 1.0);
    float rNewX = max(-${halfLen} + rearCrush, carPos.x + rearCrush * pow(rt, 1.1));
    transformed.x += (rNewX - carPos.x) / carLocalScale;
    float trunkFold = sin(rt * 3.14159) * smoothstep(${hoodLoY}, ${hoodHiY}, carPos.y) * smoothstep(-${halfLen}, -${halfLen} + .30, carPos.x) * (1.0 - smoothstep(${rearStart} - .30, ${rearStart}, carPos.x));
    transformed.y += (rearCrush * .14 * trunkFold) / carLocalScale;
    float cPillar = smoothstep(${rearStart} - .55, ${rearStart} - .15, carPos.x) * (1.0 - smoothstep(${rearStart} + .35, ${rearStart} + .65, carPos.x)) * smoothstep(${roofLoY}, ${roofHiY}, carPos.y);
    transformed.y += (rearCrush * .045 * cPillar * sin(carPos.x * 16.0)) / carLocalScale;
    transformed.z += (sign(carPos.z) * rearCrush * .055 * sin(rt * 3.14159) * smoothstep(.50, ${halfBodyZ}, abs(carPos.z))) / carLocalScale;

    if (rearCrush > .04 && carPos.x < ${rearStart} + .25 && abs(carPos.z) > .45) {
      float dxW = rNewX - (${rearAxleX} + rearSetback);
      float dyW = carPos.y - ${rearR};
      float radW = length(vec2(dxW, dyW));
      float archRelief = max(0.0, ${rearArchRad} - radW);
      transformed.z += (sign(carPos.z) * archRelief * .45) / carLocalScale;
      transformed.y += (archRelief * .35) / carLocalScale;
    }
  `

  model.traverse(mesh => {
    if (!mesh.isMesh) return
    const original = mesh.material
    if (spec.id === 'octavia' && original?.name === 'Cabin charcoal') {
      mesh.visible = false
      return
    }
    let isWheel = false
    for (let p = mesh; p; p = p.parent) {
      if (/^Wheel[0-3]$/.test(p.name)) isWheel = true
    }
    const partName = classifyPart(mesh)
    const isCabinGlass = partName === 'Cabin_glazing'
    const isBodyPaint = partName === 'Body_paint'
    const isRearLight = partName === 'Rear_lighting'

    if (isCabinGlass) {
      const m = toPhysicalMaterial(original, {
        clearcoat: 1.0,
        clearcoatRoughness: .04,
        reflectivity: .95,
        ior: 1.52,
        envMapIntensity: 1.35,
      })
      const carLocalMatrix = mesh.matrixWorld.clone()
      const carLocalScale = carLocalMatrix.elements[0] || 1
      m.onBeforeCompile = shader => {
        shader.uniforms.crushDepth = damage
        shader.uniforms.crushLeft = leftDamage
        shader.uniforms.crushRight = rightDamage
        shader.uniforms.sideCrush = sideDamage
        shader.uniforms.sideWidth = sideWidth
        shader.uniforms.rearCrush = rearDamage
        shader.uniforms.xrayFlag = xrayFlag
        shader.uniforms.carLocalMatrix = { value: carLocalMatrix }
        shader.uniforms.carLocalScale = { value: carLocalScale }
        shader.vertexShader = 'uniform float crushDepth;\nuniform float crushLeft;\nuniform float crushRight;\nuniform float sideCrush;\nuniform float sideWidth;\nuniform float rearCrush;\nuniform mat4 carLocalMatrix;\nuniform float carLocalScale;\nvarying vec3 vCabinPos;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            vec3 carPos = (carLocalMatrix * vec4(position, 1.0)).xyz;
            vCabinPos = carPos;
            float severe = smoothstep(.35, .88, crushDepth);
            float wsMask = smoothstep(.20, .50, carPos.x) * (1.0 - smoothstep(.85, ${frontStart} + .32, carPos.x)) * (1.0 - smoothstep(.55, .78, abs(carPos.z)));
            float sideBias = mix(crushRight, crushLeft, step(carPos.z, 0.0)) / max(.001, max(crushLeft, crushRight));
            transformed.y -= (severe * wsMask * (.025 + .015 * sideBias)) / carLocalScale;
            transformed.x -= (severe * wsMask * .018) / carLocalScale;
            float sPoleEnv = exp(-pow(abs(carPos.x - ${sideCenter}) / max(.25, sideWidth * 1.15), 2.0));
            transformed.z -= (sideCrush * sPoleEnv * smoothstep(.45, ${halfBodyZ}, carPos.z) * .75) / carLocalScale;
            float rt = clamp((${rearStart} - carPos.x) / ${rearSpan}, 0.0, 1.0);
            float rGlassX = max(-${halfLen} + rearCrush, carPos.x + rearCrush * pow(rt, 1.1));
            transformed.x += (rGlassX - carPos.x) / carLocalScale;`
          )
        shader.fragmentShader = 'uniform float crushDepth;\nuniform float crushLeft;\nuniform float crushRight;\nuniform float sideCrush;\nuniform float rearCrush;\nuniform float xrayFlag;\nvarying vec3 vCabinPos;\n' +
          shader.fragmentShader
            .replace(
              '#include <color_fragment>',
              `#include <color_fragment>
              float asym = clamp((crushLeft - crushRight) * 1.4, -.35, .35);
              vec2 wuv = vec2((vCabinPos.x - ${wsX}) * 1.35, vCabinPos.z + asym * .9);
              float rad = length(wuv);
              float ang = atan(wuv.y, wuv.x);
              float rays = abs(sin(ang * 13.0 + sin(rad * 18.0) * 1.4 + sin(ang * 5.0) * .5));
              float rings = abs(sin(rad * 32.0 + 1.2 * sin(ang * 7.0)));
              float web = max(exp(-rays * 22.0), .8 * exp(-rings * 18.0));
              float glassDmg = max(smoothstep(.26, .74, crushDepth), smoothstep(.26, .52, sideCrush) * smoothstep(.15, .55, vCabinPos.z) * .65);
              float wsArea = smoothstep(.15, .38, vCabinPos.x) * (1.0 - smoothstep(.58, .78, abs(vCabinPos.z)));
              float crack = web * smoothstep(glassDmg * 1.25, .02, rad) * glassDmg * wsArea;

              float sideGlassArea = smoothstep(${rearStart} + .05, ${rearStart} + .35, vCabinPos.x) * (1.0 - smoothstep(.45, .68, vCabinPos.x)) * smoothstep(.55, .72, vCabinPos.z);
              vec2 suv = vec2(vCabinPos.x - ${sideCenter}, vCabinPos.y - ${roofLoY});
              float sRad = length(suv);
              float sAng = atan(suv.y, suv.x);
              float sWeb = max(exp(-abs(sin(sAng * 12.0 + sin(sRad * 14.0))) * 20.0), .75 * exp(-abs(sin(sRad * 30.0)) * 18.0));
              float sDmg = smoothstep(.08, .38, sideCrush);
              float sideWindowCrack = sWeb * smoothstep(sDmg * 1.10, .01, sRad) * sDmg * sideGlassArea;

              float rearGlassArea = (1.0 - smoothstep(${rearStart} - .35, ${rearStart} - .10, vCabinPos.x)) * (1.0 - smoothstep(.58, .76, abs(vCabinPos.z)));
              vec2 ruv = vec2((vCabinPos.x - (${rearStart} - .75)) * 1.2, vCabinPos.z);
              float rRad = length(ruv);
              float rAng = atan(ruv.y, ruv.x);
              float rWeb = max(exp(-abs(sin(rAng * 13.0 + sin(rRad * 16.0))) * 22.0), .75 * exp(-abs(sin(rRad * 28.0)) * 18.0));
              float rDmg = max(smoothstep(.20, .62, rearCrush), smoothstep(.30, .52, sideCrush) * smoothstep(.15, .55, vCabinPos.z) * .5);
              float rearCrack = rWeb * smoothstep(rDmg * 1.15, .02, rRad) * rDmg * rearGlassArea;

              float shatter = clamp(crack + sideWindowCrack + rearCrack, 0.0, 1.0) * (1.0 - xrayFlag);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .90, .93), shatter * .94);
              diffuseColor.a = mix(diffuseColor.a, .96, shatter * .88);`
            )
            .replace(
              '#include <roughnessmap_fragment>',
              `#include <roughnessmap_fragment>
              roughnessFactor = mix(roughnessFactor, .78, shatter);`
            )
      }
      m.customProgramCacheKey = () => 'crash-glazing-' + spec.id
      materialEntries.push({ source: original, material: m, isCabinGlass: true })
      mesh.material = m
    } else if (isBodyPaint) {
      const m = toPhysicalMaterial(original, {
        aoMap: null,
        clearcoat: 1.0,
        clearcoatRoughness: .065,
        ior: 1.5,
        reflectivity: .92,
        envMapIntensity: 1.18,
      })
      const carLocalMatrix = mesh.matrixWorld.clone()
      const carLocalScale = carLocalMatrix.elements[0] || 1
      m.onBeforeCompile = shader => {
        shader.uniforms.crushDepth = damage
        shader.uniforms.crushLeft = leftDamage
        shader.uniforms.crushRight = rightDamage
        shader.uniforms.sideCrush = sideDamage
        shader.uniforms.sideWidth = sideWidth
        shader.uniforms.rearCrush = rearDamage
        shader.uniforms.rearSetback = rearSetbackU
        shader.uniforms.xrayFlag = xrayFlag
        shader.uniforms.carLocalMatrix = { value: carLocalMatrix }
        shader.uniforms.carLocalScale = { value: carLocalScale }
        shader.vertexShader = 'uniform float crushDepth;\nuniform float crushLeft;\nuniform float crushRight;\nuniform float sideCrush;\nuniform float sideWidth;\nuniform float rearCrush;\nuniform float rearSetback;\nuniform mat4 carLocalMatrix;\nuniform float carLocalScale;\nvarying vec3 vBodyPos;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            vec3 carPos = (carLocalMatrix * vec4(position, 1.0)).xyz;
            vBodyPos = carPos;
            float cabDmg = smoothstep(.34, .86, crushDepth);
            float sideAmt = carPos.z < 0.0 ? smoothstep(.22, .85, crushLeft) : smoothstep(.22, .85, crushRight);
            float pillarMask = smoothstep(.05, .35, carPos.x) * (1.0 - smoothstep(.78, .98, carPos.x));
            float buckle = sin(carPos.x * 24.0 + carPos.y * 14.0) * .022 + sin(carPos.y * 30.0) * .010;
            transformed.z += (sign(carPos.z) * cabDmg * sideAmt * pillarMask * buckle) / carLocalScale;
            transformed.y += (cabDmg * sideAmt * pillarMask * (sin(carPos.x * 22.0) * .014)) / carLocalScale;
            transformed.x -= (cabDmg * sideAmt * pillarMask * .030 * smoothstep(.35, .80, carPos.x)) / carLocalScale;
            float roofMask = smoothstep(${roofLoY}, ${roofHiY}, carPos.y) * smoothstep(-.05, .22, carPos.x) * (1.0 - smoothstep(.45, .68, carPos.x));
            transformed.y += (cabDmg * sideAmt * roofMask * (.022 * sin(carPos.x * 24.0))) / carLocalScale;
            ${sideRearVertexGlsl}`
          )
        shader.fragmentShader = 'uniform float crushDepth;\nuniform float sideCrush;\nuniform float sideWidth;\nuniform float rearCrush;\nuniform float xrayFlag;\nvarying vec3 vBodyPos;\n' +
          shader.fragmentShader
            .replace(
              '#include <roughnessmap_fragment>',
              `#include <roughnessmap_fragment>
              roughnessFactor = .24;
              float cabCrease = smoothstep(.36, .86, crushDepth) * smoothstep(.18, .45, vBodyPos.x) * (1.0 - smoothstep(.78, .95, vBodyPos.x)) * (.35 + .65 * abs(sin(vBodyPos.x * 26.0 + vBodyPos.y * 16.0)));
              float frontWear = ${spec.hasMorphs ? '0.0' : `smoothstep(.12, .75, crushDepth) * smoothstep(${frontStart}, ${halfLen}, vBodyPos.x) * (.3 + .7 * abs(sin(vBodyPos.x * 20.0 + vBodyPos.z * 16.0)))`};
              float sideWear = smoothstep(.08, .45, sideCrush) * exp(-pow(abs(vBodyPos.x - ${sideCenter}) / max(.24, sideWidth * .85), 2.0)) * smoothstep(.40, ${halfBodyZ}, vBodyPos.z);
              float rearWear = smoothstep(.18, .65, rearCrush) * (1.0 - smoothstep(${rearStart} - .55, ${rearStart} - .20, vBodyPos.x)) * (.35 + .65 * abs(sin(vBodyPos.x * 22.0 + vBodyPos.z * 14.0)));
              float totalCrease = clamp(cabCrease + frontWear + sideWear + rearWear, 0.0, 1.0);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.17, .19, .21), totalCrease * .52);
              roughnessFactor = mix(roughnessFactor, .78, totalCrease * .68);`
            )
            .replace(
              '#include <lights_physical_fragment>',
              `#include <lights_physical_fragment>
              #ifdef USE_CLEARCOAT
                material.clearcoat = mix(material.clearcoat, 0.0, totalCrease * .92) * (1.0 - xrayFlag);
                material.clearcoatRoughness = mix(material.clearcoatRoughness, .65, totalCrease * .85);
              #endif`
            )
      }
      m.customProgramCacheKey = () => 'crash-body-paint-' + spec.id
      materialEntries.push({ source: original, material: m })
      mesh.material = m
    } else if (isWheel) {
      if (!materials.has(original)) {
        const m = original.clone()
        m.envMapIntensity = (m.metalness ?? 0) > .35 ? 1.32 : .74
        materials.set(original, m)
        materialEntries.push({ source: original, material: m })
      }
      mesh.material = materials.get(original)
    } else {
      const key = (mesh.name || mesh.uuid) + ':' + (isRearLight ? 'rear-light-' : '') + (original.userData.damageFinish || original.uuid)
      if (!materials.has(key)) {
        const mount = original.userData.damageFinish === 'mount'
        const lens = original.userData.damageFinish === 'lens'
        const hasWear = Boolean(original.userData.damageFinish && original.roughnessMap)
        const isPaintedPanel = hasWear && !mount && !lens
        const m = isPaintedPanel
          ? toPhysicalMaterial(original, {
              aoMap: null,
              clearcoat: 1.0,
              clearcoatRoughness: .065,
              ior: 1.5,
              reflectivity: .92,
              envMapIntensity: 1.18,
            })
          : original.clone()
        if (hasWear && !isPaintedPanel) m.aoMap = null
        const carLocalMatrix = mesh.matrixWorld.clone()
        const carLocalScale = carLocalMatrix.elements[0] || 1
        m.onBeforeCompile = shader => {
          shader.uniforms.crushDepth = damage
          shader.uniforms.crushLeft = leftDamage
          shader.uniforms.crushRight = rightDamage
          shader.uniforms.sideCrush = sideDamage
          shader.uniforms.sideWidth = sideWidth
          shader.uniforms.rearCrush = rearDamage
          shader.uniforms.rearSetback = rearSetbackU
          shader.uniforms.xrayFlag = xrayFlag
          shader.uniforms.carLocalMatrix = { value: carLocalMatrix }
          shader.uniforms.carLocalScale = { value: carLocalScale }
          shader.vertexShader = 'uniform float crushDepth;\nuniform float crushLeft;\nuniform float crushRight;\nuniform float sideCrush;\nuniform float sideWidth;\nuniform float rearCrush;\nuniform float rearSetback;\nuniform mat4 carLocalMatrix;\nuniform float carLocalScale;\nvarying vec3 vExtPos;\n' +
            shader.vertexShader.replace(
              '#include <begin_vertex>',
              `#include <begin_vertex>
              vec3 carPos = (carLocalMatrix * vec4(position, 1.0)).xyz;
              vExtPos = carPos;
              ${sideRearVertexGlsl}`
            )
          if (hasWear) {
            shader.fragmentShader = 'uniform float crushDepth;\nuniform float xrayFlag;\n' + shader.fragmentShader
              .replace(
                '#include <roughnessmap_fragment>',
                `#include <roughnessmap_fragment>
                float wear=texelRoughness.r*smoothstep(${lens ? '.17,.6' : '.12,.8'},crushDepth);
                diffuseColor.rgb=mix(diffuseColor.rgb,${lens ? 'vec3(.80,.84,.86)' : mount ? 'vec3(.065,.068,.07)' : 'vec3(.14,.15,.16)'},wear);
                roughnessFactor=mix(${!mount && !lens ? '.24' : 'roughnessFactor'},.81,wear);`
              )
              .replace(
                '#include <lights_physical_fragment>',
                `#include <lights_physical_fragment>
                #ifdef USE_CLEARCOAT
                  material.clearcoat = mix(material.clearcoat, 0.0, wear * .92) * (1.0 - xrayFlag);
                  material.clearcoatRoughness = mix(material.clearcoatRoughness, .65, wear * .85);
                #endif`
              )
          } else if (isRearLight) {
            shader.fragmentShader = 'uniform float rearCrush;\nvarying vec3 vExtPos;\n' +
              shader.fragmentShader.replace(
                '#include <roughnessmap_fragment>',
                `#include <roughnessmap_fragment>
                float lensDmg = smoothstep(.14, .58, rearCrush) * (1.0 - smoothstep(-${halfLen} + .30, -${halfLen} + .55, vExtPos.x));
                float crackLine = exp(-abs(sin(vExtPos.y * 42.0 + vExtPos.z * 31.0)) * 14.0);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.82, .85, .87), lensDmg * crackLine * .75);
                roughnessFactor = mix(roughnessFactor, .78, lensDmg);`
              )
          }
        }
        m.customProgramCacheKey = () => 'crash-ext-' + spec.id + '-' + key
        materials.set(key, m)
        materialEntries.push({ source: original, material: m })
      }
      mesh.material = materials.get(key)
    }

    mesh.castShadow = mesh.receiveShadow = true
    if (!spec.hasMorphs && !isWheel) {
      // GPU deformation can move a small trim mesh outside its original bounds.
      mesh.frustumCulled = false
      const surface = mesh.material
      const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
      depth.onBeforeCompile = shader => {
        const vertexOnly = { uniforms: shader.uniforms, vertexShader: shader.vertexShader, fragmentShader: '' }
        surface.onBeforeCompile(vertexOnly)
        shader.vertexShader = vertexOnly.vertexShader
      }
      depth.customProgramCacheKey = () => 'depth-' + surface.customProgramCacheKey()
      mesh.customDepthMaterial = depth
      depthMaterials.push(depth)
    }
    if (mesh.morphTargetDictionary) {
      panels.push({
        mesh,
        zone: panelZone(mesh),
        indices: stages.map(name => mesh.morphTargetDictionary[name]),
      })
    }
  })

  const wheels = [0, 1, 2, 3].map(i => {
    const wheel = model.getObjectByName('Wheel' + i)
    return {
      id: i,
      wheel,
      origin: wheel.position.clone(),
      baseScale: wheel.scale.clone(),
      front: wheel.position.x > 0,
      side: wheel.position.z < 0 ? -1 : 1,
      radius: spec.wheelMounts?.[i]?.radius ?? spec.tireRadius,
    }
  })

  const hoodNodes = []
  const radiatorNodes = []
  const radiatorMaterials = []
  const clonedRadMats = new Map()
  model.traverse(node => {
    if (/^Hood[_ ](skin|underside)$/.test(node.name)) {
      hoodNodes.push({ node, origin: node.position.clone() })
    }
    if (spec.id === 'octavia' && /^Bumper reinforcement$/.test(node.name)) {
      node.position.x -= .06
      node.scale.z = .82
    }
    if (/^Radiator[_ ](support|fin)/.test(node.name)) {
      if (spec.id === 'octavia') {
        node.scale.set(1, .84, .90)
        node.position.y += .06
      }
      radiatorNodes.push({ node, origin: node.position.clone() })
      node.traverse(child => {
        if (!child.isMesh) return
        if (!clonedRadMats.has(child.material)) {
          const orig = child.material
          const rm = orig.clone()
          clonedRadMats.set(orig, rm)
          materialEntries.push({ source: orig, material: rm })
          radiatorMaterials.push({
            material: rm,
            baseColor: rm.color.clone(),
            baseRoughness: rm.roughness,
          })
        }
        child.material = clonedRadMats.get(child.material)
      })
    }
  })

  return {
    model, materialEntries, depthMaterials, panels, wheels, hoodNodes, radiatorNodes, radiatorMaterials,
    damage, leftDamage, rightDamage, sideDamage, sideWidth, rearDamage, rearSetbackU, xrayFlag,
  }
}

function applyMorphDepth(mesh, indices, depth) {
  const weights = mesh.morphTargetInfluences
  weights.fill(0)
  if (depth <= 0) return
  const hi = depth <= depths[1] ? 1 : depth <= depths[2] ? 2 : 3
  const mix = (depth - depths[hi - 1]) / (depths[hi] - depths[hi - 1])
  if (hi > 1) weights[indices[hi - 2]] = 1 - mix
  weights[indices[hi - 1]] = mix
}

export function CrashVehicle({ spec = vehicles.octavia, vehicleVisual, xray, driverView = false, crush, wheelStates, hoodPop }) {
  const { scene } = useLoader(GLTFLoader, spec.modelUrl, loader => loader.setMeshoptDecoder(MeshoptDecoder))
  const {
    model, materialEntries, depthMaterials, panels, wheels, hoodNodes, radiatorNodes, radiatorMaterials,
    damage, leftDamage, rightDamage, sideDamage, sideWidth, rearDamage, rearSetbackU, xrayFlag,
  } = useMemo(() => prepareCar(scene, spec), [scene, spec.id])
  const lastDepths = useRef({ center: -1, left: -1, right: -1, side: -1, rear: -1 })

  useEffect(() => () => {
    for (const { material } of materialEntries) material.dispose()
    for (const depth of depthMaterials) depth.dispose()
  }, [materialEntries, depthMaterials])

  useLayoutEffect(() => {
    xrayFlag.value = xray ? 1 : 0
    for (const { source, material: m, isCabinGlass } of materialEntries) {
      // Alpha-cut grille and decals must occlude the engine from either side.
      const cutout = spec.id === 'a45' && /Grid_|_Logo1|_Engine_A1|_Cabin_A1/.test(source.name)
      const nextTransparent = xray || (source.transparent && !cutout)
      const nextSide = (isCabinGlass && driverView && !xray) ? DoubleSide : source.side
      const needsRecompile = m.transparent !== nextTransparent || m.side !== nextSide
      m.transparent = nextTransparent
      m.opacity = xray ? .042 : (isCabinGlass && driverView ? .10 : source.opacity)
      m.side = nextSide
      m.depthWrite = !xray && !(isCabinGlass && driverView) && (cutout || source.depthWrite)
      m.alphaTest = cutout && !xray ? .45 : source.alphaTest
      if (needsRecompile) m.needsUpdate = true
    }
    model.traverse(mesh => {
      if (!mesh.isMesh) return
      mesh.castShadow = !xray
      if (xray) mesh.raycast = () => {}
      else delete mesh.raycast
    })
  }, [model, materialEntries, xray, driverView])

  useFrame(() => {
    if (!vehicleVisual.current) return
    const raw = crush.current
    const depthC = Math.min(maxCrush, Math.max(0, (typeof raw === 'number' ? raw : raw.center) * maxCrush))
    const depthL = Math.min(maxCrush, Math.max(0, (typeof raw === 'number' ? raw : raw.left) * maxCrush))
    const depthR = Math.min(maxCrush, Math.max(0, (typeof raw === 'number' ? raw : raw.right) * maxCrush))
    const depthSide = Math.max(0, typeof raw === 'number' ? 0 : (raw.side ?? 0))
    const depthRear = Math.max(0, typeof raw === 'number' ? 0 : (raw.rear ?? 0))
    const rSetback = rearWheelSetback(depthRear)

    const prev = lastDepths.current
    if (depthC !== prev.center || depthL !== prev.left || depthR !== prev.right || depthSide !== prev.side || depthRear !== prev.rear) {
      prev.center = depthC
      prev.left = depthL
      prev.right = depthR
      prev.side = depthSide
      prev.rear = depthRear
      damage.value = Math.max(depthC, depthL, depthR)
      leftDamage.value = depthL
      rightDamage.value = depthR
      sideDamage.value = depthSide
      sideWidth.value = raw?.sideWidth ?? .45
      rearDamage.value = depthRear
      rearSetbackU.value = rSetback
      const zoneDepth = { center: depthC, left: depthL, right: depthR }
      for (const { mesh, zone, indices } of panels) {
        applyMorphDepth(mesh, indices, zoneDepth[zone])
      }
    }

    const popScale = Math.max(0, 1 - Math.max(0, depthC - .18) / .35)
    const popAngle = (hoodPop?.current ?? 0) * popScale
    if (hoodNodes.length) {
      const hinge = spec.hoodHinge || { x: .78, y: .92 }
      const px = hinge.x, py = hinge.y
      const cosA = Math.cos(popAngle), sinA = Math.sin(popAngle)
      for (const { node: hood, origin } of hoodNodes) {
        const rx = origin.x - px, ry = origin.y - py
        hood.rotation.z = popAngle
        hood.position.set(px + rx * cosA - ry * sinA, py + rx * sinA + ry * cosA, origin.z)
      }
    }

    if (radiatorNodes.length) {
      const radRatio = Math.min(1, Math.max(0, (depthC - .08) / (maxCrush - .08)))
      const asym = (depthL - depthR) * .28
      const tilt = .22 * (radRatio ** .85)
      const pushX = -.34 * radRatio
      const dropY = -.06 * radRatio
      const px = 1.73, py = .38
      const cosT = Math.cos(tilt), sinT = Math.sin(tilt)
      const offX = pushX + px * (1 - cosT) + py * sinT
      const offY = dropY + py * (1 - cosT) - px * sinT
      for (const { node, origin } of radiatorNodes) {
        node.position.set(origin.x + offX, origin.y + offY, origin.z)
        node.rotation.set(0, asym * radRatio, tilt)
      }
      for (const rm of radiatorMaterials) {
        rm.material.color.copy(rm.baseColor).lerp(damagedRadiatorColor, radRatio * .85)
        rm.material.roughness = rm.baseRoughness + (1 - rm.baseRoughness) * .65 * radRatio
      }
    }

    const states = wheelStates?.current
    for (const w of wheels) {
      const sideDepth = w.side < 0 ? depthL : depthR
      const archRatio = Math.min(1, Math.max(0, (sideDepth - .12) / (maxCrush - .12)))
      const ws = states?.[w.id]
      const rawComp = ws ? Math.max(-.12, ws.compression) : 0
      const comp = Math.min(.015, rawComp)
      const tireSquash = rawComp > .015 ? Math.max(.92, 1 - (rawComp - .015) * .9) : 1
      const setbackX = w.front ? -frontWheelSetback(sideDepth) : rSetback
      const squashOffset = (1 - tireSquash) * w.radius * .5
      const sideImpactPush = (depthSide > .05 && w.side > 0) ? -depthSide * .18 : 0
      w.wheel.position.set(w.origin.x + setbackX, w.origin.y + comp - squashOffset, w.origin.z + sideImpactPush)
      w.wheel.scale.set(w.baseScale.x, w.baseScale.y * tireSquash, w.baseScale.z)
      w.wheel.rotation.order = 'YXZ'
      w.wheel.rotation.y = w.front ? w.side * .12 * archRatio : (depthRear > .1 ? -w.side * .08 * Math.min(1, depthRear / .6) : 0)
      w.wheel.rotation.x = w.front ? -w.side * .10 * archRatio : 0
      w.wheel.rotation.z = -(ws?.spinAngle ?? 0)
    }
  }, -2)

  const hasProceduralInterior = (spec.id === 'octavia' || spec.id === 'roadster') && !xray
  return <>
    <primitive object={model}/>
    {hasProceduralInterior && <CabinInterior spec={spec} crush={crush} />}
  </>
}
