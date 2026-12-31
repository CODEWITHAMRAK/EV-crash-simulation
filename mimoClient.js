import { crashScenarios, maxCrush, maxRearCrush, maxSideCrush } from './crushResponse.js'
import { buildVehicleRegions, vehicles } from './vehicle.js'

export const DEFAULT_MIMO_MODEL = 'mimo-v2.6-flash'

export const mimoModels = [
  { id: 'mimo-v2.6-flash', label: 'Fast Audit', tag: 'Thinking off' },
  { id: 'mimo-v2.6-flash', label: 'Deep Audit', tag: 'Thinking on' },
]

const VALID_VIEWS = ['Isometric', 'Driver', 'Side', 'Top', 'Underbody']
const STORAGE_KEY = 'evc.mimo.config.v1'

export function loadSavedMimoConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return {
      model: DEFAULT_MIMO_MODEL,
      thinking: typeof parsed.thinking === 'boolean' ? parsed.thinking : false,
    }
  } catch {
    return { model: DEFAULT_MIMO_MODEL, thinking: false }
  }
}

export function saveMimoConfig(next) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      model: DEFAULT_MIMO_MODEL,
      thinking: Boolean(next.thinking),
    }))
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export async function fetchMimoStatus() {
  try {
    const res = await fetch('/api/mimo/status')
    if (!res.ok) return { hasEnvKey: false }
    return await res.json()
  } catch {
    return { hasEnvKey: false }
  }
}

export function buildMimoPayload({
  model = 'mimo-v2.6-flash',
  messages,
  thinking = true,
  stream = true,
  responseFormat = null,
  maxCompletionTokens = 2048,
  temperature = 0.25,
}) {
  const isUltraspeed = model === 'mimo-v2.6-pro-ultraspeed'
  const payload = {
    model,
    messages,
    stream,
    max_completion_tokens: maxCompletionTokens,
    thinking: { type: thinking ? 'enabled' : 'disabled' },
  }
  // Per MiMo-V2.6 docs, custom temperature/top_p are disallowed when thinking is enabled or on ultraspeed.
  if (!thinking && !isUltraspeed) {
    payload.temperature = temperature
  }
  if (responseFormat) {
    payload.response_format = responseFormat
  }
  return payload
}

export async function streamMimoChat({
  model = 'mimo-v2.6-flash',
  messages,
  thinking = true,
  maxCompletionTokens = 2048,
  responseFormat = null,
  signal,
  onReasoning,
  onContent,
}) {
  const body = buildMimoPayload({
    model,
    messages,
    thinking,
    stream: true,
    responseFormat,
    maxCompletionTokens,
  })

  const res = await fetch('/api/mimo/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const text = await res.text()
    let message = `MiMo API returned HTTP ${res.status}`
    try {
      const errJson = JSON.parse(text)
      message = errJson?.error?.message || errJson?.message || message
    } catch {
      if (text) message = text.slice(0, 220)
    }
    throw new Error(message)
  }

  const reader = res.body?.getReader()
  if (!reader) throw new Error('Streaming response body unavailable.')

  const decoder = new TextDecoder()
  let buffer = ''
  let fullReasoning = ''
  let fullContent = ''
  let finishReason = null

  const processLine = rawLine => {
    const line = rawLine.trim()
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    try {
      const chunk = JSON.parse(data)
      const choice = chunk?.choices?.[0]
      if (choice?.finish_reason) finishReason = choice.finish_reason
      const delta = choice?.delta
      if (!delta) return
      const rChunk = delta.reasoning_content ?? delta.reasoning
      if (rChunk) {
        fullReasoning += rChunk
        onReasoning?.(fullReasoning, rChunk)
      }
      if (delta.content) {
        fullContent += delta.content
        onContent?.(fullContent, delta.content)
      }
    } catch {
      // Ignore partial non-JSON SSE keepalives
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      buffer += decoder.decode()
      if (buffer) {
        for (const rawLine of buffer.split(/\r?\n/)) processLine(rawLine)
      }
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const rawLine of lines) processLine(rawLine)
  }

  return { reasoning: fullReasoning, content: fullContent, finishReason }
}

