import { common, defaults, engines, mixes, strength, variants } from './audioProfiles.js'

const clamp = x => Math.max(0, Math.min(1, x))
const smooth = (param, value, time, tc = 0.025) => param.setTargetAtTime(value, time, tc)
const position = (node, p) => {
  if (!node || !p) return
  node.positionX.value = p.x
  node.positionY.value = p.y
  node.positionZ.value = p.z
}

export function savedSound() {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem('evc.sound')) }
  } catch {
    return defaults
  }
}

export function computeGearedRpm(speedMs, profile) {
  if (!profile) return { rpm: 800, gear: 1, normRpm: 0 }
  if (profile.type === 'ev') {
    const norm = clamp(speedMs / 34)
    return { rpm: norm * profile.redlineRpm, gear: 1, normRpm: norm }
  }
  const shifts = profile.shiftSpeeds || [9, 17, 26]
  let gear = 1
  for (let i = 0; i < shifts.length; i++) {
    if (speedMs >= shifts[i]) gear = i + 2
  }
  const low = gear === 1 ? 0 : shifts[gear - 2] * 0.68
  const high = gear <= shifts.length ? shifts[gear - 1] : shifts[shifts.length - 1] * 1.45
  const ratio = clamp((speedMs - low) / Math.max(2, high - low))
  const rpm = profile.idleRpm + (profile.redlineRpm - profile.idleRpm) * Math.pow(ratio, 0.82)
  const normRpm = clamp((rpm - profile.idleRpm) / Math.max(1, profile.redlineRpm - profile.idleRpm))
  return { rpm, gear, normRpm }
}

function makeSaturatorCurve(drive = 2.4) {
  const n = 2048
  const curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1
    // Slight asymmetry produces realistic even-order exhaust harmonics
    curve[i] = Math.tanh(drive * (x + 0.08 * x * x)) / Math.tanh(drive * 1.08)
  }
  return curve
}

function buildNoiseBuffer(ctx, seconds = 2.5) {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  // Pink-weighted broadband noise
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1
    b0 = 0.997 * b0 + white * 0.029
    b1 = 0.985 * b1 + white * 0.032
    b2 = 0.950 * b2 + white * 0.048
    b3 = 0.780 * b3 + white * 0.145
    data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + white * 0.22) * 0.62))
  }
  return buf
}

function buildHallImpulse(ctx) {
  const sr = ctx.sampleRate
  const len = Math.floor(sr * 1.75)
  const impulse = ctx.createBuffer(2, len, sr)
  const earlyTaps = [
    [0.005, 0.36, 0.22],
    [0.009, 0.18, 0.34],
    [0.014, 0.28, 0.16],
    [0.019, 0.14, 0.25],
    [0.026, 0.20, 0.19],
    [0.035, 0.12, 0.15],
  ]

  for (let ch = 0; ch < 2; ch++) {
    const out = impulse.getChannelData(ch)
    for (const [sec, gainL, gainR] of earlyTaps) {
      const idx = Math.floor(sec * sr)
      if (idx < len) out[idx] += ch === 0 ? gainL : gainR
    }
    let lp = 0
    const startTail = Math.floor(0.028 * sr)
    for (let i = startTail; i < len; i++) {
      const t = i / sr
      const white = Math.random() * 2 - 1
      // Concrete hall absorption dampens bright highs faster than low-mid boom
      lp = lp * 0.62 + white * 0.38
      out[i] += lp * Math.exp(-3.6 * t) * 0.28
    }
  }
  return impulse
}

export class AudioEngine {
  settings = savedSound()
  files = new Map()
  buffers = new Map()
  voices = new Set()
  loops = new Map()
  active = false
  powertrain = null
  skidSynth = null
  lastGear = 1
  prevSpeed = 0
  prevTime = 0
  airBrakeFired = false

  prepare(vehicle) {
    for (const name of common) {
      if (this.files.has(name)) continue
      const data = fetch('/audio/' + name + '.wav')
        .then(res => {
          if (!res.ok) throw Error(name)
          return res.arrayBuffer()
        })
        .catch(err => {
          console.warn('Sound unavailable', err)
          return null
        })
      this.files.set(name, data)
      if (this.ctx) this.decode(name, data)
    }
    void vehicle
  }

