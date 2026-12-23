import { z } from 'zod'

export const bodyMetrics = {
  weight: ['体重', 'kg'],
  bodyFat: ['体脂率', '%'],
  muscle: ['肌肉量', 'kg'],
  height: ['身高', 'cm'],
  waist: ['腰围', 'cm'],
  hips: ['臀围', 'cm'],
  chest: ['胸围', 'cm'],
  shoulder: ['肩宽', 'cm'],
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

export function parseMeasurement(metric: Metric, input: string) {
  const raw = input.trim()
  if (!raw) return null
  const value = Number(raw)
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw) || !Number.isFinite(value) || value <= 0 || (metric === 'bodyFat' && value > 100)) {
    throw new Error(bodyMetrics[metric][0] + (metric === 'bodyFat' ? '请输入大于 0 且不超过 100 的数值' : '请输入大于 0 的数值'))
  }
  return value
}
