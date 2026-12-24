import { localDateKey } from '../birthdays/reminders'
import { ageOn, bodyMetrics, formatRatio, formatReading, metricKeys, supportsTarget, type BodyProfile, type BodyRecord, type Metric } from './bodyRecords'

export type ExportOptions = { profile: boolean; targets: boolean; history: boolean }

export function bodyReport(records: BodyRecord[], profile: BodyProfile | null, options: ExportOptions, now: Date) {
  // Build a shareable projection explicitly. Never serialize the workspace or the raw profile.
  const age = options.profile ? ageOn(profile?.birthDate, now) : null
  const sex = options.profile && profile?.sex !== 'unset' ? profile?.sex : undefined
  const current = new Map<Metric, BodyRecord>()
  const targets = new Map<Metric, BodyRecord>()
  for (const row of records) {
    const index = row.field === 'current' ? current : targets
    if (!index.has(row.metric)) index.set(row.metric, row)
  }
  const measurements = metricKeys.flatMap(metric => {
    const row = current.get(metric)
    const target = options.targets && supportsTarget(metric) ? targets.get(metric) : undefined
    if (row?.value == null && target?.value == null) return []
    const [name, unit] = bodyMetrics[metric]
    return [{
      metric, name, unit,
      ...(row?.value != null && { value: row.value, recordedAt: row.at }),
      ...(target?.value != null && { target: target.value, targetUpdatedAt: target.at }),
    }]
  })
  const height = current.get('height')?.value
  const weight = current.get('weight')?.value
  const waist = current.get('waist')?.value
  const hips = current.get('hips')?.value
  const derived = {
    ...(weight && height && { bmi: Number(formatReading(weight * 10000 / (height * height), 1, [18.5, 25, 30])) }),
    ...(waist && hips && { waistHipRatio: Number(formatRatio(waist, hips, 'hips')) }),
    ...(waist && height && { waistHeightRatio: Number(formatRatio(waist, height, 'height')) }),
  }
  const history = options.history ? records
    .filter(row => row.field === 'current' || options.targets)
    .reverse()
    .map(({ metric, field, value, at }) => ({
      at, metric, name: bodyMetrics[metric][0], field, value, unit: bodyMetrics[metric][1],
    })) : undefined
  return {
    exportedAt: now.toISOString(),
    ...(age != null && { ageYears: age }),
    ...(sex && { sex }),
    measurements, derived, history,
  }
}

export function bodyReportText(report: ReturnType<typeof bodyReport>) {
  const date = (iso: string) => localDateKey(new Date(iso))
  const lines = ['身材记录 · ' + date(report.exportedAt)]
  const profile = [report.sex === 'male' ? '男性' : report.sex === 'female' ? '女性' : '',
    report.ageYears != null ? report.ageYears + ' 岁' : ''].filter(Boolean)
  if (profile.length) lines.push(profile.join(' · '))
  if (report.measurements.length) lines.push('', '最新记录')
  for (const item of report.measurements) {
    const parts: string[] = [item.name]
    if (item.value != null && item.recordedAt) parts.push(item.value + ' ' + item.unit + '（' + date(item.recordedAt) + '）')
    if (item.target != null) parts.push('目标 ' + item.target + ' ' + item.unit)
    lines.push(parts.join('  '))
  }
  const { bmi, waistHipRatio, waistHeightRatio } = report.derived
  if (Object.keys(report.derived).length) lines.push('', '按各项最新记录计算')
  if (bmi != null) lines.push('BMI  ' + bmi + ' kg/m²')
  if (waistHipRatio != null) lines.push('腰臀比  ' + waistHipRatio)
  if (waistHeightRatio != null) lines.push('腰高比  ' + waistHeightRatio)
  if (report.history?.length) {
    lines.push('', '修改记录（按时间升序，使用本地时间）')
    for (const row of report.history) {
      const time = date(row.at) + ' ' + new Date(row.at).toTimeString().slice(0, 8)
      const field = row.field === 'target' ? '目标值' : '测量值'
      lines.push([time, row.name, field, row.value == null ? '已清空' : row.value + ' ' + row.unit].join('  '))
    }
  }
  return lines.join('\n')
}