  async decode(name, data) {
    const ctx = this.ctx
    try {
      const bytes = await data
      if (!bytes || ctx !== this.ctx) return
      const buffer = await ctx.decodeAudioData(bytes.slice(0))
      if (ctx !== this.ctx) return
      this.buffers.set(name, buffer)
    } catch (error) {
      console.warn('Sound decode failed', name, error)
    }
  }

  unlock() {
    if (!window.AudioContext) return
    if (!this.ctx) {
      const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' })
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -7
      limiter.knee.value = 6
      limiter.ratio.value = 12
      limiter.attack.value = 0.0015
      limiter.release.value = 0.16
      limiter.connect(ctx.destination)

      this.master = ctx.createGain()
      this.master.connect(limiter)

      this.buses = {}
      for (const key of ['environment', 'vehicle', 'impact']) {
        const bus = this.buses[key] = ctx.createGain()
        if (key === 'impact') {
          const sat = ctx.createWaveShaper()
          sat.curve = makeSaturatorCurve(1.85)
          sat.oversample = '2x'
          bus.connect(sat).connect(this.master)
        } else {
          bus.connect(this.master)
        }
      }

      this.noiseBuffer = buildNoiseBuffer(ctx, 2.5)
      this.saturatorCurve = makeSaturatorCurve(2.5)

      const reverb = this.reverb = ctx.createConvolver()
      reverb.buffer = buildHallImpulse(ctx)
      this.wet = ctx.createGain()
      this.vehicleWet = ctx.createGain()
      this.vehicleWet.gain.value = 0.16

      this.buses.impact.connect(reverb)
      this.buses.vehicle.connect(this.vehicleWet).connect(reverb)
      reverb.connect(this.wet).connect(this.buses.environment)

      this.apply(this.settings)
      for (const [name, data] of this.files) this.decode(name, data)
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
  }

  apply(settings) {
    this.settings = settings
    if (!this.ctx) return
    const now = this.ctx.currentTime
    smooth(this.master.gain, settings.muted ? 0 : settings.master / 100, now)
    for (const [key, bus] of Object.entries(this.buses)) smooth(bus.gain, settings[key] / 100, now)
    smooth(this.wet.gain, settings.profile === 'Cinematic' ? 1.38 : 0.72, now)
  }

  play(name, bus, volume, rate, point, delay = 0, loop = false) {
    const ctx = this.ctx
    const buffer = this.buffers.get(name)
    if (!buffer || !ctx || (ctx.state !== 'running' && !loop)) return null
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    source.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.value = volume
    source.connect(gain)
    const voice = { source, gain, name }
    if (point) {
      const pan = voice.pan = ctx.createPanner()
      pan.refDistance = 5.5
      pan.rolloffFactor = 0.48
      position(pan, point)
      const filter = voice.filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 17000
      gain.connect(filter).connect(pan).connect(this.buses[bus])
    } else {
      gain.connect(this.buses[bus])
    }
    this.voices.add(voice)
    source.onended = () => {
      this.voices.delete(voice)
      voice.pan?.disconnect()
      voice.filter?.disconnect()
      gain.disconnect()
    }
    source.start(ctx.currentTime + delay)
    return voice
  }

  playNoiseBurst({ bus = 'impact', volume = 0.5, filterType = 'bandpass', freq = 300, endFreq = null, q = 1.0, attack = 0.004, decay = 0.14, delay = 0, point = null }) {
    const ctx = this.ctx
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return
    const t0 = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    src.loop = true

    const filter = ctx.createBiquadFilter()
    filter.type = filterType
    filter.Q.value = q
    filter.frequency.setValueAtTime(freq, t0)
    if (endFreq != null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(25, endFreq), t0 + decay)
    }

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, t0)
    env.gain.linearRampToValueAtTime(volume, t0 + attack)
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay)

    src.connect(filter).connect(env)
    let pan = null
    if (point) {
      pan = ctx.createPanner()
      pan.refDistance = 6
      pan.rolloffFactor = 0.45
      position(pan, point)
      env.connect(pan).connect(this.buses[bus])
    } else {
      env.connect(this.buses[bus])
    }

    src.start(t0, Math.random() * 1.2)
    src.stop(t0 + attack + decay + 0.04)
    src.onended = () => {
      src.disconnect()
      filter.disconnect()
      env.disconnect()
      pan?.disconnect()
    }
  }

  playSubThud(volume, startHz = 62, endHz = 24, decay = 0.13, point = null) {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return
    const t0 = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(startHz, t0)
    osc.frequency.exponentialRampToValueAtTime(endHz, t0 + 0.032)

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.001, t0)
    env.gain.linearRampToValueAtTime(volume, t0 + 0.003)
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + decay)

    osc.connect(env)
    let pan = null
    if (point) {
      pan = ctx.createPanner()
      pan.refDistance = 6.5
      pan.rolloffFactor = 0.35
      position(pan, point)
      env.connect(pan).connect(this.buses.impact)
    } else {
      env.connect(this.buses.impact)
    }

    osc.start(t0)
    osc.stop(t0 + decay + 0.02)
    osc.onended = () => {
      osc.disconnect()
      env.disconnect()
      pan?.disconnect()
    }
  }

  ensurePowertrain() {
    const ctx = this.ctx
    if (!ctx || this.powertrain || !this.noiseBuffer) return
    const profile = engines[this.vehicle] || engines.octavia
    const pan = ctx.createPanner()
    pan.refDistance = 6
    pan.rolloffFactor = 0.45

    const distFilter = ctx.createBiquadFilter()
    distFilter.type = 'lowpass'
    distFilter.frequency.value = 14000

    const masterGain = ctx.createGain()
    masterGain.gain.value = 0.0001
    masterGain.connect(distFilter).connect(pan).connect(this.buses.vehicle)

    const stopList = []

    if (profile.type === 'ev') {
      const motorOsc = ctx.createOscillator()
      motorOsc.type = 'sine'
      motorOsc.frequency.value = profile.baseHz

      const gearOsc = ctx.createOscillator()
      gearOsc.type = 'triangle'
      gearOsc.frequency.value = profile.baseHz * 2

      const invOsc = ctx.createOscillator()
      invOsc.type = 'sine'
      invOsc.frequency.value = profile.inverterHz

      const gearGain = ctx.createGain()
      gearGain.gain.value = 0.28
      const invGain = ctx.createGain()
      invGain.gain.value = 0.08

      const windSrc = ctx.createBufferSource()
      windSrc.buffer = this.noiseBuffer
      windSrc.loop = true
      const windFilter = ctx.createBiquadFilter()
      windFilter.type = 'bandpass'
      windFilter.Q.value = 0.7
      windFilter.frequency.value = 340
      const windGain = ctx.createGain()
      windGain.gain.value = 0.001

      motorOsc.connect(masterGain)
      gearOsc.connect(gearGain).connect(masterGain)
      invOsc.connect(invGain).connect(masterGain)
      windSrc.connect(windFilter).connect(windGain).connect(masterGain)

      motorOsc.start()
      gearOsc.start()
      invOsc.start()
      windSrc.start()
      stopList.push(motorOsc, gearOsc, invOsc, windSrc)

      this.powertrain = {
        type: 'ev',
        profile,
        pan,
        distFilter,
        masterGain,
        motorOsc,
        gearOsc,
        invOsc,
        invGain,
        windFilter,
        windGain,
        stopList,
      }
    } else {
      const fireOsc = ctx.createOscillator()
      fireOsc.type = 'sawtooth'

      const subOsc = ctx.createOscillator()
      subOsc.type = 'triangle'

      const jitter = ctx.createOscillator()
      jitter.type = 'sine'
      jitter.frequency.value = profile.type === 'diesel' ? 7.5 : 5.2
      const jitterGain = ctx.createGain()
      jitterGain.gain.value = 1.6
      jitter.connect(jitterGain).connect(fireOsc.frequency)

      const subGain = ctx.createGain()
      subGain.gain.value = profile.type === 'diesel' ? 0.85 : 0.62

      const shaper = ctx.createWaveShaper()
      shaper.curve = this.saturatorCurve
      shaper.oversample = '2x'

      const exhaustLP = ctx.createBiquadFilter()
      exhaustLP.type = 'lowpass'
      exhaustLP.Q.value = 1.6
      exhaustLP.frequency.value = profile.exhaustHz

      const barkBP = ctx.createBiquadFilter()
      barkBP.type = 'bandpass'
      barkBP.Q.value = 1.35
      barkBP.frequency.value = profile.barkHz
      const barkGain = ctx.createGain()
      barkGain.gain.value = 0.38

      const intakeSrc = ctx.createBufferSource()
      intakeSrc.buffer = this.noiseBuffer
      intakeSrc.loop = true
      const intakeBP = ctx.createBiquadFilter()
      intakeBP.type = 'bandpass'
      intakeBP.Q.value = 0.85
      intakeBP.frequency.value = 480
      const intakeGain = ctx.createGain()
      intakeGain.gain.value = 0.08

      const turboOsc = ctx.createOscillator()
      turboOsc.type = 'sine'
      turboOsc.frequency.value = 1300
      const turboGain = ctx.createGain()
      turboGain.gain.value = 0.0001

      fireOsc.connect(shaper)
      subOsc.connect(subGain).connect(shaper)
      shaper.connect(exhaustLP).connect(masterGain)
      shaper.connect(barkBP).connect(barkGain).connect(masterGain)
      intakeSrc.connect(intakeBP).connect(intakeGain).connect(masterGain)
      turboOsc.connect(turboGain).connect(masterGain)

      // Diesel injection clatter band
      let clatterBP = null
      let clatterGain = null
      if (profile.type === 'diesel') {
        clatterBP = ctx.createBiquadFilter()
        clatterBP.type = 'bandpass'
        clatterBP.Q.value = 2.2
        clatterBP.frequency.value = 1150
        clatterGain = ctx.createGain()
        clatterGain.gain.value = 0.24
        shaper.connect(clatterBP).connect(clatterGain).connect(masterGain)
      }

      fireOsc.start()
      subOsc.start()
      jitter.start()
      intakeSrc.start()
      turboOsc.start()
      stopList.push(fireOsc, subOsc, jitter, intakeSrc, turboOsc)

      this.powertrain = {
        type: profile.type,
        profile,
        pan,
        distFilter,
        masterGain,
        fireOsc,
        subOsc,
        exhaustLP,
        barkBP,
        barkGain,
        intakeBP,
        intakeGain,
        turboOsc,
        turboGain,
        clatterBP,
        clatterGain,
        stopList,
      }
    }
  }

  ensureSkidSynth() {
    const ctx = this.ctx
    if (!ctx || this.skidSynth || !this.noiseBuffer) return
    const pan = ctx.createPanner()
    pan.refDistance = 6
    pan.rolloffFactor = 0.45

    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    src.loop = true

    const bp1 = ctx.createBiquadFilter()
    bp1.type = 'bandpass'
    bp1.frequency.value = 920
    bp1.Q.value = 5.2

    const bp2 = ctx.createBiquadFilter()
    bp2.type = 'bandpass'
    bp2.frequency.value = 1480
    bp2.Q.value = 6.0

    const gain = ctx.createGain()
    gain.gain.value = 0.0001

    src.connect(bp1).connect(gain)
    src.connect(bp2).connect(gain)
    gain.connect(pan).connect(this.buses.vehicle)
    src.start(ctx.currentTime, 0.4)

    this.skidSynth = { src, bp1, bp2, gain, pan }
  }

  start(vehicle, scenario, mass) {
    this.unlock()
    this.active = true
    this.vehicle = vehicle
    this.mix = mixes[scenario] || mixes.full
    this.mass = mass
    this.lastWall = -Infinity
    this.lastGear = 1
    this.prevSpeed = 0
    this.prevTime = 0
    this.impactTime = null
    this.airBrakeFired = false
  }

  hit(group, volume, rate, delay = 0, point = this.point) {
    const name = group + (1 + Math.floor(Math.random() * variants[group]))
    this.play(name, 'impact', volume, rate, point, delay)
  }

  impact({ point, speed, wall = false }) {
    if (!this.active || !this.ctx) return
    if (this.point) {
      if (wall && speed > 1 && this.ctx.currentTime - this.lastWall > 0.25) {
        this.lastWall = this.ctx.currentTime
        const wallPow = clamp(speed / 18)
        this.playSubThud(0.45 * wallPow, 52, 22, 0.12, point)
        this.playNoiseBurst({ volume: 0.35 * wallPow, filterType: 'lowpass', freq: 380, decay: 0.14, point })
        this.hit('metal_hit', Math.min(0.62, 0.18 + wallPow * 0.45), 0.62, 0, point)
        this.hit('breaking', Math.min(0.42, 0.1 + wallPow * 0.32), 0.78, 0.02, point)
      }
      return
    }

    this.point = { ...point }
    this.impactTime = this.ctx.currentTime
    this.stage = 0
    const power = this.power = strength(speed, this.mass)
    const cinema = this.settings.profile === 'Cinematic'
    const cScale = cinema ? 1.16 : 1.0
    const pitch = this.mix.pitch
    const rate = (cinema ? 0.90 : 1.0) * (0.90 + 0.12 * pitch)

    // 1. Sub-bass pressure shockwave + broadband collision transient (no laser sweep)
    this.playSubThud((0.42 + 0.62 * power) * cScale, 58, 22, 0.16, point)
    this.playNoiseBurst({
      volume: (0.35 + 0.55 * power) * cScale,
      filterType: 'lowpass',
      freq: 420,
      endFreq: 95,
      decay: 0.16,
      point,
    })
    this.play('collision', 'impact', (0.28 + power * 0.75) * cScale, rate * 0.92, point)

    // 2. Multi-weight real steel chassis + outer panel Foley slam
    this.hit('metal_hit', (0.32 + 0.58 * power) * cScale, pitch * 0.58, 0, point)
    this.hit('metal_hit', (0.20 + 0.42 * power) * cScale, pitch * 1.04, 0.008, point)
    this.hit('wood_hit', (0.12 + 0.24 * power) * cScale, 0.66, 0.012, point)
    if (this.mass > 1100 || this.vehicle === 'truck') {
      this.hit('metal_hit', 0.48 * power * cScale, 0.42, 0.016, point)
    }

    if (speed < 4) return

    // 3. Multi-layered structural tear & sheet-metal folding
    this.play('crumple', 'impact', power * (cinema ? 0.92 : 0.72), rate, point, 0.018)
    this.play('crumple', 'impact', power * 0.48, rate * 0.74, point, 0.055)
    this.hit('breaking', power * 0.52 * cScale, 0.82, 0.022, point)
    this.hit('breaking', power * 0.36 * cScale, 1.08, 0.068, point)
    this.hit('rock_hit', power * 0.34, 0.88, 0.11, point)

    // 4. Windshield / side-window shatter & stereo concrete shard rain
    if (speed >= 8) {
      const glassAmt = power * this.mix.glass * cScale
      this.hit('glass_breaking', glassAmt * 0.78, 0.98, 0.036, { ...point, z: point.z - 0.35 })
      this.hit('glass_breaking', glassAmt * 0.54, 1.12, 0.088, { ...point, z: point.z + 0.35 })
      for (let i = 0; i < 5; i++) {
        const offset = { ...point, z: point.z + (i - 2) * 0.55, y: 0.08 }
        this.hit('glass_falling', glassAmt * (0.38 - i * 0.04), 1.18 - i * 0.1, 0.20 + i * 0.15, offset)
      }
    }

    // 5. Airbag deployment pop + pressurized coolant/radiator hiss on severe frontal hits
    if (speed >= 8.5 && (this.mix.airbag || 0) > 0.2) {
      const ab = power * (this.mix.airbag || 0.7)
      this.playNoiseBurst({
        volume: ab * 0.45,
        filterType: 'bandpass',
        freq: 1180,
        endFreq: 420,
        q: 1.4,
        attack: 0.002,
        decay: 0.055,
        delay: 0.032,
        point,
      })
      this.playNoiseBurst({
        volume: ab * 0.16,
        filterType: 'bandpass',
        freq: 3100,
        endFreq: 1800,
        q: 1.2,
        attack: 0.03,
        decay: 0.42,
        delay: 0.075,
        point,
      })
    }

    // 6. Post-impact hardware & trim debris cascade
    this.hit('metal_falling', power * 0.44, pitch * 0.96, 0.28, point)
    this.hit('metal_falling', power * 0.38, 0.72, 0.62, { ...point, z: point.z + 0.5 })
    this.hit('metal_falling', power * 0.28, 0.64, 1.05, { ...point, z: point.z - 0.4 })
  }

  crush(depth) {
    if (!this.point) return
    const thresholds = [0.08, 0.20, 0.36, 0.54, 0.72, 0.88]
    while (this.stage < thresholds.length && depth >= thresholds[this.stage]) {
      const group = this.stage % 2 === 0 ? 'breaking' : 'metal_hit'
      this.hit(
        group,
        this.power * (0.42 - this.stage * 0.04),
        this.mix.pitch * (1.04 - this.stage * 0.07),
        0.02 + this.stage * 0.014,
      )
      this.stage++
    }
  }

  loop(name, gain, rate, point) {
    let voice = this.loops.get(name)
    if (!voice && gain > 0.001) {
      voice = this.play(name, 'vehicle', 0, rate, point, 0, true)
      if (voice) this.loops.set(name, voice)
    }
    if (!voice) return
    position(voice.pan, point)
    smooth(voice.gain.gain, gain, this.ctx.currentTime)
    smooth(voice.source.playbackRate, rate, this.ctx.currentTime)
  }

  frame(camera, car, truck) {
    if (!this.active || !this.ctx || !car) return
    const now = this.ctx.currentTime
    const listener = this.ctx.listener
    const e = camera.matrixWorld.elements
    if (listener.positionX) {
      position(listener, camera.position)
      listener.forwardX.value = -e[8]
      listener.forwardY.value = -e[9]
      listener.forwardZ.value = -e[10]
      listener.upX.value = e[4]
      listener.upY.value = e[5]
      listener.upZ.value = e[6]
    }

    const mover = truck || car
    const v = mover.linvel()
    const speed = Math.max(0, Math.hypot(v.x, v.z) - 0.15)
    const dt = this.prevTime ? Math.max(0.008, now - this.prevTime) : 0.016
    const accel = (speed - this.prevSpeed) / dt
    this.prevSpeed = speed
    this.prevTime = now

    const point = mover.translation()
    const dist = Math.hypot(e[12] - point.x, e[13] - point.y, e[14] - point.z)

    // Update real-time powertrain synth
    this.ensurePowertrain()
    if (this.powertrain) {
      const pt = this.powertrain
      const p = pt.profile
      position(pt.pan, point)
      smooth(pt.distFilter.frequency, 15000 / (1 + 0.075 * Math.max(0, dist - 5)), now)

      const crashedForSec = this.impactTime != null ? now - this.impactTime : -1
      const stallFade = crashedForSec >= 0 ? Math.max(0, 1 - crashedForSec / 1.35) : 1
      const throttle = crashedForSec >= 0 ? 0.05 : clamp(0.38 + accel * 0.08 + speed * 0.018)

      if (pt.type === 'ev') {
        const { normRpm } = computeGearedRpm(speed, p)
        const fMotor = p.baseHz + (p.maxHz - p.baseHz) * normRpm
        smooth(pt.motorOsc.frequency, fMotor, now, 0.03)
        smooth(pt.gearOsc.frequency, fMotor * 2.0, now, 0.03)
        smooth(pt.invOsc.frequency, p.inverterHz + 1550 * normRpm, now, 0.04)
        smooth(pt.invGain.gain, 0.03 + 0.14 * throttle * clamp(speed / 4), now, 0.04)
        smooth(pt.windFilter.frequency, 260 + 950 * normRpm, now, 0.05)
        smooth(pt.windGain.gain, 0.02 + 0.85 * Math.pow(normRpm, 1.35), now, 0.05)
        const targetGain = p.gain * clamp(speed / 3.5) * (crashedForSec >= 0 ? stallFade * 0.4 : 1)
        smooth(pt.masterGain.gain, targetGain, now, 0.035)
      } else {
        const { rpm, gear, normRpm } = computeGearedRpm(speed, p)
        if (gear > this.lastGear && crashedForSec < 0 && speed > 4) {
          this.lastGear = gear
          // Subtle DSG/AMG upshift exhaust bark
          this.playNoiseBurst({
            bus: 'vehicle',
            volume: p.type === 'diesel' ? 0.08 : 0.16,
            filterType: 'lowpass',
            freq: p.barkHz * 0.75,
            decay: 0.075,
            point,
          })
        }
        const effectiveRpm = crashedForSec >= 0 ? Math.max(240, rpm * (1 - 0.55 * clamp(crashedForSec))) : rpm
        const fireHz = (effectiveRpm / 60) * (p.cylinders / 2)
        smooth(pt.fireOsc.frequency, Math.max(12, fireHz), now, 0.028)
        smooth(pt.subOsc.frequency, Math.max(6, fireHz * 0.5), now, 0.028)
        smooth(pt.exhaustLP.frequency, p.exhaustHz * (0.85 + 2.1 * normRpm + 0.65 * throttle), now, 0.03)
        smooth(pt.barkBP.frequency, p.barkHz * (0.75 + 0.85 * normRpm), now, 0.03)
        smooth(pt.barkGain.gain, 0.22 + 0.55 * throttle * normRpm, now, 0.035)
        smooth(pt.intakeBP.frequency, 360 + 1150 * normRpm, now, 0.04)
        smooth(pt.intakeGain.gain, 0.04 + 0.34 * throttle * (0.3 + normRpm), now, 0.04)

        const boost = clamp((normRpm - 0.32) / 0.68) * throttle
        smooth(pt.turboOsc.frequency, (p.type === 'diesel' ? 1150 : 1450) + 1450 * boost, now, 0.06)
        smooth(pt.turboGain.gain, p.turbo * 0.09 * boost * (crashedForSec >= 0 ? 0.2 : 1), now, 0.06)

        if (p.type === 'diesel' && crashedForSec > 0.12 && !this.airBrakeFired) {
          this.airBrakeFired = true
          this.playNoiseBurst({
            bus: 'vehicle',
            volume: 0.26,
            filterType: 'bandpass',
            freq: 2500,
            endFreq: 1600,
            q: 1.5,
            attack: 0.015,
            decay: 0.48,
            point,
          })
        }

        const idlePresent = speed > 0.3 ? 1 : 0.42
        const targetGain = p.gain * idlePresent * (0.55 + 0.65 * normRpm) * stallFade
        smooth(pt.masterGain.gain, targetGain, now, 0.035)
      }
    }

    // Concrete road tire roll (more audible & realistic speed curve)
    const tireGain = (engines[this.vehicle]?.type === 'ev' ? 0.24 : 0.16) * Math.pow(clamp(speed / 26), 1.15)
    this.loop('tires', tireGain, 0.58 + speed * 0.034, point)

    // Lateral yaw/skid tire screech & scrub after impact or during spinout
    if (this.point) {
      const slide = car.linvel()
      const angVel = Math.abs(car.angvel?.().y ?? 0)
      const slip = Math.hypot(slide.x, slide.z)
      const skidIntensity = clamp((slip - 0.6) / 7.5 + angVel * 0.22) * this.mix.scrape
      this.loop('scrub', 0.22 * skidIntensity, 0.78 + slip * 0.026, car.translation())

      this.ensureSkidSynth()
      if (this.skidSynth) {
        position(this.skidSynth.pan, car.translation())
        smooth(this.skidSynth.bp1.frequency, 860 + slip * 18, now, 0.04)
        smooth(this.skidSynth.bp2.frequency, 1420 + angVel * 45, now, 0.04)
        smooth(this.skidSynth.gain.gain, 0.18 * Math.pow(skidIntensity, 1.35), now, 0.035)
      }
    }

    for (const { pan, filter } of this.voices) {
      if (!pan || !filter) continue
      const voiceDist = Math.hypot(e[12] - pan.positionX.value, e[13] - pan.positionY.value, e[14] - pan.positionZ.value)
      smooth(filter.frequency, 17000 / (1 + 0.085 * Math.max(0, voiceDist - 5)), now)
    }
  }

  reset() {
    this.active = false
    this.point = null
    this.impactTime = null
    this.airBrakeFired = false
    this.loops.clear()

    if (this.powertrain) {
      for (const node of this.powertrain.stopList) {
        try { node.stop() } catch {}
        try { node.disconnect() } catch {}
      }
      try {
        this.powertrain.masterGain.disconnect()
        this.powertrain.distFilter.disconnect()
        this.powertrain.pan.disconnect()
      } catch {}
      this.powertrain = null
    }

    if (this.skidSynth) {
      try { this.skidSynth.src.stop() } catch {}
      try {
        this.skidSynth.src.disconnect()
        this.skidSynth.bp1.disconnect()
        this.skidSynth.bp2.disconnect()
        this.skidSynth.gain.disconnect()
        this.skidSynth.pan.disconnect()
      } catch {}
      this.skidSynth = null
    }

    for (const voice of this.voices) {
      try { voice.source.stop() } catch {}
      try { voice.gain.disconnect() } catch {}
      this.voices.delete(voice)
    }

    if (this.ctx) {
      const impulse = this.reverb.buffer
      try {
        this.buses.impact.disconnect(this.reverb)
        this.vehicleWet.disconnect(this.reverb)
        this.reverb.disconnect()
      } catch {}
      this.reverb = this.ctx.createConvolver()
      this.reverb.buffer = impulse
      this.buses.impact.connect(this.reverb)
      this.vehicleWet.connect(this.reverb)
      this.reverb.connect(this.wet)
    }
  }

  dispose() {
    this.reset()
    this.ctx?.close()
    this.ctx = null
    this.voices.clear()
    this.buffers.clear()
  }
}
