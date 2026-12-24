import { ageOn, bodyMetrics, formatReading, formatRatio, supportsTarget, type BodyProfile, type BodyRecord, type Metric } from './bodyRecords'

const sources = {
  bodyFat: ['欧姆龙 HBF-214 体脂率参考表', 'https://www.omron-healthcare.com/storage/files/manuals/hbf-214-ebw/5337477-2h_web_im-hbf-214-ebw-08-05-2022.pdf#page=9'],
  bmi: ['WHO 成人 BMI', 'https://www.who.int/europe/news-room/fact-sheets/item/nutrition---maintaining-a-healthy-lifestyle'],
  waistHeight: ['英国 NICE NG246 §1.9.14', 'https://www.nice.org.uk/guidance/ng246/resources/overweight-and-obesity-management-pdf-66143959958725#page=37'],
  waistHip: ['WHO 腰臀比专家报告', 'https://www.who.int/publications-detail-redirect/9789241501491'],
} as const

export type Reading = Metric | 'waistHeight' | 'waistHip'
type Insight = { message: string; source?: typeof sources[keyof typeof sources] }

const tips = {
  bodyFat: '体脂率受测量方式影响，建议用同一设备在相近时段比较。',
  muscle: '肌肉量估算随设备和算法而异，适合比较同一设备的长期记录。',
  shoulder: '骨骼肩宽用于记录体型，测量时取左右肩峰之间的直线距离。',
  chest: '胸围会随呼吸变化，复测时保持相同姿势和呼吸状态。',
  arm: '比较上臂围时，固定同一侧和测量位置，保持手臂放松。',
  thigh: '比较大腿围时，固定同一侧和测量位置。',
  calf: '比较小腿围时，固定同一侧，测量最粗处。',
  neck: '比较颈围时，保持头部平视，在同一位置测量。',
}

const fatBands = [
  { max: 39, group: '18–39', female: [21, 33, 39], male: [8, 20, 25] },
  { max: 59, group: '40–59', female: [23, 34, 40], male: [11, 22, 28] },
  { max: 80, group: '60–80', female: [24, 36, 42], male: [13, 25, 30] },
]

export function bodyInsight(metric: Reading, records: BodyRecord[], profile?: BodyProfile | null) {
  const insight = interpret(metric, records, profile)
  if (metric === 'waistHeight' || metric === 'waistHip') return { ...insight, change: '', gap: '' }
  const [latest, previous] = records.filter(row => row.metric === metric && row.field === 'current')
  const value = latest?.value
  const target = supportsTarget(metric) ? records.find(row => row.metric === metric && row.field === 'target')?.value : null
  const unit = metric === 'bodyFat' ? ' 个百分点' : ' ' + bodyMetrics[metric][1]
  const difference = (a: number, b: number) => Number(Math.abs(a - b).toPrecision(12)) + unit
  const change = value == null || previous?.value == null ? '' : value === previous.value ? '与上次持平'
    : '比上次' + (value > previous.value ? '增加 ' : '减少 ') + difference(value, previous.value)
  const gap = value == null || target == null ? '' : value === target ? '已达到目标值'
    : (value > target ? '高于目标 ' : '低于目标 ') + difference(value, target)
  return { ...insight, change, gap }
}

