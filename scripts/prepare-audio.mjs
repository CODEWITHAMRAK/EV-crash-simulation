// See public/audio/CREDITS.md for recording names and rebuild instructions.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'

const root = 'public/audio'
const rate = 32000
const tau = 2 * Math.PI

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (1664525 * s + 1013904223) >>> 0
    return (s / 0xffffffff) * 2 - 1
  }
}

function render(name, seconds, sample) {
  const pcm = new Float32Array(Math.floor(seconds * rate))
  let peak = 0
  for (let i = 0; i < pcm.length; i++) {
    pcm[i] = sample(i / rate, i)
    peak = Math.max(peak, Math.abs(pcm[i]))
  }
  const scale = peak > 1e-6 ? 0.91 / peak : 1
  for (let i = 0; i < pcm.length; i++) pcm[i] *= scale
  execFileSync('ffmpeg', [
    '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', String(rate),
    '-ac', '1', '-i', 'pipe:0', `${root}/${name}.wav`,
  ], { input: Buffer.from(pcm.buffer) })
}

mkdirSync(root, { recursive: true })

// Fallback static loops (main engine audio is synthesized dynamically in AudioEngine.js)
for (const [name, hz, subMix, grit] of [
  ['octavia', 68, 0.35, 0.14],
  ['a45', 84, 0.40, 0.22],
  ['truck', 42, 0.55, 0.30],
  ['roadster', 240, 0.05, 0.04],
]) {
  const rng = createRng(hz * 997)
  let lp = 0
  render(name, 2, t => {
    const p = tau * hz * t
    const pulse = Math.tanh(2.2 * (Math.sin(p) + 0.55 * Math.sin(2 * p + 0.4) + 0.3 * Math.sin(3 * p) + subMix * Math.sin(0.5 * p)))
    lp = lp * 0.88 + rng() * 0.12
    return pulse * 0.78 + lp * grit
  })
}

// Physical broadband shockwave + heavy structural concussion (zero laser sweep)
{
  const rng = createRng(48151623)
  let lpLow = 0
  let lpMid = 0
  render('collision', 0.95, t => {
    const white = rng()
    lpLow = lpLow * 0.965 + white * 0.035 // ~180 Hz rumble
    lpMid = lpMid * 0.84 + white * 0.16   // ~950 Hz crunch
    const subPulse = Math.sin(tau * (52 - 18 * Math.min(1, t * 28)) * t) * Math.exp(-32 * t)
    const shockNoise = lpLow * Math.exp(-13 * t) * 4.2 + lpMid * Math.exp(-26 * t) * 2.1
    const crack = white * (1 - Math.exp(-1600 * t)) * Math.exp(-55 * t) * 0.9
    return Math.tanh((subPulse * 1.15 + shockNoise + crack) * 1.8)
  })
}

// Broadband sheet-metal buckling, weld tearing, and panel crinkle under load
{
  const rng = createRng(9021077)
  const grains = Array.from({ length: 34 }, (_, i) => ({
    start: 0.002 + (i * 0.019) + ((i * 37) % 11) * 0.003,
    dur: 0.045 + ((i * 19) % 7) * 0.015,
    hz1: 160 + ((i * 211) % 620),
    hz2: 640 + ((i * 409) % 1480),
    amp: 1.0 - i * 0.021,
  }))
  let prev = 0
  let hp = 0
  render('crumple', 1.15, t => {
    const white = rng()
    hp = white - prev * 0.72
    prev = white
    let out = 0
    for (const g of grains) {
      const age = t - g.start
      if (age < 0 || age > g.dur * 3) continue
      const env = (1 - Math.exp(-900 * age)) * Math.exp(-age / (g.dur * 0.45))
      const res = 0.55 * Math.sin(tau * g.hz1 * age) + 0.45 * Math.sin(tau * g.hz2 * age)
      out += env * g.amp * (0.62 * hp + 0.38 * res * Math.abs(white))
    }
    return Math.tanh(out * 1.65)
  })
}

const groups = { metal_hit: 6, metal_falling: 5, glass_breaking: 4, glass_falling: 4, breaking: 3, rock_hit: 1, wood_hit: 3 }
for (const [group, count] of Object.entries(process.argv[2] ? groups : {})) {
  for (let i = 1; i <= count; i++) {
    const file = `bfh1_${group}_0${i}.ogg`
    const input = execFileSync('tar', ['-xOf', process.argv[2], file])
    execFileSync('ffmpeg', [
      '-loglevel', 'error', '-y', '-i', 'pipe:0', '-ac', '1', '-ar', '32000',
      '-af', 'silenceremove=start_periods=1:start_threshold=-48dB:start_duration=0.002,highpass=f=38',
      `${root}/${group}${i}.wav`,
    ], { input })
  }
}

console.log('Generated realistic collision, crumple, and fallback engine WAVs.')
