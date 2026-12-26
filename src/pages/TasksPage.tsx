import { EmptyState } from '../components/Icons'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import confetti, { type Options as ConfettiOptions } from 'canvas-confetti'
import { CalendarClock, CakeSlice, Check, ChevronDown, Circle, Clock3, Flag, FolderOpen, Heart, Image as ImageIcon, ListTodo, Pause, Pencil, Pin, Plane, Play, Plus, Repeat2, RotateCcw, Settings2, SlidersHorizontal, Star, Target, TimerReset, Trash2, X } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import type { CountdownAccent, CountdownCategory, CountdownEvent, CountdownMode, CountdownRepeat, PomodoroMode, QuickTodo, TodoPriority } from '../shared/types'
import { newId, nowIso } from '../utils'
import { createQuickTodo } from '../todos/createQuickTodo'
import { countdownResult, preciseCountdownParts, type CountdownResult } from '../countdowns/countdown'
import { compareQuickTodos, nextTodoPriority, todoPriorityLabel } from '../todos/priority'
import { GoalsPage } from './GoalsPage'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { DatePicker } from '../components/DatePicker'
import { Button } from '../components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../components/ui/collapsible'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip'
import { Switch } from '../components/ui/switch'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '../components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { Textarea } from '../components/ui/textarea'
import { unlockPomodoroAlarm } from '../utils/pomodoroAlarm'
import { usePersistentState } from '../lib/usePersistentState'

export type TaskView = 'goals' | 'todos' | 'pomodoro' | 'countdown'

const viewMeta: Record<TaskView, { label: string; icon: typeof Target }> = {
  goals: { label: '目标追踪', icon: Target },
  todos: { label: '快速待办', icon: ListTodo },
  pomodoro: { label: '番茄钟', icon: Clock3 },
  countdown: { label: '倒数日', icon: CalendarClock },
}

const todoConfetti = confetti.create(undefined, { resize: true, useWorker: false })

export function TasksPage({ initialView = 'goals', startPomodoro = false, view, onViewChange }: { initialView?: TaskView; startPomodoro?: boolean; view?: TaskView; onViewChange?: (view: TaskView) => void }) {
  const [storedView, setStoredView] = usePersistentState<TaskView>('navigation.tasksView', initialView)
  const activeView = view ?? storedView
  const setView = onViewChange ?? setStoredView
  const pageRef = useRef<HTMLElement>(null)
  useEffect(() => { if (initialView !== 'goals') setView(initialView) }, [initialView, setView])
  useEffect(() => { pageRef.current?.scrollTo({ top: 0 }) }, [activeView])
  return <section ref={pageRef} className="page tasks-page">
    <Tabs value={activeView} onValueChange={(value) => setView(value as TaskView)} className="workspace-tabs">
      <TabsList className="workspace-tab-list" aria-label="任务箱">{Object.entries(viewMeta).map(([id, item]) => { const Icon = item.icon; return <TabsTrigger key={id} value={id}><Icon size={16} />{item.label}</TabsTrigger> })}</TabsList>
    </Tabs>
    {activeView === 'goals' && <GoalsPage embedded />}
    {activeView === 'todos' && <TodoPanel />}
    {activeView === 'pomodoro' && <PomodoroPanel autoStart={startPomodoro} />}
    {activeView === 'countdown' && <CountdownPanel />}
  </section>
}

