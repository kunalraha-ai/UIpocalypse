import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, loadProject, saveProject, routeParts, isLocalTarget, targetHost, looksLikeProdTarget, issueVerdicts, type Report, type RunRow, type Status, type StaticIssue, type Graph, type Diff, type JobEvent, type Monitor } from './api'

/* ============ design system: the Loop (Found → Fixed → Verified → Pinned) ============ */
const LOOP_STEPS: Array<[IconName, string, string]> = [
  ['search', 'Found', 'the swarm observed it'],
  ['bolt', 'Fixed', 'your coding agent applied the fix'],
  ['check', 'Verified', 'verify_fix replayed it — gone'],
  ['file', 'Pinned', 'a regression test you own'],
]

/** the signature component: on the landing story, the report, and every finding */
function LoopStepper({ stage, compact }: { stage: number; compact?: boolean }) {
  // stage: -1 none observed · 0 found · 1 fixed · 2 verified · 3 pinned
  if (compact) {
    return <div className="loop-compact">
      {LOOP_STEPS.map(([icon, name], i) => <div key={name} className={`loop-step ${i <= stage ? (i < stage || stage === 3 ? 'done' : 'current') : ''}`}>
        <span className="loop-dot"><Icon name={icon} size={compact ? 12 : 15}/></span>
      </div>)}
    </div>
  }
  return <div className="loop">
    {LOOP_STEPS.map(([icon, name, hint], i) => {
      const state = i < stage || (i === stage && stage === 3) ? 'done' : i === stage ? 'current' : ''
      return <div className={`loop-step ${state}`} key={name}>
        <span className="loop-dot"><Icon name={icon} size={15}/></span>
        <b>{name}</b>
        <small>{hint}</small>
      </div>
    })}
  </div>
}

/** scroll-triggered reveals — one global observer, respects reduced motion */
function useReveal() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.querySelectorAll('.reveal').forEach((el) => el.classList.add('in'))
      return
    }
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }),
      { threshold: 0.12 },
    )
    document.querySelectorAll('.reveal:not(.in)').forEach((el) => io.observe(el))
    return () => io.disconnect()
  })
}

/** count-up for sample numbers — clearly labeled data, animated delivery */
function CountUp({ to, suffix, ms = 1200 }: { to: number; suffix?: string; ms?: number }) {
  const [n, setN] = useState(0)
  const ref = useRef<HTMLSpanElement>(null)
  const started = useRef(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting || started.current) return
      started.current = true
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setN(to); return }
      const t0 = performance.now()
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / ms)
        setN(Math.round(to * (1 - Math.pow(1 - p, 3))))
        if (p < 1) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }, { threshold: 0.4 })
    io.observe(el)
    return () => io.disconnect()
  }, [to, ms])
  return <span ref={ref}>{n}{suffix}</span>
}

/** SAFETY STATUS BAR — always visible on every app screen */
function SafetyStatusBar({ project }: { project: { url: string; path?: string } | null }) {
  const [status, setStatus] = useState<Status | null>(null)
  useEffect(() => { api.status().then(setStatus).catch(() => {}) }, [])
  const target = project?.url ?? ''
  const local = target ? isLocalTarget(target) : true
  const free = status?.memoryFreeBytes ? Math.round(status.memoryFreeBytes / 1024 ** 3) : null
  const ram = status?.machine?.ramBytes ? Math.round(status.machine.ramBytes / 1024 ** 3) : null
  return <div className="safety-bar" aria-label="Safety status">
    <span className="sb sb-ok" title="The target the swarm will click through"><b>target</b> {target ? `${local ? 'test copy' : 'live'} · ${targetHost(target) || 'localhost'}` : 'not set'}</span>
    <span className={`sb ${local ? 'sb-ok' : 'sb-warn'}`}><b>test copy</b> {local ? 'yes' : 'no'}</span>
    <span className="sb sb-off"><b>LLM</b> {status ? (status.llmModeOn ? 'redacted summaries only' : 'fully local') : '…'}</span>
    <span className="sb sb-ok"><b>destructive</b> {status?.destructiveOptIn ? 'OPTED IN' : 'skipped'}</span>
    <span className="sb sb-off"><b>memory</b> {free !== null ? `${free} GB free of ${ram}` : '…'}{status?.jobsRunning ? ` · ${status.jobsRunning} run in progress` : ''}</span>
  </div>
}

type IconName =
  | 'arrow' | 'bolt' | 'bot' | 'check' | 'code' | 'copy' | 'eye' | 'file'
  | 'graph' | 'grid' | 'lock' | 'menu' | 'moon' | 'play' | 'plus' | 'report'
  | 'search' | 'settings' | 'shield' | 'spark' | 'stop' | 'sun' | 'terminal'
  | 'user' | 'warning' | 'x'

const iconPaths: Record<IconName, ReactNode> = {
  arrow: <><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></>,
  bolt: <path d="m13 2-9 12h7l-1 8 9-12h-7z"/>,
  bot: <><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M8 12h.01M16 12h.01M8 16h8"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  code: <><path d="m8 9-4 3 4 3M16 9l4 3-4 3M14 5l-4 14"/></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12"/><circle cx="12" cy="12" r="2.5"/></>,
  file: <><path d="M6 2h8l4 4v16H6z"/><path d="M14 2v5h5M9 13h6M9 17h4"/></>,
  graph: <><circle cx="5" cy="16" r="2"/><circle cx="12" cy="6" r="2"/><circle cx="19" cy="14" r="2"/><path d="m6 14 5-6M14 7l4 5M7 16h10"/></>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></>,
  menu: <><path d="M4 7h16M4 12h16M4 17h16"/></>,
  moon: <path d="M20 15.5A8 8 0 0 1 8.5 4 8 8 0 1 0 20 15.5z"/>,
  play: <path d="m8 5 11 7-11 7z"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  report: <><path d="M5 3h14v18H5z"/><path d="M9 8h6M9 12h6M9 16h3"/></>,
  search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H3v-4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6V3h4v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1z"/></>,
  shield: <><path d="M12 2 4 5v6c0 5 3.5 9 8 11 4.5-2 8-6 8-11V5z"/><path d="m8.5 12 2.2 2.2 4.8-5"/></>,
  spark: <path d="m12 2 1.5 6.5L20 10l-6.5 1.5L12 18l-1.5-6.5L4 10l6.5-1.5z"/>,
  stop: <rect x="6" y="6" width="12" height="12" rx="1"/>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
  terminal: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/></>,
  user: <><circle cx="12" cy="8" r="4"/><path d="M4 21c.5-4 3-6 8-6s7.5 2 8 6"/></>,
  warning: <><path d="M12 3 2 21h20z"/><path d="M12 9v5M12 18h.01"/></>,
  x: <path d="m6 6 12 12M18 6 6 18"/>,
}

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{iconPaths[name]}</svg>
}

const route = () => window.location.hash.slice(1) || '/'
function navigate(to: string) { window.location.hash = to }

function Button({ children, to, variant = 'primary', icon, type = 'button', disabled, onClick }: {
  children: ReactNode; to?: string; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; icon?: IconName;
  type?: 'button' | 'submit'; disabled?: boolean; onClick?: () => void
}) {
  const cls = `btn btn-${variant}`
  if (to) return <a className={cls} href={`#${to}`}>{children}{icon && <Icon name={icon}/>}</a>
  return <button className={cls} type={type} disabled={disabled} onClick={onClick}>{children}{icon && <Icon name={icon}/>}</button>
}

function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral'|'critical'|'high'|'medium'|'good'|'blue' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

function Card({ children, className = '', interactive = false }: { children: ReactNode; className?: string; interactive?: boolean }) {
  return <div className={`card ${interactive ? 'card-interactive' : ''} ${className}`}>{children}</div>
}

function Logo({ compact = false }: { compact?: boolean }) {
  return <a href="#/" className="logo" aria-label="UIpocalypse home">
    <span className="logo-mark">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="9"/>
        <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>
        <line x1="12" y1="1.5" x2="12" y2="5"/>
        <line x1="12" y1="19" x2="12" y2="22.5"/>
        <line x1="1.5" y1="12" x2="5" y2="12"/>
        <line x1="19" y1="12" x2="22.5" y2="12"/>
      </svg>
    </span>
    {!compact && <span>UI<span>pocalypse</span></span>}
  </a>
}

/** panel-collapse icon — the [█| ] pattern used by ChatGPT, Gemini, Notion */
function PanelIcon({ open }: { open: boolean }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform var(--t) var(--ease)', transform: open ? 'rotate(0deg)' : 'rotate(180deg)' }}>
    <rect x="3" y="4" width="18" height="16" rx="3"/>
    <line x1="15" y1="4" x2="15" y2="20"/>
    {open && <rect x="5.5" y="7" width="7" height="10" rx="1" fill="currentColor" opacity="0.2" stroke="none"/>}
  </svg>
}

function ThemeToggle({ theme, setTheme }: { theme: string; setTheme: (x: string) => void }) {
  return <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
    <Icon name={theme === 'dark' ? 'sun' : 'moon'}/>
  </button>
}

const nav = [
  ['How it works', '/how-it-works'], ['Features', '/features'], ['Personas', '/personas'],
  ['Safety', '/safety'], ['Docs', '/docs'], ['Pricing', '/pricing'],
]

function MarketingHeader({ theme, setTheme }: { theme: string; setTheme: (x: string) => void }) {
  const [open, setOpen] = useState(false)
  return <header className="site-header">
    <div className="nav-wrap">
      <Logo/>
      <nav className={`main-nav ${open ? 'open' : ''}`} aria-label="Main navigation">
        {nav.map(([label, to]) => <a key={to} href={`#${to}`} onClick={() => setOpen(false)}>{label}</a>)}
      </nav>
      <div className="nav-actions">
        <ThemeToggle theme={theme} setTheme={setTheme}/>
        <Button to="/app/projects" variant="ghost">App preview</Button>
        <Button to="/early-access">Get early access</Button>
        <button className="icon-btn mobile-menu" aria-label="Toggle menu" onClick={() => setOpen(!open)}><Icon name={open ? 'x' : 'menu'}/></button>
      </div>
    </div>
  </header>
}

function Footer() {
  return <footer className="footer">
    <div className="footer-grid">
      <div><Logo/><p>Break it here, not in production.</p><Badge tone="blue">Private beta</Badge></div>
      <div><strong>Product</strong><a href="#/features">Features</a><a href="#/personas">Personas</a><a href="#/safety">Safety</a><a href="#/benchmarks">Benchmarks</a></div>
      <div><strong>Learn</strong><a href="#/docs">Documentation</a><a href="#/blog">Changelog</a><a href="#/about">About & contact</a><a href="#/badge">Badge</a></div>
      <div><strong>Legal</strong><a href="#/terms">Terms</a><a href="#/privacy">Privacy</a><a href="#/404">404 page</a></div>
    </div>
    <div className="footer-bottom"><span>© 2025 UIpocalypse. Preview content.</span><span>Designed for test copies, never production.</span></div>
  </footer>
}

function MarketingShell({ children, theme, setTheme }: { children: ReactNode; theme: string; setTheme: (x: string) => void }) {
  return <><MarketingHeader theme={theme} setTheme={setTheme}/><main>{children}</main><Footer/></>
}

function Eyebrow({ children }: { children: ReactNode }) { return <div className="eyebrow"><span/> {children}</div> }
function SectionTitle({ eyebrow, title, copy, center = false }: { eyebrow?: string; title: string; copy?: string; center?: boolean }) {
  return <div className={`section-title ${center ? 'center' : ''}`}>
    {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}<h2>{title}</h2>{copy && <p>{copy}</p>}
  </div>
}

/** Sample findings cycled in the hero feed — clearly illustrative. */
const SWARM_SAMPLES = [
  { title: 'Double submit on POST /api/credits/buy', where: 'checkout · 2 requests 84ms apart', conf: 'high conf' },
  { title: 'Dead control: “Export data”', where: '/settings · 91 clicks, zero effect', conf: 'high conf' },
  { title: 'Garbage paste crashes the notes form', where: '/notes · 10k-char payload', conf: 'medium conf' },
  { title: 'Single-use coupon redeemed twice', where: 'POST /api/coupons/redeem · race', conf: 'high conf' },
  { title: 'Infinite spinner on slow networks', where: '/orders · request never settles', conf: 'medium conf' },
]

/**
 * The landing-page swarm visual: a live-feeling canvas of wandering agents
 * (persona-colored dots that click — ripples — and stay loosely connected),
 * a ticking stats bar, and a rotating sample-finding feed. Static under
 * prefers-reduced-motion. All sample data is labeled.
 */
function SwarmVisual() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const reduced = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const [steps, setSteps] = useState(reduced ? 847 : 0)
  const [feed, setFeed] = useState(() =>
    reduced ? [{ ...SWARM_SAMPLES[0]! }, { ...SWARM_SAMPLES[1]! }, { ...SWARM_SAMPLES[2]! }] : [] as typeof SWARM_SAMPLES,
  )

  // canvas: agents wander, click (ripples), connect when close
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const cssVar = (name: string) => getComputedStyle(canvas).getPropertyValue(name).trim() || '#888'
    let colors = { purple: cssVar('--swarm-purple'), lime: cssVar('--swarm-lime'), alert: cssVar('--swarm-alert') }
    const colorTimer = setInterval(() => { colors = { purple: cssVar('--swarm-purple'), lime: cssVar('--swarm-lime'), alert: cssVar('--swarm-alert') } }, 2000)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let W = 0, H = 0
    const fit = () => {
      W = canvas.clientWidth; H = canvas.clientHeight
      canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(canvas)
    type Agent = { x: number; y: number; vx: number; vy: number; c: string; nextClick: number }
    const palette = () => [colors.purple, colors.lime, colors.alert]
    const agents: Agent[] = Array.from({ length: 14 }, (_, i) => ({
      x: 0.08 + Math.random() * 0.84,
      y: 0.08 + Math.random() * 0.84,
      vx: (Math.random() - 0.5) * 0.004,
      vy: (Math.random() - 0.5) * 0.004,
      c: palette()[i % 3]!,
      nextClick: 60 + Math.random() * 200,
    }))
    const ripples: Array<{ x: number; y: number; r: number; c: string }> = []
    let raf = 0
    const draw = () => {
      ctx.clearRect(0, 0, W, H)
      for (let i = 0; i < agents.length; i++) {
        for (let j = i + 1; j < agents.length; j++) {
          const a = agents[i]!, b = agents[j]!
          const dx = (a.x - b.x) * W, dy = (a.y - b.y) * H
          const d = Math.hypot(dx, dy)
          if (d < 70) {
            ctx.strokeStyle = a.c
            ctx.globalAlpha = 0.14 * (1 - d / 70)
            ctx.beginPath(); ctx.moveTo(a.x * W, a.y * H); ctx.lineTo(b.x * W, b.y * H); ctx.stroke()
          }
        }
      }
      ctx.globalAlpha = 1
      for (const a of agents) {
        if (!reduced) {
          a.vx += (Math.random() - 0.5) * 0.0006
          a.vy += (Math.random() - 0.5) * 0.0006
          a.vx = Math.max(-0.006, Math.min(0.006, a.vx)); a.vy = Math.max(-0.006, Math.min(0.006, a.vy))
          a.x += a.vx; a.y += a.vy
          if (a.x < 0.03 || a.x > 0.97) { a.vx *= -1; a.x = Math.max(0.03, Math.min(0.97, a.x)) }
          if (a.y < 0.03 || a.y > 0.97) { a.vy *= -1; a.y = Math.max(0.03, Math.min(0.97, a.y)) }
          if (--a.nextClick <= 0) { a.nextClick = 80 + Math.random() * 240; ripples.push({ x: a.x, y: a.y, r: 0, c: a.c }) }
        }
        ctx.fillStyle = a.c
        ctx.beginPath(); ctx.arc(a.x * W, a.y * H, 3, 0, Math.PI * 2); ctx.fill()
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i]!
        r.r += 1.1
        ctx.strokeStyle = r.c
        ctx.globalAlpha = Math.max(0, 1 - r.r / 24)
        ctx.beginPath(); ctx.arc(r.x * W, r.y * H, r.r, 0, Math.PI * 2); ctx.stroke()
        if (r.r > 24) ripples.splice(i, 1)
      }
      ctx.globalAlpha = 1
      if (!reduced) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); ro.disconnect(); clearInterval(colorTimer) }
  }, [reduced])

  // stats tick + finding feed rotation
  useEffect(() => {
    if (reduced) return
    let n = 0
    const tick = setInterval(() => {
      setSteps((s) => s + 37 + Math.floor(Math.random() * 40))
      if (++n % 2 === 0) {
        setFeed((f) => {
          const next = SWARM_SAMPLES[(Math.floor(n / 2)) % SWARM_SAMPLES.length]!
          return [next, ...f].slice(0, 3)
        })
      }
    }, 1300)
    return () => clearInterval(tick)
  }, [reduced])

  const current = feed[0]
  const prev = feed.slice(1)

  return <div className="swarm-card" aria-label="Illustration of bot agents testing an application">
    <div className="swarm-bar">
      <span className="swarm-dot" />
      <span>uipocalypse · localhost:3000</span>
      <span className="swarm-chip">Test copy</span>
    </div>
    <div className="swarm-stage"><canvas ref={canvasRef} /></div>
    <div className="swarm-stats">
      <span>Agents <b>14</b></span>
      <span>Steps <b>{steps}</b></span>
      <span>Findings <b>{feed.length}</b></span>
      <span className="swarm-tag">Sample data</span>
    </div>
    <div className="swarm-feed">
      {current && (
        <div className="swarm-finding" key={current.title + feed.length}>
          <span className="swarm-finding__dot" />
          <span className="swarm-finding__title">{current.title}</span>
          <span className="swarm-finding__conf">{current.conf}</span>
          <span className="swarm-finding__where">{current.where}</span>
        </div>
      )}
      {!current && <div className="swarm-prev">agents are clicking everything…</div>}
      {prev.map((p, i) => <div className="swarm-prev" key={p.title + i}>{p.title}</div>)}
    </div>
  </div>
}

