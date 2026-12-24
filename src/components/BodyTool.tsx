import { useState, type FormEvent } from 'react'
import { History, Plus, Ruler, Scale, ScanLine, Divide } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import { localDateKey } from '../birthdays/reminders'
import { DatePicker } from './DatePicker'
import { BodyExportDialog } from './BodyExportDialog'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'
import { bodyInsight, type Reading } from '../shared/bodyInsight'
import { ageOn, bodyMetrics, bodyProfileSchema, metricGroups, parseMeasurement, supportsTarget, ratioHistory, type BodyProfile, type BodyRecord, type Metric } from '../shared/bodyRecords'
import { nowIso } from '../utils'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'

const fields = ['current', 'target'] as const
const labels = { current: '当前值', target: '目标值' }
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })
const groups = [
  { name: '核心塑形指标', icon: Scale, keys: metricGroups.core, hint: '未设目标' },
  { name: '辅助观察指标', icon: Ruler, keys: metricGroups.optional, hint: '目标可选' },
  { name: '基础身体特征', icon: ScanLine, keys: metricGroups.reference, hint: '仅记录' },
]
const allMetrics = groups.flatMap<Metric>(group => group.keys)

export function BodyTool() {
  const { snapshot, update, snapshotEpoch } = useAppStore()
  const [editing, setEditing] = useState<Metric | 'all' | null>(null)
  const [error, setError] = useState('')
  const records = snapshot?.bodyRecords ?? []
  const latest = (metric: Metric, field: BodyRecord['field']) =>
    records.find(row => row.metric === metric && row.field === field)
  const selected = editing === 'all' ? allMetrics : editing ? [editing] : []
  const showTargets = selected.some(supportsTarget)

  function close() {
    setEditing(null)
    setError('')
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const changes: BodyRecord[] = []
    const at = nowIso()
    try {
      for (const metric of selected) {
        for (const field of fields) {
          if (field === 'target' && !supportsTarget(metric)) continue
          const value = parseMeasurement(metric, String(data.get(metric + field)))
          if (value !== (latest(metric, field)?.value ?? null)) changes.push({ metric, field, value, at })
        }
      }
    } catch (reason) {
      setError((reason as Error).message)
      return
    }
    if (changes.length) update(state => ({ ...state, bodyRecords: [...changes, ...state.bodyRecords] }))
    close()
  }

  return <div className="body-tool">
    <div className="body-heading">
      <div><h2>身材记录</h2><p>点击指标查看解读和历史记录。</p></div>
      <div className="flex flex-wrap gap-2">
        <ProfileDialog key={snapshotEpoch} />
        <BodyExportDialog key={'export-' + snapshotEpoch} />
        <Button onClick={() => setEditing('all')}><Plus />记录数据</Button>
      </div>
    </div>
    {groups.map(({ name, icon: Icon, keys, hint }) => <section key={name}>
      <h3><Icon size={18} />{name}</h3>
      <div className="body-grid">
        {keys.map(metric => {
          const [label, unit] = bodyMetrics[metric]
          const current = latest(metric, 'current')
          const target = supportsTarget(metric) ? latest(metric, 'target')?.value : null
          return <button key={metric} className="body-card" onClick={() => setEditing(metric)}>
            <span>{label}<History size={16} /></span>
            <span><strong>{current?.value ?? '—'}</strong> {unit}</span>
            <span>{target != null ? '目标 ' + target + ' ' + unit : hint}
              {current?.value != null && <time dateTime={current.at}>{new Date(current.at).toLocaleDateString('zh-CN')}</time>}
            </span>
          </button>
        })}
      </div>
    </section>)}
    <section>
      <h3><Divide size={18} />身体比例</h3>
      <div className="body-grid">
        <RatioCard records={records} denominator="hips" />
        <RatioCard records={records} denominator="height" />
      </div>
    </section>
    <Dialog open={!!editing} onOpenChange={open => { if (!open) close() }}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{editing && editing !== 'all' ? bodyMetrics[editing][0] : '记录数据'}</DialogTitle>
          <DialogDescription>{editing === 'shoulder' ? '记录左右肩峰之间的直线距离。旧版肩宽记录保留原值。' :
            editing === 'all' ? '目标值可留空。身高和骨骼肩宽仅作参考。' :
            showTargets ? '目标值可留空。清空数值会保留历史记录。' : '仅记录测量值，清空后仍保留历史记录。'}</DialogDescription>
        </DialogHeader>
        <form key={snapshotEpoch} onSubmit={save}>
          <div className={showTargets ? 'body-scroll' : 'body-scroll body-reference'}>
            <div className="body-fields"><span>指标</span><span>当前值</span>{showTargets && <span>目标值</span>}</div>
            {selected.map(metric => {
              const [label, unit] = bodyMetrics[metric]
              return <div className="body-fields" key={metric}>
                <span>{label} ({unit})</span>
                {fields.map(field => field === 'target' && !supportsTarget(metric)
                  ? showTargets && <span key={field} className="text-muted-foreground">仅记录</span>
                  : <Input key={field} name={metric + field} aria-label={label + labels[field]}
                  inputMode="decimal" autoComplete="off" placeholder="—" defaultValue={latest(metric, field)?.value ?? ''} />)}
              </div>
            })}
            {editing && editing !== 'all' && <>
              <ReadingNote metric={editing} records={records} />
              <MetricHistory metric={editing} rows={records.filter(row => row.metric === editing)} />
            </>}
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <DialogFooter className="mt-4">
            <Button type="button" variant="outline" onClick={close}>取消</Button>
            <Button type="submit">保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
}

