export const defaults = { profile: 'Realistic', master: 75, vehicle: 70, impact: 90, environment: 42, muted: false }

export const engines = {
  octavia: {
    type: 'ice',
    cylinders: 4,
    idleRpm: 820,
    redlineRpm: 6200,
    shiftSpeeds: [8.5, 16.5, 25.5],
    exhaustHz: 165,
    barkHz: 720,
    turbo: 0.12,
    gain: 0.26,
  },
  a45: {
    type: 'ice',
    cylinders: 4,
    idleRpm: 920,
    redlineRpm: 6850,
    shiftSpeeds: [9.0, 17.2, 26.5],
    exhaustHz: 195,
    barkHz: 920,
    turbo: 0.36,
    gain: 0.31,
  },
  roadster: {
    type: 'ev',
    idleRpm: 0,
    redlineRpm: 16000,
    baseHz: 115,
    maxHz: 780,
    inverterHz: 1850,
    gain: 0.14,
  },
  truck: {
    type: 'diesel',
    cylinders: 6,
    idleRpm: 620,
    redlineRpm: 2150,
    shiftSpeeds: [6.0, 11.5, 18.0, 25.0],
    exhaustHz: 110,
    barkHz: 540,
    turbo: 0.46,
    gain: 0.38,
  },
}

export const mixes = {
  full: { pitch: 0.78, glass: 0.55, scrape: 0.25, airbag: 0.85 },
  offset: { pitch: 0.88, glass: 0.62, scrape: 0.72, airbag: 0.80 },
  angled30: { pitch: 0.94, glass: 0.48, scrape: 1.0, airbag: 0.70 },
  pole: { pitch: 1.08, glass: 0.72, scrape: 0.35, airbag: 0.90 },
  sideTruck: { pitch: 0.66, glass: 0.95, scrape: 0.85, airbag: 0.40 },
  rearTruck: { pitch: 0.70, glass: 0.48, scrape: 0.52, airbag: 0.25 },
}

export const variants = {
  metal_hit: 6,
  metal_falling: 5,
  glass_breaking: 4,
  glass_falling: 4,
  breaking: 3,
  rock_hit: 1,
  wood_hit: 3,
}

export const common = [
  'collision',
  'crumple',
  'tires',
  'scrub',
  ...Object.entries(variants).flatMap(([key, count]) =>
    Array.from({ length: count }, (_, i) => key + (i + 1)),
  ),
]

export function strength(speed, mass) {
  const energy = 0.5 * mass * speed * speed
  return Math.min(1, 0.55 * Math.sqrt(energy / 400000) + 0.45 * Math.abs(speed) / 25)
}