const features = [
  ['bot','viz-personas','Chaos personas','Purpose-built agents wander, double-click, paste garbage, abandon flows, and race each other.'],
  ['bolt','viz-barrier','Race barrier','Holds every matching write at the network boundary until all contexts arrive, then releases them in one tick.'],
  ['grid','viz-dbcopy','Safe database copy','A throwaway clone of your local Postgres per run — write testing lands somewhere disposable.'],
  ['shield','viz-authz','Authorization audit','Crawl as user A, replay A\'s resources as user B and a guest — flag data that crosses the line.'],
  ['graph','viz-coverage','State coverage','See which states, routes, and actions were reached, skipped, blocked, or remain unknown.'],
  ['spark','viz-prompts','Fix prompts','Copy evidence-rich prompts into Cursor, Claude Code, or the AI coding tool you already use.'],
  ['check','viz-verified','Verified fixes','verify_fix replays the exact finding against the app as it is now — fixed, still broken, or stale.'],
  ['file','viz-exported','Tests you own','Confirmed fixes export as Playwright tests. The stability gate refuses anything flaky.'],
] as const

/** bento mini-visuals — one micro-animation per feature, [sample] semantics */
function MiniViz({ kind }: { kind: string }) {
  if (kind === 'viz-personas') return <div className="viz" aria-hidden="true">
    <span className="viz-node viz-p1" style={{ left: 20, top: 54 }}>W</span>
    <span className="viz-node viz-p2" style={{ left: 80, top: 30 }}>D</span>
    <span className="viz-node viz-p3" style={{ left: 130, top: 70 }}>G</span>
    <span className="viz-node viz-p4" style={{ left: 30, top: 88 }}>A</span>
  </div>
  if (kind === 'viz-barrier') return <div className="viz" aria-hidden="true">
    <span className="viz-barrier"/>
    {[36, 58, 80].map(t => <span key={t} className="viz-lane" style={{ top: t }}/>)}
    {[36, 58, 80].map((t, i) => <span key={t} className="viz-r" style={{ top: t - 4, animationDelay: `${i * 0.35}s` }}/>)}
    <span className="viz-mono" style={{ left: 16, bottom: 8 }}>20 contexts [sample]</span>
  </div>
  if (kind === 'viz-dbcopy') return <div className="viz" aria-hidden="true">
    <span className="viz-db" style={{ left: 40, top: 40 }}/>
    <span className="viz-db dash" style={{ left: 150, top: 40 }}/>
    <span className="viz-copy"/>
    <span className="viz-chip" style={{ left: 130, bottom: 12 }}>clone ready [sample]</span>
  </div>
  if (kind === 'viz-authz') return <div className="viz" aria-hidden="true">
    {[0, 1, 2].map(r => [0, 1, 2].map(c => <span key={`${r}${c}`} className={`viz-mx ${r === 1 && c === 1 ? 'bad' : ''}`} style={{ left: 40 + c * 34, top: 30 + r * 34 }}><i/></span>))}
    <span className="viz-mono" style={{ left: 40, bottom: 8 }}>alice · bob · guest [sample]</span>
  </div>
  if (kind === 'viz-coverage') return <div className="viz" aria-hidden="true">
    <span className="viz-edge" style={{ left: 34, top: 34, width: 62, transform: 'rotate(18deg)' }}/>
    <span className="viz-edge" style={{ left: 96, top: 54, width: 54, transform: 'rotate(-30deg)' }}/>
    <span className="viz-edge" style={{ left: 40, top: 36, width: 70, transform: 'rotate(60deg)' }}/>
    <span className="viz-cov" style={{ left: 28, top: 28 }}/><span className="viz-cov" style={{ left: 96, top: 50 }}/>
    <span className="viz-cov dim" style={{ left: 150, top: 26 }}/><span className="viz-cov skip" style={{ left: 42, top: 92 }}/>
    <span className="viz-cov" style={{ left: 140, top: 86 }}/>
    <span className="viz-mono" style={{ right: 14, bottom: 8 }}>1667 / 2634 [sample]</span>
  </div>
  if (kind === 'viz-prompts') return <div className="viz" aria-hidden="true">
    <span className="viz-term"><b/><b/><b/></span>
    <span className="viz-chip viz-copyflash">copied [sample]</span>
  </div>
  if (kind === 'viz-verified') return <div className="viz" aria-hidden="true">
    <span className="viz-verif">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M18 6 7 17l-5-5"/></svg>
      <svg className="ok" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M18 6 7 17l-5-5"/></svg>
    </span>
    <span className="viz-mono" style={{ left: 0, right: 0, bottom: 12, textAlign: 'center' }}>still broken → fixed [sample]</span>
  </div>
  if (kind === 'viz-exported') return <div className="viz" aria-hidden="true">
    <span className="viz-file" style={{ left: 0, right: 0, top: 20, margin: 'auto' }}/>
    <span className="viz-pin viz-mono">stability 20/20 [sample]</span>
  </div>
  return null
}

/** The loop as a pinned scroll-story: the stepper stays on screen and walks
 *  Found → Fixed → Verified → Pinned as the page scrolls; each stage swaps
 *  its own visual. Reduced motion falls back to the static four-up story. */
function LoopStory() {
  const ref = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState(0)
  const [staticMode, setStaticMode] = useState(false)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setStaticMode(true); return }
    const onScroll = () => {
      const el = ref.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const total = r.height - window.innerHeight
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, total)))
      setStage(Math.min(3, Math.floor(p * 4)))
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  const stages: Array<[IconName, string, string, string, 'crit'|'high'|'good'|'neutral']> = [
    ['search', 'Found', 'A chaotic agent clicked "Export CSV" and nothing happened.', 'dead control: "Export CSV" — reproduced on retry · [sample evidence]', 'critical'],
    ['bolt', 'Fixed', 'You paste the fix prompt into your coding agent. The evidence rides along.', 'wired onClick to the export handler · [sample diff]', 'high'],
    ['check', 'Verified', 'verify_fix replays the exact finding against the app as it is now.', 'replayed: the control now produces feedback — the fix works · [sample verdict]', 'good'],
    ['file', 'Pinned', 'A self-contained Playwright test lands in your repo. You own it.', 'Stability: 20/20 replays passed · [sample gate]', 'good'],
  ]
  const [icon, name, headline, sample, tone] = stages[staticMode ? 3 : stage]
  return <section className="loop-story" ref={ref} aria-label="The loop: Found, Fixed, Verified, Pinned">
    <div className="loop-story-pin">
      <div className="loop-story-head"><Eyebrow>The organizing idea</Eyebrow><h2>Every finding walks the same loop.</h2></div>
      <div className="card loop-story-card" style={{ padding: '40px 36px' }}>
        <LoopStepper stage={staticMode ? 3 : stage} />
        <div key={staticMode ? 'static' : stage} className="loop-story-stage">
          <div className="loop-story-stage-icon"><Icon name={icon} size={28}/></div>
          <div>
            <h3 style={{ margin: '0 0 8px' }}>{name}</h3>
            <p style={{ margin: 0 }}>{headline}</p>
          </div>
        </div>
        <div className="loop-story-sample"><Badge tone={tone}>{sample}</Badge></div>
      </div>
      {!staticMode && <p className="loop-story-hint">scroll to walk the loop</p>}
      {staticMode && <div className="loop-story-static">{stages.map(([ic, nm, h, s, t]) => <div key={nm} className="loop-story-static-row"><span className="loop-dot"><Icon name={ic} size={13}/></span><div><b>{nm}</b><small>{h}</small></div><Badge tone={t}>{s}</Badge></div>)}</div>}
    </div>
  </section>
}

function Landing() {
  const [faq, setFaq] = useState(0)
  useReveal()
  return <>
    <section className="hero page-width">
      <div className="hero-copy">
        <Eyebrow>Local-first chaos testing for AI-built apps</Eyebrow>
        <h1>An apocalypse for your UI. <em>For the better.</em></h1>
        <p>Launch an army of chaotic bot users into a real browser, catch what actually breaks, and take fix-ready evidence back to your coding agent.</p>
        <div className="button-row"><Button to="/early-access" icon="arrow">Get early access</Button><Button to="/how-it-works" variant="secondary" icon="play">See how it works</Button></div>
        <div className="trust-row"><span><Icon name="lock"/> Runs locally</span><span><Icon name="shield"/> Test copies only</span><span><Icon name="code"/> Code stays yours</span></div>
      </div>
      <SwarmVisual/>
    </section>

    {/* THE ORGANIZING IDEA — the loop as a pinned scroll-story: Found → Fixed → Verified → Pinned */}
    <LoopStory/>

    <section className="section page-width">
      <div className="two-col-content">
        <div>
          <SectionTitle eyebrow="Two modes, one product" title="Test locally. Monitor in the cloud." copy="UIpocalypse comes in two modes that share the same engine, the same design, and the same honesty." />
          <div className="mode-grid">
            <Card>
              <div className="card-head"><Icon name="terminal"/><b>Local Tool</b><Badge tone="good">This app</Badge></div>
              <p className="small">Chaos-test a <strong>disposable copy</strong> of your app on your machine. The swarm clicks, races, and breaks things so you can fix them before deploying.</p>
              <p className="small muted">Best for: vibecoded apps, pre-deploy checks, CI pipelines</p>
              <Button to="/app/projects" variant="secondary">Open dashboard</Button>
            </Card>
            <Card>
              <div className="card-head"><Icon name="bot"/><b>Site Monitoring</b><Badge tone="blue">Built in</Badge></div>
              <p className="small">Monitor your <strong>live website</strong> for broken links, JS errors, failed requests, slow pages, and SSL problems — with scheduled runs, history diff, and notifications.</p>
              <p className="small muted">Best for: production sites, staging, ongoing monitoring</p>
              <a className="btn btn-primary" href="#/app/monitor">Open Monitors →</a>
            </Card>
          </div>
        </div>
      </div>
    </section>

    <section className="signal-strip">
      <div className="page-width"><span>Built for</span><b>Lovable</b><i>×</i><b>Bolt</b><i>×</i><b>Cursor</b><i>×</i><b>Claude Code</b><i>×</i><b>and your terminal</b></div>
    </section>

    <section className="section page-width">
      <SectionTitle eyebrow="The pipeline" title="From codebase to bug trail in four steps." copy="UIpocalypse reads what could happen, then sends specialized agents to find out what actually breaks."/>
      <div className="steps-grid">
        {[
          ['01','Scan the code','Map routes, actions, forms, mutations, and safety risks.'],
          ['02','Plan the swarm','Choose personas and paths with the best chance of finding breakage.'],
          ['03','Release the bots','Run real browser sessions against your local test copy.'],
          ['04','Get the report','Review clustered findings, evidence, coverage, and fix prompts.'],
        ].map(([n,t,d]) => <Card key={n}><span className="step-no">{n}</span><h3>{t}</h3><p>{d}</p></Card>)}
      </div>
    </section>

    <section className="section section-tint">
      <div className="page-width">
        <SectionTitle eyebrow="Purpose-built pressure" title="Not another happy-path test runner." copy="The swarm behaves like users who are fast, impatient, confused, and unfortunately very real."/>
        <div className="feature-bento">
          {features.map(([icon,viz,title,copy],i) => <Card key={title} className={i === 1 || i === 4 ? 'wide-card' : ''}>
            <span className="feature-icon"><Icon name={icon}/></span><h3>{title}</h3><p>{copy}</p>
            <MiniViz kind={viz}/>
          </Card>)}
        </div>
      </div>
    </section>

    <section className="section page-width split-section">
      <div>
        <SectionTitle eyebrow="Inside your coding agent" title="One prompt in. A pinned test out." copy="The MCP server runs inside your coding agent. Point it at a test copy, get findings, apply fixes, verify them, and pin the tests — without leaving the conversation."/>
        <ul className="check-list"><li><Icon name="check"/> Point it at a local test copy</li><li><Icon name="check"/> Review the safety plan before launch</li><li><Icon name="check"/> Paste verified evidence into your next fix</li><li><Icon name="check"/> Verify the fix and pin a regression test</li></ul>
        <Callout tone="safe" title="Zero lock-in" style={{ marginTop: 16 }}>Every exported test is a plain <code>@playwright/test</code> file you own. No UIpocalypse dependency, no framework lock-in.</Callout>
        <Button to="/docs/mcp" variant="secondary" icon="arrow">Configure MCP</Button>
      </div>
      <CodeBlock code={`You: Scan http://localhost:3000 and tell me what breaks.

Agent: Calling UIpocalypse MCP…

> scan_codebase  → 12 static issues
> plan_swarm     → personas + goals ready
> run_swarm      → 55 clusters, 11 high
  (dead control "Export CSV", duplicate
   write on /api/orders, race on coupon)

You: Fix the dead Export CSV button.

Agent: [applies fix]

> verify_fix     → replayed: the control
  now produces feedback — FIXED

You: Pin it.

Agent: [exports test]

> export_tests   → uip-dead-submit.spec.ts
  Stability: 20/20 replays passed

[sample data — run your own to get real numbers]`}/>
    </section>

    <section className="section safety-band">
      <div className="page-width safety-grid">
        <div><Eyebrow>Safety is the first phase</Eyebrow><h2>Chaos, with a very short leash.</h2><p>Every run happens locally against a test copy. Destructive actions, external hosts, payments, and irreversible operations are skipped by default.</p><Button to="/safety" variant="secondary" icon="arrow">Read the safety model</Button></div>
        <div className="guard-card">
          <div className="guard-ring"><Icon name="shield" size={34}/></div>
          <div><span><Icon name="check"/> localhost allowed</span><span><Icon name="check"/> production blocked</span><span><Icon name="check"/> secrets redacted</span><span><Icon name="check"/> destructive actions skipped</span></div>
        </div>
      </div>
    </section>

    <section className="section page-width">
      <SectionTitle eyebrow="Clear boundaries" title="It finds breakage. It does not grade taste." center/>
      <div className="compare-grid">
        <Card><Badge tone="good">What it finds</Badge><ul><li>Dead buttons and unhandled errors</li><li>Duplicate writes and race conditions</li><li>Broken navigation and failed requests</li><li>Launch-safety holes visible in code</li><li>Actions the swarm could not reach</li></ul></Card>
        <Card><Badge tone="neutral">What it does not</Badge><ul className="muted-list"><li>Judge whether your design looks good</li><li>Decide if a flow feels confusing</li><li>Prove your app has no bugs</li><li>Replace security review or human QA</li><li>Run against your production app</li></ul></Card>
      </div>
    </section>

    <section className="section section-tint">
      <div className="page-width faq-wrap">
        <SectionTitle eyebrow="FAQ" title="Before you release the swarm."/>
        <div className="faq-list">{[
          ['Does UIpocalypse test production?','No. It is designed to run locally against a disposable test copy of your app. Production targets are blocked by default.'],
          ['Does my code leave my machine?','Your code and secrets stay local. If you configure an LLM key, only redacted summaries are sent to that provider. No-LLM mode is available.'],
          ['Can it tell me if my UX is confusing?','No. UIpocalypse reports things that break. It does not make subjective design or usability judgments.'],
          ['Is the hosted dashboard available?','Not yet. The dashboard shown here is a future product concept. Join the beta for the local tool and product updates.'],
        ].map(([q,a],i) => <div className={`faq-item ${faq === i ? 'active' : ''}`} key={q}><button onClick={() => setFaq(faq === i ? -1 : i)} aria-expanded={faq === i}>{q}<Icon name={faq === i ? 'x' : 'plus'}/></button>{faq === i && <p>{a}</p>}</div>)}</div>
      </div>
    </section>
    <FinalCTA/>
  </>
}

function FinalCTA() {
  return <section className="final-cta page-width"><div><Eyebrow>Private beta</Eyebrow><h2>Find the breakage before your users do.</h2><p>Bring a test copy. We’ll bring the chaos.</p></div><Button to="/early-access" icon="arrow">Get early access</Button></section>
}

function PageHero({ eyebrow, title, copy }: { eyebrow: string; title: string; copy: string }) {
  return <section className="sub-hero page-width"><Eyebrow>{eyebrow}</Eyebrow><h1>{title}</h1><p>{copy}</p></section>
}

function HowItWorks() {
  const nodes = ['Code analyzer','Planner','Scouts','Swarm','Collector','Reviewer']
  return <>
    <PageHero eyebrow="Under the hood" title="A deliberate pipeline for controlled chaos." copy="UIpocalypse combines static analysis with coordinated browser agents, then turns noisy traces into a reviewable bug trail."/>
    <section className="section page-width">
      <div className="architecture">
        {nodes.map((n,i) => <div key={n} className="arch-node"><span><Icon name={i < 2 ? 'code' : i < 4 ? 'bot' : 'report'}/></span><b>{n}</b>{i < nodes.length-1 && <i><Icon name="arrow"/></i>}</div>)}
      </div>
      <div className="walkthrough">
        {[
          ['Inventory','The analyzer builds a local map of routes, controls, mutations, guards, and potential hazards.'],
          ['Plan','The planner proposes high-value paths and a safety envelope. You review skipped actions before launch.'],
          ['Scout','Low-cost scouts confirm what is reachable and record the initial state graph.'],
          ['Swarm','Specialized personas branch out, coordinate concurrency, and collect browser-level evidence.'],
          ['Collect','Related failures are clustered across agents so one root cause does not become twenty alerts.'],
          ['Review','The reviewer links evidence to likely files and produces a fix prompt—not an automatic code change.'],
        ].map(([t,d],i) => <div className="walk-row" key={t}><span>0{i+1}</span><div><h3>{t}</h3><p>{d}</p></div><Badge tone={i===3?'high':'neutral'}>{i===3?'LIVE BROWSERS':'LOCAL'}</Badge></div>)}
      </div>
    </section>
    <section className="section section-tint"><div className="page-width"><SectionTitle eyebrow="A sample run" title="Every phase explains itself."/><div className="timeline">{['Scan 0:00','Plan 0:18','Scout 0:31','Swarm 1:04','Report 4:20'].map((x,i)=><div key={x} className={i===3?'active':''}><span/><b>{x.split(' ')[0]}</b><small>{x.split(' ')[1]}</small></div>)}</div><Callout tone="info" title="Timing shown is sample data">Actual runtime depends on your app, hardware, agent count, and time budget.</Callout></div></section>
    <FinalCTA/>
  </>
}

