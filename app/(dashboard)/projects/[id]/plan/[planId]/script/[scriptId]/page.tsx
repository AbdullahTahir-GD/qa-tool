'use client'
import React, { useEffect, useLayoutEffect, useState, useRef, useCallback, memo, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useParams, useRouter } from 'next/navigation'
import { FileText, MousePointerClick } from 'lucide-react'
import {
  getScripts, getRows, saveRow, insertRowBefore, updateRow, deleteRow, reorderRows,
  getTestRuns, saveTestRun, deleteTestRun, updateTestRun,
  getResult, setResult, getResults,
  getDetail, saveDetail, generateId, computeStats, computeCombinedStats, peekCache, invalidateCache,
  type Stats, type Script, type TestRow, type TestRun, type TestStatus, type TestResult, type TestCaseDetail
} from '@/lib/db'
import { supabase } from '@/lib/supabase'
import { readSharedClipboard, writeSharedClipboard, clearSharedClipboard, subscribeSharedClipboard } from '@/lib/row-clipboard'
import { GenerateCasesModal, type AiInsertPosition } from '@/components/ai/generate-cases-modal'
import { AiGenerateButton } from '@/components/ai/ai-icon'
import { useSidebar } from '@/components/providers/sidebar-context'

// ── DetailPanel ─────────────────────────────────────────────────────────────
// Extracted into its own memo'd component so that typing inside it only
// re-renders THIS component (not the 1000-row parent). This is the primary
// fix for "detail panel typing lag".
const DETAIL_FIELDS: { key: keyof TestCaseDetail; label: string; rows: number; placeholder: string }[] = [
  { key: 'preConditions', label: 'Pre-Conditions',  rows: 2, placeholder: 'e.g. User must be logged in...' },
  { key: 'steps',         label: 'Test Steps',      rows: 3, placeholder: 'e.g. 1. Navigate to...\n2. Click...\n3. Verify...' },
  { key: 'expected',      label: 'Expected Result', rows: 2, placeholder: 'e.g. Success message shown...' },
  { key: 'actual',        label: 'Actual Result',   rows: 2, placeholder: 'e.g. Error shown instead...' },
  { key: 'notes',         label: 'Notes',           rows: 1, placeholder: 'e.g. Only on Safari...' },
]
const DetailPanel = memo(function DetailPanel({
  rowId, row, panelOpen, cacheRef, onClose,
}: {
  rowId: string
  row: TestRow | undefined
  panelOpen: boolean
  cacheRef: React.MutableRefObject<Record<string, TestCaseDetail>>
  onClose: () => void
}) {
  const [detail, setDetail] = useState<TestCaseDetail>(
    () => cacheRef.current[rowId] ?? { preConditions: '', steps: '', expected: '', actual: '', notes: '' }
  )
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rowIdRef = useRef(rowId)
  rowIdRef.current = rowId

  useEffect(() => {
    // Load from cache or fetch
    if (cacheRef.current[rowId]) {
      setDetail(cacheRef.current[rowId])
    } else {
      getDetail(rowId).then(d => { cacheRef.current[rowId] = d; setDetail(d) }).catch(console.error)
    }
    return () => {
      // Flush debounced save on unmount / row change
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
        const d = cacheRef.current[rowIdRef.current]
        if (d) saveDetail(rowIdRef.current, d).catch(console.error)
      }
    }
  }, [rowId])   // eslint-disable-line react-hooks/exhaustive-deps

  const updateField = useCallback((field: keyof TestCaseDetail, value: string) => {
    setDetail(prev => {
      const next = { ...prev, [field]: value }
      cacheRef.current[rowIdRef.current] = next
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        saveDetail(rowIdRef.current, next).catch(console.error)
      }, 500)
      return next
    })
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 90 }} />
      <div style={{
        position: 'fixed',
        top: 'calc(var(--topnav-height) + 60px)',
        right: panelOpen ? 370 : 16,
        width: 320,
        maxHeight: 'calc(100vh - var(--topnav-height) - 80px)',
        border: '1px solid var(--border-strong)',
        borderRadius: 12,
        background: 'var(--bg-surface)',
        display: 'flex', flexDirection: 'column',
        zIndex: 110,
        boxShadow: '0 8px 40px rgba(0,0,0,0.30)',
        overflow: 'hidden',
        transition: 'right 0.2s ease',
      }}>
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexShrink: 0, background: 'var(--bg-surface)' }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 3 }}>Test Case Details</div>
            <p style={{ fontSize: 12.5, color: 'var(--text-body)', margin: 0, lineHeight: 1.4, wordBreak: 'break-word', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
              {row?.number ? <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{row.number}: </span> : ''}{row?.title}
            </p>
          </div>
          <button onClick={onClose}
            style={{ background: 'var(--bg-depth)', border: '1px solid var(--border-strong)', borderRadius: 6, cursor: 'pointer', color: 'var(--text-secondary)', fontSize: 13, padding: '3px 8px', flexShrink: 0, lineHeight: 1.4, fontWeight: 600 }}
            onMouseEnter={e => { e.currentTarget.style.background = '#ef4444'; e.currentTarget.style.color = 'white'; e.currentTarget.style.borderColor = '#ef4444' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'var(--bg-depth)'; e.currentTarget.style.color = 'var(--text-secondary)'; e.currentTarget.style.borderColor = 'var(--border-strong)' }}>
            ✕
          </button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {DETAIL_FIELDS.map(({ key, label, rows: numRows, placeholder }) => (
            <div key={key}>
              <label style={{ display: 'block', fontSize: 9.5, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 3 }}>{label}</label>
              <textarea
                value={detail[key]}
                onChange={e => updateField(key, e.target.value)}
                placeholder={placeholder}
                rows={numRows}
                style={{ width: '100%', padding: '6px 9px', background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 6, fontSize: 12, color: 'var(--text-body)', resize: 'vertical', outline: 'none', fontFamily: 'inherit', lineHeight: 1.5, boxSizing: 'border-box', transition: 'border-color 0.15s' }}
                onFocus={e => (e.currentTarget.style.borderColor = 'rgba(14,165,233,0.5)')}
                onBlur={e => (e.currentTarget.style.borderColor = 'var(--border)')}
              />
            </div>
          ))}
        </div>
        <div style={{ padding: '6px 12px', borderTop: '1px solid var(--border-subtle)', fontSize: 10, color: 'var(--text-dimmer)', display: 'flex', justifyContent: 'space-between' }}>
          <span>auto-saved</span><span>Esc to close</span>
        </div>
      </div>
    </>
  )
})

// Adjust stats when a single result changes — no network needed
function applyStatusChange(s: Stats, prev: TestStatus | undefined, next: TestStatus): Stats {
  const p = prev ?? 'not_run'
  if (p === next) return s
  let { pass, fail, blocked, query, exclude, done, total } = s
  if (p === 'pass') pass--; else if (p === 'fail') fail--; else if (p === 'blocked') blocked--; else if (p === 'query') query--; else if (p === 'exclude') { exclude--; total++ }
  if (next === 'pass') pass++; else if (next === 'fail') fail++; else if (next === 'blocked') blocked++; else if (next === 'query') query++; else if (next === 'exclude') { exclude++; total-- }
  done = pass + fail + blocked + query
  const pct = total > 0 ? Math.round((pass / total) * 100) : 0
  return { pass, fail, blocked, query, exclude, done, total, pct }
}

// Combined (union) stats across runs from the nested resultsMap shape — each test
// case counts ONCE (latest result across runs wins), so totals never double up
// when multiple testers/runs cover the same script.
function combinedStats(caseRows: TestRow[], runs: TestRun[], map: Record<string, Record<string, TestResult>>): Stats {
  const byRun: Record<string, TestResult[]> = {}
  runs.forEach(r => { byRun[r.id] = Object.values(map[r.id] || {}) })
  return computeCombinedStats(caseRows, runs, byRun)
}

const STATUS_ICONS: Record<TestStatus, { icon: string; color: string }> = {
  pass:    { icon: '✓', color: '#22c55e' },
  fail:    { icon: '✗', color: '#ef4444' },
  blocked: { icon: '⊘', color: '#f59e0b' },
  query:   { icon: '?', color: '#3b82f6' },
  exclude: { icon: '–', color: '#475569' },
  not_run: { icon: '',  color: 'transparent' },
}

// ── Visual polish for the script page (styling only; behaviour lives in the JSX handlers).
// Rows use only static/hover styles plus one short "pop" when a result changes,
// so scripts with 1000+ rows stay fast.
const SP_CSS = `
/* card: gradient line along the top edge (static on purpose: animating a background
   here would repaint the whole card, every row included, on every frame) */
.sp-root{
  border-top-color:transparent !important;
  background-image:linear-gradient(90deg,#0ea5e9,#6366f1,#a855f7,#22d3ee) !important;
  background-origin:border-box !important; background-clip:border-box !important;
  background-size:100% 3px !important; background-repeat:no-repeat !important;
}
.sp-topbar{ background-image:linear-gradient(180deg, rgba(14,165,233,.06), transparent) !important }

/* small buttons */
.sp-btn:hover{ transform:translateY(-1px); box-shadow:0 4px 12px rgba(14,165,233,.14) }
.sp-btn:active{ transform:translateY(0) scale(.97) }
.sp-arrow{ display:inline-block; transition:transform .25s cubic-bezier(.3,1.6,.5,1) }
.sp-back:hover .sp-arrow{ transform:translateX(-3px) }
.sp-caret{ display:inline-block; transition:transform .25s cubic-bezier(.3,1.4,.5,1) }
.sp-caret.is-open{ transform:rotate(180deg) }
.sp-pop{ transform-origin:top left; animation:sp-drop .2s cubic-bezier(.22,1,.36,1) }
.sp-down{ display:inline-block }
.sp-report:hover .sp-down{ animation:sp-bounce .7s ease-in-out infinite }

/* script name pill: live dot, static glossy top highlight, and a light sweep that
   plays once on load and again on hover (not looped, so it can never sit frozen mid-way) */
.sp-name{ position:relative; overflow:hidden; isolation:isolate }
.sp-name::before{ content:''; position:absolute; left:0; right:0; top:0; height:50%; pointer-events:none;
  background:linear-gradient(180deg, rgba(255,255,255,.10), transparent) }
.sp-name::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:45%; pointer-events:none;
  background:linear-gradient(105deg, transparent, rgba(255,255,255,.35), transparent); transform:translateX(-160%);
  will-change:transform; animation:sp-glint 1.3s cubic-bezier(.4,0,.2,1) 1.2s 1 backwards }
.sp-name:hover::after{ animation:sp-glint-h 1s cubic-bezier(.4,0,.2,1) 1 }
@keyframes sp-glint{ from{ transform:translateX(-160%) } to{ transform:translateX(360%) } }
@keyframes sp-glint-h{ from{ transform:translateX(-160%) } to{ transform:translateX(360%) } }
.sp-live::after{ content:''; position:absolute; inset:-1px; border-radius:50%; border:1.5px solid #0ea5e9; pointer-events:none;
  animation:sp-ping 2.4s cubic-bezier(0,0,.2,1) infinite }

/* stat chips: lift on hover, numbers pop when they change */
.sp-chip{ --sp-c:#0ea5e9; transition:transform .2s cubic-bezier(.3,1.6,.5,1), box-shadow .2s }
.sp-chip:hover{ transform:translateY(-1px); box-shadow:0 4px 12px color-mix(in srgb, var(--sp-c) 28%, transparent) }
.sp-dot{ box-shadow:0 0 6px var(--sp-c) }
.sp-bump{ display:inline-block; animation:sp-bump .38s cubic-bezier(.3,1.6,.5,1) }
.sp-mfill{ position:relative; overflow:hidden }
.sp-mfill::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:60%; pointer-events:none;
  background:linear-gradient(90deg, transparent, rgba(255,255,255,.6), transparent); transform:translateX(-120%);
  animation:sp-sweep 4.5s ease-in-out 1s infinite }
.sp-prog.is-done{ box-shadow:0 0 0 1px rgba(34,197,94,.22), 0 0 12px rgba(34,197,94,.16) }

/* search */
.sp-search{ transition:border-color .14s, box-shadow .2s !important }
.sp-search:focus-within{ box-shadow:0 0 0 3px rgba(14,165,233,.14) }
.sp-sico{ display:inline-block; transition:transform .3s cubic-bezier(.3,1.6,.5,1), color .2s }
.sp-search:focus-within .sp-sico{ transform:rotate(-12deg) scale(1.15); color:var(--accent) !important }

/* New Run: light sweep + play nudge */
.sp-newrun{ position:relative; overflow:hidden }
.sp-newrun::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:55%; pointer-events:none;
  background:linear-gradient(105deg, transparent, rgba(255,255,255,.38), transparent); transform:translateX(-160%);
  animation:sp-sheen 4.5s ease-in-out infinite }
.sp-newrun:hover::after{ animation-duration:1.3s }
.sp-newrun:active{ transform:scale(.97) !important }
.sp-play{ display:inline-block; transition:transform .25s cubic-bezier(.3,1.6,.5,1) }
.sp-newrun:hover .sp-play{ transform:translateX(2px) scale(1.15) }

/* run columns */
.sp-runcol{ position:relative }
.sp-runcol.is-active::after{ content:''; position:absolute; left:-3px; top:0; bottom:0; width:3px; pointer-events:none;
  background:linear-gradient(180deg,#38bdf8,#818cf8); box-shadow:0 0 10px rgba(56,189,248,.7) }
.sp-runcol.is-active .sp-runbadge{ background:linear-gradient(135deg,#38bdf8,#6366f1) !important; box-shadow:0 2px 8px rgba(99,102,241,.4) }
.sp-rbar{ position:relative; transform-origin:left center; animation:sp-grow .9s cubic-bezier(.22,1,.36,1) backwards }
.sp-rbar::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:45%; pointer-events:none;
  background:linear-gradient(90deg, transparent, rgba(255,255,255,.55), transparent); transform:translateX(-120%);
  animation:sp-sweep 5s ease-in-out 1.2s infinite }
.sp-addrun{ transition:transform .35s cubic-bezier(.3,1.6,.5,1), background .14s, box-shadow .2s !important }
.sp-addrun:hover{ transform:rotate(90deg) scale(1.06); box-shadow:0 0 14px rgba(34,197,94,.4) }

/* rows */
.sp-row{ position:relative }
.sp-row:not(.is-heading)::after{ content:''; position:absolute; inset:0; pointer-events:none; opacity:0; transition:opacity .15s;
  background:linear-gradient(90deg, rgba(14,165,233,.07), rgba(14,165,233,.02) 60%, transparent) }
.sp-row:not(.is-heading):hover::after{ opacity:1 }
.sp-row.is-heading::before, .sp-row.is-active::before{ content:''; position:absolute; left:-3px; top:0; bottom:0; width:3px; pointer-events:none;
  background:linear-gradient(180deg,#38bdf8,#818cf8) }
.sp-row.is-active::before{ box-shadow:0 0 10px rgba(56,189,248,.6) }
.sp-num{ transition:color .15s }
.sp-row:hover .sp-num, .sp-row.is-active .sp-num{ color:var(--accent) !important }
.sp-fico{ transition:transform .25s cubic-bezier(.3,1.6,.5,1) }
.sp-row:hover .sp-fico{ transform:scale(1.12) }
.sp-detail{ transition:color .15s, transform .25s cubic-bezier(.3,1.6,.5,1) !important }
.sp-detail:hover{ transform:scale(1.2) }
.sp-htitle{
  background:linear-gradient(90deg, var(--accent-hover), #818cf8);
  -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent;
}

/* result marks: soft tinted chip, pops in when set or changed */
.sp-st{
  display:inline-flex; align-items:center; justify-content:center; width:28px; height:28px; border-radius:9px;
  font-size:15px !important;
  background:color-mix(in srgb, currentColor 13%, transparent);
  box-shadow:inset 0 0 0 1px color-mix(in srgb, currentColor 30%, transparent);
}
.sp-st-pop{ animation:sp-pop .4s cubic-bezier(.3,1.6,.5,1) backwards }

.sp-addrow{ transition:background .2s }
.sp-addrow:focus-within{ background:linear-gradient(90deg, rgba(14,165,233,.07), transparent 70%) }

/* run panel */
.sp-panel{ animation:sp-slide .35s cubic-bezier(.22,1,.36,1) backwards }
.sp-phead{ position:relative }
.sp-phead::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:40%; pointer-events:none;
  background:linear-gradient(105deg, transparent, rgba(255,255,255,.16), transparent); transform:translateX(-130%);
  animation:sp-sweep 7s ease-in-out 2s infinite }
.sp-ldot{ display:inline-block; animation:sp-blink 1.6s ease-in-out infinite }
.sp-current{ animation:sp-rise .3s cubic-bezier(.22,1,.36,1) }
.sp-big{ position:relative; overflow:hidden }
.sp-big::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:50%; pointer-events:none;
  background:linear-gradient(105deg, transparent, rgba(255,255,255,.3), transparent); transform:translateX(-160%);
  animation:sp-sheen 5s ease-in-out infinite }
.sp-big:hover::after{ animation-duration:1.2s }
.sp-big:active, .sp-small:active{ transform:scale(.96) !important }

html.qf-light .sp-row:not(.is-heading)::after{ background:linear-gradient(90deg, rgba(14,165,233,.08), rgba(14,165,233,.02) 60%, transparent) }

@keyframes sp-topflow{ to{ background-position:200% 0 } }
@keyframes sp-sweep{ 0%,60%{ transform:translateX(-130%) } 90%,100%{ transform:translateX(330%) } }
@keyframes sp-sheen{ 0%,60%{ transform:translateX(-160%) } 85%,100%{ transform:translateX(260%) } }
@keyframes sp-ping{ 0%{ transform:scale(1); opacity:.9 } 75%,100%{ transform:scale(2.6); opacity:0 } }
@keyframes sp-bump{ 0%{ transform:scale(.6); opacity:.3 } 100%{ transform:scale(1); opacity:1 } }
@keyframes sp-pop{ 0%{ transform:scale(.4); opacity:0 } 100%{ transform:scale(1); opacity:1 } }
@keyframes sp-drop{ from{ opacity:0; transform:translateY(-4px) scale(.97) } }
@keyframes sp-bounce{ 0%,100%{ transform:translateY(0) } 50%{ transform:translateY(2px) } }
@keyframes sp-grow{ from{ transform:scaleX(0) } }
@keyframes sp-slide{ from{ opacity:0; transform:translateX(18px) } }
@keyframes sp-bgflow{ 0%,100%{ background-position:0% 50% } 50%{ background-position:100% 50% } }
@keyframes sp-blink{ 0%,100%{ opacity:1; transform:scale(1) } 50%{ opacity:.45; transform:scale(.8) } }
@keyframes sp-rise{ from{ opacity:0; transform:translateY(6px) } }
@media (prefers-reduced-motion: reduce){
  .sp-root, .sp-root *, .sp-root *::before, .sp-root *::after{ animation:none !important }
}
`