function ProfileDialog() {
  const { snapshot, update } = useAppStore()
  const profile = snapshot?.bodyProfile
  const [open, setOpen] = useState(false)
  const [sex, setSex] = useState<BodyProfile['sex']>('unset')
  const [birthDate, setBirthDate] = useState('')
  const today = new Date()
  const age = ageOn(birthDate, today)
  const valid = bodyProfileSchema.safeParse({ sex, birthDate }).success
  return <Dialog open={open} onOpenChange={next => {
    if (next) {
      setSex(profile?.sex ?? 'unset')
      setBirthDate(profile?.birthDate ?? '')
    }
    setOpen(next)
  }}>
    <DialogTrigger asChild><Button variant="outline">身体档案</Button></DialogTrigger>
    <DialogContent size="md">
      <DialogHeader>
        <DialogTitle>身体档案</DialogTitle>
        <DialogDescription>用于匹配体脂率和腰臀比参考值。身高、体重沿用最新记录。档案随工具箱一起备份。</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <span>生理性别</span>
        <Tabs value={sex} onValueChange={value => setSex(value as BodyProfile['sex'])}>
          <TabsList aria-label="生理性别">
            <TabsTrigger value="unset">未填写</TabsTrigger>
            <TabsTrigger value="female">女性</TabsTrigger>
            <TabsTrigger value="male">男性</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="grid gap-2">
        <span>出生日期{age != null && ' · 目前 ' + age + ' 岁'}</span>
        <DatePicker yearDropdown value={birthDate} onChange={setBirthDate} ariaLabel="出生日期" max={localDateKey(today)} />
        <span className="text-muted-foreground">按记录当天的周岁解读。留空时仅显示数值和变化。</span>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
        <Button disabled={!valid} onClick={() => {
          const bodyProfile = sex === 'unset' && !birthDate ? null : { sex, birthDate }
          if (sex !== (profile?.sex ?? 'unset') || birthDate !== (profile?.birthDate ?? '')) {
            update(state => ({ ...state, bodyProfile }))
          }
          setOpen(false)
        }}>保存</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}

function ReadingNote({ metric, records, ratioChange }: { metric: Reading; records: BodyRecord[]; ratioChange?: string }) {
  const { snapshot } = useAppStore()
  const { message, source, change, gap } = bodyInsight(metric, records, snapshot?.bodyProfile)
  return <aside className="body-insight">
    <strong>{source ? '最新记录解读' : '记录提示'}</strong>
    {(ratioChange || change || gap) && <div>{[ratioChange, change, gap].filter(Boolean).join(' · ')}</div>}
    <div>{message}</div>
    {source && <>
      <div className="text-muted-foreground">仅供非孕期成人筛查参考，不能替代诊断。</div>
      <a href={source[1]} target="_blank" rel="noopener noreferrer" onClick={event => {
        if (window.sylunae) {
          event.preventDefault()
          void window.sylunae.system.openExternal(source[1])
        }
      }}>{source[0]} ↗</a>
    </>}
  </aside>
}

function RatioCard({ records, denominator }: { records: BodyRecord[]; denominator: 'height' | 'hips' }) {
  const name = denominator === 'hips' ? '腰臀比' : '腰高比'
  const formula = '腰围 ÷ ' + bodyMetrics[denominator][0]
  const history = ratioHistory(records, denominator)
  const latest = history[0]?.value
  const previous = history[1]?.value
  const ratioChange = latest && previous ? latest === previous ? '与上次持平' : `上次 ${previous} → 本次 ${latest}` : ''
  return <Dialog>
    <DialogTrigger asChild>
      <button className="body-card">
        <span>{name}<History size={16} /></span>
        <span><strong>{history[0]?.value ?? '—'}</strong></span>
        <span>{formula}</span>
      </button>
    </DialogTrigger>
    <DialogContent size="md">
      <DialogHeader>
        <DialogTitle>{name}</DialogTitle>
        <DialogDescription>{formula}，按各自最新的测量值自动计算，测量日期可能不同。</DialogDescription>
      </DialogHeader>
      <div className="body-scroll body-history">
        <ReadingNote metric={denominator === 'hips' ? 'waistHip' : 'waistHeight'} records={records} ratioChange={ratioChange} />
        {history.map(row => <div key={row.at}>
          <time dateTime={row.at}>{dateTime.format(new Date(row.at))}</time>
          <span>{row.value ? row.waist + ' ÷ ' + row.base + ' = ' + row.value : '测量值已清空'}</span>
        </div>)}
      </div>
    </DialogContent>
  </Dialog>
}

function MetricHistory({ metric, rows }: { metric: Metric; rows: BodyRecord[] }) {
  const format = (value: number | null) => value === null ? '已清空' : value + ' ' + bodyMetrics[metric][1]
  const next: Partial<Record<BodyRecord['field'], BodyRecord>> = {}
  const history = rows.slice().reverse().map(row => {
    const previous = next[row.field]
    next[row.field] = row
    return { row, previous }
  }).reverse()
  return <section className="body-history">
    <h3>修改记录</h3>
    {!rows.length && <p>暂无记录</p>}
    {history.map(({ row, previous }, index) => <div key={index}>
      <time dateTime={row.at}>{dateTime.format(new Date(row.at))}</time>
      <span>{labels[row.field]}　{previous && format(previous.value) + ' → '}{format(row.value)}</span>
    </div>)}
  </section>
}
