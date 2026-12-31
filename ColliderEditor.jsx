import React, { useState } from 'react'
import { ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { buildVehicleRegions, defaultRegions, vehicles } from './vehicle.js'

export function ColliderEditor({ active, setActive, region, select, update, locked, spec = vehicles.octavia, regions = defaultRegions }) {
  const [open, setOpen] = useState(false)

  const sliders = [
    ['length', 'Length', .05, spec.length],
    ['width', 'Width', .05, spec.width * 1.5],
    ['height', 'Height', .05, spec.height * 1.5],
    ['x', 'X position', -spec.length / 2, spec.length / 2],
    ['y', 'Y position', 0, spec.height],
    ['z', 'Z position', -spec.width / 2, spec.width / 2],
  ]

  function toggleAccordion() {
    const next = !open
    setOpen(next)
    if (!next && active) setActive(false)
  }

  return (
    <div className="t-acc" data-open={String(open)}>
      <button type="button" className="t-acc-head" aria-expanded={open} onClick={toggleAccordion}>
        <span className="t-acc-head-left">
          <SlidersHorizontal size={16} aria-hidden="true"/>
          <span>Collider &amp; Zone Geometry</span>
          <span className="t-acc-head-hint">{active ? `Wireframes active (${region.label})` : `8 structural regions (${spec.shortLabel})`}</span>
        </span>
        <span className="t-acc-chevron" aria-hidden="true">
          <ChevronDown size={15}/>
        </span>
      </button>

      <div className="t-acc-panel">
        <div className="t-acc-panel-inner">
          <div className="collider-body">
            <div className="collider-top">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)}/>
                Show collider wireframes in 3D hall
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
                Region
                <select className="deck-select" style={{ height: 34 }} value={region.id} onChange={e => select(e.target.value)}>
                  {regions.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </label>
            </div>
            <p className="telemetry-note">Full dimensions in metres (+X forward, +Y up, +Z right).</p>
            <fieldset disabled={locked}>
              {sliders.map(([key, label, min, max]) => (
                <label key={key}>
                  <span>{label}</span>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step=".01"
                    value={region[key]}
                    onChange={e => update({ ...region, [key]: Number(e.target.value) })}
                  />
                  <output>{region[key].toFixed(2)} m</output>
                </label>
              ))}
              <button
                type="button"
                className="btn"
                style={{ height: 36, justifySelf: 'start' }}
                onClick={() => update(buildVehicleRegions(spec).find(r => r.id === region.id))}
              >
                <RotateCcw size={14} aria-hidden="true"/>
                Restore region
              </button>
            </fieldset>
            {locked && <p className="telemetry-note">Reset the simulation to edit collider bounds.</p>}
          </div>
        </div>
      </div>
    </div>
  )
}
