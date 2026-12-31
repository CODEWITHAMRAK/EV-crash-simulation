import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { CameraControls, CameraControlsImpl, MeshReflectorMaterial } from '@react-three/drei'
import { ACESFilmicToneMapping } from 'three'
import { ArrowLeft, BatteryCharging, Car, Crosshair, RotateCcw, Sparkles } from 'lucide-react'
import { PostEffects, StudioLighting } from './graphics.jsx'
import { CrashVehicle } from './CrashVehicle.jsx'
import { BatteryPack } from './InspectionCamera.jsx'
import { computeBatteryModules, summarizeCarDamage } from './crushResponse.js'
import { vehicles } from './vehicle.js'
import { MotionToggle, SlidingTabs } from './MotionUI.jsx'
import { CrashAssistant } from './CrashAssistant.jsx'
import { LabLoader } from './LabLoader.jsx'
import { buildCrashContext } from './mimoClient.js'

const { ACTION } = CameraControlsImpl
const mouseButtons = { left: ACTION.ROTATE, right: ACTION.TRUCK, middle: ACTION.DOLLY, wheel: ACTION.DOLLY }

const studioPresets = {
  both: { label: 'Side-by-side', eye: [4.3, 2.75, 5.5], target: [0, .48, .15] },
  car: { label: 'Car focus', eye: [2.6, 1.35, 2.3], target: [-.1, .55, -1.25] },
  battery: { label: 'Battery focus', eye: [1.7, 1.85, 3.6], target: [.2, .42, 1.55] },
}

const focusTabOptions = Object.entries(studioPresets).map(([id, cfg]) => ({ id, label: cfg.label }))

function StudioCamera({ focusMode, resetTick }) {
  const controls = useRef()
  useEffect(() => {
    const c = controls.current
    if (!c) return
    const p = studioPresets[focusMode] || studioPresets.both
    c.setLookAt(p.eye[0], p.eye[1], p.eye[2], p.target[0], p.target[1], p.target[2], true)
  }, [focusMode, resetTick])

  return <CameraControls
    ref={controls}
    makeDefault
    smoothTime={.25}
    minDistance={.6}
    maxDistance={18}
    maxPolarAngle={Math.PI / 2 - .02}
    mouseButtons={mouseButtons}
  />
}

function pickPartLabel(object) {
  for (let part = object; part; part = part.parent) {
    if (part.userData?.label) return part.userData.label
    if (/^Wheel[0-3]$/.test(part.name)) {
      return ['Rear left wheel', 'Front left wheel', 'Rear right wheel', 'Front right wheel'][Number(part.name.slice(-1))]
    }
    if (part.name) return part.name.replaceAll('_', ' ')
  }
  return 'Body panel'
}

