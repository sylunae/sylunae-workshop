import { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Dumbbell, Pencil, Target } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import { workspaceHref } from '../app/workspaceRoutes'
import { dateKey, dayAt, dayInfo, dayNumber, habits, newPlan, progress, skills, stages, type Entry, type NzPlan } from '../shared/nzPlan'
import { WorkspaceLink } from './WorkspaceLink'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Progress } from './ui/progress'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './ui/tabs'
import { Textarea } from './ui/textarea'

export function NzTool({ onBody }: { onBody: () => void }) {
  const { snapshot, snapshotEpoch, update } = useAppStore()
  const [today, setToday] = useState(() => dateKey(new Date()))
  useEffect(() => {
    const refresh = () => setToday(dateKey(new Date()))
    const timer = window.setInterval(refresh, 30000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const plan = snapshot?.nzPlan ?? newPlan(today)
  return <Planner key={snapshotEpoch} today={today} plan={plan} onBody={onBody}
    save={recipe => update(state => ({ ...state, nzPlan: recipe(state.nzPlan ?? plan) }))} />
}

function Planner({ today, plan, save, onBody }: {
  today: string
  plan: NzPlan
  save: (recipe: (state: NzPlan) => NzPlan) => void
  onBody: () => void
}) {
  const [tab, setTab] = useState('daily')
  const [selected, select] = useState<string | null>(null)
  const [suggestion, suggest] = useState('')
  const [editing, edit] = useState<string | null>(null)
  const date = selected ?? today
  const { entry, n, stage, full } = dayInfo(plan, date)
  const stats = progress(plan, today)
  const limit = Math.max(30, dayNumber(plan.start, today) + 7)
  const week = Array.from({ length: 7 }, (_, index) => dayAt(date, index - (n - 1) % 7))
    .filter(key => dayNumber(plan.start, key) <= limit)
  const history = Object.keys(plan.entries).filter(key => {
    const row = plan.entries[key]
    return row.done.length || row.note
  }).sort().reverse()
  const tasks = [
    ['focus', entry.focus],
    ...habits.map(label => [label, label]),
    ...([1, 3, 5].includes((n - 1) % 7 + 1) ? [['training', '臀腿与核心训练']] : []),
    ...([5, 7].includes((n - 1) % 7 + 1) ? [['care', '胡须、体毛与指甲维护']] : []),
    ['look', full ? '完整造型' : '完整造型（可选）'],
  ]
  const required = full ? tasks : tasks.slice(0, -1)
  const count = required.filter(([key]) => entry.done.includes(key)).length

  function openDay(key: string) {
    select(key === today ? null : key)
    setTab('daily')
  }
  function change(key: string, recipe: (row: Entry) => Entry) {
    save(state => ({ ...state, entries: { ...state.entries, [key]: recipe(dayInfo(state, key).entry) } }))
  }

  return <div className="body-tool nz-tool">
    <div className="body-heading">
      <h2>nz 计划</h2>
      <Button asChild variant="outline" size="sm">
        <WorkspaceLink href={workspaceHref('tools', 'body')} onNavigate={onBody}><Dumbbell />身材记录</WorkspaceLink>
      </Button>
    </div>
    <div className="nz-stats">
      <span>累计练习 <b>{stats.days}</b> 天</span>
      <span>连续 <b>{stats.streak}</b> 天</span>
      <span>近 30 天完整造型 <b>{stats.looks} / 4</b></span>
    </div>
    <Tabs value={tab} onValueChange={value => { setTab(value); select(null) }}>
      <TabsList aria-label="nz 计划">
        <TabsTrigger value="daily">{selected ? '日程' : '今日'}</TabsTrigger>
        <TabsTrigger value="plan">30 天</TabsTrigger>
        <TabsTrigger value="skills">技能</TabsTrigger>
        <TabsTrigger value="log">记录</TabsTrigger>
      </TabsList>
      <TabsContent value="daily">
        <div className="nz-nav">
          <button className="icon-button" aria-label="前一天" disabled={date <= plan.start} onClick={() => openDay(dayAt(date, -1))}><ChevronLeft /></button>
          <strong>{date} · 第 {n} 天</strong>
          <button className="icon-button" aria-label="后一天" disabled={n >= limit} onClick={() => openDay(dayAt(date, 1))}><ChevronRight /></button>
          {selected && <Button variant="ghost" size="sm" onClick={() => openDay(today)}>今天</Button>}
        </div>
        <div className="nz-layout">
          <section className="nz-panel">
            <div className="nz-line">
              <h3><Target size={18} />{stage}</h3>
              <span>{count} / {required.length}</span>
              <button className="icon-button" aria-label="编辑专项与复盘" onClick={() => edit(date)}><Pencil size={16} /></button>
            </div>
            <Progress aria-label="日程进度" value={100 * count / required.length} />
            {tasks.map(([key, label], index) => <label className="nz-row" key={key}>
              <Checkbox checked={entry.done.includes(key)} disabled={date > today}
                onCheckedChange={checked => change(date, row => ({ ...row, done: checked
                  ? [...row.done, key] : row.done.filter(item => item !== key) }))} />
              <span className={entry.done.includes(key) ? 'nz-done' : index === 0 ? 'font-semibold' : ''}>{label}</span>
            </label>)}
          </section>
          <div className="nz-side">
            <section className="nz-panel">
              <h3>本周重点</h3>
              {week.map(key => {
                const info = dayInfo(plan, key)
                const done = info.entry.done.includes('focus')
                return <button className="nz-row" key={key} aria-current={key === date ? 'date' : undefined} onClick={() => openDay(key)}>
                  <time>{key.slice(5)}</time><span className={done ? 'nz-done' : ''}>{info.entry.focus}</span>{done && <Check size={16} />}
                </button>
              })}
            </section>
            <button className="nz-panel nz-note" onClick={() => edit(date)}>
              <span className="nz-line"><strong>复盘</strong><Pencil size={15} /></span>
              {entry.note || '记下一个发现或下一步…'}
            </button>
          </div>
        </div>
      </TabsContent>
      <TabsContent value="plan" className="nz-grid">
        {stages.map((name, index) => {
          const dates = Array.from({ length: index === 4 ? 2 : 7 }, (_, i) => dayAt(plan.start, index * 7 + i))
          const rows = dates.map(key => ({ key, ...dayInfo(plan, key) }))
          const done = rows.filter(row => row.entry.done.includes('focus')).length
          return <section key={name} className="nz-panel">
            <div className="nz-line"><h3>{name}</h3><span>{done} / {rows.length}</span></div>
            <Progress aria-label={name} value={done / rows.length * 100} />
            {rows.map(row => <button key={row.key} className="nz-row" aria-current={row.key === today ? 'date' : undefined} onClick={() => openDay(row.key)}>
              <time>第 {row.n} 天</time><span>{row.entry.focus}</span>
              {row.entry.done.includes('focus') && <Check size={16} />}
            </button>)}
          </section>
        })}
      </TabsContent>
      <TabsContent value="skills" className="nz-grid">
        {skills.map(([name, ...steps]) => {
          const level = plan.levels[name] ?? 0
          return <section key={name} className="nz-panel">
            <div className="nz-line"><h3>{name}</h3><span>Lv.{level}</span></div>
            {level < 5 && <Button variant="outline" size="sm" onClick={() => {
              suggest(name + ' · ' + (level ? steps[level - 1] : '初次练习'))
              edit(today)
            }}>安排到今天</Button>}
            {['尝试过', ...steps].map((step, index) => <button className="nz-row" key={step}
              aria-pressed={level > index} onClick={() => save(state => ({
                ...state, levels: { ...state.levels, [name]: level === index + 1 ? index : index + 1 },
              }))}>
              <time>Lv.{index + 1}</time>{step}{level > index && <Check size={16} />}
            </button>)}
          </section>
        })}
      </TabsContent>
      <TabsContent value="log">
        <section className="nz-panel">
          {!history.length && <span>暂无记录</span>}
          {history.map(key => {
            const row = plan.entries[key]
            return <button key={key} className="nz-row" onClick={() => openDay(key)}>
              <time>{key}</time>
              <span>{row.done.includes('focus') ? '✓ ' : ''}{row.focus}{row.done.includes('look') && ' · 完整造型 ✓'}
                {row.note && <small>{row.note}</small>}
              </span>
              <span>{row.done.length} 项</span>
            </button>
          })}
        </section>
      </TabsContent>
    </Tabs>
    {editing && <Dialog open onOpenChange={open => { if (!open) { edit(null); suggest('') } }}>
      <DialogContent size="md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>第 {dayNumber(plan.start, editing)} 天 · {editing}</DialogTitle></DialogHeader>
        <form className="nz-side" onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          const focus = String(data.get('focus')).trim()
          if (!focus) return
          change(editing, row => ({
            ...row, focus, note: String(data.get('note')).trim(),
            done: focus === row.focus ? row.done : row.done.filter(key => key !== 'focus'),
          }))
          if (suggestion) openDay(editing)
          suggest('')
          edit(null)
        }}>
          {suggestion && <span>替换今日专项 · {dayInfo(plan, editing).entry.focus}</span>}
          <label>专项<Input required pattern=".*\S.*" name="focus" defaultValue={suggestion || dayInfo(plan, editing).entry.focus} /></label>
          <label>复盘<Textarea rows={4} name="note" defaultValue={dayInfo(plan, editing).entry.note} placeholder="今天的发现、下次的重点…" /></label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { edit(null); suggest('') }}>取消</Button>
            <Button type="submit">保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>}
  </div>
}