function FeaturesPage() {
  return <>
    <PageHero eyebrow="Capabilities" title="Many ways to break. One report to fix from." copy="Static clues guide real browser exploration, while evidence and coverage keep every finding grounded."/>
    <section className="section page-width feature-list">
      {[
        ['code','Static rules','Surface dead event handlers, unsafe mutations, missing error boundaries, unguarded routes, and actions worth testing.','src/actions/credits.ts : 48'],
        ['bot','Chaos personas','Mix impatient, unpredictable, and concurrent behavior without pretending it is subjective UX review.','5 purpose-built behaviors'],
        ['bolt','Concurrency testing','Synchronize clicks and requests to probe idempotency, locking, coupon redemption, and duplicate writes.','20 concurrent firers by default'],
        ['graph','State graph & coverage','Track visited states and exercised actions with explicit denominators—and explain every skip.','reached, skipped, untested — all counted'],
        ['report','Reports & diffs','Cluster findings, compare runs, and separate new, fixed, persistent, and intermittent failures.','new, fixed, persistent, intermittent'],
        ['spark','Fix prompts','Package reproduction steps, traces, code locations, and constraints for your AI coding tool.','Evidence included, fix not auto-applied'],
      ].map(([icon,title,copy,detail],i) => <div className="feature-row" key={title}><div className="feature-number">0{i+1}</div><span className="feature-icon"><Icon name={icon as IconName}/></span><div><h2>{title}</h2><p>{copy}</p></div><code>{detail}</code></div>)}
    </section><FinalCTA/>
  </>
}

const personas = [
  ['W','Wanderer','Takes plausible but unplanned paths, revisits screens, and clicks secondary actions.','Dead ends · broken navigation · stale state'],
  ['D','Double-Clicker','Clicks primary actions twice and retries before the UI can settle.','Duplicate writes · repeated charges · bad loading guards'],
  ['G','Garbage Paster','Pastes empty, huge, malformed, and surprising strings into form fields.','Unhandled errors · validation gaps · layout-breaking payloads'],
  ['A','Abandoner','Leaves multi-step flows halfway through, returns later, and resumes from odd states.','Orphaned drafts · expired state · broken resume flows'],
  ['R','Race Runner','Coordinates the same action across agents at nearly the same time.','Race conditions · single-use resource reuse · stale checks'],
]
function Personas() {
  return <><PageHero eyebrow="Meet the chaos crew" title="Built to behave badly. On purpose." copy="Each persona applies a narrow behavioral pressure. Combine them to match the failure modes you care about."/>
    <section className="section page-width persona-grid">{personas.map(([l,n,d,f],i)=><Card key={n} interactive><div className={`persona-art p${i}`}><span>{l}</span><i/><i/><b/></div><Badge tone="neutral">Persona {i+1}</Badge><h2>{n}</h2><p>{d}</p><div className="finds"><small>Likely to find</small>{f}</div></Card>)}</section><FinalCTA/></>
}

function Safety() {
  return <><PageHero eyebrow="Safety & trust" title="Your test copy is the blast chamber." copy="The tool runs on your machine, against an environment you can throw away. Guardrails are visible before every run."/>
    <section className="section page-width">
      <div className="flow-diagram"><Card><Icon name="code" size={28}/><b>Your codebase</b><small>Stays local</small></Card><Icon name="arrow"/><Card><Icon name="bot" size={28}/><b>Local runner</b><small>Browser + analyzer</small></Card><Icon name="arrow"/><Card><Icon name="report" size={28}/><b>Local report</b><small>Evidence + fix prompts</small></Card></div>
      <div className="two-col-content">
        <div><h2>What leaves your machine?</h2><p>Nothing by default. In no-LLM mode, all analysis and browser control remain local.</p><p>If you explicitly set an LLM provider key, UIpocalypse can send redacted summaries to that provider. Source files, secrets, cookies, and raw environment variables are excluded.</p></div>
        <Callout tone="safe" title="Your key, your choice">LLM use is optional, clearly marked, and can be disabled per run. Provider handling is governed by the provider you choose.</Callout>
      </div>
    </section>

    <section className="section section-tint"><div className="page-width"><SectionTitle eyebrow="Default guard rules" title="Skipped unless you explicitly opt in."/><div className="rules-grid">{['Production-like hosts','Payments and purchases','Delete and bulk-delete actions','External domains','Emails, SMS, and webhooks','Database resets and migrations'].map(x=><Card key={x}><span className="rule-x"><Icon name="x"/></span><b>{x}</b><small>Blocked by default</small></Card>)}</div></div></section>
    <section className="section page-width"><SectionTitle title="Before launch, the plan is yours to approve."/><div className="safety-check"><div><Icon name="check"/><span><b>Target ownership confirmed</b><small>localhost:3000 · test environment</small></span></div><div><Icon name="check"/><span><b>Skipped actions reviewed</b><small>12 actions · 4 external hosts</small></span></div><div><Icon name="check"/><span><b>Destructive actions off</b><small>Explicit opt-in required</small></span></div><Button variant="secondary">Review run plan</Button></div></section>
  </>
}

function Benchmarks() {
  return <><PageHero eyebrow="Proof template" title="Benchmarks, without the theater." copy="This page is ready for reproducible results once they exist. Until then, every value is clearly marked as sample data."/>
    <section className="section page-width"><Callout tone="warn" title="All values below are placeholders">Do not use this table to evaluate product performance. Replace only with results from a published, repeatable methodology.</Callout>
      <div className="table-wrap"><table><thead><tr><th>Fixture</th><th>Known breakages</th><th>Found</th><th>False positives</th><th>Runtime</th></tr></thead><tbody>{[['static-site fixture','3 planted bugs','3 of 3','0 of 8 decoys fired','90 s'],['flaky-site fixture','1 planted bug + 4 decoys','1 of 1','0 of 4 decoys fired','60 s'],['a live marketing site (re-scan)','known FP classes','27 clusters','35 blocked-resource FPs merged to 1','3 min']].map(r=><tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]}</td><td>{r[4]}</td></tr>)}</tbody></table></div>
      <div className="two-col-content"><div><h2>Methodology</h2><ol><li>Publish fixture source and planted defects.</li><li>Pin UIpocalypse version, models, and machine specs.</li><li>Run the same configuration multiple times.</li><li>Report denominators, misses, and variance.</li></ol></div><Callout tone="neutral" title="What this does not show">A benchmark cannot prove safety, complete coverage, zero bugs, or performance on your app. It also does not measure design or usability quality.</Callout></div>
    </section></>
}

function Pricing() {
  return <><PageHero eyebrow="Pricing" title="Start local. Grow into a team." copy="The local beta is the product today. Hosted collaboration is a future direction, not a feature you can buy yet."/>
    <section className="section page-width pricing-grid">
      <Card className="price-card"><Badge tone="good">Private beta</Badge><h2>Local</h2><div className="price">Free <small>during beta</small></div><p>For vibecoders and small teams testing local copies.</p><ul><li>Local static scan</li><li>Browser swarm runs</li><li>Safety guardrails</li><li>Local reports and fix prompts</li><li>No-LLM mode</li></ul><Button to="/early-access">Join the beta</Button></Card>
      <Card className="price-card coming"><Badge tone="blue">Coming later</Badge><h2>Hosted team</h2><div className="price">TBD <small>not for sale</small></div><p>Potential collaboration features for teams.</p><ul><li>Run history</li><li>CI workflows</li><li>Shared reports</li><li>Team verdicts</li><li>Project trends</li></ul><Button disabled variant="secondary">Not yet available</Button></Card>
    </section>
    <section className="section page-width"><SectionTitle title="Pricing FAQ"/><div className="compare-grid"><Card><h3>Will the local tool stay available?</h3><p>The current plan is to offer a useful local tier. Final packaging may change as the beta teaches us what teams need.</p></Card><Card><h3>Can I buy the hosted version?</h3><p>No. The hosted dashboard is a product concept and the team tier is labeled “coming later” intentionally.</p></Card></div></section><FinalCTA/></>
}

function EarlyAccess() {
  const [sent,setSent]=useState(false)
  if(sent) return <section className="form-page page-width"><div className="confirmation"><span><Icon name="check" size={34}/></span><Eyebrow>Request received</Eyebrow><h1>You’re on the beta list.</h1><p>Thanks for volunteering your app as a controlled blast zone. We’ll follow up at the email you provided.</p><Button to="/">Back to home</Button></div></section>
  return <section className="form-page page-width">
    <div><Eyebrow>Private beta</Eyebrow><h1>Bring a test copy.<br/>We’ll bring the chaos.</h1><p>Tell us what you build with. Early access is reviewed in batches so we can support each setup properly.</p><div className="trust-stack"><span><Icon name="lock"/> No production targets</span><span><Icon name="code"/> Code and secrets stay local</span><span><Icon name="user"/> No spam or sold data</span></div></div>
    <form className="signup-form" onSubmit={e=>{e.preventDefault();setSent(true)}}>
      <h2>Request access</h2><Field label="Name" placeholder="Ada Lovelace"/><Field label="Work email" placeholder="ada@example.com" type="email"/>
      <label className="field"><span>Primary stack</span><select required defaultValue=""><option value="" disabled>Select a stack</option><option>React / Next.js</option><option>React / Vite</option><option>Vue / Nuxt</option><option>Other</option></select></label>
      <div className="field-pair"><Field label="Operating system" placeholder="macOS"/><Field label="How many apps?" placeholder="2"/></div>
      <fieldset><legend>Can you make a disposable test copy?</legend><label><input type="radio" name="copy" required/> Yes, locally</label><label><input type="radio" name="copy"/> I need help</label></fieldset>
      <label className="checkbox"><input type="checkbox" required/><span>I agree to receive beta updates and accept the <a href="#/privacy">privacy policy</a>.</span></label>
      <Button type="submit" icon="arrow">Request early access</Button>
    </form>
  </section>
}

function Field({label,placeholder,type='text'}:{label:string;placeholder:string;type?:string}) {
  return <label className="field"><span>{label}</span><input type={type} placeholder={placeholder} required/></label>
}

function CodeBlock({code}:{code:string}) {
  const [copied,setCopied]=useState(false)
  return <div className="code-block"><div><span/><span/><span/><small>terminal</small><button onClick={()=>{navigator.clipboard?.writeText(code);setCopied(true);setTimeout(()=>setCopied(false),1200)}}><Icon name="copy"/>{copied?'Copied':'Copy'}</button></div><pre>{code}</pre></div>
}

function Callout({tone,title,children}:{tone:'info'|'warn'|'safe'|'neutral';title:string;children:ReactNode}) {
  return <div className={`callout callout-${tone}`}><Icon name={tone==='warn'?'warning':tone==='safe'?'shield':'spark'}/><div><b>{title}</b><p>{children}</p></div></div>
}

const docNav = ['Quickstart','Make a safe test copy','What leaves your machine','MCP configuration','Scope and limits','FAQ']
function Docs({article='Quickstart'}:{article?:string}) {
  const slug=(x:string)=>x.toLowerCase().replaceAll(' ','-')
  const [query,setQuery]=useState('')
  const inputRef=useRef<HTMLInputElement>(null)
  const filtered=docNav.filter(x=>x.toLowerCase().includes(query.toLowerCase()))
  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();inputRef.current?.focus()}
    }
    window.addEventListener('keydown',onKey)
    return ()=>window.removeEventListener('keydown',onKey)
  },[])
  return <div className="docs-layout page-width">
    <aside className="docs-side"><a href="#/docs" className="docs-title"><Icon name="file"/> Documentation</a><label className="search-box"><Icon name="search"/><input ref={inputRef} aria-label="Search docs" placeholder="Search docs…" value={query} onChange={e=>setQuery(e.target.value)}/><kbd>⌘K</kbd></label>
    <nav>{filtered.map(x=><a className={x===article?'active':''} href={`#/docs/${slug(x)}`} key={x}>{x}</a>)}{filtered.length===0&&<span className="docs-no-results">No matches for "{query}"</span>}</nav><Callout tone="safe" title="Local by design">Your app code stays on your machine.</Callout></aside>
    <article className="doc-article"><div className="breadcrumbs">Docs / Getting started</div><h1>{article}</h1>
      {article==='Quickstart' ? <><p className="lede">Install UIpocalypse, prepare a disposable test copy, and launch a guarded first swarm.</p><Callout tone="warn" title="Do not point this at production">Use a local test copy with disposable data. UIpocalypse intentionally stresses actions and state.</Callout><h2>1. Install the local runner</h2><CodeBlock code="npx uipocalypse@beta init"/><h2>2. Start a disposable copy</h2><p>Use a separate database and test credentials. Confirm that payment, email, webhook, and deletion actions are disabled.</p><CodeBlock code={`# Example only\nTEST_MODE=true\nDATABASE_URL=postgres://localhost/myapp_chaos\nnpm run dev`}/><h2>3. Review, then run</h2><CodeBlock code="uipocalypse run http://localhost:3000 --review-plan"/><Callout tone="info" title="Next step">The runner will show the planned hosts, skipped actions, personas, and time budget before any bot opens a browser.</Callout></> :
      <DocArticleContent title={article}/>}
    </article>
    <aside className="on-page"><b>On this page</b><a href="#">Overview</a><a href="#">Configuration</a><a href="#">Guardrails</a><a href="#">Next steps</a></aside>
  </div>
}

function DocArticleContent({title}:{title:string}) {
  const copy:Record<string,[string,string]> = {
    'Make a safe test copy':['Clone the environment, not the risk.','Use disposable data, test-only credentials, and disable every integration that can affect a real person or account.'],
    'What leaves your machine':['Local first means local by default.','Code, secrets, browser storage, and raw traces remain local. Redacted summaries leave only when you configure an LLM key.'],
    'MCP configuration':['Run the swarm from your coding agent.','Connect the local MCP server, then ask your agent to prepare a reviewed run against a test target.'],
    'Scope and limits':['What the tool can—and cannot—tell you.','UIpocalypse finds observable breakage. It does not judge design quality, certify security, or prove the absence of bugs.'],
    'FAQ':['Answers without fine-print acrobatics.','Common questions about local execution, test targets, LLM use, reports, and beta access.'],
  }
  const [h,p]=copy[title]||['Documentation article','Practical guidance for safe chaos testing.']
  return <><p className="lede">{h}</p><p>{p}</p><h2>Overview</h2><p>Start with the narrowest possible target and a disposable data set. Review the run plan, then expand scope only after the first report is understood.</p><Callout tone="safe" title="Recommended default">Keep destructive actions and external hosts disabled. Prefer no-LLM mode when evaluating sensitive projects.</Callout><h2>Configuration</h2><CodeBlock code={`{\n  "target": "http://localhost:3000",\n  "destructiveActions": false,\n  "externalHosts": [],\n  "llm": "off"\n}`}/><h2>Limits</h2><p>A clean run means only that the configured agents did not observe breakage in the paths they reached during that run.</p></>
}

function Blog() {
  return <><PageHero eyebrow="Field notes" title="Changelog & dispatches." copy="Product updates, technical notes, and lessons from teaching bots to behave badly."/><section className="section page-width blog-grid">{[
    ['Changelog','Verdicts must survive a retry','Every dead click is re-performed on a fresh page and marked reproduced, flaky, or unverifiable before it reaches the report.','Nov 26, 2026'],
    ['Postmortem','The monitor that fired every minute','Three SQL bugs turned a daily website check into a runaway scheduler. Here is what the tests pin now.','Nov 25, 2026'],
    ['Guide','Acknowledge findings, keep the history','Suppress known clusters from every report read without ever rewriting a stored report.','Nov 26, 2026'],
  ].map(([tag,t,d,date],i)=><a className="blog-card" href="#/blog/article" key={t}><div className={`blog-art art-${i}`}><Icon name={i===0?'bolt':i===1?'graph':'shield'} size={40}/></div><Badge tone="neutral">{tag}</Badge><h2>{t}</h2><p>{d}</p><small>{date}</small></a>)}</section></>
}

function BlogArticle() {
  return <article className="article-page page-width"><div className="breadcrumbs">Changelog / November 26, 2026</div><h1>Verdicts must survive a retry</h1><p className="lede">A dead-click verdict used to be single-shot: one click, no observable effect, flagged. Now every dead click is re-performed once on a fresh page before it reaches the report.</p><div className="article-meta"><Badge tone="blue">Changelog</Badge><span>UIpocalypse team</span></div><div className="article-cover"><Icon name="bolt" size={64}/></div><h2>Reproduced, flaky, or unverifiable</h2><p>Still dead on the second try: reproduced, and the finding carries high confidence. Works on retry: flaky — the first verdict was probably a load-timing accident, and the finding is downgraded. The control is gone from the page: unverifiable, and the original verdict is kept with the reason stated.</p><blockquote>A verdict that cannot survive a retry is not a verdict.</blockquote><h2>What this does not change</h2><p>The sweep only re-clicks what the swarm already clicked, capped at 10 findings per run. Destructive actions still require opt-in, and unverified claims still never make it into a report.</p></article>
}

function About() {
  return <><PageHero eyebrow="About UIpocalypse" title="We want AI-built apps to survive contact with reality." copy="UIpocalypse is being built for the people shipping useful software faster than traditional test practices can keep up."/><section className="section page-width two-col-content"><div><h2>Why this exists</h2><p>AI tools can help small teams produce a surprising amount of software. But every generated button, mutation, and flow expands the surface that can break.</p><p>Our premise is simple: read the code for clues, behave worse than the happy path, and return evidence a coding agent can act on.</p></div><Card><Eyebrow>Contact</Eyebrow><h2>Have a strange app to test?</h2><p>We especially want to hear from teams with multi-step flows, credits, coupons, queues, or collaborative state.</p><Button to="/early-access">Talk to us</Button></Card></section></>
}

function Legal({type}:{type:'Terms'|'Privacy'}) {
  return <article className="legal page-width"><Eyebrow>Legal template</Eyebrow><h1>{type}</h1><p className="lede">Last updated: [placeholder date]</p><Callout tone="warn" title="Template content">This page is a designed placeholder and requires review by qualified legal counsel before publication.</Callout>{['Overview','Using the local tool',type==='Privacy'?'Data handling':'Acceptable use','Third-party providers','Limitations','Contact'].map(x=><section key={x}><h2>{x}</h2><p>[Placeholder legal copy.] This section will explain the applicable terms in clear language, including local processing, optional providers, test-only targets, responsibilities, retention, and user choices.</p></section>)}</article>
}

function NotFound({error=false}:{error?:boolean}) {
  return <section className="not-found page-width"><div className="glitch">{error?'500':'404'}<span>{error?'500':'404'}</span></div><Eyebrow>{error?'Something broke':'This route wandered off'}</Eyebrow><h1>{error?'The swarm hit an unexpected wall.':'Even the Wanderer couldn’t find this page.'}</h1><p>{error?'Your data is safe. Try again, or return to the dashboard.':'Check the URL or head back before the bots make it worse.'}</p><div className="button-row"><Button to={error?'/app/projects':'/'}>Return {error?'to projects':'home'}</Button><Button to="/docs" variant="secondary">Open docs</Button></div></section>
}

