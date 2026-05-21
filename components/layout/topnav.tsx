'use client'
import { usePathname } from 'next/navigation'
import { useSidebar } from '@/components/providers/sidebar-context'
import { useTheme } from '@/components/providers/theme-provider'
import { peekCache, getProjects as getProjectsDB, getProjectById, getScripts as getScriptsDB, type Project, type Script } from '@/lib/db'
import { useEffect, useState } from 'react'
import { LayoutGrid, FolderKanban, Users, Layers, ChevronRight } from 'lucide-react'

const PAGE_META: Record<string, { label: string; icon: React.ReactNode; color?: string }> = {
  '/dashboard': { label: 'Dashboard',   icon: <LayoutGrid   size={15} strokeWidth={2} /> },
  '/projects':  { label: 'Projects',    icon: <FolderKanban size={15} strokeWidth={2} /> },
  '/team':      { label: 'Team',        icon: <Users        size={15} strokeWidth={2} />, color: '#0ea5e9' },
}

export function TopnavContent() {
  const pathname  = usePathname()
  const { open, toggle } = useSidebar()
  const [projectName, setProjectName] = useState<string | null>(null)
  const [scriptName, setScriptName] = useState<string | null>(null)

  useEffect(() => {
    const projMatch = pathname.match(/\/projects\/([^/]+)/)
    if (projMatch) {
      const projId = projMatch[1]
      const cached = peekCache<Project[]>('projects')
      if (cached) {
        const found = cached.find(p => p.id === projId)
        if (found) {
          setProjectName(found.name)
        } else {
          // Not in personal cache — could be a team project, fetch directly
          getProjectById(projId).then(p => setProjectName(p?.name ?? null)).catch(() => setProjectName(null))
        }
      } else {
        getProjectsDB().then(projects => {
          const found = projects.find(p => p.id === projId)
          if (found) {
            setProjectName(found.name)
          } else {
            // Not in personal projects — try fetching team project by ID
            return getProjectById(projId).then(p => setProjectName(p?.name ?? null))
          }
        }).catch(() => setProjectName(null))
      }
    } else {
      setProjectName(null)
    }
    const scriptMatch = pathname.match(/\/plan\/([^/]+)\/script\/([^/]+)/)
    if (scriptMatch) {
      const planId = scriptMatch[1]
      const scriptId = scriptMatch[2]
      // Try in-memory cache first (instant, already populated from plan page)
      const cached = peekCache<Script[]>(`scripts:${planId}`)
      if (cached) {
        setScriptName(cached.find(s => s.id === scriptId)?.name ?? null)
      } else {
        getScriptsDB(planId).then(scripts => {
          setScriptName(scripts.find(s => s.id === scriptId)?.name ?? null)
        }).catch(() => setScriptName(null))
      }
    } else {
      setScriptName(null)
    }
  }, [pathname])

  const meta = PAGE_META[pathname] ?? null
  const isProject = pathname.includes('/projects/')
  const isScript  = pathname.includes('/script/')

  return (
    <>
      {/* Hamburger — animates to × when sidebar open */}
      <button
        onClick={toggle}
        title={open ? 'Collapse sidebar' : 'Expand sidebar'}
        style={{
          display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: 0,
          width: 34, height: 34, marginRight: 10,
          background: 'none', border: 'none', cursor: 'pointer',
          borderRadius: 8, flexShrink: 0, transition: 'background 0.15s', position: 'relative',
        }}
        onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg-elevated)')}
        onMouseLeave={e => (e.currentTarget.style.background = 'none')}
      >
        <span style={{
          display: 'block', width: 16, height: 2,
          background: 'var(--text-secondary)', borderRadius: 2,
          position: 'absolute',
          transition: 'transform 0.22s ease, opacity 0.22s ease, top 0.22s ease',
          top: open ? '50%' : 'calc(50% - 5px)',
          transform: open ? 'translateY(-50%) rotate(45deg)' : 'translateY(0)',
        }} />
        <span style={{
          display: 'block', width: 12, height: 2,
          background: 'var(--text-secondary)', borderRadius: 2,
          position: 'absolute', top: '50%',
          transition: 'opacity 0.15s ease, transform 0.15s ease',
          opacity: open ? 0 : 1,
          transform: open ? 'scaleX(0)' : 'translateY(-50%)',
        }} />
        <span style={{
          display: 'block', width: 16, height: 2,
          background: 'var(--text-secondary)', borderRadius: 2,
          position: 'absolute',
          transition: 'transform 0.22s ease, opacity 0.22s ease, top 0.22s ease',
          top: open ? '50%' : 'calc(50% + 3px)',
          transform: open ? 'translateY(-50%) rotate(-45deg)' : 'translateY(0)',
        }} />
      </button>

      {/* Mini brand when sidebar closed */}
      {!open && (
        <div style={{ display:'flex', alignItems:'center', gap:8, marginRight:14, paddingRight:14, borderRight:'1px solid var(--border-strong)' }}>
          <span style={{ width:38, height:38, borderRadius:10, overflow:'hidden', flexShrink:0, display:'inline-block' }}>
            <img
              src="/testra-logo.png"
              alt="Testra"
              onError={e => {
                e.currentTarget.style.display = 'none'
                const parent = e.currentTarget.parentElement as HTMLElement | null
                const f = parent?.nextElementSibling as HTMLElement | null
                if (parent) parent.style.display = 'none'
                if (f) f.style.display = 'flex'
              }}
              style={{ width:'100%', height:'100%', objectFit:'contain', display:'block', transform:'scale(1.45)', filter:'hue-rotate(185deg) saturate(1.15)' }}
            />
          </span>
          <div style={{
            width:38, height:38, borderRadius:10, flexShrink:0,
            background:'linear-gradient(135deg,#f59e0b 0%,#f97316 60%,#ef4444 100%)',
            display:'none', alignItems:'center', justifyContent:'center',
            boxShadow:'0 2px 8px rgba(249,115,22,0.50)',
          }}>
            <span style={{ color:'white', fontWeight:900, fontSize:14 }}>T</span>
          </div>
          <span style={{ fontFamily:"'Pacifico', cursive", fontWeight:400, fontSize:18, color:'var(--text-primary)', letterSpacing:'0' }}>Testra</span>
        </div>
      )}

      {/* Breadcrumb / Title */}
      <div style={{ display:'flex', alignItems:'center', gap:5 }}>
        {meta ? (
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <span style={{ color: meta.color ?? 'var(--accent)', opacity:0.90, display:'flex' }}>{meta.icon}</span>
            <span style={{ fontSize:14, fontWeight:700, color:'var(--text-primary)', letterSpacing:'-0.2px' }}>{meta.label}</span>
          </div>
        ) : isProject ? (
          <div style={{ display:'flex', alignItems:'center', gap:4 }}>
            <Layers size={13} color="var(--text-dim)" strokeWidth={2} style={{ flexShrink:0, display:'block' }} />
            <span style={{ fontSize:13, color:'var(--text-dim)', fontWeight:500, lineHeight:1.5 }}>Projects</span>
            <ChevronRight size={13} color="var(--border-strong)" strokeWidth={2.5} style={{ flexShrink:0, display:'block' }} />
            {projectName && (
              <span style={{ fontSize:13, fontWeight:700, color:'var(--text-primary)', lineHeight:1.5, maxWidth:200, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                {projectName}
              </span>
            )}
            {isScript && scriptName && (
              <>
                <ChevronRight size={13} color="var(--border-strong)" strokeWidth={2.5} style={{ flexShrink:0, display:'block' }} />
                <span style={{ fontSize:13, fontWeight:600, color:'var(--accent)', lineHeight:1.5, maxWidth:160, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{scriptName}</span>
              </>
            )}
          </div>
        ) : (
          <span style={{ fontSize:14, fontWeight:700, color:'var(--text-primary)' }}>Testra</span>
        )}
      </div>

      <div style={{ marginLeft:'auto', display:'flex', alignItems:'center', gap:8 }}>
        <ThemeToggle />
      </div>
    </>
  )
}

function ThemeToggle() {
  const { theme, toggle } = useTheme()

  return (
    <button
      onClick={toggle}
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        width: 34, height: 34,
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border-strong)',
        borderRadius: 9,
        cursor: 'pointer',
        fontSize: 16, lineHeight: 1,
        color: 'var(--text-secondary)',
        transition: 'all 0.15s',
      }}
      onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-depth)'; e.currentTarget.style.borderColor = 'var(--border-accent)'; e.currentTarget.style.color = 'var(--text-primary)' }}
      onMouseLeave={e => { e.currentTarget.style.background = 'var(--bg-elevated)'; e.currentTarget.style.borderColor = 'var(--border-strong)'; e.currentTarget.style.color = 'var(--text-secondary)' }}>
      {theme === 'dark' ? '☀' : '☽'}
    </button>
  )
}
