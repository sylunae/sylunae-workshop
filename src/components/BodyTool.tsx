import { useState, type FormEvent } from 'react'
import { History, Plus, Ruler, Scale } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import { bodyMetrics, metricKeys, parseMeasurement, type BodyRecord, type Metric } from '../shared/bodyRecords'
import { nowIso } from '../utils'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'

const fields = ['current', 'target'] as const
const labels = { current: '当前值', target: '目标值' }
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })

export function BodyTool() {
  const { snapshot, update, snapshotEpoch } = useAppStore()
  const [editing, setEditing] = useState<Metric | 'all' | null>(null)
  const [error, setError] = useState('')
  const records = snapshot?.bodyRecords ?? []
  const latest = (metric: Metric, field: BodyRecord['field']) =>
    records.find(row => row.metric === metric && row.field === field)
  const selected = editing === 'all' ? metricKeys : editing ? [editing] : []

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
      <div><h2>身材记录</h2><p>点击指标查看修改记录或调整目标。</p></div>
      <Button onClick={() => setEditing('all')}><Plus />记录数据</Button>
    </div>
    {[
      { name: '基础指标', icon: Scale, keys: metricKeys.slice(0, 4) },
      { name: '身体尺寸', icon: Ruler, keys: metricKeys.slice(4) },
    ].map(({ name, icon: Icon, keys }) => <section key={name}>
      <h3><Icon size={18} />{name}</h3>
      <div className="body-grid">
        {keys.map(metric => {
          const [label, unit] = bodyMetrics[metric]
          const current = latest(metric, 'current')
          const target = latest(metric, 'target')?.value
          return <button key={metric} className="body-card" onClick={() => setEditing(metric)}>
            <span>{label}<History size={16} /></span>
            <span><strong>{current?.value ?? '—'}</strong> {unit}</span>
            <span>{target != null ? '目标 ' + target + ' ' + unit : '未设目标'}
              {current?.value != null && <time dateTime={current.at}>{new Date(current.at).toLocaleDateString('zh-CN')}</time>}
            </span>
          </button>
        })}
      </div>
    </section>)}
    <Dialog open={!!editing} onOpenChange={open => { if (!open) close() }}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{editing && editing !== 'all' ? bodyMetrics[editing][0] : '记录数据'}</DialogTitle>
          <DialogDescription>只保存有变化的数值。清空数值会保留历史记录。</DialogDescription>
        </DialogHeader>
        <form key={snapshotEpoch} onSubmit={save}>
          <div className="body-scroll">
            <div className="body-fields"><span>指标</span><span>当前值</span><span>目标值</span></div>
            {selected.map(metric => {
              const [label, unit] = bodyMetrics[metric]
              return <div className="body-fields" key={metric}>
                <span>{label} ({unit})</span>
                {fields.map(field => <Input key={field} name={metric + field} aria-label={label + labels[field]}
                  inputMode="decimal" autoComplete="off" placeholder="—" defaultValue={latest(metric, field)?.value ?? ''} />)}
              </div>
            })}
            {editing && editing !== 'all' && <MetricHistory metric={editing} rows={records.filter(row => row.metric === editing)} />}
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
