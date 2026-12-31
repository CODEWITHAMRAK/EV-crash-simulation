import React, { useEffect, useMemo, useRef } from 'react'
import { useFrame, useLoader } from '@react-three/fiber'
import { Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const truckUrl = encodeURI('/models/Freightliner Cascadia dump truck gltf/Freightliner Cascadia dump truck.gltf')
export const truckDimensions = {
  length: 7.34,
  width: 2.67,
  height: 2.75,
  halfLength: 3.67,
  mass: 6500,
}
const truckWheelRadius = .481

export function Truck() {
  const { scene } = useLoader(GLTFLoader, truckUrl)
  const groupRef = useRef()
  const wheelAngle = useRef({ value: 0 })
  const prevX = useRef(null)
  const worldPos = useRef(new Vector3())

  const { model, materials } = useMemo(() => {
    const clone = scene.clone(true)
    clone.updateMatrixWorld(true)
    const clonedMats = []
    clone.traverse(obj => {
      if (obj.isLight) obj.visible = false
      if (!obj.isMesh) return
      obj.castShadow = obj.receiveShadow = true
      const m = obj.material.clone()
      m.envMapIntensity = (m.metalness ?? 0) > .3 ? 1.25 : .92
      if (m.map) m.map.anisotropy = 8
      if (m.normalMap) m.normalMap.anisotropy = 8
      if (m.roughnessMap) m.roughnessMap.anisotropy = 8
      const localMat = obj.matrixWorld.clone()
      const localInv = localMat.clone().invert()
      m.onBeforeCompile = shader => {
        shader.uniforms.wheelAngle = wheelAngle.current
        shader.uniforms.truckLocalMatrix = { value: localMat }
        shader.uniforms.truckLocalInv = { value: localInv }
        shader.vertexShader = 'uniform float wheelAngle;\nuniform mat4 truckLocalMatrix;\nuniform mat4 truckLocalInv;\n' +
          shader.vertexShader
            .replace(
              '#include <beginnormal_vertex>',
              `#include <beginnormal_vertex>
              vec3 tpNorm = (truckLocalMatrix * vec4(position, 1.0)).xyz;
              float wMaskN = 0.0;
              if (abs(tpNorm.x) > .102 && tpNorm.y < .148) {
                float dF = length(vec2(tpNorm.z - .4149, tpNorm.y - .0725));
                float dR1 = length(vec2(tpNorm.z + .1285, tpNorm.y - .0725));
                float dR2 = length(vec2(tpNorm.z + .4249, tpNorm.y - .0725));
                if (min(dF, min(dR1, dR2)) < .076) wMaskN = 1.0;
              }
              if (wMaskN > .5) {
                float cN = cos(wheelAngle);
                float sN = sin(wheelAngle);
                vec3 tn = mat3(truckLocalMatrix) * objectNormal;
                vec3 rn = vec3(tn.x, tn.y * cN - tn.z * sN, tn.y * sN + tn.z * cN);
                objectNormal = normalize(mat3(truckLocalInv) * rn);
              }`
            )
            .replace(
              '#include <begin_vertex>',
              `#include <begin_vertex>
              vec3 tp = (truckLocalMatrix * vec4(position, 1.0)).xyz;
              float cz = 99.0;
              if (abs(tp.x) > .102 && tp.y < .148) {
                if (length(vec2(tp.z - .4149, tp.y - .0725)) < .076) cz = .4149;
                else if (length(vec2(tp.z + .1285, tp.y - .0725)) < .076) cz = -.1285;
                else if (length(vec2(tp.z + .4249, tp.y - .0725)) < .076) cz = -.4249;
              }
              if (cz < 10.0) {
                float cW = cos(wheelAngle);
                float sW = sin(wheelAngle);
                float dy = tp.y - .0725;
                float dz = tp.z - cz;
                tp.y = .0725 + dy * cW - dz * sW;
                tp.z = cz + dy * sW + dz * cW;
                transformed = (truckLocalInv * vec4(tp, 1.0)).xyz;
              }`
            )
      }
      m.customProgramCacheKey = () => 'truck-wheel-spin'
      obj.material = m
      clonedMats.push(m)
    })
    return { model: clone, materials: clonedMats }
  }, [scene])

  useEffect(() => () => {
    for (const m of materials) m.dispose()
  }, [materials])

  useFrame(() => {
    if (!groupRef.current) return
    const x = groupRef.current.getWorldPosition(worldPos.current).x
    if (prevX.current !== null) {
      const dx = x - prevX.current
      wheelAngle.current.value += dx / truckWheelRadius
    }
    prevX.current = x
  })

  return <group ref={groupRef} position={[-.087, 0, 0]} rotation={[0, Math.PI / 2, 0]} scale={6.5} userData={{ label: 'Freightliner Cascadia' }}>
    <primitive object={model}/>
  </group>
}
