import React, { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, Quaternion, Vector3 } from 'three'
import { frontWheelSetback, maxCrush } from './crushResponse.js'
import { vehicles } from './vehicle.js'

function decalTexture(width, height, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d'))
  return new CanvasTexture(canvas)
}

function Decal({ texture, position, width, length, opacity = 1 }) {
  return <mesh position={position} rotation={[-Math.PI/2,0,0]}>
    <planeGeometry args={[length,width]}/>
    <meshBasicMaterial map={texture} transparent opacity={opacity} depthWrite={false}
      polygonOffset polygonOffsetFactor={-1} toneMapped={false}/>
  </mesh>
}

export function RubberMarks({ spec = vehicles.octavia }) {
  const texture = useMemo(() => decalTexture(1024,64,ctx => {
    // Broken, overlapping streaks left by earlier runs.
    let seed = 181
    function random() {
      seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
    for (let i = 0; i < 360; i++) {
      const x = random()*940, y = 5+random()*50
      const end = x+8+random()*92
      const fade = ctx.createLinearGradient(x,0,end,0)
      fade.addColorStop(0,'transparent')
      fade.addColorStop(.55,'rgba(23,22,20,.32)')
      fade.addColorStop(1,'transparent')
      ctx.fillStyle = fade
      ctx.fillRect(x,y,end-x,.6+random()*2)
    }
  }),[])
  useEffect(() => () => texture.dispose(),[texture])
  const halfTrack = Math.abs(spec.wheelMounts[1].z)
  return <>{[-halfTrack, halfTrack].map((z,i) => <Decal key={z} texture={texture} position={[-4+i*.6,.002,z]}
    length={17-i} width={.32} opacity={.64}/>)}</>
}

/**
 * Dynamic world-space tire skid trail canvas covering x in [-18, +14], z in [-8, +8].
 * Stamps grounded rubber streaks wherever the active car's 4 wheels slide/brake after impact.
 */
export function SkidTrails({ vehicleVisual, impactStamp = 0, spec = vehicles.octavia }) {
  const { canvas, ctx, texture } = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = 1024
    c.height = 512
    const context = c.getContext('2d')
    const tex = new CanvasTexture(c)
    return { canvas: c, ctx: context, texture: tex }
  }, [])

  const prevWheels = useRef([null, null, null, null])
  const lastStamp = useRef(0)
  const worldPos = useRef(new Vector3())
  const worldQuat = useRef(new Quaternion())
  const tmp = useRef(new Vector3())
  const mounts = spec.wheelMounts

  useEffect(() => () => texture.dispose(), [texture])

  useFrame(() => {
    if (impactStamp !== lastStamp.current) {
      lastStamp.current = impactStamp
      if (impactStamp === 0) {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        prevWheels.current = [null, null, null, null]
        texture.needsUpdate = true
        return
      }
    }
    if (impactStamp === 0 || !vehicleVisual?.current) return

    vehicleVisual.current.getWorldPosition(worldPos.current)
    vehicleVisual.current.getWorldQuaternion(worldQuat.current)
    let painted = false

    for (let i = 0; i < mounts.length; i++) {
      const m = mounts[i]
      tmp.current.set(m.x, 0, m.z).applyQuaternion(worldQuat.current).add(worldPos.current)
      const u = ((tmp.current.x + 18) / 32) * canvas.width
      const v = ((tmp.current.z + 8) / 16) * canvas.height
      const prev = prevWheels.current[i]
      if (prev && tmp.current.y < .45) {
        const dist = Math.hypot(u - prev.u, v - prev.v)
        if (dist >= 1.5 && dist < 80) {
          ctx.strokeStyle = 'rgba(18, 20, 22, 0.34)'
          ctx.lineWidth = 7
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(prev.u, prev.v)
          ctx.lineTo(u, v)
          ctx.stroke()
          painted = true
          prevWheels.current[i] = { u, v }
        }
      } else {
        prevWheels.current[i] = { u, v }
      }
    }
    if (painted) texture.needsUpdate = true
  })

  return (
    <mesh position={[-2, .0035, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[32, 16]}/>
      <meshBasicMaterial map={texture} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-1}/>
    </mesh>
  )
}

export function UnderbodyShade({ crush, vehicleVisual, wheelStates, spec = vehicles.octavia }) {
  const root = useRef()
  const frontLeft = useRef()
  const frontRight = useRef()
  const rearGroup = useRef()
  const belly = useRef()
  const worldPos = useRef(new Vector3())
  const worldQuat = useRef(new Quaternion())
  const fwd = useRef(new Vector3())

  const mounts = spec.wheelMounts
  const rearX = mounts[0].x
  const frontX = mounts[1].x
  const rearZ = Math.abs(mounts[0].z)
  const frontZ = Math.abs(mounts[1].z)

  useFrame(() => {
    if (vehicleVisual?.current && root.current) {
      vehicleVisual.current.getWorldPosition(worldPos.current)
      vehicleVisual.current.getWorldQuaternion(worldQuat.current)
      fwd.current.set(1, 0, 0).applyQuaternion(worldQuat.current)
      root.current.position.set(worldPos.current.x, 0, worldPos.current.z)
      root.current.rotation.y = Math.atan2(-fwd.current.z, fwd.current.x)
    }
    const c = crush.current
    const depthC = (typeof c === 'number' ? c : c.center) * maxCrush
    const depthL = (typeof c === 'number' ? c : c.left) * maxCrush
    const depthR = (typeof c === 'number' ? c : c.right) * maxCrush
    const rearD = typeof c === 'number' ? 0 : (c.rear ?? 0)
    const sideD = typeof c === 'number' ? 0 : (c.side ?? 0)
    frontLeft.current.position.x = frontX - frontWheelSetback(depthL)
    frontRight.current.position.x = frontX - frontWheelSetback(depthR)
    belly.current.scale.set(1 - (depthC + rearD) / spec.length, 1, 1 - sideD / (spec.width + .4))
    belly.current.position.set((-depthC + rearD) / 2, 0, -sideD / 2)

    if (wheelStates?.current && rearGroup.current) {
      const rearLift = Math.max(0, -(wheelStates.current[0]?.compression ?? 0) - .12, -(wheelStates.current[2]?.compression ?? 0) - .12)
      const scale = Math.max(.55, 1 - rearLift * 1.4)
      rearGroup.current.scale.set(scale, 1, scale)
    }
  })

  const texture = useMemo(() => decalTexture(128,128,ctx => {
    const gradient = ctx.createRadialGradient(64,64,0,64,64,64)
    gradient.addColorStop(0,'rgba(8,10,12,.90)')
    gradient.addColorStop(.52,'rgba(10,12,14,.56)')
    gradient.addColorStop(1,'transparent')
    ctx.fillStyle = gradient
    ctx.fillRect(0,0,128,128)
  }),[])
  useEffect(() => () => texture.dispose(),[texture])

  const footprint = z => <Decal key={z} texture={texture} position={[0,.006,z]} length={.48} width={.36}/>
  return <group ref={root}>
    <group ref={belly}><Decal texture={texture} position={[0,.005,0]} length={spec.length + .35} width={spec.width + .50}/></group>
    <group ref={rearGroup} position={[rearX,0,0]}>{[-rearZ, rearZ].map(footprint)}</group>
    <group ref={frontLeft}>{footprint(-frontZ)}</group>
    <group ref={frontRight}>{footprint(frontZ)}</group>
  </group>
}