// Extra polish for the right-hand run panel (styling only)
const SP_PANEL_CSS = `
.sp-pclose{ transition:transform .3s cubic-bezier(.3,1.6,.5,1), background .13s, border-color .13s !important }
.sp-pclose:hover{ transform:rotate(90deg) }
.sp-ppill{ transition:transform .2s cubic-bezier(.3,1.6,.5,1), box-shadow .2s; box-shadow:inset 0 0 0 1px rgba(255,255,255,.12) }
.sp-ppill:hover{ transform:translateY(-1px); box-shadow:inset 0 0 0 1px rgba(255,255,255,.3), 0 3px 10px rgba(2,6,23,.25) }
.sp-pbar{ position:relative; transform-origin:left center; animation:sp-grow .9s cubic-bezier(.22,1,.36,1) backwards }
.sp-pbar::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:40%; pointer-events:none;
  background:linear-gradient(90deg, transparent, rgba(255,255,255,.65), transparent); transform:translateX(-130%);
  animation:sp-sweep 4.5s ease-in-out 1s infinite }
.sp-pbar.is-full{ box-shadow:0 0 10px rgba(74,222,128,.55) }

.sp-tbtn{ position:relative; overflow:hidden }
.sp-tbtn:not(.is-on):hover{ color:var(--text-primary) !important; background:var(--bg-hover) !important }
.sp-tbtn.is-on{ animation:sp-tog .35s cubic-bezier(.3,1.6,.5,1) }
.sp-tbtn.is-on::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:45%; pointer-events:none;
  background:linear-gradient(105deg, transparent, rgba(255,255,255,.3), transparent); transform:translateX(-160%);
  animation:sp-sheen 5s ease-in-out 1s infinite }
.sp-tcheck{ display:inline-block; transition:transform .3s cubic-bezier(.3,1.6,.5,1) }
.sp-tbtn:hover .sp-tcheck{ transform:scale(1.3) rotate(-8deg) }

.sp-empty{ position:relative; flex-direction:column; gap:8px }
.sp-empty::after{ content:''; position:absolute; inset:-1px; border-radius:10px; border:1px dashed rgba(14,165,233,.55); pointer-events:none;
  animation:sp-breathe 3.2s ease-in-out infinite }
.sp-eico{ color:var(--accent); opacity:.75; animation:sp-tap 2.4s ease-in-out infinite }

.sp-plabel::before{ content:''; display:inline-block; width:5px; height:5px; border-radius:50%; margin-right:6px; vertical-align:1px;
  background:linear-gradient(135deg,#38bdf8,#818cf8); transition:transform .25s, box-shadow .25s }
.sp-plabel{ transition:color .2s }
.sp-pfield:focus-within .sp-plabel{ color:var(--accent) !important }
.sp-pfield:focus-within .sp-plabel::before{ transform:scale(1.4); box-shadow:0 0 8px rgba(56,189,248,.8) }
.sp-pinput{ transition:border-color .13s, box-shadow .2s, background .2s !important }
.sp-pinput:focus{ box-shadow:0 0 0 3px rgba(14,165,233,.14) }

.sp-xico{ display:inline-block; transition:transform .3s cubic-bezier(.3,1.6,.5,1) }
.sp-clear:hover .sp-xico{ transform:rotate(90deg) }
.sp-clear:active{ transform:scale(.97) }
.sp-parr{ display:inline-block; transition:transform .25s cubic-bezier(.3,1.6,.5,1) }
.sp-nav-prev:hover .sp-parr{ transform:translateX(-3px) }
.sp-nav-next:hover .sp-parr{ transform:translateX(3px) }
.sp-nav:hover{ box-shadow:0 4px 12px rgba(14,165,233,.12) }
.sp-nav:active{ transform:scale(.97) }

.sp-ccard{ transition:transform .2s cubic-bezier(.3,1.6,.5,1), border-color .2s, box-shadow .2s; animation:sp-rise .35s cubic-bezier(.22,1,.36,1) backwards }
.sp-ccard:nth-child(2){ animation-delay:.06s } .sp-ccard:nth-child(3){ animation-delay:.12s }
.sp-ccard:hover{ transform:translateY(-1px); border-color:rgba(14,165,233,.35) !important; box-shadow:0 6px 18px rgba(14,165,233,.1) }
.sp-cbtn{ position:relative; overflow:hidden }
.sp-cbtn.is-accent::after{ content:''; position:absolute; top:0; bottom:0; left:0; width:50%; pointer-events:none;
  background:linear-gradient(105deg, transparent, rgba(255,255,255,.32), transparent); transform:translateX(-160%);
  animation:sp-sheen 4.5s ease-in-out infinite }
.sp-cbtn:active{ transform:scale(.97) }

@keyframes sp-tog{ 0%{ transform:scale(.94) } 100%{ transform:scale(1) } }
@keyframes sp-breathe{ 0%,100%{ opacity:0 } 50%{ opacity:1 } }
@keyframes sp-tap{ 0%,100%{ transform:translate(0,0) } 40%{ transform:translate(-2px,-3px) } 55%{ transform:translate(0,0) scale(.9) } 65%{ transform:scale(1) } }
`

// Result mark in a run cell. It decides once, when it appears, whether to "pop":
// only for a result set/changed after the script has loaded, so opening a big
// script doesn't start hundreds of animations at the same moment.
let spMarksReadyAt = Infinity
const StatusMark = memo(function StatusMark({ status, icon, color, animate }: { status: TestStatus; icon: string; color: string; animate: boolean }) {
  const [pop] = useState(animate)
  return <span className={`sp-st sp-st-${status}${pop ? ' sp-st-pop' : ''}`} style={{ fontSize: 18, color, fontWeight: 700, lineHeight: 1 }}>{icon}</span>
})

// ── RowItem ──────────────────────────────────────────────────────────────────
// Memoized row component — when activeRowId changes, only the 2 affected rows
// re-render (old active + new active). All other 998 rows skip entirely.
type RowItemProps = {
  row: TestRow
  idx: number
  runs: TestRun[]
  isActiveRow: boolean
  isSelected: boolean
  isDragging: boolean
  isDragOver: boolean
  activeRunId: string | null
  resultsMap: Record<string, Record<string, TestResult>>
  editingRowId: string | null
  editTitle: string
  detailRowId: string | null
  onContextMenu: (e: React.MouseEvent, rowId: string) => void
  onRowSelect: (e: React.MouseEvent, rowId: string) => void
  onRowDragStart: (e: React.MouseEvent, rowId: string) => void
  onCellClick: (runId: string, rowId: string) => void
  onOpenDetail: (rowId: string) => void
  onStartEditing: (rowId: string, title: string) => void
  onEditTitleChange: (v: string) => void
  onEditSave: (rowId: string, title: string, advance?: boolean) => void
  onEditInsertAbove: (rowId: string, title: string) => void
  onEditCancel: () => void
  onMenuIcon: (e: React.MouseEvent, rowId: string) => void
}

const RowItem = memo(function RowItem({ row, idx, runs, isActiveRow, isSelected, isDragging, isDragOver, activeRunId, resultsMap, editingRowId, editTitle, detailRowId, onContextMenu, onRowSelect, onRowDragStart, onCellClick, onOpenDetail, onStartEditing, onEditTitleChange, onEditSave, onEditInsertAbove, onEditCancel, onMenuIcon }: RowItemProps) {
  const isHeading = row.type === 'heading'
  const num = String(idx + 1).padStart(4, '0')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const isEditing = editingRowId === row.id
  const isDetailOpen = detailRowId === row.id
  // Visual only: lets result marks know whether this row was already on screen
  const rowMountedRef = useRef(false)
  useEffect(() => { rowMountedRef.current = true }, [])

  return (
    <div
      data-row-id={row.id}
      className={`sp-row${isHeading ? ' is-heading' : ''}${isActiveRow || isSelected ? ' is-active' : ''}`}
      onContextMenu={e => onContextMenu(e, row.id)}
      onMouseDown={e => onRowDragStart(e, row.id)}
      onClick={e => {
        e.stopPropagation()
        // Modifier clicks drive multi-selection (headings included).
        if (e.shiftKey || e.ctrlKey || e.metaKey) { onRowSelect(e, row.id); return }
        // Plain click on a heading selects it as a single paste target.
        if (isHeading) { onRowSelect(e, row.id); return }
        if (activeRunId) onCellClick(activeRunId, row.id)
        else onRowSelect(e, row.id)
      }}
      style={{
        display: 'flex', alignItems: 'center',
        borderBottom: '1px solid var(--border)',
        minHeight: isHeading ? 44 : 40,
        width: '100%',
        cursor: isHeading ? 'default' : 'pointer',
        userSelect: 'none', WebkitUserSelect: 'none',
        background: isDragOver
          ? 'rgba(14,165,233,0.16)'
          : isSelected
          ? 'linear-gradient(90deg, rgba(14,165,233,0.16) 0%, rgba(14,165,233,0.07) 100%)'
          : isHeading ? 'var(--bg-base-alt)'
          : isActiveRow ? 'rgba(14,165,233,0.10)' : 'transparent',
        borderLeft: isSelected ? '3px solid var(--accent)'
          : isHeading ? '3px solid var(--text-muted)'
          : isActiveRow ? '3px solid var(--accent)' : '3px solid transparent',
        boxShadow: isDragOver ? 'inset 0 0 0 2px var(--accent)' : isSelected ? 'inset 0 0 0 1px rgba(14,165,233,0.28)' : 'none',
        opacity: isDragging ? 0.4 : 1,
        transition: 'background 0.12s ease, opacity 0.12s ease',
      }}
      >

      {/* Row number — flush left, no spacer */}
      <div className="sp-num" style={{ width: 40, padding: '0 6px 0 8px', fontSize: 11.5, color: 'var(--text-dim)', fontFamily: 'monospace', flexShrink: 0, textAlign: 'right' }}>
        {num}
      </div>

      {/* Test case icon — left click opens menu */}
      <div style={{ width: 26, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {!isHeading && (
          <div
            data-no-drag
            onClick={e => onMenuIcon(e, row.id)}
            style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 3, borderRadius: 4 }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg-depth)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
          >
            <FileText className="sp-fico" size={14} color="var(--text-secondary)" strokeWidth={1.5} />
          </div>
        )}
      </div>

      {/* Title + detail trigger */}
      <div style={{ flex: 1, padding: '8px 14px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
        {isEditing ? (
          <input autoFocus value={editTitle}
            onChange={e => onEditTitleChange(e.target.value)}
            onBlur={() => { onEditSave(row.id, editTitle.trim(), false) }}
            onKeyDown={e => {
              if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); onEditInsertAbove(row.id, editTitle.trim()); return }
              if (e.key === 'Enter') { e.preventDefault(); onEditSave(row.id, editTitle.trim(), true) }
              if (e.key === 'Escape') { onEditCancel() }
            }}
            style={{ flex: 1, background: 'transparent', border: 'none', borderBottom: '2px solid var(--accent)', outline: 'none', fontSize: 14, color: 'var(--text-primary)', padding: '2px 0' }} />
        ) : (
          <>
            <span
              onDoubleClick={() => onStartEditing(row.id, row.title)}
              style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
              <span className={isHeading && row.title ? 'sp-htitle' : undefined} style={{
                fontSize: isHeading ? 15 : 14,
                fontWeight: isHeading ? 700 : 400,
                color: isHeading ? 'var(--accent-hover)' : 'var(--text-body)',
                lineHeight: 1.55,
                letterSpacing: isHeading ? '0.04em' : 'normal',
                textTransform: isHeading ? 'uppercase' : 'none',
                wordBreak: 'break-word',
                overflowWrap: 'anywhere',
                whiteSpace: 'normal',
              }}>
                {row.title
                  ? (isHeading ? row.title : (row.number ? `${row.number}: ${row.title}` : row.title))
                  : <span style={{ color: 'var(--text-dim)', fontStyle: 'italic' }}>Double-click to edit</span>}
              </span>
            </span>
            {!isHeading && (
              <button className="sp-detail"
                onClick={e => { e.stopPropagation(); onOpenDetail(row.id) }}
                title="Test case details (D)"
                style={{
                  background: 'none', border: 'none', cursor: 'pointer',
                  fontSize: 16, lineHeight: 1, padding: '2px 6px', borderRadius: 4, flexShrink: 0,
                  color: isDetailOpen ? 'var(--accent)' : 'var(--text-secondary)',
                  transition: 'color 0.15s',
                }}
                onMouseEnter={e => { if (!isDetailOpen) e.currentTarget.style.color = 'var(--text-primary)' }}
                onMouseLeave={e => { if (!isDetailOpen) e.currentTarget.style.color = 'var(--text-secondary)' }}>
                ≡
              </button>
            )}
          </>
        )}
      </div>

      {/* Result cells per run */}
      {runs.map(run => {
        if (isHeading) {
          return <div key={run.id} style={{ width: 136, alignSelf: 'stretch', borderLeft: '1px solid var(--border-subtle)', flexShrink: 0, background: 'var(--bg-base-alt)' }} />
        }
        const res = resultsMap[run.id]?.[row.id]
        const st = res?.status && res.status !== 'not_run' ? STATUS_ICONS[res.status] : null
        const isCellActive = activeRunId === run.id && isActiveRow
        return (
          <div key={run.id}
            onClick={e => { e.stopPropagation(); onCellClick(run.id, row.id) }}
            style={{
              width: 136, alignSelf: 'stretch', display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderLeft: '1px solid var(--border-subtle)',
              cursor: 'pointer', flexShrink: 0,
              background: isCellActive ? 'var(--accent-muted)' : activeRunId === run.id ? 'var(--accent-subtle)' : 'transparent',
            }}
            onMouseEnter={e => { if (!isCellActive) e.currentTarget.style.background = 'var(--border-mid)' }}
            onMouseLeave={e => { if (!isCellActive) e.currentTarget.style.background = isCellActive ? 'var(--accent-muted)' : activeRunId === run.id ? 'var(--accent-subtle)' : 'transparent' }}>
            {st && <StatusMark key={res!.status} status={res!.status} icon={st.icon} color={st.color} animate={rowMountedRef.current && performance.now() > spMarksReadyAt} />}
          </div>
        )
      })}

      {/* Spacer for + column */}
      <div style={{ width: 52, flexShrink: 0 }} />
    </div>
  )
})

