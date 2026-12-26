import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Clock3 } from 'lucide-react'
import { BirthdayNotifications } from './components/BirthdayNotifications'
import { Sidebar } from './components/Sidebar'
import { FunFeaturesDialog } from './components/FunFeaturesDialog'
import { DeskCompanion } from './components/DeskCompanion'
import { HomeWallpaperBackdrop, useHomeWallpaper } from './components/HomeWallpaperBackdrop'
import { Spinner } from './components/Icons'
import { PromptDialog } from './components/PromptDialog'
import { PageFind } from './components/PageFind'
import { createQuickTodo } from './todos/createQuickTodo'
import { useAppStore } from './app/AppStore'
import type { HomeIntent, MusicTrack, PomodoroMode, ResourceItem, ToolId, WorkspaceToolId } from './shared/types'
import { accessibleForeground, themeColorFields, themeCssVariables, themeDerivedCssVariables } from './shared/theme'
import { TooltipProvider } from './components/ui/tooltip'
import { playPomodoroAlarm, unlockPomodoroAlarm } from './utils/pomodoroAlarm'
import { useWorkspaceNavigation } from './app/useWorkspaceNavigation'
import type { WorkspaceView } from './app/workspaceRoutes'
import { isAndroid, isElectron } from './platform/environment'
import { App as CapacitorApp } from '@capacitor/app'
import { grace, type Reminder } from './shared/notifications'
import { syncAndroidPomodoro } from './platform/reminders'

const MusicPage = lazy(() => import('./pages/MusicPage').then((module) => ({ default: module.MusicPage })))
const WhiteNoisePage = lazy(() => import('./pages/WhiteNoisePage').then((module) => ({ default: module.WhiteNoisePage })))
const NotesPage = lazy(() => import('./pages/NotesPage').then((module) => ({ default: module.NotesPage })))
const TasksPage = lazy(() => import('./pages/TasksPage').then((module) => ({ default: module.TasksPage })))
const CollectionPage = lazy(() => import('./pages/CollectionPage').then((module) => ({ default: module.CollectionPage })))
const ToolsPage = lazy(() => import('./pages/ToolsPage').then((module) => ({ default: module.ToolsPage })))
const HomePage = lazy(() => import('./pages/HomePage').then((module) => ({ default: module.HomePage })))
const SettingsDialog = lazy(() => import('./components/SettingsDialog').then((module) => ({ default: module.SettingsDialog })))

const collapsedSidebarWidth = 70
const minimumSidebarWidth = 220
const maximumSidebarWidth = 480
const sidebarCollapseThreshold = 180
const pomodoroModeLabels: Record<PomodoroMode, string> = { focus: '专注', shortBreak: '短休息', longBreak: '长休息' }

function pomodoroDuration(timer: { mode: PomodoroMode; focusMinutes: number; shortBreakMinutes: number; longBreakMinutes: number }) {
  return (timer.mode === 'focus' ? timer.focusMinutes : timer.mode === 'shortBreak' ? timer.shortBreakMinutes : timer.longBreakMinutes) * 60
}

