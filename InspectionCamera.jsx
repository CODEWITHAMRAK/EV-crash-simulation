import React, { useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { CameraControls, CameraControlsImpl } from '@react-three/drei'
import { Box3, Color, Vector3 } from 'three'
import { barrierFace, computeBatteryModules } from './crushResponse.js'
import { vehicles } from './vehicle.js'

export const views = {'1':'Isometric','2':'Driver','4':'Side','5':'Top','6':'Underbody'}
const offsets = {
  Isometric: [5,4,13], Side: [0,0,7], Top: [0,7,.001],
  Underbody: [1,-3.3,1.8]
}
const {ACTION} = CameraControlsImpl
const mouseButtons = {left:ACTION.ROTATE, right:ACTION.TRUCK, middle:ACTION.DOLLY, wheel:ACTION.DOLLY}

// Shift both ends of a pan or preset transition without cancelling its damping.
class FollowControls extends CameraControlsImpl {
  trackX(delta) {
    this._target.x += delta
    this._targetEnd.x += delta
    this._boundary.clampPoint(this._target, this._target)
    this._boundary.clampPoint(this._targetEnd, this._targetEnd)
    this._needsUpdate = true
  }
}

export function InspectionCamera({vehicleVisual, launch, truckBody, command, view, follow, poseCaptureRef, spec = vehicles.octavia}) {
  const ref = useRef()
  const previousLaunch = useRef(null)
  const previousVehicle = useRef(null)
  const previousX = useRef(0)
  const started = useRef(false)
  const vehiclePosition = useRef(new Vector3())
  const driverEye = useRef(new Vector3())
  const driverTarget = useRef(new Vector3())
  const driverDynamics = useRef({
    prevPos: new Vector3(-6, 0, 0),
    prevVel: new Vector3(),
    headX: 0,
    headY: 0,
    velX: 0,
    velY: 0,
    shake: 0,
    phase: 0,
    hasPrev: false,
  })
  const camera = useThree(state => state.camera)
  useLayoutEffect(() => {
    if (poseCaptureRef) {
      poseCaptureRef.current = () => {
        if (!ref.current) return null
        const eye = ref.current.getPosition(new Vector3())
        const target = ref.current.getTarget(new Vector3())
        return { eye: eye.toArray(), target: target.toArray(), view }
      }
    }
  }, [poseCaptureRef, view])
  useLayoutEffect(() => {
    const controls = ref.current
    const repositioning = previousLaunch.current !== launch
    previousLaunch.current = launch
    const x = repositioning ? launch.carX : vehicleVisual.current?.getWorldPosition(vehiclePosition.current).x ?? launch.carX
    const truckX = launch.truckX === null ? null : repositioning ? launch.truckX : truckBody.current?.translation().x ?? launch.truckX
    const left = truckX === null ? x-spec.length/2 : truckX-3.67
    const right = truckX === null ? barrierFace+1 : x+spec.length/2
    const overview = view === 'Isometric'
    const span = right-left
    const fov = overview ? Math.max(39, Math.min(85, 360/Math.PI*Math.atan((span+2)/(30*camera.aspect)))) : 39
    const under = view === 'Underbody'
    const driver = view === 'Driver'
    controls.maxPolarAngle = (under || driver) ? Math.PI-.01 : Math.PI/2-.01
    controls.setBoundary(new Box3(new Vector3(-47,under ? -8 : .08,-17),new Vector3(47,8.4,17)))
    controls.boundaryEnclosesCamera = !driver
    if (!driver && camera.fov !== fov) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    if (command.restore && !driver) {
      const { eye, target } = command.restore
      controls.setLookAt(eye[0], eye[1], eye[2], target[0], target[1], target[2], started.current)
      started.current = true
      return
    }
    if (command.object) {
      const bounds = new Box3().setFromObject(command.object,true)
      if (!bounds.isEmpty()) {
        const center = bounds.getCenter(new Vector3())
        const size = bounds.getSize(new Vector3())
        const distance = controls.getDistanceToFitSphere(size.length()/2)
        controls.moveTo(center.x,center.y,center.z,true)
        controls.dollyTo(Math.max(.45,distance*1.15),true)
      }
      return
    }
    if (driver) {
      const dd = driverDynamics.current
      dd.headX = dd.headY = dd.velX = dd.velY = dd.shake = dd.phase = 0
      dd.hasPrev = false
      const [ex, ey, ez] = spec.driverEye || [-.15, 1.09, .36]
      const [tx, ty, tz] = spec.driverTarget || [3.5, .96, .20]
      const driverEyeLocal = new Vector3(ex, ey, ez)
      const driverTargetLocal = new Vector3(tx, ty, tz)
      const vehicle = vehicleVisual.current
      if (vehicle) {
        vehicle.updateWorldMatrix(true, false)
        driverEye.current.copy(driverEyeLocal).applyMatrix4(vehicle.matrixWorld)
        driverTarget.current.copy(driverTargetLocal).applyMatrix4(vehicle.matrixWorld)
      } else {
        driverEye.current.set(x + ex, ey, ez)
        driverTarget.current.set(x + tx, ty, tz)
      }
      camera.fov = 44
      camera.updateProjectionMatrix()
      controls.setLookAt(
        driverEye.current.x, driverEye.current.y, driverEye.current.z,
        driverTarget.current.x, driverTarget.current.y, driverTarget.current.z,
        started.current
      )
      started.current = true
      previousX.current = x
      return
    }
    // Fit the run-up and barrier in the overview. Inspection views pivot on the car.
    const anchor = new Vector3(overview ? (left+right)/2 : x, overview ? .65 : .55,0)
    const offset = new Vector3(...offsets[view])
    if (overview) {
      offset.z = Math.min(16.5, Math.max(13, (span+2)/(2*camera.aspect*Math.tan(fov*Math.PI/360))))
      offset.x = Math.max(0, 5 - Math.max(0,span-14)*.5)
    } else offset.multiplyScalar(Math.max(1,1.25/camera.aspect))
    const eye = anchor.clone().add(offset)
    controls.setLookAt(eye.x,eye.y,eye.z,anchor.x,anchor.y,anchor.z,started.current)
    started.current = true
    previousX.current = x
  }, [command,view,camera,vehicleVisual,launch,spec,truckBody])
  // Rapier writes the interpolated mesh pose at -3. Drei updates the camera at -1.
  useFrame((_, delta) => {
    const vehicle = vehicleVisual.current
    if (vehicle) {
      const pos = vehicle.getWorldPosition(vehiclePosition.current)
      if (view === 'Driver' && !command.object) {
        vehicle.updateWorldMatrix(true, false)
        const dd = driverDynamics.current
        const dt = Math.min(.05, Math.max(1 / 240, delta))
        let fwdSpeed = 0
        if (dd.hasPrev) {
          const vx = (pos.x - dd.prevPos.x) / dt
          const vy = (pos.y - dd.prevPos.y) / dt
          const vz = (pos.z - dd.prevPos.z) / dt
          const ax = (vx - dd.prevVel.x) / dt
          const ay = (vy - dd.prevVel.y) / dt
          fwdSpeed = Math.hypot(vx, vz)
          const decel = Math.max(0, -ax)
          if (decel > 35) {
            dd.shake = Math.min(.045, Math.max(dd.shake, decel * .00009))
          }
          // Seatbelt-damped forward head whiplash & vertical jolt under deceleration.
          const targetX = Math.max(-.04, Math.min(.11, -ax * .00028))
          const targetY = Math.max(-.045, Math.min(.035, -ay * .0005 - Math.max(0, -ax) * .00008))
          dd.velX += (targetX - dd.headX) * 180 * dt - dd.velX * 16 * dt
          dd.velY += (targetY - dd.headY) * 200 * dt - dd.velY * 18 * dt
          dd.headX = Math.max(-.05, Math.min(.12, dd.headX + dd.velX * dt))
          dd.headY = Math.max(-.05, Math.min(.04, dd.headY + dd.velY * dt))
          dd.prevVel.set(vx, vy, vz)
        } else {
          dd.hasPrev = true
          dd.prevVel.set(0, 0, 0)
        }
        dd.prevPos.copy(pos)
        dd.shake *= Math.exp(-9 * dt)
        dd.phase += dt * 75

        const [ex, ey, ez] = spec.driverEye || [-.15, 1.09, .36]
        const [tx, ty, tz] = spec.driverTarget || [3.5, .96, .20]
        const shakeY = dd.shake * Math.sin(dd.phase * 1.1)
        const shakeZ = dd.shake * .8 * Math.cos(dd.phase * 1.7)
        driverEye.current.set(
          ex + dd.headX,
          ey + dd.headY + shakeY,
          ez + shakeZ
        ).applyMatrix4(vehicle.matrixWorld)
        driverTarget.current.set(
          tx,
          ty + dd.headY * .6 - shakeY * 1.4,
          tz - shakeZ * 1.4
        ).applyMatrix4(vehicle.matrixWorld)

        const targetFov = 44 + Math.min(4.5, fwdSpeed * .14) + dd.shake * 55
        if (Math.abs(camera.fov - targetFov) > .05) {
          camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 14)
          camera.updateProjectionMatrix()
        }

        ref.current.setLookAt(
          driverEye.current.x, driverEye.current.y, driverEye.current.z,
          driverTarget.current.x, driverTarget.current.y, driverTarget.current.z,
          false
        )
      }
      const x = pos.x
      const deltaX = x - previousX.current
      if (view !== 'Driver' && follow && vehicle === previousVehicle.current && deltaX) ref.current.trackX(deltaX)
      previousX.current = x
    }
    previousVehicle.current = vehicle
  }, -2)
  return <CameraControls ref={ref} impl={FollowControls} makeDefault smoothTime={.28} draggingSmoothTime={.1}
    minDistance={.35} maxDistance={32} mouseButtons={mouseButtons}/>
}

