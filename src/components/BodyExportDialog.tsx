import { useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import { localDateKey } from '../birthdays/reminders'
import { saveBlob } from '../platform/saveFile'
import { bodyReport, bodyReportText, type ExportOptions } from '../shared/bodyExport'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'

export function BodyExportDialog() {
  return <Dialog>
    <DialogTrigger asChild><Button variant="outline"><Download />导出数据</Button></DialogTrigger>
    <DialogContent size="lg" className="body-export-dialog">
      <ExportPreview />
    </DialogContent>
  </Dialog>
}

function ExportPreview() {
  const { snapshot } = useAppStore()
  const [now] = useState(() => new Date())
  const [format, setFormat] = useState('txt')
  const [options, setOptions] = useState<ExportOptions>({ profile: false, targets: false, history: false })
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const records = snapshot?.bodyRecords ?? []
  const profile = snapshot?.bodyProfile ?? null
  const report = bodyReport(records, profile, options, now)
  const empty = !report.measurements.length && !report.history?.length
  const text = format === 'txt' ? bodyReportText(report) : JSON.stringify(report, null, 2)
  const choices = [
    ['profile', '年龄和生理性别', !profile],
    ['targets', '目标值', !records.some(row => row.field === 'target')],
    ['history', '修改记录', !records.length],
  ] as const

  async function share(action: 'copy' | 'save') {
    setBusy(true)
    setStatus('')
    try {
      if (action === 'copy') {
        await navigator.clipboard.writeText(text)
        setStatus('已复制到剪贴板')
      } else {
        const file = new Blob([text], { type: format === 'txt' ? 'text/plain' : 'application/json' })
        const saved = await saveBlob('身材记录-' + localDateKey(now) + '.' + format, file, 'body-export')
        setStatus(saved ? '已发起导出' : '已取消保存')
      }
    } catch {
      setStatus(action === 'copy' ? '复制失败，请手动选中预览内容复制。' : '保存失败，请重试或复制内容。')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <DialogHeader>
      <DialogTitle>导出身材数据</DialogTitle>
      <DialogDescription>仅导出下方预览内容。不会包含出生日期或其他工具的数据。</DialogDescription>
    </DialogHeader>
    <Tabs value={format} onValueChange={value => { setFormat(value); setStatus('') }}>
      <TabsList aria-label="导出格式">
        <TabsTrigger value="txt" disabled={busy}>文本 TXT</TabsTrigger>
        <TabsTrigger value="json" disabled={busy}>结构化数据 JSON</TabsTrigger>
      </TabsList>
    </Tabs>
    <div className="flex flex-wrap gap-4">
      {choices.map(([key, label, disabled]) => <label key={key} className="flex items-center gap-2">
        <Checkbox checked={options[key]} disabled={busy || disabled} onCheckedChange={checked => {
          setOptions(prev => ({ ...prev, [key]: checked === true }))
          setStatus('')
        }} />{label}
      </label>)}
    </div>
    <pre className="body-export-preview" aria-label="导出预览" tabIndex={0}>{empty
      ? records.length ? '当前选择没有可导出的数据，可勾选目标值或修改记录。' : '暂无数据，请先记录身体指标。'
      : text}</pre>
    <DialogFooter>
      <span role="status" className="mr-auto self-center text-muted-foreground">{status}</span>
      <Button variant="outline" disabled={busy || empty} onClick={() => share('copy')}><Copy />复制内容</Button>
      <Button disabled={busy || empty} onClick={() => share('save')}><Download />保存文件</Button>
    </DialogFooter>
  </>
}