// PRODUCT APP
const appNav = [
  ['grid','Home','/app/projects'],['play','New run','/app/new-run'],['report','Reports','/app/report'],
  ['graph','State graph','/app/graph'],
] as const

const toolsNav = [
  ['grid','Monitor wall','/app/wall'],['shield','Auth check','/app/authz'],['eye','Race volley','/app/volley'],['code','Static scan','/app/static-scan'],
] as const

const qualityNav = [
  ['file','Exported tests','/app/exported'],['eye','Acknowledged','/app/acknowledged'],['settings','Settings','/app/settings'],
] as const

/** monitoring nav (second group in the sidebar) */
const monitorNav = [
  ['eye','Monitors','/app/monitor'],['plus','Add monitor','/app/monitor/new'],
] as const

function AppShell({children, theme, setTheme}:{children:ReactNode;theme:string;setTheme:(x:string)=>void}) {
  const [sideOpen,setSideOpen]=useState(()=>localStorage.getItem('ui-side')==='open')
  const toggleSide=()=>{ setSideOpen(v=>{ localStorage.setItem('ui-side',v?'closed':'open'); return !v }) }
  return <div className={`app-shell ${sideOpen?'side-open':''}`}><aside className="app-side">
    <div className="logo-row"><Logo compact={!sideOpen}/><button className="side-toggle" onClick={toggleSide} aria-label={sideOpen?'Collapse sidebar':'Expand sidebar'} title={sideOpen?'Collapse sidebar':'Expand sidebar'}><PanelIcon open={sideOpen}/></button></div>
    <nav>{appNav.map(([i,l,to])=><a href={`#${to}`} className={routeParts().path===to?'active':''} key={to}><Icon name={i}/><span>{l}</span></a>)}</nav>
    <div className="side-group-label">Monitoring</div>
    <nav>{monitorNav.map(([i,l,to])=><a href={`#${to}`} className={routeParts().path===to?'active':''} key={to}><Icon name={i}/><span>{l}</span></a>)}</nav>
    <div className="side-group-label">Tools</div>
    <nav>{toolsNav.map(([i,l,to])=><a href={`#${to}`} className={routeParts().path===to?'active':''} key={to}><Icon name={i}/><span>{l}</span></a>)}</nav>
    <div className="side-group-label">Quality</div>
    <nav>{qualityNav.map(([i,l,to])=><a href={`#${to}`} className={routeParts().path===to?'active':''} key={to}><Icon name={i}/><span>{l}</span></a>)}</nav>
    <div className="app-side-bottom"><a href="#/docs"><Icon name="file"/><span>Docs</span></a><ThemeToggle theme={theme} setTheme={setTheme}/><div className="avatar">AL</div></div>
  </aside><div className="app-main"><header className="app-top"><div><Badge tone="blue">Local tool</Badge><span>Test copies & live monitoring · everything runs on this machine</span></div><Button to="/early-access" variant="secondary">Join beta</Button></header><SafetyStatusBar project={loadProject()}/>{children}</div></div>
}

function AppPageHead({title,copy,actions}:{title:string;copy?:string;actions?:ReactNode}) {
  return <div className="app-page-head"><div><div className="breadcrumbs">UIpocalypse / {title}</div><h1>{title}</h1>{copy&&<p>{copy}</p>}</div>{actions&&<div className="button-row">{actions}</div>}</div>
}