export default function ScriptPage() {
  const { id, planId, scriptId } = useParams<{ id: string; planId: string; scriptId: string }>()
  const router = useRouter()

  // Auto-close sidebar when entering a script (more room for test cases),
  // and reopen it on leave. User can manually toggle it back open while in the script.
  const { close: closeSidebar, openSidebar } = useSidebar()
  const sidebarFnsRef = useRef({ closeSidebar, openSidebar })
  sidebarFnsRef.current = { closeSidebar, openSidebar }
  useEffect(() => {
    // Defer the auto-close two frames so the (heavy) script content paints first —
    // otherwise the collapse animation competes with the initial render and janks.
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => sidebarFnsRef.current.closeSidebar()) })
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); sidebarFnsRef.current.openSidebar() }
  }, []) // mount/unmount only — manual toggles inside the script are respected

  const [script, setScript] = useState<Script | null>(null)
  const [rows, setRows] = useState<TestRow[]>(() => peekCache<TestRow[]>(`rows:${scriptId}`) ?? [])
  const [runs, setRuns] = useState<TestRun[]>(() => peekCache<TestRun[]>(`runs:${scriptId}`) ?? [])
  const [resultsMap, setResultsMap] = useState<Record<string, Record<string, TestResult>>>(() => {
    // Initialize resultsMap from cache — eliminates blank flash on back-navigation
    const cachedRuns = peekCache<TestRun[]>(`runs:${scriptId}`) ?? []
    const map: Record<string, Record<string, TestResult>> = {}
    for (const run of cachedRuns) {
      const cachedResults = peekCache<TestResult[]>(`results:${run.id}`)
      if (cachedResults) {
        map[run.id] = {}
        cachedResults.forEach(r => { map[run.id][r.rowId] = r })
      }
    }
    return map
  })

  // Deletion notice — shown when another user deletes this script or plan
  const [deletedNotice, setDeletedNotice] = useState<string | null>(null)

  // Panel state
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [activeRowId, setActiveRowId] = useState<string | null>(null)
  const [panelVisible, setPanelVisible] = useState(true)   // can hide/show without losing active run
  // Uncontrolled refs for comment/bugId — typing does NOT cause any React re-render (zero lag)
  const panelCommentRef = useRef<HTMLTextAreaElement>(null)
  const panelBugIdRef = useRef<HTMLInputElement>(null)
  const setPanelComment = (v: string) => { if (panelCommentRef.current) panelCommentRef.current.value = v }
  const setPanelBugId   = (v: string) => { if (panelBugIdRef.current)   panelBugIdRef.current.value   = v }
  const getPanelComment = () => panelCommentRef.current?.value ?? ''
  const getPanelBugId   = () => panelBugIdRef.current?.value   ?? ''

  // Detail panel state — detail content is managed INSIDE <DetailPanel> to prevent row re-renders on typing
  const [detailRowId, setDetailRowId] = useState<string | null>(null)

  // Stats state — initialized from cache so first render shows real data
  const [topStats, setTopStats] = useState<Stats | null>(() => {
    const cachedRows = peekCache<TestRow[]>(`rows:${scriptId}`) ?? []
    const caseRowsCached = cachedRows.filter(r => r.type === 'case')
    const cachedRuns = peekCache<TestRun[]>(`runs:${scriptId}`) ?? []
    if (cachedRuns.length === 0 || caseRowsCached.length === 0) return null
    return null // topStats needs activeRunId which isn't known yet
  })
  const [allRunsStats, setAllRunsStats] = useState<Stats | null>(() => {
    const cachedRows = peekCache<TestRow[]>(`rows:${scriptId}`) ?? []
    const caseRowsCached = cachedRows.filter(r => r.type === 'case')
    const cachedRuns = peekCache<TestRun[]>(`runs:${scriptId}`) ?? []
    if (cachedRuns.length === 0 || caseRowsCached.length === 0) return null
    const cachedMap: Record<string, TestResult[]> = {}
    for (const run of cachedRuns) {
      cachedMap[run.id] = peekCache<TestResult[]>(`results:${run.id}`) ?? []
    }
    if (cachedRuns.every(run => !peekCache(`results:${run.id}`))) return null
    return computeCombinedStats(caseRowsCached, cachedRuns, cachedMap)
  })
  // Per-run stats — lets us update allRunsStats in O(1) using applyStatusChange instead of O(runs×rows)
  const [perRunStats, setPerRunStats] = useState<Record<string, Stats>>({})

  // Add run modal
  const [addingRun, setAddingRun] = useState(false)
  const [runTester, setRunTester] = useState('')
  const [runBuild, setRunBuild] = useState('')

  // Row editing
  const [editingRowId, setEditingRowId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; rowId: string } | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  // ── Multi-select + copy/paste clipboard ──────────────────────────────────────
  type ClipItem = { type: 'case' | 'heading'; number: string; title: string; detail?: TestCaseDetail }
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set())
  const [lastSelectedRowId, setLastSelectedRowId] = useState<string | null>(null)
  const [clipboard, setClipboard] = useState<ClipItem[]>([])
  const [editMenuOpen, setEditMenuOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  // Visual only: result marks start popping once this script's results have loaded
  useEffect(() => { spMarksReadyAt = Infinity }, [scriptId])
  useEffect(() => {
    if (spMarksReadyAt === Infinity && Object.keys(resultsMap).length > 0) spMarksReadyAt = performance.now() + 600
  }, [resultsMap])
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null)
  const [dragOverRowId, setDragOverRowId] = useState<string | null>(null)
  const selectedRowIdsRef = useRef(selectedRowIds)
  selectedRowIdsRef.current = selectedRowIds
  const lastSelectedRowIdRef = useRef(lastSelectedRowId)
  lastSelectedRowIdRef.current = lastSelectedRowId
  const clipboardRef = useRef(clipboard)
  clipboardRef.current = clipboard

  // ── Cross-script clipboard — pick up rows copied in another script / tab ──
  useEffect(() => {
    let alive = true
    readSharedClipboard().then(items => {
      if (alive && items.length > 0 && clipboardRef.current.length === 0) setClipboard(items)
    })
    const unsubscribe = subscribeSharedClipboard(items => { if (alive) setClipboard(items) })
    return () => { alive = false; unsubscribe() }
  }, [])

  const addInputRef = useRef<HTMLInputElement>(null)
  const runHeaderRef = useRef<HTMLDivElement>(null)
  const rowMenuRef = useRef<HTMLDivElement>(null)
  const rowsScrollRef = useRef<HTMLDivElement>(null)
  // True while a paste is being persisted — pauses the background poll so it can't
  // reload a momentarily-inconsistent row order (new rows inserted, sort_orders not yet normalized).
  const pastingRef = useRef(false)
  const detailCacheRef = useRef<Record<string, TestCaseDetail>>({})
  // Stable refs so callbacks don't need to be recreated on every render
  const resultsMapRef = useRef(resultsMap)
  resultsMapRef.current = resultsMap
  const detailRowIdRef = useRef(detailRowId)
  detailRowIdRef.current = detailRowId
  // Refs for surgical stats updates from Realtime
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const runsRef = useRef(runs)
  runsRef.current = runs
  const perRunStatsRef = useRef(perRunStats)
  perRunStatsRef.current = perRunStats
  const allRunsStatsRef = useRef(allRunsStats)
  allRunsStatsRef.current = allRunsStats
  const topStatsRef = useRef(topStats)
  topStatsRef.current = topStats
  // Track run IDs being deleted so polling can't flash them back before DB confirms
  const deletingRunIdsRef = useRef<Set<string>>(new Set())
  // Same for rows — a poll landing mid-delete must not re-add rows the DB hasn't dropped yet
  const deletingRowIdsRef = useRef<Set<string>>(new Set())

  // ── Undo (Ctrl/Cmd+Z) — snapshot the rows before each structural/content change ──
  type UndoEntry = { rows: TestRow[]; details: Record<string, TestCaseDetail>; label: string }
  const undoStackRef = useRef<UndoEntry[]>([])
  const [undoToast, setUndoToast] = useState<string | null>(null)
  const undoToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showUndoToast = useCallback((msg: string) => {
    setUndoToast(msg)
    if (undoToastTimerRef.current) clearTimeout(undoToastTimerRef.current)
    undoToastTimerRef.current = setTimeout(() => setUndoToast(null), 1800)
  }, [])
  const pushUndo = useCallback((label: string) => {
    undoStackRef.current.push({
      rows: rowsRef.current.map(r => ({ ...r })),
      details: { ...detailCacheRef.current },
      label,
    })
    if (undoStackRef.current.length > 60) undoStackRef.current.shift()
  }, [])

  // reload() — two modes:
  //   skipResults=false (default): full reload including results (initial load, explicit refreshes)
  //   skipResults=true: reload rows/runs only, recompute stats from current resultsMap in memory —
  //     used by polling and Realtime row events so resultsMap is NEVER wiped mid-session
  const reload = useCallback(async (currentActiveRunId?: string | null, skipResults = false) => {
    const [allScripts, rwsRaw, rns] = await Promise.all([getScripts(planId), getRows(scriptId), getTestRuns(planId, scriptId)])
    // Drop rows mid-deletion so a poll landing before the DB confirms can't flash them back.
    const rws = deletingRowIdsRef.current.size ? rwsRaw.filter(r => !deletingRowIdsRef.current.has(r.id)) : rwsRaw
    setScript(allScripts.find(s => s.id === scriptId) || null)
    // Only replace rows array if it ACTUALLY differs — prevents flash when the
    // 5-second poll fires and nothing has changed.
    setRows(prev => {
      if (prev.length === rws.length) {
        let identical = true
        for (let i = 0; i < prev.length; i++) {
          const a = prev[i], b = rws[i]
          if (a.id !== b.id || a.title !== b.title || a.number !== b.number
              || a.type !== b.type || a.order !== b.order) { identical = false; break }
        }
        if (identical) return prev
      }
      return rws
    })
    setRuns(prev => {
      // Filter out any runs currently being deleted so polling can't flash them back
      const filtered = rns.filter(r => !deletingRunIdsRef.current.has(r.id))
      if (prev.length === filtered.length) {
        let identical = true
        for (let i = 0; i < prev.length; i++) {
          const a = prev[i], b = filtered[i]
          if (a.id !== b.id || a.tester !== b.tester || a.build !== b.build
              || a.status !== b.status || a.number !== b.number) { identical = false; break }
        }
        if (identical) return prev
      }
      return filtered
    })

    const runStillExists = currentActiveRunId ? rns.some(r => r.id === currentActiveRunId) : false
    if (currentActiveRunId && !runStillExists) {
      setActiveRunId(null)
      setActiveRowId(null)
    }
    const aRunId = (currentActiveRunId && runStillExists) ? currentActiveRunId : null
    const caseRowsLoaded = rws.filter(r => r.type === 'case')

    if (skipResults) {
      // Recompute stats from the in-memory resultsMap — no DB fetch, no flash
      const currentMap = resultsMapRef.current
      if (rns.length > 0) {
        const prs: Record<string, Stats> = {}
        rns.forEach(run => { prs[run.id] = computeStats(caseRowsLoaded, Object.values(currentMap[run.id] || {})) })
        setPerRunStats(prs)
        setAllRunsStats(combinedStats(caseRowsLoaded, rns, currentMap))
        if (aRunId) setTopStats(computeStats(caseRowsLoaded, Object.values(currentMap[aRunId] || {})))
        else setTopStats(null)
      } else {
        setPerRunStats({}); setAllRunsStats(null); setTopStats(null)
      }
      return
    }

    // Full results fetch — only on initial load or explicit full reload
    const map: Record<string, Record<string, TestResult>> = {}
    if (rns.length > 0) {
      const allResults = await Promise.all(rns.map(r => getResults(r.id)))
      rns.forEach((run, i) => {
        map[run.id] = {}
        allResults[i].forEach(r => { map[run.id][r.rowId] = r })
      })
    }
    setResultsMap(map)
    if (aRunId && map[aRunId] !== undefined) {
      setTopStats(computeStats(caseRowsLoaded, Object.values(map[aRunId])))
    } else if (aRunId) {
      setTopStats(computeStats(caseRowsLoaded, []))
    } else {
      setTopStats(null)
    }
    if (rns.length > 0) {
      const prs: Record<string, Stats> = {}
      rns.forEach(run => { prs[run.id] = computeStats(caseRowsLoaded, Object.values(map[run.id] || {})) })
      setPerRunStats(prs)
      setAllRunsStats(combinedStats(caseRowsLoaded, rns, map))
    } else {
      setPerRunStats({})
      setAllRunsStats(null)
    }
  }, [scriptId, planId])

  useEffect(() => { reload(null) }, [reload])

  useEffect(() => {
    const handler = () => { reload(activeRunId) }
    window.addEventListener('qaflow:change', handler)
    return () => window.removeEventListener('qaflow:change', handler)
  }, [reload, activeRunId])

  // Supabase Realtime — sync changes from other team members
  useEffect(() => {
    const channel = supabase
      .channel(`script-${scriptId}`)
      // Rows — SURGICAL: patch one row at a time, never a full reload. This is
      // critical because a) every saveRow we issue locally echoes back as a
      // realtime event, and b) a full reload replaces the rows array, which
      // would flash all just-spawned blanks out then back in. Optimistic state
      // is already correct; we only merge the DB version when it differs.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rows',
        filter: `script_id=eq.${scriptId}` },
        ({ eventType, new: newRow, old: oldRow }: { eventType: string; new: Record<string,unknown>; old: Record<string,unknown> }) => {
          // During a paste/undo, our optimistic state is authoritative — ignore all row
          // echoes (including stale ones from the action being undone) so nothing flashes.
          if (pastingRef.current) return
          if (eventType === 'DELETE') {
            const r = oldRow as { id: string }
            if (!r.id) return
            setRows(prev => prev.filter(x => x.id !== r.id))
            return
          }
          const r = newRow as { id: string; script_id: string; type: 'case'|'heading'; number: string; title: string; order: number }
          if (!r.id) return
          // Ignore late INSERT/UPDATE echoes for a row we're actively deleting (e.g. the
          // original "add" echo arriving after an undo removed the row) — otherwise it
          // would briefly re-appear before our delete echo lands.
          if (deletingRowIdsRef.current.has(r.id)) return
          const incoming: TestRow = {
            id: r.id, scriptId: r.script_id, type: r.type,
            number: r.number ?? '', title: r.title ?? '', order: r.order ?? 0,
          }
          setRows(prev => {
            const idx = prev.findIndex(x => x.id === incoming.id)
            if (idx >= 0) {
              // Existing row — patch in place only if something actually changed
              const cur = prev[idx]
              if (cur.title === incoming.title && cur.number === incoming.number
                  && cur.type === incoming.type && cur.order === incoming.order) return prev
              const next = prev.slice()
              next[idx] = { ...cur, ...incoming }
              return next
            }
            // New row from another user — append; resort by order to keep layout right
            const next = [...prev, incoming]
            next.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            return next
          })
        })
      // Results — SURGICAL update: patch exactly the one cell that changed, zero reload, zero flash
      .on('postgres_changes', { event: '*', schema: 'public', table: 'results' },
        ({ eventType, new: newRow, old: oldRow }: { eventType: string; new: Record<string,unknown>; old: Record<string,unknown> }) => {
          if (eventType === 'DELETE') {
            const r = oldRow as { run_id: string; row_id: string }
            if (!r.run_id || !r.row_id) return
            setResultsMap(prev => {
              const runMap = { ...(prev[r.run_id] ?? {}) }
              delete runMap[r.row_id]
              return { ...prev, [r.run_id]: runMap }
            })
            return
          }
          const r = newRow as { id: string; run_id: string; row_id: string; status: TestStatus; comment: string; bug_id: string }
          if (!r.run_id || !r.row_id) return
          // Get old status before patching (for stats delta)
          const prevStatus = resultsMapRef.current[r.run_id]?.[r.row_id]?.status
          const newStatus = r.status
          // Patch exactly one cell — build the patched map explicitly so the combined
          // recompute below sees the new value (resultsMapRef updates on next render)
          const patchedMap = {
            ...resultsMapRef.current,
            [r.run_id]: {
              ...(resultsMapRef.current[r.run_id] ?? {}),
              [r.row_id]: { id: r.id, runId: r.run_id, rowId: r.row_id, status: newStatus, comment: r.comment ?? '', bugId: r.bug_id ?? '' },
            },
          }
          setResultsMap(patchedMap)
          // Update stats — only if this is a case row and status actually changed
          const isCaseRow = rowsRef.current.find(row => row.id === r.row_id)?.type === 'case'
          if (!isCaseRow || prevStatus === newStatus) return
          if (r.run_id === activeRunIdRef.current && topStatsRef.current) {
            setTopStats(applyStatusChange(topStatsRef.current, prevStatus, newStatus))
          }
          const oldRunSt = perRunStatsRef.current[r.run_id]
          if (oldRunSt) {
            setPerRunStats(prev => ({ ...prev, [r.run_id]: applyStatusChange(oldRunSt, prevStatus, newStatus) }))
          }
          // Combined (union) overall stats — each case counts once across runs
          const caseRowsNow = rowsRef.current.filter(row => row.type === 'case')
          setAllRunsStats(combinedStats(caseRowsNow, runsRef.current, patchedMap))
        })
      // Run deleted — full reload needed to clear activeRunId if it was deleted
      // Filter by script_id client-side since Realtime only supports single-column filters
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'runs',
        filter: `plan_id=eq.${planId}` }, ({ old: r }) => {
        const deletedScriptId = (r as { script_id?: string }).script_id
        if (deletedScriptId && deletedScriptId !== scriptId) return // ignore runs from other scripts
        reload(activeRunIdRef.current)
      })
      // THIS script deleted by another user → show notice + redirect to plan page
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'scripts',
        filter: `id=eq.${scriptId}` }, () => {
        setDeletedNotice('This script was deleted by another team member.')
        setTimeout(() => router.replace(`/projects/${id}/plan/${planId}`), 2500)
      })
      // Parent plan deleted by another user → redirect to project
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'plans',
        filter: `id=eq.${planId}` }, () => {
        setDeletedNotice('This test plan was deleted by another team member.')
        setTimeout(() => router.replace(`/projects/${id}`), 2500)
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [scriptId, planId, activeRunId, reload, id, router])

  // Polling + visibility-based refresh — guarantees structural changes (new rows,
  // new runs) from other team members appear within a few seconds.
  // Results are intentionally excluded — Realtime handles them surgically so
  // polling never wipes or replaces resultsMap.
  const runsRefForPoll = useRef<TestRun[]>([])
  useEffect(() => { runsRefForPoll.current = runs }, [runs])

  const forceReload = useCallback(async () => {
    // Only invalidate rows/runs cache — never invalidate results cache.
    // resultsMap is kept alive in memory and updated surgically via Realtime.
    invalidateCache(`rows:${scriptId}`, `runs:${scriptId}`, `runs:${planId}`, `scripts:${planId}`)
    // skipResults=true: reload rows+runs structure but never touch resultsMap
    await reload(activeRunIdRef.current, true)
  }, [scriptId, planId, reload])

  // Track editing state in a ref so the polling loop can skip refresh while
  // the user is mid-edit (otherwise the polling reload replaces the rows array
  // and visually flashes the just-spawned blanks).
  const editingRowIdRef = useRef<string | null>(null)
  useEffect(() => { editingRowIdRef.current = editingRowId }, [editingRowId])

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && !editingRowIdRef.current && !pastingRef.current) forceReload()
    }, 5000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !editingRowIdRef.current && !pastingRef.current) forceReload()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onVisibility)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onVisibility)
    }
  }, [forceReload])

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      const inRowMenu = target.closest('[data-rowmenu]')
      const inEditMenu = target.closest('[data-editmenu]')
      if (!inRowMenu) setRowMenu(null)
      if (!inEditMenu) setEditMenuOpen(false)
      // Clicks inside either menu must NOT clear the selection — menu actions
      // (Delete N rows, Copy, Paste) depend on it. The menus are portalled to
      // document.body, so they fall outside [data-script-content].
      if (inRowMenu || inEditMenu) return
      // Deselect active row when clicking outside the script content area
      if (!target.closest('[data-script-content]')) { setActiveRowId(null); setSelectedRowIds(new Set()) }
      // Clear the multi-selection when clicking empty space — but NOT inside the run
      // panel (its status buttons act on the selection) or on a test row.
      else if (!target.closest('[data-row-id]') && !target.closest('[data-run-panel]')) {
        setSelectedRowIds(new Set())
      }
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  // Auto-scroll the editing row into view whenever it changes — covers
  // Shift+Enter spawning a blank past the bottom of the viewport, and the
  // chained Enter advancing through pre-spawned blanks.
  useEffect(() => {
    if (!editingRowId) return
    // RAF so the DOM has the new row painted before we measure.
    const id = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-row-id="${editingRowId}"]`) as HTMLElement | null
      if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(id)
  }, [editingRowId])

  // Global Enter on a selected row: Enter → insert blank BELOW, Shift+Enter → ABOVE.
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !activeRowId || editingRowId) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      e.preventDefault()
      if (e.shiftKey) insertBlankRowAbove(activeRowId)
      else insertBlankRowBelow(activeRowId)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [activeRowId, editingRowId])


  // Keep the row context menu fully on-screen — flip it above the cursor when
  // there isn't enough room below, and pull it in from the right/bottom edges.
  useLayoutEffect(() => {
    if (!rowMenu) return
    const el = rowMenuRef.current
    if (!el) return
    const pad = 8
    const w = el.offsetWidth
    const h = el.offsetHeight
    let left = rowMenu.x
    let top = rowMenu.y
    if (left + w + pad > window.innerWidth) left = Math.max(pad, window.innerWidth - w - pad)
    if (top + h + pad > window.innerHeight) {
      top = rowMenu.y - h >= pad ? rowMenu.y - h : Math.max(pad, window.innerHeight - h - pad)
    }
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [rowMenu, clipboard.length])

  const caseRows = useMemo(() => rows.filter(r => r.type === 'case'), [rows])

  const startEditingRow = (rowId: string, title: string) => {
    setEditingRowId(rowId)
    setEditTitle(title)
    setActiveRowId(rowId)
  }

  const insertBlankRowAbove = (rowId: string) => {
    pushUndo('insert row')
    const newId = generateId()
    const idx = rows.findIndex(r => r.id === rowId)
    const newRow: TestRow = { id: newId, scriptId, order: idx, type: 'case', number: '', title: '' }
    setRows(prev => { const c = [...prev]; c.splice(idx < 0 ? 0 : idx, 0, newRow); return c })
    startEditingRow(newId, '')
    insertRowBefore(scriptId, rowId, 'case', newId).catch(console.error)
  }

  const insertBlankRowBelow = (rowId: string) => {
    pushUndo('insert row')
    const list = rowsRef.current
    const idx = list.findIndex(r => r.id === rowId)
    const insertAt = idx < 0 ? list.length : idx + 1
    const after = list[insertAt]   // the row currently below the target (gets pushed down)
    const newId = generateId()
    const newRow: TestRow = { id: newId, scriptId, order: insertAt, type: 'case', number: '', title: '' }
    setRows(prev => { const c = [...prev]; c.splice(insertAt, 0, newRow); return c })
    startEditingRow(newId, '')
    if (after) insertRowBefore(scriptId, after.id, 'case', newId).catch(console.error)
    else saveRow(scriptId, '', '', 'case', { id: newId, order: insertAt }).catch(console.error)
  }

  // ── Add row ──
  const handleAddRow = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()

    // ── Shift+Enter: save current text (if any), spawn ONE blank at the bottom,
    // and immediately enter edit mode on it. The cursor lands directly in the
    // new blank so the user can keep typing without ever losing focus. To
    // create another blank below, they press Enter (with text) which saves +
    // spawns the next blank automatically (see handleEditSaveCb).
    if (e.shiftKey) {
      pushUndo('add row')
      const currentRows = rowsRef.current
      let baseLen = currentRows.length
      const title = newTitle.trim()
      if (title) {
        const savedId = generateId()
        const order = baseLen
        setRows(prev => [...prev, { id: savedId, scriptId, order, type: 'case', number: '', title }])
        saveRow(scriptId, title, '', 'case', { id: savedId, order }).catch(console.error)
        baseLen += 1
        setNewTitle('')
      }
      const blankId = generateId()
      const blankOrder = baseLen
      setRows(prev => [...prev, { id: blankId, scriptId, order: blankOrder, type: 'case', number: '', title: '' }])
      saveRow(scriptId, '', '', 'case', { id: blankId, order: blankOrder }).catch(console.error)
      // Drop the cursor directly into the new blank (also moves the highlight).
      startEditingRow(blankId, '')
      return
    }

    // ── Enter on empty input: jump into the first blank row in edit mode ──
    if (!newTitle.trim()) {
      const firstBlank = rowsRef.current.find(r => r.type === 'case' && !r.title.trim())
      if (firstBlank) startEditingRow(firstBlank.id, '')
      return
    }

    // ── Enter with text: save normally (existing behavior) ──
    pushUndo('add row')
    const title = newTitle.trim()
    const newId = generateId()
    const order = rows.length
    setNewTitle('')
    setRows(prev => [...prev, { id: newId, scriptId, order, type: 'case', number: '', title }])
    setTimeout(() => addInputRef.current?.focus(), 30)
    saveRow(scriptId, title, '', 'case', { id: newId, order }).catch(console.error)
  }

  // ── Add run ──
  const handleAddRun = (e: React.FormEvent) => {
    e.preventDefault()
    const tester = runTester.trim() || 'anyone'
    setRunTester(''); setAddingRun(false)
    const now = new Date()
    const newId = generateId()
    const number = runs.length + 1
    const date = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    const time = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
    const newRun: TestRun = { id: newId, planId, scriptId, number, tester, date, time, build: '', status: 'in_progress' }
    const caseCount = rows.filter(r => r.type === 'case').length
    setRuns(prev => [...prev, newRun])
    setResultsMap(prev => ({ ...prev, [newId]: {} }))
    setActiveRunId(newId)
    setPanelVisible(true)
    setTopStats({ pass:0, fail:0, blocked:0, query:0, exclude:0, done:0, total:caseCount, pct:0 })
    // Combined semantics: a new run over the same cases doesn't change the overall total
    setAllRunsStats(prev => prev ?? { pass:0, fail:0, blocked:0, query:0, exclude:0, done:0, total:caseCount, pct:0 })
    const first = rows.find(r => r.type === 'case')
    if (first) { setActiveRowId(first.id); setPanelComment(''); setPanelBugId('') }
    saveTestRun(planId, scriptId, tester, '', { id: newId, number, date, time }).catch(console.error)
  }

  // ── Click run column header → select it + open panel on first untested case ──
  const handleSelectRun = (runId: string) => {
    if (activeRunId === runId) {
      // same run clicked — toggle panel visibility instead of deselecting
      setPanelVisible(v => !v)
      return
    }
    setActiveRunId(runId)
    setPanelVisible(true)
    // find first not-run case
    const first = caseRows.find(r => {
      const res = resultsMap[runId]?.[r.id]
      return !res || res.status === 'not_run'
    }) || caseRows[0]
    if (first) {
      setActiveRowId(first.id)
      setLastSelectedRowId(first.id)   // keep the shift-select anchor in sync
      const res = resultsMap[runId]?.[first.id]
      setPanelComment(res?.comment || '')
      setPanelBugId(res?.bugId || '')
    }
  }

  // ── Click a cell in the grid ──
  // Now synchronous — DetailPanel handles its own detail fetching when detailRowId changes
  // Stable — uses refs so deps array is empty and callback never changes
  const activeRunIdRef = useRef(activeRunId)
  activeRunIdRef.current = activeRunId
  const activeRowIdRef = useRef(activeRowId)
  activeRowIdRef.current = activeRowId

  const handleCellClick = useCallback((runId: string, rowId: string) => {
    // A plain cell click is single-target marking — drop any multi-selection so the
    // panel status buttons act on this one row, not a stale bulk selection.
    setSelectedRowIds(prev => prev.size ? new Set() : prev)
    // Make this the shift-select anchor, so a later Shift+click ranges from HERE
    // (not from a stale earlier anchor near the top).
    setLastSelectedRowId(rowId)
    // Skip all state updates if clicking the already-active row in the same run
    if (activeRunIdRef.current === runId && activeRowIdRef.current === rowId) return
    if (activeRunIdRef.current !== runId) setActiveRunId(runId)
    setActiveRowId(rowId)
    const res = resultsMapRef.current[runId]?.[rowId]
    setPanelComment(res?.comment || '')
    setPanelBugId(res?.bugId || '')
    if (detailRowIdRef.current) setDetailRowId(rowId)
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  // ── Panel: set status + auto-advance ──
  const handlePanelStatus = (status: TestStatus) => {
    if (!activeRunId || !activeRowId) return
    const runId = activeRunId

    // ── Bulk: if 2+ case rows are selected, apply the status to all of them ──
    const selectedCaseIds = caseRows.filter(r => selectedRowIds.has(r.id)).map(r => r.id)
    if (selectedCaseIds.length > 1) {
      const updatedRunMap = { ...(resultsMap[runId] || {}) }
      selectedCaseIds.forEach(id => {
        const ex = updatedRunMap[id]
        updatedRunMap[id] = { id: ex?.id || '', runId, rowId: id, status, comment: ex?.comment || '', bugId: ex?.bugId || '' }
      })
      const updatedMap = { ...resultsMap, [runId]: updatedRunMap }
      setResultsMap(updatedMap)
      // Recompute stats from scratch (cheap, one button click)
      const runStats = computeStats(caseRows, Object.values(updatedRunMap))
      setTopStats(runStats)
      setPerRunStats(prev => ({ ...prev, [runId]: runStats }))
      setAllRunsStats(combinedStats(caseRows, runs, updatedMap))
      // Persist each (preserving any existing comment/bug per row)
      selectedCaseIds.forEach(id => {
        const ex = resultsMap[runId]?.[id]
        setResult(runId, id, status, ex?.comment || '', ex?.bugId || '').catch(console.error)
      })
      return
    }

    const rowId = activeRowId
    const comment = getPanelComment()
    const bugId = getPanelBugId()
    const prevStatus = resultsMap[runId]?.[rowId]?.status

    // Build the updated map for local stats computation
    const updatedMap = {
      ...resultsMap,
      [runId]: { ...resultsMap[runId], [rowId]: { id: resultsMap[runId]?.[rowId]?.id || '', runId, rowId, status, comment, bugId } },
    }

    // 1. Optimistic result update — instant
    setResultsMap(updatedMap)

    // 2. Optimistic topStats update — instant, computed locally
    if (topStats) setTopStats(applyStatusChange(topStats, prevStatus, status))

    // 3. Per-run stats keep the O(1) delta; overall stats use the combined (union)
    // recompute so a case marked in any run counts exactly once across runs.
    const oldRunSt = perRunStats[runId]
    if (oldRunSt) {
      setPerRunStats(prev => ({ ...prev, [runId]: applyStatusChange(oldRunSt, prevStatus, status) }))
    }
    setAllRunsStats(combinedStats(caseRows, runs, updatedMap))

    // 4. Advance to next case — instant
    const idx = caseRows.findIndex(r => r.id === rowId)
    const next = caseRows[idx + 1]
    if (next) {
      setActiveRowId(next.id)
      setLastSelectedRowId(next.id)   // keep the shift-select anchor in sync
      const res = resultsMap[runId]?.[next.id]
      setPanelComment(res?.comment || '')
      setPanelBugId(res?.bugId || '')
      // DetailPanel auto-fetches when detailRowId changes
      if (detailRowId) setDetailRowId(next.id)
      // Prefetch the row after next so DetailPanel gets it from cache
      const afterNext = caseRows[idx + 2]
      if (afterNext && !detailCacheRef.current[afterNext.id]) {
        getDetail(afterNext.id).then(d => { detailCacheRef.current[afterNext.id] = d }).catch(console.error)
      }
    }

    // 5. Persist in background — UI never waits
    setResult(runId, rowId, status, comment, bugId).catch(console.error)
  }

  const handlePanelNav = (dir: 'prev' | 'next') => {
    if (!activeRunId || !activeRowId) return
    const idx = caseRows.findIndex(r => r.id === activeRowId)
    const next = dir === 'next' ? caseRows[idx + 1] : caseRows[idx - 1]
    if (!next) return
    setActiveRowId(next.id)
    setLastSelectedRowId(next.id)   // keep the shift-select anchor in sync
    const res = resultsMap[activeRunId]?.[next.id]
    setPanelComment(res?.comment || '')
    setPanelBugId(res?.bugId || '')
    // DetailPanel auto-fetches when detailRowId changes
    if (detailRowId) setDetailRowId(next.id)
  }

  const savePanelNote = () => {
    if (!activeRunId || !activeRowId) return
    const existing = resultsMap[activeRunId]?.[activeRowId]
    if (!existing) return
    setResultsMap(prev => ({
      ...prev,
      [activeRunId]: { ...prev[activeRunId], [activeRowId]: { ...existing, comment: getPanelComment(), bugId: getPanelBugId() } },
    }))
    setResult(activeRunId, activeRowId, existing.status, getPanelComment(), getPanelBugId()).catch(console.error)
  }

  // ── Detail panel — open/close only; content managed inside <DetailPanel> ──
  const openDetail = (rowId: string) => {
    setDetailRowId(prev => prev === rowId ? null : rowId)
  }
  // Closing: just clear detailRowId. DetailPanel's cleanup effect flushes any pending save.
  const closeDetail = () => setDetailRowId(null)

  // D key shortcut — opens detail for the active row (or closes it)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'd' || e.key === 'D') {
        const rowId = activeRowId || rows.find(r => r.type === 'case')?.id
        if (rowId) openDetail(rowId)
      }
      if (e.key === 'Escape') { if (detailRowId) closeDetail(); else setPanelVisible(false) }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [activeRowId, detailRowId, rows])

  // ── Row right-click menu ──
  const handleRowCtx = (e: React.MouseEvent, rowId: string) => {
    e.preventDefault(); e.stopPropagation()
    const x = Math.min(e.clientX, window.innerWidth  - 200 - 8)
    const y = Math.min(e.clientY, window.innerHeight - 200 - 8)
    setRowMenu({ x, y, rowId })
  }

  // Targets the whole multi-selection when the acted-on row is part of it, else just that row.
  const selectionTargets = (rowId: string) => {
    const sel = selectedRowIdsRef.current
    return sel.size > 1 && sel.has(rowId) ? Array.from(sel) : [rowId]
  }
  const makeHeading = (rowId: string) => {
    pushUndo('make heading')
    const ids = new Set(selectionTargets(rowId))
    setRows(prev => prev.map(r => ids.has(r.id) ? { ...r, type: 'heading' as const, number: '' } : r))
    setRowMenu(null)
    ids.forEach(id => updateRow(scriptId, id, { type: 'heading', number: '' }).catch(console.error))
  }
  const makeCase = (rowId: string) => {
    pushUndo('make test case')
    const ids = new Set(selectionTargets(rowId))
    setRows(prev => prev.map(r => ids.has(r.id) ? { ...r, type: 'case' as const } : r))
    setRowMenu(null)
    ids.forEach(id => updateRow(scriptId, id, { type: 'case' }).catch(console.error))
  }

  // Shared delete — optimistic remove, undo snapshot, poll guard, persist + renormalize.
  const deleteRowsByIds = useCallback((ids: string[]) => {
    if (ids.length === 0) return
    const idSet = new Set(ids)
    const updatedRows = rowsRef.current.filter(r => !idSet.has(r.id))
    pushUndo(`delete ${ids.length} row${ids.length > 1 ? 's' : ''}`)
    ids.forEach(id => deletingRowIdsRef.current.add(id))
    setRows(updatedRows)
    setSelectedRowIds(new Set())
    if (activeRowIdRef.current && idSet.has(activeRowIdRef.current)) setActiveRowId(null)
    setRowMenu(null)
    Promise.all(ids.map(id => deleteRow(scriptId, id)))
      .then(() => reorderRows(scriptId, updatedRows))
      .catch(console.error)
      .finally(() => ids.forEach(id => deletingRowIdsRef.current.delete(id)))
  }, [scriptId, pushUndo])

  // ── Drag-to-reorder rows — SWAP the dragged row with the drop target, with
  // auto-scroll when the cursor nears the top/bottom edge of the list. ──
  const startRowDrag = useCallback((e: React.MouseEvent, rowId: string) => {
    if (e.button !== 0) return
    const tgt = e.target as HTMLElement
    if (tgt.closest('input, button, textarea, [data-no-drag]')) return
    if (editingRowIdRef.current) return   // don't drag while editing a title
    const startX = e.clientX, startY = e.clientY
    let dragging = false
    let lastOver: string | null = null
    let lastX = e.clientX, lastY = e.clientY
    let scrollRAF = 0
    document.documentElement.classList.add('cursor-grabbing')

    const updateOver = () => {
      const el = document.elementFromPoint(lastX, lastY) as HTMLElement | null
      const overEl = el?.closest('[data-row-id]') as HTMLElement | null
      const overId = overEl?.getAttribute('data-row-id') ?? null
      if (overId !== lastOver) {
        lastOver = overId
        setDragOverRowId(overId && overId !== rowId ? overId : null)
      }
    }

    // Continuous auto-scroll while hovering near an edge of the scroll container
    const autoScroll = () => {
      const sc = rowsScrollRef.current
      if (dragging && sc) {
        const rect = sc.getBoundingClientRect()
        const edge = 64, maxSpeed = 20
        let scrolled = false
        if (lastY < rect.top + edge) {
          sc.scrollTop -= Math.ceil(maxSpeed * Math.min(1, (rect.top + edge - lastY) / edge)); scrolled = true
        } else if (lastY > rect.bottom - edge) {
          sc.scrollTop += Math.ceil(maxSpeed * Math.min(1, (lastY - (rect.bottom - edge)) / edge)); scrolled = true
        }
        if (scrolled) updateOver()   // content moved under a static cursor — refresh target
      }
      scrollRAF = requestAnimationFrame(autoScroll)
    }
    scrollRAF = requestAnimationFrame(autoScroll)

    const onMove = (m: MouseEvent) => {
      lastX = m.clientX; lastY = m.clientY
      if (!dragging) {
        if (Math.abs(m.clientX - startX) < 5 && Math.abs(m.clientY - startY) < 5) return
        dragging = true
        setDraggingRowId(rowId)
      }
      updateOver()
    }
    const onUp = () => {
      cancelAnimationFrame(scrollRAF)
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.documentElement.classList.remove('cursor-grabbing')
      if (dragging && lastOver && lastOver !== rowId) {
        const list = rowsRef.current
        const from = list.findIndex(r => r.id === rowId)
        const to = list.findIndex(r => r.id === lastOver)
        if (from >= 0 && to >= 0) {
          pushUndo('reorder rows')
          // SWAP: exchange the two rows' positions (others stay put)
          const next = [...list]
          ;[next[from], next[to]] = [next[to], next[from]]
          const renumbered = next.map((r, i) => ({ ...r, order: i }))
          setRows(renumbered)
          // Pause the poll + ignore echoes while sort_orders are written
          pastingRef.current = true
          reorderRows(scriptId, renumbered)
            .catch(console.error)
            .finally(() => setTimeout(() => { pastingRef.current = false }, 350))
        }
      }
      // Suppress the click that follows a real drag so it doesn't select/mark
      if (dragging) {
        const blockClick = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault() }
        document.addEventListener('click', blockClick, { capture: true, once: true })
      }
      setDraggingRowId(null); setDragOverRowId(null)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [scriptId, pushUndo])

  // ── Search ───────────────────────────────────────────────────────────────────
  const caseRowsRef = useRef(caseRows)
  caseRowsRef.current = caseRows

  const filteredRows = useMemo(() => {
    if (!searchQuery.trim()) return rows
    const q = searchQuery.toLowerCase()
    return rows.filter(r => r.title.toLowerCase().includes(q) || r.number.toLowerCase().includes(q))
  }, [rows, searchQuery])

  // ── Stable RowItem callbacks — never recreated, safe for React.memo ──────────
  // Multi-select: plain click selects one, ctrl/cmd toggles, shift extends a range.
  const handleRowSelect = useCallback((e: React.MouseEvent, rowId: string) => {
    const list = rowsRef.current
    const row = list.find(r => r.id === rowId)
    if (!row) return
    if (e.shiftKey && lastSelectedRowIdRef.current) {
      const a = list.findIndex(r => r.id === lastSelectedRowIdRef.current)
      const b = list.findIndex(r => r.id === rowId)
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a]
        const range = list.slice(lo, hi + 1).map(r => r.id)
        setSelectedRowIds(new Set(range))
      }
      setActiveRowId(rowId)
    } else if (e.ctrlKey || e.metaKey) {
      setSelectedRowIds(prev => {
        const next = new Set(prev)
        if (next.has(rowId)) next.delete(rowId); else next.add(rowId)
        return next
      })
      setLastSelectedRowId(rowId)
      setActiveRowId(rowId)
    } else {
      setSelectedRowIds(new Set([rowId]))
      setLastSelectedRowId(rowId)
      setActiveRowId(rowId)
    }
  }, [])

  // ── Copy selected case rows (with their details) into the clipboard ──────────
  const copySelection = useCallback(async () => {
    const ids = selectedRowIdsRef.current
    if (ids.size === 0) return
    const ordered = rowsRef.current.filter(r => ids.has(r.id))
    if (ordered.length === 0) return
    // Clear the active selection — the copy is captured, no need to keep the rows highlighted.
    setSelectedRowIds(new Set())
    const items: ClipItem[] = await Promise.all(ordered.map(async r => {
      let detail: TestCaseDetail | undefined = detailCacheRef.current[r.id]
      if (!detail) {
        detail = await getDetail(r.id).catch(() => undefined)
        if (detail) detailCacheRef.current[r.id] = detail
      }
      return { type: r.type, number: r.number, title: r.title, detail }
    }))
    setClipboard(items)
    writeSharedClipboard(items) // make the copy available in other scripts too
  }, [])

  // ── Paste copied rows after/before a target row, renumber, persist ───────────
  const pasteRows = useCallback((targetRowId: string, position: 'after' | 'before') => {
    const items = clipboardRef.current
    if (items.length === 0) return
    const list = rowsRef.current
    const idx = list.findIndex(r => r.id === targetRowId)
    if (idx < 0) return
    pushUndo(`paste ${items.length} case${items.length > 1 ? 's' : ''}`)
    const insertAt = position === 'after' ? idx + 1 : idx
    const newRows: TestRow[] = items.map(c => ({
      id: generateId(), scriptId, order: 0, type: c.type, number: c.number, title: c.title,
    }))
    const merged = [...list.slice(0, insertAt), ...newRows, ...list.slice(insertAt)]
    const renumbered = merged.map((r, i) => ({ ...r, order: i }))

    // Optimistic update + select the freshly pasted block
    setRows(renumbered)
    setSelectedRowIds(new Set(newRows.map(r => r.id)))
    setLastSelectedRowId(newRows[newRows.length - 1].id)
    setActiveRowId(newRows[newRows.length - 1].id)
    setClipboard([])   // consume the clipboard so the Paste options disappear
    clearSharedClipboard() // …in every script, not just this one
    setEditMenuOpen(false)
    setRowMenu(null)

    // Persist: insert the new rows, normalize every sort_order, then copy details.
    pastingRef.current = true
    ;(async () => {
      try {
        await Promise.all(newRows.map(r => saveRow(scriptId, r.title, r.number, r.type, { id: r.id, order: r.order })))
        await reorderRows(scriptId, renumbered)
        await Promise.all(newRows.map((r, i) => {
          const d = items[i].detail
          if (!d || (!d.preConditions && !d.steps && !d.expected && !d.actual && !d.notes)) return Promise.resolve()
          detailCacheRef.current[r.id] = d
          return saveDetail(r.id, d)
        }))
      } catch (err) { console.error('pasteRows:', err) }
      finally { pastingRef.current = false }
    })()
  }, [scriptId, pushUndo])

  // ── Insert AI-generated one-line test cases (end / after / before the selected row) ──
  // Same insert + persist flow as pasteRows, but never touches the clipboard.
  const insertAiCases = useCallback((titles: string[], position: AiInsertPosition) => {
    if (titles.length === 0) return
    const list = rowsRef.current
    const target = activeRowIdRef.current
    const idx = target ? list.findIndex(r => r.id === target) : -1
    const insertAt = position === 'end' || idx < 0 ? list.length : position === 'after' ? idx + 1 : idx
    pushUndo(`add ${titles.length} AI case${titles.length > 1 ? 's' : ''}`)
    const newRows: TestRow[] = titles.map(t => ({
      id: generateId(), scriptId, order: 0, type: 'case', number: '', title: t,
    }))
    const merged = [...list.slice(0, insertAt), ...newRows, ...list.slice(insertAt)]
    const renumbered = merged.map((r, i) => ({ ...r, order: i }))

    setRows(renumbered)
    setSelectedRowIds(new Set(newRows.map(r => r.id)))
    setLastSelectedRowId(newRows[newRows.length - 1].id)
    setActiveRowId(newRows[newRows.length - 1].id)

    pastingRef.current = true
    ;(async () => {
      try {
        await Promise.all(newRows.map(r => saveRow(scriptId, r.title, r.number, r.type, { id: r.id, order: r.order })))
        await reorderRows(scriptId, renumbered)
      } catch (err) { console.error('insertAiCases:', err) }
      finally { pastingRef.current = false }
    })()
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-row-id="${newRows[0].id}"]`) as HTMLElement | null
      if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }, [scriptId, pushUndo])

  // Undo — restore the most recent snapshot and reconcile the DB (re-insert deleted
  // rows with their details, drop added rows, revert edits, fix ordering).
  const applyUndo = useCallback(() => {
    const entry = undoStackRef.current.pop()
    if (!entry) { showUndoToast('Nothing to undo'); return }
    const target = entry.rows
    const current = rowsRef.current
    const targetIds = new Set(target.map(r => r.id))
    const curById = new Map(current.map(r => [r.id, r]))

    const toDelete = current.filter(r => !targetIds.has(r.id))
    const toInsert = target.filter(r => !curById.has(r.id))
    const toUpdate = target.filter(r => {
      const c = curById.get(r.id)
      return c && (c.title !== r.title || c.number !== r.number || c.type !== r.type)
    })

    // Optimistic restore
    setRows(target.map((r, i) => ({ ...r, order: i })))
    setSelectedRowIds(new Set())
    setEditingRowId(null)
    if (activeRowIdRef.current && !targetIds.has(activeRowIdRef.current)) setActiveRowId(null)
    showUndoToast(`Undo: ${entry.label}`)

    // Persist — pause poll + guard deletes during the inconsistent window
    pastingRef.current = true
    toDelete.forEach(r => deletingRowIdsRef.current.add(r.id))
    ;(async () => {
      try {
        await Promise.all(toDelete.map(r => deleteRow(scriptId, r.id)))
        await Promise.all(toInsert.map(r => saveRow(scriptId, r.title, r.number, r.type, { id: r.id, order: r.order })))
        await Promise.all(toUpdate.map(r => updateRow(scriptId, r.id, { title: r.title, number: r.number, type: r.type })))
        await reorderRows(scriptId, target)
        // Restore details for re-inserted rows (best-effort from the snapshot's cache)
        await Promise.all(toInsert.map(r => {
          const d = entry.details[r.id]
          if (!d || (!d.preConditions && !d.steps && !d.expected && !d.actual && !d.notes)) return Promise.resolve()
          detailCacheRef.current[r.id] = d
          return saveDetail(r.id, d)
        }))
      } catch (err) { console.error('undo:', err) }
      finally {
        // Hold the echo guard briefly so a stale echo from the undone action that
        // arrives just after our writes settle can't flash the old state back.
        setTimeout(() => {
          pastingRef.current = false
          toDelete.forEach(r => deletingRowIdsRef.current.delete(r.id))
        }, 450)
      }
    })()
  }, [scriptId, showUndoToast])

  // Ctrl/Cmd+C copy selection, Ctrl/Cmd+V paste after, Shift+Ctrl/Cmd+V paste before.
  // All ignored while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        applyUndo()
        return
      }
      if (key === 'a') {
        // Select all test cases (skip headings)
        const caseIds = rowsRef.current.filter(r => r.type === 'case').map(r => r.id)
        if (caseIds.length === 0) return
        e.preventDefault()
        setSelectedRowIds(new Set(caseIds))
        setLastSelectedRowId(caseIds[caseIds.length - 1])
        return
      }
      if (key === 'c') {
        if (selectedRowIdsRef.current.size === 0) return
        const sel = window.getSelection?.()
        if (sel && sel.toString()) return // don't hijack a real text copy
        e.preventDefault()
        copySelection()
      } else if (key === 'v') {
        if (clipboardRef.current.length === 0) return
        const target = activeRowIdRef.current
        if (!target || !rowsRef.current.some(r => r.id === target)) return
        e.preventDefault()
        pasteRows(target, e.shiftKey ? 'before' : 'after')
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [copySelection, pasteRows, applyUndo])

  // Delete key — remove the selected rows (ignored while typing or editing a row).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete') return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (editingRowIdRef.current) return
      const ids = Array.from(selectedRowIdsRef.current)
      if (ids.length === 0) return
      e.preventDefault()
      deleteRowsByIds(ids)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [deleteRowsByIds])
  const openDetailCb = useCallback((rowId: string) => {
    setDetailRowId(prev => prev === rowId ? null : rowId)
  }, [])
  const startEditingRowCb = useCallback((rowId: string, title: string) => {
    setEditingRowId(rowId); setEditTitle(title)
  }, [])
  const handleEditCancelCb = useCallback(() => setEditingRowId(null), [])
  const handleEditSaveCb = useCallback((rowId: string, title: string, advance: boolean = false) => {
    if (title) {
      const cur = rowsRef.current.find(r => r.id === rowId)
      if (cur && cur.title !== title) pushUndo('edit text')
      setRows(prev => prev.map(r => r.id === rowId ? { ...r, title } : r))
      updateRow(scriptId, rowId, { title }).catch(console.error)
    }
    if (advance) {
      // Find next blank row BELOW the saved one — jump cursor straight into it.
      // Uses rowsRef so we see the latest list (rows state may not have flushed yet).
      const list = rowsRef.current
      const idx = list.findIndex(r => r.id === rowId)
      const nextBlank = idx >= 0
        ? list.slice(idx + 1).find(r => r.type === 'case' && !r.title.trim())
        : undefined
      if (nextBlank) {
        // Reflect the just-saved title in the working list so the next iteration
        // doesn't see this row as blank again.
        if (title) {
          for (let i = 0; i < list.length; i++) {
            if (list[i].id === rowId) { list[i] = { ...list[i], title }; break }
          }
        }
        setEditingRowId(nextBlank.id)
        setEditTitle('')
        setActiveRowId(nextBlank.id)
        return
      }
      // No blank below → insert a fresh row right below and keep editing, so holding
      // Enter inserts test cases continuously at the current position.
      if (title) {
        for (let i = 0; i < list.length; i++) {
          if (list[i].id === rowId) { list[i] = { ...list[i], title }; break }
        }
      }
      insertBlankRowBelow(rowId)
      return
    }
    setEditingRowId(null)
  }, [scriptId])  // eslint-disable-line react-hooks/exhaustive-deps
  const handleEditInsertAboveCb = useCallback((rowId: string, title: string) => {
    if (title) {
      setRows(prev => prev.map(r => r.id === rowId ? { ...r, title } : r))
      updateRow(scriptId, rowId, { title }).catch(console.error)
    }
    insertBlankRowAbove(rowId)
  }, [scriptId, insertBlankRowAbove])  // eslint-disable-line react-hooks/exhaustive-deps
  const handleRowCtxCb = useCallback((e: React.MouseEvent, rowId: string) => {
    e.preventDefault(); e.stopPropagation()
    setRowMenu({ x: e.clientX, y: e.clientY, rowId })
  }, [])
  const handleMenuIconCb = useCallback((e: React.MouseEvent, rowId: string) => {
    e.stopPropagation()
    setRowMenu({ x: e.clientX, y: e.clientY, rowId })
  }, [])


  const activeRow = useMemo(() => rows.find(r => r.id === activeRowId), [rows, activeRowId])
  const activeResult = activeRunId && activeRowId ? resultsMap[activeRunId]?.[activeRowId] : undefined
  const panelOpen = !!activeRunId && panelVisible
  const activeRun = useMemo(() => runs.find(r => r.id === activeRunId) ?? null, [runs, activeRunId])
  const runIsCompleted = activeRun?.status === 'completed'
  // Pre-compute per-run stats once per render — used by both header and PDF
  const runHeaderStatsMap = useMemo(() => {
    const m: Record<string, Stats> = {}
    for (const run of runs) {
      m[run.id] = computeStats(caseRows, Object.values(resultsMap[run.id] || {}))
    }
    return m
  }, [runs, caseRows, resultsMap])

  const markRunCompleted = () => {
    if (!activeRunId) return
    setRuns(prev => prev.map(r => r.id === activeRunId ? { ...r, status: 'completed' as const } : r))
    updateTestRun(planId, activeRunId, { status: 'completed' }).catch(console.error)
  }
  const markRunInProgress = () => {
    if (!activeRunId) return
    setRuns(prev => prev.map(r => r.id === activeRunId ? { ...r, status: 'in_progress' as const } : r))
    updateTestRun(planId, activeRunId, { status: 'in_progress' }).catch(console.error)
  }

  // jsPDF only supports Latin-1. Map common Unicode symbols to ASCII equivalents.
  const sanitizeForPDF = (text: string): string => {
    let s = text
    s = s.replace(/[\u2018\u2019\u02bc]/g, "'")           // smart single quotes
    s = s.replace(/[\u201c\u201d\u00ab\u00bb\u201e]/g, '"') // smart double quotes
    s = s.replace(/[\u2013\u2014\u2015]/g, '-')           // en/em dash
    s = s.replace(/[\u2212\ufe63\uff0d]/g, '-')           // minus sign variants
    s = s.replace(/[\u00a0\u202f\u2009\u2003]/g, ' ')   // special spaces
    s = s.replace(/\u2026/g, '...')                         // ellipsis
    s = s.replace(/[\u2022\u00b7\u25cf\u25e6\u25aa\u25b8\u25ba]/g, '-') // bullets
    s = s.replace(/[\u2192\u21d2\u27a4\u279c\u27a1]/g, '->')  // right arrows
    s = s.replace(/[\u2190\u21d0]/g, '<-')                // left arrows
    s = s.replace(/[\u00d7\u2715\u2717]/g, 'x')          // cross/multiply
    s = s.replace(/\u00f7/g, '/')                          // division
    s = s.replace(/[\u2265\u2a7e]/g, '>=')               // >=
    s = s.replace(/[\u2264\u2a7d]/g, '<=')               // <=
    s = s.replace(/\u2260/g, '!=')                        // !=
    s = s.replace(/[\u2713\u2714\u2611]/g, 'OK')        // checkmarks
    s = s.replace(/[\u2717\u2718\u2612]/g, 'FAIL')      // x-marks
    s = s.replace(/[\u2122\u00ae\u00a9]/g, '')          // TM/R/C symbols
    s = s.replace(/[^\x00-\xFF]/g, '?')                  // anything else outside Latin-1
    return s
  }

  const generatePDF = async () => {
    if (runs.length === 0) return
    const { default: jsPDF } = await import('jspdf')
    const doc = new jsPDF({ unit: 'pt', format: 'a4' })

    // Try to embed the Pacifico script font (public/fonts/pacifico.ttf) so the
    // "Testra" wordmark in the report matches the app brand. Falls back silently.
    let scriptFont: string | null = null
    try {
      const res = await fetch('/fonts/Pacifico-Regular.ttf')
      if (res.ok) {
        const bytes = new Uint8Array(await res.arrayBuffer())
        let bin = ''
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
        doc.addFileToVFS('Pacifico.ttf', btoa(bin))
        doc.addFont('Pacifico.ttf', 'Pacifico', 'normal')
        scriptFont = 'Pacifico'
      }
    } catch { /* font missing — keep the bold fallback */ }

    const pageW = doc.internal.pageSize.getWidth()
    const pageH = doc.internal.pageSize.getHeight()
    const margin = 40
    let y = margin

    const sCol: Record<string, [number, number, number]> = {
      pass:    [22, 163, 74],
      fail:    [220, 38, 38],
      blocked: [217, 119, 6],
      query:   [59, 130, 246],
      exclude: [100, 116, 139],
      not_run: [180, 180, 190],
    }
    const sLabel: Record<string, string> = {
      pass: 'PASS', fail: 'FAIL', blocked: 'BLOCKED',
      query: 'QUERY', exclude: 'EXCL', not_run: '-',
    }

    const tW = pageW - margin * 2 // usable table width

    const addFooter = (pageNum: number, total: number) => {
      doc.setDrawColor(200, 205, 212)
      doc.line(margin, pageH - 30, pageW - margin, pageH - 30)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7)
      doc.setTextColor(140, 145, 155)
      doc.text(`Testra  -  ${safeScriptName}`, margin, pageH - 18)
      doc.text(`Page ${pageNum} of ${total}`, pageW - margin, pageH - 18, { align: 'right' })
    }

    // ── HEADER — clean white with blue brand accent ──
    // Top brand accent bar
    doc.setFillColor(14, 165, 233)
    doc.rect(0, 0, pageW, 5, 'F')
    // White header area
    doc.setFillColor(255, 255, 255)
    doc.rect(0, 5, pageW, 70, 'F')
    // Bottom border
    doc.setDrawColor(225, 228, 234)
    doc.line(0, 75, pageW, 75)

    // Brand wordmark — Pacifico script if embedded, else bold Helvetica
    if (scriptFont) { doc.setFont(scriptFont, 'normal'); doc.setFontSize(30) }
    else { doc.setFont('helvetica', 'bold'); doc.setFontSize(24) }
    doc.setTextColor(14, 165, 233)
    const brandBaseline = scriptFont ? 40 : 36
    doc.text('Testra', margin, brandBaseline)
    const brandW = doc.getTextWidth('Testra')

    // Refined "TEST REPORT" label — thin divider + uppercase, letter-spaced
    const labelX = margin + brandW + 16
    doc.setDrawColor(205, 212, 222)
    doc.setLineWidth(1)
    doc.line(labelX, 19, labelX, 37)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10.5)
    doc.setTextColor(120, 130, 148)
    doc.text('TEST REPORT', labelX + 13, 32, { charSpace: 1.7 })

    // Meta line
    doc.setFontSize(9)
    doc.setTextColor(130, 138, 150)
    const safeScriptName = sanitizeForPDF(script?.name || '')
    const dateStr = new Date().toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }).replace(/[^\x20-\x7E]/g, '')
    const timeStr = new Date().toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit', hour12:true }).replace(/[^\x20-\x7E]/g, '')
    const meta = `Script: ${safeScriptName}   -   ${runs.length} Run${runs.length > 1 ? 's' : ''}   -   ${dateStr}  ${timeStr}`
    doc.text(meta, margin, 55)
    y = 90

    // ── OVERALL STATS STRIP ──
    // Combined (union) across runs — each test case counts once, so two testers
    // splitting 180 cases reports 180 total / 100% pass, never 360.
    const allSt = combinedStats(caseRows, runs, resultsMap)
    if (allSt.total > 0) {
      // Brand-neutral strip (light blue tint)
      doc.setFillColor(241, 248, 254)
      doc.roundedRect(margin, y, tW, 40, 4, 4, 'F')
      doc.setDrawColor(191, 222, 247)
      doc.roundedRect(margin, y, tW, 40, 4, 4, 'S')

      const statItems = [
        { label: 'TOTAL', value: String(allSt.total), color: [40, 50, 70] as [number,number,number] },
        { label: 'PASS', value: String(allSt.pass), color: sCol.pass },
        { label: 'FAIL', value: String(allSt.fail), color: sCol.fail },
        { label: 'BLOCKED', value: String(allSt.blocked), color: sCol.blocked },
        { label: 'QUERY', value: String(allSt.query), color: sCol.query },
        { label: 'PASS RATE', value: `${allSt.pct}%`, color: allSt.pct >= 80 ? sCol.pass : allSt.pct >= 50 ? sCol.blocked : sCol.fail },
      ]
      const slotW = tW / statItems.length
      // Thin dividers between stat slots
      doc.setDrawColor(214, 230, 246)
      for (let i = 1; i < statItems.length; i++) {
        doc.line(margin + slotW * i, y + 8, margin + slotW * i, y + 32)
      }
      statItems.forEach((s, i) => {
        const cx = margin + slotW * i + slotW / 2
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(14)
        doc.setTextColor(...s.color)
        doc.text(s.value, cx, y + 22, { align: 'center' })
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(6.5)
        doc.setTextColor(100, 116, 139)
        doc.text(s.label, cx, y + 33, { align: 'center' })
      })
      y += 52
    }

    // ── SECTION LABEL helper ──
    const sectionHeader = (label: string) => {
      // Blue brand left bar + text
      doc.setFillColor(14, 165, 233)
      doc.rect(margin, y + 2, 3, 14, 'F')
      doc.setTextColor(30, 40, 60)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(11)
      doc.text(label, margin + 10, y + 13)
      y += 22
    }

    // ── RUNS SUMMARY TABLE ──
    sectionHeader('Runs Summary')

    const summaryCols = [30, 104, 124, 38, 38, 56, 52, 73]
    const summaryHeaders = ['Run', 'Tester', 'Date & Time', 'Pass', 'Fail', 'Blocked', 'Query', 'Pass %']
    const summaryX = (i: number) => margin + summaryCols.slice(0, i).reduce((a, b) => a + b, 0)

    // Table header — blue brand
    doc.setFillColor(2, 132, 199)
    doc.rect(margin, y, tW, 20, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.8)
    summaryHeaders.forEach((h, i) => { doc.text(h.toUpperCase(), summaryX(i) + 5, y + 13.5, { charSpace: 0.3 }) })
    y += 20

    // Use already-computed run stats — zero extra work
    const runStatsMap = runHeaderStatsMap

    runs.forEach((run, idx) => {
      const st = runStatsMap[run.id]
      const bg: [number, number, number] = idx % 2 === 0 ? [255, 255, 255] : [248, 250, 253]
      doc.setFillColor(...bg)
      doc.rect(margin, y, tW, 18, 'F')
      // Left border
      doc.setDrawColor(225, 228, 234)
      doc.line(margin, y, margin, y + 18)
      doc.line(margin + tW, y, margin + tW, y + 18)
      doc.line(margin, y + 18, margin + tW, y + 18)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8.5)

      // Mini progress bar under date — with a track so it reads as a bar
      if (st.total > 0) {
        const barX = summaryX(2) + 5
        const barW = summaryCols[2] - 10
        const barY = y + 15.5
        const barH = 2
        doc.setFillColor(224, 230, 238)
        doc.rect(barX, barY, barW, barH, 'F')
        let bx = barX
        ;[{ v: st.pass, c: sCol.pass }, { v: st.fail, c: sCol.fail }, { v: st.blocked, c: sCol.blocked }, { v: st.query, c: sCol.query }].forEach(seg => {
          if (seg.v > 0) {
            const sw = (seg.v / st.total) * barW
            doc.setFillColor(...seg.c)
            doc.rect(bx, barY, sw, barH, 'F')
            bx += sw
          }
        })
      }

      const cells = [
        `#${run.number}`, run.tester.replace(/[^\x20-\x7E]/g, ''), `${run.date} - ${run.time}`,
        String(st.pass), String(st.fail), String(st.blocked), String(st.query), `${st.pct}%`
      ]
      cells.forEach((cell, i) => {
        if (i === 3) doc.setTextColor(...sCol.pass)
        else if (i === 4) doc.setTextColor(...sCol.fail)
        else if (i === 5) doc.setTextColor(...sCol.blocked)
        else if (i === 6) doc.setTextColor(...sCol.query)
        else if (i === 7) { doc.setTextColor(22, 163, 74); doc.setFont('helvetica', 'bold') }
        else doc.setTextColor(50, 55, 70)
        doc.text(cell, summaryX(i) + 5, y + 11)
        if (i === 7) doc.setFont('helvetica', 'normal')
      })
      y += 18
    })

    // Totals row — combined (union) across runs: each case counts once, latest result wins
    const totPass = allSt.pass, totFail = allSt.fail, totBlocked = allSt.blocked, totQuery = allSt.query
    const totDone = allSt.done
    const totPct = allSt.pct
    doc.setFillColor(241, 248, 254)
    doc.rect(margin, y, tW, 18, 'F')
    doc.setDrawColor(191, 222, 247)
    doc.line(margin, y + 18, margin + tW, y + 18)

    // Mini progress bar in totals — with a track
    if (totDone > 0) {
      const barX = summaryX(2) + 5
      const barW = summaryCols[2] - 10
      const barY = y + 15.5
      const barH = 2
      doc.setFillColor(224, 230, 238)
      doc.rect(barX, barY, barW, barH, 'F')
      let bx = barX
      ;[{ v: totPass, c: sCol.pass }, { v: totFail, c: sCol.fail }, { v: totBlocked, c: sCol.blocked }, { v: totQuery, c: sCol.query }].forEach(seg => {
        if (seg.v > 0) {
          const sw = (seg.v / totDone) * barW
          doc.setFillColor(...seg.c)
          doc.rect(bx, barY, sw, barH, 'F')
          bx += sw
        }
      })
    }

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.5)
    doc.setTextColor(30, 40, 60)
    doc.text('Total (combined)', summaryX(1) + 5, y + 11)
    const totCells = ['', '', '', String(totPass), String(totFail), String(totBlocked), String(totQuery), `${totPct}%`]
    totCells.forEach((cell, i) => {
      if (!cell) return
      if (i === 3) doc.setTextColor(...sCol.pass)
      else if (i === 4) doc.setTextColor(...sCol.fail)
      else if (i === 5) doc.setTextColor(...sCol.blocked)
      else if (i === 6) doc.setTextColor(...sCol.query)
      else if (i === 7) doc.setTextColor(22, 163, 74)
      doc.text(cell, summaryX(i) + 5, y + 11)
    })
    y += 30

    // ── DETAILED RESULTS TABLE ──
    if (y > pageH - 120) { doc.addPage(); y = margin }
    sectionHeader('Detailed Results — All Runs')

    const caseRowsOnly = rows.filter(r => r.type === 'case')
    const numCol = 28
    const titleColW = Math.max(150, Math.min(250, tW - numCol - 55 * runs.length))
    const runColW = Math.floor((tW - numCol - titleColW) / Math.max(runs.length, 1))

    // Header row — blue brand
    doc.setFillColor(2, 132, 199)
    doc.rect(margin, y, tW, 24, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.2)
    doc.text('#', margin + 6, y + 16, { charSpace: 0.5 })
    doc.text('TEST CASE', margin + numCol + 6, y + 16, { charSpace: 0.5 })
    runs.forEach((run, i) => {
      const cx = margin + numCol + titleColW + runColW * i + runColW / 2
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(8)
      doc.text(`#${run.number}`, cx, y + 10, { align: 'center' })
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6.5)
      doc.setTextColor(205, 232, 248)
      // Show the full tester name; only truncate (with …) if it overflows the column
      let tName = run.tester.replace(/[^\x20-\x7E]/g, '').toUpperCase()
      const maxW = runColW - 8
      if (doc.getTextWidth(tName) > maxW) {
        while (tName.length > 1 && doc.getTextWidth(tName + '…') > maxW) tName = tName.slice(0, -1)
        tName += '…'
      }
      doc.text(tName, cx, y + 20, { align: 'center', charSpace: 0.3 })
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(255, 255, 255)
    })
    // Column separators (header) — lighter blue on the brand band
    doc.setDrawColor(120, 190, 230)
    const headColXs = [margin + numCol, margin + numCol + titleColW]
    for (let i = 1; i < runs.length; i++) headColXs.push(margin + numCol + titleColW + runColW * i)
    headColXs.forEach(cx => doc.line(cx, y, cx, y + 24))
    y += 24

    caseRowsOnly.forEach((row, idx) => {
      doc.setFontSize(8.5)
      const title = sanitizeForPDF(row.number ? `${row.number}: ${row.title}` : row.title)
      const titleLines: string[] = doc.splitTextToSize(title, titleColW - 12)
      const lineH = 13
      const rowH = Math.max(20, titleLines.length * lineH + 6)

      // Page break check with actual row height — footer added in final pass
      if (y + rowH > pageH - 50) {
        doc.addPage()
        y = margin
      }

      const bg: [number, number, number] = idx % 2 === 0 ? [255, 255, 255] : [248, 250, 253]
      doc.setFillColor(...bg)
      doc.rect(margin, y, tW, rowH, 'F')
      doc.setDrawColor(235, 238, 242)
      doc.line(margin, y + rowH, margin + tW, y + rowH)
      // Column separators (row)
      const rowColXs = [margin + numCol, margin + numCol + titleColW]
      for (let ri = 1; ri < runs.length; ri++) rowColXs.push(margin + numCol + titleColW + runColW * ri)
      rowColXs.forEach(cx => doc.line(cx, y, cx, y + rowH))

      // Row number — vertically centred
      doc.setTextColor(160, 168, 180)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7.5)
      doc.text(String(idx + 1), margin + 6, y + rowH / 2 + 2.5)

      // Full title — all lines
      doc.setTextColor(40, 45, 60)
      doc.setFontSize(8.5)
      titleLines.forEach((line: string, li: number) => {
        doc.text(line, margin + numCol + 6, y + 12 + li * lineH)
      })

      // Status badges — vertically centred in the row
      runs.forEach((run, i) => {
        const res = resultsMap[run.id]?.[row.id]
        const status = res?.status || 'not_run'
        const cx = margin + numCol + titleColW + runColW * i + runColW / 2
        doc.setTextColor(...sCol[status])
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(7.5)
        doc.text(sLabel[status], cx, y + rowH / 2 + 2.5, { align: 'center' })
      })
      y += rowH
    })

    // ── FOOTER all pages ──
    const totalPages = doc.getNumberOfPages()
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p)
      addFooter(p, totalPages)
    }

    doc.save(`Testra-Test-Report-${script?.name || 'script'}-${runs.length}runs.pdf`)
  }

  // ── Deleted notice overlay ──
  if (deletedNotice) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: 'calc(100vh - var(--topnav-height) - 48px)',
        background: 'var(--bg-surface)', border: '1px solid var(--border-strong)',
        borderRadius: 14, flexDirection: 'column', gap: 16,
      }}>
        <div style={{
          width: 56, height: 56, borderRadius: 16, background: 'rgba(239,68,68,0.12)',
          border: '1px solid rgba(239,68,68,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 26,
        }}>🗑️</div>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
            {deletedNotice}
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Redirecting you back…</div>
        </div>
      </div>
    )
  }

  return (
    <div data-script-content className="sp-root" style={{
      display: 'flex',
      height: 'calc(100vh - var(--topnav-height) - 48px)',
      overflow: 'hidden',
      background: 'var(--bg-surface)',
      border: '1px solid rgba(14,165,233,0.18)',
      borderTop: '3px solid #0ea5e9',
      borderRadius: 14,
      boxShadow: '0 2px 20px rgba(14,165,233,0.08), var(--shadow-md)',
    }}>

      <style>{SP_CSS + SP_PANEL_CSS}</style>
      {/* ══ MAIN ══ */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>

        {/* Top bar */}
        <div className="sp-topbar" onClick={() => setActiveRowId(null)} style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '9px 16px',
          background: 'var(--bg-elevated)',
          borderBottom: '1px solid var(--border-strong)',
          flexShrink: 0, borderRadius: '14px 14px 0 0',
          flexWrap: 'wrap', rowGap: 6,
        }}>

          {/* ── Back ── */}
          <button className="sp-btn sp-back" onClick={() => router.back()}
            style={{
              display:'flex', alignItems:'center', gap:5,
              fontSize:12.5, color:'var(--text-secondary)',
              background:'var(--bg-surface)', border:'1px solid var(--border-strong)',
              borderRadius:8, cursor:'pointer', padding:'5px 12px',
              fontWeight:600, transition:'all 0.14s', flexShrink:0,
            }}
            onMouseEnter={e => { e.currentTarget.style.color='var(--text-primary)'; e.currentTarget.style.borderColor='var(--border-accent)'; e.currentTarget.style.background='var(--bg-depth)' }}
            onMouseLeave={e => { e.currentTarget.style.color='var(--text-secondary)'; e.currentTarget.style.borderColor='var(--border-strong)'; e.currentTarget.style.background='var(--bg-surface)' }}>
            <span className="sp-arrow" style={{ fontSize:11 }}>←</span> Back
          </button>

          {/* ── Divider ── */}
          <div style={{ width:1, height:20, background:'var(--border-strong)', flexShrink:0 }} />

          {/* ── Script name ── */}
          <div className="sp-name" style={{
            display:'flex', alignItems:'center', gap:7, flexShrink:0,
            background:'linear-gradient(135deg, rgba(14,165,233,0.12) 0%, rgba(14,165,233,0.06) 100%)',
            border:'1px solid rgba(14,165,233,0.28)',
            borderRadius:8, padding:'5px 13px',
          }}>
            <span className="sp-live" style={{
              width:6, height:6, borderRadius:'50%', flexShrink:0,
              background:'#0ea5e9', display:'inline-block', position:'relative',
              boxShadow:'0 0 5px rgba(14,165,233,0.8)',
            }} />
            <span style={{ fontSize:13, color:'var(--text-primary)', fontWeight:700, letterSpacing:'-0.2px', maxWidth:180, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{script?.name}</span>
          </div>

          {/* ── Edit menu (copy / paste) ── */}
          {(() => {
            const target = activeRowId && rows.find(r => r.id === activeRowId) ? activeRowId : null
            const hasClip = clipboard.length > 0
            const pasteDisabledReason = !hasClip ? 'Nothing copied yet' : !target ? 'Select a target test case first' : ''
            const pasteDisabled = !!pasteDisabledReason
            return (
              <div data-editmenu style={{ position:'relative', flexShrink:0 }} onClick={e => e.stopPropagation()}>
                <button className="sp-btn"
                  onClick={() => setEditMenuOpen(o => !o)}
                  style={{
                    display:'flex', alignItems:'center', gap:5, fontSize:12.5, fontWeight:600,
                    color: editMenuOpen ? 'var(--accent)' : 'var(--text-secondary)',
                    background: editMenuOpen ? 'var(--bg-depth)' : 'var(--bg-surface)',
                    border:'1px solid var(--border-strong)', borderRadius:8, cursor:'pointer',
                    padding:'5px 12px', transition:'all 0.14s',
                  }}
                  onMouseEnter={e => { if (!editMenuOpen) { e.currentTarget.style.color='var(--text-primary)'; e.currentTarget.style.borderColor='var(--border-accent)' } }}
                  onMouseLeave={e => { if (!editMenuOpen) { e.currentTarget.style.color='var(--text-secondary)'; e.currentTarget.style.borderColor='var(--border-strong)' } }}>
                  Edit <span className={`sp-caret${editMenuOpen ? ' is-open' : ''}`} style={{ fontSize:9, opacity:0.7 }}>▼</span>
                </button>
                {editMenuOpen && (
                  <div className="sp-pop" style={{
                    position:'absolute', top:'calc(100% + 6px)', left:0, minWidth:210, zIndex:9500,
                    background:'var(--bg-depth)', border:'1px solid rgba(14,165,233,0.55)', borderRadius:10,
                    padding:'5px 0', boxShadow:'0 0 0 1px rgba(14,165,233,0.18), 0 12px 36px rgba(0,0,0,0.55), 0 4px 12px rgba(14,165,233,0.20)',
                  }}>
                    <EditMenuItem
                      label="Copy selection" shortcut="⌃C"
                      disabled={selectedRowIds.size === 0}
                      disabledReason="Select test cases first"
                      onClick={() => { copySelection(); setEditMenuOpen(false) }}
                    />
                    <div style={{ height:1, background:'var(--border)', margin:'5px 0' }} />
                    <EditMenuItem
                      label="Paste after" shortcut="⌃V"
                      disabled={pasteDisabled} disabledReason={pasteDisabledReason}
                      onClick={() => { if (target) pasteRows(target, 'after') }}
                    />
                    <EditMenuItem
                      label="Paste before" shortcut="⇧⌃V"
                      disabled={pasteDisabled} disabledReason={pasteDisabledReason}
                      onClick={() => { if (target) pasteRows(target, 'before') }}
                    />
                  </div>
                )}
              </div>
            )
          })()}

          {/* ── Generate test cases with AI ── */}
          <AiGenerateButton onClick={() => { setEditMenuOpen(false); setAiOpen(true) }} />
          <GenerateCasesModal
            open={aiOpen}
            onClose={() => setAiOpen(false)}
            existingTitles={aiOpen ? rows.filter(r => r.type === 'case' && r.title.trim()).map(r => r.title.trim()) : []}
            targetLabel={aiOpen && activeRowId ? (() => { const r = rows.find(x => x.id === activeRowId); return r ? (r.title.trim() || '(blank row)') : null })() : null}
            onAdd={insertAiCases}
          />

          {/* ── Stats chips ── */}
          {allRunsStats && (
            <div style={{ display:'flex', alignItems:'center', gap:5, flexShrink:0 }}>
              {/* Pass */}
              <div className="sp-chip" style={{ display:'flex', alignItems:'center', gap:4, padding:'4px 9px', borderRadius:20, background:'rgba(34,197,94,0.10)', border:'1px solid rgba(34,197,94,0.25)', ['--sp-c' as string]:'#22c55e' }}>
                <span className="sp-dot" style={{ width:5, height:5, borderRadius:'50%', background:'#22c55e', display:'inline-block', flexShrink:0 }} />
                <span key={allRunsStats.pass} className="sp-bump" style={{ fontSize:12, fontWeight:700, color:'#22c55e', lineHeight:1 }}>{allRunsStats.pass}</span>
              </div>
              {/* Fail */}
              <div className="sp-chip" style={{ display:'flex', alignItems:'center', gap:4, padding:'4px 9px', borderRadius:20, background:'rgba(239,68,68,0.10)', border:'1px solid rgba(239,68,68,0.25)', ['--sp-c' as string]:'#ef4444' }}>
                <span className="sp-dot" style={{ width:5, height:5, borderRadius:'50%', background:'#ef4444', display:'inline-block', flexShrink:0 }} />
                <span key={allRunsStats.fail} className="sp-bump" style={{ fontSize:12, fontWeight:700, color:'#ef4444', lineHeight:1 }}>{allRunsStats.fail}</span>
              </div>
              {/* Blocked */}
              <div className="sp-chip" style={{ display:'flex', alignItems:'center', gap:4, padding:'4px 9px', borderRadius:20, background:'rgba(245,158,11,0.10)', border:'1px solid rgba(245,158,11,0.25)', ['--sp-c' as string]:'#f59e0b' }}>
                <span className="sp-dot" style={{ width:5, height:5, borderRadius:'50%', background:'#f59e0b', display:'inline-block', flexShrink:0 }} />
                <span key={allRunsStats.blocked} className="sp-bump" style={{ fontSize:12, fontWeight:700, color:'#f59e0b', lineHeight:1 }}>{allRunsStats.blocked}</span>
              </div>
              {/* Progress */}
              <div className={`sp-chip sp-prog${allRunsStats.total > 0 && allRunsStats.pct >= 100 ? ' is-done' : ''}`} style={{ display:'flex', alignItems:'center', gap:6, padding:'4px 10px', borderRadius:20, background:'var(--bg-depth)', border:'1px solid var(--border-strong)', ['--sp-c' as string]:'#0ea5e9' }}>
                <span style={{ fontSize:12, fontWeight:600, color:'var(--text-secondary)', lineHeight:1 }}>{allRunsStats.done}/{allRunsStats.total}</span>
                <div className="sp-mbar" style={{ width:36, height:4, borderRadius:2, background:'var(--border-track)', overflow:'hidden' }}>
                  <div className="sp-mfill" style={{ height:'100%', width:`${allRunsStats.pct}%`, background:'linear-gradient(90deg,#0ea5e9,#0284c7)', borderRadius:2, transition:'width 0.3s' }} />
                </div>
                <span key={allRunsStats.pct} className="sp-bump" style={{ fontSize:11, fontWeight:600, color:'var(--accent)', lineHeight:1 }}>{allRunsStats.pct}%</span>
              </div>
            </div>
          )}

          {/* ── Search ── */}
          <div className="sp-search" style={{ display:'flex', alignItems:'center', gap:7, background:'var(--bg-surface)', border:'1px solid var(--border-strong)', borderRadius:8, padding:'5px 11px', marginLeft:'auto', transition:'border-color 0.14s' }}
            onFocus={() => {}} >
            <span className="sp-sico" style={{ fontSize:12, color:'var(--text-muted)', lineHeight:1, flexShrink:0 }}>⌕</span>
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search cases..."
              style={{ background:'none', border:'none', outline:'none', fontSize:12.5, color:'var(--text-body)', width:140, minWidth:70 }}
              onFocus={e => (e.currentTarget.parentElement!.style.borderColor = 'rgba(14,165,233,0.5)')}
              onBlur={e  => (e.currentTarget.parentElement!.style.borderColor = 'var(--border-strong)')}
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')}
                style={{ background:'none', border:'none', cursor:'pointer', fontSize:11, color:'var(--text-muted)', padding:0, lineHeight:1, flexShrink:0 }}>✕</button>
            )}
          </div>

          {/* ── Report ── */}
          {runs.length > 0 && (
            <button className="sp-btn sp-report" onClick={generatePDF}
              style={{
                display:'flex', alignItems:'center', gap:5,
                padding:'6px 13px',
                background:'var(--bg-surface)', color:'var(--text-secondary)',
                border:'1px solid var(--border-strong)', borderRadius:8,
                fontSize:12.5, fontWeight:600, cursor:'pointer', transition:'all 0.14s', flexShrink:0,
              }}
              onMouseEnter={e => { e.currentTarget.style.borderColor='var(--border-accent)'; e.currentTarget.style.color='var(--accent)'; e.currentTarget.style.background='var(--bg-depth)' }}
              onMouseLeave={e => { e.currentTarget.style.borderColor='var(--border-strong)'; e.currentTarget.style.color='var(--text-secondary)'; e.currentTarget.style.background='var(--bg-surface)' }}>
              <span className="sp-down" style={{ fontSize:11 }}>↓</span> Report
            </button>
          )}

          {/* ── New Run ── */}
          <button className="sp-newrun" onClick={() => setAddingRun(true)}
            style={{
              display:'flex', alignItems:'center', gap:7,
              padding:'7px 18px',
              background:'linear-gradient(135deg, #0ea5e9 0%, #0284c7 55%, #0369a1 100%)',
              color:'white', border:'none',
              borderRadius:9,
              fontSize:13, fontWeight:700, cursor:'pointer',
              letterSpacing:'0.01em', flexShrink:0,
              boxShadow:'0 3px 14px rgba(14,165,233,0.45), inset 0 1px 0 rgba(255,255,255,0.25)',
              transition:'all 0.16s ease',
            }}
            onMouseEnter={e => {
              e.currentTarget.style.boxShadow='0 5px 22px rgba(14,165,233,0.65), inset 0 1px 0 rgba(255,255,255,0.25)'
              e.currentTarget.style.transform='translateY(-1px)'
              e.currentTarget.style.background='linear-gradient(135deg, #38bdf8 0%, #0ea5e9 55%, #0284c7 100%)'
            }}
            onMouseLeave={e => {
              e.currentTarget.style.boxShadow='0 3px 14px rgba(14,165,233,0.45), inset 0 1px 0 rgba(255,255,255,0.25)'
              e.currentTarget.style.transform='none'
              e.currentTarget.style.background='linear-gradient(135deg, #0ea5e9 0%, #0284c7 55%, #0369a1 100%)'
            }}>
            <span className="sp-play" style={{ fontSize:11, opacity:0.9 }}>▶</span>
            <span>New Run</span>
          </button>
        </div>

        {/* Run column headers — only shown when runs exist */}
        {runs.length > 0 && <div ref={runHeaderRef} onClick={() => setActiveRowId(null)} style={{ display: 'flex', flexShrink: 0, borderBottom: '2px solid var(--border-strong)', background: 'var(--bg-base-alt)', overflowX: 'hidden' }}>
          {/* Spacer must match test-case row left section exactly: 40px (num) + 26px (icon) + flex:1 (title) */}
          <div style={{ width: 40, flexShrink: 0 }} />
          <div style={{ width: 26, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }} />

          {/* Run columns */}
          <div style={{ display: 'flex', flexShrink: 0 }}>
            {runs.map(run => {
              const isActive = activeRunId === run.id
              const st = runHeaderStatsMap[run.id] ?? computeStats(caseRows, Object.values(resultsMap[run.id] || {}))
              return (
                <div key={run.id} className={`sp-runcol${isActive ? ' is-active' : ''}`}
                  onClick={() => handleSelectRun(run.id)}
                  style={{
                    width: 136, padding: '8px 10px',
                    borderLeft: isActive ? '3px solid var(--accent)' : '3px solid var(--border)',
                    borderTop: 'none',
                    cursor: 'pointer', userSelect: 'none',
                    background: isActive ? 'var(--accent-muted)' : 'transparent',
                    transition: 'all 0.15s', display: 'flex', flexDirection: 'column', gap: 5,
                  }}
                  onMouseEnter={e => { if (!isActive) e.currentTarget.style.background = 'var(--bg-hover)' }}
                  onMouseLeave={e => { if (!isActive) e.currentTarget.style.background = 'transparent' }}>

                  {/* Run badge + tester on same row */}
                  <div style={{ display:'flex', alignItems:'center', gap:5 }}>
                    <div className="sp-runbadge" style={{ background: isActive ? 'var(--accent)' : 'var(--bg-depth)', borderRadius:5, padding:'1px 7px', flexShrink:0 }}>
                      <span style={{ fontSize:11, fontWeight:700, color: isActive ? 'white' : 'var(--text-secondary)', letterSpacing:'0.04em' }}>#{run.number}</span>
                    </div>
                    <span style={{ fontSize:12, fontWeight:600, color:'var(--text-primary)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', flex:1 }}>{run.tester}</span>
                  </div>

                  {/* Date + time on one line */}
                  <div style={{ fontSize:10, color:'var(--text-muted)', whiteSpace:'nowrap' }}>{run.date} · {run.time}</div>

                  {/* Progress bar */}
                  <div className="sp-rbar" style={{ height:4, background:'var(--border-track)', borderRadius:3, overflow:'hidden', display:'flex' }}>
                    {st.pass > 0    && <div style={{ flex: st.pass,    background: '#22c55e' }} />}
                    {st.fail > 0    && <div style={{ flex: st.fail,    background: '#ef4444' }} />}
                    {st.blocked > 0 && <div style={{ flex: st.blocked, background: '#f59e0b' }} />}
                    {st.query > 0   && <div style={{ flex: st.query,   background: '#3b82f6' }} />}
                    {st.total - st.pass - st.fail - st.blocked - st.query > 0 && <div style={{ flex: st.total - st.pass - st.fail - st.blocked - st.query, background:'var(--border-track)' }} />}
                  </div>
                  <div style={{ fontSize:11, fontWeight:600, color:'var(--text-secondary)' }}>{st.done}/{st.total} <span style={{ fontWeight:400, color:'var(--text-muted)' }}>{st.pct}%</span></div>

                  {/* Action buttons */}
                  <div style={{ display:'flex', gap:4 }}>
                    {isActive && (
                      <button onClick={e => { e.stopPropagation(); setPanelVisible(v => !v) }}
                        style={{ flex:1, background:'var(--accent-muted)', border:'1px solid var(--border-accent)', borderRadius:5, cursor:'pointer', color:'var(--accent-hover)', fontSize:10, fontWeight:600, padding:'3px 4px', textAlign:'center', transition:'all 0.12s' }}
                        onMouseEnter={e => { e.currentTarget.style.background='var(--accent-soft)' }}
                        onMouseLeave={e => { e.currentTarget.style.background='var(--accent-muted)' }}>
                        {panelVisible ? '× Panel' : '▶ Panel'}
                      </button>
                    )}
                    <button onClick={e => { e.stopPropagation(); deletingRunIdsRef.current.add(run.id); setRuns(prev => prev.filter(r => r.id !== run.id)); setResultsMap(prev => { const n = { ...prev }; delete n[run.id]; return n }); if (activeRunId === run.id) { setActiveRunId(null); setActiveRowId(null); setTopStats(null) } deleteTestRun(planId, run.id, scriptId).then(() => { deletingRunIdsRef.current.delete(run.id) }).catch(console.error) }}
                      style={{ flex:1, background:'none', border:'1px solid var(--border)', borderRadius:5, cursor:'pointer', color:'var(--text-muted)', fontSize:10, padding:'3px 4px', textAlign:'center', transition:'all 0.12s' }}
                      onMouseEnter={e => { e.currentTarget.style.background='rgba(239,68,68,0.1)'; e.currentTarget.style.color='#f87171'; e.currentTarget.style.borderColor='rgba(239,68,68,0.3)' }}
                      onMouseLeave={e => { e.currentTarget.style.background='none'; e.currentTarget.style.color='var(--text-muted)'; e.currentTarget.style.borderColor='var(--border)' }}>
                      ✕ Remove
                    </button>
                  </div>
                </div>
              )
            })}

            {/* + add run button */}
            <div style={{ width: 52, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 16, borderLeft: '1px solid var(--border)' }}>
              <button className="sp-addrun" onClick={() => setAddingRun(true)}
                style={{ width:32, height:32, borderRadius:8, background:'rgba(34,197,94,0.12)', border:'1px solid rgba(34,197,94,0.3)', cursor:'pointer', color:'#22c55e', fontSize:22, lineHeight:1, display:'flex', alignItems:'center', justifyContent:'center', transition:'all 0.14s' }}
                onMouseEnter={e => { e.currentTarget.style.background='rgba(34,197,94,0.22)' }}
                onMouseLeave={e => { e.currentTarget.style.background='rgba(34,197,94,0.12)' }}
                title="Add test run">+</button>
            </div>
          </div>
        </div>}

        {/* ── Rows ── */}
        <div ref={rowsScrollRef} style={{ flex: 1, overflowY: 'auto', overflowX: 'auto' }}
          onScroll={e => { if (runHeaderRef.current) runHeaderRef.current.scrollLeft = (e.currentTarget as HTMLDivElement).scrollLeft }}
          onClick={() => { setActiveRowId(null); setSelectedRowIds(new Set()) }}>

          {/* Hint when no runs */}
          {runs.length === 0 && (
            <div style={{ margin: '16px 24px', padding: '12px 16px', background: 'var(--accent-soft)', border: '1px solid var(--accent-glow)', borderRadius: 8, fontSize: 12, color: 'var(--accent-hover)' }}>
              💡 Click <strong>▶ New Run</strong> at the top to add a test run, then click the run column to start marking results.
            </div>
          )}

          {searchQuery && filteredRows.length === 0 && (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
              No test cases match "{searchQuery}"
            </div>
          )}
          {filteredRows.map((row, idx) => (
            <RowItem
              key={row.id}
              row={row}
              idx={idx}
              runs={runs}
              isActiveRow={activeRowId === row.id}
              isSelected={selectedRowIds.has(row.id)}
              isDragging={draggingRowId === row.id}
              isDragOver={dragOverRowId === row.id}
              activeRunId={activeRunId}
              resultsMap={resultsMap}
              editingRowId={editingRowId}
              editTitle={editTitle}
              detailRowId={detailRowId}
              onContextMenu={handleRowCtxCb}
              onRowSelect={handleRowSelect}
              onRowDragStart={startRowDrag}
              onCellClick={handleCellClick}
              onOpenDetail={openDetailCb}
              onStartEditing={startEditingRowCb}
              onEditTitleChange={setEditTitle}
              onEditSave={handleEditSaveCb}
              onEditInsertAbove={handleEditInsertAboveCb}
              onEditCancel={handleEditCancelCb}
              onMenuIcon={handleMenuIconCb}
            />
          ))}

          {/* Add new row input */}
          <div className="sp-addrow" style={{ display: 'flex', alignItems: 'center', minHeight: 42, borderBottom: '1px solid var(--border-subtle)', minWidth: 'max-content' }}>
            <div style={{ width: 40, padding: '0 6px 0 8px', fontSize: 11.5, color: 'var(--text-dim)', fontFamily: 'monospace', flexShrink: 0, textAlign: 'right' }}>
              {String(rows.length + 1).padStart(4, '0')}
            </div>
            <div style={{ width: 26, flexShrink: 0 }} />
            <input ref={addInputRef} value={newTitle}
              onChange={e => setNewTitle(e.target.value)}
              onKeyDown={handleAddRow}
              placeholder="Add test case..."
              style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', fontSize: 14, color: 'var(--text-secondary)', padding: '8px 14px' }} />
          </div>

        </div>
      </div>

      {/* ══ RIGHT PANEL ══ */}
      {panelOpen && (
        <div data-run-panel className="sp-panel" style={{
          width: 'min(365px, 38vw)',
          minWidth: 260,
          flexShrink: 0,
          alignSelf: 'flex-start',
          position: 'relative',
          zIndex: 91,
          display: 'flex', flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--bg-elevated)',
          borderLeft: '2px solid var(--border-strong)',
          boxShadow: '-4px 0 24px rgba(0,0,0,0.22)',
          maxHeight: '100%',
        }}>
          {/* Header — blue gradient matching project accent */}
          <div className="sp-phead" style={{ flexShrink:0, background:'linear-gradient(135deg,#0369a1 0%,#0284c7 50%,#0ea5e9 100%)', borderBottom:'1px solid rgba(14,165,233,0.4)', padding:'13px 14px 11px' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom: topStats ? 10 : 0 }}>
              <div>
                <div style={{ fontSize:9, fontWeight:700, color:'rgba(255,255,255,0.65)', letterSpacing:'0.14em', textTransform:'uppercase', marginBottom:2 }}>Testing Run #{activeRun?.number}</div>
                <div style={{ fontSize:15, fontWeight:800, color:'#fff', letterSpacing:'-0.3px' }}>{activeRun?.tester}</div>
              </div>
              <button className="sp-pclose" onClick={() => setPanelVisible(false)}
                style={{ width:28, height:28, borderRadius:8, display:'flex', alignItems:'center', justifyContent:'center', background:'rgba(255,255,255,0.15)', border:'1px solid rgba(255,255,255,0.25)', cursor:'pointer', color:'white', fontSize:16, transition:'all 0.13s', flexShrink:0 }}
                onMouseEnter={e => { e.currentTarget.style.background='rgba(239,68,68,0.4)'; e.currentTarget.style.borderColor='rgba(239,68,68,0.6)' }}
                onMouseLeave={e => { e.currentTarget.style.background='rgba(255,255,255,0.15)'; e.currentTarget.style.borderColor='rgba(255,255,255,0.25)' }}>
                ×
              </button>
            </div>
            {/* Stats pills + progress */}
            {topStats && (
              <>
                <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:8 }}>
                  {[
                    { val: topStats.pass,    bg:'rgba(34,197,94,0.25)',   color:'#bbf7d0', label:'P' },
                    { val: topStats.fail,    bg:'rgba(239,68,68,0.25)',   color:'#fecaca', label:'F' },
                    { val: topStats.blocked, bg:'rgba(245,158,11,0.25)',  color:'#fde68a', label:'B' },
                    { val: topStats.query,   bg:'rgba(255,255,255,0.18)', color:'#e0f2fe', label:'Q' },
                  ].map(({ val, bg, color, label }) => (
                    <div key={label} className="sp-ppill" style={{ display:'flex', alignItems:'center', gap:4, padding:'2px 8px', borderRadius:20, background:bg }}>
                      <span style={{ fontSize:9, fontWeight:800, color, letterSpacing:'0.05em' }}>{label}</span>
                      <span key={val} className="sp-bump" style={{ fontSize:11, fontWeight:700, color }}>{val}</span>
                    </div>
                  ))}
                  <div style={{ flex:1 }} />
                  <span key={topStats.done} className="sp-bump" style={{ fontSize:12, fontWeight:800, color:'white' }}>{topStats.done}<span style={{ color:'rgba(255,255,255,0.5)', fontWeight:500 }}>/{topStats.total}</span></span>
                  <span key={topStats.pct} className="sp-bump" style={{ fontSize:11, fontWeight:700, color: topStats.pct >= 80 ? '#bbf7d0' : topStats.pct >= 50 ? '#fde68a' : '#fecaca' }}>{topStats.pct}%</span>
                </div>
                <div className={`sp-pbar${topStats.total > 0 && topStats.done >= topStats.total ? ' is-full' : ''}`} style={{ height:5, background:'rgba(255,255,255,0.2)', borderRadius:3, overflow:'hidden', display:'flex' }}>
                  {topStats.pass > 0    && <div style={{ flex:topStats.pass,    background:'#22c55e', borderRadius:3 }} />}
                  {topStats.fail > 0    && <div style={{ flex:topStats.fail,    background:'#ef4444' }} />}
                  {topStats.blocked > 0 && <div style={{ flex:topStats.blocked, background:'#f59e0b' }} />}
                  {(topStats.total - topStats.pass - topStats.fail - topStats.blocked) > 0 && <div style={{ flex:topStats.total - topStats.pass - topStats.fail - topStats.blocked, background:'rgba(255,255,255,0.15)' }} />}
                </div>
              </>
            )}
          </div>

          {/* IN PROGRESS / COMPLETED toggle */}
          <div style={{ padding:'10px 14px 0', flexShrink:0 }}>
            <div className="sp-toggle" style={{ display:'flex', background:'var(--bg-depth)', borderRadius:9, padding:3, border:'1px solid var(--border-mid)' }}>
              <button className={`sp-tbtn${!runIsCompleted ? ' is-on' : ''}`} onClick={markRunInProgress}
                style={{ flex:1, padding:'7px', fontSize:11, fontWeight:700, cursor:'pointer', border:'none', borderRadius:7, transition:'all 0.18s',
                  background: !runIsCompleted ? 'linear-gradient(135deg,#16a34a,#15803d)' : 'transparent',
                  color: !runIsCompleted ? 'white' : 'var(--text-secondary)',
                  boxShadow: !runIsCompleted ? '0 2px 8px rgba(22,163,74,0.4)' : 'none',
                  letterSpacing:'0.05em',
                }}>
                <span className={!runIsCompleted ? 'sp-ldot' : undefined}>●</span> IN PROGRESS
              </button>
              <button className={`sp-tbtn${runIsCompleted ? ' is-on' : ''}`} onClick={markRunCompleted}
                style={{ flex:1, padding:'7px', fontSize:11, fontWeight:700, cursor:'pointer', border:'none', borderRadius:7, transition:'all 0.18s',
                  background: runIsCompleted ? 'linear-gradient(135deg,#16a34a,#15803d)' : 'transparent',
                  color: runIsCompleted ? 'white' : 'var(--text-secondary)',
                  boxShadow: runIsCompleted ? '0 2px 8px rgba(22,163,74,0.4)' : 'none',
                  letterSpacing:'0.05em',
                }}>
                <span className="sp-tcheck">✓</span> COMPLETED
              </button>
            </div>
          </div>

          {/* Scrollable content */}
          <div style={{ overflowY:'auto', display:'flex', flexDirection:'column' }}>
            {runIsCompleted ? (
              /* ── COMPLETED view ── */
              <div style={{ padding:'12px 14px 16px', display:'flex', flexDirection:'column', gap:10 }}>
                {[
                  { text:"This run is marked completed. View the final test report.", action: generatePDF, label:'📄 View Test Report', accent: false },
                  { text:"Need to record more results? Reopen this run.", action: markRunInProgress, label:'↩ Back to In Progress', accent: false },
                  { text:"Testing a new build? Start a fresh retest run.", action: () => setAddingRun(true), label:'⟳ Start a Retest', accent: true },
                ].map(({ text, action, label, accent }) => (
                  <div key={label} className="sp-ccard" style={{ background:'var(--bg-depth)', borderRadius:10, padding:'12px', border:'1px solid var(--border-mid)' }}>
                    <p style={{ fontSize:12, color:'var(--text-muted)', margin:'0 0 10px', lineHeight:1.6 }}>{text}</p>
                    <button className={`sp-cbtn${accent ? ' is-accent' : ''}`} onClick={action}
                      style={{ width:'100%', padding:'9px', borderRadius:7, fontSize:12.5, fontWeight:700, cursor:'pointer', transition:'all 0.13s', border:'none',
                        background: accent ? 'linear-gradient(135deg,#0ea5e9,#0284c7)' : 'var(--bg-elevated)',
                        color: accent ? 'white' : 'var(--text-primary)',
                        boxShadow: accent ? '0 3px 12px rgba(14,165,233,0.35)' : 'none',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.opacity='0.85' }}
                      onMouseLeave={e => { e.currentTarget.style.opacity='1' }}>
                      {label}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              /* ── IN PROGRESS view ── */
              <>
                {/* Active test case */}
                <div style={{ margin:'10px 14px 0', flexShrink:0 }}>
                  {activeRow && activeRow.type === 'case' ? (
                    <div key={activeRow.id} className="sp-current" style={{ background:'var(--bg-depth)', borderRadius:10, padding:'10px 12px', border:'1px solid var(--border-mid)', borderLeft:'3px solid #0ea5e9', height:100, overflowY:'auto', boxSizing:'border-box' }}>
                      <div style={{ fontSize:9, fontWeight:700, color:'#0ea5e9', letterSpacing:'0.1em', textTransform:'uppercase', marginBottom:5 }}>Currently Testing</div>
                      <p style={{ fontSize:12.5, color:'var(--text-body)', margin:0, lineHeight:1.5 }}>
                        {activeRow.number ? <span style={{ color:'var(--accent)', fontWeight:700, marginRight:4 }}>{activeRow.number}</span> : null}{activeRow.title}
                      </p>
                      {activeResult && activeResult.status !== 'not_run' && (
                        <div style={{ marginTop:6, fontSize:10, padding:'2px 8px', borderRadius:20, display:'inline-block', fontWeight:700, textTransform:'uppercase',
                          background: activeResult.status==='pass' ? 'rgba(34,197,94,0.15)' : activeResult.status==='fail' ? 'rgba(239,68,68,0.15)' : 'rgba(245,158,11,0.15)',
                          color: activeResult.status==='pass' ? '#22c55e' : activeResult.status==='fail' ? '#ef4444' : '#f59e0b',
                          border: `1px solid ${activeResult.status==='pass' ? 'rgba(34,197,94,0.3)' : activeResult.status==='fail' ? 'rgba(239,68,68,0.3)' : 'rgba(245,158,11,0.3)'}`,
                        }}>
                          {activeResult.status}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="sp-empty" style={{ background:'var(--bg-depth)', borderRadius:10, padding:'12px', border:'1px dashed var(--border-mid)', textAlign:'center', height:100, boxSizing:'border-box', display:'flex', alignItems:'center', justifyContent:'center' }}>
                      <MousePointerClick className="sp-eico" size={18} strokeWidth={1.8} />
                      <p style={{ fontSize:12, color:'var(--text-dim)', fontStyle:'italic', margin:0 }}>Click a test case row to start marking results.</p>
                    </div>
                  )}
                </div>

                {/* Comments */}
                <div className="sp-pfield" style={{ padding:'10px 14px 0', flexShrink:0 }}>
                  <label className="sp-plabel" style={{ fontSize:9, fontWeight:700, color:'var(--text-muted)', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:5, display:'block' }}>Comments</label>
                  <textarea ref={panelCommentRef} className="sp-pinput"
                    placeholder="Add observations or notes for this test case..."
                    rows={3}
                    style={{ width:'100%', padding:'8px 10px', background:'var(--bg-depth)', border:'1px solid var(--border-mid)', borderRadius:8, fontSize:12, color:'var(--text-body)', resize:'none', outline:'none', fontFamily:'inherit', boxSizing:'border-box', transition:'border-color 0.13s' }}
                    onFocus={e => (e.target.style.borderColor='rgba(14,165,233,0.5)')}
                    onBlur={e => { savePanelNote(); e.target.style.borderColor='var(--border-mid)' }} />
                </div>

                {/* Bug tracking */}
                <div className="sp-pfield" style={{ padding:'8px 14px 0', flexShrink:0 }}>
                  <label className="sp-plabel" style={{ display:'block', fontSize:9, fontWeight:700, color:'var(--text-muted)', textTransform:'uppercase', letterSpacing:'0.1em', marginBottom:5 }}>Bug / Ticket</label>
                  <input ref={panelBugIdRef} className="sp-pinput"
                    placeholder="e.g. BUG-123 or JIRA-456"
                    style={{ width:'100%', padding:'8px 10px', background:'var(--bg-depth)', border:'1px solid var(--border-mid)', borderRadius:8, fontSize:12, color:'var(--text-body)', outline:'none', boxSizing:'border-box', transition:'border-color 0.13s' }}
                    onFocus={e => (e.target.style.borderColor='rgba(14,165,233,0.5)')}
                    onBlur={e => { savePanelNote(); e.target.style.borderColor='var(--border-mid)' }} />
                </div>

                {/* Action buttons */}
                <div style={{ padding:'10px 14px 14px', flexShrink:0 }}>
                  {/* PASS / FAIL */}
                  <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:8 }}>
                    <button className="sp-big" onClick={() => handlePanelStatus('pass')}
                      style={{ padding:'12px 8px', background:'linear-gradient(135deg,#16a34a,#15803d)', color:'white', border:'none', borderRadius:9, fontSize:13, fontWeight:800, cursor:'pointer', letterSpacing:'0.04em', boxShadow:'0 4px 14px rgba(22,163,74,0.45)', transition:'all 0.13s' }}
                      onMouseEnter={e => { e.currentTarget.style.boxShadow='0 6px 20px rgba(22,163,74,0.6)'; e.currentTarget.style.transform='translateY(-1px)' }}
                      onMouseLeave={e => { e.currentTarget.style.boxShadow='0 4px 14px rgba(22,163,74,0.45)'; e.currentTarget.style.transform='none' }}>
                      ✓ PASS
                    </button>
                    <button className="sp-big" onClick={() => handlePanelStatus('fail')}
                      style={{ padding:'12px 8px', background:'linear-gradient(135deg,#dc2626,#b91c1c)', color:'white', border:'none', borderRadius:9, fontSize:13, fontWeight:800, cursor:'pointer', letterSpacing:'0.04em', boxShadow:'0 4px 14px rgba(220,38,38,0.45)', transition:'all 0.13s' }}
                      onMouseEnter={e => { e.currentTarget.style.boxShadow='0 6px 20px rgba(220,38,38,0.6)'; e.currentTarget.style.transform='translateY(-1px)' }}
                      onMouseLeave={e => { e.currentTarget.style.boxShadow='0 4px 14px rgba(220,38,38,0.45)'; e.currentTarget.style.transform='none' }}>
                      ✕ FAIL
                    </button>
                  </div>

                  {/* BLOCKED / QUERY / EXCLUDE */}
                  <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:6, marginBottom:8 }}>
                    {([
                      { s:'blocked' as TestStatus, label:'Blocked', color:'#f59e0b', bg:'rgba(245,158,11,0.1)',  border:'rgba(245,158,11,0.35)' },
                      { s:'query'   as TestStatus, label:'Query',   color:'#60a5fa', bg:'rgba(59,130,246,0.1)',  border:'rgba(59,130,246,0.35)' },
                      { s:'exclude' as TestStatus, label:'Exclude', color:'#94a3b8', bg:'rgba(100,116,139,0.1)', border:'rgba(100,116,139,0.35)' },
                    ] as const).map(({ s, label, color, bg, border }) => (
                      <button key={s} className="sp-small" onClick={() => handlePanelStatus(s)}
                        style={{ padding:'7px 4px', background:bg, color, border:`1px solid ${border}`, borderRadius:7, fontSize:10, fontWeight:700, cursor:'pointer', textTransform:'uppercase', letterSpacing:'0.04em', transition:'all 0.13s' }}
                        onMouseEnter={e => { e.currentTarget.style.filter='brightness(1.25)'; e.currentTarget.style.transform='translateY(-1px)' }}
                        onMouseLeave={e => { e.currentTarget.style.filter='none'; e.currentTarget.style.transform='none' }}>
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Clear result */}
                  <div style={{ marginBottom:8 }}>
                    <button className="sp-clear"
                      onClick={() => {
                        if (!activeRunId) return
                        const runId = activeRunId

                        // ── Bulk: clear results for all selected case rows ──
                        const selectedCaseIds = caseRows.filter(r => selectedRowIds.has(r.id)).map(r => r.id)
                        if (selectedCaseIds.length > 1) {
                          const updatedRunMap = { ...(resultsMap[runId] || {}) }
                          selectedCaseIds.forEach(id => { delete updatedRunMap[id] })
                          const updatedMap = { ...resultsMap, [runId]: updatedRunMap }
                          setResultsMap(updatedMap)
                          const runStats = computeStats(caseRows, Object.values(updatedRunMap))
                          setTopStats(runStats)
                          setPerRunStats(prev => ({ ...prev, [runId]: runStats }))
                          setAllRunsStats(combinedStats(caseRows, runs, updatedMap))
                          selectedCaseIds.forEach(id => {
                            const ex = resultsMap[runId]?.[id]
                            setResult(runId, id, 'not_run', ex?.comment || '', ex?.bugId || '').catch(console.error)
                          })
                          return
                        }

                        if (!activeRowId) return
                        const rowId = activeRowId
                        const prevStatus = resultsMap[runId]?.[rowId]?.status
                        const updatedMap = { ...resultsMap, [runId]: { ...resultsMap[runId] } }
                        delete updatedMap[runId][rowId]
                        setResultsMap(updatedMap)
                        if (topStats) setTopStats(applyStatusChange(topStats, prevStatus, 'not_run'))
                        setAllRunsStats(combinedStats(caseRows, runs, updatedMap))
                        setResult(runId, rowId, 'not_run', getPanelComment(), getPanelBugId()).catch(console.error)
                      }}
                      style={{ width:'100%', padding:'7px', background:'transparent', color:'#f87171', border:'1px dashed rgba(239,68,68,0.4)', borderRadius:7, fontSize:11, fontWeight:600, cursor:'pointer', letterSpacing:'0.04em', transition:'all 0.13s' }}
                      onMouseEnter={e => { e.currentTarget.style.background='rgba(239,68,68,0.1)'; e.currentTarget.style.borderColor='rgba(239,68,68,0.65)'; e.currentTarget.style.color='#fca5a5' }}
                      onMouseLeave={e => { e.currentTarget.style.background='transparent'; e.currentTarget.style.borderColor='rgba(239,68,68,0.4)'; e.currentTarget.style.color='#f87171' }}>
                      <span className="sp-xico">✕</span> Clear Result
                    </button>
                  </div>

                  {/* Prev / Next */}
                  <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
                    <button className="sp-nav sp-nav-prev" onClick={() => handlePanelNav('prev')}
                      style={{ padding:'9px', background:'var(--bg-depth)', color:'var(--text-secondary)', border:'1px solid var(--border-mid)', borderRadius:8, fontSize:12, fontWeight:700, cursor:'pointer', transition:'all 0.13s', letterSpacing:'0.03em' }}
                      onMouseEnter={e => { e.currentTarget.style.borderColor='rgba(14,165,233,0.5)'; e.currentTarget.style.color='var(--accent)'; e.currentTarget.style.background='rgba(14,165,233,0.06)' }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor='var(--border-mid)'; e.currentTarget.style.color='var(--text-secondary)'; e.currentTarget.style.background='var(--bg-depth)' }}>
                      <span className="sp-parr">←</span> Prev
                    </button>
                    <button className="sp-nav sp-nav-next" onClick={() => handlePanelNav('next')}
                      style={{ padding:'9px', background:'var(--bg-depth)', color:'var(--text-secondary)', border:'1px solid var(--border-mid)', borderRadius:8, fontSize:12, fontWeight:700, cursor:'pointer', transition:'all 0.13s', letterSpacing:'0.03em' }}
                      onMouseEnter={e => { e.currentTarget.style.borderColor='rgba(14,165,233,0.5)'; e.currentTarget.style.color='var(--accent)'; e.currentTarget.style.background='rgba(14,165,233,0.06)' }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor='var(--border-mid)'; e.currentTarget.style.color='var(--text-secondary)'; e.currentTarget.style.background='var(--bg-depth)' }}>
                      Next <span className="sp-parr">→</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ══ DETAIL PANEL — extracted memo component; typing only re-renders DetailPanel ══ */}
      {detailRowId && (
        <DetailPanel
          key={detailRowId}
          rowId={detailRowId}
          row={rows.find(r => r.id === detailRowId)}
          panelOpen={panelOpen}
          cacheRef={detailCacheRef}
          onClose={closeDetail}
        />
      )}

      {/* Right-click menu (portalled to body so position:fixed is always viewport-relative) */}
      {rowMenu && createPortal(
        <>
          <div onClick={() => setRowMenu(null)} style={{ position: 'fixed', inset: 0, zIndex: 9490 }} />
          <div
            data-rowmenu
            ref={rowMenuRef}
            style={{
              position: 'fixed',
              left: rowMenu.x,
              top: rowMenu.y,
              maxHeight: 'calc(100vh - 16px)',
              overflowY: 'auto',
              background: 'var(--bg-depth)',
              border: '1px solid rgba(14,165,233,0.55)',
              borderRadius: 10,
              padding: '5px 0',
              minWidth: 200,
              zIndex: 9500,
              boxShadow: '0 0 0 1px rgba(14,165,233,0.18), 0 12px 36px rgba(0,0,0,0.55), 0 4px 12px rgba(14,165,233,0.20)',
            }}>
            {/* Only show TC number if available */}
            {rows.find(r => r.id === rowMenu.rowId)?.number && (
              <div style={{ padding: '5px 14px 8px', fontSize: 10, fontWeight: 700, color: 'var(--accent)', letterSpacing: '0.06em', borderBottom: '1px solid var(--border)', marginBottom: 4 }}>
                {rows.find(r => r.id === rowMenu.rowId)?.number}
              </div>
            )}

            {(() => {
              const multi = selectedRowIds.size > 1 && selectedRowIds.has(rowMenu.rowId)
              const suffix = multi ? ` (${selectedRowIds.size})` : ''
              return rows.find(r => r.id === rowMenu.rowId)?.type === 'case' ? (
                <>
                  {!multi && <MenuItem icon="📋" label="Open details" onClick={() => { openDetail(rowMenu.rowId); setRowMenu(null) }} />}
                  <MenuItem icon="H" label={`Make Heading${suffix}`} onClick={() => makeHeading(rowMenu.rowId)} />
                </>
              ) : (
                <MenuItem icon="✓" label={`Make Test Case${suffix}`} onClick={() => makeCase(rowMenu.rowId)} />
              )
            })()}
            {!(selectedRowIds.size > 1 && selectedRowIds.has(rowMenu.rowId)) && (
              <MenuItem
                icon="✏️"
                label="Edit text"
                onClick={() => { const r = rows.find(x => x.id === rowMenu.rowId); if (r) { setEditingRowId(r.id); setEditTitle(r.title) } setRowMenu(null) }}
              />
            )}

            {/* ── Copy / paste ── */}
            <div style={{ height: 1, background: 'var(--border)', margin: '5px 0' }} />
            <MenuItem
              icon="📄"
              label={selectedRowIds.size > 1 && selectedRowIds.has(rowMenu.rowId) ? `Copy (${selectedRowIds.size})` : 'Copy'}
              onClick={() => {
                const id = rowMenu.rowId
                // Copy the multi-selection if this row is part of it, otherwise just this row.
                if (!selectedRowIdsRef.current.has(id)) setSelectedRowIds(new Set([id]))
                setTimeout(() => copySelection(), 0)
                setRowMenu(null)
              }}
            />
            {clipboard.length > 0 ? (
              <>
                <MenuItem icon="⬇" label={`Paste after (${clipboard.length})`} onClick={() => pasteRows(rowMenu.rowId, 'after')} />
                <MenuItem icon="⬆" label={`Paste before (${clipboard.length})`} onClick={() => pasteRows(rowMenu.rowId, 'before')} />
              </>
            ) : (
              <div style={{ padding: '8px 18px', fontSize: 11.5, color: 'var(--text-dim)', fontStyle: 'italic' }}>Nothing copied yet</div>
            )}

            {/* Separator before danger zone */}
            <div style={{ height: 1, background: 'var(--border)', margin: '5px 0' }} />
            <MenuItem
              icon="✕"
              label={selectedRowIds.size > 1 && selectedRowIds.has(rowMenu.rowId) ? `Delete ${selectedRowIds.size} rows` : 'Delete row'}
              onClick={() => {
                // If the right-clicked row is part of a multi-selection, delete the whole
                // selection; otherwise just the clicked row.
                const sel = selectedRowIdsRef.current
                deleteRowsByIds(sel.size > 1 && sel.has(rowMenu.rowId) ? Array.from(sel) : [rowMenu.rowId])
              }}
              danger
            />
          </div>
        </>,
        document.body
      )}

      {/* Undo toast */}
      {undoToast && createPortal(
        <div style={{
          position: 'fixed', bottom: 26, left: '50%', transform: 'translateX(-50%)',
          background: 'var(--bg-depth)', color: 'var(--text-primary)',
          border: '1px solid rgba(14,165,233,0.55)', borderRadius: 10,
          padding: '9px 16px', fontSize: 12.5, fontWeight: 600, zIndex: 9999,
          boxShadow: '0 0 0 1px rgba(14,165,233,0.18), 0 12px 36px rgba(0,0,0,0.55), 0 4px 12px rgba(14,165,233,0.20)',
          display: 'flex', alignItems: 'center', gap: 9, pointerEvents: 'none',
        }}>
          <span style={{ fontSize: 14, color: 'var(--accent)' }}>↩</span>{undoToast}
        </div>,
        document.body
      )}

      {/* New Run modal — portalled to body so it escapes the animate-fade-in stacking context and covers the full viewport including topnav */}
      {addingRun && createPortal(
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(10,12,20,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999 }}>
          <div style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-accent)',
            borderRadius: 16,
            width: 380,
            boxShadow: '0 24px 64px rgba(0,0,0,0.35)',
            overflow: 'hidden',
          }}>
            {/* Modal header */}
            <div style={{
              background: 'linear-gradient(135deg, rgba(14,165,233,0.12) 0%, rgba(14,165,233,0.04) 100%)',
              borderBottom: '1px solid rgba(14,165,233,0.18)',
              padding: '18px 24px',
              display: 'flex', alignItems: 'center', gap: 12,
            }}>
              <div style={{
                width: 34, height: 34, borderRadius: 9,
                background: 'var(--grad-accent)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 3px 10px rgba(14,165,233,0.35)',
                fontSize: 15, color: 'white', flexShrink: 0, lineHeight: 1,
              }}>⚡</div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', letterSpacing: '-0.2px' }}>New Test Run</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 1 }}>{script?.name}</div>
              </div>
            </div>

            {/* Form body */}
            <form onSubmit={handleAddRun} style={{ padding: '20px 24px 22px', display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 7 }}>Tester Name</label>
                <input autoFocus value={runTester} onChange={e => setRunTester(e.target.value)}
                  placeholder="Enter tester name"
                  style={{
                    width: '100%', padding: '10px 14px',
                    background: 'var(--bg-depth)',
                    border: '1.5px solid var(--border-strong)',
                    borderRadius: 9, fontSize: 13.5,
                    color: 'var(--text-primary)', outline: 'none',
                    boxSizing: 'border-box', transition: 'border-color 0.15s',
                  }}
                  onFocus={e => { e.currentTarget.style.borderColor = 'var(--accent)' }}
                  onBlur={e => { e.currentTarget.style.borderColor = 'var(--border-strong)' }}
                />
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" onClick={() => { setAddingRun(false); setRunTester('') }}
                  style={{
                    flex: 1, padding: '10px', background: 'transparent',
                    color: 'var(--text-secondary)', border: '1px solid var(--border-strong)',
                    borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all 0.14s',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-depth)'; e.currentTarget.style.color = 'var(--text-primary)' }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-secondary)' }}>
                  Cancel
                </button>
                <button type="submit"
                  style={{
                    flex: 2, padding: '10px',
                    background: 'var(--grad-accent)',
                    color: 'white', border: 'none', borderRadius: 9,
                    fontSize: 13, fontWeight: 700, cursor: 'pointer',
                    boxShadow: '0 4px 14px rgba(14,165,233,0.35)', transition: 'all 0.15s',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 6px 20px rgba(14,165,233,0.50)'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                  onMouseLeave={e => { e.currentTarget.style.boxShadow = '0 4px 14px rgba(14,165,233,0.35)'; e.currentTarget.style.transform = 'none' }}>
                  Start Run
                </button>
              </div>
            </form>
          </div>
        </div>
      , document.body)}
    </div>
  )
}