const encIntactColor = new Color('#566a73')
const encStressColor = new Color('#7c4d3f')
const modIntactColor = new Color('#249f99')
const modWarnColor = new Color('#f0a830')
const modCritColor = new Color('#e84a35')
const modSelectColor = new Color('#ffab44')

export function BatteryPack({xray,selected,hovered,region,batteryImpact,vehicleSpec = vehicles.octavia,onSelectPart,onHoverPart}) {
  const enclosure = useRef()
  const enclosureMat = useRef()
  const modules = useRef([])
  const moduleMats = useRef([])

  useFrame(() => {
    const imp = batteryImpact?.current ?? batteryImpact
    const intrusion = imp?.intrusion ?? 0
    const leftIn = imp?.leftIntrusion ?? intrusion
    const rightIn = imp?.rightIntrusion ?? intrusion
    const rearIn = imp?.rearIntrusion ?? 0
    const sideIn = imp?.sideIntrusion ?? 0
    const frontIn = sideIn > 0 ? 0 : intrusion
    const stress = imp?.stressLevel ?? 0

    if (enclosure.current && enclosureMat.current) {
      enclosure.current.position.set(
        -.05 * frontIn + .05 * rearIn,
        -.35 + .03 * Math.max(frontIn, rearIn, sideIn),
        -.06 * sideIn
      )
      enclosure.current.scale.set(
        1 - .10 * Math.max(frontIn, rearIn),
        1 + .16 * Math.max(frontIn, rearIn, sideIn * .8),
        1 - .14 * sideIn + .04 * frontIn
      )
      enclosure.current.rotation.set(-.05 * sideIn, (leftIn - rightIn) * .06, .04 * frontIn - .04 * rearIn)
      enclosureMat.current.color.copy(encIntactColor).lerp(encStressColor, Math.min(1, stress * .9))
    }

    if (!xray) return
    const states = computeBatteryModules(imp, vehicleSpec)
    for (const ms of states) {
      const mesh = modules.current[ms.index]
      const mat = moduleMats.current[ms.index]
      if (!mesh || !mat) continue

      const isHover = hovered === ms.label && selected !== ms.label
      mesh.position.set((ms.col - 1.5) / 4 + ms.dx, .15 + ms.dy + (isHover ? .04 : 0), (ms.row - 1) / 3 + (ms.dz ?? 0))
      mesh.rotation.set(ms.rx, ms.ry, ms.rz)

      if (selected === ms.label) {
        mat.color.copy(modSelectColor)
        mat.emissive.copy(modSelectColor)
        mat.emissiveIntensity = .28
      } else {
        if (ms.stress <= .5) {
          mat.color.copy(modIntactColor).lerp(modWarnColor, ms.stress * 2)
        } else {
          mat.color.copy(modWarnColor).lerp(modCritColor, (ms.stress - .5) * 2)
        }
        mat.emissive.copy(mat.color)
        mat.emissiveIntensity = (ms.stress > .3 ? (ms.stress - .3) * .55 : 0) + (isHover ? .20 : 0)
      }
    }
  })

  return <group position={[region.x,region.y,region.z]} scale={[region.length,region.height,region.width]}>
    <mesh
      ref={enclosure}
      userData={{label:'Battery enclosure'}}
      position={[0,-.35,0]}
      onClick={onSelectPart ? e => { e.stopPropagation(); onSelectPart('Battery enclosure') } : undefined}
    >
      <boxGeometry args={[1,.3,1]}/><meshStandardMaterial ref={enclosureMat} color="#566a73" metalness={.65} roughness={.35}/>
    </mesh>
    {xray && Array.from({length:12},(_,i) => {
      const row = Math.floor(i/4), col = i%4
      const label = 'Module '+String.fromCharCode(65+row)+(col+1)
      return <mesh
        key={label}
        ref={el => { modules.current[i] = el }}
        userData={{label}}
        position={[(col-1.5)/4,.15,(row-1)/3]}
        onClick={onSelectPart ? e => { e.stopPropagation(); onSelectPart(label) } : undefined}
        onPointerOver={onHoverPart ? e => { e.stopPropagation(); onHoverPart(label); document.body.style.cursor = 'pointer' } : undefined}
        onPointerOut={onHoverPart ? () => { onHoverPart(''); document.body.style.cursor = '' } : undefined}
      >
        <boxGeometry args={[.235,.7,.31]}/>
        <meshStandardMaterial ref={el => { moduleMats.current[i] = el }} color={selected===label ? '#ffab44' : '#249f99'} metalness={.25} roughness={.38}/>
      </mesh>
    })}
  </group>
}