function Projects() {
  const [runs,setRuns]=useState<RunRow[]|null>(null)
  const [report,setReport]=useState<Report|null>(null)
  const [error,setError]=useState('')
  const project=loadProject()
  useEffect(()=>{ api.runs().then(r=>setRuns(r.runs)).catch(e=>setError(String(e.message??e))) },[])
  const latest=runs?.[0] ?? null
  useEffect(()=>{ if(latest) api.report(latest.id).then(r=>setReport(r.report)).catch(()=>{}) },[latest?.id])

  const issueCount=report?.issues.length ?? 0
  const fixedCount=report?.issues.filter(i=>i.fixVerified?.verdict==='fixed').length ?? 0
  const stillBroken=report?.issues.filter(i=>i.fixVerified?.verdict==='still-broken').length ?? 0
  return <div className="app-page">
    <AppPageHead title="Home" copy={project?`${project.path||'(no source)'} → ${project.url}`:'Test targets this workspace has run against.'} actions={<Button to="/app/new-run" icon="play">New run</Button>}/>
    {error&&<Callout tone="warn" title="Backend unreachable">{error} — is the UIpocalypse web server running?</Callout>}

    {/* the loop at a glance — Linear pattern: answer "where am I?" first */}
    <Card style={{ marginBottom: 20, padding: '32px 28px' }}>
      <div className="card-head" style={{ marginBottom: 24 }}><h2 style={{ fontSize: 16 }}>The loop</h2>
        {latest ? <Badge tone="neutral">latest: run #{latest.id}</Badge> : <Badge tone="neutral">no runs yet</Badge>}</div>
      <LoopStepper stage={fixedCount > 0 ? 2 : issueCount > 0 ? 0 : -1} />
      {issueCount > 0 && <div className="metric-grid" style={{ marginTop: 24, marginBottom: 0 }}>
        <Metric label="Found" value={String(issueCount)} note={`${stillBroken} still broken`}/>
        <Metric label="Fixed" value={String(fixedCount)} note="verified by replay"/>
        <Metric label="Pinned" value="—" note="export a test to pin"/>
      </div>}
      {issueCount === 0 && latest && <p className="lede-small" style={{ border: 0, marginTop: 16 }}>No findings on the latest run — either the app survived the swarm, or the coverage was too thin to find anything. Check the report's "what was NOT tested" section.</p>}
      {!latest && <p className="lede-small" style={{ border: 0, marginTop: 16 }}>No runs yet. Launch one to start the loop.</p>}
    </Card>

    {/* recent runs — Linear pattern: the work the user cares about */}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(200px,1fr))', gap: 16, marginBottom: 24 }}>
      <Metric label="Runs recorded" value={runs?String(runs.length):'…'} note={runs?'real data':'…'}/>
      <Metric label="Targets tested" value={runs?String(new Set(runs.map(r=>r.target_url)).size):'…'} note={runs?'real data':'…'}/>
      {latest?.coverage !== undefined && latest?.coverage !== null && <Metric label="Latest coverage" value={`${Math.round((latest.coverage??0)*100)}%`} note={`${latest.agents} agents`}/>}
    </div>

    {runs && runs.length === 0 && <Card><p style={{padding:'1rem'}}>No runs yet. Start one from <a href="#/app/new-run">New run</a>.</p></Card>}
    {runs && runs.length > 0 && <Card><div className="card-head" style={{ marginBottom: 8 }}><h2>Recent runs</h2><Badge tone="neutral">{runs.length}</Badge></div>
      {runs.slice(0, 8).map(r => <div className="finding-preview" key={r.id}>
        <Badge tone={r.disabled_classes ? 'medium' : 'good'}>{r.disabled_classes ? 'READ-ONLY' : 'FULL'}</Badge>
        <div><b>{r.target_url.replace(/^https?:\/\//,'')}</b><small>run #{r.id} · {r.agents} agents · {r.duration_ms?`${(r.duration_ms/1000).toFixed(0)}s`:'—'} · {new Date(r.started_at).toLocaleString()}</small></div>
        <a href={`#/app/report?run=${r.id}`} style={{ fontSize: 12, color: 'var(--accent)', whiteSpace: 'nowrap' }}>report →</a>
      </div>)}
    </Card>}
  </div>
}

function Metric({label,value,note}:{label:string;value:string;note?:string}) {return <Card className="metric"><small>{label}</small><strong>{value}</strong>{note&&<span>{note}</span>}</Card>}

function ProjectOverview() {
  const project=loadProject()
  const [runs,setRuns]=useState<RunRow[]|null>(null)
  const [report,setReport]=useState<Report|null>(null)
  useEffect(()=>{ api.runs().then(r=>setRuns(r.runs)).catch(()=>{}) },[])
  const latest=useMemo(()=>runs?.[0]??null,[runs])
  useEffect(()=>{ if(latest) api.report(latest.id).then(r=>setReport(r.report)).catch(()=>{}) },[latest])
  const issues=report?.issues??[]
  const sevCount=(s:string)=>issues.filter(i=>i.severity===s).length
  return <div className="app-page"><AppPageHead title={project?project.url:'Latest target'} copy={project?project.path:'Most recent run in this workspace'} actions={latest?<><Button to={`/app/live-run`} icon="play">Run again</Button><Button to={`/app/report?run=${latest.id}`} variant="secondary">View report</Button></>:undefined}/>
    {!latest&&<Card><p style={{padding:'1rem'}}>No runs yet — start one from <a href="#/app/new-run">New run</a>.</p></Card>}
    {latest&&<><div className="metric-grid four">
      <Metric label="Latest run" value={`#${latest.id}`}/>
      <Metric label="Findings" value={report?String(issues.length):'…'} note={report?'real data':''}/>
      <Metric label="Action coverage" value={report?`${report.coverage.reachedActions}/${report.coverage.discoveredActions}`:'…'} note={report?`${Math.round(report.coverage.coverage*100)}%`:''}/>
      <Metric label="Last tested" value={new Date(latest.started_at).toLocaleString()}/>
    </div>
    <div className="dash-grid">
      <Card className="run-summary"><div className="card-head"><div><Badge tone="good">Completed</Badge><h2>Run #{latest.id}</h2></div><small>{latest.duration_ms?`${(latest.duration_ms/1000).toFixed(0)}s`:'—'} · {latest.agents} agents</small></div>
        {report&&report.targetUnreachable&&<Callout tone="warn" title="Target unreachable">{report.targetUnreachable.refused} of {report.targetUnreachable.totalObservations} observations were connection-refused — the app was down. This run is not a bug list.</Callout>}
        {issues.slice(0,4).map(i=><div className="finding-preview" key={i.key}><Badge tone={i.severity==='high'?'high':i.severity==='critical'?'critical':i.severity==='medium'?'medium':'neutral'}>{i.severity}</Badge><div><b>{i.title}</b><small>{i.file??i.key} · {i.observations} obs</small></div><a href={`#/app/finding?run=${latest.id}&key=${encodeURIComponent(i.key)}`}><Icon name="arrow"/></a></div>)}
        {issues.length===0&&<p style={{padding:'.5rem 0'}}>{report?.summary??'…'}</p>}
      </Card>
      <Card><div className="card-head"><h2>Severity mix</h2><Badge tone="neutral">Real</Badge></div><div className="donut-wrap"><div className="donut"><span>{issues.length}<small>total</small></span></div><div>
        <span><i className="crit"/> Critical {sevCount('critical')}</span><span><i className="hi"/> High {sevCount('high')}</span><span><i className="med"/> Medium {sevCount('medium')}</span><span><i/> Low {sevCount('low')}</span>
      </div></div></Card>
    </div></>}
  </div>
}

function NewRun() {
  const project=loadProject()
  const [path,setPath]=useState(project?.path??'')
  const [url,setUrl]=useState(project?.url??'')
  const [agents,setAgents]=useState(30)
  const [budget,setBudget]=useState(60)
  const [status,setStatus]=useState<Status|null>(null)
  useEffect(()=>{ api.status().then(setStatus).catch(()=>{}) },[])
  const freeGb = status?.memoryFreeBytes ? status.memoryFreeBytes / 1024 ** 3 : null
  // each agent holds a real page; heavy pages cost ~0.5 GB — the safe ceiling
  // is what fits, never more than the 100-agent cap
  const suggested = freeGb !== null ? Math.max(1, Math.min(100, Math.floor(freeGb / 0.5))) : null
  const [risky,setRisky]=useState(false)
  const [external,setExternal]=useState(false)
  const [idem,setIdem]=useState(false)
  const [clones,setClones]=useState<Array<{name:string;sourceName:string;url:string;createdAt:string}>>([])
  const [safeDb,setSafeDb]=useState('')
  const [dbSource,setDbSource]=useState('')
  const [dbBusy,setDbBusy]=useState(false)
  const [dbNote,setDbNote]=useState('')
  useEffect(()=>{ api.clones().then(r=>setClones(r.clones)).catch(()=>{}) },[])
  const prepareClone=async()=>{
    if(!dbSource.trim()) return
    setDbBusy(true); setDbNote('')
    try{
      const r=await api.cloneDb(dbSource.trim())
      setSafeDb(r.clone.url)
      api.clones().then(res=>setClones(res.clones)).catch(()=>{})
      setDbNote((r.droppedPrevious?`Replaced previous copy (${r.droppedPrevious}). `:'')+'Copy ready — restart your app with the DATABASE_URL below, then launch.')
    }catch(e){ setDbNote(String(e instanceof Error?e.message:e)) }
    setDbBusy(false)
  }
  const removeClone=async(name:string)=>{
    await api.dropClone(name).catch(()=>{})
    api.clones().then(r=>{setClones(r.clones); if(safeDb&&!r.clones.some(c=>c.url===safeDb)) setSafeDb('')}).catch(()=>{})
  }
  const [modal,setModal]=useState(false)
  const [error,setError]=useState('')
  const [launching,setLaunching]=useState(false)
  const [owned,setOwned]=useState(false)

  const live=!isLocalTarget(url)&&targetHost(url)!==''
  const prod=live&&looksLikeProdTarget(url)

  const launch=async()=>{ 
    setLaunching(true); setError('')
    try{
      const {jobId}=await api.startRun({path: path||undefined,url,agents,budgetSeconds:budget,optIn:{destructive:risky,externalSideEffects:external,idempotencyReplay:idem},liveTarget: live?{attested:true}:undefined,safeDbUrl: safeDb||undefined})
      navigate(`/app/live-run?job=${jobId}`)
    }catch(e){ setError(String(e instanceof Error?e.message:e)); setLaunching(false) }
  }

  return <div className="app-page narrow-app"><AppPageHead title="Configure new run" copy={project?`${project.path||'(no source — URL only)'} → ${project.url}`:'Set the repo path (or GitHub URL) and the target.'}/>
    <div className="config-layout"><div className="config-main">
      <Card><h2>Target</h2>
        <label className="field"><span>Repo path or GitHub URL <small style={{opacity:.55}}>(optional — leave empty to test the URL only)</small></span><input value={path} onChange={e=>setPath(e.target.value)} placeholder="/home/you/code/my-app  ·  https://github.com/user/repo"/></label>
        <label className="field"><span>Test target URL</span><input value={url} onChange={e=>setUrl(e.target.value)} placeholder="http://localhost:3000  ·  https://staging.mysite.com"/></label>
        {status&&!live&&<Callout tone="safe" title={status.llmMode}>{status.llmModeOn?'Redacted summaries go to your configured provider; code and secrets stay local.':'Fully local — mechanical report, zero LLM calls.'}</Callout>}
        {live&&<Callout tone="warn" title={`Live target — ${targetHost(url)} is not localhost`}>
          The swarm will click through a real website. {prod&&<><b>This host looks like production</b> (no staging-like subdomain). </>}Live runs are read-only unless a safe DB is configured.
          <label className="checkbox" style={{marginTop:12}}><input type="checkbox" checked={owned} onChange={e=>setOwned(e.target.checked)}/><span>I own this target (or have permission to test it), and I understand the swarm will click through it{prod?' — including this production site':''}.</span></label>
        </Callout>}
      </Card>
      <Card><h2>Run shape</h2>
        <label className="range-label"><span>Browser agents <b>{agents}</b>{suggested && agents === suggested && <small style={{ color: 'var(--good)' }}> · auto-sized to memory</small>}</span><input type="range" min="1" max="100" value={agents} onChange={e=>setAgents(+e.target.value)}/></label>
        {suggested && <p className="small muted" style={{ marginTop: -12 }}>Each agent holds a real browser page — heavy pages can cost ~0.5&nbsp;GB. With {freeGb} GB free, <b>{suggested} agents</b> is the safe ceiling on this machine. {agents > suggested && <b style={{ color: 'var(--high)' }}>Above it, the machine may run out of memory mid-run.</b>}</p>}
        {suggested && agents !== suggested && <div className="button-row" style={{ marginTop: 8 }}><Button variant="secondary" onClick={()=>setAgents(suggested)}>Use {suggested} (auto)</Button></div>}
        <label className="field" style={{ marginTop: 16 }}><span>Time budget</span><select value={budget} onChange={e=>setBudget(+e.target.value)}><option value={30}>30 seconds</option><option value={60}>1 minute</option><option value={120}>2 minutes</option><option value={300}>5 minutes</option></select></label></Card>
      <Card><h2>Safe database</h2>
        <p className="lede-small">Clone your local Postgres into a throwaway copy. Restart the app against it, and this run tests in write mode — duplicate writes, race damage and destructive clicks all land in the copy.</p>
        <label className="field"><span>App's local Postgres connection string</span><input value={dbSource} onChange={e=>setDbSource(e.target.value)} placeholder="postgres://user:pass@localhost:5432/mydb"/></label>
        <div className="button-row"><Button variant="secondary" onClick={prepareClone} disabled={dbBusy||!dbSource.trim()}>{dbBusy?'Preparing copy…':'Prepare safe copy'}</Button></div>
        {clones.length>0&&<label className="field" style={{marginTop:12}}><span>Run against</span>
          <select value={safeDb} onChange={e=>setSafeDb(e.target.value)}>
            <option value="">No safe DB — read-only mode</option>
            {clones.map(c=><option key={c.name} value={c.url}>{c.name} · from {c.sourceName}</option>)}
          </select></label>}
        {clones.length>0&&<div style={{display:'flex',flexDirection:'column',gap:4,marginTop:8}}>
          {clones.map(c=><div key={c.name} className="host-row" style={{padding:'8px 10px'}}><span style={{width:20,height:20,fontSize:10,background:'var(--surface-2)',color:'var(--muted)'}}>db</span><div><b style={{fontSize:10}}>{c.name}</b><small style={{fontSize:9}}>from {c.sourceName} · {new Date(c.createdAt).toLocaleString()}</small></div><button className="icon-btn" title="Drop this clone" onClick={()=>removeClone(c.name)}><Icon name="x"/></button></div>)}
        </div>}
        {safeDb&&<CodeBlock code={`DATABASE_URL="${safeDb}"\n# restart your dev server with this, then launch the run`}/>}
        {dbNote&&<Callout tone={safeDb?'safe':'warn'} title={safeDb?'Safe DB attached':'Safe DB'}>{dbNote}</Callout>}
      </Card>
      <Card><h2>Personas</h2><div className="toggle-grid">{personas.map(([l,n],i)=><label className="toggle-row" key={n}><span className="mini-avatar">{l}</span><b>{n}</b><input type="checkbox" checked disabled title="The full roster runs by default"/><i/></label>)}</div><small style={{opacity:.6}}>The full roster runs by default — narrowing it blinded duplicate detection once (phase-5 lesson).</small></Card>
      <Card className="danger-zone"><h2>Risk controls</h2>
        <Toggle label="Allow destructive actions" warning="May delete or permanently change test data." value={risky} setValue={(v)=>v?setModal(true):setRisky(false)}/>
        <Toggle label="Allow external actions" warning="May trigger webhooks, email, or third-party services." value={external} setValue={setExternal}/>
        <Toggle label="Verify duplicate submits (replay)" warning="Replays each double-fired write once to check server-side guards. One extra request per duplicate found." value={idem} setValue={setIdem}/>
      </Card>
    </div><aside className="run-estimate"><Card><h3>Run estimate</h3><div><span>Agents</span><b>{agents}</b></div><div><span>Max duration</span><b>{budget>=60?`${budget/60} min`:`${budget}s`}</b></div><div><span>LLM mode</span><b>{status?(status.llmModeOn?'on':'off'):'…'}</b></div><div><span>Safe DB</span><b>{safeDb?'clone attached':'read-only'}</b></div><div><span>Risk level</span><Badge tone={risky||external||idem?'critical':'good'}>{risky||external||idem?'ELEVATED':'GUARDED'}</Badge></div><Button onClick={launch} icon="play" disabled={launching||!url||(live&&!owned)}>{launching?'Launching…':path?'Review & launch':'Launch — URL only'}</Button><small>Nothing runs until you launch. The Safety Guard checks the target first.</small>
    {error&&<Callout tone="warn" title="Launch failed">{error}</Callout>}
    </Card></aside></div>
    {modal&&<Modal title="Enable destructive actions?" onClose={()=>setModal(false)}><Callout tone="warn" title="This can permanently change test data">Only continue if this is a disposable test copy and you can restore its database.</Callout><label className="checkbox"><input type="checkbox"/><span>I understand this can delete test data.</span></label><div className="button-row"><Button variant="secondary" onClick={()=>setModal(false)}>Cancel</Button><Button variant="danger" onClick={()=>{setRisky(true);setModal(false)}}>Enable destructive actions</Button></div></Modal>}
  </div>
}

function Toggle({label,warning,value,setValue,defaultOn}:{label:string;warning:string;value?:boolean;setValue?:(x:boolean)=>void;defaultOn?:boolean}) {
  return <label className="risk-toggle"><div><b>{label}</b><small>{warning}</small></div><input type="checkbox" checked={value} onChange={e=>setValue?.(e.target.checked)} defaultChecked={value===undefined?defaultOn:undefined}/><i/></label>
}

function Modal({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.currentTarget===e.target)onClose()}}><div className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="card-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose}><Icon name="x"/></button></div>{children}</div></div>
}

/** THE MONITOR WALL — a big black screen embedded in the dashboard: live run
 *  camera, monitor statuses, findings feed, machine gauges. Wakes when a run
 *  starts; otherwise shows the last run's aftermath. Passive and read-only. */
function MonitorWall() {
  const [status, setStatus] = useState<Status | null>(null)
  const [monitors, setMonitors] = useState<Monitor[]>([])
  const [jobs, setJobs] = useState<Array<{ jobId: number; status: string; runId: number | null }>>([])
  const [runs, setRuns] = useState<RunRow[]>([])
  const [report, setReport] = useState<Report | null>(null)
  const [frame, setFrame] = useState<{ agent: number; persona: string; url: string; data: string } | null>(null)
  const [clock, setClock] = useState(new Date())
  const liveJob = jobs.find(j => j.status === 'running')

  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const poll = () => {
      api.status().then(setStatus).catch(() => {})
      api.monitors().then(r => setMonitors(r.monitors)).catch(() => {})
      api.jobs().then(r => setJobs(r.jobs)).catch(() => {})
      api.runs().then(r => setRuns(r.runs)).catch(() => {})
    }
    poll()
    const t = setInterval(poll, 5000)
    return () => clearInterval(t)
  }, [])

  // latest report for the findings feed when no run is live
  useEffect(() => {
    if (!liveJob && runs.length > 0) {
      const latest = runs[0]
      api.report(latest.id).then(r => setReport(r.report)).catch(() => setReport(null))
    }
  }, [runs.length, liveJob?.jobId])

  // camera frames when a run IS live
  useEffect(() => {
    if (!liveJob) { setFrame(null); return }
    return api.events(liveJob.jobId, (ev) => {
      if (ev.type === 'frame') setFrame(ev as unknown as typeof frame)
    })
  }, [liveJob?.jobId])

  const freePct = status?.memoryFreeBytes && status.machine ? Math.round((status.memoryFreeBytes / status.machine.ramBytes) * 100) : null
  const liveFindings = report?.issues ?? []
  const feedSource = liveJob ? 'live run' : report ? `run #${report.runId}` : null

  return <div className="app-page"><AppPageHead title="Monitor wall" copy="One black screen for monitoring: live camera, monitor checks, findings feed, machine health. Passive and read-only — the wall never acts."/>
    <div className="wall" aria-label="Monitor wall">
      <div className="wall-head">
        <span className={`live-dot ${liveJob ? '' : 'idle'}`}/>
        <b>{liveJob ? 'LIVE' : 'IDLE'}</b>
        <span>{liveJob ? `job #${liveJob.jobId} in progress` : 'the wall wakes when a run starts'}</span>
        <span className="wall-clock">{clock.toLocaleTimeString()} · {status?.version ?? ''}</span>
      </div>
      <div className="wall-body">
        <div>
          <h4>Swarm camera</h4>
          {frame ? <div className="camera" style={{ marginBottom: 0 }}>
            <img src={`data:image/jpeg;base64,${frame.data}`} alt={`Agent ${frame.agent + 1} view`}/>
            <div className="camera-overlay"><span className="cam-dot"/><b>Agent {frame.agent + 1}</b><span>{frame.persona}</span><small>{frame.url}</small></div>
          </div> : <div className="wall-empty"><Icon name="eye" size={32}/><span>{feedSource ? `No live frames — showing ${feedSource} below.` : 'No run has ever executed on this machine.'}</span></div>}
          <h4 style={{ marginTop: 20 }}>Findings feed {feedSource && <span style={{ opacity: .5 }}>· {feedSource}</span>}</h4>
          {liveFindings.length === 0 && <div className="wall-empty" style={{ padding: 20 }}><span>Nothing found yet — the feed fills from each run's report.</span></div>}
          {(liveFindings.slice(0, 8)).map(i => <div className="wall-feed-row" key={i.key}>
            <span className={`sev wall-sev-${i.severity}`}/>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.title}</span>
            <small>{i.severity} · {i.observations} obs</small>
          </div>)}
        </div>
        <div>
          <h4>Monitors <span style={{ opacity: .5 }}>· preview, passive</span></h4>
          {monitors.length === 0 && <div className="wall-empty" style={{ padding: 20 }}><span>No monitors configured — add one to watch a site over time.</span></div>}
          {monitors.map(m => <div className="wall-monitor" key={m.id}>
            <span className={`st ${m.enabled ? '' : 'paused'}`}/>
            <span>{m.name}<br/><small style={{ marginLeft: 0 }}>{m.url.replace(/^https?:\/\//, '')}</small></span>
            <small>{m.frequency} · {m.last_run_at ? `ran ${new Date(m.last_run_at).toLocaleDateString()}` : 'never run'}</small>
          </div>)}
          <h4 style={{ marginTop: 24 }}>Machine</h4>
          <div className="wall-gauge"><small><span>memory free</span><span>{status?.memoryFreeBytes ? `${(status.memoryFreeBytes / 1024 ** 3).toFixed(1)} GB` : '…'}</span></small>
            <div className="gauge"><i style={{ width: `${freePct ?? 0}%`, background: freePct && freePct < 15 ? 'var(--crit)' : '#57BD85' }}/></div></div>
          <div className="wall-gauge"><small><span>agents running</span><span>{status?.jobsRunning ?? 0}</span></small>
            <div className="gauge"><i style={{ width: `${Math.min(100, (status?.jobsRunning ?? 0) * 100)}%` }}/></div></div>
          <div className="wall-gauge"><small><span>LLM mode</span><span>{status ? (status.llmModeOn ? 'redacted summaries' : 'fully local') : '…'}</span></small></div>
          {status?.machine && <div className="wall-gauge"><small><span>machine</span><span>{status.machine.cores} cores</span></small></div>}
        </div>
      </div>
    </div>
  </div>
}

function ExportedTests() {
  // [sample] until a run exports tests from this dashboard — the list is
  // populated by the real export endpoint per finding
  const rows: Array<[string, string, string, 'pass'|'refused']> = [
    ['uip-dead-submit.spec.ts', 'act:dead-submit', 'Stability: 20/20 replays passed', 'pass'],
    ['uip-console-notafunction.spec.ts', 'ep:/:page:Uncaught ReferenceError: notAFunction', 'Stability: 20/20 replays passed', 'pass'],
    ['uip-request-missing-png.spec.ts', 'ep:/missing.png:req:404', 'unstable: 18/20 — refused, not emitted', 'refused'],
  ]
  return <div className="app-page narrow-app"><AppPageHead title="Exported tests" copy="Confirmed fixes become Playwright tests you own. The stability gate refuses anything it cannot pass consistently."/>
    <Card><div className="card-head" style={{ marginBottom: 8 }}><h2>Tests</h2><Badge tone="neutral">[sample data]</Badge></div>
      {rows.map(([file, cluster, stability, kind]) => <div className="test-row" key={file}>
        <Icon name="file"/><div><b>{file}</b><small>from {cluster} [sample]</small></div>
        <span className={`stability ${kind==='refused'?'refused':''}`}>{stability}</span>
        <Badge tone={kind==='pass'?'good':'critical'}>{kind==='pass'?'pinned':'refused'}</Badge>
      </div>)}
      <p className="lede-small" style={{ marginTop: 16, border: 0 }}>Export a test from any finding verified as fixed — the stability gate replays it N of N first, and refuses flaky tests.</p>
    </Card>
  </div>
}

function Acknowledged() {
  const [items, setItems] = useState<Array<{ id: number; cluster_key: string; title: string | null; reason: string | null; created_at: string }>>([])
  const [restored, setRestored] = useState('')
  const load = () => api.ignored().then(r => setItems(r.ignored)).catch(() => {})
  useEffect(() => { load() }, [])
  const restore = async (id: number) => { await api.unignore(id).catch(() => {}); setRestored(String(id)); load() }
  return <div className="app-page narrow-app"><AppPageHead title="Acknowledged findings" copy="Suppressed from every report read by cluster fingerprint. Stored reports are never rewritten — restoring is instant."/>
    {restored && <Callout tone="safe" title="Restored">The finding returns to reports on the next read.</Callout>}
    {items.length === 0 && <Card><p>Nothing acknowledged. Use the acknowledge button on any report finding to suppress known clusters — with a reason — and they land here with one-click restore.</p></Card>}
    {items.length > 0 && <Card><div className="card-head" style={{ marginBottom: 8 }}><h2>Suppressed clusters</h2><Badge tone="neutral">{items.length}</Badge></div>
      {items.map(i => <div className="finding-preview" key={i.id}>
        <Badge tone="neutral">Known</Badge>
        <div><b>{i.title ?? i.cluster_key}</b><small>{i.reason ? `"${i.reason}" · ` : ''}acknowledged {new Date(i.created_at).toLocaleString()}</small></div>
        <button className="icon-btn" title="Restore to reports" onClick={() => restore(i.id)}><Icon name="eye"/></button>
      </div>)}
    </Card>}
  </div>
}

function RaceVolley() {
  const [phase, setPhase] = useState<'armed'|'held'|'released'>('armed')
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  useEffect(() => {
    if (reduced) { setPhase('released'); return }
    const t1 = setTimeout(() => setPhase('held'), 1200)
    const t2 = setTimeout(() => setPhase('released'), 3200)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [reduced])
  const lanes = ['Alice', 'Double-Clicker', 'Wanderer', 'Bob']
  return <div className="app-page narrow-app"><AppPageHead title="Race volley" copy="Every matching write is held at the network boundary until all contexts' requests arrive — then released in one tick."/>
    <Card><div className="card-head" style={{ marginBottom: 20 }}><h2>Barrier timeline</h2><Badge tone={phase==='released'?'good':'neutral'}>{phase}</Badge></div>
      <div className="volley">
        {lanes.map((l, i) => <div className="volley-lane" key={l}>
          <small>{l} [sample]</small>
          <div className="volley-track"><span className="volley-held"/><span className={`volley-dot ${phase==='held'?'held':''} ${phase==='released'?'released':''}`} style={{ left: `${8 + i * 4}%`, transitionDelay: phase==='released' ? `${i * 30}ms` : '0ms' }}/></div>
        </div>)}
      </div>
      <p className="lede-small" style={{ marginTop: 20 }}>{phase==='released' ? 'Released together — arrivals cluster within 80 ms despite 0–400 ms of client-side jitter. [sample]' : 'Requests arrive at the barrier and wait… [sample]'}</p>
      {phase==='released' && <Callout tone="warn" title="Invariant that broke [sample]">no duplicate purchases within 1 s — actual: 2 (20 concurrent "Redeem coupon"). The honest limit: the barrier sits at the HTTP boundary, not inside Postgres.</Callout>}
    </Card>
  </div>
}

function AuthzAudit() {
  const project=loadProject()
  const [url,setUrl]=useState(project?.url??'http://localhost:3000')
  const [profiles,setProfiles]=useState<Array<{name:string;hasState:boolean}>>([])
  const [status,setStatus]=useState<'idle'|'running'|'done'>('idle')
  const [result,setResult]=useState<{runId:number;crawled:number;tested:number;exposures:number;target:string}|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{ api.authzProfiles().then(r=>setProfiles(r.profiles)).catch(()=>{}) },[])
  const run=async()=>{
    if(!url.trim()) return
    setStatus('running'); setError(''); setResult(null)
    try{
      await api.authzAudit(url.trim())
      for(let i=0;i<90;i++){
        await new Promise(r=>setTimeout(r,2000))
        const st=await api.authzStatus()
        if(st.status==='done'){
          if(st.error) setError(st.error)
          if(st.result) setResult(st.result)
          setStatus('done')
          return
        }
      }
      setError('audit timed out'); setStatus('idle')
    }catch(e){ setError(String(e instanceof Error?e.message:e)); setStatus('idle') }
  }
  const tone=(c:string)=>c==='exposed'?'critical':c==='possible'?'high':c==='guarded'?'good':'neutral'
  return <div className="app-page narrow-app"><AppPageHead title="Authorization check" copy="Log in as user A, replay A's resources as user B and a guest — flag any data that crosses the line."/>
    <Card><h2>Target</h2>
      <label className="field"><span>App URL (must be running)</span><input value={url} onChange={e=>setUrl(e.target.value)} placeholder="http://localhost:3000"/></label>
      {profiles.length>0
        ? <Callout tone="safe" title={`${profiles.length} login profile${profiles.length===1?'':'s'} configured`}>Crawling as <b>{profiles[0]!.name}</b>{profiles.length>1?`, replaying as ${profiles.slice(1).map(p=>p.name).join(', ')} and a guest`:' and a guest'} — read-only GETs only.</Callout>
        : <Callout tone="warn" title="No login profiles configured">Add <code>auth.profiles</code> to <code>uipocalypse.config.yaml</code> — named Playwright storage-state files. The audit needs at least one authenticated user to crawl as.<CodeBlock code={`auth:\n  profiles:\n    - { name: alice, storageState: .auth/alice.json }\n    - { name: bob,   storageState: .auth/bob.json }`}/></Callout>}
      <div className="button-row" style={{marginTop:12}}><Button icon="play" disabled={status==='running'||profiles.length===0} onClick={run}>{status==='running'?'Auditing…':'Run authorization audit'}</Button></div>
      {error&&<Callout tone="warn" title="Audit failed">{error}</Callout>}
    </Card>
    {result&&<Card><div className="card-head"><h2>Audit result</h2><Badge tone={result.exposures>0?'critical':'good'}>{result.exposures===0?'No exposures':`${result.exposures} flagged`}</Badge></div>
      <div className="metric-grid three">
        <Card><small>URLs crawled</small><strong>{result.crawled}</strong></Card>
        <Card><small>Replays</small><strong>{result.tested}</strong></Card>
        <Card><small>Flagged</small><strong>{result.exposures}</strong></Card>
      </div>
      {result.results && result.results.length > 0 && (() => { const profiles = [...new Set(result.results.map(r => r.profile))]; return <div className="matrix" style={{ '--cols': profiles.length + 1 } as React.CSSProperties}>
        <div className="mx-head">resource</div>
        {profiles.map(p => <div className="mx-head" key={p}>{p}</div>)}
        {[...new Set(result.results.map(r => r.url))].slice(0, 12).map(u => <div key={u} className="matrix-row">
          <div className="mx-cell"><b style={{ fontSize: 12 }}>{new URL(u).pathname}</b></div>
          {[...new Set(result.results.map(r => r.profile))].map(p => {
            const r = result.results!.find(x => x.url === u && x.profile === p)
            const cls = r?.classification ?? 'own'
            const tone = cls === 'exposed' ? 'mx-exposed' : cls === 'possible' ? 'mx-possible' : cls === 'shared' ? 'mx-shared' : cls === 'own-data' ? 'mx-own' : 'mx-guarded'
            return <div className="mx-cell" key={p} title={r?.note}><span className={`mx-state ${tone}`}/><span className="mx-note">{r ? `${cls} · ${r.status}` : '—'}</span></div>
          })}
        </div>)}
      </div>})}
      <p className="lede-small">Exposed = a 200 with the same body the owner received. Possible = a 200 with different content on an id-scoped resource. Guarded = the check exists. Shared = a public page. Every flag is on run #{result.runId} with its own report.</p>
      <Button to={`/app/report?run=${result.runId}`} icon="report">Open the report</Button>
    </Card>}
  </div>
}

function LiveRun() {
  const {query}=routeParts()
  const jobId=Number(query.get('job')??0)
  const [events,setEvents]=useState<JobEvent[]>([])
  const [frame,setFrame]=useState<{agent:number;persona:string;url:string;at:number;data:string}|null>(null)
  const [status,setStatus]=useState<'running'|'done'|'error'|'unknown'>('unknown')
  const [runId,setRunId]=useState<number|null>(null)
  const [error,setError]=useState('')
  const project=loadProject()

  useEffect(()=>{
    if(!jobId) return
    setStatus('running')
    const off=api.events(jobId,(ev)=>{
      // camera frames are ephemeral: keep only the latest, never accumulate
      if(ev.type==='frame'){ setFrame(ev as unknown as {agent:number;persona:string;url:string;at:number;data:string}); return }
      setEvents(prev=>[...prev,ev])
      if(ev.type==='done'){ setStatus('done'); setRunId(ev.runId as number) }
      if(ev.type==='error'){ setStatus('error'); setError(String(ev.error)) }
    })
    api.job(jobId).then(j=>{ if(j.status!=='running'){ setStatus(j.status); setRunId(j.runId??null); if(j.error) setError(j.error) } }).catch(()=>{})
    return off
  },[jobId])

  const phases=['Scan','Plan','Scout','Swarm','Report']
  const phaseEvents=events.filter(e=>e.type==='phase').map(e=>e.phase as string)
  const activeIdx=phases.findIndex(p=>phaseEvents.includes(p))
  const started=events[0]?.at
  const [now,setNow]=useState(Date.now())
  const [liveStatus,setLiveStatus]=useState<Status|null>(null)
  const [stopping,setStopping]=useState(false)
  useEffect(()=>{ const t=setInterval(()=>setNow(Date.now()),1000); return ()=>clearInterval(t) },[])
  useEffect(()=>{ const t=setInterval(()=>{ api.status().then(setLiveStatus).catch(()=>{}) },5000); api.status().then(setLiveStatus).catch(()=>{}); return ()=>clearInterval(t) },[])
  const elapsed=started?Math.max(0,Math.round((now-started)/1000)):0
  const stopRun=async()=>{ if(!jobId) return; setStopping(true); try{ await api.stopJob(jobId) }catch{} }
  const freePct=liveStatus?.memoryFreeBytes && liveStatus.machine ? Math.round((liveStatus.memoryFreeBytes/liveStatus.machine.ramBytes)*100) : null
  const swarmEv=events.find(e=>e.type==='swarm') as {steps?:number; verification?:{attempted:number;reproduced:number;flaky:number;unverifiable:number}}|undefined
  const feedEvents=events.filter(e=>e.type==='findings').slice(-1).flatMap(e=>(e as unknown as {findings:Array<{id:number;type:string;severity:string;evidence:Record<string,unknown>}>}).findings).slice(0,6)

  if(!jobId) return <div className="app-page"><AppPageHead title="No live run" copy="Start one from New run."/><Card><p style={{padding:'1rem'}}><a href="#/app/new-run">Configure a run</a> to watch it live.</p></Card></div>

  return <div className="app-page"><AppPageHead title={`Job #${jobId} — ${status==='running'?'running':status==='done'?'completed':'starting'}`} copy={project?project.url:''} actions={status==='done'&&runId?<Button to={`/app/report?run=${runId}`} icon="report">Open report</Button>:undefined}/>
    {error&&<Callout tone="warn" title="Run failed">{error}</Callout>}
    <div className="phase-bar">{phases.map((p,i)=><div className={status==='done'||i<activeIdx?'done':i===activeIdx?'active':''} key={p}><span>{phaseEvents.includes(p)?<Icon name="check"/>:i+1}</span><b>{p}</b><i/></div>)}</div>
    <div className="metric-grid four"><Metric label="Phase" value={activeIdx>=0?phases[activeIdx]!:'…'}/><Metric label="Steps executed" value={swarmEv?String(swarmEv.steps??'…'):'—'}/><Metric label="Live findings" value={String(feedEvents.length||'…')}/><Metric label="Elapsed" value={`${String(Math.floor(elapsed/60)).padStart(2,'0')}:${String(elapsed%60).padStart(2,'0')}`} note="since first event"/></div>
    {status==='running'&&<div className="metric-grid two" style={{ marginBottom: 20 }}>
      <Card><small style={{ display:'flex', justifyContent:'space-between', font: '500 11px Inter', color:'var(--muted)' }}><span>memory free</span><span>{liveStatus?.memoryFreeBytes?`${(liveStatus.memoryFreeBytes/1024**3).toFixed(1)} GB`:'…'}</span></small><div className={`gauge ${freePct!==null&&freePct<15?'crit':freePct!==null&&freePct<30?'warn':''}`}><i style={{width:`${freePct??0}%`}}/></div>{freePct!==null&&freePct<15&&<small style={{color:'var(--crit)',fontSize:11,display:'block',marginTop:6}}>low — the machine may run out mid-run</small>}</Card>
      <Card style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}><small style={{font:'500 11px Inter',color:'var(--muted)'}}>operator control</small><Button variant="danger" disabled={stopping} onClick={stopRun}>{stopping?'Stopping…':'Stop run'}</Button><small style={{fontSize:11,color:'var(--muted)'}}>stops cleanly — the report covers what ran</small></Card>
    </div>}
    <div className="live-grid"><Card><div className="card-head"><h2>Agent swarm</h2><span className="live-dot">{status==='running'?'Live':'Done'}</span></div>
      <div className="camera">
        {frame
          ? <>
            <img src={`data:image/jpeg;base64,${frame.data}`} alt={`Live view of agent ${frame.agent+1} (${frame.persona})`}/>
            <div className="camera-overlay"><span className="cam-dot" title="This is a real frame from an agent's browser"/><b>Agent {frame.agent+1}</b><span>{frame.persona}</span><small>{frame.url}</small></div>
          </>
          : <div className="camera-empty"><Icon name="eye" size={28}/><small>{status==='running'?'Waiting for the swarm phase — the camera follows the busiest agent…':'Frames stream here while the swarm runs.'}</small></div>}
      </div>
      <div className="agent-grid">{personas.map(([l,n],i)=><div className="agent-tile" key={n}><span className={`agent-face p${i}`}>{l}</span><div><b>{n}</b><small>{phaseEvents.includes('swarm')?'running':'queued'}</small></div><span className="pulse"/></div>)}</div>
      {swarmEv?.verification&&swarmEv.verification.attempted>0&&<p className="lede-small" style={{marginTop:12}}>Verification sweep: {swarmEv.verification.attempted} finding{swarmEv.verification.attempted===1?'':'s'} re-performed on fresh pages — {swarmEv.verification.reproduced} reproduced, {swarmEv.verification.flaky} flaky (downgraded), {swarmEv.verification.unverifiable} not re-verifiable.</p>}
    </Card>
    <Card><div className="card-head"><h2>Live findings</h2><Badge tone="neutral">Real</Badge></div><div className="feed">{feedEvents.map((f)=><div key={f.id}><span className={f.severity==='high'?'feed-high':'feed-med'}><Icon name="warning"/></span><div><b>{String(f.evidence.action??f.evidence.message??f.evidence.url??f.type)}</b><small>{f.type} · {f.severity}</small></div></div>)}{feedEvents.length===0&&<p style={{opacity:.6,padding:'.5rem'}}>Findings stream in during the swarm phase…</p>}</div></Card></div>
  </div>
}