function TodoPanel() {
  const { snapshot, snapshotEpoch, update } = useAppStore()
  const todos = snapshot?.todos ?? []
  const [draft, setDraft] = useState('')
  const [removedTodo, setRemovedTodo] = useState<{ todo: QuickTodo; epoch: number } | null>(null)
  // Keep the pre-edit priority for sorting until this panel is left and remounted.
  const [sortingPriorities, setSortingPriorities] = useState<Map<string, TodoPriority>>(() => new Map())
  const preserveSortPriority = (key: string, priority: TodoPriority) => setSortingPriorities((current) => current.has(key) ? current : new Map(current).set(key, priority))
  const inputRef = useRef<HTMLInputElement>(null)
  const visible = useMemo(() => [...todos].sort((a, b) => compareQuickTodos(
    { ...a, priority: sortingPriorities.get(a.id) ?? a.priority },
    { ...b, priority: sortingPriorities.get(b.id) ?? b.priority },
  )), [todos, sortingPriorities])
  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 50)
    return () => window.clearTimeout(timer)
  }, [])
  const add = () => {
    const title = draft.trim()
    if (!title) return
    const todo = createQuickTodo(title)
    update((state) => ({ ...state, todos: [todo, ...state.todos] }))
    setDraft('')
  }
  const patch = (id: string, value: Partial<QuickTodo>) => update((state) => ({ ...state, todos: state.todos.map((todo) => todo.id === id ? { ...todo, ...value, updatedAt: nowIso() } : todo) }))
  const undoable = removedTodo && removedTodo.epoch === snapshotEpoch && !todos.some((todo) => todo.id === removedTodo.todo.id) ? removedTodo.todo : null
  const remove = (todo: QuickTodo) => {
    update((state) => ({ ...state, todos: state.todos.filter((item) => item.id !== todo.id) }))
    setRemovedTodo({ todo, epoch: snapshotEpoch })
  }
  const undoRemove = () => {
    if (!undoable) return
    update((state) => state.todos.some((todo) => todo.id === undoable.id)
      ? state
      : { ...state, todos: [undoable, ...state.todos] })
    setRemovedTodo(null)
  }
  const toggle = (todo: QuickTodo, target: HTMLButtonElement) => {
    if (todo.completed) { patch(todo.id, { completed: false, completedAt: null }); return }
    const rect = target.getBoundingClientRect()
    patch(todo.id, { completed: true, inProgress: false, completedAt: nowIso() })
    launchTodoConfetti(rect)
  }
  return <div className="task-panel todo-panel">
    <div className="todo-retention">完成 24 小时后自动删除</div>
    <div className="todo-quick-composer"><Plus size={19} /><Input className="inline-input" ref={inputRef} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) add() }} placeholder="添加待办" aria-label="快速添加待办" /><kbd>Enter</kbd></div>
    <div className="todo-list quick-list">{visible.length ? visible.map((todo) => <div className={`todo-row priority-${todo.priority} ${todo.completed ? 'completed' : ''}`} key={todo.id}>
      <button className="todo-check" onClick={(event) => toggle(todo, event.currentTarget)} aria-label={todo.completed ? '恢复待办' : '完成待办'}>{todo.completed ? <Check size={16} /> : <Circle size={18} />}</button>
      <div className="todo-copy"><TodoTitleInput todo={todo} onSave={(title) => patch(todo.id, { title })} /><div className="todo-meta-line"><span className="todo-time-line"><Clock3 size={11} />{todo.completed && todo.completedAt ? `完成于 ${formatTodoTimestamp(todo.completedAt)} · 用时 ${formatTodoDuration(Math.max(0, (new Date(todo.completedAt).getTime() - new Date(todo.createdAt).getTime()) / 3600000))}` : `创建于 ${formatTodoTimestamp(todo.createdAt)} · 已存留 ${formatTodoDuration(Math.max(0, (Date.now() - new Date(todo.createdAt).getTime()) / 3600000))}`}</span></div></div>
      {!todo.completed && <TodoProgressButton todo={todo} onToggle={() => patch(todo.id, { inProgress: !todo.inProgress })} />}
      <TodoPriorityButton priority={todo.priority} title={todo.title} onChange={(priority) => { preserveSortPriority(todo.id, todo.priority); patch(todo.id, { priority }) }} />
      <button className="icon-button danger todo-remove" onClick={() => remove(todo)} aria-label="删除待办"><Trash2 size={16} /></button>
    </div>) : <EmptyState icon={<ListTodo size={26} />} title="暂无待办" />}</div>
    {undoable && <div className="todo-delete-feedback">
      <span role="status">待办已删除</span>
      <Button variant="ghost" onClick={undoRemove}>撤销</Button>
      <button className="icon-button" aria-label="关闭删除提示" onClick={() => setRemovedTodo(null)}><X size={16} /></button>
    </div>}
  </div>
}

function TodoProgressButton({ todo, onToggle }: { todo: QuickTodo; onToggle: () => void }) {
  const label = todo.inProgress ? '正在进行中，点击关闭' : '标记为正在进行中'
  return <TooltipProvider><Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="todo-progress" aria-label={`${todo.title}：${label}`} aria-pressed={Boolean(todo.inProgress)} onClick={onToggle}><Play size={15} fill={todo.inProgress ? 'currentColor' : 'none'} /></Button></TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip></TooltipProvider>
}

function TodoPriorityButton({ priority, title, onChange }: { priority: TodoPriority; title: string; onChange: (priority: TodoPriority) => void }) {
  const next = nextTodoPriority(priority)
  return <Button type="button" variant="ghost" className={`todo-priority priority-${priority}`} onClick={() => onChange(next)} aria-label={`${title}：${todoPriorityLabel[priority]}优先级，点击切换为${todoPriorityLabel[next]}优先级`}><Flag size={14} fill={priority === 'high' ? 'currentColor' : 'none'} /><span>{todoPriorityLabel[priority]}</span></Button>
}

function TodoTitleInput({ todo, onSave }: { todo: QuickTodo; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState(todo.title)
  useEffect(() => setDraft(todo.title), [todo.id, todo.title])
  const commit = () => {
    const title = draft.trim()
    if (title && title !== todo.title) onSave(title)
    else if (!title) setDraft(todo.title)
  }
  return <Input className="inline-input todo-title-input" value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} aria-label="编辑待办" />
}

