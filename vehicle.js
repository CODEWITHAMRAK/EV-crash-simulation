// Vehicle definitions in canonical lab coordinates (+X forward, +Y up, +Z right, metres, y = 0 floor).
export const vehicles = {
  octavia: {
    id: 'octavia',
    label: '2025 Škoda Octavia RS',
    shortLabel: 'Octavia RS',
    modelUrl: '/models/octavia-crash.glb',
    hasMorphs: true,
    length: 4.50,
    width: 1.80,
    height: 1.50,
    mass: 1800,
    tireRadius: .322,
    frontCrushStart: .92,
    rearCrushStart: -1.00,
    hoodStart: .78,
    hoodHinge: { x: .78, y: .92 },
    sideImpactCenter: .15,
    driverEye: [-.15, 1.09, .36],
    driverTarget: [3.5, .96, .20],
    battery: { length: 2.50, width: 1.40, height: .20, x: 0, y: .25, z: 0 },
    wheelMounts: [
      { id: 0, x: -1.1854, y: .322, z: -.7526, front: false, side: -1, radius: .322 },
      { id: 1, x:  1.3823, y: .322, z: -.7526, front: true,  side: -1, radius: .322 },
      { id: 2, x: -1.1854, y: .322, z:  .7544, front: false, side:  1, radius: .322 },
      { id: 3, x:  1.3823, y: .322, z:  .7544, front: true,  side:  1, radius: .322 },
    ],
  },
  a45: {
    id: 'a45',
    label: '2023 Mercedes-Benz A45 S AMG',
    shortLabel: 'Mercedes A45 S',
    modelUrl: '/models/a45-crash.glb',
    hasMorphs: false,
    length: 4.446,
    width: 1.88,
    height: 1.430,
    mass: 1680,
    tireRadius: .3305,
    frontCrushStart: .82,
    rearCrushStart: -1.05,
    hoodStart: .66,
    hoodHinge: { x: .62, y: .90 },
    sideImpactCenter: .05,
    driverEye: [-.22, 1.06, .34],
    driverTarget: [3.4, .92, .20],
    // Fits between rear (-1.10 m) and front (+0.97 m) tire inner envelopes.
    battery: { length: 1.96, width: 1.24, height: .18, x: -.06, y: .23, z: 0 },
    wheelMounts: [
      { id: 0, x: -1.4393, y: .3307, z: -.7602, front: false, side: -1, radius: .3305 },
      { id: 1, x:  1.2928, y: .3301, z: -.7823, front: true,  side: -1, radius: .3305 },
      { id: 2, x: -1.4389, y: .3305, z:  .7588, front: false, side:  1, radius: .3305 },
      { id: 3, x:  1.2931, y: .3305, z:  .7833, front: true,  side:  1, radius: .3305 },
    ],
  },
  roadster: {
    id: 'roadster',
    label: 'Tesla Roadster',
    shortLabel: 'Tesla Roadster',
    modelUrl: '/models/tesla-roadster-crash.glb',
    hasMorphs: false,
    length: 4.777,
    width: 1.98,
    height: 1.290,
    mass: 2000,
    tireRadius: .355,
    frontCrushStart: .96,
    rearCrushStart: -1.16,
    hoodStart: .75,
    hoodHinge: { x: .68, y: .78 },
    sideImpactCenter: .08,
    driverEye: [-.24, 1.01, .36],
    driverTarget: [3.6, .92, .22],
    // Fits inside staggered rear (-1.20 m) and front (+1.12 m) wheel wells and low ground sill.
    battery: { length: 2.18, width: 1.24, height: .16, x: -.04, y: .22, z: 0 },
    wheelMounts: [
      { id: 0, x: -1.5651, y: .3640, z: -.8569, front: false, side: -1, radius: .3640 },
      { id: 1, x:  1.4684, y: .3467, z: -.8731, front: true,  side: -1, radius: .3467 },
      { id: 2, x: -1.5651, y: .3640, z:  .8569, front: false, side:  1, radius: .3640 },
      { id: 3, x:  1.4684, y: .3467, z:  .8731, front: true,  side:  1, radius: .3467 },
    ],
  },
}

export const vehicle = vehicles.octavia

function region(id, label, length, height, width, x, y, z, mass) {
  return { id, label, length, height, width, x, y, z, mass }
}

/**
 * Build the 8 structural Rapier collider zones tailored cleanly around a vehicle spec and its battery bay.
 */
export function buildVehicleRegions(spec = vehicles.octavia) {
  const halfLen = spec.length / 2
  const bumperLength = .15
  const bat = spec.battery
  const batMinX = bat.x - bat.length / 2
  const batMaxX = bat.x + bat.length / 2
  const frontZoneLen = Math.max(.25, (halfLen - bumperLength) - batMaxX)
  const rearZoneLen = Math.max(.25, batMinX - (-halfLen + bumperLength))
  const railWidth = Math.max(.12, (spec.width - bat.width) / 2)
  const railCenterZ = bat.width / 2 + railWidth / 2
  const cabinHeight = Math.max(.65, spec.height - .40)
  const cabinCenterY = (spec.height + .40) / 2
  const cabinMass = Math.max(400, spec.mass - 1140)

  return [
    region('front', 'Front bumper', bumperLength, .32, spec.width, halfLen - bumperLength / 2, .50, 0, 40),
    region('front-zone', 'Front crumple zone', frontZoneLen, .58, spec.width, batMaxX + frontZoneLen / 2, .51, 0, 240),
    region('left', 'Left protection rail', bat.length, .22, railWidth, bat.x, bat.y + .02, -railCenterZ, 40),
    region('battery', 'Battery pack', bat.length, bat.height, bat.width, bat.x, bat.y, bat.z, 500),
    region('right', 'Right protection rail', bat.length, .22, railWidth, bat.x, bat.y + .02, railCenterZ, 40),
    region('cabin', 'Passenger cabin', bat.length, cabinHeight, spec.width - .16, bat.x, cabinCenterY, 0, cabinMass),
    region('rear-zone', 'Rear crumple zone', rearZoneLen, .58, spec.width, -halfLen + bumperLength + rearZoneLen / 2, .51, 0, 240),
    region('rear', 'Rear bumper', bumperLength, .32, spec.width, -halfLen + bumperLength / 2, .50, 0, 40),
  ]
}

export const defaultRegions = buildVehicleRegions(vehicles.octavia)