export default function App() {
  const { snapshot, loading, saving, error, update } = useAppStore()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [quickTodoOpen, setQuickTodoOpen] = useState(false)
  const quickTodoReturnFocus = useRef<HTMLElement | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsMounted, setSettingsMounted] = useState(false)
  const [funFeaturesOpen, setFunFeaturesOpen] = useState(false)
  const [musicMounted, setMusicMounted] = useState(isAndroid)
  const [nowPlaying, setNowPlaying] = useState<MusicTrack | null>(null)
  const [nowPlayingAmbient, setNowPlayingAmbient] = useState<ResourceItem | null>(null)
  const [pageScrolled, setPageScrolled] = useState(false)
  const [wallpaperSettingsOpen, setWallpaperSettingsOpen] = useState(false)
  const pageContent = useRef<HTMLElement>(null)
  const { activeTool, taskView, collectionView, musicSection, musicView, utilityView, navigate } = useWorkspaceNavigation()
  const [homeIntent, setHomeIntent] = useState<HomeIntent | null>(null)
  const visibleTool = activeTool === 'settings' ? 'home' : activeTool
  const pageKey = { home: 'home', notes: 'notes', tasks: `tasks/${taskView}`, collection: `collection/${collectionView}`, music: `music/${musicSection}/${musicView}`, tools: `tools/${utilityView}` }[visibleTool]
  const isHome = visibleTool === 'home'
  const wallpaper = useHomeWallpaper(snapshot?.settings.homeWallpapers, !isHome || wallpaperSettingsOpen)
  const ready = !loading && Boolean(snapshot)
  const openQuickTodo = useCallback(() => {
    quickTodoReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setQuickTodoOpen(true)
  }, [])

  useEffect(() => {
    if (!ready || quickTodoOpen) return
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey) return
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
      if (document.querySelector(':is([role="dialog"], [role="alertdialog"])[data-state="open"]')) return
      event.preventDefault()
      openQuickTodo()
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [ready, quickTodoOpen, openQuickTodo])

  useEffect(() => {
    if (!isAndroid) return
    const listener = CapacitorApp.addListener('backButton', () => {
      if (document.querySelector('[data-page-find-bar], [role="dialog"][data-state="open"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
      } else if (settingsOpen) setSettingsOpen(false)
      else if (mobileOpen) setMobileOpen(false)
      else if (activeTool !== 'home') {
        setHomeIntent(null)
        navigate('home', 'home')
      }
      else void CapacitorApp.minimizeApp()
    })
    return () => { void listener.then((handle) => handle.remove()) }
  }, [activeTool, mobileOpen, settingsOpen, navigate])

  useEffect(() => {
    const clearIntent = () => setHomeIntent(null)
    window.addEventListener('popstate', clearIntent)
    window.addEventListener('hashchange', clearIntent)
    return () => {
      window.removeEventListener('popstate', clearIntent)
      window.removeEventListener('hashchange', clearIntent)
    }
  }, [])

  useLayoutEffect(() => {
    if (!snapshot) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const effective = snapshot.settings.theme === 'system' ? (media.matches ? 'dark' : 'light') : snapshot.settings.theme
      document.documentElement.dataset.theme = effective
      document.documentElement.classList.toggle('dark', effective === 'dark')
      const palette = snapshot.settings.themePalettes[effective]
      themeColorFields.forEach(({ key }) => document.documentElement.style.setProperty(themeCssVariables[key], palette[key]))
      const primaryForeground = accessibleForeground(palette.brand, palette.accentDeep)
      const destructiveForeground = accessibleForeground(palette.danger)
      document.documentElement.style.setProperty(themeDerivedCssVariables.primaryForeground, primaryForeground)
      document.documentElement.style.setProperty(themeDerivedCssVariables.destructiveForeground, destructiveForeground)
      document.documentElement.style.setProperty(themeDerivedCssVariables.sidebarPrimaryForeground, primaryForeground)
      document.documentElement.style.colorScheme = effective
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palette.bg)
      void window.sylunae?.system.setTheme?.(effective, palette.bg).catch(() => {})
      try {
        const palettes = Object.fromEntries((['light', 'dark'] as const).map((mode) => [mode,
          Object.fromEntries(themeColorFields.map(({ key }) => [themeCssVariables[key], snapshot.settings.themePalettes[mode][key]])),
        ]))
        localStorage.setItem('sylunae:startup-theme', JSON.stringify({ mode: snapshot.settings.theme, palettes }))
      } catch { /* Theme changes still work when browser storage is unavailable. */ }

    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [snapshot?.settings.theme, snapshot?.settings.themePalettes])

  useEffect(() => {
    if (!loading) window.sylunae?.system.themeReady()
  }, [loading])

  useEffect(() => {
    if (!snapshot) return
    document.documentElement.dataset.privateMode = snapshot.settings.privateMode ? 'on' : 'off'
    return () => { delete document.documentElement.dataset.privateMode }
  }, [snapshot?.settings.privateMode])

  useEffect(() => {
    if (snapshot?.settings.lastTool !== 'settings') return
    setSettingsMounted(true)
    setSettingsOpen(true)
    update((state) => ({ ...state, settings: { ...state.settings, lastTool: 'home', updatedAt: new Date().toISOString() } }))
  }, [snapshot?.settings.lastTool, update])

  useEffect(() => {
    if (activeTool === 'music') setMusicMounted(true)
  }, [activeTool])

  const pomodoroEnabled = snapshot?.settings.systemNotifications !== false && snapshot?.settings.pomodoroNotifications !== false
  const catchUp = snapshot?.settings.catchUpNotifications !== false
  const lastTimer = useRef<Reminder | null>(null)
  const paused = useRef(Boolean(window.sylunae?.system.reminders))
  useEffect(() => {
    const desktop = window.sylunae?.system.reminders
    if (!desktop) return
    void desktop.configure().then(prefs => { paused.current = prefs.paused }).catch(console.warn)
    return desktop.subscribe(event => {
      if (event.type === 'preferences') paused.current = event.value.paused
    })
  }, [])
  useEffect(() => {
    if (!snapshot) return
    const timer = snapshot.pomodoro
    if (isAndroid) {
      void syncAndroidPomodoro({ ...timer, running: pomodoroEnabled && timer.running }).catch(console.warn)
      return
    }
    const desktop = window.sylunae?.system.reminders
    if (!desktop) return
    if (pomodoroEnabled && timer.running && timer.endsAt) {
      const at = Date.parse(timer.endsAt)
      lastTimer.current = {
        key: timer.endsAt, at, expires: at + (catchUp ? 3600000 : grace),
        title: '丝月工坊 · 番茄钟',
        body: timer.mode === 'focus' ? '专注结束，休息一下吧。' : '休息结束，开始下一段专注。',
      }
    } else if (!pomodoroEnabled || !lastTimer.current || lastTimer.current.at > Date.now()) {
      lastTimer.current = null
    }
    // Keep a completed job until the main process has had a chance to show it.
    desktop.replace('pomodoro', lastTimer.current ? [lastTimer.current] : [])
  }, [Boolean(snapshot), snapshot?.pomodoro.running, snapshot?.pomodoro.endsAt, snapshot?.pomodoro.mode, pomodoroEnabled, catchUp])

  useEffect(() => setPageScrolled(false), [activeTool, musicSection])
  useEffect(() => {
    if (activeTool !== 'home' && activeTool !== 'settings') setWallpaperSettingsOpen(false)
  }, [activeTool])

  useEffect(() => {
    if (!snapshot?.pomodoro.running || !snapshot.pomodoro.endsAt) return
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((new Date(snapshot.pomodoro.endsAt!).getTime() - Date.now()) / 1000))
      if (remaining > 0) {
        update((state) => state.pomodoro.secondsRemaining === remaining ? state : { ...state, pomodoro: { ...state.pomodoro, secondsRemaining: remaining } })
        return
      }
      update((state) => {
        const finishedFocus = state.pomodoro.mode === 'focus'
        const completedSessions = state.pomodoro.completedSessions + (finishedFocus ? 1 : 0)
        const nextMode: PomodoroMode = finishedFocus ? (completedSessions % state.pomodoro.sessionsBeforeLongBreak === 0 ? 'longBreak' : 'shortBreak') : 'focus'
        const minutes = nextMode === 'focus' ? state.pomodoro.focusMinutes : nextMode === 'shortBreak' ? state.pomodoro.shortBreakMinutes : state.pomodoro.longBreakMinutes
        return { ...state, pomodoro: { ...state.pomodoro, mode: nextMode, completedSessions, secondsRemaining: minutes * 60, running: false, endsAt: null } }
      })
      const focusCompleted = snapshot.pomodoro.mode === 'focus'
      if (paused.current || Date.now() - Date.parse(snapshot.pomodoro.endsAt!) >= (catchUp ? 3600000 : grace)) return
      playPomodoroAlarm(snapshot.settings.pomodoroAlarmPath)
      if (pomodoroEnabled && !window.sylunae && 'Notification' in window && Notification.permission === 'granted') new Notification('丝月工坊', { body: focusCompleted ? '本轮专注完成，休息一下吧。' : '休息结束，准备开始下一轮专注。' })
    }
    tick()
    const id = window.setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [snapshot?.pomodoro.running, snapshot?.pomodoro.endsAt, snapshot?.pomodoro.mode, pomodoroEnabled, catchUp, snapshot?.settings.pomodoroAlarmPath, update])

  if (loading || !snapshot) return <div className="app-loading"><Spinner /><span>正在打开丝月工坊…</span></div>

  const recordTool = (tool: ToolId) => {
    update((state) => {
      const recentTools = tool !== 'home' && tool !== 'settings' ? [tool as WorkspaceToolId, ...state.settings.recentTools.filter((item) => item !== tool)].slice(0, 5) : state.settings.recentTools
      const toolUsage = tool !== 'home' && tool !== 'settings' ? { ...state.settings.toolUsage, [tool]: new Date().toISOString() } : state.settings.toolUsage
      return { ...state, settings: { ...state.settings, lastTool: tool, recentTools, toolUsage, updatedAt: new Date().toISOString() } }
    })
  }
  const selectTool = (tool: ToolId, intent?: HomeIntent) => {
    if (intent === 'pomodoro') unlockPomodoroAlarm()
    setHomeIntent(intent ?? null)
    switch (tool) {
      case 'tasks':
        navigate(tool, intent === 'goals' || intent === 'todos' || intent === 'pomodoro' || intent === 'countdown' ? intent : taskView)
        break
      case 'music':
        navigate(tool, intent === 'white-noise' ? intent : musicView)
        break
      case 'collection':
        navigate(tool, intent === 'images' ? intent : collectionView)
        break
      case 'tools':
        navigate(tool, intent === 'clipboard' ? intent : utilityView)
        break
      case 'notes':
      case 'home':
        navigate(tool, 'home')
        break
      case 'settings':
        setSettingsMounted(true)
        setSettingsOpen(true)
        return
    }
    recordTool(tool)
  }
  const openPomodoro = () => selectTool('tasks', 'pomodoro')
  const selectView = <T extends 'tasks' | 'collection' | 'music' | 'tools'>(tool: T, view: WorkspaceView<T>) => {
    setHomeIntent(null)
    navigate(tool, view)
    if (activeTool !== tool) recordTool(tool)
  }
  const setSidebarCollapsed = (collapsed: boolean) => update((state) => {
    if (state.settings.sidebarCollapsed === collapsed) return state
    return { ...state, settings: { ...state.settings, sidebarCollapsed: collapsed, updatedAt: new Date().toISOString() } }
  })
  const resizeSidebar = (nextWidth: number) => {
    const collapsed = nextWidth <= sidebarCollapseThreshold
    const width = collapsed ? undefined : Math.min(maximumSidebarWidth, Math.max(minimumSidebarWidth, nextWidth))
    update((state) => {
      if (state.settings.sidebarCollapsed === collapsed && (width === undefined || state.settings.sidebarWidth === width)) return state
      return {
        ...state,
        settings: {
          ...state.settings,
          sidebarCollapsed: collapsed,
          ...(width === undefined ? {} : { sidebarWidth: width }),
          updatedAt: new Date().toISOString(),
        },
      }
    })
  }
  const openSettings = () => { setSettingsMounted(true); setSettingsOpen(true) }
  const openFunFeatures = () => setFunFeaturesOpen(true)
  const page = {
    home: <HomePage wallpaper={wallpaper.active} wallpaperSettingsOpen={wallpaperSettingsOpen} onWallpaperSettingsChange={setWallpaperSettingsOpen} onOpenTool={selectTool} />,
    tasks: <TasksPage view={taskView} onViewChange={(view) => selectView('tasks', view)} startPomodoro={homeIntent === 'pomodoro'} />,
    collection: <CollectionPage view={collectionView} onViewChange={(view) => selectView('collection', view)} />,
    tools: <ToolsPage view={utilityView} onViewChange={(view) => selectView('tools', view)} />,
    music: null,
    notes: <NotesPage createOnOpen={homeIntent === 'new-note'} />,
  }[visibleTool]

  const renderedSidebarWidth = snapshot.settings.sidebarCollapsed ? collapsedSidebarWidth : snapshot.settings.sidebarWidth
  const pomodoroTotal = Math.max(1, pomodoroDuration(snapshot.pomodoro))
  const pomodoroProgress = Math.min(100, Math.max(0, ((pomodoroTotal - snapshot.pomodoro.secondsRemaining) / pomodoroTotal) * 100))
  const pomodoroTime = `${String(Math.floor(snapshot.pomodoro.secondsRemaining / 60)).padStart(2, '0')}:${String(snapshot.pomodoro.secondsRemaining % 60).padStart(2, '0')}`

  return <BirthdayNotifications><TooltipProvider><div className={`app-shell${isHome ? ' app-shell-home' : ''}`} data-page-scrolled={pageScrolled} style={{ '--sidebar-width': `${renderedSidebarWidth}px`, '--wallpaper-image': wallpaper.backgroundImage } as CSSProperties}>
    <HomeWallpaperBackdrop {...wallpaper} />
    <Sidebar active={activeTool} taskView={taskView} collectionView={collectionView} musicSection={musicSection} musicView={musicView} collapsed={snapshot.settings.sidebarCollapsed} width={renderedSidebarWidth} mobileOpen={mobileOpen} settingsOpen={settingsOpen} funFeaturesOpen={funFeaturesOpen} nowPlaying={nowPlaying} nowPlayingAmbient={nowPlayingAmbient} onSelect={selectTool} onSelectTaskView={(view) => selectView('tasks', view)} onSelectCollectionView={(view) => selectView('collection', view)} onSelectMusicSection={(section) => selectView('music', section === 'library' ? musicView : section)} onSelectMusicView={(view) => selectView('music', view)} onOpenSettings={openSettings} onOpenFunFeatures={openFunFeatures} onResize={resizeSidebar} onOpen={() => setMobileOpen(true)} onClose={() => setMobileOpen(false)} />
    {isElectron() && <div className={`app-titlebar ${pageScrolled ? 'scrolled' : ''} ${snapshot.pomodoro.running ? 'pomodoro-running' : ''}`}>
      <div className="app-titlebar-drag" />
      {snapshot.pomodoro.running && <button type="button" className="pomodoro-titlebar" onClick={openPomodoro} aria-label={`打开番茄钟：${pomodoroModeLabels[snapshot.pomodoro.mode]}中，剩余 ${pomodoroTime}`}>
        <Clock3 size={14} strokeWidth={1.8} /><span>{pomodoroModeLabels[snapshot.pomodoro.mode]}中</span><strong>{pomodoroTime}</strong>
      </button>}
      {snapshot.pomodoro.running && <i className="pomodoro-titlebar-progress" style={{ '--pomodoro-progress': `${pomodoroProgress}%` } as CSSProperties} aria-hidden="true" />}
    </div>}
    <main ref={pageContent} className="content-shell" onScrollCapture={(event) => {
      const target = event.target
      if (target instanceof HTMLElement) setPageScrolled((current) => {
        const next = target.scrollTop > 0
        return current === next ? current : next
      })
    }}>
      <Suspense fallback={<div className="app-loading"><Spinner /></div>}>
        {page}
        {(musicMounted || activeTool === 'music') && <div className="persistent-page" hidden={activeTool !== 'music'}>
          <div className="persistent-page" hidden={musicSection !== 'library'}><MusicPage view={musicView} onViewChange={(view) => selectView('music', view)} onNowPlayingChange={setNowPlaying} onOpenWhiteNoise={() => selectView('music', 'white-noise')} /></div>
          <div className="persistent-page" hidden={musicSection !== 'white-noise'}><WhiteNoisePage onNowPlayingChange={setNowPlayingAmbient} /></div>
        </div>}
      </Suspense>
      <div className={`save-indicator ${error ? 'error' : ''}`}>{error || (saving ? '正在保存…' : '')}</div>
    </main>
    {(isAndroid || isElectron()) && <PageFind content={pageContent} android={isAndroid} pageKey={pageKey} />}
    <Suspense fallback={null}>{settingsMounted && <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />}</Suspense>
    <DeskCompanion settings={snapshot.settings.deskCompanion} />
    <FunFeaturesDialog open={funFeaturesOpen} onOpenChange={setFunFeaturesOpen} />
    <PromptDialog
      open={quickTodoOpen}
      onOpenChange={setQuickTodoOpen}
      title="添加待办"
      placeholder="要做什么？"
      confirmLabel="保存"
      onSubmit={(title) => {
        const todo = createQuickTodo(title)
        update((state) => ({ ...state, todos: [todo, ...state.todos] }))
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        quickTodoReturnFocus.current?.focus()
        quickTodoReturnFocus.current = null
      }}
    />
  </div></TooltipProvider></BirthdayNotifications>
}
