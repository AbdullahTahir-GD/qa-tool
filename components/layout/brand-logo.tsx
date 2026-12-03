'use client'
// ─────────────────────────────────────────────────────
// Animated Testra logo: the "T" medallion (public/testra-logo.png) with a slowly
// spinning gradient ring, a breathing glow and a periodic light sweep.
// Falls back to a gradient "T" tile if the PNG can't load.
// `BrandWordmark` gives the "Testra" text a soft colour shimmer.
// ─────────────────────────────────────────────────────
import React, { useState } from 'react'

export function BrandLogo({ size = 38, children }: { size?: number; children?: React.ReactNode }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="tlogo" style={{ width: size, height: size }}>
      <style>{LOGO_CSS}</style>
      <span className="tlogo-glow" aria-hidden />
      <span className="tlogo-ring" aria-hidden />
      <span className="tlogo-disc">
        {!failed ? (
          // The PNG has a soft background around the medallion: zoom in and nudge down so
          // the circle crop shows just the medallion (same blue recolour as before).
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/testra-logo.png" alt="Testra" className="tlogo-img" onError={() => setFailed(true)} draggable={false} />
        ) : (
          <span className="tlogo-fallback" style={{ fontSize: Math.round(size * 0.42) }}>T</span>
        )}
        <span className="tlogo-sheen" aria-hidden />
      </span>
      {children}
    </span>
  )
}

export function BrandWordmark({ children = 'Testra', style, base }: {
  children?: React.ReactNode
  style?: React.CSSProperties
  /** Main text colour (default: theme text colour) */
  base?: string
}) {
  return (
    <span className="tlogo-word" style={{ ...style, ...(base ? { ['--tw-base' as string]: base } : null) }}>
      <style>{LOGO_CSS}</style>
      {children}
    </span>
  )
}

const LOGO_CSS = `
.tlogo{
  position:relative; display:inline-block; flex-shrink:0; border-radius:50%;
  transition:transform .35s cubic-bezier(.3,1.5,.5,1);
}
.tlogo:hover{ transform:translateY(-1px) scale(1.06) }

/* breathing glow behind the medallion */
.tlogo-glow{
  position:absolute; inset:-18%; border-radius:50%; pointer-events:none; z-index:0;
  background:radial-gradient(closest-side, rgba(56,189,248,.55), rgba(99,102,241,.28) 55%, transparent 75%);
  filter:blur(5px); opacity:.55; animation:tlogo-breathe 3.6s ease-in-out infinite;
}
.tlogo:hover .tlogo-glow{ opacity:.95 }

/* spinning gradient ring (a conic gradient masked to a thin circle) */
.tlogo-ring{
  position:absolute; inset:-2.5px; border-radius:50%; pointer-events:none; z-index:1;
  background:conic-gradient(from 0deg, #38bdf8, #6366f1, #a855f7, #ec4899 55%, #38bdf8 70%, #22d3ee 85%, #38bdf8);
  -webkit-mask:radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px));
          mask:radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px));
  animation:tlogo-spin 6s linear infinite;
}
.tlogo:hover .tlogo-ring{ animation-duration:1.6s }

/* the medallion itself, cropped to a circle */
.tlogo-disc{
  position:absolute; inset:0; border-radius:50%; overflow:hidden; z-index:2;
  background:#0b1630; box-shadow:inset 0 0 0 1px rgba(255,255,255,.06), 0 2px 10px rgba(2,6,23,.45);
}
.tlogo-img{
  width:100%; height:100%; display:block; object-fit:contain; user-select:none;
  transform:translateY(5.5%) scale(1.62);
  filter:hue-rotate(185deg) saturate(1.2) brightness(1.04);
}
.tlogo-fallback{
  width:100%; height:100%; display:flex; align-items:center; justify-content:center;
  color:#fff; font-weight:900; background:linear-gradient(135deg,#0ea5e9,#6366f1);
}

/* light sweep across the medallion every few seconds */
.tlogo-sheen{
  position:absolute; inset:-30%; pointer-events:none;
  background:linear-gradient(115deg, transparent 40%, rgba(255,255,255,.42) 50%, transparent 60%);
  transform:translateX(-75%); animation:tlogo-sheen 5s ease-in-out infinite;
}
.tlogo:hover .tlogo-sheen{ animation-duration:1.4s }

/* "Testra" wordmark: a soft sky → violet shimmer passes through once on load and again on hover
   (not looped: a text shimmer repaints on every frame while it runs) */
.tlogo-word{
  --tw-base:var(--text-primary);
  background:linear-gradient(100deg, var(--tw-base) 0%, var(--tw-base) 38%, #38bdf8 46%, #a855f7 52%, var(--tw-base) 60%, var(--tw-base) 100%);
  background-size:300% 100%; background-position:100% 0;
  -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent; color:transparent;
  animation:tlogo-word 1.8s ease-in-out .8s 1 backwards;
  /* Pacifico's swashes overhang the box: a little padding keeps them inside the painted area */
  padding:0 .12em; margin:0 -.12em;
}

@keyframes tlogo-spin{ to{ transform:rotate(360deg) } }
@keyframes tlogo-breathe{ 0%,100%{ transform:scale(.92); opacity:.45 } 50%{ transform:scale(1.04); opacity:.75 } }
@keyframes tlogo-sheen{ 0%,62%{ transform:translateX(-75%) } 90%,100%{ transform:translateX(75%) } }
.tlogo-word:hover{ animation:tlogo-word-h 1.4s ease-in-out 1 }
@keyframes tlogo-word{ from{ background-position:100% 0 } to{ background-position:0% 0 } }
@keyframes tlogo-word-h{ from{ background-position:100% 0 } to{ background-position:0% 0 } }
@media (prefers-reduced-motion: reduce){
  .tlogo, .tlogo-glow, .tlogo-ring, .tlogo-sheen, .tlogo-word{ animation:none !important; transition:none !important }
}
`
