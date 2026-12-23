import { z } from 'zod'
import { addDays, differenceInCalendarDays, format, getDay, parseISO } from 'date-fns'

export const stages = ['第一次实践', '基础妆容', '整体风格', '稳定复现', '总结与调整']
const focuses = [
  '盘点用品，记录当前状态', '对比两种眉形', '试三种发型，调整刘海与鬓角', '试底妆，对比脸颈色差',
  '练习眼尾与唇色', '用现有搭配试装', '选出最想改善的三处',
  '确定眉峰与眉尾', '练习薄涂与局部遮瑕', '独立画眉，对比左右', '对比两种眼妆',
  '组合眉眼、腮红与唇妆', '组合妆发与服装', '记下最顺手的上妆顺序',
  '选定日常发型', '整理假发，调整发际线', '对比两套搭配的腰线', '录下走路、坐下与转头',
  '尝试三种表情和眼神', '试拍喜欢的风格', '选定最喜欢的风格',
  '独立完成基础妆', '复现发型与脸周层次', '确定整套穿搭', '练习三个拍照姿势',
  '对比机位与光线', '拍一组定妆照', '录一段 15 秒动态视频',
  '对比前后变化，更新技能', '选出下个月优先练习的三项',
]
const weekly = ['复盘与日常维护', '眉形与对称度', '底妆与遮瑕', '刘海与脸周层次', '眼影、眼线与睫毛', '姿态与表情录像', '复现妆发与穿搭']
export const skills = [
  ['眉妆', '确定眉形', '左右协调', '稳定复现', '调整眉峰与浓度'],
  ['底妆', '均匀上妆', '局部校色', '自然服帖', '适应不同光线'],
  ['眼妆', '完成眼线', '双眼协调', '稳定复现', '设计角色眼妆'],
  ['发型', '整理刘海', '确定脸周层次', '稳定复现', '切换多种风格'],
  ['穿搭', '完成搭配', '调整腰线与比例', '形成个人风格', '独立设计造型'],
  ['表现力', '掌握三个姿势', '动作自然', '镜头前放松', '演绎角色'],
]
export const habits = ['清洁与护理', '整理眉发', '肩颈与站姿', '表情与手势']
export const dateKey = (date: Date) => format(date, 'yyyy-MM-dd')
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => !isNaN(+parseISO(value)))
const entrySchema = z.object({
  focus: z.string().trim().min(1),
  done: z.array(z.string()),
  note: z.string(),
})
export const nzPlanSchema = z.object({
  start: dateSchema,
  entries: z.record(dateSchema, entrySchema),
  levels: z.record(z.string(), z.number().int().min(0).max(5)),
})
export type NzPlan = z.infer<typeof nzPlanSchema>
export type Entry = z.infer<typeof entrySchema>
export const newPlan = (start: string): NzPlan => ({ start, entries: {}, levels: {} })
export const dayNumber = (start: string, date: string) => differenceInCalendarDays(parseISO(date), parseISO(start)) + 1
export const dayAt = (start: string, index: number) => dateKey(addDays(parseISO(start), index))

export function dayInfo(plan: NzPlan, date: string) {
  const n = dayNumber(plan.start, date)
  const weekday = getDay(parseISO(date))
  const full = n > 30 ? weekday === 6 : [6, 13, 20, 27].includes(n)
  const focus = focuses[n - 1] ?? weekly[weekday]
  const entry = plan.entries[date] ?? { focus, done: [], note: '' }
  return { n, entry, full, stage: n > 30 ? '每周专项' : stages[Math.floor((n - 1) / 7)] }
}

export function progress(plan: NzPlan, today: string) {
  const days = Object.keys(plan.entries).filter(key => key <= today && plan.entries[key].done.length)
  const active = new Set(days)
  let streak = 0
  const end = active.has(today) ? today : dayAt(today, -1)
  while (active.has(dayAt(end, -streak))) streak++
  const practiced = days.filter(key => plan.entries[key].done.includes('look'))
  const threshold = dayAt(today, -29)
  return { days: days.length, streak, looks: practiced.filter(key => key >= threshold).length }
}
