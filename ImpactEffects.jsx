import React, { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Color, Object3D, Quaternion, Vector3 } from 'three'

const SHARD_COUNT = 72

function seededRandom(seedStart) {
  let s = seedStart >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * Instanced impact debris shards (shattered glass + composite trim) triggered cleanly on crash contact.
 */
export function ImpactEffects({ impactStamp = 0, scenarioId = 'full', vehicleVisual, speed = 50 }) {
  const shardMesh = useRef()
  const dummy = useMemo(() => new Object3D(), [])
  const worldPos = useRef(new Vector3())
  const worldQuat = useRef(new Quaternion())
  const dirVec = useRef(new Vector3())
  const lastStamp = useRef(0)

  const shards = useMemo(
    () =>
      Array.from({ length: SHARD_COUNT }, () => ({
        active: false,
        x: 0, y: -5, z: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0,
        vrx: 0, vry: 0, vrz: 0,
        sx: .03, sy: .01, sz: .03,
      })),
    [],
  )

  useLayoutEffect(() => {
    if (!shardMesh.current) return
    const rand = seededRandom(409)
    const palette = [new Color('#d5e3e8'), new Color('#1f2629'), new Color('#aeb9be'), new Color('#293439')]
    for (let i = 0; i < SHARD_COUNT; i++) {
      shardMesh.current.setColorAt(i, palette[i % palette.length])
      dummy.position.set(0, -10, 0)
      dummy.scale.setScalar(0)
      dummy.updateMatrix()
      shardMesh.current.setMatrixAt(i, dummy.matrix)
      shards[i].sx = .018 + rand() * .038
      shards[i].sy = .004 + rand() * .010
      shards[i].sz = .018 + rand() * .036
    }
    if (shardMesh.current.instanceColor) shardMesh.current.instanceColor.needsUpdate = true
    shardMesh.current.instanceMatrix.needsUpdate = true
  }, [dummy, shards])

  useFrame((_, rawDelta) => {
    const dt = Math.min(.04, rawDelta)
    if (impactStamp !== lastStamp.current) {
      lastStamp.current = impactStamp
      if (impactStamp === 0) {
        for (let i = 0; i < SHARD_COUNT; i++) {
          shards[i].active = false
          dummy.position.set(0, -10, 0)
          dummy.scale.setScalar(0)
          dummy.updateMatrix()
          shardMesh.current?.setMatrixAt(i, dummy.matrix)
        }
        if (shardMesh.current) shardMesh.current.instanceMatrix.needsUpdate = true
        return
      }

      if (vehicleVisual?.current) {
        vehicleVisual.current.getWorldPosition(worldPos.current)
        vehicleVisual.current.getWorldQuaternion(worldQuat.current)
        const rand = seededRandom(1799 + impactStamp * 97)
        const isSide = scenarioId === 'sideTruck'
        const isRear = scenarioId === 'rearTruck'
        const localHit = isSide ? new Vector3(.15, .58, .86) : isRear ? new Vector3(-2.15, .58, 0) : new Vector3(2.15, .58, 0)
        localHit.applyQuaternion(worldQuat.current).add(worldPos.current)
        const speedScale = .55 + Math.min(1.5, speed / 60)

        for (let i = 0; i < SHARD_COUNT; i++) {
          const sh = shards[i]
          sh.active = true
          sh.x = localHit.x + (rand() - .5) * .65
          sh.y = Math.max(.12, localHit.y + (rand() - .35) * .55)
          sh.z = localHit.z + (rand() - .5) * 1.15
          dirVec.current.set(
            (isSide ? (rand() - .4) : isRear ? (rand() * .9 + .25) : -(rand() * .95 + .15)) * 4.2,
            1.4 + rand() * 3.8,
            (isSide ? -(rand() * .85 + .25) : (rand() - .5) * 1.8) * 3.6,
          )
          dirVec.current.applyQuaternion(worldQuat.current).multiplyScalar(speedScale)
          sh.vx = dirVec.current.x
          sh.vy = Math.max(.8, dirVec.current.y)
          sh.vz = dirVec.current.z
          sh.rx = rand() * Math.PI
          sh.ry = rand() * Math.PI
          sh.rz = rand() * Math.PI
          sh.vrx = (rand() - .5) * 16
          sh.vry = (rand() - .5) * 16
          sh.vrz = (rand() - .5) * 16
        }
      }
    }

    if (shardMesh.current && impactStamp > 0) {
      let dirty = false
      for (let i = 0; i < SHARD_COUNT; i++) {
        const sh = shards[i]
        if (!sh.active) continue
        sh.vy -= 9.81 * dt
        sh.x += sh.vx * dt
        sh.y += sh.vy * dt
        sh.z += sh.vz * dt
        sh.rx += sh.vrx * dt
        sh.ry += sh.vry * dt
        sh.rz += sh.vrz * dt

        if (sh.y <= .014) {
          sh.y = .014
          if (Math.abs(sh.vy) > .45) {
            sh.vy = -sh.vy * .28
            sh.vx *= .72
            sh.vz *= .72
            sh.vrx *= .65
            sh.vry *= .65
            sh.vrz *= .65
          } else {
            sh.vy = 0
            sh.vx *= Math.max(0, 1 - 6 * dt)
            sh.vz *= Math.max(0, 1 - 6 * dt)
            sh.vrx *= .8
            sh.vry *= .8
            sh.vrz *= .8
            if (Math.hypot(sh.vx, sh.vz) < .03) sh.active = false
          }
        }
        dummy.position.set(sh.x, sh.y, sh.z)
        dummy.rotation.set(sh.rx, sh.ry, sh.rz)
        dummy.scale.set(sh.sx, sh.sy, sh.sz)
        dummy.updateMatrix()
        shardMesh.current.setMatrixAt(i, dummy.matrix)
        dirty = true
      }
      if (dirty) shardMesh.current.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <instancedMesh ref={shardMesh} args={[undefined, undefined, SHARD_COUNT]} castShadow frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]}/>
      <meshPhysicalMaterial roughness={.22} metalness={.18} clearcoat={.85} clearcoatRoughness={.1}/>
    </instancedMesh>
  )
}