const mi: React.CSSProperties = { padding: '8px 16px', fontSize: 13, color: 'var(--text-body)', cursor: 'pointer', whiteSpace: 'nowrap', transition: 'background 0.1s' }

function MenuItem({ icon, label, onClick, danger = false }: { icon: string; label: string; onClick: () => void; danger?: boolean }) {
  const [hovered, setHovered] = useState(false)
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '9px 14px',
        cursor: 'pointer',
        borderRadius: 6,
        margin: '0 4px',
        background: hovered ? (danger ? 'rgba(239,68,68,0.1)' : 'var(--bg-hover)') : 'transparent',
        color: danger ? (hovered ? '#f87171' : '#ef4444') : (hovered ? 'var(--text-primary)' : 'var(--text-body)'),
        fontSize: 13,
        fontWeight: 500,
        transition: 'background 0.12s, color 0.12s',
        userSelect: 'none',
      }}>
      <span style={{ fontSize: 14, width: 18, textAlign: 'center', opacity: 0.8 }}>{icon}</span>
      {label}
    </div>
  )
}

function EditMenuItem({ label, shortcut, onClick, disabled = false, disabledReason = '' }: { label: string; shortcut?: string; onClick: () => void; disabled?: boolean; disabledReason?: string }) {
  const [hovered, setHovered] = useState(false)
  return (
    <div
      onClick={() => { if (!disabled) onClick() }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title={disabled ? disabledReason : undefined}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14,
        padding: '8px 14px', margin: '0 4px', borderRadius: 6,
        cursor: disabled ? 'not-allowed' : 'pointer',
        background: !disabled && hovered ? 'var(--bg-hover)' : 'transparent',
        color: disabled ? 'var(--text-secondary)' : (hovered ? 'var(--text-primary)' : 'var(--text-body)'),
        opacity: disabled ? 0.7 : 1,
        fontSize: 13, fontWeight: 500, userSelect: 'none',
        transition: 'background 0.12s, color 0.12s',
      }}>
      <span>{label}</span>
      {shortcut && <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>{shortcut}</span>}
    </div>
  )
}
