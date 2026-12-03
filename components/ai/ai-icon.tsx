'use client'
// ─────────────────────────────────────────────────────
// Testra AI mark: three sparkles with the sky → indigo → violet AI gradient.
// `mono` draws it in currentColor (e.g. white on a gradient badge).
// ─────────────────────────────────────────────────────
import React, { useId } from 'react'

export const AI_GRADIENT = 'linear-gradient(135deg, #38bdf8 0%, #6366f1 55%, #a855f7 100%)'

export function AiSparkIcon({ size = 16, mono = false, animated = false, className, style }: {
  size?: number
  mono?: boolean
  /** Sparkles twinkle one after another */
  animated?: boolean
  className?: string
  style?: React.CSSProperties
}) {
  const id = 'tai-g' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const fill = mono ? 'currentColor' : `url(#${id})`
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={style} aria-hidden focusable="false"
      className={[className, animated ? 'tai-spark-anim' : ''].filter(Boolean).join(' ') || undefined}>
      {animated && <style>{SPARK_CSS}</style>}
      {!mono && (
        <defs>
          <linearGradient id={id} x1="3" y1="2" x2="21" y2="20" gradientUnits="userSpaceOnUse">
            <stop stopColor="#38bdf8" />
            <stop offset="0.55" stopColor="#818cf8" />
            <stop offset="1" stopColor="#c084fc" />
          </linearGradient>
        </defs>
      )}
      {/* main sparkle */}
      <path className="tai-sp tai-sp1" d="M10 2.5c.4 3.9 3.1 6.6 7 7-3.9.4-6.6 3.1-7 7-.4-3.9-3.1-6.6-7-7 3.9-.4 6.6-3.1 7-7Z" fill={fill} />
      {/* small sparkle, bottom right */}
      <path className="tai-sp tai-sp2" d="M18.5 13.5c.2 1.9 1.1 2.8 3 3-1.9.2-2.8 1.1-3 3-.2-1.9-1.1-2.8-3-3 1.9-.2 2.8-1.1 3-3Z" fill={fill} opacity="0.9" />
      {/* tiny sparkle, top right */}
      <path className="tai-sp tai-sp3" d="M18.5 2.5c.15 1.2.8 1.85 2 2-1.2.15-1.85.8-2 2-.15-1.2-.8-1.85-2-2 1.2-.15 1.85-.8 2-2Z" fill={fill} opacity="0.75" />
    </svg>
  )
}

// Each sparkle grows, glints and settles in turn, so the icon "twinkles" in a loop
const SPARK_CSS = `
.tai-spark-anim .tai-sp{ transform-box:fill-box; transform-origin:center; animation:tai-sp-twinkle 2.4s ease-in-out infinite }
.tai-spark-anim .tai-sp1{ animation-name:tai-sp-main }
.tai-spark-anim .tai-sp2{ animation-delay:.45s }
.tai-spark-anim .tai-sp3{ animation-delay:.9s }
@keyframes tai-sp-main{
  0%,100%{ transform:scale(1) rotate(0deg) }
  45%{ transform:scale(.86) rotate(0deg) }
  60%{ transform:scale(1.08) rotate(14deg) }
  75%{ transform:scale(1) rotate(0deg) }
}
@keyframes tai-sp-twinkle{
  0%,100%{ transform:scale(1); opacity:.9 }
  30%{ transform:scale(.35); opacity:.25 }
  55%{ transform:scale(1.25); opacity:1 }
  75%{ transform:scale(1); opacity:.9 }
}
@media (prefers-reduced-motion: reduce){ .tai-spark-anim .tai-sp{ animation:none !important } }
`

/** Toolbar button that opens the AI pop-up (script page header) */
export function AiGenerateButton({ onClick }: { onClick: () => void }) {
  return (
    <>
      <style>{BUTTON_CSS}</style>
      {/* data-editmenu + stopPropagation: like the Edit menu, clicking this keeps the selected test case selected */}
      <button
        type="button"
        data-editmenu
        className="tai-launch"
        onClick={e => { e.stopPropagation(); onClick() }}
        title="Paste a document or just ask, and let AI write test cases"
      >
        <AiSparkIcon size={15} animated className="tai-launch-icon" />
        <span>Generate with AI</span>
      </button>
    </>
  )
}

const BUTTON_CSS = `
.tai-launch{
  position:relative; overflow:hidden; flex-shrink:0;
  display:inline-flex; align-items:center; gap:6px;
  font-size:12.5px; font-weight:650; letter-spacing:-0.1px; font-family:inherit;
  color:var(--text-primary); cursor:pointer;
  padding:5px 13px 5px 10px; border-radius:9px;
  border:1px solid transparent;
  background:
    linear-gradient(var(--bg-surface), var(--bg-surface)) padding-box,
    linear-gradient(135deg, rgba(56,189,248,.85), rgba(99,102,241,.75) 55%, rgba(168,85,247,.85)) border-box;
  box-shadow:0 0 0 0 rgba(99,102,241,0), 0 2px 10px rgba(99,102,241,.12);
  transition:box-shadow .2s ease, transform .2s ease;
}
.tai-launch:hover{
  transform:translateY(-1px);
  box-shadow:0 0 0 3px rgba(99,102,241,.14), 0 6px 20px rgba(99,102,241,.28);
}
.tai-launch:active{ transform:translateY(0) }
.tai-launch:focus-visible{ outline:none; box-shadow:0 0 0 3px rgba(99,102,241,.35) }
.tai-launch::after{
  content:''; position:absolute; inset:0; pointer-events:none;
  background:linear-gradient(105deg, transparent 35%, rgba(255,255,255,.16) 50%, transparent 65%);
  transform:translateX(-120%);
}
.tai-launch:hover::after{ transition:transform .7s ease; transform:translateX(120%) }
.tai-launch-icon{ transition:transform .35s cubic-bezier(.3,1.6,.5,1) }
.tai-launch:hover .tai-launch-icon{ transform:rotate(18deg) scale(1.12) }
@media (prefers-reduced-motion: reduce){
  .tai-launch, .tai-launch-icon, .tai-launch::after{ transition:none !important }
}
`