function StudioScene({ snapshot, focusMode, resetTick, xrayShell, selectedPart, hoveredPart, onSelectPart, onHoverPart, ultraGraphics = true, onReady }) {
  const spec = vehicles[snapshot.vehicleId] || vehicles.octavia
  const readyRef = useRef(false)
  useEffect(() => {
    if (readyRef.current) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (!readyRef.current) {
          readyRef.current = true
          onReady?.()
        }
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
    }
  }, [onReady])
  const studioBatteryRegion = useMemo(
    () => ({ x: 0, y: 0, z: 0, length: spec.battery.length, height: spec.battery.height, width: spec.battery.width }),
    [spec],
  )
  const carGroup = useRef()
  const crushRef = useRef(snapshot.crush)
  const wheelStatesRef = useRef(snapshot.wheelStates)
  const hoodPopRef = useRef(snapshot.hoodPop)
  const batteryImpactRef = useRef(snapshot.batteryImpact)

  crushRef.current = snapshot.crush
  wheelStatesRef.current = snapshot.wheelStates
  hoodPopRef.current = snapshot.hoodPop
  batteryImpactRef.current = snapshot.batteryImpact

  return <>
    <color attach="background" args={['#d8e0e2']}/>
    <StudioLighting/>
    <StudioCamera focusMode={focusMode} resetTick={resetTick}/>
    {ultraGraphics && <PostEffects />}

    {/* Studio floor */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow onClick={() => onSelectPart('')}>
      <circleGeometry args={[20, 64]}/>
      {ultraGraphics ? (
        <MeshReflectorMaterial
          blur={[300, 90]}
          resolution={512}
          mixBlur={.9}
          mixStrength={.42}
          roughness={.64}
          depthScale={1.0}
          minDepthThreshold={.4}
          maxDepthThreshold={1.35}
          color="#cbd4d6"
          metalness={.14}
          mirror={.32}
        />
      ) : (
        <meshStandardMaterial color="#cfd7d9" roughness={.88} metalness={.02}/>
      )}
    </mesh>

    {/* Damaged car turntable plinth */}
    <group position={[-.1, 0, -1.25]}>
      <mesh position={[0, .012, 0]} receiveShadow>
        <cylinderGeometry args={[2.95, 3.02, .024, 64]}/>
        <meshStandardMaterial color="#586367" roughness={.72} metalness={.18}/>
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, .026, 0]}>
        <ringGeometry args={[2.82, 2.91, 64]}/>
        <meshStandardMaterial color="#e8b635" roughness={.52} metalness={.15}/>
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, .026, 0]}>
        <ringGeometry args={[2.02, 2.05, 64]}/>
        <meshStandardMaterial color="#879599" roughness={.55} metalness={.28}/>
      </mesh>
      <group
        ref={carGroup}
        position={[0, .024, 0]}
        onClick={e => {
          if (e.delta > 4) return
          e.stopPropagation()
          onSelectPart(pickPartLabel(e.object))
        }}
      >
        <CrashVehicle
          spec={spec}
          crush={crushRef}
          vehicleVisual={carGroup}
          xray={xrayShell}
          wheelStates={wheelStatesRef}
          hoodPop={hoodPopRef}
        />
        {xrayShell && (
          <BatteryPack
            region={spec.battery}
            vehicleSpec={spec}
            xray
            selected={selectedPart}
            hovered={hoveredPart}
            batteryImpact={batteryImpactRef}
          />
        )}
      </group>
    </group>

    {/* Extracted high-voltage battery pack inspection stand */}
    <group position={[.2, 0, 1.55]}>
      <mesh position={[0, .17, 0]} castShadow receiveShadow>
        <boxGeometry args={[spec.battery.length + .15, .34, spec.battery.width + .15]}/>
        <meshStandardMaterial color="#364247" metalness={.48} roughness={.52}/>
      </mesh>
      <mesh position={[0, .345, 0]} receiveShadow>
        <boxGeometry args={[spec.battery.length + .24, .022, spec.battery.width + .24]}/>
        <meshStandardMaterial color="#212e32" metalness={.58} roughness={.38}/>
      </mesh>
      {/* Safety-orange HV busbar accent strips & corner alignment posts */}
      {[-(spec.battery.width / 2 + .10), spec.battery.width / 2 + .10].map(z => (
        <mesh key={z} position={[0, .25, z]}>
          <boxGeometry args={[spec.battery.length + .02, .035, .025]}/>
          <meshStandardMaterial color="#e86f24" roughness={.42} metalness={.18}/>
        </mesh>
      ))}
      {[
        [-(spec.battery.length / 2 + .06), -(spec.battery.width / 2 + .06)],
        [spec.battery.length / 2 + .06, -(spec.battery.width / 2 + .06)],
        [-(spec.battery.length / 2 + .06), spec.battery.width / 2 + .06],
        [spec.battery.length / 2 + .06, spec.battery.width / 2 + .06],
      ].map(([px, pz], i) => (
        <mesh key={i} position={[px, .38, pz]}>
          <cylinderGeometry args={[.024, .024, .09, 12]}/>
          <meshStandardMaterial color="#e86f24" roughness={.4} metalness={.35}/>
        </mesh>
      ))}
      <group position={[0, .44, 0]}>
        <BatteryPack
          xray
          selected={selectedPart}
          hovered={hoveredPart}
          region={studioBatteryRegion}
          vehicleSpec={spec}
          batteryImpact={batteryImpactRef}
          onSelectPart={onSelectPart}
          onHoverPart={onHoverPart}
        />
      </group>
    </group>
  </>
}