function launchTodoConfetti(source: DOMRect) {
  const origin = {
    x: Math.min(0.98, Math.max(0.02, (source.left + source.width / 2) / window.innerWidth)),
    y: Math.min(0.96, Math.max(0.04, (source.top + source.height / 2) / window.innerHeight)),
  }
  const base: ConfettiOptions = {
    colors: ['#ef476f', '#ffd166', '#06d6a0', '#118ab2', '#7b61ff', '#f78c6b'],
    disableForReducedMotion: true,
    angle: 90,
    gravity: 1.08,
    decay: 0.91,
    ticks: 170,
    scalar: 0.9,
    spread: 54,
    startVelocity: 38,
    origin,
    zIndex: 130,
  }
  void todoConfetti({ ...base, particleCount: 44 })
  window.setTimeout(() => void todoConfetti({ ...base, particleCount: 18, spread: 68, startVelocity: 30 }), 90)
}

function formatTodoDuration(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} 分钟`
  if (hours < 24) return `${Math.round(hours)} 小时`
  return `${Math.round(hours / 24)} 天`
}

function formatTodoTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '未知时间'
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86400000
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (date.getTime() >= startOfToday) return `今天 ${time}`
  if (date.getTime() >= startOfYesterday) return `昨天 ${time}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`
}

const modeLabels: Record<PomodoroMode, string> = { focus: '专注', shortBreak: '短休息', longBreak: '长休息' }

function PomodoroPanel({ autoStart = false }: { autoStart?: boolean }) {
  const { snapshot, update } = useAppStore()
  const timer = snapshot!.pomodoro
  const autoStarted = useRef(false)
  const [editing, setEditing] = useState(false)
  const [draftConfig, setDraftConfig] = useState({ focusMinutes: String(timer.focusMinutes), shortBreakMinutes: String(timer.shortBreakMinutes), longBreakMinutes: String(timer.longBreakMinutes), sessionsBeforeLongBreak: String(timer.sessionsBeforeLongBreak) })

  useEffect(() => {
    if (!autoStart || autoStarted.current || timer.running) return
    autoStarted.current = true
    update((state) => ({ ...state, pomodoro: { ...state.pomodoro, running: true, endsAt: new Date(Date.now() + state.pomodoro.secondsRemaining * 1000).toISOString() } }))
  }, [autoStart, timer.running, update])

  const minutesFor = (mode: PomodoroMode) => mode === 'focus' ? timer.focusMinutes : mode === 'shortBreak' ? timer.shortBreakMinutes : timer.longBreakMinutes
  const switchMode = (mode: PomodoroMode) => update((state) => ({ ...state, pomodoro: { ...state.pomodoro, mode, secondsRemaining: minutesFor(mode) * 60, running: false, endsAt: null } }))
  const toggle = async () => {
    if (!timer.running) unlockPomodoroAlarm()
    if (!window.sylunae && snapshot!.settings.systemNotifications !== false && snapshot!.settings.pomodoroNotifications !== false && !timer.running && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
    update((state) => ({ ...state, pomodoro: { ...state.pomodoro, running: !state.pomodoro.running, endsAt: state.pomodoro.running ? null : new Date(Date.now() + state.pomodoro.secondsRemaining * 1000).toISOString() } }))
  }
  const reset = () => update((state) => ({ ...state, pomodoro: { ...state.pomodoro, secondsRemaining: minutesFor(state.pomodoro.mode) * 60, running: false, endsAt: null } }))
  const total = Math.max(1, minutesFor(timer.mode) * 60)
  const progress = Math.min(100, Math.max(0, ((total - timer.secondsRemaining) / total) * 100))
  const timeText = `${String(Math.floor(timer.secondsRemaining / 60)).padStart(2, '0')}:${String(timer.secondsRemaining % 60).padStart(2, '0')}`
  const saveConfig = () => {
    const numberInRange = (value: string, fallback: number, min: number, max: number) => Math.min(max, Math.max(min, Number(value) || fallback))
    const config = {
      focusMinutes: numberInRange(draftConfig.focusMinutes, timer.focusMinutes, 1, 120),
      shortBreakMinutes: numberInRange(draftConfig.shortBreakMinutes, timer.shortBreakMinutes, 1, 60),
      longBreakMinutes: numberInRange(draftConfig.longBreakMinutes, timer.longBreakMinutes, 1, 90),
      sessionsBeforeLongBreak: numberInRange(draftConfig.sessionsBeforeLongBreak, timer.sessionsBeforeLongBreak, 2, 10),
    }
    update((state) => {
      const durationKey = state.pomodoro.mode === 'focus' ? 'focusMinutes' : state.pomodoro.mode === 'shortBreak' ? 'shortBreakMinutes' : 'longBreakMinutes'
      return { ...state, pomodoro: { ...state.pomodoro, ...config, secondsRemaining: config[durationKey] * 60, running: false, endsAt: null } }
    })
  }

  return <div className="task-panel pomodoro-panel">
    <div className="panel-heading"><Button variant="outline" className="button" onClick={() => setEditing((value) => !value)}><Settings2 size={16} />参数设置</Button></div>
    {editing && <div className="timer-settings"><label>专注时长<Input type="number" min="1" max="120" value={draftConfig.focusMinutes} onChange={(e) => setDraftConfig({ ...draftConfig, focusMinutes: e.target.value })} /><span>分钟</span></label><label>短休息<Input type="number" min="1" max="60" value={draftConfig.shortBreakMinutes} onChange={(e) => setDraftConfig({ ...draftConfig, shortBreakMinutes: e.target.value })} /><span>分钟</span></label><label>长休息<Input type="number" min="1" max="90" value={draftConfig.longBreakMinutes} onChange={(e) => setDraftConfig({ ...draftConfig, longBreakMinutes: e.target.value })} /><span>分钟</span></label><label>长休息间隔<Input type="number" min="2" max="10" value={draftConfig.sessionsBeforeLongBreak} onChange={(e) => setDraftConfig({ ...draftConfig, sessionsBeforeLongBreak: e.target.value })} /><span>轮</span></label><Button className="button" onClick={() => { saveConfig(); setEditing(false) }}>保存参数</Button></div>}
    <div className="pomodoro-layout"><div className="timer-card">
      <Tabs value={timer.mode} onValueChange={(mode) => switchMode(mode as PomodoroMode)}><TabsList aria-label="计时模式">{(['focus', 'shortBreak', 'longBreak'] as const).map((mode) => <TabsTrigger key={mode} value={mode}>{modeLabels[mode]}</TabsTrigger>)}</TabsList></Tabs>
      <div className="timer-ring" style={{ '--timer-progress': `${progress * 3.6}deg` } as CSSProperties}><div><span>{modeLabels[timer.mode]}</span><strong>{timeText}</strong></div></div>
      <div className="timer-actions"><Button variant="outline" size="icon" className="timer-reset" onClick={reset} aria-label="重置"><RotateCcw size={18} /></Button><Button className="timer-main" onClick={toggle}>{timer.running ? <Pause size={22} /> : <Play size={22} fill="currentColor" />}{timer.running ? '暂停' : '开始'}</Button><Button variant="outline" size="icon" className="timer-reset" onClick={() => switchMode('shortBreak')} aria-label="跳到休息"><TimerReset size={18} /></Button></div>
      <div className="session-dots" aria-label={`已完成 ${timer.completedSessions} 轮专注`}>{Array.from({ length: timer.sessionsBeforeLongBreak }, (_, index) => <i key={index} className={index < timer.completedSessions % timer.sessionsBeforeLongBreak ? 'filled' : ''} />)}<span>完成 {timer.completedSessions} 轮</span></div>
    </div>
    </div>
  </div>
}

const countdownCategoryMeta: Record<CountdownCategory, { label: string; icon: typeof Star }> = {
  birthday: { label: '生日', icon: CakeSlice },
  anniversary: { label: '纪念日', icon: Heart },
  travel: { label: '旅行', icon: Plane },
  event: { label: '重要事件', icon: Flag },
  other: { label: '其他', icon: Star },
}

const countdownRepeatLabels: Record<CountdownRepeat, string> = { none: '不重复', weekly: '每周', monthly: '每月', yearly: '每年' }
const countdownModeLabels: Record<CountdownMode, string> = { auto: '自动判断', countdown: '倒数', countup: '正数' }
const countdownAccentLabels: Record<CountdownAccent, string> = { neutral: '月白', rose: '蔷薇', amber: '暖阳', sage: '青叶', sky: '晴空' }

interface CountdownEntry {
  key: string
  event: CountdownEvent
  result: CountdownResult
  fromBirthdays: boolean
}

function CountdownPanel() {
  const { snapshot, update } = useAppStore()
  const countdowns = snapshot?.countdowns ?? []
  const birthdayPeople = snapshot?.birthdays.people
  const [now, setNow] = useState(() => new Date())
  const [editing, setEditing] = useState<CountdownEvent | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<CountdownEvent | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({})

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), countdowns.some((event) => event.precise) ? 1_000 : 60_000)
    return () => window.clearInterval(timer)
  }, [countdowns])

  const usedCoverPaths = useMemo(() => {
    return [...new Set(countdowns.map((event) => event.coverImagePath).filter(path => path && !path.startsWith('sylunae-drive:')))]
  }, [countdowns])
  useEffect(() => {
    if (!window.sylunae || usedCoverPaths.length === 0) return
    let active = true
    window.sylunae.images.getUrls(usedCoverPaths).then((urls) => { if (active) setCoverUrls((current) => ({ ...current, ...urls })) })
    return () => { active = false }
  }, [usedCoverPaths])

  const entries = useMemo(() => {
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1)
    const lastDay = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate()
    nextMonth.setDate(Math.min(now.getDate(), lastDay))

    const entries: CountdownEntry[] = []
    for (const event of countdowns) {
      const result = countdownResult(event, now)
      if (result) entries.push({ key: `countdown:${event.id}`, event, result, fromBirthdays: false })
    }
    for (const person of birthdayPeople ?? []) {
      const event: CountdownEvent = {
        id: person.id, title: `${person.name}的生日`, targetDate: person.date, category: 'birthday',
        note: '来自生日通知', repeat: 'yearly', mode: 'countdown', accent: 'rose',
        targetTime: '', precise: false, includeStartDay: false, pinned: false,
        coverImagePath: '', createdAt: '', updatedAt: '',
      }
      const result = countdownResult(event, now)
      if (result && result.occurrence <= nextMonth) entries.push({ key: `birthday:${person.id}`, event, result, fromBirthdays: true })
    }
    return entries
  }, [countdowns, birthdayPeople, now])
  const upcoming = entries
    .filter(({ result }) => result.state !== 'past')
    .sort((a, b) => Number(b.event.pinned) - Number(a.event.pinned) || a.result.occurrence.getTime() - b.result.occurrence.getTime())
  const past = entries
    .filter(({ result }) => result.state === 'past')
    .sort((a, b) => Number(b.event.pinned) - Number(a.event.pinned) || b.result.occurrence.getTime() - a.result.occurrence.getTime())
  const featured = [...upcoming].sort((a, b) => a.result.occurrence.getTime() - b.result.occurrence.getTime())[0]
    ?? [...past].sort((a, b) => b.result.occurrence.getTime() - a.result.occurrence.getTime())[0]
  const selectedEntry = entries.find((entry) => entry.key === selectedKey)
  const selected = selectedEntry?.event ?? null

  const save = (draft: Omit<CountdownEvent, 'id' | 'createdAt' | 'updatedAt'>) => {
    const timestamp = nowIso()
    update((state) => ({
      ...state,
      countdowns: editing
        ? state.countdowns.map((item) => item.id === editing.id ? { ...item, ...draft, updatedAt: timestamp } : item)
        : [{ ...draft, id: newId(), createdAt: timestamp, updatedAt: timestamp }, ...state.countdowns],
    }))
    setEditing(undefined)
  }
  const patch = (id: string, value: Partial<CountdownEvent>) => update((state) => ({ ...state, countdowns: state.countdowns.map((item) => item.id === id ? { ...item, ...value, updatedAt: nowIso() } : item) }))
  const remove = () => {
    if (!deleting) return
    update((state) => ({ ...state, countdowns: state.countdowns.filter((item) => item.id !== deleting.id) }))
    setDeleting(null)
  }
  const coverUrlFor = (event: CountdownEvent): string => {
    return event.coverImagePath ? coverUrls[event.coverImagePath] ?? '' : ''
  }

  return <div className="task-panel countdown-panel">
    <div className="panel-heading"><Button className="button" onClick={() => setEditing(null)}><Plus size={16} />添加倒数日</Button></div>
    {featured && <CountdownFeatureHero event={featured.event} result={featured.result} coverUrl={coverUrlFor(featured.event)} onOpen={() => setSelectedKey(featured.key)} />}
    {entries.length ? <div className="countdown-list">
      {upcoming.length > 0 && <CountdownSection title="即将到来" count={upcoming.length} entries={upcoming} onOpen={setSelectedKey} onEdit={setEditing} onDelete={setDeleting} onPin={(event) => patch(event.id, { pinned: !event.pinned })} />}
      {past.length > 0 && <CountdownSection title="已经过去" count={past.length} entries={past} past onOpen={setSelectedKey} onEdit={setEditing} onDelete={setDeleting} onPin={(event) => patch(event.id, { pinned: !event.pinned })} />}
    </div> : <EmptyState icon={<CalendarClock size={26} />} title="暂无倒数日" />}
    <CountdownEditor open={editing !== undefined} event={editing ?? null} onClose={() => setEditing(undefined)} onSave={save} />
    <CountdownDetail event={selected} result={selectedEntry?.result ?? null} readOnly={selectedEntry?.fromBirthdays} coverUrl={selected ? coverUrlFor(selected) : ''} onClose={() => setSelectedKey(null)} onEdit={() => { if (selected) { setEditing(selected); setSelectedKey(null) } }} onPin={() => { if (selected) patch(selected.id, { pinned: !selected.pinned }) }} onDelete={() => { if (selected) { setDeleting(selected); setSelectedKey(null) } }} />
    <ConfirmDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null) }} title="删除这个倒数日？" description={<>“<span className="user-content">{deleting?.title}</span>”删除后无法恢复。</>} confirmLabel="删除" destructive icon={<Trash2 />} onConfirm={remove} />
  </div>
  }

function CountdownFeatureHero({ event, result, coverUrl, onOpen }: { event: CountdownEvent; result: CountdownResult; coverUrl: string; onOpen: () => void }) {
  const meta = countdownCategoryMeta[event.category]
  const Icon = meta.icon
  const label = result.state === 'today' && result.displayDays === 0 ? '就是今天' : result.state === 'past' ? `已经过去 ${result.displayDays} 天` : `还有 ${result.displayDays} 天`
  return <article className={`countdown-feature-hero accent-${event.accent} ${result.state}`} style={countdownCoverStyle(coverUrl)} role="button" tabIndex={0} onClick={onOpen} onKeyDown={(keyEvent) => { if (keyEvent.key === 'Enter' || keyEvent.key === ' ') { keyEvent.preventDefault(); onOpen() } }} aria-label={`查看倒数日：${event.title}`}>
    <div className="countdown-feature-copy"><span><Icon size={15} />最近的倒数日 · {meta.label}</span><h3 className="user-content">{event.title}</h3><p>{formatCountdownDate(event, result.occurrence)}</p></div>
    <div className="countdown-feature-value"><span>{label}</span>{event.precise ? <PreciseCountdown result={result} compact /> : <strong>{result.displayDays}</strong>}<small>{event.precise ? '精确计时' : '天'}</small></div>
  </article>
}

function CountdownSection({ title, count, entries, past = false, onOpen, onEdit, onDelete, onPin }: { title: string; count: number; entries: CountdownEntry[]; past?: boolean; onOpen: (key: string) => void; onEdit: (event: CountdownEvent) => void; onDelete: (event: CountdownEvent) => void; onPin: (event: CountdownEvent) => void }) {
  return <section className={`countdown-section ${past ? 'past' : 'future'}`}><header><h3>{title}</h3><span>{count}</span></header><div>{entries.map(({ key, event, result, fromBirthdays }) => <CountdownRow key={key} event={event} result={result} readOnly={fromBirthdays} onOpen={() => onOpen(key)} onEdit={() => onEdit(event)} onDelete={() => onDelete(event)} onPin={() => onPin(event)} />)}</div></section>
}

function CountdownRow({ event, result, readOnly, onOpen, onEdit, onDelete, onPin }: { event: CountdownEvent; result: CountdownResult; readOnly: boolean; onOpen: () => void; onEdit: () => void; onDelete: () => void; onPin: () => void }) {
  const meta = countdownCategoryMeta[event.category]
  const Icon = meta.icon
  const phrase = result.state === 'today' && result.displayDays === 0 ? '就是今天' : result.state === 'past' ? `已经${result.displayDays}天` : `还有${result.displayDays}天`
  return <article className={`countdown-row accent-${event.accent} ${result.state}`} role="button" tabIndex={0} onClick={onOpen} onKeyDown={(keyEvent) => { if (keyEvent.key === 'Enter' || keyEvent.key === ' ') onOpen() }}>
    <span className="countdown-row-icon"><Icon size={17} /></span>
    <div className="countdown-row-copy"><p>{event.pinned && <Pin className="countdown-row-pin" size={12} fill="currentColor" />}<strong className="user-content">{event.title}</strong><span>{phrase}</span></p><small>{formatCountdownDate(event, result.occurrence)}{event.note ? ` · ${event.note}` : ''}</small></div>
    {!readOnly && <div className="countdown-row-actions"><button className={event.pinned ? 'active' : ''} onClick={(clickEvent) => { clickEvent.stopPropagation(); onPin() }} aria-label={event.pinned ? '取消置顶' : '置顶'} title={event.pinned ? '取消置顶' : '置顶'}><Pin size={14} fill={event.pinned ? 'currentColor' : 'none'} /></button><button onClick={(clickEvent) => { clickEvent.stopPropagation(); onEdit() }} aria-label="编辑" title="编辑"><Pencil size={14} /></button><button className="danger" onClick={(clickEvent) => { clickEvent.stopPropagation(); onDelete() }} aria-label="删除" title="删除"><Trash2 size={14} /></button></div>}
  </article>
}

function CountdownEditor({ open, event, onClose, onSave }: { open: boolean; event: CountdownEvent | null; onClose: () => void; onSave: (event: Omit<CountdownEvent, 'id' | 'createdAt' | 'updatedAt'>) => void }) {
  const [title, setTitle] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [targetTime, setTargetTime] = useState('09:00')
  const [category, setCategory] = useState<CountdownCategory>('event')
  const [note, setNote] = useState('')
  const [precise, setPrecise] = useState(false)
  const [repeat, setRepeat] = useState<CountdownRepeat>('none')
  const [mode, setMode] = useState<CountdownMode>('auto')
  const [includeStartDay, setIncludeStartDay] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [accent, setAccent] = useState<CountdownAccent>('neutral')
  const [coverImagePath, setCoverImagePath] = useState('')
  const [coverPreviewUrl, setCoverPreviewUrl] = useState('')
  const [error, setError] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    setTitle(event?.title ?? '')
    setTargetDate(event?.targetDate ?? localDateInputValue(new Date()))
    setTargetTime(event?.targetTime ?? '09:00')
    setCategory(event?.category ?? 'event')
    setNote(event?.note ?? '')
    setPrecise(event?.precise ?? false)
    setRepeat(event?.repeat ?? (event?.yearly ? 'yearly' : 'none'))
    setMode(event?.mode ?? 'auto')
    setIncludeStartDay(event?.includeStartDay ?? false)
    setPinned(event?.pinned ?? false)
    setAccent(event?.accent ?? 'neutral')
    setCoverImagePath(event?.coverImagePath ?? '')
    setError('')
    setAdvancedOpen(false)
  }, [open, event])
  useEffect(() => {
    if (!open || !coverImagePath || coverImagePath.startsWith('sylunae-drive:') || !window.sylunae) { setCoverPreviewUrl(''); return }
    let active = true
    window.sylunae.images.getUrls([coverImagePath]).then((urls) => { if (active) setCoverPreviewUrl(urls[coverImagePath] ?? '') })
    return () => { active = false }
  }, [open, coverImagePath])
  const chooseCoverImage = async () => {
    if (!window.sylunae) { setError('本地图片选择为客户端专属功能'); return }
    try {
      const selected = await window.sylunae.images.pickFile()
      if (selected) { setCoverImagePath(selected.path); setError('') }
    } catch { setError('无法读取这张图片，请重新选择') }
  }
  const submit = () => {
    const cleanTitle = title.trim()
    if (!cleanTitle) { setError('请写下这个日子的名称'); return }
    if (!targetDate) { setError('请选择日期'); return }
    if (precise && !targetTime) { setError('请选择具体时间'); return }
    onSave({ title: cleanTitle, targetDate, targetTime, category, note: note.trim(), yearly: undefined, precise, repeat: mode === 'countup' ? 'none' : repeat, mode, includeStartDay, accent, coverImagePath, pinned })
  }
  return <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose() }}><DialogContent aria-describedby={undefined} className="countdown-dialog" size="md"><DialogHeader><DialogTitle>{event ? '编辑倒数日' : '添加倒数日'}</DialogTitle></DialogHeader><div className="countdown-quick-create">
    <Input className="countdown-title-input" autoFocus value={title} onChange={(e) => { setTitle(e.target.value); setError('') }} onKeyDown={(e) => { if (e.key === 'Enter') submit() }} placeholder="倒数日名称" aria-label="倒数日名称" maxLength={60} />
    <DatePicker value={targetDate} onChange={(value) => { setTargetDate(value); setError('') }} className="countdown-date-trigger" ariaLabel="倒数日日期" />
    <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}><CollapsibleTrigger asChild><Button variant="ghost" className="countdown-advanced-trigger"><SlidersHorizontal size={15} />高级选项<ChevronDown size={14} /></Button></CollapsibleTrigger><CollapsibleContent className="countdown-advanced"><div className="countdown-form">
      <div className="countdown-form-row"><label>计数方式<Select value={mode} onValueChange={(value) => { const next = value as CountdownMode; setMode(next); if (next === 'countup') setRepeat('none'); if (next === 'countdown') setIncludeStartDay(false) }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(countdownModeLabels).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></label><label>重复<Select value={repeat} disabled={mode === 'countup'} onValueChange={(value) => setRepeat(value as CountdownRepeat)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(countdownRepeatLabels).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></label></div>
      <div className="countdown-form-row"><label>分类<Select value={category} onValueChange={(value) => setCategory(value as CountdownCategory)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(countdownCategoryMeta).map(([id, item]) => <SelectItem key={id} value={id}>{item.label}</SelectItem>)}</SelectContent></Select></label><label>主题颜色<Select value={accent} onValueChange={(value) => setAccent(value as CountdownAccent)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(countdownAccentLabels).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></label></div>
      <label className="countdown-yearly"><span><strong>精确计时</strong></span><Switch checked={precise} onCheckedChange={(checked) => { setPrecise(checked); if (checked) setIncludeStartDay(false) }} /></label>
      {precise && <label>具体时间<Input type="time" value={targetTime} onChange={(e) => setTargetTime(e.target.value)} /></label>}
      <label className="countdown-yearly"><span><strong>包含起始日</strong></span><Switch checked={includeStartDay} disabled={precise || mode === 'countdown'} onCheckedChange={setIncludeStartDay} /></label>
      <label className="countdown-yearly"><span><strong>置顶</strong></span><Switch checked={pinned} onCheckedChange={setPinned} /></label>
      <label>备注<Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={200} /></label>
      <div className="countdown-cover-field"><span>背景图片</span><div className="countdown-cover-picker">{coverPreviewUrl ? <img src={coverPreviewUrl} alt="倒数日背景预览" /> : <span className="countdown-cover-placeholder"><ImageIcon size={19} /></span>}<div><strong className="private-image-value">{coverImagePath.startsWith('sylunae-drive:') ? '背景图片未下载' : coverImagePath ? localFileName(coverImagePath) : '未选择图片'}</strong></div><Button type="button" variant="outline" onClick={() => void chooseCoverImage()}><FolderOpen size={15} />{coverImagePath ? '更换' : '选择'}</Button>{coverImagePath && <Button type="button" variant="ghost" size="icon" onClick={() => setCoverImagePath('')} aria-label="移除背景图片"><Trash2 size={15} /></Button>}</div></div>
    </div></CollapsibleContent></Collapsible>
    {error && <p className="countdown-form-error">{error}</p>}
  </div><DialogFooter><Button variant="outline" onClick={onClose}>取消</Button><Button onClick={submit}>{event ? '保存' : '添加'}</Button></DialogFooter></DialogContent></Dialog>
}

function CountdownDetail({ event, result, readOnly, coverUrl, onClose, onEdit, onPin, onDelete }: { event: CountdownEvent | null; result: CountdownResult | null; readOnly?: boolean; coverUrl: string; onClose: () => void; onEdit: () => void; onPin: () => void; onDelete: () => void }) {
  if (!event || !result) return <Sheet open={false}><SheetContent /></Sheet>
  const meta = countdownCategoryMeta[event.category]
  const Icon = meta.icon
  return <Sheet open onOpenChange={(open) => { if (!open) onClose() }}><SheetContent className="countdown-detail" showCloseButton><SheetHeader><SheetTitle className="user-content">{event.title}</SheetTitle><SheetDescription>{formatCountdownDate(event, result.occurrence)}</SheetDescription></SheetHeader><div className={`countdown-detail-hero accent-${event.accent}`} style={countdownCoverStyle(coverUrl)}><span>{result.wording}</span>{event.precise ? <PreciseCountdown result={result} /> : <strong>{result.displayDays}</strong>}<small>{event.precise ? '精确计时' : result.state === 'today' && result.displayDays === 0 ? '就是今天' : '天'}</small></div><div className="countdown-detail-meta"><span><Icon size={15} />{meta.label}</span><span><Repeat2 size={15} />{countdownRepeatLabels[event.repeat]}</span><span><CalendarClock size={15} />{countdownModeLabels[event.mode]}</span>{event.includeStartDay && <span><Check size={15} />包含起始日</span>}{event.coverImagePath && <span><ImageIcon size={15} />本地图片背景</span>}</div>{event.note && <p className="countdown-detail-note user-content">{event.note}</p>}{!readOnly && <SheetFooter className="countdown-detail-actions"><Button variant="ghost" className="danger" onClick={onDelete}><Trash2 size={15} />删除</Button><Button variant="outline" onClick={onPin}><Pin size={15} fill={event.pinned ? 'currentColor' : 'none'} />{event.pinned ? '取消置顶' : '置顶'}</Button><Button onClick={onEdit}><Pencil size={15} />编辑</Button></SheetFooter>}</SheetContent></Sheet>
}

function PreciseCountdown({ result, compact = false }: { result: CountdownResult; compact?: boolean }) {
  const parts = preciseCountdownParts(result)
  return <div className={`countdown-precise ${compact ? 'compact' : ''}`}><span><strong>{parts.days}</strong><small>天</small></span><span><strong>{String(parts.hours).padStart(2, '0')}</strong><small>时</small></span><span><strong>{String(parts.minutes).padStart(2, '0')}</strong><small>分</small></span><span><strong>{String(parts.seconds).padStart(2, '0')}</strong><small>秒</small></span></div>
}

function localDateInputValue(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function localFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath
}

function formatCountdownDate(event: CountdownEvent, occurrence?: Date): string {
  const [year, month, day] = event.targetDate.split('-').map(Number)
  if (!year || !month || !day) return '日期未知'
  const date = occurrence ?? new Date(year, month - 1, day)
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const repeated = event.repeat !== 'none' ? ` · ${countdownRepeatLabels[event.repeat]}` : ''
  const time = event.precise ? ` ${event.targetTime}` : ''
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${weekdays[date.getDay()]}${time}${repeated}`
}

function countdownCoverStyle(url: string): CSSProperties | undefined {
  return url ? { '--countdown-cover': `url("${url.replaceAll('"', '\\"')}")` } as CSSProperties : undefined
}