export function buildCrashContext({
  vehicleId = 'octavia',
  scenarioId = 'full',
  launchSpeed = 50,
  distance = 9.3,
  telemetry = null,
  damageSummary = null,
  batteryImpact = null,
  batteryModules = [],
  regions = null,
  selectedPart = '',
}) {
  const spec = vehicles[vehicleId] || vehicles.octavia
  const scenario = crashScenarios[scenarioId] || crashScenarios.full
  const activeRegions = (regions || buildVehicleRegions(spec)).map(r => ({
    id: r.id,
    length: +r.length.toFixed(2),
    width: +r.width.toFixed(2),
    height: +r.height.toFixed(2),
    x: +r.x.toFixed(2),
    y: +r.y.toFixed(2),
    z: +r.z.toFixed(2),
  }))

  const hasCrash = Boolean(telemetry)
  return {
    vehicle: {
      id: spec.id,
      label: spec.label,
      massKg: spec.mass,
      dimensionsM: { length: spec.length, width: spec.width, height: spec.height },
      batteryBayM: spec.battery,
    },
    setup: {
      scenarioId: scenario.id,
      scenarioLabel: scenario.label,
      striker: scenario.hasTruck ? '6500 kg Freightliner Cascadia dump truck' : 'Rigid lab barrier/pole',
      launchSpeedKmh: launchSpeed,
      startingDistanceM: +Number(distance).toFixed(1),
      colliders: activeRegions,
    },
    impactRecorded: hasCrash,
    telemetry: hasCrash ? {
      impactSpeedKmh: +telemetry.speed.toFixed(1),
      peakCrushM: +telemetry.crushDepth.toFixed(3),
      peakCrushMm: Math.round(telemetry.crushDepth * 1000),
      peakDecelMs2: +telemetry.deceleration.toFixed(1),
      peakDecelG: +(telemetry.deceleration / 9.81).toFixed(1),
      impulseNs: Math.round(telemetry.impulse),
      reboundSpeedKmh: +telemetry.reboundSpeed.toFixed(1),
      peakPitchDeg: +telemetry.peakPitch.toFixed(1),
      peakYawDeg: +telemetry.peakYaw.toFixed(1),
      zonesMm: damageSummary ? {
        frontLeft: damageSummary.frontLeftMm,
        frontCenter: damageSummary.frontCenterMm,
        frontRight: damageSummary.frontRightMm,
        sideDoorBPillar: damageSummary.sideMm,
        rearTrunkQuarter: damageSummary.rearMm,
        frontWheelSetback: damageSummary.frontSetbackMm,
        rearWheelSetback: damageSummary.rearSetbackMm,
        cabinGlass: damageSummary.glassStatus,
      } : null,
      batteryPack: {
        status: batteryImpact?.statusLabel || 'Nominal',
        stressPct: Math.round((batteryImpact?.stressLevel || 0) * 100),
        modules: batteryModules.map(m => ({
          id: m.label.replace('Module ', ''),
          status: m.status,
          stressPct: Math.round(m.stress * 100),
          intrusionMm: m.intrusionMm,
        })),
      },
    } : null,
    selectedPart: selectedPart || null,
  }
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val))
}

/**
 * Validate and clamp an LLM test-director JSON plan against simulator bounds.
 */
export function normalizeDirectorPlan(raw, fallbackVehicleId = 'octavia', fallbackScenarioId = 'full') {
  if (!raw || typeof raw !== 'object') return null
  const vehicleId = vehicles[raw.vehicleId] ? raw.vehicleId : (vehicles[fallbackVehicleId] ? fallbackVehicleId : 'octavia')
  const spec = vehicles[vehicleId]
  const scenarioId = crashScenarios[raw.scenarioId] ? raw.scenarioId : fallbackScenarioId
  const launchSpeed = typeof raw.launchSpeed === 'number' && Number.isFinite(raw.launchSpeed)
    ? Math.round(clamp(raw.launchSpeed, 10, 120))
    : undefined
  const distance = typeof raw.distance === 'number' && Number.isFinite(raw.distance)
    ? +clamp(raw.distance, 1, 20).toFixed(1)
    : undefined
  const cameraView = VALID_VIEWS.includes(raw.cameraView) ? raw.cameraView : undefined

  const colliderTweaks = Array.isArray(raw.colliderTweaks)
    ? raw.colliderTweaks
      .filter(t => t && typeof t.id === 'string')
      .map(t => {
        const clean = { id: t.id }
        if (typeof t.length === 'number') clean.length = +clamp(t.length, .05, spec.length).toFixed(2)
        if (typeof t.width === 'number') clean.width = +clamp(t.width, .05, spec.width * 1.5).toFixed(2)
        if (typeof t.height === 'number') clean.height = +clamp(t.height, .05, spec.height * 1.5).toFixed(2)
        if (typeof t.x === 'number') clean.x = +clamp(t.x, -spec.length / 2, spec.length / 2).toFixed(2)
        if (typeof t.y === 'number') clean.y = +clamp(t.y, 0, spec.height).toFixed(2)
        if (typeof t.z === 'number') clean.z = +clamp(t.z, -spec.width / 2, spec.width / 2).toFixed(2)
        return clean
      })
    : []

  return {
    vehicleId,
    scenarioId,
    launchSpeed,
    distance,
    cameraView,
    colliderTweaks,
    resetColliders: Boolean(raw.resetColliders),
    autoRun: Boolean(raw.autoRun),
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    rationale: typeof raw.rationale === 'string' ? raw.rationale : '',
  }
}

