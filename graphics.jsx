import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useLoader, useThree } from '@react-three/fiber'
import { Environment, Lightformer } from '@react-three/drei'
import {
  ClampToEdgeWrapping,
  EquirectangularReflectionMapping,
  HalfFloatType,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from 'three'
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

function ReflectionProbe({ intensity = .92 }) {
  const hdr = useLoader(RGBELoader, '/materials/impact-bay.hdr')
  const scene = useThree(state => state.scene)
  useLayoutEffect(() => {
    const previous = scene.environment
    const prevIntensity = scene.environmentIntensity
    hdr.mapping = EquirectangularReflectionMapping
    scene.environment = hdr
    scene.environmentIntensity = intensity
    return () => {
      scene.environment = previous
      scene.environmentIntensity = prevIntensity
    }
  }, [hdr, scene, intensity])
  return null
}

/**
 * Crisp HDR Three.js post-processing pipeline without smoky bloom haze:
 * HalfFloat multisampled target -> SMAA anti-aliasing -> ACES OutputPass.
 */
export function PostEffects() {
  const { gl, scene, camera, size } = useThree()
  const pixelRatio = Math.min(2, gl.getPixelRatio())

  const composer = useMemo(() => {
    const w = Math.max(1, size.width)
    const h = Math.max(1, size.height)
    const target = new WebGLRenderTarget(w, h, {
      type: HalfFloatType,
      samples: 4,
    })
    const comp = new EffectComposer(gl, target)
    comp.setPixelRatio(pixelRatio)
    comp.setSize(w, h)

    comp.addPass(new RenderPass(scene, camera))
    comp.addPass(new SMAAPass())
    comp.addPass(new OutputPass())

    return comp
  }, [gl, scene, camera])

  useLayoutEffect(() => {
    const w = Math.max(1, size.width)
    const h = Math.max(1, size.height)
    composer.setPixelRatio(pixelRatio)
    composer.setSize(w, h)
  }, [composer, size.width, size.height, pixelRatio])

  useEffect(() => () => {
    composer.dispose()
  }, [composer])

  useFrame(() => {
    composer.render()
  }, 1)

  return null
}

export function HallLighting({ vehicleVisual, impactStamp = 0 }) {
  const keyLight = useRef()
  const strobeLight = useRef()
  const worldPos = useRef(new Vector3())
  const lastStamp = useRef(0)
  const flashAge = useRef(99)

  useFrame((_, delta) => {
    if (impactStamp !== lastStamp.current) {
      lastStamp.current = impactStamp
      if (impactStamp > 0) flashAge.current = 0
    }

    if (keyLight.current && vehicleVisual?.current) {
      vehicleVisual.current.getWorldPosition(worldPos.current)
      const cx = Math.max(-18, Math.min(10, worldPos.current.x + .5))
      const cz = Math.max(-8, Math.min(8, worldPos.current.z))
      keyLight.current.position.set(cx - 4.2, 9.2, cz + 5.2)
      keyLight.current.target.position.set(cx, 0, cz)
      keyLight.current.target.updateMatrixWorld()
    }

    if (strobeLight.current) {
      flashAge.current += delta
      const intensity = flashAge.current < .32 ? 26 * Math.exp(-flashAge.current * 20) : 0
      strobeLight.current.intensity = intensity
    }
  })

  return <>
    <color attach="background" args={['#cfd6d8']}/>
    <fog attach="fog" args={['#cfd6d8', 58, 130]}/>
    <ReflectionProbe intensity={.96}/>
    <hemisphereLight args={['#eef5fc', '#8e9396', .52]}/>
    <directionalLight
      ref={keyLight}
      castShadow
      position={[-4.2, 9.2, 5.2]}
      intensity={1.95}
      color="#fff7ea"
      shadow-mapSize={[2048, 2048]}
      shadow-normalBias={.014}
      shadow-bias={-.0001}
      shadow-camera-near={1}
      shadow-camera-far={28}
      shadow-camera-left={-9.5}
      shadow-camera-right={9.5}
      shadow-camera-top={7.5}
      shadow-camera-bottom={-7.5}
    />
    <directionalLight position={[6, 10, -7]} intensity={.55} color="#dcebf7"/>
    <pointLight ref={strobeLight} position={[2.5, 5.8, 0]} distance={24} decay={1.6} intensity={0} color="#f5f9ff"/>
  </>
}

export function StudioLighting() {
  return <>
    <Environment resolution={256} frames={1}>
      <color attach="background" args={['#1d2629']}/>
      <Lightformer form="rect" intensity={3.2} color="#ffffff" position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[12, 3.2, 1]}/>
      <Lightformer form="rect" intensity={2.1} color="#e7f2fa" position={[-6, 3.2, 5]} rotation={[0, Math.PI / 4, 0]} scale={[8, 2.2, 1]}/>
      <Lightformer form="rect" intensity={1.9} color="#fff5ea" position={[6, 3.4, -4]} rotation={[0, -Math.PI * .65, 0]} scale={[7, 2.0, 1]}/>
      <Lightformer form="ring" intensity={1.2} color="#dce8ed" position={[0, 1.5, 7]} scale={[5, 5, 1]}/>
    </Environment>
    <hemisphereLight args={['#f4f8fc', '#7d878b', .62]}/>
    <directionalLight
      castShadow
      position={[5, 8, 6]}
      intensity={1.9}
      color="#fffaf0"
      shadow-mapSize={[2048, 2048]}
      shadow-normalBias={.012}
      shadow-bias={-.0001}
      shadow-camera-left={-7}
      shadow-camera-right={7}
      shadow-camera-top={6}
      shadow-camera-bottom={-6}
    />
    <directionalLight position={[-5, 4, -5]} intensity={.72} color="#d6e7f5"/>
  </>
}

