import React, { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AlertCircle,
  Brain,
  ChevronDown,
  Play,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import {
  buildAnalystMessages,
  buildDirectorMessages,
  extractJsonObject,
  loadSavedMimoConfig,
  normalizeDirectorPlan,
  saveMimoConfig,
  streamMimoChat,
} from './mimoClient.js'

const quickPrompts = [
  { type: 'director', text: 'Run 64 km/h 40% offset crash on Mercedes A45' },
  { type: 'director', text: 'Test 70 km/h truck T-bone on Tesla Roadster' },
  { type: 'qa', text: 'How can I reduce battery module intrusion below 10 mm?' },
]

function splitAssistantOutput(rawText, fallbackVehicleId, fallbackScenarioId) {
  const raw = (rawText || '').trim()
  if (!raw) return { markdown: '', plan: null }
  const fenceMatch = raw.match(/```test-plan\s*([\s\S]*?)```/i)
  let plan = null
  let markdown = raw.replace(/```test-plan[\s\S]*?```/gi, '').trim()
  if (fenceMatch) {
    const parsed = extractJsonObject(fenceMatch[1])
    plan = normalizeDirectorPlan(parsed, fallbackVehicleId, fallbackScenarioId)
  }
  // Defensive fallback if the model accidentally replied with a bare JSON object instead of Markdown
  if (!fenceMatch && markdown.startsWith('{') && markdown.endsWith('}')) {
    const bare = extractJsonObject(markdown)
    if (bare && (bare.summary || bare.rationale || bare.vehicleId)) {
      plan = normalizeDirectorPlan(bare, fallbackVehicleId, fallbackScenarioId)
      const parts = [bare.summary, bare.rationale].filter(Boolean)
      markdown = parts.join('\n\n')
    }
  }
  return { markdown, plan }
}

function extractModuleMentions(text) {
  if (!text) return []
  const matches = text.match(/\b(?:Module\s+)?([A-C][1-4])\b/g) || []
  const seen = new Set()
  const out = []
  for (const m of matches) {
    const code = m.replace(/^Module\s+/i, '')
    if (!seen.has(code)) {
      seen.add(code)
      out.push(`Module ${code}`)
    }
  }
  return out.slice(0, 6)
}

function FormattedOutput({ text }) {
  if (!text) return null
  return (
    <div className="ai-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  )
}

function AssistantMessage({
  msg,
  context,
  onSelectModule,
  onApplyPlan,
  onCloseModal,
}) {
  const [showReasoning, setShowReasoning] = useState(false)
  const { markdown, plan: parsedPlan } = useMemo(
    () => splitAssistantOutput(msg.content, context.vehicle.id, context.setup.scenarioId),
    [msg.content, context.vehicle.id, context.setup.scenarioId],
  )
  const suggestedPlan = msg.plan || parsedPlan
  const moduleMentions = useMemo(() => extractModuleMentions(markdown || msg.content), [markdown, msg.content])

  return (
    <div className="ai-msg is-assistant">
      {msg.reasoning && (
        <div className="ai-thinking-wrap">
          <button type="button" className="ai-thinking-toggle" onClick={() => setShowReasoning(v => !v)}>
            <Brain size={13} aria-hidden="true"/>
            <span>Reasoning trace ({msg.reasoning.length} chars)</span>
            <ChevronDown size={13} style={{ transform: showReasoning ? 'rotate(180deg)' : 'none' }}/>
          </button>
          {showReasoning && <pre className="ai-reasoning-pre">{msg.reasoning}</pre>}
        </div>
      )}

      {markdown && <FormattedOutput text={markdown}/>}
      {msg.rationale && <p className="ai-rationale-note">{msg.rationale}</p>}

      {moduleMentions.length > 0 && onSelectModule && (
        <div className="ai-module-chips">
          {moduleMentions.map(label => (
            <button
              key={label}
              type="button"
              className="preset-chip"
              onClick={() => { onSelectModule(label); onCloseModal() }}
            >
              Inspect {label}
            </button>
          ))}
        </div>
      )}

      {suggestedPlan && onApplyPlan && (
        <div className="ai-plan-card">
          <div className="ai-plan-head">
            <strong>{suggestedPlan.summary || `${suggestedPlan.vehicleId} / ${suggestedPlan.scenarioId}`}</strong>
            <span className="ai-plan-tag">{suggestedPlan.vehicleId} / {suggestedPlan.scenarioId} / {suggestedPlan.launchSpeed ?? context.setup.launchSpeedKmh} km/h</span>
          </div>
          <div className="ai-plan-actions">
            <button type="button" className="btn ai-replay-btn" onClick={() => { onApplyPlan({ ...suggestedPlan, autoRun: false }); onCloseModal() }}>
              Load setup
            </button>
            <button type="button" className="btn btn-primary ai-replay-btn" onClick={() => { onApplyPlan({ ...suggestedPlan, autoRun: true }); onCloseModal() }}>
              <Play size={13} fill="currentColor" aria-hidden="true"/> Apply &amp; Run
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function CrashAssistant({
  open = false,
  onClose,
  context,
  onApplyPlan,
  onSelectModule,
}) {
  const [config, setConfig] = useState(() => loadSavedMimoConfig())
  const [modalState, setModalState] = useState('opening')

  const [promptInput, setPromptInput] = useState('')
  const [busyMode, setBusyMode] = useState('')
  const [streamingStatus, setStreamingStatus] = useState('')
  const [liveReasoning, setLiveReasoning] = useState('')
  const [liveContent, setLiveContent] = useState('')
  const [showLiveReasoning, setShowLiveReasoning] = useState(false)
  const [messages, setMessages] = useState([])
  const [errorMsg, setErrorMsg] = useState('')
  const abortRef = useRef(null)
  const bodyRef = useRef(null)
  const msgIdRef = useRef(0)

  const nextId = () => {
    msgIdRef.current += 1
    return `m-${msgIdRef.current}`
  }

  useEffect(() => {
    if (!open) return
    setModalState('opening')
    const id = requestAnimationFrame(() => setModalState('open'))
    return () => cancelAnimationFrame(id)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = e => {
      if (e.key === 'Escape' && modalState !== 'closing') handleClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, modalState])

  useEffect(() => {
    if (!open || !bodyRef.current) return
    bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [open, messages, liveContent, liveReasoning, busyMode])

  useEffect(() => () => abortRef.current?.abort(), [])

  function handleClose() {
    if (modalState === 'closing') return
    setModalState('closing')
    const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--modal-close-dur')) || 150
    setTimeout(() => onClose?.(), ms)
  }

  function updateConfig(patch) {
    const next = { ...config, ...patch }
    setConfig(next)
    saveMimoConfig(next)
  }

  const isBusy = Boolean(busyMode)

  async function runDirector(textInput) {
    const prompt = (textInput ?? promptInput).trim()
    if (!prompt || isBusy || !onApplyPlan) return
    setErrorMsg('')
    setPromptInput('')
    setMessages(prev => [...prev, { id: nextId(), role: 'user', content: prompt }])
    setBusyMode('director')
    setStreamingStatus('Configuring simulation test...')
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    try {
      const directorMsgs = buildDirectorMessages(prompt, context)
      const { content } = await streamMimoChat({
        model: 'mimo-v2.6-flash',
        messages: directorMsgs,
        thinking: false,
        maxCompletionTokens: 700,
        responseFormat: { type: 'json_object' },
        signal: ctrl.signal,
      })
      const rawJson = extractJsonObject(content)
      const plan = normalizeDirectorPlan(rawJson, context.vehicle.id, context.setup.scenarioId)
      if (!plan) throw new Error('Could not parse a valid simulation test plan.')
      setMessages(prev => [
        ...prev,
        {
          id: nextId(),
          role: 'assistant',
          content: plan.summary || 'Configured simulation setup.',
          rationale: plan.rationale || '',
          plan,
        },
      ])
      onApplyPlan(plan)
      if (plan.autoRun) handleClose()
    } catch (err) {
      if (err?.name !== 'AbortError') setErrorMsg(err?.message || 'Test configuration failed.')
    } finally {
      setBusyMode('')
      setStreamingStatus('')
    }
  }

  async function runAnalyst(mode, customQuestion = '') {
    if (isBusy) return
    const userText = mode === 'audit'
      ? (context.impactRecorded
          ? `Run AI Crash Audit (${context.vehicle.label} · ${context.setup.scenarioLabel} · ${context.setup.launchSpeedKmh} km/h)`
          : `Predict Crash Risk (${context.vehicle.label} · ${context.setup.scenarioLabel} · ${context.setup.launchSpeedKmh} km/h)`)
      : customQuestion.trim()

    if (!userText) return
    if (mode === 'qa') setPromptInput('')

    const historySnapshot = messages
      .filter(m => m.content)
      .slice(-6)
      .map(m => ({ role: m.role, content: m.content }))

    setErrorMsg('')
    setMessages(prev => [...prev, { id: nextId(), role: 'user', content: userText }])
    setBusyMode(mode)
    setLiveReasoning('')
    setLiveContent('')
    setStreamingStatus(config.thinking ? 'Analyzing structural load paths...' : 'Generating AI Audit...')
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    let finalReasoning = ''
    let finalContent = ''

    try {
      const apiMsgs = buildAnalystMessages({
        mode,
        question: customQuestion.trim(),
        context,
        history: historySnapshot,
      })
      const res = await streamMimoChat({
        model: 'mimo-v2.6-flash',
        messages: apiMsgs,
        thinking: Boolean(config.thinking),
        maxCompletionTokens: config.thinking ? 6144 : 1800,
        signal: ctrl.signal,
        onReasoning: full => {
          finalReasoning = full
          setLiveReasoning(full)
          setStreamingStatus('Deep reasoning...')
        },
        onContent: full => {
          finalContent = full
          setLiveContent(full)
          setStreamingStatus('Writing forensic report...')
        },
      })
      finalReasoning = res.reasoning || finalReasoning
      finalContent = res.content || finalContent
      if (!finalContent.trim() && finalReasoning) {
        finalContent = res.finishReason === 'length'
          ? '_Reasoning reached the token limit before producing a reply. Please retry or switch to Fast mode._'
          : '_Reasoning finished without a reply body. Please try again or switch to Fast mode._'
      }
      if (finalContent || finalReasoning) {
        setMessages(prev => [
          ...prev,
          { id: nextId(), role: 'assistant', content: finalContent, reasoning: finalReasoning },
        ])
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (finalContent || finalReasoning) {
          setMessages(prev => [
            ...prev,
            { id: nextId(), role: 'assistant', content: finalContent || '_Generation stopped._', reasoning: finalReasoning },
          ])
        }
      } else {
        setErrorMsg(err?.message || 'AI Audit request failed.')
      }
    } finally {
      setLiveReasoning('')
      setLiveContent('')
      setBusyMode('')
      setStreamingStatus('')
    }
  }

  if (!open) return null

  const modalClass = modalState === 'open' ? 'is-open' : modalState === 'closing' ? 'is-closing' : ''
  const batStatus = context.telemetry?.batteryPack?.status || 'Standby'
  const maxIntrusionMm = context.telemetry?.batteryPack?.modules?.length
    ? Math.max(...context.telemetry.batteryPack.modules.map(m => m.intrusionMm))
    : 0
  const isDeep = Boolean(config.thinking)
  const hasThread = messages.length > 0 || isBusy

  return (
    <div
      className={`ai-modal-scrim t-modal ${modalClass}`}
      role="dialog"
      aria-modal="true"
      aria-label="AI Audit"
      onClick={e => { if (e.target === e.currentTarget) handleClose() }}
    >
      <div className="ai-modal">
        <header className="ai-modal-head">
          <div className="ai-modal-title">
            <strong>AI Audit</strong>
            <span className="ai-context-label">
              {context.vehicle.label} · {context.setup.scenarioLabel} · {context.setup.launchSpeedKmh} km/h
            </span>
          </div>

          <div className="ai-modal-controls">
            <div className="ai-mode-pills" role="group" aria-label="Audit depth">
              <button
                type="button"
                className={!isDeep ? 'is-active' : ''}
                onClick={() => updateConfig({ model: 'mimo-v2.6-flash', thinking: false })}
              >
                Fast
              </button>
              <button
                type="button"
                className={isDeep ? 'is-active' : ''}
                onClick={() => updateConfig({ model: 'mimo-v2.6-flash', thinking: true })}
              >
                Deep
              </button>
            </div>
            {messages.length > 0 && !isBusy && (
              <button type="button" className="ai-rerun-link" onClick={() => setMessages([])}>
                Clear
              </button>
            )}
            <button type="button" className="ai-icon-btn" onClick={handleClose} aria-label="Close AI Audit">
              <X size={15} aria-hidden="true"/>
            </button>
          </div>
        </header>

        <div className="ai-summary-bar">
          <span>Crush <b>{context.impactRecorded ? `${context.telemetry.peakCrushMm} mm` : '--'}</b></span>
          <span>Decel <b>{context.impactRecorded ? `${context.telemetry.peakDecelG} g` : '--'}</b></span>
          <span>Rebound <b>{context.impactRecorded ? `${context.telemetry.reboundSpeedKmh} km/h` : '--'}</b></span>
          <span>Max intrusion <b>{context.impactRecorded ? `${maxIntrusionMm} mm` : '--'}</b></span>
          <span>Pack <b>{batStatus}</b></span>
        </div>

        {errorMsg && (
          <div className="ai-error" style={{ margin: '10px 24px 0' }} role="alert">
            <AlertCircle size={15} aria-hidden="true"/>
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="ai-sheet-body" ref={bodyRef}>
          {hasThread ? (
            <div className="ai-thread">
              {messages.map(msg =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="ai-msg is-user">
                    <span>{msg.content}</span>
                  </div>
                ) : (
                  <AssistantMessage
                    key={msg.id}
                    msg={msg}
                    context={context}
                    onSelectModule={onSelectModule}
                    onApplyPlan={onApplyPlan}
                    onCloseModal={handleClose}
                  />
                ),
              )}

              {isBusy && (
                <div className="ai-msg is-assistant">
                  {streamingStatus && (
                    <div className="ai-stream-line">
                      <span className="t-shimmer" data-text={streamingStatus}>{streamingStatus}</span>
                      <button type="button" className="ai-stop-btn" onClick={() => abortRef.current?.abort()}>
                        <Square size={10} fill="currentColor" aria-hidden="true"/> Stop
                      </button>
                    </div>
                  )}
                  {liveReasoning && (
                    <div className="ai-thinking-wrap">
                      <button type="button" className="ai-thinking-toggle" onClick={() => setShowLiveReasoning(v => !v)}>
                        <Brain size={13} aria-hidden="true"/>
                        <span>Reasoning trace ({liveReasoning.length} chars)</span>
                        <ChevronDown size={13} style={{ transform: showLiveReasoning ? 'rotate(180deg)' : 'none' }}/>
                      </button>
                      {showLiveReasoning && <pre className="ai-reasoning-pre">{liveReasoning}</pre>}
                    </div>
                  )}
                  {liveContent && <FormattedOutput text={splitAssistantOutput(liveContent, context.vehicle.id, context.setup.scenarioId).markdown}/>}
                </div>
              )}
            </div>
          ) : (
            <div className="ai-empty-hero">
              <h3>{context.impactRecorded ? 'Ready to audit this impact' : 'Crash safety audit & test planner'}</h3>
              <p>
                {context.impactRecorded
                  ? `Analyze structural crumple, ${context.telemetry.peakDecelG} g deceleration, and 12-module HV battery stress (${batStatus}).`
                  : 'Run a pre-crash risk estimate, ask a physics question below, or launch a custom crash test in plain English.'}
              </p>
              <button
                type="button"
                className="btn btn-primary ai-hero-cta"
                onClick={() => runAnalyst('audit')}
              >
                <Sparkles size={15} aria-hidden="true"/>
                <span>{context.impactRecorded ? 'Run AI Crash Audit' : 'Predict Crash Risk'}</span>
              </button>
            </div>
          )}
        </div>

        <footer className="ai-composer-foot">
          <div className="ai-quick-row">
            {messages.length > 0 && !isBusy && (
              <button
                type="button"
                className="ai-quick-pill"
                onClick={() => runAnalyst('audit')}
              >
                {context.impactRecorded ? 'Run AI Crash Audit' : 'Predict Crash Risk'}
              </button>
            )}
            {messages.length === 0 && quickPrompts
              .filter(p => p.type !== 'director' || onApplyPlan)
              .map(p => (
                <button
                  key={p.text}
                  type="button"
                  className="ai-quick-pill"
                  disabled={isBusy}
                  onClick={() => p.type === 'director' ? runDirector(p.text) : runAnalyst('qa', p.text)}
                >
                  {p.text}
                </button>
              ))}
          </div>

          <form
            className="ai-composer"
            onSubmit={e => {
              e.preventDefault()
              if (promptInput.trim()) runAnalyst('qa', promptInput)
            }}
          >
            <input
              type="text"
              placeholder={onApplyPlan
                ? 'Ask a question, or type a test command (e.g. 64 km/h offset on A45)...'
                : 'Ask about structural crush, g-load, or module intrusion...'}
              value={promptInput}
              disabled={isBusy}
              onChange={e => setPromptInput(e.target.value)}
            />
            {isBusy ? (
              <button type="button" className="btn ai-go-btn" onClick={() => abortRef.current?.abort()}>
                <Square size={13} fill="currentColor" aria-hidden="true"/>
                <span>Stop</span>
              </button>
            ) : (
              <>
                {onApplyPlan && (
                  <button
                    type="button"
                    className="btn ai-go-btn"
                    disabled={!promptInput.trim()}
                    onClick={() => runDirector()}
                    title="Parse prompt into simulator setup and launch"
                  >
                    <Play size={13} fill="currentColor" aria-hidden="true"/>
                    <span>Run Test</span>
                  </button>
                )}
                <button type="submit" className="btn btn-primary ai-go-btn" disabled={!promptInput.trim()}>
                  <Send size={13} aria-hidden="true"/>
                  <span>Ask</span>
                </button>
              </>
            )}
          </form>
        </footer>
      </div>
    </div>
  )
}