export function extractJsonObject(text) {
  if (!text) return null
  const fence = text.match(/```(?:json|test-plan)?\s*([\s\S]*?)```/i)
  const candidate = fence ? fence[1] : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
}

export function buildDirectorMessages(prompt, context) {
  const vehicleList = Object.values(vehicles).map(v => `${v.id} (${v.label}, ${v.mass} kg)`).join('; ')
  const scenarioList = Object.values(crashScenarios).map(s => `${s.id} (${s.label}${s.hasTruck ? ', uses Freightliner truck' : ''})`).join('; ')
  return [
    {
      role: 'system',
      content: `You are the AI Audit Test Director for EVC Impact Lab, a 6-DOF Rapier + Three.js EV crash simulator.
Convert the user's request into a single valid JSON object (no markdown outside JSON) with keys:
{
  "vehicleId": one of [${Object.keys(vehicles).join(', ')}],
  "scenarioId": one of [${Object.keys(crashScenarios).join(', ')}],
  "launchSpeed": integer km/h from 10 to 120,
  "distance": number metres from 1.0 to 20.0 (9.3 is standard for frontal, 12-16 gives truck space),
  "cameraView": optional one of [${VALID_VIEWS.join(', ')}],
  "autoRun": boolean (true if user says run/test/launch/crash/simulate/check),
  "summary": short 1-sentence label of the configured test,
  "rationale": concise 1-2 sentence safety engineering note explaining why these parameters fit the request
}

Vehicles: ${vehicleList}
Scenarios: ${scenarioList}
Current live simulator state: ${JSON.stringify(context)}
Reference physical caps: frontal maxCrush=${maxCrush}m, side maxSideCrush=${maxSideCrush}m, rear maxRearCrush=${maxRearCrush}m.`,
    },
    { role: 'user', content: prompt },
  ]
}

export function buildAnalystMessages({ mode = 'audit', question = '', context, history = [] }) {
  const system = `You are the AI Audit EV Crashworthiness & HV Battery Safety Engineer inside EVC Impact Lab.
Always respond in crisp, structured Markdown (headings, bullet lists, bold numbers, and concise tables when helpful). NEVER wrap your main analysis inside JSON or output raw JSON alone.
Keep any internal reasoning brief so the final Markdown response is always complete.
Be quantitative and strictly grounded in the provided simulation telemetry. Never invent measurements not in the JSON context.
Vehicle lineup: 2025 Skoda Octavia RS (1800 kg), 2023 Mercedes-Benz A45 S AMG (1680 kg), Tesla Roadster (2000 kg).
Battery grid: 12 modules A1-C4 (Row A left -Z, Row B center, Row C right +Z; Col 1 rear to Col 4 front).
Only if recommending a modified follow-up simulation (different speed, scenario, vehicle, or collider tweak), append ONE small fenced block at the very end formatted exactly as:
\`\`\`test-plan
{"vehicleId":"octavia","scenarioId":"full","launchSpeed":64,"colliderTweaks":[],"autoRun":false,"summary":"Short 5-word test label"}
\`\`\`

Live Simulation Snapshot:
${JSON.stringify(context)}`

  const msgs = [{ role: 'system', content: system }]
  for (const h of history.slice(-6)) {
    if (h.role === 'user' || h.role === 'assistant') {
      msgs.push({ role: h.role, content: h.content })
    }
  }

  if (mode === 'audit') {
    msgs.push({
      role: 'user',
      content: context.impactRecorded
        ? `Perform a structured post-crash forensic audit for this ${context.setup.scenarioLabel} run on ${context.vehicle.label}:
1. Structural energy & crumple balance (crush mm, g-load, rebound, pitch/yaw, setback).
2. HV battery pack triage (callout highest-stress A1-C4 modules and thermal-runaway intrusion risk).
3. One concrete engineering mitigation or follow-up test-plan.`
        : `No crash impact has been recorded yet for the current armed setup (${context.vehicle.label}, ${context.setup.scenarioLabel} at ${context.setup.launchSpeedKmh} km/h). Give a crisp pre-crash risk prediction (expected load path, g-load band, and which battery modules A1-C4 face highest intrusion) plus 1 recommended follow-up test.`,
    })
  } else {
    msgs.push({ role: 'user', content: question })
  }
  return msgs
}
