import { z } from 'zod'
import { localDateKey, validBirthdayDate } from '../birthdays/reminders'

export const bodyProfileSchema = z.object({
  sex: z.enum(['male', 'female', 'unset']),
  birthDate: z.string().refine(value => !value || (validBirthdayDate(value) && value <= localDateKey(new Date()))),
})
export type BodyProfile = z.infer<typeof bodyProfileSchema>

export function ageOn(birthDate: string | undefined, date: Date) {
  if (!birthDate || !validBirthdayDate(birthDate)) return null
  const day = localDateKey(date)
  if (day < birthDate) return null
  return date.getFullYear() - Number(birthDate.slice(0, 4)) - Number(day.slice(5) < birthDate.slice(5))
}

export const bodyMetrics = {
  weight: ['体重', 'kg'],
  bodyFat: ['体脂率', '%'],
  muscle: ['肌肉量', 'kg'],
  height: ['身高', 'cm'],
  waist: ['腰围', 'cm'],
  hips: ['臀围', 'cm'],
  chest: ['胸围', 'cm'],
  shoulder: ['骨骼肩宽', 'cm'],
  arm: ['上臂围', 'cm'],
  thigh: ['大腿围', 'cm'],
  calf: ['小腿围', 'cm'],
  neck: ['颈围', 'cm'],
} as const

export type Metric = keyof typeof bodyMetrics
export const metricKeys = Object.keys(bodyMetrics) as Metric[]

export const bodyRecordsSchema = z.array(z.object({
  metric: z.enum(metricKeys),
  field: z.enum(['current', 'target']),
  value: z.number().positive().nullable(),
  at: z.string().datetime(),
}).refine(row => row.metric !== 'bodyFat' || row.value === null || row.value <= 100))

export type BodyRecord = z.infer<typeof bodyRecordsSchema>[number]

export const metricGroups = {
  core: ['weight', 'bodyFat', 'muscle', 'waist', 'hips', 'thigh', 'arm'],
  optional: ['chest', 'calf', 'neck'],
  reference: ['height', 'shoulder'],
} satisfies Record<string, Metric[]>

export function supportsTarget(metric: Metric) {
  return !metricGroups.reference.some(key => key === metric)
}

// Keep extra digits only if rounding would cross a screening threshold.
export function formatReading(value: number, digits: number, thresholds: number[]) {
  for (let precision = digits; precision <= 12; precision++) {
    const rounded = value.toFixed(precision)
    if (thresholds.every(t => (value < t) === (Number(rounded) < t))) return rounded
  }
  return String(value)
}

export function formatRatio(waist: number, base: number, denominator: 'height' | 'hips') {
  return formatReading(waist / base, 3, denominator === 'height' ? [0.4, 0.5, 0.6] : [0.85, 0.9])
}

export function ratioHistory(records: BodyRecord[], denominator: 'height' | 'hips') {
  let waist: number | null = null
  let base: number | null = null
  const history: { at: string; value: string | null; waist: number | null; base: number | null }[] = []
  // A batch shares one timestamp. Apply every edit before computing its ratio.
  for (let i = records.length - 1; i >= 0;) {
    const at = records[i].at
    let changed = false
    while (i >= 0 && records[i].at === at) {
      const row = records[i--]
      if (row.field !== 'current') continue
      if (row.metric === 'waist') waist = row.value
      else if (row.metric === denominator) base = row.value
      else continue
      changed = true
    }
    if (!changed) continue
    const value = waist && base ? formatRatio(waist, base, denominator) : null
    if (value !== null || history.at(-1)?.value != null) history.push({ at, value, waist, base })
  }
  return history.reverse()
}

export function parseMeasurement(metric: Metric, input: string) {
  const raw = input.trim()
  if (!raw) return null
  const value = Number(raw)
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw) || !Number.isFinite(value) || value <= 0 || (metric === 'bodyFat' && value > 100)) {
    throw new Error(bodyMetrics[metric][0] + (metric === 'bodyFat' ? '请输入大于 0 且不超过 100 的数值' : '请输入大于 0 的数值'))
  }
  return value
}