function RunReport({shared=false}:{shared?:boolean}) {
  const {query}=routeParts()
  const [runs,setRuns]=useState<RunRow[]|null>(null)
  const [report,setReport]=useState<Report|null>(null)
  const [error,setError]=useState('')
  const requested=Number(query.get('run')??0)
  useEffect(()=>{ api.runs().then(r=>setRuns(r.runs)).catch(()=>{}) },[])
  const runId=requested||runs?.[runs.length-1]?.id||0
  const runRow=runs?.find(r=>r.id===runId)??null
  useEffect(()=>{ if(runId) api.report(runId).then(r=>setReport(r.report)).catch(e=>setError(String(e.message??e))) },[runId])
  const issues=report?.issues??[]
  const known=report?.knownIssues??[]
  const cov=report?.coverage
  const tone=(s:string)=>s==='high'?'high':s==='critical'?'critical':s==='medium'?'medium':'neutral'
  const [ackKey,setAckKey]=useState<string|null>(null)
  const [ackReason,setAckReason]=useState('')
  const refresh=()=>{ if(runId) api.report(runId).then(r=>setReport(r.report)).catch(()=>{}) }
  const acknowledge=async()=>{ if(!ackKey||!runId) return; await api.ignoreIssue(runId,ackKey,ackReason.trim()||undefined).catch(()=>{}); setAckKey(null); setAckReason(''); refresh() }
  const unacknowledge=async(id:number)=>{ await api.unignore(id).catch(()=>{}); refresh() }

  return <div className={shared?'shared-report page-width':'app-page'}>{shared&&<div className="shared-head"><Logo/><Badge tone="blue">Shared report</Badge></div>}<AppPageHead title={report?`Run report #${report.runId}`:'Run report'} copy={report?`${report.run.targetUrl} · ${report.run.agents} agents · ${new Date(report.run.startedAt??Date.now()).toLocaleString()}`:'loading…'} actions={!shared&&runId?<><Button to={`/app/graph?run=${runId}`} variant="secondary">State graph</Button><Button to={`/app/compare?run=${runId}`} variant="secondary">Compare run</Button></>:undefined}/>
    <div className="report-loop" style={{ marginBottom: 20 }}><Card><div className="card-head" style={{ marginBottom: 16 }}><h2 style={{ fontSize: 16 }}>The loop on this run</h2><Badge tone="neutral">sample stages</Badge></div><LoopStepper stage={issues.some(i=>i.fixVerified?.verdict==='fixed') ? 2 : 0} /></Card></div>
    {error&&<Callout tone="warn" title="Report unavailable">{error}</Callout>}
    {report&&report.targetUnreachable&&<Callout tone="warn" title={report.targetUnreachable.mode==='never'?'THE TARGET WAS NEVER REACHABLE':'THE TARGET BECAME UNREACHABLE DURING THE RUN'}>{report.targetUnreachable.refused} of {report.targetUnreachable.totalObservations} observations were connection-refused{report.targetUnreachable.agentsAtCollapse?`, at ~${report.targetUnreachable.agentsAtCollapse} agents`:''} — this report is not a bug list.</Callout>}
    {report&&<Callout tone="info" title="Run scope">Tested {report.run.targetUrl} with {report.run.agents} browser agents in {(report.run.wallMs/1000).toFixed(0)}s.{report.skippedActions?.length?` ${report.skippedActions.length} action${report.skippedActions.length===1?'':'s'} were skipped by safety policy (listed below).`:''}{report.disabledClasses?.length?` Detection classes not run: ${report.disabledClasses.join(', ')}.`:''}</Callout>}
    <div className="report-summary">
      <Card><small>Findings</small><strong>{issues.length}</strong><div className="severity-line">{issues.slice(0,6).map(i=><i key={i.key} className={i.severity}/>)}</div></Card>
      <Card><small>Action coverage</small><strong>{cov?`${cov.reachedActions} / ${cov.discoveredActions}`:'…'}</strong><span>reachable actions exercised</span></Card>
      <Card><small>Reviewed by</small><strong className="small-value">{report?(report.reviewedBy==='llm'?'LLM':'mechanical template'):''}</strong><span>{report?.reviewReason??report?.run.llmModels??''}</span></Card>
      <Card><small>Machine</small><strong className="small-value">{report?.run.machine?`${report.run.machine.cores} cores`:'—'}</strong><span>{report?.run.machine?`${report.run.machine.cpu} · ${(report.run.machine.ramBytes/1024**3).toFixed(1)} GB RAM`:''}</span></Card>
    </div>
    {cov&&<div className="funnel"><div style={{width:'100%'}}>{cov.discoveredActions} discovered actions</div><div style={{width:`${cov.discoveredActions?Math.max(8,(cov.reachedActions+(report?.skippedActions?.length??0))/cov.discoveredActions*100):100}%`}}>{cov.reachedActions+(report?.skippedActions?.length??0)} safe to attempt</div><div style={{width:`${cov.discoveredActions?Math.max(4,cov.reachedActions/cov.discoveredActions*100):50}%`}}>{cov.reachedActions} exercised</div><div style={{width:`${cov.discoveredActions?Math.max(3,issues.length/cov.discoveredActions*100):10}%`}}>{issues.length} findings</div></div>}
    {report?.skippedActions&&report.skippedActions.length>0&&<Card><div className="card-head"><h2>Skipped by safety policy ({report.skippedActions.length}) — not tested</h2></div>{report.skippedActions.map(s=><div className="finding-preview" key={s.label}><Badge tone="neutral">Skipped</Badge><div><b>{s.label}</b><small>{s.reason}</small></div></div>)}</Card>}
    <div className="report-list"><div className="card-head"><h2>Findings by cluster</h2><div><Badge tone="neutral">Severity ↓</Badge><Badge tone="good">real data</Badge></div></div>
      {issues.map(i=>{const v=issueVerdicts(i);const markers=[
        v.fixVerified&&(v.fixVerified.verdict==='fixed'?'fix verified ✓':v.fixVerified.verdict==='still-broken'?'still broken after fix':'fix check: '+v.fixVerified.verdict),
        v.reproduced===true&&'reproduced on retry',
        v.reproduced===false&&'flaky — downgraded',
        v.reproduced==='unverifiable'&&'not re-verifiable',
        v.corroboration&&'static + runtime agree',
        v.idempotency==='idempotent'&&'server absorbs repeats',
        v.idempotency==='harmful'&&'duplicate damage confirmed',
        v.operation&&`operation ${v.operation}`,
      ].filter(Boolean).join(' · ');return <div key={i.key} style={{position:'relative'}}>
        <a href={`#/app/finding?run=${runId}&key=${encodeURIComponent(i.key)}`} className="finding-row"><Badge tone={tone(i.severity) as 'critical'|'high'|'medium'|'neutral'}>{i.severity}</Badge><div><b>{i.title}</b><small>{i.file?`${i.file}${i.line?':'+i.line:''}`:`${i.observations} observations`}{markers?` · ${markers}`:''}</small></div><div className="confidence"><span>Confidence</span><b>{i.confidence}</b></div><div className="repro"><span>Observations</span><b>{i.observations}</b></div><Icon name="arrow"/></a>
        {!shared&&<button className="icon-btn" title="Acknowledge as known issue — suppresses this cluster in future reports" style={{position:'absolute',right:34,top:'50%',transform:'translateY(-50%)'}} onClick={()=>setAckKey(i.key)}><Icon name="eye"/></button>}
      </div>})}
      {report&&issues.length===0&&<p style={{padding:'1rem',opacity:.7}}>{report.summary}</p>}
    </div>
    {known.length>0&&<Card><div className="card-head"><h2>Known issues — suppressed ({known.length})</h2><Badge tone="neutral">acknowledged</Badge></div>
      {known.map(k=><div className="finding-preview" key={k.key}><Badge tone="neutral">Known</Badge><div><b>{k.title}</b><small>{k.reason?`"${k.reason}" · `:''}acknowledged {new Date(k.ignoredAt).toLocaleString()} · hidden from findings, not from history</small></div>{!shared&&<button className="icon-btn" title="Un-acknowledge — the issue returns to findings immediately" onClick={()=>unacknowledge(k.id)}><Icon name="eye"/></button>}</div>)}
      <p style={{opacity:.55,fontSize:10}}>Acknowledged clusters are suppressed from every report read — the stored reports are never rewritten, and un-acknowledging restores the issue instantly.</p>
    </Card>}
    {ackKey&&<Modal title="Acknowledge as known issue?" onClose={()=>setAckKey(null)}>
      <Callout tone="warn" title="This suppresses the cluster from future reports">The finding stays in the run history and can be restored at any time.</Callout>
      <label className="field"><span>Why is this a known issue? <small style={{opacity:.55}}>(optional — shown next to the suppressed entry)</small></span><input value={ackReason} onChange={e=>setAckReason(e.target.value)} placeholder="intentional placeholder · third-party widget · fixed on main…"/></label>
      <div className="button-row"><Button variant="secondary" onClick={()=>setAckKey(null)}>Cancel</Button><Button onClick={acknowledge}>Acknowledge</Button></div>
    </Modal>}
  </div>
}

