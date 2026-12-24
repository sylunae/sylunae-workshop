// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BodyExportDialog } from '../components/BodyExportDialog'
import { bodyReport, bodyReportText } from '../shared/bodyExport'
import { createDefaultSnapshot } from '../shared/defaults'
import { saveBlob } from '../platform/saveFile'

const snapshot = createDefaultSnapshot()
const now = new Date(2026, 6, 3)
const profile = { sex: 'female', birthDate: '2000-07-04' } as const
const at = '2026-06-01T12:00:00.000Z'
snapshot.bodyProfile = profile
snapshot.settings.displayName = 'PRIVATE_NAME'
snapshot.bodyRecords = [
  { metric: 'arm', field: 'current', value: null, at },
  { metric: 'weight', field: 'target', value: 59, at },
  { metric: 'weight', field: 'current', value: 64, at },
  { metric: 'height', field: 'current', value: 160, at },
  { metric: 'waist', field: 'current', value: 72, at },
  { metric: 'hips', field: 'current', value: 90, at },
  { metric: 'arm', field: 'current', value: 27, at: '2026-05-01T12:00:00.000Z' },
]
vi.mock('../app/AppStore', () => ({ useAppStore: () => ({ snapshot }) }))
vi.mock('../platform/saveFile', () => ({ saveBlob: vi.fn(async () => true) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('keeps history chronological and opt-in, with clears, units and no exact birth date', () => {
  const report = bodyReport(snapshot.bodyRecords, profile, { profile: true, history: true, targets: false }, now)
  expect(report).toMatchObject({ ageYears: 25, sex: 'female', derived: { bmi: 25, waistHipRatio: 0.8, waistHeightRatio: 0.45 } })
  expect(report.history?.[0]).toMatchObject({ metric: 'arm', value: 27, unit: 'cm' })
  expect(report.history?.at(-1)?.value).toBeNull()
  expect(report.measurements.some(item => item.metric === 'arm')).toBe(false)
  expect(JSON.stringify(report)).not.toMatch(/target|2000-07-04/)
  expect(bodyReportText(report)).toContain('已清空')
  expect(snapshot.bodyRecords[0].value).toBeNull()
})

it('copies the text preview, saves the exact JSON preview and resets private options on reopen', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }))
  render(<BodyExportDialog />)
  const click = (label: string) => fireEvent.click(screen.getByText(label))
  const preview = () => screen.getByLabelText('导出预览').textContent!
  click('导出数据')
  expect(preview()).toContain('体重  64 kg')
  expect(preview()).not.toMatch(/女性|目标|上臂围|修改记录/)
  click('复制内容')
  await screen.findByText('已复制到剪贴板')
  expect(writeText).toHaveBeenCalledWith(preview())
  for (const name of ['年龄和生理性别', '目标值', '修改记录']) fireEvent.click(screen.getByRole('checkbox', { name }))
  fireEvent.mouseDown(screen.getByRole('tab', { name: '结构化数据 JSON' }), { button: 0 })
  const json = JSON.parse(preview())
  expect(json.sex).toBe('female')
  expect(json.measurements[0].target).toBe(59)
  expect(json.history).toHaveLength(7)
  expect(preview()).not.toMatch(/2000-07-04|PRIVATE_NAME|nzPlan|clipboardSnippets/)
  click('保存文件')
  await screen.findByText('已发起导出')
  const [filename, file] = vi.mocked(saveBlob).mock.calls[0]
  expect(filename).toMatch(/\.json$/)
  const reader = new FileReader()
  const contents = new Promise(resolve => { reader.onload = () => resolve(reader.result) })
  reader.readAsText(file)
  expect(await contents).toBe(preview())
  click('关闭')
  click('导出数据')
  expect(preview()).not.toMatch(/女性|目标|上臂围|修改记录/)
})
