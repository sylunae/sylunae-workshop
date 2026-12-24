import { expect, it } from 'vitest'
import { bodyInsight } from '../shared/bodyInsight'
import type { BodyRecord, Metric } from '../shared/bodyRecords'

const adult = { sex: 'unset', birthDate: '1990-01-01' } as const
const row = (metric: Metric, value: number | null): BodyRecord => ({
  metric, value, field: 'current', at: '2026-01-01T00:00:00.000Z',
})

it.each([[73, '体重偏低'], [74, '正常体重'], [100, '超重'], [120, '肥胖']] as const)(
  'uses the adult BMI band at %s kg', (weight, expected) => {
    expect(bodyInsight('weight', [row('height', 200), row('weight', weight)], adult).message).toContain(expected)
  })

it('only interprets waist to height within the supported range and before rounding', () => {
  const read = (waist: number, weight: number | null = 90) =>
    bodyInsight('waistHeight', [row('height', 200), row('waist', waist), row('weight', weight)], adult).message
  expect(read(79)).toContain('不作风险判断')
  expect(read(80)).toContain('未提示')
  expect(read(99.99)).toContain('0.499')
  expect(read(100)).toContain('风险升高')
  expect(read(120)).toContain('进一步升高')
  expect(read(120, 140)).toContain('超出')
  expect(read(120, null)).toContain('补充体重')
})

it('shows both reference lines without inferring sex or reusing cleared values', () => {
  const hips = row('hips', 100)
  const read = (waist: number | null) => bodyInsight('waistHip', [row('waist', waist), row('waist', 99), hips], adult).message
  expect(read(84)).toContain('低于两条')
  expect(read(85)).toContain('低于男性')
  expect(read(90)).toContain('达到男女')
  expect(read(null)).toContain('补全')
})

it('compares measurements without counting targets or interpreting a percentage as a relative change', () => {
  expect(bodyInsight('bodyFat', [row('bodyFat', 19.2), { ...row('bodyFat', 18), field: 'target' }, row('bodyFat', 20)], adult).change)
    .toContain('减少 0.8 个百分点')
})

it('uses sex and age on the day of the body fat measurement', () => {
  const data = [row('bodyFat', 22)]
  const female = { sex: 'female', birthDate: '1986-01-01' } as const
  expect(bodyInsight('bodyFat', data, female).message).toContain('偏低')
  expect(bodyInsight('bodyFat', data, { ...female, birthDate: '1986-01-02' }).message).toContain('在参考范围内')
  expect(bodyInsight('bodyFat', data, { ...female, sex: 'male' }).message).toContain('偏高')
  expect(bodyInsight('bodyFat', data, adult).message).toContain('选择生理性别')
  expect(bodyInsight('bodyFat', data, { ...female, birthDate: '2012-01-01' }).source).toBeUndefined()
})

it('chooses the applicable waist-hip threshold and keeps goals separate from screening', () => {
  const rows = [row('waist', 87), row('hips', 100), { ...row('hips', 102), field: 'target' as const }, row('hips', 99)]
  const result = bodyInsight('hips', rows, { ...adult, sex: 'female' })
  expect(result.message).toContain('已达到女性')
  expect(result.gap).toBe('低于目标 2 cm')
  expect(result.change).toBe('比上次增加 1 cm')
  expect(bodyInsight('waistHip', rows, { ...adult, sex: 'male' }).message).toContain('低于男性')
  expect(bodyInsight('waistHip', rows, null).source).toBeUndefined()
  expect(bodyInsight('weight', [row('height', 180), row('weight', 75)], { ...adult, birthDate: '2014-01-01' }).source).toBeUndefined()
  expect(bodyInsight('height', [row('height', 180), { ...row('height', 185), field: 'target' }], adult).gap).toBe('')
})
