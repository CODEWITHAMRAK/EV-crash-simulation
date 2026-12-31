import React, { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, DoubleSide, SRGBColorSpace } from 'three'
import { maxCrush } from './crushResponse.js'

function createDisplayTexture(variant) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 192
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = '#090d14'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  if (variant === 'cluster') {
    ctx.strokeStyle = '#1e293b'
    ctx.lineWidth = 3
    ctx.strokeRect(10, 10, 492, 172)

    // Left efficiency / regen arc
    ctx.beginPath()
    ctx.arc(118, 104, 58, Math.PI * 0.78, Math.PI * 2.22)
    ctx.strokeStyle = '#1e293b'
    ctx.lineWidth = 10
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(118, 104, 58, Math.PI * 0.78, Math.PI * 1.55)
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = 10
    ctx.stroke()

    // Center digital readout
    ctx.fillStyle = '#e2e8f0'
    ctx.font = '700 54px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('READY', 256, 100)
    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 20px monospace'
    ctx.fillText('D  |  HV 96%  |  ABS ON', 256, 140)

    // Right power gauge
    ctx.beginPath()
    ctx.arc(394, 104, 58, Math.PI * 0.78, Math.PI * 2.22)
    ctx.strokeStyle = '#1e293b'
    ctx.lineWidth = 10
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(394, 104, 58, Math.PI * 1.5, Math.PI * 2.08)
    ctx.strokeStyle = '#ef4444'
    ctx.lineWidth = 10
    ctx.stroke()
  } else {
    // Central infotainment UI
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(8, 8, 496, 176)
    ctx.fillStyle = '#2563eb'
    ctx.fillRect(22, 24, 150, 144)
    ctx.fillStyle = '#e2e8f0'
    ctx.font = '700 24px sans-serif'
    ctx.fillText('EVC LAB', 38, 66)
    ctx.font = '500 18px monospace'
    ctx.fillStyle = '#bae6fd'
    ctx.fillText('TELEMETRY', 38, 102)
    ctx.fillText('ACTIVE', 38, 130)

    ctx.fillStyle = '#1e293b'
    ctx.fillRect(190, 24, 300, 64)
    ctx.fillRect(190, 104, 300, 64)
    ctx.fillStyle = '#34d399'
    ctx.font = '600 20px monospace'
    ctx.fillText('HV PACK: NOMINAL 400V', 208, 64)
    ctx.fillStyle = '#94a3b8'
    ctx.fillText('SENSOR SUITE ARMED', 208, 144)
  }

  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  return tex
}

function createMaterials(isTesla) {
  const clusterMap = createDisplayTexture('cluster')
  const centerMap = createDisplayTexture('center')
  const trimAccent = isTesla ? '#dc2626' : '#e11d48'
  return { clusterMap, centerMap, trimAccent }
}

/**
 * Procedural RHD interior shell and cockpit details for vehicles lacking native cabin meshes.
 */
