// Illustrative force curve, elasto-plastic rebound, multi-scenario contact sampling,
// 4-wheel suspension model, and battery intrusion response.
import { vehicles } from './vehicle.js'

export const maxCrush = .92
export const maxSideCrush = .55
export const maxRearCrush = .78
export const barrierFace = 5.55
export const physicsStep = 1/120
export const tireRadius = .322

export const crashScenarios = {
  full: {
    id: 'full',
    label: 'Full-width frontal',
    kind: 'frontal',
    stiffness: 1.0,
    maxDepth: maxCrush,
    zMin: -1.8,
    zMax: 1.8,
    spawnYaw: 0,
    crushRatios: { center: 1.0, left: 1.0, right: 1.0 },
  },
  offset: {
    id: 'offset',
    label: '40% offset frontal',
    kind: 'frontal',
    stiffness: .56,
    maxDepth: maxCrush,
    zMin: -2.18,
    zMax: -.18,
    spawnYaw: 0,
    crushRatios: { center: .74, left: 1.0, right: .24 },
  },
  angled30: {
    id: 'angled30',
    label: '30° angled frontal',
    kind: 'frontal-angled',
    angleRad: Math.PI / 6,
    stiffness: .14,
    maxDepth: maxCrush,
    spawnYaw: 0,
    crushRatios: { center: .85, left: .38, right: 1.0 },
  },
  pole: {
    id: 'pole',
    label: 'Rigid center pole',
    kind: 'frontal',
    stiffness: .48,
    maxDepth: maxCrush,
    radius: .15,
    zCenter: 0,
    spawnYaw: 0,
    crushRatios: { center: 1.0, left: .66, right: .66 },
  },
  sideTruck: {
    id: 'sideTruck',
    label: 'Side-impact T-bone (Truck)',
    kind: 'side-truck',
    hasTruck: true,
    stiffness: .24,
    maxDepth: maxSideCrush,
    spawnX: -8.0,
    spawnYaw: -Math.PI / 2,
    crushRatios: { center: 0, left: 0, right: 0 },
  },
  rearTruck: {
    id: 'rearTruck',
    label: 'Rear-end impact (Truck)',
    kind: 'rear-truck',
    hasTruck: true,
    stiffness: .36,
    maxDepth: maxRearCrush,
    spawnX: -8.0,
    spawnYaw: 0,
    crushRatios: { center: 0, left: 0, right: 0 },
  },
}

export const barrierModes = crashScenarios

// Wheel hub mounts matching Wheel0..Wheel3 in public/models/octavia-crash.glb.
export const wheelMounts = [
  { id: 0, x: -1.1854, y: tireRadius, z: -.7526, front: false, side: -1 },
  { id: 1, x:  1.3823, y: tireRadius, z: -.7526, front: true,  side: -1 },
  { id: 2, x: -1.1854, y: tireRadius, z:  .7544, front: false, side:  1 },
  { id: 3, x:  1.3823, y: tireRadius, z:  .7544, front: true,  side:  1 },
]

export const suspensionParams = {
  kFront: 44000,
  kRear: 34000,
  cBump: 3400,
  cRebound: 6400,
  bumpStopStart: .03,
  bumpStopStiffness: 2400000,
  droopMax: .12,
  muLat: .85,
  latCorneringGain: 16000,
  muPostCrashBase: .34,
  muPostCrashSetback: .55,
}

function plasticWork(x, stiffness = 1) {
  return stiffness * (90000*x + 130000*x*x + 1080000*x*x*x)
}

export function advanceCrush(depth, speed, mass, duration, stiffness = 1, maxDepth = maxCrush) {
  if (speed <= 0 || duration <= 0 || depth >= maxDepth) {
    return { depth, speed: Math.max(0, speed) }
  }
  const energy = .5*mass*speed*speed
  const initialWork = plasticWork(depth, stiffness)
  const remainingSpeed = x => Math.sqrt(2*Math.max(0, energy - (plasticWork(x, stiffness) - initialWork))/mass)
  let lo = depth, hi = Math.min(maxDepth, depth + speed*duration)
  for (let i = 0; i < 24; i++) {
    const x = (lo + hi) / 2
    if (plasticWork(x, stiffness) - initialWork > energy || x - depth > (speed + remainingSpeed(x))*.5*duration) hi = x
    else lo = x
  }
  const v = remainingSpeed(lo)
  return { depth: lo, speed: v < .03 || maxDepth - lo < 1e-6 ? 0 : v }
}

export function frontWheelSetback(depth) {
  return .48*Math.max(0, (depth - .12)/(maxCrush - .12))
}

