'use client'
// ─────────────────────────────────────────────────────
// "Generate with AI" pop-up for the script page.
// Paste document text → AI suggests one-line test cases → review / change with AI → add to the script.
// ─────────────────────────────────────────────────────
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  X, Check, Plus, Loader2, FileText, CircleAlert, Eraser, ArrowUp, Undo2,
  WandSparkles, MessageSquareText, ChevronDown, ListChecks,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AiSparkIcon } from './ai-icon'

export type AiInsertPosition = 'end' | 'after' | 'before'
type Focus = 'positive' | 'negative' | 'edge'
type Suggestion = { id: number; title: string; checked: boolean }

const MAX_TEXT_CHARS = 500_000
const FOCUS_OPTIONS: { key: Focus; label: string; dot: string }[] = [
  { key: 'positive', label: 'Positive', dot: '#22c55e' },
  { key: 'negative', label: 'Negative', dot: '#ef4444' },
  { key: 'edge', label: 'Edge cases', dot: '#f59e0b' },
]

// Editable suggestion title: wraps long text onto more lines and grows to fit it.
// Still a single test case: line breaks (typed or pasted) become spaces.
function RowText({ value, label, onChange }: { value: string; label: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const fit = () => { const el = ref.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px` }
  useLayoutEffect(fit, [value])
  // re-fit when the pop-up's width changes (window resize)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let w = el.clientWidth
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit() } })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <textarea ref={ref} rows={1} className="tai-row-input" value={value} aria-label={label} spellCheck={false}
      onChange={e => onChange(e.target.value.replace(/[ \t]*\r?\n[ \t]*/g, ' '))} />
  )
}

export function GenerateCasesModal({
  open, onClose, existingTitles, targetLabel, onAdd,
}: {
  open: boolean
  onClose: () => void
  /** Titles already in the script, so the AI avoids duplicates */
  existingTitles: string[]
  /** Title of the selected test case (enables "after / before selected"), or null */
  targetLabel: string | null
  onAdd: (titles: string[], position: AiInsertPosition) => void
}) {
  const [text, setText] = useState('')
  const [focus, setFocus] = useState<Record<Focus, boolean>>({ positive: true, negative: true, edge: true })
  const [extra, setExtra] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [position, setPosition] = useState<AiInsertPosition>('end')
  const [command, setCommand] = useState('')
  const [refining, setRefining] = useState(false)
  const [beforeChange, setBeforeChange] = useState<Suggestion[] | null>(null)
  const [freshFrom, setFreshFrom] = useState(0) // ids >= this animate in
  const rootRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Default the insert position each time the modal opens
  useEffect(() => {
    if (open) { setPosition(targetLabel ? 'after' : 'end'); setError('') }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep keystrokes inside the modal from reaching the script page's shortcuts
  // (Enter inserts rows, Delete removes rows, Ctrl+A/C/V/Z, D, Escape…)
  useEffect(() => {
    const el = rootRef.current
    if (!open || !el) return
    // Enter is handled here too: stopping the event below also keeps it from React's own handlers
    const stop = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); handleClose() }
      // A suggestion is one test case title: its box wraps long text, but Enter never adds a line break
      else if (e.key === 'Enter' && (e.target as HTMLElement | null)?.classList?.contains('tai-row-input')) { e.preventDefault() }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        const id = (e.target as HTMLElement | null)?.id
        if (id === 'tai-doc' || id === 'tai-extra') { e.preventDefault(); if (!loading) generate() }
        else if (id === 'tai-ask') { e.preventDefault(); if (!loading) applyCommand() }
      }
      e.stopPropagation()
    }
    el.addEventListener('keydown', stop)
    return () => el.removeEventListener('keydown', stop)
  }) // re-bind every render so handleClose sees fresh state

  // Cancel any in-flight request if the page unmounts
  useEffect(() => () => abortRef.current?.abort(), [])

  if (!open || typeof document === 'undefined') return null

  function handleClose() {
    abortRef.current?.abort()
    setLoading(false)
    setRefining(false)
    onClose()
  }

  // Shared call to the AI route (adds the signed-in user's token)
  async function callAi(payload: Record<string, unknown>, ctrl: AbortController) {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return { ok: false as const, error: 'Please sign in again.' }
    const res = await fetch('/api/ai/generate-cases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false as const, error: (body?.error as string) || `Something went wrong (${res.status}).` }
    const cases: string[] = Array.isArray(body?.cases) ? body.cases : []
    return { ok: true as const, cases, truncated: !!body?.truncated }
  }

  async function generate() {
    setError('')
    const chosen = (Object.keys(focus) as Focus[]).filter(f => focus[f])
    if (!text.trim()) { setError('Paste the document / requirement text first.'); return }
    if (chosen.length === 0) { setError('Pick at least one type of test case.'); return }
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setLoading(true)
    try {
      const r = await callAi({
        // No count: AI follows a number written in the document / extra instructions, else writes all the good ones
        text, count: 'auto', focus: chosen, extra,
        // Existing + already-suggested titles, so a second click gives new ones
        existing: [...existingTitles, ...suggestions.map(s => s.title)],
      }, ctrl)
      if (!r.ok) { setError(r.error); return }
      if (r.cases.length === 0) { setError('The AI did not return any test cases. Try again.'); return }
      setBeforeChange(null)
      const startId = suggestions.reduce((m, s) => Math.max(m, s.id), 0) + 1
      setFreshFrom(startId)
      setSuggestions(prev => [...prev, ...r.cases.map((t, k) => ({ id: startId + k, title: t, checked: true }))])
      if (r.truncated) setError('The AI answer was cut short; you may have fewer cases than asked. Click Generate more for the rest.')
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setError('Could not reach Testra’s AI service. Check your connection and try again.')
    } finally {
      if (abortRef.current === ctrl) { abortRef.current = null; setLoading(false) }
    }
  }

  // "Change with AI": rewrite the ticked suggestions according to the tester's command
  async function applyCommand() {
    setError('')
    const ticked = suggestions.filter(s => s.checked && s.title.trim())
    if (!command.trim()) { setError('Type what you want to change, e.g. "make them shorter".'); return }
    if (ticked.length === 0) { setError('Tick the test cases you want to change.'); return }
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setLoading(true)
    setRefining(true)
    try {
      const r = await callAi({ mode: 'refine', cases: ticked.map(s => s.title.trim()), instruction: command, text }, ctrl)
      if (!r.ok) { setError(r.error); return }
      if (r.cases.length === 0) { setError('The AI returned nothing. Try a different command.'); return }
      const snapshot = suggestions
      let nextId = snapshot.reduce((m, s) => Math.max(m, s.id), 0) + 1
      setFreshFrom(nextId)
      const replaced = r.cases.map(t => ({ id: nextId++, title: t, checked: true }))
      // Put the changed cases where the first ticked one was; unticked ones stay put
      const firstIdx = snapshot.findIndex(s => s.checked && s.title.trim())
      const kept = snapshot.filter(s => !(s.checked && s.title.trim()))
      const keptBefore = snapshot.slice(0, firstIdx).filter(s => !(s.checked && s.title.trim())).length
      setBeforeChange(snapshot)
      setSuggestions([...kept.slice(0, keptBefore), ...replaced, ...kept.slice(keptBefore)])
      setCommand('')
      if (r.truncated) setError('The AI answer was cut short; some cases may be missing. Click Undo and try a smaller selection.')
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setError('Could not reach Testra’s AI service. Check your connection and try again.')
    } finally {
      if (abortRef.current === ctrl) { abortRef.current = null; setLoading(false); setRefining(false) }
    }
  }

  const checkedTitles = suggestions.filter(s => s.checked && s.title.trim()).map(s => s.title.trim())
  const allChecked = suggestions.length > 0 && suggestions.every(s => s.checked)
  const hasResults = suggestions.length > 0
  const generating = loading && !refining
  const canApply = !loading && !!command.trim() && checkedTitles.length > 0

  function add() {
    if (checkedTitles.length === 0) return
    onAdd(checkedTitles, position)
    setSuggestions([])
    setBeforeChange(null)
    onClose()
  }

  function undoChange() {
    if (!beforeChange) return
    setSuggestions(beforeChange)
    setBeforeChange(null)
    setError('')
  }

  return createPortal(
    <div
      ref={rootRef}
      // data-editmenu: the script page keeps the selected test case selected for clicks
      // inside this pop-up (same exemption its Edit menu uses)
      data-editmenu
      className="tai-backdrop"
      onClick={e => e.stopPropagation()}
      onMouseDown={e => { if (e.target === e.currentTarget && !loading) handleClose() }}
    >
      <style>{MODAL_CSS}</style>
      <div
        role="dialog" aria-modal="true" aria-labelledby="tai-title"
        className="tai-modal"
        onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
      >
        <div className="tai-aurora" aria-hidden />

        {/* ── Header ── */}
        <div className="tai-head">
          <div className={`tai-badge${loading ? ' is-busy' : ''}`}>
            <AiSparkIcon size={21} mono animated />
          </div>
          <div style={{ minWidth: 0 }}>
            <div id="tai-title" className="tai-title">Generate test cases with AI</div>
            <div className="tai-sub">Paste requirements, a user story, or just ask: AI writes the test cases</div>
          </div>
          <button type="button" className="tai-icon-btn tai-close" onClick={handleClose} aria-label="Close">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        {/* ── Body (scrolls) ── */}
        <div className="tai-body">
          <div className="tai-section">
            <label className="tai-label" htmlFor="tai-doc"><FileText size={13} strokeWidth={2.2} /> Document / requirements</label>
            <div className="tai-field">
              <textarea
                id="tai-doc"
                value={text}
                onChange={e => setText(e.target.value.slice(0, MAX_TEXT_CHARS))}
                placeholder="Paste a feature description, user story, PRD section or acceptance criteria…  or just type a request, e.g. “5 test cases for the login page”"
                rows={9}
                autoFocus
                className="tai-textarea"
              />
              <div className="tai-field-foot">
                <span className="tai-kbd-hint"><kbd>↵</kbd> to generate<span className="tai-kbd-sep">·</span><kbd>Shift</kbd><kbd>↵</kbd> new line</span>
                <span>{text.length.toLocaleString()} / {MAX_TEXT_CHARS.toLocaleString()}</span>
              </div>
            </div>
          </div>

          {error && (
            <div className="tai-alert" role="alert">
              <CircleAlert size={16} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          {/* Generating for the first time: shimmering placeholders */}
          {generating && !hasResults && (
            <div className="tai-section">
              <div className="tai-label"><AiSparkIcon size={13} className="tai-twinkle" /> AI is reading your document…</div>
              <div className="tai-list">
                {[78, 64, 86, 58, 70].map((w, i) => (
                  <div key={i} className="tai-row tai-row-skel">
                    <span className="tai-skel" style={{ width: 18, height: 18, borderRadius: 6 }} />
                    <span className="tai-skel" style={{ width: `${w}%`, animationDelay: `${i * 90}ms` }} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {hasResults && (
            <div className="tai-section">
              <div className="tai-list-head">
                <span className="tai-label"><ListChecks size={13} strokeWidth={2.2} /> Suggestions</span>
                <span className="tai-pill">{checkedTitles.length} of {suggestions.length} selected</span>
                <button type="button" className="tai-link" style={{ marginLeft: 'auto' }}
                  onClick={() => setSuggestions(s => s.map(x => ({ ...x, checked: !allChecked })))}>
                  <span className={`tai-check sm${allChecked ? ' on' : ''}`} aria-hidden>{allChecked && <Check size={10} strokeWidth={3.5} />}</span>
                  Select all
                </button>
                <button type="button" className="tai-link" onClick={() => { setSuggestions([]); setBeforeChange(null) }} title="Remove all suggestions">
                  <Eraser size={13} strokeWidth={2.2} /> Clear
                </button>
              </div>
              <div className={`tai-list${refining ? ' is-refining' : ''}`}>
                {suggestions.map((s, i) => (
                  <div key={s.id}
                    className={`tai-row${s.checked ? '' : ' is-off'}${s.id >= freshFrom ? ' is-new' : ''}`}
                    style={s.id >= freshFrom ? { animationDelay: `${Math.min(i, 20) * 22}ms` } : undefined}>
                    <button type="button" role="checkbox" aria-checked={s.checked} aria-label={s.checked ? 'Untick' : 'Tick'}
                      className={`tai-check${s.checked ? ' on' : ''}`}
                      onClick={() => setSuggestions(list => list.map(x => x.id === s.id ? { ...x, checked: !x.checked } : x))}>
                      {s.checked && <Check size={12} strokeWidth={3.2} />}
                    </button>
                    <span className="tai-num">{i + 1}</span>
                    <RowText value={s.title} label={`Test case ${i + 1}`}
                      onChange={v => setSuggestions(list => list.map(x => x.id === s.id ? { ...x, title: v } : x))} />
                    <button type="button" className="tai-icon-btn tai-row-del" title="Remove this suggestion" aria-label="Remove"
                      onClick={() => setSuggestions(list => list.filter(x => x.id !== s.id))}>
                      <X size={13} strokeWidth={2.4} />
                    </button>
                  </div>
                ))}
                {generating && (
                  <div className="tai-row tai-row-skel">
                    <Loader2 size={15} className="tai-spin" style={{ color: '#818cf8' }} />
                    <span className="tai-skel" style={{ width: '55%' }} />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ── Ask AI to change the ticked cases ── */}
        {hasResults && (
          <div className="tai-ask-wrap">
            <div className={`tai-ask${refining ? ' is-busy' : ''}`}>
              <WandSparkles size={16} strokeWidth={2} className="tai-ask-icon" />
              <input
                value={command}
                onChange={e => setCommand(e.target.value)}
                disabled={loading}
                id="tai-ask"
                aria-label="Ask AI to change the ticked test cases"
                placeholder={refining
                  ? 'AI is rewriting your test cases…'
                  : `Ask AI to change the ${checkedTitles.length} ticked case${checkedTitles.length === 1 ? '' : 's'}: “make them shorter”, “remove duplicates”…`}
                className="tai-ask-input"
              />
              {beforeChange && !loading && (
                <button type="button" className="tai-link tai-undo" onClick={undoChange} title="Restore the list from before the last AI change">
                  <Undo2 size={13} strokeWidth={2.4} /> Undo
                </button>
              )}
              <button type="button" className="tai-send" onClick={applyCommand} disabled={!canApply}
                aria-label="Apply change" title="Apply (Enter)">
                {refining ? <Loader2 size={16} className="tai-spin" /> : <ArrowUp size={16} strokeWidth={2.6} />}
              </button>
            </div>
          </div>
        )}

        {/* ── Generate settings ── */}
        <div className="tai-settings">
          <div className="tai-section">
            <span className="tai-label">Include</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {FOCUS_OPTIONS.map(o => (
                <button key={o.key} type="button" role="checkbox" aria-checked={focus[o.key]}
                  className={`tai-chip${focus[o.key] ? ' on' : ''}`}
                  onClick={() => setFocus(f => ({ ...f, [o.key]: !f[o.key] }))}>
                  <span className="tai-chip-dot" style={{ background: o.dot, boxShadow: focus[o.key] ? `0 0 8px ${o.dot}` : 'none' }} />
                  {o.label}
                  {focus[o.key] && <Check size={12} strokeWidth={3} className="tai-chip-check" />}
                </button>
              ))}
            </div>
          </div>
          <div className="tai-section" style={{ flex: 1, minWidth: 220 }}>
            <label className="tai-label" htmlFor="tai-extra">Extra instructions <span className="tai-optional">optional</span></label>
            <div className="tai-input-wrap">
              <MessageSquareText size={14} strokeWidth={2} className="tai-input-icon" />
              <input id="tai-extra" className="tai-input" value={extra} onChange={e => setExtra(e.target.value)}
                placeholder="e.g. 7 test cases, focus on the login form…"
                title="Write a number here (e.g. 7 test cases) to get exactly that many; otherwise AI writes all the good ones" />
            </div>
          </div>
        </div>

        {/* ── Footer ── */}
        <div className="tai-foot">
          <button type="button" onClick={generate} disabled={loading}
            className={hasResults ? 'tai-btn' : 'tai-btn tai-btn-primary'}>
            {generating
              ? <><Loader2 size={15} className="tai-spin" /> Generating…</>
              : hasResults
                ? <><AiSparkIcon size={15} /> Generate more</>
                : <><AiSparkIcon size={15} mono /> Generate</>}
          </button>
          {hasResults && (
            <>
              <div className="tai-select-wrap">
                <select value={position} onChange={e => setPosition(e.target.value as AiInsertPosition)} className="tai-select" aria-label="Where to add">
                  <option value="end">Add at the end of the script</option>
                  {targetLabel && <option value="after">Add after selected test case</option>}
                  {targetLabel && <option value="before">Add before selected test case</option>}
                </select>
                <ChevronDown size={14} strokeWidth={2.4} className="tai-select-chev" />
              </div>
              <button type="button" onClick={add} disabled={checkedTitles.length === 0 || loading} className="tai-btn tai-btn-primary">
                <Plus size={16} strokeWidth={2.6} /> Add {checkedTitles.length} test case{checkedTitles.length === 1 ? '' : 's'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ── Styles (scoped with the "tai-" prefix; follow Testra's light/dark theme variables) ──
const MODAL_CSS = `
.tai-backdrop{
  position:fixed; inset:0; z-index:10000; display:flex; align-items:flex-start; justify-content:center;
  padding:44px 20px 20px; background:rgba(4,6,14,.6);
  -webkit-backdrop-filter:blur(7px) saturate(120%); backdrop-filter:blur(7px) saturate(120%);
  animation:tai-fade .18s ease-out;
}
html.qf-light .tai-backdrop{ background:rgba(22,26,64,.32) }
.tai-modal{
  position:relative; isolation:isolate; overflow:hidden;
  width:min(800px,100%); max-height:calc(100vh - 64px); display:flex; flex-direction:column;
  border-radius:20px; border:1px solid transparent;
  background:
    linear-gradient(var(--bg-elevated), var(--bg-elevated)) padding-box,
    linear-gradient(150deg, rgba(56,189,248,.7), rgba(99,102,241,.28) 38%, rgba(99,102,241,.18) 62%, rgba(168,85,247,.6)) border-box;
  box-shadow:0 32px 90px rgba(0,0,0,.55), 0 0 0 1px rgba(0,0,0,.25), 0 0 70px rgba(99,102,241,.16);
  font-family:inherit; color:var(--text-primary);
  animation:tai-pop .26s cubic-bezier(.2,.9,.3,1.15);
}
html.qf-light .tai-modal{
  background:
    linear-gradient(#f7f9ff, #f7f9ff) padding-box,
    linear-gradient(150deg, rgba(56,189,248,.75), rgba(99,102,241,.3) 40%, rgba(168,85,247,.6)) border-box;
  box-shadow:0 30px 80px rgba(30,40,110,.25), 0 0 60px rgba(99,102,241,.12);
}
.tai-aurora{
  position:absolute; z-index:-1; pointer-events:none; left:-10%; right:-10%; top:-120px; height:260px;
  background:
    radial-gradient(40% 60% at 22% 50%, rgba(56,189,248,.20), transparent 70%),
    radial-gradient(38% 55% at 70% 45%, rgba(168,85,247,.18), transparent 70%);
  filter:blur(10px);
}

/* Header */
.tai-head{ display:flex; align-items:center; gap:13px; padding:18px 18px 14px 22px }
.tai-badge{
  position:relative; overflow:hidden;
  width:42px; height:42px; flex-shrink:0; border-radius:13px; display:grid; place-items:center; color:#fff;
  background:linear-gradient(135deg,#38bdf8 0%,#6366f1 35%,#a855f7 65%,#6366f1 85%,#38bdf8 100%);
  background-size:300% 300%;
  box-shadow:0 8px 22px rgba(99,102,241,.42), inset 0 1px 0 rgba(255,255,255,.35), inset 0 -1px 0 rgba(0,0,0,.15);
  animation:tai-badge-flow 6s ease-in-out infinite, tai-badge-glow 3s ease-in-out infinite;
}
/* soft light sweep across the badge every few seconds */
.tai-badge::after{
  content:''; position:absolute; inset:-40%; pointer-events:none;
  background:linear-gradient(115deg, transparent 42%, rgba(255,255,255,.38) 50%, transparent 58%);
  transform:translateX(-70%); animation:tai-badge-sheen 4.5s ease-in-out infinite;
}
@keyframes tai-badge-flow{ 0%,100%{ background-position:0% 50% } 50%{ background-position:100% 50% } }
@keyframes tai-badge-glow{
  0%,100%{ box-shadow:0 8px 22px rgba(99,102,241,.42), inset 0 1px 0 rgba(255,255,255,.35), inset 0 -1px 0 rgba(0,0,0,.15) }
  50%{ box-shadow:0 8px 30px rgba(168,85,247,.55), 0 0 0 4px rgba(99,102,241,.12), inset 0 1px 0 rgba(255,255,255,.35), inset 0 -1px 0 rgba(0,0,0,.15) }
}
@keyframes tai-badge-sheen{ 0%,55%{ transform:translateX(-70%) } 85%,100%{ transform:translateX(70%) } }
.tai-badge svg{ filter:drop-shadow(0 1px 2px rgba(0,0,0,.25)) }
.tai-badge.is-busy svg{ animation:tai-twinkle 1.1s ease-in-out infinite }
.tai-title{ font-size:16px; font-weight:750; letter-spacing:-.3px; line-height:1.25 }
.tai-sub{ font-size:12.5px; color:var(--text-secondary); margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
.tai-close{ margin-left:auto; align-self:flex-start }

/* Generic bits */
.tai-icon-btn{
  width:30px; height:30px; flex-shrink:0; display:grid; place-items:center; border-radius:9px;
  border:none; background:transparent; color:var(--text-muted); cursor:pointer; transition:background .15s, color .15s;
}
.tai-icon-btn:hover{ background:var(--bg-hover); color:var(--text-primary) }
.tai-icon-btn:focus-visible{ outline:none; box-shadow:0 0 0 2px rgba(99,102,241,.5) }
.tai-section{ display:flex; flex-direction:column; gap:7px; min-width:0 }
.tai-label{
  display:inline-flex; align-items:center; gap:6px; font-size:11px; font-weight:700;
  letter-spacing:.07em; text-transform:uppercase; color:var(--text-secondary);
}
.tai-optional{ text-transform:none; letter-spacing:0; font-weight:500; color:var(--text-muted) }
.tai-link{
  display:inline-flex; align-items:center; gap:6px; border:none; background:none; padding:4px 6px; border-radius:7px;
  font:inherit; font-size:12px; font-weight:600; color:var(--text-secondary); cursor:pointer; transition:background .15s,color .15s;
}
.tai-link:hover{ color:var(--text-primary); background:var(--bg-glass-hover) }

/* Body */
.tai-body{ padding:2px 22px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:16px; min-height:0 }
.tai-body::-webkit-scrollbar{ width:8px } .tai-body::-webkit-scrollbar-thumb{ background:var(--border-strong); border-radius:8px }

/* Document field */
.tai-field{
  display:flex; flex-direction:column; flex-shrink:0;
  /* the whole box resizes, so the grip sits in its real bottom-right corner (below the counter) */
  resize:vertical; overflow:hidden; height:250px; min-height:140px; max-height:70vh;
  background:var(--bg-surface); border:1px solid var(--border-strong); border-radius:14px;
  transition:border-color .18s, box-shadow .18s;
}
.tai-field:focus-within{ border-color:rgba(99,102,241,.65); box-shadow:0 0 0 4px rgba(99,102,241,.14) }
.tai-textarea{
  display:block; flex:1; min-height:0; width:100%; box-sizing:border-box; resize:none; border:none; outline:none;
  background:transparent; color:var(--text-primary); font:inherit; font-size:13.5px; line-height:1.6; padding:13px 15px 6px;
}
.tai-textarea::placeholder, .tai-input::placeholder, .tai-ask-input::placeholder{ color:var(--text-muted) }
.tai-field-foot{
  display:flex; justify-content:space-between; align-items:center; gap:10px;
  flex-shrink:0; padding:6px 24px 8px 15px; font-size:11px; color:var(--text-muted); font-variant-numeric:tabular-nums;
}
.tai-kbd-hint{ display:inline-flex; align-items:center; gap:3px }
.tai-kbd-sep{ margin:0 5px; opacity:.6 }
.tai-kbd-hint kbd{
  font:inherit; font-size:10px; font-weight:600; padding:1px 5px; border-radius:5px;
  border:1px solid var(--border-strong); background:var(--bg-glass); color:var(--text-secondary);
}

/* Alert */
.tai-alert{
  display:flex; gap:9px; align-items:flex-start; font-size:12.5px; line-height:1.5; color:#f87171;
  background:rgba(239,68,68,.08); border:1px solid rgba(239,68,68,.28); border-radius:12px; padding:10px 12px;
  animation:tai-in .2s ease-out;
}
html.qf-light .tai-alert{ color:#b91c1c }

/* Suggestions list */
.tai-list-head{ display:flex; align-items:center; gap:8px }
.tai-pill{
  font-size:11px; font-weight:650; padding:2px 9px; border-radius:999px; color:var(--text-body);
  background:linear-gradient(135deg, rgba(56,189,248,.14), rgba(168,85,247,.14)); border:1px solid rgba(129,140,248,.28);
  font-variant-numeric:tabular-nums;
}
.tai-list{
  border:1px solid var(--border-strong); border-radius:14px; background:var(--bg-surface); overflow:hidden;
  transition:opacity .2s;
}
.tai-list.is-refining{ opacity:.55; pointer-events:none }
.tai-row{
  display:flex; align-items:center; gap:10px; padding:7px 8px 7px 12px; border-top:1px solid var(--border);
  transition:background .14s;
}
.tai-row:first-child{ border-top:none }
.tai-row:hover{ background:var(--bg-glass-hover) }
.tai-row.is-new{ animation:tai-in .32s cubic-bezier(.2,.8,.3,1) both }
.tai-row-skel{ padding-top:12px; padding-bottom:12px }
.tai-num{
  width:20px; flex-shrink:0; text-align:right; font-size:11px; font-weight:600; color:var(--text-muted);
  font-variant-numeric:tabular-nums;
}
.tai-row-input{
  flex:1; min-width:0; background:transparent; border:none; outline:none; color:var(--text-primary);
  font:inherit; font-size:13.5px; line-height:1.45; padding:4px 6px; border-radius:7px; transition:background .14s, color .14s;
  /* long titles wrap onto the next lines so they can be read in full */
  display:block; resize:none; overflow:hidden; white-space:pre-wrap; overflow-wrap:anywhere; height:28px;
}
/* rows with wrapped text: keep the tick box, number and ✕ level with the first line */
.tai-row:not(.tai-row-skel){ align-items:flex-start }
.tai-row:not(.tai-row-skel) .tai-check{ margin-top:5px }
.tai-row:not(.tai-row-skel) .tai-num{ line-height:28px }
.tai-row:not(.tai-row-skel) .tai-row-del{ margin-top:1px }
.tai-row-input:focus{ background:var(--bg-glass); box-shadow:inset 0 0 0 1px rgba(99,102,241,.35) }
.tai-row.is-off .tai-row-input{ color:var(--text-muted) }
.tai-row-del{ width:26px; height:26px; opacity:0 }
.tai-row:hover .tai-row-del, .tai-row-del:focus-visible{ opacity:1 }

/* Custom checkbox */
.tai-check{
  width:18px; height:18px; flex-shrink:0; display:grid; place-items:center; padding:0; border-radius:6px; cursor:pointer;
  border:1.5px solid var(--border-strong); background:var(--bg-glass); color:#fff;
  transition:background .15s, border-color .15s, box-shadow .15s, transform .12s;
}
.tai-check:hover{ border-color:rgba(129,140,248,.7) }
.tai-check:active{ transform:scale(.9) }
.tai-check.on{
  border-color:transparent; background:linear-gradient(135deg,#38bdf8,#6366f1);
  box-shadow:0 2px 8px rgba(99,102,241,.35);
}
.tai-check.sm{ width:15px; height:15px; border-radius:5px }
.tai-check:focus-visible{ outline:none; box-shadow:0 0 0 3px rgba(99,102,241,.35) }

/* Skeleton */
.tai-skel{
  display:block; height:12px; border-radius:6px;
  background:linear-gradient(90deg, var(--bg-hover) 0%, rgba(129,140,248,.22) 45%, var(--bg-hover) 90%);
  background-size:220% 100%; animation:tai-shimmer 1.25s linear infinite;
}

/* Ask-AI bar */
.tai-ask-wrap{ padding:12px 22px; border-top:1px solid var(--border); background:linear-gradient(180deg, rgba(99,102,241,.035), transparent) }
.tai-ask{
  display:flex; align-items:center; gap:8px; padding:5px 5px 5px 13px; border-radius:14px; border:1px solid transparent;
  background:
    linear-gradient(var(--bg-surface), var(--bg-surface)) padding-box,
    linear-gradient(135deg, rgba(56,189,248,.55), rgba(99,102,241,.3) 50%, rgba(168,85,247,.55)) border-box;
  transition:box-shadow .2s;
}
.tai-ask:focus-within{ box-shadow:0 0 0 4px rgba(99,102,241,.14), 0 6px 22px rgba(99,102,241,.14) }
.tai-ask.is-busy{ animation:tai-glow 1.4s ease-in-out infinite }
.tai-ask-icon{ color:#818cf8; flex-shrink:0 }
.tai-ask-input{
  flex:1; min-width:0; border:none; outline:none; background:transparent; color:var(--text-primary);
  font:inherit; font-size:13.5px; padding:7px 0;
}
.tai-undo{ white-space:nowrap }
.tai-send{
  width:34px; height:34px; flex-shrink:0; display:grid; place-items:center; border:none; border-radius:10px; cursor:pointer; color:#fff;
  background:linear-gradient(135deg,#0ea5e9,#6366f1 60%,#a855f7);
  box-shadow:0 4px 14px rgba(99,102,241,.4), inset 0 1px 0 rgba(255,255,255,.25);
  transition:transform .15s, box-shadow .15s, opacity .15s, filter .15s;
}
.tai-send:hover:not(:disabled){ transform:translateY(-1px); box-shadow:0 8px 20px rgba(99,102,241,.5), inset 0 1px 0 rgba(255,255,255,.25) }
.tai-send:disabled{ cursor:not-allowed; filter:grayscale(.9); opacity:.35; box-shadow:none }

/* Settings */
.tai-settings{ display:flex; flex-wrap:wrap; align-items:flex-end; gap:18px; padding:14px 22px 0; border-top:1px solid var(--border) }
.tai-chip{
  display:inline-flex; align-items:center; gap:7px; padding:6px 12px 6px 11px; border-radius:999px; cursor:pointer;
  font:inherit; font-size:12.5px; font-weight:600; color:var(--text-secondary);
  background:var(--bg-surface); border:1px solid var(--border-strong);
  transition:all .16s ease; user-select:none;
}
.tai-chip:hover{ color:var(--text-primary); border-color:rgba(129,140,248,.45) }
.tai-chip.on{
  color:var(--text-primary); border-color:rgba(129,140,248,.55);
  background:linear-gradient(135deg, rgba(56,189,248,.13), rgba(168,85,247,.13));
}
.tai-chip:not(.on) .tai-chip-dot{ opacity:.45 }
.tai-chip-dot{ width:7px; height:7px; border-radius:50%; transition:opacity .16s, box-shadow .16s }
.tai-chip-check{ color:#818cf8; margin-left:-1px }
.tai-chip:focus-visible{ outline:none; box-shadow:0 0 0 3px rgba(99,102,241,.3) }
.tai-input-wrap{ position:relative }
.tai-input-icon{ position:absolute; left:11px; top:50%; transform:translateY(-50%); color:var(--text-muted); pointer-events:none }
.tai-input{
  width:100%; box-sizing:border-box; height:36px; padding:0 12px 0 32px; border-radius:11px; outline:none;
  background:var(--bg-surface); border:1px solid var(--border-strong); color:var(--text-primary); font:inherit; font-size:13px;
  transition:border-color .18s, box-shadow .18s;
}
.tai-input:focus{ border-color:rgba(99,102,241,.65); box-shadow:0 0 0 4px rgba(99,102,241,.14) }

/* Footer */
.tai-foot{ display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:14px 22px 18px }
.tai-btn{
  position:relative; overflow:hidden; display:inline-flex; align-items:center; justify-content:center; gap:7px;
  height:38px; padding:0 16px; border-radius:11px; cursor:pointer; white-space:nowrap;
  font:inherit; font-size:13px; font-weight:650; letter-spacing:-.1px;
  color:var(--text-body); background:var(--bg-surface); border:1px solid var(--border-strong);
  transition:transform .15s, box-shadow .18s, border-color .18s, opacity .15s;
}
.tai-btn:hover:not(:disabled){ border-color:rgba(129,140,248,.5); transform:translateY(-1px); box-shadow:0 6px 18px rgba(0,0,0,.18) }
.tai-btn:active:not(:disabled){ transform:translateY(0) }
.tai-btn:disabled{ opacity:.55; cursor:not-allowed }
.tai-btn:focus-visible{ outline:none; box-shadow:0 0 0 3px rgba(99,102,241,.35) }
.tai-btn-primary{
  color:#fff; border:none; padding:0 18px;
  background:linear-gradient(135deg,#0ea5e9 0%,#6366f1 58%,#a855f7 100%);
  box-shadow:0 8px 24px rgba(99,102,241,.38), inset 0 1px 0 rgba(255,255,255,.25);
}
.tai-btn-primary:hover:not(:disabled){ box-shadow:0 12px 30px rgba(99,102,241,.5), inset 0 1px 0 rgba(255,255,255,.25) }
.tai-btn-primary::after{
  content:''; position:absolute; inset:0; pointer-events:none;
  background:linear-gradient(105deg, transparent 35%, rgba(255,255,255,.22) 50%, transparent 65%);
  transform:translateX(-120%);
}
.tai-btn-primary:hover:not(:disabled)::after{ transition:transform .75s ease; transform:translateX(120%) }
.tai-select-wrap{ position:relative; margin-left:auto }
.tai-select{
  appearance:none; -webkit-appearance:none; height:38px; padding:0 34px 0 13px; border-radius:11px; cursor:pointer;
  font:inherit; font-size:13px; font-weight:550; color:var(--text-body);
  background:var(--bg-surface); border:1px solid var(--border-strong); outline:none; transition:border-color .18s, box-shadow .18s;
}
.tai-select:hover{ border-color:rgba(129,140,248,.5) }
.tai-select:focus{ border-color:rgba(99,102,241,.65); box-shadow:0 0 0 4px rgba(99,102,241,.14) }
.tai-select option{ background:var(--bg-elevated); color:var(--text-primary) }
.tai-select-chev{ position:absolute; right:11px; top:50%; transform:translateY(-50%); color:var(--text-muted); pointer-events:none }

/* Motion */
.tai-spin{ animation:tai-spin .8s linear infinite }
.tai-twinkle{ animation:tai-twinkle 1.1s ease-in-out infinite }
@keyframes tai-fade{ from{ opacity:0 } }
@keyframes tai-pop{ from{ opacity:0; transform:translateY(10px) scale(.975) } }
@keyframes tai-in{ from{ opacity:0; transform:translateY(5px) } }
@keyframes tai-shimmer{ from{ background-position:120% 0 } to{ background-position:-120% 0 } }
@keyframes tai-spin{ to{ transform:rotate(360deg) } }
@keyframes tai-twinkle{ 0%,100%{ transform:scale(1) rotate(0) } 50%{ transform:scale(1.15) rotate(12deg) } }
@keyframes tai-glow{ 0%,100%{ box-shadow:0 0 0 3px rgba(99,102,241,.10) } 50%{ box-shadow:0 0 0 5px rgba(168,85,247,.20), 0 0 26px rgba(99,102,241,.25) } }
@media (prefers-reduced-motion: reduce){
  .tai-backdrop, .tai-modal, .tai-row.is-new, .tai-alert, .tai-skel, .tai-twinkle, .tai-badge, .tai-badge svg, .tai-badge::after, .tai-ask.is-busy{ animation:none !important }
}
@media (max-width:640px){
  .tai-sub{ display:none }
  .tai-select-wrap{ margin-left:0 }
}
`