function interpret(metric: Reading, records: BodyRecord[], profile?: BodyProfile | null): Insight {
  const current = (key: Metric) => records.find(row => row.field === 'current' && row.metric === key)?.value
  const weight = current('weight')
  const height = current('height')
  const waist = current('waist')
  const hips = current('hips')
  const bmi = weight && height ? weight * 10000 / (height * height) : null
  const sex = profile?.sex
  const sexLabel = sex === 'female' ? '女性' : '男性'
  const ageAt = (key: Metric) => {
    const row = records.find(item => item.metric === key && item.field === 'current')
    return row ? ageOn(profile?.birthDate, new Date(row.at)) : null
  }
  const missingAge = '请在身体档案中核对出生日期，以确定记录时的年龄。'

  if (metric === 'bodyFat') {
    const fat = current(metric)
    if (fat == null) return { message: tips.bodyFat }
    const age = ageAt(metric)
    if (age == null) return { message: missingAge }
    const band = fatBands.find(item => age <= item.max)
    if (age < 18 || !band) return { message: '当前仅提供 18–80 岁的体脂率参考。' + tips.bodyFat }
    if (!sex || sex === 'unset') return { message: '在身体档案中选择生理性别后，可查看同年龄段的体脂率参考。' }
    const [low, high, veryHigh] = band[sex]
    const result = fat < low ? '偏低' : fat < high ? '在参考范围内' : fat < veryHigh ? '偏高' : '很高'
    return {
      message: `记录时 ${age} 岁，体脂率${result}。${band.group} 岁${sexLabel}参考范围为 ${low}% 至不足 ${high}%。这是设备参考值，测量方法不同可能有偏差。`,
      source: sources.bodyFat,
    }
  }

  if (metric === 'weight' || metric === 'height') {
    if (!bmi) return { message: '补全体重和身高后，可查看成人 BMI 分级。' }
    const age = ageAt('weight')
    const prefix = 'BMI ' + formatReading(bmi, 1, [18.5, 25, 30]) + ' kg/m²。'
    if (age == null || age < 20) return { message: prefix + (age == null ? missingAge : '记录时未满 20 岁，不套用成人通用分级。') }
    const band = bmi < 18.5 ? '体重偏低' : bmi < 25 ? '正常体重' : bmi < 30 ? '超重' : '肥胖'
    return {
      message: prefix + '按 WHO 通用标准属于' + band + '范围。正常范围为 18.5 至不足 25，BMI 无法区分肌肉和脂肪。',
      source: sources.bmi,
    }
  }

  if (metric === 'waist' || metric === 'waistHeight') {
    if (!waist || !height) return { message: '补全腰围和身高后，可查看腰高比。' }
    const ratio = waist / height
    const prefix = '腰高比 ' + formatRatio(waist, height, 'height') + '。'
    const age = ageAt('waist')
    if (age == null || age < 18) return { message: prefix + (age == null ? missingAge : '记录时未满 18 岁，不套用成人分级。') }
    const band = !bmi ? '补充体重后才能核对 BMI 是否适用。'
      : bmi >= 35 ? 'BMI ≥ 35，超出该指南的腰高比分级适用范围。'
      : ratio < 0.4 ? '低于该指南列出的分级范围，不作风险判断。'
      : ratio < 0.5 ? '处于 0.4 至不足 0.5 的区间，未提示腹部脂肪相关风险升高。'
      : ratio < 0.6 ? '达到 0.5，提示腹部脂肪相关健康风险升高。'
      : '达到 0.6，提示腹部脂肪相关健康风险进一步升高。'
    return { message: prefix + band, source: sources.waistHeight }
  }

  if (metric === 'hips' || metric === 'waistHip') {
    if (!waist || !hips) return { message: '补全腰围和臀围后，可查看腰臀比。' }
    const ratio = waist / hips
    const prefix = '腰臀比 ' + formatRatio(waist, hips, 'hips') + '。'
    const age = ageAt('waist')
    if (age == null || age < 18) return { message: prefix + (age == null ? missingAge : '记录时未满 18 岁，不套用成人分级。') }
    if (sex && sex !== 'unset') {
      const limit = sex === 'female' ? 0.85 : 0.9
      return { message: prefix + (ratio >= limit ? '已达到' : '低于') + sexLabel + '代谢风险升高参考线 ' + limit.toFixed(2) + '。', source: sources.waistHip }
    }
    const band = ratio < 0.85 ? '低于两条参考线' : ratio < 0.9 ? '达到女性参考线，低于男性参考线' : '达到男女两条参考线'
    return {
      message: '腰臀比 ' + formatRatio(waist, hips, 'hips') + '，' + band + '。代谢风险升高的参考线为女性 0.85、男性 0.90。',
      source: sources.waistHip,
    }
  }

  return { message: tips[metric] }
}