function FindingDetail() {
  const {query}=routeParts()
  const runId=Number(query.get('run')??0)
  const findingKey=query.get('key')??''
  const [report,setReport]=useState<Report|null>(null)
  const [verdict,setVerdict]=useState('unsure'); const [toast,setToast]=useState(false)
  const [verifying,setVerifying]=useState<'idle'|'running'|'done'>('idle')
  const [verifyError,setVerifyError]=useState('')
  const [exported,setExported]=useState<Array<{filename:string;content:string}>|null>(null)
  const [exporting,setExporting]=useState(false)
  useEffect(()=>{ if(runId) api.report(runId).then(r=>setReport(r.report)).catch(()=>{}) },[runId])
  const issue=report?.issues.find(i=>i.key===findingKey)??null
  const verifyFix=async()=>{
    if(!runId) return
    setVerifying('running'); setVerifyError('')
    try{
      await api.verifyFix(runId, findingKey)
      // poll until the replay finishes, then refetch — the verdict rides on the issue
      for(let i=0;i<60;i++){
        await new Promise(r=>setTimeout(r,2000))
        const st=await api.verifyStatus(runId)
        if(st.status==='done'){
          if(st.error) setVerifyError(st.error)
          setVerifying('done')
          api.report(runId).then(r=>setReport(r.report)).catch(()=>{})
          return
        }
        if(st.status==='never'){ setVerifyError('verification did not start'); setVerifying('idle'); return }
      }
      setVerifyError('verification timed out'); setVerifying('idle')
    }catch(e){ setVerifyError(String(e instanceof Error?e.message:e)); setVerifying('idle') }
  }
  const exportTest=async()=>{
    if(!runId) return
    setExporting(true); setExported(null)
    try{
      const r=await api.exportTest(runId, findingKey)
      setExported(r.files.length?r.files:null)
    }catch(e){ setVerifyError(String(e instanceof Error?e.message:e)) }
    setExporting(false)
  }
  if(report&&!issue) return <div className="app-page"><AppPageHead title="Finding not found" copy={`No finding with key ${findingKey} in run #${runId}.`}/><Button to={`/app/report?run=${runId}`} variant="secondary">Back to report</Button></div>
  if(!report) return <div className="app-page"><AppPageHead title="Loading finding…"/></div>
  const sevTone=(s:string)=>s==='high'?'high':s==='critical'?'critical':s==='medium'?'medium':'neutral'
  const copyPrompt=()=>{ navigator.clipboard?.writeText(issue!.fixPrompt); setToast(true); setTimeout(()=>setToast(false),1800) }
  const v=issueVerdicts(issue!)
  const fv=v.fixVerified
  return <div className="app-page"><AppPageHead title={issue!.title} copy={`Run #${runId} · ${issue!.observations} observations`} actions={<><Button icon="copy" onClick={copyPrompt}>Copy fix prompt</Button><Button variant="secondary" icon="check" disabled={verifying==='running'} onClick={verifyFix}>{verifying==='running'?'Verifying…':'Verify fix'}</Button>{fv&&fv.verdict==='fixed'&&<Button variant="secondary" icon="file" disabled={exporting} onClick={exportTest}>{exporting?'Exporting…':'Export Playwright test'}</Button>}</>}/>
    <Card style={{ marginBottom: 20 }}><div className="card-head" style={{ marginBottom: 16 }}><h2 style={{ fontSize: 15 }}>This finding's loop</h2>{exported&&<Badge tone="good">pinned</Badge>}</div><LoopStepper stage={exported ? 3 : fv?.verdict==='fixed' ? 2 : 1} /></Card>
    <div className="finding-badges"><Badge tone={sevTone(issue!.severity) as 'critical'|'high'|'medium'|'neutral'}>{issue!.severity}</Badge><Badge tone="good">{issue!.confidence} confidence</Badge>{issue!.types.slice(0,2).map(t=><Badge tone="blue" key={t}>{t.replace(/_/g,' ')}</Badge>)}
      {v.reproduced===true&&<Badge tone="good">Reproduced on retry</Badge>}
      {v.reproduced===false&&<Badge tone="critical">Flaky — downgraded</Badge>}
      {v.reproduced==='unverifiable'&&<Badge tone="neutral">Not re-verifiable</Badge>}
      {v.corroboration&&<Badge tone="blue">Static + runtime agree</Badge>}
      {v.idempotency==='idempotent'&&<Badge tone="good">Idempotent — absorbed</Badge>}
      {v.idempotency==='harmful'&&<Badge tone="critical">Damage confirmed</Badge>}
      {v.operation&&<Badge tone="neutral">{v.operation}</Badge>}
      {fv&&<Badge tone={fv.verdict==='fixed'?'good':fv.verdict==='still-broken'?'critical':'neutral'}>{fv.verdict === 'still-broken' ? 'Still broken' : fv.verdict==='fixed' ? 'Fixed ✓ verified' : fv.verdict}</Badge>}
      <Badge tone="neutral">Real data</Badge></div>
    {(verifying==='running')&&<Callout tone="info" title="Replaying the finding against the app now">A fresh browser is re-running exactly what the swarm recorded. The verdict lands here when it finishes.</Callout>}
    {verifyError&&<Callout tone="warn" title="Verification failed">{verifyError}</Callout>}
    {fv&&<Callout tone={fv.verdict==='fixed'?'safe':fv.verdict==='still-broken'?'warn':'info'} title={`Fix verification — ${fv.verdict === 'still-broken' ? 'still broken' : fv.verdict}`}>
      {fv.note}<small style={{display:'block',marginTop:6,opacity:.6}}>verified {new Date(fv.verifiedAt).toLocaleString()} — replayed against the app as it was at that moment. Verify again after any further change.</small>
    </Callout>}
    {exported&&exported.map(f=><Card key={f.filename}><div className="card-head"><h2>{f.filename}</h2><Badge tone="neutral">yours to keep</Badge></div>
      <p className="lede-small">A self-contained Playwright test — it pins this fix forever. Save it in your repo (e.g. tests/), then <code>npm i -D @playwright/test && npx playwright install chromium</code>. Set <code>UIP_BASE_URL</code> if the port changes.</p>
      <CodeBlock code={f.content}/>
    </Card>)}
    {(v.reproNote||v.idempotencyNote||v.corroboration)&&<Callout tone="info" title="How this verdict was reached">
      {v.reproNote&&<p style={{margin:'0 0 6px'}}>{v.reproNote}</p>}
      {v.idempotencyNote&&<p style={{margin:'0 0 6px'}}>{v.idempotencyNote}</p>}
      {v.corroboration&&<p style={{margin:0}}>{v.corroboration}</p>}
    </Callout>}
    <div className="finding-layout"><div>
      <Card><h2>What broke</h2><p>{issue!.rootCause}</p><Callout tone="warn" title="Paste into your coding agent">The fix prompt below carries the evidence your agent needs.</Callout><CodeBlock code={issue!.fixPrompt}/></Card>
      <Card><h2>Steps to reproduce</h2>{issue!.steps.length?<ol className="repro-steps">{issue!.steps.map((s,i)=><li key={i}><span>{i+1}</span><code>{s}</code></li>)}</ol>:<p style={{opacity:.6}}>No step trace recorded for this finding.</p>}</Card>
      <Card><div className="card-head"><h2>Evidence</h2><Badge tone="neutral">{issue!.evidence.length} SAMPLE{issue!.evidence.length===1?'':'S'}</Badge></div><CodeBlock code={issue!.evidence.map(e=>JSON.stringify(e,null,2)).join('\n\n')||'{}'}/></Card>
    </div><aside>
      {issue!.file&&<Card><small>Affected code</small><h3>{issue!.file}{issue!.line?`:${issue!.line}`:''}</h3><a href="#/app/static-scan">Open in static scan <Icon name="arrow"/></a></Card>}
      <Card><h3>Your verdict</h3><p>Help future comparisons understand this finding.</p><div className="verdicts">{['real','false positive','unsure'].map(x=><button className={verdict===x?'active':''} onClick={()=>setVerdict(x)} key={x}>{x}</button>)}</div></Card>
    </aside></div>{toast&&<div className="toast"><Icon name="check"/> Fix prompt copied with evidence</div>}
  </div>
}

function StateGraph() {
  const {query}=routeParts()
  const [runs,setRuns]=useState<RunRow[]|null>(null)
  const [graph,setGraph]=useState<Graph|null>(null)
  const [zoom,setZoom]=useState(1)
  const [pan,setPan]=useState({x:0,y:0})
  const [positions,setPositionState]=useState<Map<number,{x:number;y:number}>>(new Map())
  const canvasRef=useRef<HTMLDivElement>(null)
  const canvasDragRef=useRef<{x:number;y:number}|null>(null)
  const nodeDragRef=useRef<{id:number;startX:number;startY:number;mouseX:number;mouseY:number}|null>(null)
  useEffect(()=>{ api.runs().then(r=>setRuns(r.runs)).catch(()=>{}) },[])
  const runId=Number(query.get('run')??0)||runs?.[runs.length-1]?.id||0
  useEffect(()=>{ if(runId) api.graph(runId).then(setGraph).catch(()=>{}) },[runId])

  const zoomBy=(factor:number,cx?:number,cy?:number)=>{
    setZoom(z=>{
      const nz=Math.min(3,Math.max(0.25,z*factor))
      if(cx!==undefined&&cy!==undefined){
        setPan(p=>{
          const s=nz/z
          return { x: cx-(cx-p.x)*s, y: cy-(cy-p.y)*s }
        })
      }
      return nz
    })
  }
  const onWheel=(e:React.WheelEvent)=>{
    e.preventDefault()
    const rect=canvasRef.current?.getBoundingClientRect()
    if(!rect) return
    const cx=e.clientX-rect.left, cy=e.clientY-rect.top
    zoomBy(e.deltaY<0?1.15:1/1.15,cx,cy)
  }
  const onCanvasDown=(e:React.MouseEvent)=>{
    if((e.target as HTMLElement).closest('.graph-node')) return
    canvasDragRef.current={x:e.clientX-pan.x,y:e.clientY-pan.y}
  }
  const onNodeDown=(e:React.MouseEvent,nodeId:number)=>{
    e.stopPropagation()
    const node=positions.get(nodeId)
    if(!node) return
    nodeDragRef.current={id:nodeId,startX:node.x,startY:node.y,mouseX:e.clientX,mouseY:e.clientY}
  }
  const onMouseMove=(e:React.MouseEvent)=>{
    const nd=nodeDragRef.current
    if(nd){
      const dx=(e.clientX-nd.mouseX)/zoom
      const dy=(e.clientY-nd.mouseY)/zoom
      setPositionState(prev=>{
        const next=new Map(prev)
        next.set(nd.id,{x:nd.startX+dx,y:nd.startY+dy})
        return next
      })
      return
    }
    const cd=canvasDragRef.current
    if(cd){ setPan({x:e.clientX-cd.x,y:e.clientY-cd.y}) }
  }
  const onMouseUp=()=>{ nodeDragRef.current=null; canvasDragRef.current=null }

  // layout: BFS layers from the first-discovered state; status from transitions + skip reasons
  const layout=useMemo(()=>{
    if(!graph) return null
    const visited=new Set<number>()
    for(const t of graph.transitions){ visited.add(t.from_state); visited.add(t.to_state) }
    const skippedStates=new Set(graph.actions.filter(a=>a.skip_reason).map(a=>a.state_id))
    const states=graph.states.map(s=>({ ...s, status: visited.has(s.id)?'visited':skippedStates.has(s.id)?'skipped':'unreached' }))
    const depth=new Map<number,number>()
    const queue=states.length?[states[0]!.id]:[]
    if(queue.length) depth.set(queue[0]!,0)
    while(queue.length){
      const cur=queue.shift()!
      for(const t of graph.transitions.filter(t=>t.from_state===cur)){
        if(!depth.has(t.to_state)){ depth.set(t.to_state,depth.get(cur)!+1); queue.push(t.to_state) }
      }
    }
    for(const s of states) if(!depth.has(s.id)) depth.set(s.id,0)
    const maxDepth=Math.max(0,...[...depth.values()])
    const perDepth=new Map<number,number>()
    for(const s of states){ const d=depth.get(s.id)!; perDepth.set(d,(perDepth.get(d)??0)+1) }
    const pos=new Map<number,{x:number;y:number}>()
    const seenDepth=new Map<number,number>()
    for(const s of states){
      const d=depth.get(s.id)!
      const i=seenDepth.get(d)??0; seenDepth.set(d,i+1)
      const n=perDepth.get(d)!
      pos.set(s.id,{ x: maxDepth===0?600:100+(d/maxDepth)*1000, y: n===1?300:60+((i+0.5)/n)*480 })
    }
    return { states, pos, visitedCount: states.filter(s=>s.status==='visited').length }
  },[graph])

  // seed positions from the BFS layout once
  useEffect(()=>{ if(layout) setPositionState(new Map(layout.pos)) },[layout?.states.length])

  // edge paths from the CURRENT positions (recomputed every render)
  const edgePaths=useMemo(()=>{
    if(!graph) return []
    return graph.transitions.map(t=>{
      const from=positions.get(t.from_state) ?? {x:0,y:0}
      const to=positions.get(t.to_state) ?? {x:0,y:0}
      const midX=(from.x+to.x)/2
      return `M${from.x} ${from.y} C ${midX} ${from.y} ${midX} ${to.y} ${to.x} ${to.y}`
    })
  },[graph,positions])

  return <div className="app-page graph-page"><AppPageHead title="State graph" copy={layout?`Run #${runId} · ${layout.visitedCount} of ${layout.states.length} discovered states visited · drag nodes to rearrange · scroll to zoom`:`Run #${runId||'—'}`} actions={<Button to={`/app/report?run=${runId}`} variant="secondary">Back to report</Button>}/>
    <div className="graph-legend"><span><i className="visited"/>Visited</span><span><i className="unreached"/>Unreached</span><span><i className="skipped"/>Contains skipped actions</span></div>
    {!graph&&<Card><p style={{padding:'1rem'}}>No graph data{runId?'':' — no runs recorded yet.'}</p></Card>}
    {graph&&layout&&<div className="graph-canvas" ref={canvasRef} onWheel={onWheel} onMouseDown={onCanvasDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onMouseLeave={onMouseUp}
      style={{ backgroundSize:`${24*zoom}px ${24*zoom}px`, backgroundPosition:`${pan.x}px ${pan.y}px` }}>
      <div className="graph-world" style={{ transform:`translate(${pan.x}px,${pan.y}px) scale(${zoom})` }}>
        <svg className="edges" width="2400" height="1200" style={{overflow:'visible'}}>
          {edgePaths.map((d,i)=><path key={i} d={d}/>)}
        </svg>
        {layout.states.map(s=>{
          const p=positions.get(s.id) ?? {x:0,y:0}
          return <div className={`graph-node ${s.status} ${nodeDragRef.current?.id===s.id?'dragging':''}`} style={{left:`${p.x}px`,top:`${p.y}px`}} key={s.id}
            onMouseDown={(e)=>onNodeDown(e,s.id)}
            title={s.status==='skipped'?'Actions in this state were skipped by safety policy — the reasons are on the report':s.status==='unreached'?'No agent reached this state during the run — counted as unreached, not hidden':'Reached and explored by at least one agent'}>
            <small>{s.route??`state ${s.id}`}</small><b>{s.route??`state ${s.id}`}</b>
            <span>{s.status==='skipped'?'Skipped by policy':s.status==='unreached'?'Never reached':'Visited'}</span>
          </div>})}
      </div>
      <div className="graph-zoom">
        <button onClick={()=>zoomBy(1.25)} aria-label="Zoom in"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 5v14M5 12h14"/></svg></button>
        <span className="graph-zoom-level">{Math.round(zoom*100)}%</span>
        <button onClick={()=>zoomBy(1/1.25)} aria-label="Zoom out"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M5 12h14"/></svg></button>
      </div>
    </div>}
  </div>
}

function CompareRuns() {
  const project=loadProject()
  const [runs,setRuns]=useState<RunRow[]|null>(null)
  const [diff,setDiff]=useState<Diff|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{ api.runs().then(r=>setRuns(r.runs)).catch(()=>{}) },[])
  useEffect(()=>{ if(runs&&runs.length>=2&&project){ api.diff(runs.map(r=>r.id),project.path).then(setDiff).catch(e=>setError(String(e.message??e))) } },[runs,project])
  const row=(tone:string,state:string,title:string,copy:string)=><Card className="diff-row" key={state+title}><Badge tone={tone as 'good'|'critical'|'high'|'medium'}>{state}</Badge><div><h3>{title}</h3><p>{copy}</p></div><Icon name="arrow"/></Card>
  return <div className="app-page"><AppPageHead title="Compare runs" copy={runs&&runs.length>=2?`#${runs[0]!.id} → #${runs[runs.length-1]!.id}`:'Needs at least two runs'}/>
    {error&&<Callout tone="warn" title="Diff failed">{error}</Callout>}
    {runs&&runs.length<2&&<Card><p style={{padding:'1rem'}}>At least two runs are needed to compare. Runs so far: {runs.length}.</p></Card>}
    {diff&&<><div className="compare-stats"><Metric label="Fixed" value={String(diff.fixed.length)}/><Metric label="New" value={String(diff.new.length)}/><Metric label="Still failing" value={String(diff.stillFailing.length)}/><Metric label="Intermittent" value={String(diff.intermittent.length)}/></div>
      {diff.fixed.map(f=>row('good','FIXED',f.title,'No longer reproduces in the latest runs'))}
      {diff.new.map(f=>row('critical','NEW',f.title,'First reproduced in the latest run'))}
      {diff.stillFailing.map(f=>row('high','STILL FAILING',f.title,'Reproduced in every compared run'))}
      {diff.intermittent.map(f=>row('medium','INTERMITTENT',f.title,'Reproduced in some runs only'))}
    </>}
  </div>
}

function StaticScan() {
  const project=loadProject()
  const [issues,setIssues]=useState<StaticIssue[]|null>(null)
  const [filter,setFilter]=useState('')
  const [error,setError]=useState('')
  useEffect(()=>{ if(project) api.scan(project.path).then(r=>setIssues(r.issues)).catch(e=>setError(String(e.message??e))) },[])
  const byRule=useMemo(()=>{ const m=new Map<string,number>(); for(const i of issues??[]) m.set(i.rule,(m.get(i.rule)??0)+1); return [...m.entries()].sort((a,b)=>b[1]-a[1]) },[issues])
  const [rule,setRule]=useState('all')
  const shown=(issues??[]).filter(i=>(rule==='all'||i.rule===rule)&&(!filter||i.file.includes(filter)))
  const sevTone=(s:string)=>s==='high'?'high':s==='critical'?'critical':s==='medium'?'medium':'neutral'
  return <div className="app-page"><AppPageHead title="Static scan" copy={issues?`${issues.length} rule hit${issues.length===1?'':'s'} across ${new Set(issues.map(i=>i.file)).size} file${new Set(issues.map(i=>i.file)).size===1?'':'s'} · ${project?.path??''}`:(project?'Scanning…':'Connect a project first')} actions={<Button to="/app/onboarding" variant="secondary">Change project</Button>}/>
    {error&&<Callout tone="warn" title="Scan failed">{error}</Callout>}
    <div className="scan-layout"><aside className="scan-rules">
      {([['all',String(issues?.length??0)] as [string,string],...byRule.map(([r,n])=>[r.replace(/-/g,' '),String(n)] as [string,string])]).map(([x,n])=><button className={rule===(x==='all'?'all':x)?'active':''} key={x} onClick={()=>setRule(x==='all'?'all':x)}><span>{x==='all'?'All rules':x}</span><Badge tone="neutral">{n}</Badge></button>)}
    </aside><Card><div className="card-head"><h2>Rule hits</h2><label className="search-box"><Icon name="search"/><input aria-label="Filter files" placeholder="Filter files…" value={filter} onChange={e=>setFilter(e.target.value)}/></label></div>
      {shown.map(i=><div className="scan-hit" key={`${i.file}:${i.line}:${i.rule}`}><Icon name="file"/><div><b>{i.file}:<mark>{i.line}</mark></b><p>{i.message}</p></div><Badge tone={sevTone(i.severity) as 'high'|'medium'|'critical'}>{i.severity}</Badge></div>)}
      {issues&&shown.length===0&&<p style={{opacity:.6,padding:'1rem'}}>No hits match the filter.</p>}
      {!project&&!issues&&<p style={{opacity:.6,padding:'1rem'}}>Connect a project (top right) to run the static rules.</p>}
    </Card></div></div>
}

