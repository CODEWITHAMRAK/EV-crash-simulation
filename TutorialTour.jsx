import React, { useEffect, useLayoutEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react'

const STORAGE_KEY = 'evc.tutorial.seen.v1'

export function hasSeenTutorial() {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function markTutorialSeen() {
  try {
    localStorage.setItem(STORAGE_KEY, '1')
  } catch {
    // Ignore storage failures in private browsing
  }
}

const steps = [
  {
    selector: '.viewport',
    title: '3D Crash Hall',
    body: 'Real-time 6-DOF Rapier physics inside the test bay. Drag to orbit, scroll to zoom, or click any vehicle component to inspect it.',
  },
  {
    selector: '.hud-bottom',
    title: 'Camera Presets & Battery X-Ray',
    body: 'Switch camera angles (Isometric, Driver, Side, Top, Underbody with keys 1-6), lock Follow tracking, or press 7 to inspect underfloor battery stress.',
  },
  {
    selector: '.dock-block',
    title: 'Vehicle & Crash Scenario',
    body: 'Select Octavia RS, Mercedes A45 S, or Tesla Roadster and pick from 6 rigid barrier, center pole, or Freightliner truck crash modes.',
  },
  {
    selector: '.launch-bay',
    title: 'Launch Speed & 3D Studio',
    body: 'Set speed (10-120 km/h) and spacing, then click Run Crash. After an impact, open 3D Studio for 360° vehicle and extracted battery inspection.',
  },
  {
    selector: '.telemetry-panel',
    title: 'Impact Telemetry & Battery Matrix',
    body: 'Track peak crush, g-load, zone deformation, and click any A1-C4 cell module to highlight battery pack intrusion directly in 3D.',
  },
  {
    selector: '.header-audit-btn',
    title: 'AI Audit & Plain-English Tests',
    body: 'Open AI Audit anytime for structural and HV battery safety triage, engineering Q&A, or to configure and run crash tests in plain English.',
  },
]

function computePopoverStyle(rect) {
  const cardW = Math.min(340, window.innerWidth - 32)
  const cardH = 196
  const gap = 14
  const vw = window.innerWidth
  const vh = window.innerHeight

  if (!rect) {
    return {
      width: cardW,
      left: Math.max(16, (vw - cardW) / 2),
      top: Math.max(16, (vh - cardH) / 2),
    }
  }

  let left = rect.left + rect.width / 2 - cardW / 2
  let top = rect.bottom + gap

  // Prefer placing beside large side panels if space allows
  if (rect.height > vh * 0.55) {
    if (vw - rect.right >= cardW + gap + 16) {
      left = rect.right + gap
      top = Math.max(72, rect.top + 20)
    } else if (rect.left >= cardW + gap + 16) {
      left = rect.left - cardW - gap
      top = Math.max(72, rect.top + 20)
    } else {
      top = Math.max(16, Math.min(vh - cardH - 16, rect.bottom - cardH - 20))
    }
  } else if (top + cardH > vh - 16) {
    top = rect.top - cardH - gap
  }

  left = Math.max(16, Math.min(vw - cardW - 16, left))
  top = Math.max(16, Math.min(vh - cardH - 16, top))
  return { width: cardW, left, top }
}

export function TutorialTour({ open, onClose }) {
  const [stepIndex, setStepIndex] = useState(0)
  const [rect, setRect] = useState(null)

  useEffect(() => {
    if (open) setStepIndex(0)
  }, [open])

  const step = steps[stepIndex] || steps[0]

  useLayoutEffect(() => {
    if (!open) return
    const el = document.querySelector(step.selector)
    if (el) {
      const r = el.getBoundingClientRect()
      if (r.top < 64 || r.bottom > window.innerHeight - 16) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    }

    const measure = () => {
      const target = document.querySelector(step.selector)
      if (!target) {
        setRect(null)
        return
      }
      const b = target.getBoundingClientRect()
      setRect({
        top: b.top - 6,
        left: b.left - 6,
        width: b.width + 12,
        height: b.height + 12,
        right: b.right + 6,
        bottom: b.bottom + 6,
      })
    }

    measure()
    const t = setTimeout(measure, 280)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      clearTimeout(t)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open, stepIndex, step.selector])

  useEffect(() => {
    if (!open) return
    const onKey = e => {
      if (e.key === 'Escape') dismiss()
      else if (e.key === 'ArrowRight') nextStep()
      else if (e.key === 'ArrowLeft') setStepIndex(i => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, stepIndex])

  function dismiss() {
    markTutorialSeen()
    onClose?.()
  }

  function nextStep() {
    if (stepIndex >= steps.length - 1) {
      dismiss()
    } else {
      setStepIndex(i => i + 1)
    }
  }

  if (!open) return null

  const cardStyle = computePopoverStyle(rect)
  const isLast = stepIndex === steps.length - 1

  return (
    <div className="tour-layer" role="dialog" aria-modal="true" aria-label="Interactive lab tutorial">
      <div className="tour-click-guard" onClick={dismiss} aria-hidden="true"/>
      {rect ? (
        <div
          className="tour-spotlight"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
          aria-hidden="true"
        />
      ) : (
        <div className="tour-backdrop-fallback" aria-hidden="true"/>
      )}

      <div className="tour-card" style={cardStyle}>
        <div className="tour-card-top">
          <span className="tour-step-count">
            Step {stepIndex + 1} of {steps.length}
          </span>
          <button type="button" className="tour-close-btn" onClick={dismiss} aria-label="Skip tutorial">
            <X size={14} aria-hidden="true"/>
          </button>
        </div>

        <h3 className="tour-title">{step.title}</h3>
        <p className="tour-body">{step.body}</p>

        <div className="tour-dots" aria-hidden="true">
          {steps.map((s, idx) => (
            <span key={s.selector} className={`tour-dot ${idx === stepIndex ? 'is-active' : idx < stepIndex ? 'is-done' : ''}`}/>
          ))}
        </div>

        <div className="tour-actions">
          <button type="button" className="tour-skip-btn" onClick={dismiss}>
            Skip tutorial
          </button>
          <div className="tour-nav-btns">
            {stepIndex > 0 && (
              <button type="button" className="btn tour-nav-btn" onClick={() => setStepIndex(i => Math.max(0, i - 1))}>
                <ArrowLeft size={13} aria-hidden="true"/>
                <span>Back</span>
              </button>
            )}
            <button type="button" className="btn btn-primary tour-nav-btn" onClick={nextStep}>
              <span>{isLast ? 'Finish' : 'Next'}</span>
              {isLast ? <Check size={13} aria-hidden="true"/> : <ArrowRight size={13} aria-hidden="true"/>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