export function rearWheelSetback(depth) {
  return .34*Math.max(0, (depth - .14)/(maxRearCrush - .14))
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function rotateByQuat(v, q) {
  const tx = 2*(q.y*v.z - q.z*v.y)
  const ty = 2*(q.z*v.x - q.x*v.z)
  const tz = 2*(q.x*v.y - q.y*v.x)
  return {
    x: v.x + q.w*tx + q.y*tz - q.z*ty,
    y: v.y + q.w*ty + q.z*tx - q.x*tz,
    z: v.z + q.w*tz + q.x*ty - q.y*tx,
  }
}

function toWorld(local, translation, rotation) {
  const r = rotateByQuat(local, rotation)
  return { x: translation.x + r.x, y: translation.y + r.y, z: translation.z + r.z }
}

function cross(a, b) {
  return {
    x: a.y*b.z - a.z*b.y,
    y: a.z*b.x - a.x*b.z,
    z: a.x*b.y - a.y*b.x,
  }
}

function barrierXAtZ(scenario, zWorld) {
  if (scenario.id === 'pole') {
    const dz = Math.abs(zWorld - scenario.zCenter)
    if (dz > scenario.radius + .04) return Infinity
    const r = scenario.radius
    const clampedDz = Math.min(r, dz)
    return barrierFace + r - Math.sqrt(Math.max(0, r*r - clampedDz*clampedDz))
  }
  return zWorld >= scenario.zMin && zWorld <= scenario.zMax ? barrierFace : Infinity
}

const widthNormStations = [-1, -.75, -.5, -.25, 0, .25, .5, .75, 1]
const wideSideNormStations = [-1, -.75, -.5, -.25, 0, .25, .5, .75, 1]

/**
 * Sample two-vehicle contact between the oncoming truck front bumper and the stationary vehicle.
 */
export function sampleTruckCarContact(carTrans, carRot, truckTrans, truckRot, scenarioId, currentDepth = 0, vehicleSpec = vehicles.octavia) {
  const scenario = crashScenarios[scenarioId] || crashScenarios.sideTruck
  const truckBumper = toWorld({ x: 3.67, y: .55, z: 0 }, truckTrans, truckRot)
  const truckGrille = toWorld({ x: 3.63, y: 1.15, z: 0 }, truckTrans, truckRot)
  const truckFront = {
    x: Math.max(truckBumper.x, truckGrille.x),
    y: truckBumper.y,
    z: truckBumper.z,
  }
  const halfLen = vehicleSpec.length / 2
  const halfWid = vehicleSpec.width / 2
  const sideSpan = Math.min(1.0, vehicleSpec.battery.length * .42)
  const sideCenter = vehicleSpec.sideImpactCenter ?? .15

  let minGap = Infinity
  let bestPoint = null
  let sumX = 0, sumY = 0, sumZ = 0, hitCount = 0

  if (scenario.kind === 'side-truck') {
    for (const ns of wideSideNormStations) {
      const localPt = { x: sideCenter + ns * sideSpan, y: Math.min(.56, vehicleSpec.height * .40), z: halfWid - currentDepth }
      const wp = toWorld(localPt, carTrans, carRot)
      if (Math.abs(wp.z - truckFront.z) > 1.32) continue
      const gap = wp.x - truckFront.x
      if (gap < minGap) {
        minGap = gap
        bestPoint = wp
      }
      if (gap <= .04) {
        sumX += wp.x; sumY += wp.y; sumZ += wp.z; hitCount++
      }
    }
  } else {
    for (const nw of widthNormStations) {
      const localPt = { x: -halfLen + currentDepth, y: Math.min(.50, vehicleSpec.height * .36), z: nw * (halfWid * .95) }
      const wp = toWorld(localPt, carTrans, carRot)
      if (Math.abs(wp.z - truckFront.z) > 1.32) continue
      const gap = wp.x - truckFront.x
      if (gap < minGap) {
        minGap = gap
        bestPoint = wp
      }
      if (gap <= .04) {
        sumX += wp.x; sumY += wp.y; sumZ += wp.z; hitCount++
      }
    }
  }

  const contactPoint = hitCount > 0
    ? { x: sumX / hitCount, y: sumY / hitCount, z: sumZ / hitCount }
    : bestPoint

  return {
    scenario,
    minGap,
    contactPoint,
    wallNormal: { x: -1, y: 0, z: 0 },
    stiffness: scenario.stiffness,
    maxDepth: scenario.maxDepth,
    crushRatios: scenario.crushRatios,
  }
}

/**
 * 4-corner suspension and post-impact emergency braking forces for the bullet truck.
 */
export function computeTruckSuspension({ translation, rotation, linvel, angvel, worldCom, mass, postImpact = false, dt = physicsStep }) {
  const g = 9.81
  const F0 = .25 * mass * g
  const k = 150000
  const corners = [
    { x: -2.35, y: .52, z: -1.05 },
    { x:  2.35, y: .52, z: -1.05 },
    { x: -2.35, y: .52, z:  1.05 },
    { x:  2.35, y: .52, z:  1.05 },
  ]
  const results = []
  for (const c of corners) {
    const wh = toWorld(c, translation, rotation)
    const r = { x: wh.x - worldCom.x, y: wh.y - worldCom.y, z: wh.z - worldCom.z }
    const rv = cross(angvel, r)
    const vh = { x: linvel.x + rv.x, y: linvel.y + rv.y, z: linvel.z + rv.z }
    const comp = .52 - wh.y
    let fy = 0
    if (comp > -.18) {
      const damp = -(vh.y < 0 ? 11000 : 18000) * vh.y
      fy = Math.max(0, F0 + k * comp + damp)
    }
    let fx = 0, fz = 0
    if (fy > 0) {
      fz = clamp(-35000 * vh.z, -.85 * fy, .85 * fy)
      if (postImpact) {
        // Emergency air-brake deceleration (~0.90 g) stops the truck behind the struck car.
        fx = clamp(-(mass * .32 / Math.max(dt, 1 / 240)) * vh.x, -.90 * fy, .90 * fy)
      }
    }
    results.push({ forcePoint: { x: wh.x, y: 0, z: wh.z }, force: { x: fx, y: fy, z: fz } })
  }
  return results
}

// Measure travel along the launch axis using the same surfaces as the crush solver.
export function launchPositions(scenarioId, spec, distance) {
  const scenario = crashScenarios[scenarioId]
  const origin = { x:0, y:0, z:0 }
  const identity = { x:0, y:0, z:0, w:1 }
  if (scenario.hasTruck) {
    const carX = scenario.spawnX
    const halfYaw = scenario.spawnYaw / 2
    const rotation = { ...identity, y:Math.sin(halfYaw), w:Math.cos(halfYaw) }
    const contact = sampleTruckCarContact({ ...origin, x:carX }, rotation, origin, identity, scenarioId, 0, spec)
    return { carX, truckX:contact.minGap - distance }
  }
  const contact = sampleBarrierContact(origin, identity, scenarioId, 0, spec)
  return { carX:contact.minGap / -contact.wallNormal.x - distance, truckX:null }
}

/**
 * Sample bumper/side stations against the active scenario's barrier geometry.
 * Returns minimum normal gap, contact centroid, outward wallNormal, and stiffness.
 */
export function sampleBarrierContact(translation, rotation, scenarioId, currentDepth = 0, vehicleSpec = vehicles.octavia) {
  const scenario = crashScenarios[scenarioId] || crashScenarios.full
  const halfLen = vehicleSpec.length / 2
  const halfStationW = vehicleSpec.width * .48
  let minGap = Infinity
  let bestPoint = null
  let sumX = 0, sumY = 0, sumZ = 0, hitCount = 0
  let wallNormal = { x: -1, y: 0, z: 0 }

  if (scenario.kind === 'frontal-angled') {
    const cosA = Math.cos(scenario.angleRad)
    const sinA = Math.sin(scenario.angleRad)
    wallNormal = { x: -cosA, y: 0, z: -sinA }
    const localX = halfLen - currentDepth
    const localY = Math.min(.41, vehicleSpec.height * .30) + .10 * (Math.min(1, currentDepth / maxCrush) ** 1.5)
    for (const nw of widthNormStations) {
      const wp = toWorld({ x: localX, y: localY, z: nw * halfStationW }, translation, rotation)
      // Plane through (barrierFace, 0, 0) with outward normal (-cosA, 0, -sinA).
      const gap = (barrierFace - wp.x) * cosA - wp.z * sinA
      if (gap < minGap) {
        minGap = gap
        bestPoint = wp
      }
      if (gap <= .04) {
        sumX += wp.x; sumY += wp.y; sumZ += wp.z; hitCount++
      }
    }
  } else if (scenario.kind === 'rear') {
    const localX = -halfLen + currentDepth
    const localY = Math.min(.45, vehicleSpec.height * .32) + .07 * (Math.min(1, currentDepth / maxRearCrush) ** 1.5)
    for (const nw of widthNormStations) {
      const wp = toWorld({ x: localX, y: localY, z: nw * halfStationW }, translation, rotation)
      const bx = barrierXAtZ(scenario, wp.z)
      if (!Number.isFinite(bx)) continue
      const gap = bx - wp.x
      if (gap < minGap) {
        minGap = gap
        bestPoint = wp
      }
      if (gap <= .04) {
        sumX += wp.x; sumY += wp.y; sumZ += wp.z; hitCount++
      }
    }
  } else {
    const localX = halfLen - currentDepth
    const localY = Math.min(.40, vehicleSpec.height * .30) + .12 * (Math.min(1, currentDepth / maxCrush) ** 1.5)
    for (const nw of widthNormStations) {
      const wp = toWorld({ x: localX, y: localY, z: nw * halfStationW }, translation, rotation)
      const bx = barrierXAtZ(scenario, wp.z)
      if (!Number.isFinite(bx)) continue
      const gap = bx - wp.x
      if (gap < minGap) {
        minGap = gap
        bestPoint = wp
      }
      if (gap <= .04) {
        sumX += wp.x; sumY += wp.y; sumZ += wp.z; hitCount++
      }
    }
  }

  const contactPoint = hitCount > 0
    ? { x: sumX / hitCount, y: sumY / hitCount, z: sumZ / hitCount }
    : bestPoint

  return {
    scenario,
    minGap,
    contactPoint,
    wallNormal,
    stiffness: scenario.stiffness,
    maxDepth: scenario.maxDepth,
    crushRatios: scenario.crushRatios,
  }
}

export function createCrushState() {
  return {
    phase: 'approach', // 'approach' | 'loading' | 'unloading' | 'separated'
    depth: 0,
    peakDepth: 0,
    permanentDepth: 0,
    elasticStroke: 0,
    elasticRemaining: 0,
    reboundEnergy: 0,
    reboundSpeed: 0,
    stiffness: 1,
    maxDepth: maxCrush,
    crushRatios: crashScenarios.full.crushRatios,
  }
}

/**
 * Advance one 1/120 s step of elasto-plastic crush & elastic rebound along wall normal.
 */
export function stepBarrierCrush(state, contact, vNormal, effectiveMass, dt) {
  if (state.phase === 'separated') return null

  const { minGap, stiffness, maxDepth, crushRatios } = contact
  if (state.phase === 'approach') {
    if (vNormal <= 0 || minGap >= vNormal * dt) return null
    state.phase = 'loading'
    state.stiffness = stiffness
    state.maxDepth = maxDepth
    state.crushRatios = crushRatios
  }

  if (state.phase === 'loading') {
    const gap = Math.max(0, minGap)
    const dtCrush = Math.max(0, dt - gap / Math.max(1e-6, vNormal))
    const next = advanceCrush(state.depth, Math.max(0, vNormal), effectiveMass, dtCrush, state.stiffness, state.maxDepth)
    const deltaDepth = next.depth - state.depth
    state.depth = next.depth
    state.peakDepth = Math.max(state.peakDepth, next.depth)

    const vAvg = (gap + deltaDepth) / dt
    const preStepImpulse = -effectiveMass * (vNormal - vAvg)
    const postStepImpulse = -effectiveMass * (vAvg - next.speed)

    if (next.speed <= .05) {
      const e = clamp(.18 - .09 * (state.peakDepth / state.maxDepth), .08, .22)
      const absorbed = plasticWork(state.peakDepth, state.stiffness)
      state.reboundEnergy = e * e * absorbed
      state.elasticStroke = .012 + .040 * (state.peakDepth / state.maxDepth)
      state.elasticRemaining = state.elasticStroke
      state.permanentDepth = Math.max(0, state.peakDepth - state.elasticStroke)
      state.phase = 'unloading'
    } else if (state.depth >= state.maxDepth - 1e-6) {
      // Structure bottomed out while relative approach speed remains; transfer remaining
      // momentum through the rigid bulkhead before unloading.
      state.phase = 'bottomed'
    }
    return { preStepImpulse, postStepImpulse, totalImpulse: preStepImpulse + postStepImpulse }
  }

  if (state.phase === 'bottomed') {
    if (vNormal <= .05) {
      const e = clamp(.14 - .06 * (state.peakDepth / state.maxDepth), .06, .16)
      const absorbed = plasticWork(state.peakDepth, state.stiffness)
      state.reboundEnergy = e * e * absorbed
      state.elasticStroke = .012 + .035 * (state.peakDepth / state.maxDepth)
      state.elasticRemaining = state.elasticStroke
      state.permanentDepth = Math.max(0, state.peakDepth - state.elasticStroke)
      state.phase = 'unloading'
      return null
    }
    // Stiff bulkhead momentum transfer brings relative normal speed to zero over 1-2 steps.
    const nextV = vNormal * .08
    const stepImpulse = -effectiveMass * (vNormal - (vNormal + nextV) * .5)
    const postImpulse = -effectiveMass * ((vNormal + nextV) * .5 - nextV)
    if (nextV <= .5) {
      const finalImpulse = -effectiveMass * vNormal
      const e = clamp(.14 - .06 * (state.peakDepth / state.maxDepth), .06, .16)
      const absorbed = plasticWork(state.peakDepth, state.stiffness)
      state.reboundEnergy = e * e * absorbed
      state.elasticStroke = .012 + .035 * (state.peakDepth / state.maxDepth)
      state.elasticRemaining = state.elasticStroke
      state.permanentDepth = Math.max(0, state.peakDepth - state.elasticStroke)
      state.phase = 'unloading'
      return { preStepImpulse: finalImpulse, postStepImpulse: 0, totalImpulse: finalImpulse }
    }
    return { preStepImpulse: stepImpulse, postStepImpulse: postImpulse, totalImpulse: stepImpulse + postImpulse }
  }

  if (state.phase === 'unloading') {
    if (state.elasticRemaining <= 1e-5 || minGap > .025) {
      state.depth = state.permanentDepth
      state.phase = 'separated'
      return null
    }
    const s0 = state.elasticRemaining
    const stroke = state.elasticStroke
    const kEl = (2 * state.reboundEnergy) / (stroke * stroke)
    const accel = (kEl * s0) / effectiveMass
    const ds = Math.min(s0, Math.max(.004, Math.abs(vNormal) * dt + .5 * accel * dt * dt))
    const s1 = s0 - ds
    const energyReleased = state.reboundEnergy * ((s0 * s0 - s1 * s1) / (stroke * stroke))
    const vCurrentOut = Math.max(0, -vNormal)
    const vNewOut = Math.sqrt(vCurrentOut * vCurrentOut + (2 * energyReleased) / effectiveMass)
    const deltaV = vNewOut - vCurrentOut
    state.elasticRemaining = s1
    state.depth = state.permanentDepth + s1
    state.reboundSpeed = Math.max(state.reboundSpeed, vNewOut)

    const impulse = -effectiveMass * deltaV
    if (s1 <= 1e-5) {
      state.depth = state.permanentDepth
      state.phase = 'separated'
    }
    return { preStepImpulse: impulse, postStepImpulse: 0, totalImpulse: impulse, isUnloading: true }
  }

  return null
}

/**
 * Exact 1/m_eff along a world unit axis when an impulse is applied at contactPoint.
 */
export function effectiveInvMassAlongAxis(worldCom, rotation, principalInertia, mass, contactPoint, axis) {
  const rx = contactPoint.x - worldCom.x
  const ry = contactPoint.y - worldCom.y
  const rz = contactPoint.z - worldCom.z
  const tauWorld = {
    x: ry * axis.z - rz * axis.y,
    y: rz * axis.x - rx * axis.z,
    z: rx * axis.y - ry * axis.x,
  }
  const qInv = { x: -rotation.x, y: -rotation.y, z: -rotation.z, w: rotation.w }
  const t = rotateByQuat(tauWorld, qInv)
  const ixx = Math.max(250, principalInertia?.x || 650)
  const iyy = Math.max(400, principalInertia?.y || 3100)
  const izz = Math.max(400, principalInertia?.z || 2900)
  return 1 / mass + (t.x * t.x) / ixx + (t.y * t.y) / iyy + (t.z * t.z) / izz
}

/**
 * Compute 4-corner spring-damper suspension and tire contact forces in world space.
 */
export function computeSuspensionForces({
  translation,
  rotation,
  linvel,
  angvel,
  localCom,
  worldCom,
  mass,
  vehicleSpec = vehicles.octavia,
  setbacks = [0, 0],
  postImpact = false,
  allowLateralSlide = false,
  dt = physicsStep,
}) {
  const g = 9.81
  const mounts = vehicleSpec.wheelMounts || wheelMounts
  const massScale = mass / 1800
  const xFront = mounts[1].x
  const xRear = mounts[0].x
  const wheelbase = xFront - xRear
  const frontShare = clamp((localCom.x - xRear) / wheelbase, .25, .75)
  const rearShare = 1 - frontShare
  const track = mounts[2].z - mounts[0].z
  const rightShare = clamp((localCom.z - mounts[0].z) / track, .35, .65)
  const leftShare = 1 - rightShare
  const staticFrontLeft = mass * g * frontShare * leftShare
  const staticFrontRight = mass * g * frontShare * rightShare
  const staticRearLeft = mass * g * rearShare * leftShare
  const staticRearRight = mass * g * rearShare * rightShare

  const forward = rotateByQuat({ x: 1, y: 0, z: 0 }, rotation)
  const right = rotateByQuat({ x: 0, y: 0, z: 1 }, rotation)
  const fLen = Math.hypot(forward.x, forward.z) || 1
  const fwdXZ = { x: forward.x / fLen, z: forward.z / fLen }
  const rLen = Math.hypot(right.x, right.z) || 1
  const rightXZ = { x: right.x / rLen, z: right.z / rLen }

  const results = []
  const maxSetback = Math.max(setbacks[0], setbacks[1])

  for (const mount of mounts) {
    const setback = mount.front ? (mount.side < 0 ? setbacks[0] : setbacks[1]) : 0
    const localHub = { x: mount.x - setback, y: mount.y, z: mount.z }
    const worldHub = toWorld(localHub, translation, rotation)
    const r = {
      x: worldHub.x - worldCom.x,
      y: worldHub.y - worldCom.y,
      z: worldHub.z - worldCom.z,
    }
    const rotVel = cross(angvel, r)
    const velHub = {
      x: linvel.x + rotVel.x,
      y: linvel.y + rotVel.y,
      z: linvel.z + rotVel.z,
    }

    const mountRadius = mount.radius ?? vehicleSpec.tireRadius ?? tireRadius
    const compression = mountRadius - worldHub.y
    const F0 = mount.front
      ? (mount.side < 0 ? staticFrontLeft : staticFrontRight)
      : (mount.side < 0 ? staticRearLeft : staticRearRight)
    const k = (mount.front ? suspensionParams.kFront : suspensionParams.kRear) * massScale
    const maxDroop = Math.min(suspensionParams.droopMax, F0 / k)

    let normalForce = 0
    let grounded = false
    if (compression > -maxDroop) {
      grounded = true
      const bumpExcess = Math.max(0, compression - suspensionParams.bumpStopStart)
      const spring = F0 + k * compression + suspensionParams.bumpStopStiffness * massScale * bumpExcess * bumpExcess
      const dampingCoeff = (velHub.y < 0 ? suspensionParams.cBump : suspensionParams.cRebound) * Math.sqrt(massScale)
      const damper = -dampingCoeff * velHub.y
      normalForce = Math.max(0, spring + damper)
    }

    const vFwd = velHub.x * fwdXZ.x + velHub.z * fwdXZ.z
    const vLat = velHub.x * rightXZ.x + velHub.z * rightXZ.z

    let fx = 0
    let fz = 0
    if (grounded && normalForce > 0) {
      if (!allowLateralSlide || postImpact) {
        const maxLat = suspensionParams.muLat * normalForce
        const fLat = clamp(-suspensionParams.latCorneringGain * massScale * vLat, -maxLat, maxLat)
        fx += fLat * rightXZ.x
        fz += fLat * rightXZ.z
      }

      if (postImpact) {
        const muRoll = suspensionParams.muPostCrashBase + (mount.front ? suspensionParams.muPostCrashSetback * (setback / .48) : .15 * (maxSetback / .48))
        const maxLong = muRoll * normalForce
        const longGain = (mass * .25) / Math.max(dt, 1 / 240)
        const fLong = clamp(-longGain * vFwd, -maxLong, maxLong)
        fx += fLong * fwdXZ.x
        fz += fLong * fwdXZ.z
      }
    }

    results.push({
      id: mount.id,
      front: mount.front,
      side: mount.side,
      setback,
      compression,
      grounded,
      normalForce,
      forwardSpeed: vFwd,
      forcePoint: { x: worldHub.x, y: 0, z: worldHub.z },
      force: { x: fx, y: normalForce, z: fz },
    })
  }

  // Body floor-contact guard sized to active vehicle proportions.
  const roofY = vehicleSpec.height - .18
  const hw = vehicleSpec.width * .47
  const hl = vehicleSpec.length * .36
  const bodyPts = [
    { x: -1.1, y: roofY, z: -hw * .75 }, { x: .8, y: roofY, z: -hw * .75 },
    { x: -1.1, y: roofY, z:  hw * .75 }, { x: .8, y: roofY, z:  hw * .75 },
    { x: -hl, y: .40, z: -hw }, { x: hl, y: .40, z: -hw },
    { x: -hl, y: .40, z:  hw }, { x: hl, y: .40, z:  hw },
  ]
  for (const bp of bodyPts) {
    const wp = toWorld(bp, translation, rotation)
    if (wp.y >= .04) continue
    const r = { x: wp.x - worldCom.x, y: wp.y - worldCom.y, z: wp.z - worldCom.z }
    const rv = cross(angvel, r)
    const vh = { x: linvel.x + rv.x, y: linvel.y + rv.y, z: linvel.z + rv.z }
    const fn = Math.max(0, 120000 * (.04 - wp.y) - 6500 * vh.y)
    const hSpeed = Math.hypot(vh.x, vh.z)
    const fSlide = hSpeed > 1e-4 ? Math.min(.55 * fn, 8000 * hSpeed) / hSpeed : 0
    results.push({
      id: -1,
      grounded: true,
      compression: 0,
      normalForce: fn,
      forwardSpeed: 0,
      forcePoint: { x: wp.x, y: 0, z: wp.z },
      force: { x: -vh.x * fSlide, y: fn, z: -vh.z * fSlide },
    })
  }

  return results
}

/**
 * Estimate structural/inertial impact on the battery enclosure and modules across all scenarios.
 */
export function computeBatteryImpact({
  crushDepth = 0,
  sideDepth = 0,
  rearDepth = 0,
  crushRatios = crashScenarios.full.crushRatios,
  peakDecel = 0,
  directHit = false,
  scenarioId = 'full',
}) {
  if (scenarioId === 'sideTruck') {
    const sideIn = clamp((sideDepth - .10) / (maxSideCrush - .10), 0, 1)
    const gStress = clamp((peakDecel / 9.81 - 12) / 90, 0, .4)
    const stressLevel = clamp(Math.max(sideIn, gStress), 0, 1)
    const statusLabel = stressLevel >= .60 ? 'Side intrusion' : stressLevel >= .15 ? 'Lateral load' : 'Nominal'
    return {
      intrusion: sideIn * .45,
      leftIntrusion: sideIn * .10,
      rightIntrusion: sideIn,
      rearIntrusion: 0,
      sideIntrusion: sideIn,
      sideWidth: 1.15,
      directHit,
      stressLevel,
      statusLabel,
    }
  }

  if (scenarioId === 'rearTruck') {
    const rearIn = clamp((rearDepth - .35) / (maxRearCrush - .35), 0, 1)
    const gStress = clamp((peakDecel / 9.81 - 15) / 100, 0, .38)
    const stressLevel = clamp(Math.max(rearIn, gStress), 0, 1)
    const statusLabel = stressLevel >= .65 ? 'Rear intrusion' : stressLevel >= .15 ? 'Elevated load' : 'Nominal'
    return {
      intrusion: rearIn * .5,
      leftIntrusion: rearIn * .4,
      rightIntrusion: rearIn * .4,
      rearIntrusion: rearIn,
      sideIntrusion: 0,
      sideWidth: .45,
      directHit,
      stressLevel,
      statusLabel,
    }
  }

  const penScale = scenarioId === 'pole' ? 1.22 : (scenarioId === 'offset' || scenarioId === 'angled30') ? 1.15 : 1.0
  const baseIntrusion = clamp((crushDepth * penScale - .38) / (maxCrush - .38), 0, 1)
  const leftIntrusion = directHit ? Math.max(.85, baseIntrusion) : clamp((crushDepth * crushRatios.left * penScale - .38) / (maxCrush - .38), 0, 1)
  const rightIntrusion = directHit ? Math.max(.85, baseIntrusion) : clamp((crushDepth * crushRatios.right * penScale - .38) / (maxCrush - .38), 0, 1)
  const intrusion = directHit ? Math.max(.85, baseIntrusion) : baseIntrusion
  const gStress = clamp((peakDecel / 9.81 - 15) / 100, 0, .38)
  const stressLevel = clamp(Math.max(intrusion, gStress), 0, 1)
  const statusLabel = directHit
    ? 'Direct impact'
    : stressLevel >= .65
      ? 'High intrusion'
      : stressLevel >= .15
        ? 'Elevated load'
        : 'Nominal'

  return {
    intrusion,
    leftIntrusion,
    rightIntrusion,
    rearIntrusion: 0,
    sideIntrusion: 0,
    sideWidth: .45,
    directHit,
    stressLevel,
    statusLabel,
  }
}

const moduleColWeights = [.12, .28, .58, 1.0]
const moduleRearColWeights = [1.0, .58, .28, .12]
const sideRowWeights = [.10, .45, 1.0]

// Sample the body side-impact Gaussian across each module's longitudinal span.
function computeSideColWeights(sideWidth = .45, batteryLength = 2.5, impactCenterX = .15, batteryCenterX = 0) {
  const sigma = Math.max(.25, sideWidth * 1.15)
  const colStep = batteryLength / 4
  const span = colStep * .32
  const raw = [0, 1, 2, 3].map(col => {
    const cx = batteryCenterX + (col - 1.5) * colStep
    const s0 = Math.exp(-Math.pow((cx - span - impactCenterX) / sigma, 2))
    const s1 = Math.exp(-Math.pow((cx - impactCenterX) / sigma, 2))
    const s2 = Math.exp(-Math.pow((cx + span - impactCenterX) / sigma, 2))
    return (s0 + s1 + s2) / 3
  })
  const peak = Math.max(...raw, 1e-4)
  return raw.map(v => v / peak)
}

/**
 * Compute per-module structural/thermal stress, displacement, and health state for A1..C4.
 * Shared between BatteryPack 3D rendering and the Post-Crash 3D Inspector readout.
 */
export function computeBatteryModules(batteryImpact, vehicleSpec = vehicles.octavia) {
  const imp = batteryImpact || {}
  const intrusion = imp.intrusion ?? 0
  const leftIn = imp.leftIntrusion ?? intrusion
  const rightIn = imp.rightIntrusion ?? intrusion
  const rearIn = imp.rearIntrusion ?? 0
  const sideIn = imp.sideIntrusion ?? 0
  const sideColWeights = computeSideColWeights(
    imp.sideWidth ?? .45,
    vehicleSpec?.battery?.length ?? 2.5,
    vehicleSpec?.sideImpactCenter ?? .15,
    vehicleSpec?.battery?.x ?? 0,
  )
  const stress = imp.stressLevel ?? 0
  const maxIn = Math.max(intrusion, rearIn, sideIn)
  const isSide = sideIn > 0
  const isRear = rearIn > 0 && !isSide

  const modules = []
  for (let i = 0; i < 12; i++) {
    const row = Math.floor(i / 4)
    const col = i % 4
    const label = 'Module ' + String.fromCharCode(65 + row) + (col + 1)
    const cw = moduleColWeights[col]
    const rw = moduleRearColWeights[col]
    const sw = sideColWeights[col]

    const rowFrontIn = (isSide || isRear) ? 0 : (row === 0 ? leftIn : row === 2 ? rightIn : intrusion)
    const frontTerm = rowFrontIn * cw
    const rearTerm = rearIn * rw
    const sideRowScale = sideRowWeights[row]
    const sideTerm = sideIn * sideRowScale * sw
    const gWeight = isSide ? sideRowScale * sw : isRear ? rw : cw
    const gTerm = Math.max(0, stress - maxIn) * .55 * gWeight

    const modStress = clamp(frontTerm + rearTerm + sideTerm + gTerm, 0, 1)
    const intrusionMm = Math.round(modStress * 85)
    const status = modStress >= .60 ? 'Critical' : modStress >= .22 ? 'Elevated' : 'Nominal'
    modules.push({
      index: i,
      row,
      col,
      label,
      stress: modStress,
      intrusionMm,
      status,
      dx: -.055 * frontTerm + .04 * rearTerm,
      dy: .05 * modStress,
      dz: -.075 * sideTerm,
      rx: isSide ? -.12 * sideTerm : (row - 1) * .05 * modStress,
      ry: isSide ? -.06 * sideIn * sw * sideRowScale : (leftIn - rightIn) * .08 * cw,
      rz: .12 * frontTerm - .08 * rearTerm,
    })
  }
  return modules
}

/**
 * Summarize car structural damage in millimetres and degrees for post-crash inspection.
 */
export function summarizeCarDamage({ crush = {}, scenarioId = 'full', telemetry = null }) {
  const scenario = crashScenarios[scenarioId] || crashScenarios.full
  const centerMm = Math.round(Math.min(maxCrush, Math.max(0, (crush.center ?? 0) * maxCrush)) * 1000)
  const leftMm = Math.round(Math.min(maxCrush, Math.max(0, (crush.left ?? 0) * maxCrush)) * 1000)
  const rightMm = Math.round(Math.min(maxCrush, Math.max(0, (crush.right ?? 0) * maxCrush)) * 1000)
  const sideMm = Math.round(Math.max(0, crush.side ?? 0) * 1000)
  const rearMm = Math.round(Math.max(0, crush.rear ?? 0) * 1000)
  const frontPeakMm = Math.max(centerMm, leftMm, rightMm)
  const frontSetbackMm = Math.round(Math.max(frontWheelSetback(leftMm / 1000), frontWheelSetback(rightMm / 1000)) * 1000)
  const rearSetbackMm = Math.round(rearWheelSetback(rearMm / 1000) * 1000)

  let glassStatus = 'Intact'
  if (frontPeakMm >= 550 || sideMm >= 300 || rearMm >= 450) glassStatus = 'Shattered'
  else if (frontPeakMm >= 260 || sideMm >= 100 || rearMm >= 200) glassStatus = 'Cracked'

  return {
    scenarioLabel: scenario.label,
    frontCenterMm: centerMm,
    frontLeftMm: leftMm,
    frontRightMm: rightMm,
    sideMm,
    rearMm,
    frontSetbackMm,
    rearSetbackMm,
    glassStatus,
    peakPitchDeg: telemetry?.peakPitch ?? 0,
    peakYawDeg: telemetry?.peakYaw ?? 0,
    peakDecel: telemetry?.deceleration ?? 0,
  }
}