function Settings() {
  const [status,setStatus]=useState<Status|null>(null)
  useEffect(()=>{ api.status().then(setStatus).catch(()=>{}) },[])
  const tabs=['LLM mode','Safety','Team','Billing']
  return <div className="app-page settings-page"><AppPageHead title="Settings" copy={status?`UIpocalypse ${status.version} · workspace ${status.workspace}`:'Local tool settings.'}/><div className="settings-layout"><nav>{tabs.map((x,i)=><button className={i===0?'active':''} key={x}>{x}</button>)}</nav><div>
    <Card><h2>LLM mode</h2><p className="lede-small"><b>First line:</b> LLM mode is optional. When on, redacted summaries are sent to the provider you configure; code and secrets stay local.</p>
      {status&&<Callout tone={status.llmModeOn?'info':'safe'} title={status.llmMode}>{status.llmModeOn?'The tool found a key and will use it — reports are LLM-reviewed.':'Fully local — every run is mechanical and nothing leaves this machine.'}</Callout>}
      <p className="lede-small">The key is read only from the MCP config <code>env</code> block or <code>~/.uipocalypse/config</code> — never from <code>.env</code> files in the working directory. Configure it in your MCP client, then restart the web UI.</p>
      <label className="field"><span>Current provider</span><input readOnly value={status?(status.llmModeOn?'configured (see key source above)':'none — local rules only'):''}/></label>
    </Card>
    <Card><h2>Machine</h2><p className="lede-small">Recorded on every run row and shown in every report header, so findings stay comparable across machines.</p>
      <div className="host-row"><span><Icon name="check"/></span><div><b>{status?`${status.machine.cpu} · ${status.machine.cores} cores · ${(status.machine.ramBytes/1024**3).toFixed(1)} GB RAM`:'…'}</b><small>This machine</small></div></div>
    </Card>
    <Card><h2>Allowed hosts & safety</h2><div className="host-row"><span><Icon name="check"/></span><div><b>localhost only (default)</b><small>The Safety Guard refuses anything not local unless allow-listed in uipocalypse.config.yaml</small></div></div><p className="lede-small">Destructive and external actions stay skipped unless you opt in per run (New run → Risk controls).</p></Card>
    <Card><div className="card-head"><h2>Team & billing</h2><Badge tone="blue">Coming later</Badge></div><p>Team members, shared run history, and billing belong to the future hosted product. They are not available in the local beta.</p><Button disabled variant="secondary">Manage plan</Button></Card>
  </div></div></div>
}

function Onboarding() {
  const [step,setStep]=useState(1)
  const [path,setPath]=useState('')
  const [url,setUrl]=useState('')
  const [checking,setChecking]=useState(false)
  const [check,setCheck]=useState<{ok:boolean; detail:string}|null>(null)
  const [disposable,setDisposable]=useState(false)
  const [guarded,setGuarded]=useState(true)

  const verify = async () => {
    if (!path.trim()) { setCheck({ok:false, detail:'Enter the absolute path to your app’s repo.'}); return }
    setChecking(true); setCheck(null)
    try {
      const scan = await api.scan(path.trim())
      setCheck({ok:true, detail:`Connected — static scan found ${scan.issues.length} rule hit${scan.issues.length===1?'':'s'} across ${scan.summary.routes} route${scan.summary.routes===1?'':'s'}.`})
    } catch (e) {
      setCheck({ok:false, detail:String(e instanceof Error ? e.message : e)})
    } finally { setChecking(false) }
  }

  const connect = () => {
    if (!url.trim()) return
    saveProject({ path: path.trim(), url: url.trim() }) // path may be '' → URL-only testing
    navigate('/app/projects')
  }

  return <div className="onboarding"><Logo/><div className="onboard-progress">{[1,2,3].map(x=><span className={x<=step?'active':''} key={x}>{x}</span>)}</div><Card className="onboard-card">
    <Eyebrow>STEP {step} OF 3</Eyebrow>
    {step===1&&<><h1>Connect a project</h1><p>Your app’s repo — an absolute folder path on this machine, or a GitHub URL (shallow-cloned locally, never pushed anywhere). Or skip this step entirely.</p>
      <label className="field"><span>Project folder or GitHub URL</span><input value={path} onChange={e=>setPath(e.target.value)} placeholder="/home/you/code/my-app  ·  https://github.com/user/repo"/></label>
      <div className="button-row">
        <Button onClick={verify} disabled={checking}>{checking?'Scanning…':'Verify path'}</Button>
        <Button variant="ghost" onClick={()=>{setPath('');setCheck(null);setStep(2)}}>Skip — test the URL only</Button>
      </div>
      {check&&<Callout tone={check.ok?'safe':'warn'} title={check.ok?'Source verified':'Could not scan that source'}>{check.detail}</Callout>}</>}
    {step===2&&<><h1>Set a test target</h1><p>localhost runs instantly. A live website (staging, your deployed app) needs a one-time ownership check when you launch: you place a token file on the target to prove it is yours.</p>
      <label className="field"><span>Target URL</span><input value={url} onChange={e=>setUrl(e.target.value)} placeholder="http://localhost:3000  ·  https://staging.mysite.com"/></label>
      <Callout tone="safe" title="Nothing runs without you">The Safety Guard checks every target before the swarm moves; destructive actions and writes stay off unless you opt in.</Callout></>}
    {step===3&&<><h1>Safety checklist</h1><p>Confirm both items before connecting this project.</p>
      <label className="check-card"><input type="checkbox" checked={disposable} onChange={e=>setDisposable(e.target.checked)}/><span><b>This is a disposable test copy</b><small>I can restore its data if the test changes it.</small></span></label>
      <label className="check-card"><input type="checkbox" checked={guarded} onChange={e=>setGuarded(e.target.checked)}/><span><b>Keep guarded actions skipped</b><small>Deletes, payments, and external effects remain off unless I opt in per run.</small></span></label></>}
    <div className="onboard-actions">
      {step>1&&<Button variant="secondary" onClick={()=>setStep(step-1)}>Back</Button>}
      {step<3
        ? <Button onClick={()=>setStep(step+1)} icon="arrow" disabled={step===1&&!path.trim()}>Continue</Button>
        : <Button onClick={connect} icon="arrow" disabled={!disposable||!guarded||!url.trim()}>{path.trim()?'Connect project':'Connect — URL only'}</Button>}
    </div>
  </Card></div>
}

function Auth({mode}:{mode:'signin'|'signup'|'forgot'}) {
  const titles={signin:'Sign in',signup:'Request early access',forgot:'Reset your password'}
  return <div className="auth-page"><div className="auth-brand"><Logo/><div><Eyebrow>Future hosted preview</Eyebrow><h1>Break it here.<br/>Not in production.</h1><p>The hosted dashboard shown here is a concept. Join the beta for the local tool.</p></div><small>Code and secrets stay local.</small></div><div className="auth-form"><Card><h2>{titles[mode]}</h2><p>{mode==='forgot'?'We’ll send a reset link if the account exists.':mode==='signin'?'Sign in to the dashboard preview.':'Hosted access is not publicly available yet.'}</p>{mode==='signup'&&<Field label="Name" placeholder="Ada Lovelace"/>}<Field label="Email" type="email" placeholder="you@example.com"/>{mode!=='forgot'&&<Field label="Password" type="password" placeholder="At least 12 characters"/>}<Button>{mode==='signin'?'Sign in':mode==='signup'?'Create account':'Send reset link'}</Button>{mode==='signin'&&<a href="#/forgot">Forgot password?</a>}<div className="auth-switch">{mode==='signin'?'No account?': 'Already have an account?'} <a href={mode==='signin'?'#/signup':'#/signin'}>{mode==='signin'?'Join the beta':'Sign in'}</a></div></Card></div></div>
}

function BadgePage() {
  return <><PageHero eyebrow="Optional badge" title="Checked by UIpocalypse." copy="A small, honest badge for teams who want to share the scope of a specific run—not imply certification."/><section className="section page-width badge-showcase"><div className="checked-badge"><Logo compact/><span>Checked by <b>UIpocalypse</b><small>Local chaos run · November 2026</small></span></div><Card><h2>What the badge means</h2><p>A configured local run completed against a test copy. The linked report should state exactly what ran, what was skipped, and which findings remained.</p><Callout tone="warn" title="Not a certification">The badge does not prove security, quality, accessibility, or the absence of bugs.</Callout><CodeBlock code={`<a href="[report-url]">\n  <img src="[badge-url]" alt="Checked by UIpocalypse" />\n</a>`}/></Card></section></>
}

function Sitemap() {
  const groups=[['Marketing',['Home','How it works','Features','Personas','Safety','Benchmarks','Pricing','Early access']],['Learn',['Docs hub','Quickstart','Safe test copy','MCP configuration','Blog','Changelog']],['Product preview',['Auth','Onboarding','Projects','New run','Live run','Report','Finding detail','State graph','Compare runs','Static scan','Settings']],['Company',['About','Contact','Terms','Privacy','404','Error page']]]
  return <><PageHero eyebrow="Navigation map" title="Everything has a place." copy="A reference for the marketing, learning, and future product surfaces in this prototype."/><section className="section page-width sitemap-grid">{groups.map(([g,items])=><Card key={g as string}><h2>{g}</h2>{(items as string[]).map(x=><span key={x}><Icon name="arrow"/>{x}</span>)}</Card>)}</section></>
}

// ---- MONITORING PAGES (native, replacing the separate Cloud frontend)

function MonitorList() {
  const [monitors,setMonitors]=useState<Monitor[]|null>(null)
  const [runs,setRuns]=useState<RunRow[]|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const refresh=()=>{ api.monitors().then(r=>setMonitors(r.monitors)).catch(e=>setError(String(e.message??e))); api.runs().then(r=>setRuns(r.runs)).catch(()=>{}) }
  useEffect(()=>{ refresh() },[])

  const history=(url:string):RunRow[]=>{
    if(!runs) return []
    const host=new URL(url).hostname
    return runs.filter(r=>{ try{ return new URL(r.target_url).hostname===host }catch{ return false } }).slice(0,4)
  }

  const runNow=async(id:number)=>{
    setBusy(true); setError('')
    try{ const {jobId}=await api.runMonitor(id); navigate(`/app/live-run?job=${jobId}`) }
    catch(e){ setError(String(e instanceof Error?e.message:e)) } finally{ setBusy(false) }
  }

  return <div className="app-page">
    <AppPageHead title="Monitors" copy="Websites on a recurring check schedule. Each run uses the full swarm against your live site."
      actions={<Button to="/app/monitor/new" icon="plus">Add monitor</Button>}/>
    {error&&<Callout tone="warn" title="Error">{error}</Callout>}
    {monitors===null&&<Card><p style={{padding:'.5rem',opacity:.6}}>Loading…</p></Card>}
    {monitors&&monitors.length===0&&<Card><p style={{padding:'1rem'}}>No monitors yet. <a href="#/app/monitor/new">Add your first monitor</a> to start checking a live site on a schedule.</p></Card>}
    <div className="monitor-grid">
      {monitors?.map(m=><Card key={m.id} className="monitor-card">
        <div className="monitor-head">
          <div>
            <h3 style={{margin:0,fontSize:15}}>{m.name}</h3>
            <a href={m.url} target="_blank" rel="noopener noreferrer" style={{fontSize:12,color:'var(--accent)'}}>{m.url.replace(/^https?:\/\//,'')}</a>
          </div>
          <Badge tone={m.enabled?'good':'neutral'}>{m.enabled?m.frequency:'Paused'}</Badge>
        </div>
        <div className="monitor-meta">
          <span>Findings: <b>{m.open_findings}</b></span>
          <span>Last run: {m.last_run_at?new Date(m.last_run_at+'Z').toLocaleString():'never'}</span>
          {m.last_run_id&&<a href={`#/app/report?run=${m.last_run_id}`}>View report →</a>}
        </div>
        {history(m.url).length>0&&<div className="monitor-history">
          {history(m.url).map(r=><div key={r.id} className="monitor-hist-row">
            <small>{new Date(r.started_at).toLocaleDateString()}</small>
            <small>{r.duration_ms?`${(r.duration_ms/1000).toFixed(0)}s`:'—'}</small>
            <small>{r.coverage!==null?`${Math.round(r.coverage*100)}% cov`:'no cov'}</small>
            <a href={`#/app/report?run=${r.id}`} style={{fontSize:11,color:'var(--accent)'}}>run #{r.id} →</a>
          </div>)}
        </div>}
        <div className="monitor-actions">
          <Button variant="secondary" onClick={()=>runNow(m.id)} disabled={busy}>Run now</Button>
          <Button variant="ghost" onClick={()=>{api.updateMonitor(m.id,{enabled:!m.enabled}).then(refresh)}}>{m.enabled?'Pause':'Resume'}</Button>
          <Button variant="danger" onClick={()=>{api.deleteMonitor(m.id).then(refresh)}}>Delete</Button>
        </div>
      </Card>)}
    </div>
  </div>
}

function MonitorNew() {
  const [url,setUrl]=useState('')
  const [name,setName]=useState('')
  const [freq,setFreq]=useState('daily')
  const [error,setError]=useState('')
  const [creating,setCreating]=useState(false)

  const create=async()=>{
    setCreating(true); setError('')
    try{
      const {monitor}=await api.createMonitor({url:url.trim(),name:name.trim()||undefined,frequency:freq})
      // run it immediately so the user sees results
      const {jobId}=await api.runMonitor(monitor.id)
      navigate(`/app/live-run?job=${jobId}`)
    }catch(e){ setError(String(e instanceof Error?e.message:e)); setCreating(false) }
  }

  return <div className="app-page narrow-app">
    <AppPageHead title="Add a monitor" copy="Set a live website on a recurring check schedule."/>
    <Card>
      <h2>Site</h2>
      <label className="field"><span>Website URL</span>
        <input value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://mysite.com"/>
      </label>
      <label className="field"><span>Name <small style={{opacity:.55}}>(optional)</small></span>
        <input value={name} onChange={e=>setName(e.target.value)} placeholder="My production site"/>
      </label>
      {url&&!isLocalTarget(url)&&<Callout tone="warn" title="Live target">
        This is a live website. The swarm will click through it — read-only (no form submits or destructive actions).
        By adding this monitor you confirm you own the site or have permission to test it.
      </Callout>}
      <h2 style={{marginTop:20}}>Schedule</h2>
      <label className="field"><span>Check frequency</span>
        <select value={freq} onChange={e=>setFreq(e.target.value)}>
          <option value="hourly">Hourly</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="manual">Manual only</option>
        </select>
      </label>
      <p className="muted small" style={{fontSize:11}}>
        Scheduled runs use 3 agents for 45 seconds — enough to catch broken pages, JS errors, and failed requests without hammering your site.
      </p>
      {error&&<Callout tone="warn" title="Error">{error}</Callout>}
      <Button onClick={create} disabled={creating||!url.trim()} icon="play">
        {creating?'Creating…':'Create & run now'}
      </Button>
    </Card>
  </div>
}

function App() {
  const {path:rawPath}=routeParts()
  const [path,setPath]=useState(rawPath)
  const [theme,setTheme]=useState(()=>localStorage.getItem('ui-theme')||'dark')
  useEffect(()=>{const fn=()=>{const p=routeParts();setPath(p.path);window.scrollTo(0,0)};window.addEventListener('hashchange',fn);return()=>window.removeEventListener('hashchange',fn)},[])
  useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('ui-theme',theme)},[theme])

  const content=useMemo(()=>{
    if(path==='/') return <Landing/>
    if(path==='/how-it-works') return <HowItWorks/>
    if(path==='/features') return <FeaturesPage/>
    if(path==='/personas') return <Personas/>
    if(path==='/safety') return <Safety/>
    if(path==='/benchmarks') return <Benchmarks/>
    if(path==='/pricing') return <Pricing/>
    if(path==='/early-access') return <EarlyAccess/>
    if(path==='/docs'||path==='/docs/quickstart') return <Docs/>
    if(path.startsWith('/docs/')) { const raw=path.split('/').pop()||''; const found=docNav.find(x=>x.toLowerCase().replaceAll(' ','-')===raw); return <Docs article={found||'Quickstart'}/> }
    if(path==='/blog') return <Blog/>
    if(path==='/blog/article') return <BlogArticle/>
    if(path==='/about') return <About/>
    if(path==='/terms') return <Legal type="Terms"/>
    if(path==='/privacy') return <Legal type="Privacy"/>
    if(path==='/badge') return <BadgePage/>
    if(path==='/sitemap') return <Sitemap/>
    if(path==='/error') return <NotFound error/>
    return path==='/404'?<NotFound/>:null
  },[path])

  if(path==='/signin'||path==='/signup'||path==='/forgot') return <Auth mode={path.slice(1) as 'signin'|'signup'|'forgot'}/>
  if(path==='/app/onboarding') return <Onboarding/>
  if(path.startsWith('/app')||path==='/share/report') {
    const page=path==='/app/projects'?<Projects/>:path==='/app/project'?<ProjectOverview/>:path==='/app/new-run'?<NewRun/>:path==='/app/live-run'?<LiveRun/>:path==='/app/report'?<RunReport/>:path==='/app/finding'?<FindingDetail/>:path==='/app/graph'?<StateGraph/>:path==='/app/compare'?<CompareRuns/>:path==='/app/static-scan'?<StaticScan/>:path==='/app/wall'?<MonitorWall/>:path==='/app/authz'?<AuthzAudit/>:path==='/app/volley'?<RaceVolley/>:path==='/app/exported'?<ExportedTests/>:path==='/app/acknowledged'?<Acknowledged/>:path==='/app/settings'?<Settings/>:path==='/app/monitor'?<MonitorList/>:path==='/app/monitor/new'?<MonitorNew/>:<Projects/>
    return path==='/share/report'?<RunReport shared/>:<AppShell theme={theme} setTheme={setTheme}>{page}</AppShell>
  }
  return <MarketingShell theme={theme} setTheme={setTheme}>{content||<NotFound/>}</MarketingShell>
}

export default App