const floorNormal = new Vector2(.32, .32)
const steelNormal = new Vector2(.58, .58)
export function Surface({ asset, size, tile, position, rotation = [0, 0, 0], color = 'white', floor = false, shadow = !floor, metal = false, roughness = null }) {
  const geometry = useRef()
  const extension = asset === 'impact_plate' ? 'png' : 'jpg'
  const paths = ['Diffuse', 'nor_gl', 'Rough'].map(map => '/materials/' + asset + '_' + map + '.' + extension)
  if (floor) paths.push('/materials/hall-floor-ao.png')
  const [map, normal, roughnessMap, ao] = useLoader(TextureLoader, paths)
  const gl = useThree(state => state.gl)

  useLayoutEffect(() => {
    map.colorSpace = SRGBColorSpace
    const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy())
    for (const t of [map, normal, roughnessMap]) {
      t.wrapS = t.wrapT = RepeatWrapping
      t.anisotropy = aniso
      t.needsUpdate = true
    }
    const geo = geometry.current
    const { position: p, normal: n, uv } = geo.attributes
    if (ao) {
      ao.wrapS = ao.wrapT = ClampToEdgeWrapping
      ao.needsUpdate = true
      const uv1 = uv.clone()
      for (let i = 0; i < p.count; i++) {
        uv1.setXY(
          i,
          Math.max(0, Math.min(1, p.getX(i) / 54 + .5)),
          Math.max(0, Math.min(1, .5 - p.getZ(i) / 36)),
        )
      }
      geo.setAttribute('uv1', uv1)
      ao.channel = 1
    }
    for (let i = 0; i < p.count; i++) {
      const nx = n.getX(i), ny = n.getY(i)
      const u = nx ? -nx * p.getZ(i) : ny ? p.getX(i) : n.getZ(i) * p.getX(i)
      uv.setXY(i, u / tile, (ny ? -ny * p.getZ(i) : p.getY(i)) / tile)
    }
    uv.needsUpdate = true
  }, [map, normal, roughnessMap, ao, gl, tile, size[0], size[1], size[2]])

  return <mesh position={position} rotation={rotation} castShadow={shadow} receiveShadow>
    <boxGeometry ref={geometry} args={size}/>
    <meshStandardMaterial
      color={color}
      map={map}
      normalMap={normal}
      roughnessMap={roughnessMap}
      aoMap={ao || null}
      roughness={roughness ?? (metal ? .74 : .78)}
      metalness={metal ? .62 : 0}
      normalScale={metal ? steelNormal : floorNormal}
    />
  </mesh>
}
