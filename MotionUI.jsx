import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

export function SlidingTabs({ options, value, onChange, className = '', ariaLabel }) {
  const barRef = useRef(null)
  const pillRef = useRef(null)
  const tabRefs = useRef([])
  const mounted = useRef(false)

  useLayoutEffect(() => {
    const pill = pillRef.current
    const idx = Math.max(0, options.findIndex(o => o.id === value))
    const tab = tabRefs.current[idx]
    if (!pill || !tab) return

    const sync = animate => {
      if (!animate) {
        const prev = pill.style.transition
        pill.style.transition = 'none'
        pill.style.transform = `translateX(${tab.offsetLeft}px)`
        pill.style.width = `${tab.offsetWidth}px`
        void pill.offsetWidth
        pill.style.transition = prev
      } else {
        pill.style.transform = `translateX(${tab.offsetLeft}px)`
        pill.style.width = `${tab.offsetWidth}px`
      }
    }

    sync(mounted.current)
    mounted.current = true
    const onResize = () => sync(false)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [value, options])

  return (
    <div ref={barRef} className={`t-tabs ${className}`.trim()} role="tablist" aria-label={ariaLabel}>
      <span ref={pillRef} className="t-tabs-pill" aria-hidden="true"/>
      {options.map((opt, i) => (
        <button
          key={opt.id}
          ref={el => { tabRefs.current[i] = el }}
          type="button"
          role="tab"
          className="t-tab"
          aria-selected={value === opt.id}
          onClick={() => onChange(opt.id)}
        >
          {opt.shortcut ? <span style={{ opacity: 0.7 }}>{opt.shortcut}</span> : null}
          <span>{opt.label}</span>
        </button>
      ))}
    </div>
  )
}

export function MotionToggle({ checked, onChange, label, loading = false, className = '' }) {
  const [init, setInit] = useState(false)
  function toggle() {
    if (loading) return
    if (!init) setInit(true)
    onChange(!checked)
  }
  return (
    <label
      className={className}
      data-loading={loading ? 'true' : undefined}
      style={{ cursor: loading ? 'progress' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8 }}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-busy={loading}
        disabled={loading}
        data-on={String(checked)}
        className={`t-toggle${init ? ' is-init' : ''}`}
        onClick={toggle}
      >
        <span className="t-toggle-thumb"/>
      </button>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        {loading && <Loader2 size={13} className="spin-icon" aria-hidden="true"/>}
        <span>{loading ? 'Loading...' : label}</span>
      </span>
    </label>
  )
}

export function TextSwap({ text, className = '' }) {
  const ref = useRef(null)
  const [shown, setShown] = useState(text)
  const lastTarget = useRef(text)

  useEffect(() => {
    if (text === lastTarget.current) return
    lastTarget.current = text
    const el = ref.current
    if (!el) { setShown(text); return }
    const dur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-swap-dur')) || 150
    el.classList.add('is-exit')
    const id = setTimeout(() => {
      setShown(text)
      el.classList.remove('is-exit')
      el.classList.add('is-enter-start')
      void el.offsetHeight
      el.classList.remove('is-enter-start')
    }, dur)
    return () => clearTimeout(id)
  }, [text])

  return <span ref={ref} className={`t-text-swap ${className}`.trim()}>{shown}</span>
}

export function DigitPop({ value, className = '' }) {
  const ref = useRef(null)
  const prevValue = useRef(value)
  const chars = String(value).split('')

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (value === prevValue.current || value === '--') {
      prevValue.current = value
      return
    }
    prevValue.current = value
    el.classList.remove('is-animating')
    void el.offsetHeight
    el.classList.add('is-animating')
  }, [value])

  return (
    <span ref={ref} className={`t-digit-group ${className}`.trim()}>
      {chars.map((ch, i) => {
        const stagger = i === chars.length - 2 ? '1' : i === chars.length - 1 ? '2' : undefined
        return (
          <span key={`${i}-${ch}`} className="t-digit" data-stagger={stagger}>
            {ch === ' ' ? '\u00A0' : ch}
          </span>
        )
      })}
    </span>
  )
}