export function PostCrashInspector({ snapshot, onClose, ultraGraphics = true }) {
  const [focusMode, setFocusMode] = useState('both')
  const [resetTick, setResetTick] = useState(0)
  const [xrayShell, setXrayShell] = useState(false)
  const [xrayLoading, setXrayLoading] = useState(false)
  const [selectedPart, setSelectedPart] = useState('')
  const [hoveredPart, setHoveredPart] = useState('')
  const [modalState, setModalState] = useState('opening')
  const [aiOpen, setAiOpen] = useState(false)
  const [canvasMounted, setCanvasMounted] = useState(false)
  const [studioReady, setStudioReady] = useState(false)

  function toggleXrayShell(next) {
    if (xrayLoading || next === xrayShell) return
    setXrayLoading(true)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setXrayShell(next)
        requestAnimationFrame(() => {
          requestAnimationFrame(() => setXrayLoading(false))
        })
      })
    })
  }

  useEffect(() => {
    const prevDocOverflow = document.documentElement.style.overflow
    const prevBodyOverflow = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      setModalState('open')
      raf2 = requestAnimationFrame(() => setCanvasMounted(true))
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      document.documentElement.style.overflow = prevDocOverflow
      document.body.style.overflow = prevBodyOverflow
    }
  }, [])

  function handleClose() {
    if (modalState === 'closing') return
    setModalState('closing')
    document.body.style.cursor = ''
    const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--modal-close-dur')) || 150
    setTimeout(onClose, ms)
  }

  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape' && !aiOpen) handleClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.cursor = ''
    }
  }, [aiOpen])

  const spec = vehicles[snapshot.vehicleId] || vehicles.octavia
  const modules = useMemo(() => computeBatteryModules(snapshot.batteryImpact, spec), [snapshot.batteryImpact, spec])
  const carDamage = useMemo(() => summarizeCarDamage({
    crush: snapshot.crush,
    scenarioId: snapshot.scenarioId,
    telemetry: snapshot.telemetry,
  }), [snapshot])
  const studioAiContext = useMemo(() => buildCrashContext({
    vehicleId: spec.id,
    scenarioId: snapshot.scenarioId,
    launchSpeed: snapshot.launchSpeed,
    telemetry: snapshot.telemetry,
    damageSummary: carDamage,
    batteryImpact: snapshot.batteryImpact,
    batteryModules: modules,
    selectedPart,
  }), [spec.id, snapshot, carDamage, modules, selectedPart])

  const counts = useMemo(() => {
    let nominal = 0, elevated = 0, critical = 0
    for (const m of modules) {
      if (m.status === 'Critical') critical++
      else if (m.status === 'Elevated') elevated++
      else nominal++
    }
    return { nominal, elevated, critical }
  }, [modules])

  const peakModuleMm = useMemo(() => Math.max(...modules.map(m => m.intrusionMm)), [modules])
  const selectedModule = modules.find(m => m.label === selectedPart) || null
  const packBadgeClass = snapshot.batteryImpact.stressLevel >= .60
    ? 'badge-critical'
    : snapshot.batteryImpact.stressLevel >= .15
      ? 'badge-elevated'
      : 'badge-nominal'

  const modalClass = modalState === 'open' ? 'is-open' : modalState === 'closing' ? 'is-closing' : ''

  return <div className={`inspector-overlay t-modal ${modalClass}`} role="dialog" aria-modal="true" aria-label="Post-Crash 3D Inspector">
    <div className="inspector-header">
      <div className="inspector-title">
        <strong>{spec.label} / Post-Crash 3D Studio</strong>
        <span>{carDamage.scenarioLabel} / {snapshot.launchSpeed} km/h</span>
      </div>
      <div className="inspector-actions">
        <SlidingTabs
          options={focusTabOptions}
          value={focusMode}
          onChange={mode => { setFocusMode(mode); setResetTick(t => t + 1) }}
          ariaLabel="Studio camera focus"
        />
        <button
          type="button"
          className="inspector-close"
          onClick={() => setResetTick(t => t + 1)}
        >
          <RotateCcw size={14} aria-hidden="true"/>
          Reset view
        </button>
        <MotionToggle
          checked={xrayShell}
          onChange={toggleXrayShell}
          loading={xrayLoading}
          label="X-ray car shell"
          className="hud-switch-row"
        />
        <button type="button" className="inspector-close" onClick={handleClose}>
          <ArrowLeft size={14} aria-hidden="true"/>
          Back to crash hall
        </button>
      </div>
    </div>

    <div className="inspector-body">
      <div className="inspector-canvas">
        {canvasMounted && (
          <Canvas
            shadows
            dpr={ultraGraphics ? [1, 2] : [1, 1.25]}
            gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.04 }}
            camera={{ fov: 38, position: [4.3, 2.75, 5.5] }}
          >
            <Suspense fallback={null}>
              <StudioScene
                snapshot={snapshot}
                focusMode={focusMode}
                resetTick={resetTick}
                xrayShell={xrayShell}
                selectedPart={selectedPart}
                hoveredPart={hoveredPart}
                onSelectPart={setSelectedPart}
                onHoverPart={setHoveredPart}
                ultraGraphics={ultraGraphics}
                onReady={() => setStudioReady(true)}
              />
            </Suspense>
          </Canvas>
        )}
        {(!studioReady || xrayLoading) && (
          <LabLoader
            vehicle={spec}
            caption={xrayLoading ? (xrayShell ? 'Closing X-ray mode' : 'Switching to X-ray view') : 'Preparing 3D Studio'}
          />
        )}
        <span className="inspector-hint hud-glass">Drag to orbit 360° / Right-drag to pan / Scroll to zoom / Click part or module</span>
      </div>

      <aside className="inspector-sidebar">
        <div className="inspector-card">
          <div className="card-title">
            <h3>
              <BatteryCharging size={15} aria-hidden="true"/>
              Battery pack integrity
            </h3>
            <span className={`pack-badge ${packBadgeClass}`}>{snapshot.batteryImpact.statusLabel}</span>
          </div>
          <div className="pack-stats">
            <div><small>Max cell intrusion</small><b>{peakModuleMm} mm</b></div>
            <div><small>Peak deceleration</small><b>{(carDamage.peakDecel / 9.81).toFixed(1)} g</b></div>
            <div><small>Module health</small><b>{counts.nominal} OK / {counts.elevated} Warn / {counts.critical} Crit</b></div>
          </div>

          <div className="module-legend">
            <span><i className="legend-dot" style={{ background: '#249f99' }}/>Nominal</span>
            <span><i className="legend-dot" style={{ background: '#f0a830' }}/>Elevated</span>
            <span><i className="legend-dot" style={{ background: '#e84a35' }}/>Critical</span>
          </div>

          <div className="module-grid-head">
            <span>Rear (A1-C1)</span>
            <span>Front (A4-C4)</span>
          </div>
          <div className="module-grid">
            {modules.map(m => (
              <button
                key={m.label}
                type="button"
                className={`mod-cell mod-${m.status.toLowerCase()} ${selectedPart === m.label ? 'is-selected' : ''}`}
                onClick={() => { setSelectedPart(m.label); setFocusMode('battery') }}
              >
                <strong>{m.label.replace('Module ', '')}</strong>
                <span>{Math.round(m.stress * 100)}%</span>
                <small>{m.intrusionMm} mm</small>
              </button>
            ))}
          </div>
        </div>

        <div className="inspector-card">
          <h3>
            <Crosshair size={15} aria-hidden="true"/>
            Selected component
          </h3>
          {selectedModule ? (
            <div className="selected-detail">
              <b>{selectedModule.label}</b>
              <p>Status: <strong>{selectedModule.status}</strong> / Stress: <strong>{Math.round(selectedModule.stress * 100)}%</strong> / Estimated intrusion: <strong>{selectedModule.intrusionMm} mm</strong></p>
            </div>
          ) : selectedPart ? (
            <div className="selected-detail">
              <b>{selectedPart}</b>
              <p>Impacted component from the {carDamage.scenarioLabel.toLowerCase()} test run.</p>
            </div>
          ) : (
            <p className="muted">Click any module in the 3D battery pack, the grid above, or a car panel to inspect its post-crash state.</p>
          )}
        </div>

        <div className="inspector-card">
          <h3>
            <Car size={15} aria-hidden="true"/>
            Car structural breakdown
          </h3>
          <dl className="damage-list">
            <div><dt>Front crush (L / C / R)</dt><dd>{carDamage.frontLeftMm} / {carDamage.frontCenterMm} / {carDamage.frontRightMm} mm</dd></div>
            <div><dt>Side door / B-pillar</dt><dd>{carDamage.sideMm} mm</dd></div>
            <div><dt>Rear trunk / quarter</dt><dd>{carDamage.rearMm} mm</dd></div>
            <div><dt>Wheel setback (F / R)</dt><dd>{carDamage.frontSetbackMm} / {carDamage.rearSetbackMm} mm</dd></div>
            <div><dt>Cabin glazing</dt><dd>{carDamage.glassStatus}</dd></div>
            <div><dt>Peak pitch / yaw</dt><dd>{carDamage.peakPitchDeg.toFixed(1)}° / {carDamage.peakYawDeg.toFixed(1)}°</dd></div>
          </dl>
        </div>

        <div className="inspector-card ai-sidebar-trigger">
          <div className="card-title">
            <h3>
              <Sparkles size={15} aria-hidden="true"/>
              AI Audit
            </h3>
            <button type="button" className="btn btn-primary ai-mini-btn" onClick={() => setAiOpen(true)}>
              Open AI Audit
            </button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Full structural &amp; HV battery forensic review.
          </p>
        </div>
      </aside>
    </div>
    <CrashAssistant
      open={aiOpen}
      onClose={() => setAiOpen(false)}
      context={studioAiContext}
      onSelectModule={label => { setSelectedPart(label); setFocusMode('battery') }}
    />
  </div>
}