export function CabinInterior({ spec, crush }) {
  const isTesla = spec.id === 'roadster'
  const rootRef = useRef()
  const rightDoorRef = useRef()
  const cowlGroupRef = useRef()

  const { clusterMap, centerMap, trimAccent } = useMemo(() => createMaterials(isTesla), [isTesla])
  useEffect(() => () => {
    clusterMap.dispose()
    centerMap.dispose()
  }, [clusterMap, centerMap])

  useFrame(() => {
    const raw = crush?.current
    const depthC = Math.min(maxCrush, Math.max(0, (typeof raw === 'number' ? raw : raw?.center ?? 0) * maxCrush))
    const depthSide = Math.max(0, typeof raw === 'number' ? 0 : (raw?.side ?? 0))
    if (cowlGroupRef.current) {
      const firewallPush = Math.max(0, depthC - 0.56) * 0.28
      cowlGroupRef.current.position.x = -firewallPush
    }
    if (rightDoorRef.current) {
      rightDoorRef.current.position.z = -depthSide * 0.45
    }
  })

  // Fit inside exterior shell dimensions cleanly across Octavia and Roadster.
  const driverZ = spec.driverEye?.[2] ?? 0.36
  const cfg = isTesla
    ? {
        floorY: 0.24,
        halfW: 0.72,
        beltY: 0.74,
        dashTopY: 0.83,
        dashFrontX: 0.84,
        dashBackX: 0.44,
        wheelPos: [0.27, 0.78, driverZ],
        seatX: -0.34,
        seatBaseY: 0.32,
        backX: -0.78,
      }
    : {
        floorY: 0.34,
        halfW: 0.65,
        beltY: 0.87,
        dashTopY: 0.94,
        dashFrontX: 0.86,
        dashBackX: 0.46,
        wheelPos: [0.33, 0.85, driverZ],
        seatX: -0.24,
        seatBaseY: 0.44,
        backX: -0.76,
      }

  const cowlTilt = -0.34

  return (
    <group ref={rootRef} name="CabinInterior" userData={{ label: 'Passenger cabin' }}>
      {/* Sealed lower floor tub & carpeted footwell */}
      <mesh position={[0.08, cfg.floorY, 0]} receiveShadow>
        <boxGeometry args={[1.72, 0.04, cfg.halfW * 2]} />
        <meshStandardMaterial color="#14181f" roughness={0.92} side={DoubleSide} />
      </mesh>

      {/* Rear bulkhead behind front seats so reverse camera/reflections stay grounded */}
      <mesh position={[cfg.backX, (cfg.floorY + cfg.beltY) * 0.5, 0]}>
        <boxGeometry args={[0.05, cfg.beltY - cfg.floorY + 0.08, cfg.halfW * 2]} />
        <meshStandardMaterial color="#181d26" roughness={0.85} side={DoubleSide} />
      </mesh>

      {/* Left inner door card & sill trim */}
      <group position={[0.06, 0, -cfg.halfW]}>
        <mesh position={[0, (cfg.floorY + cfg.beltY) * 0.5, 0]}>
          <boxGeometry args={[1.64, cfg.beltY - cfg.floorY, 0.045]} />
          <meshStandardMaterial color="#1a2029" roughness={0.78} side={DoubleSide} />
        </mesh>
        <mesh position={[0.04, cfg.beltY - 0.16, 0.04]}>
          <boxGeometry args={[0.92, 0.06, 0.075]} />
          <meshStandardMaterial color="#11161d" roughness={0.62} />
        </mesh>
        <mesh position={[0.24, cfg.beltY - 0.05, 0.03]}>
          <boxGeometry args={[0.14, 0.028, 0.025]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.8} roughness={0.25} />
        </mesh>
      </group>

      {/* Right (driver-side) inner door card */}
      <group ref={rightDoorRef} position={[0.06, 0, cfg.halfW]}>
        <mesh position={[0, (cfg.floorY + cfg.beltY) * 0.5, 0]}>
          <boxGeometry args={[1.64, cfg.beltY - cfg.floorY, 0.045]} />
          <meshStandardMaterial color="#1a2029" roughness={0.78} side={DoubleSide} />
        </mesh>
        <mesh position={[0.04, cfg.beltY - 0.16, -0.04]}>
          <boxGeometry args={[0.92, 0.06, 0.075]} />
          <meshStandardMaterial color="#11161d" roughness={0.62} />
        </mesh>
        <mesh position={[0.24, cfg.beltY - 0.05, -0.03]}>
          <boxGeometry args={[0.14, 0.028, 0.025]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.8} roughness={0.25} />
        </mesh>
      </group>

      {/* Center console tunnel + armrest + gear selector */}
      <group position={[0.12, cfg.floorY, 0]}>
        <mesh position={[0, 0.14, 0]}>
          <boxGeometry args={[1.28, 0.24, 0.23]} />
          <meshStandardMaterial color="#161b23" roughness={0.72} />
        </mesh>
        <mesh position={[-0.24, 0.28, 0]}>
          <boxGeometry args={[0.42, 0.07, 0.21]} />
          <meshStandardMaterial color="#1e242e" roughness={0.58} />
        </mesh>
        <mesh position={[0.18, 0.27, 0]}>
          <boxGeometry args={[0.38, 0.02, 0.18]} />
          <meshPhysicalMaterial color="#0b0e14" roughness={0.14} clearcoat={0.9} />
        </mesh>
        {!isTesla && (
          <mesh position={[0.16, 0.30, 0.02]}>
            <boxGeometry args={[0.065, 0.045, 0.05]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.22} />
          </mesh>
        )}
        <mesh position={[0.28, 0.265, -0.04]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.026, 0.036, 20]} />
          <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.3} />
        </mesh>
      </group>

      {/* Driver (Right, +Z) and Passenger (Left, -Z) Sport Bucket Seats */}
      {[-driverZ, driverZ].map((sz) => (
        <group key={sz} position={[cfg.seatX, cfg.seatBaseY, sz]}>
          <mesh position={[0.14, 0.05, 0]}>
            <boxGeometry args={[0.46, 0.11, 0.44]} />
            <meshStandardMaterial color="#181c24" roughness={0.78} />
          </mesh>
          <mesh position={[-0.08, 0.34, 0]} rotation={[0, 0, 0.22]}>
            <boxGeometry args={[0.12, 0.56, 0.42]} />
            <meshStandardMaterial color="#181c24" roughness={0.78} />
          </mesh>
          <mesh position={[-0.04, 0.34, 0.19]} rotation={[0, 0, 0.22]}>
            <boxGeometry args={[0.15, 0.48, 0.06]} />
            <meshStandardMaterial color="#11151c" roughness={0.72} />
          </mesh>
          <mesh position={[-0.04, 0.34, -0.19]} rotation={[0, 0, 0.22]}>
            <boxGeometry args={[0.15, 0.48, 0.06]} />
            <meshStandardMaterial color="#11151c" roughness={0.72} />
          </mesh>
          <mesh position={[-0.14, 0.67, 0]} rotation={[0, 0, 0.12]}>
            <boxGeometry args={[0.09, 0.17, 0.22]} />
            <meshStandardMaterial color="#141820" roughness={0.75} />
          </mesh>
          <mesh position={[-0.02, 0.56, 0]} rotation={[0, 0, 0.22]}>
            <boxGeometry args={[0.125, 0.025, 0.24]} />
            <meshStandardMaterial color={trimAccent} roughness={0.5} />
          </mesh>
        </group>
      ))}

      {/* Cowl, Firewall, Dashboard, Instrument Displays & RHD Steering Assembly */}
      <group ref={cowlGroupRef}>
        {/* Angled Firewall / Footwell Blocker */}
        <mesh position={[cfg.dashFrontX - 0.03, (cfg.floorY + cfg.dashTopY) * 0.5, 0]}>
          <boxGeometry args={[0.06, cfg.dashTopY - cfg.floorY, cfg.halfW * 1.98]} />
          <meshStandardMaterial color="#0f131a" roughness={0.9} side={DoubleSide} />
        </mesh>

        {/* Main Layered Dashboard Top Wing */}
        <mesh position={[(cfg.dashFrontX + cfg.dashBackX) * 0.5, cfg.dashTopY - 0.05, 0]}>
          <boxGeometry args={[cfg.dashFrontX - cfg.dashBackX, 0.10, cfg.halfW * 1.94]} />
          <meshStandardMaterial color={isTesla ? '#171b22' : '#1b2029'} roughness={0.68} />
        </mesh>
        {/* Lower Knee Bolster */}
        <mesh position={[cfg.dashBackX + 0.16, cfg.dashTopY - 0.17, 0]}>
          <boxGeometry args={[0.26, 0.14, cfg.halfW * 1.90]} />
          <meshStandardMaterial color="#12161d" roughness={0.82} />
        </mesh>
        {/* Full-Width Trim Accent Blade */}
        <mesh position={[cfg.dashBackX + 0.005, cfg.dashTopY - 0.08, 0]}>
          <boxGeometry args={[0.018, 0.016, cfg.halfW * 1.88]} />
          <meshStandardMaterial
            color={isTesla ? '#e2e8f0' : trimAccent}
            metalness={isTesla ? 0.75 : 0.2}
            roughness={0.35}
          />
        </mesh>

        {/* Virtual Cockpit / Driver Display directly ahead of Driver (+Z) */}
        <group position={[cfg.dashBackX + (isTesla ? -0.012 : 0.05), isTesla ? cfg.dashTopY - 0.01 : cfg.dashTopY + 0.02, driverZ]}>
          {!isTesla && (
            <mesh position={[0.02, 0.055, 0]}>
              <boxGeometry args={[0.15, 0.025, 0.30]} />
              <meshStandardMaterial color="#141820" roughness={0.74} />
            </mesh>
          )}
          <mesh position={[-0.01, -0.005, 0]} rotation={[0, -Math.PI / 2, 0]}>
            <planeGeometry args={[0.26, 0.095]} />
            <meshBasicMaterial map={clusterMap} />
          </mesh>
        </group>

        {/* Center Infotainment Touchscreen */}
        {isTesla ? (
          <group position={[cfg.dashBackX - 0.04, cfg.dashTopY - 0.12, 0]} rotation={[0, -Math.PI / 2 + 0.10, 0.14]}>
            <mesh>
              <boxGeometry args={[0.24, 0.30, 0.018]} />
              <meshStandardMaterial color="#0f172a" roughness={0.3} metalness={0.6} />
            </mesh>
            <mesh position={[0, 0, 0.011]}>
              <planeGeometry args={[0.22, 0.27]} />
              <meshBasicMaterial map={centerMap} />
            </mesh>
          </group>
        ) : (
          <group position={[cfg.dashBackX - 0.02, cfg.dashTopY + 0.03, 0.02]} rotation={[0, -Math.PI / 2 + 0.12, 0]}>
            <mesh>
              <boxGeometry args={[0.31, 0.135, 0.018]} />
              <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.5} />
            </mesh>
            <mesh position={[0, 0, 0.011]}>
              <planeGeometry args={[0.29, 0.115]} />
              <meshBasicMaterial map={centerMap} />
            </mesh>
          </group>
        )}

        {/* Steering Column & RHD Steering Wheel / Tesla Butterfly Yoke */}
        <group position={cfg.wheelPos} rotation={[0, 0, cowlTilt]}>
          {/* Column stalk housing back to dash */}
          <mesh position={[0.09, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.036, 0.042, 0.18, 16]} />
            <meshStandardMaterial color="#181c23" roughness={0.72} />
          </mesh>

          {isTesla ? (
            /* Sculpted Tesla Roadster Steering Yoke */
            <group rotation={[0, Math.PI / 2, 0]}>
              <mesh>
                <boxGeometry args={[0.11, 0.075, 0.036]} />
                <meshStandardMaterial color="#161a22" roughness={0.55} />
              </mesh>
              <mesh position={[0, -0.008, 0.02]}>
                <boxGeometry args={[0.034, 0.014, 0.006]} />
                <meshStandardMaterial color="#e2e8f0" metalness={0.85} roughness={0.2} />
              </mesh>
              <mesh position={[0, -0.078, 0]}>
                <boxGeometry args={[0.26, 0.028, 0.028]} />
                <meshStandardMaterial color="#11151c" roughness={0.45} />
              </mesh>
              {[-1, 1].map((s) => (
                <group key={s}>
                  <mesh position={[s * 0.095, -0.042, 0]} rotation={[0, 0, s * 0.42]}>
                    <boxGeometry args={[0.085, 0.026, 0.026]} />
                    <meshStandardMaterial color="#94a3b8" metalness={0.78} roughness={0.28} />
                  </mesh>
                  <mesh position={[s * 0.145, 0.005, 0]} rotation={[0, 0, -s * 0.12]}>
                    <boxGeometry args={[0.032, 0.145, 0.032]} />
                    <meshStandardMaterial color="#141820" roughness={0.5} />
                  </mesh>
                </group>
              ))}
            </group>
          ) : (
            /* Octavia RS 3-Spoke Sport Steering Wheel */
            <group rotation={[0, Math.PI / 2, 0]}>
              <mesh>
                <torusGeometry args={[0.162, 0.0165, 14, 36]} />
                <meshStandardMaterial color="#13171f" roughness={0.55} />
              </mesh>
              <mesh position={[0, 0.162, 0]}>
                <boxGeometry args={[0.022, 0.034, 0.035]} />
                <meshStandardMaterial color={trimAccent} roughness={0.4} />
              </mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.052, 0.056, 0.036, 20]} />
                <meshStandardMaterial color="#1a1f28" roughness={0.62} />
              </mesh>
              <mesh position={[-0.085, -0.005, 0]}>
                <boxGeometry args={[0.13, 0.026, 0.018]} />
                <meshStandardMaterial color="#94a3b8" metalness={0.75} roughness={0.3} />
              </mesh>
              <mesh position={[0.085, -0.005, 0]}>
                <boxGeometry args={[0.13, 0.026, 0.018]} />
                <meshStandardMaterial color="#94a3b8" metalness={0.75} roughness={0.3} />
              </mesh>
              <mesh position={[0, -0.095, 0]}>
                <boxGeometry args={[0.032, 0.11, 0.018]} />
                <meshStandardMaterial color="#94a3b8" metalness={0.75} roughness={0.3} />
              </mesh>
            </group>
          )}
        </group>

        {/* Pedals tucked under driver dash */}
        <mesh position={[cfg.dashBackX + 0.16, cfg.floorY + 0.10, driverZ - 0.04]} rotation={[0, 0, -0.45]}>
          <boxGeometry args={[0.015, 0.09, 0.055]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.8} roughness={0.3} />
        </mesh>
        <mesh position={[cfg.dashBackX + 0.16, cfg.floorY + 0.10, driverZ + 0.07]} rotation={[0, 0, -0.42]}>
          <boxGeometry args={[0.015, 0.105, 0.04]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.8} roughness={0.3} />
        </mesh>
      </group>
    </group>
  )
}
