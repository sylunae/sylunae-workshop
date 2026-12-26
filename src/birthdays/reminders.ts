import { grace, type Reminder } from '../shared/notifications'
import type { BirthdayPerson, BirthdaySettings, BirthdayState } from '../shared/types'

export const defaultBirthdaySettings: BirthdaySettings = {
  enabled: true, daysBefore: 7, time: '09:00', repeatCount: 2,
  intervalHours: 168, external: true, toast: true,
}

export function validBirthdayDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return year >= 100 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

export function normalizeBirthdays(value?: Partial<BirthdayState>): BirthdayState {
  const settings = value?.settings
  const bounded = (number: unknown, fallback: number, min: number, max: number) => typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max ? number : fallback
  return {
    people: Array.isArray(value?.people) ? value.people.filter((person) => person && typeof person.id === 'string' && typeof person.name === 'string' && person.name.trim() && validBirthdayDate(person.date)).map((person) => ({ ...person, enabled: person.enabled !== false })) : [],
    settings: {
      enabled: settings?.enabled !== false,
      daysBefore: bounded(settings?.daysBefore, 7, 0, 365),
      time: typeof settings?.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.time) ? settings.time : '09:00',
      repeatCount: bounded(settings?.repeatCount, 2, 1, 20),
      intervalHours: bounded(settings?.intervalHours, 168, 1, 8760),
      external: settings?.external ?? defaultBirthdaySettings.external, toast: settings?.toast !== false,
    },
    deliveries: Object.fromEntries(Object.entries(value?.deliveries ?? {}).filter(([id, record]) => typeof id === 'string' && record && /^\d{4}-\d{2}-\d{2}$/.test(record.occurrence) && Number.isInteger(record.count) && record.count >= 0 && Number.isFinite(Date.parse(record.lastSentAt)))),
  }
}

function inYear(person: BirthdayPerson, year: number): Date {
  const [, month, day] = person.date.split('-').map(Number)
  // February 29 is observed on February 28 in non-leap years.
  return new Date(year, month - 1, Math.min(day, new Date(year, month, 0).getDate()))
}

export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function nextBirthday(person: BirthdayPerson, now = new Date()): Date {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const date = inYear(person, today.getFullYear())
  return date < today ? inYear(person, today.getFullYear() + 1) : date
}

export function daysUntil(date: Date, now = new Date()): number {
  return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000)
}

export interface BirthdayJob extends Reminder {
  personId: string
  occurrence: string
  count: number
}

// Only plan the current occurrence. After a missed interval, send one
// catch-up and space subsequent repeats from the actual delivery.
export function birthdayPlan(state: BirthdayState, now: Date, catchUp: boolean, ahead = false): BirthdayJob[] {
  const { settings, deliveries } = state
  if (!settings.enabled || (!settings.external && !settings.toast)) return []
  const jobs: BirthdayJob[] = []
  for (const person of state.people) {
    if (!person.enabled) continue
    const date = nextBirthday(person, now)
    const occurrence = localDateKey(date)
    const previous = deliveries[person.id]
    const sent = previous?.occurrence === occurrence ? previous : undefined
    const end = new Date(date)
    end.setDate(end.getDate() + 1)
    const start = new Date(date)
    start.setDate(start.getDate() - settings.daysBefore)
    const [h, m] = settings.time.split(':').map(Number)
    start.setHours(h, m, 0, 0)
    const interval = settings.intervalHours * 3600000
    let at = Math.max(+start, sent ? Date.parse(sent.lastSentAt) + interval : 0)
    for (let count = (sent?.count ?? 0) + 1; count <= settings.repeatCount && at < +end; count++) {
      const expires = catchUp ? +end : Math.min(+end, at + grace)
      if (expires > +now) {
        jobs.push({
          key: JSON.stringify([person.id, occurrence, count]), personId: person.id, occurrence, count,
          at, expires, title: '丝月工坊 · 生日提醒',
          body: (person.name.slice(0, 900) + ' 的生日是 ' + (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日，记得送上祝福。'),
        })
        if (!ahead) break
        at = Math.max(+now, at)
      }
      at += interval
    }
  }
  return jobs.sort((a, b) => a.at - b.at)
}

export function dueBirthdayReminders(state: BirthdayState, now = new Date()) {
  const people = new Map(state.people.map(person => [person.id, person]))
  return birthdayPlan(state, now, true).filter(job => job.at <= +now).map(job => {
    const person = people.get(job.personId)!
    const birthday = nextBirthday(person, now)
    const remaining = daysUntil(birthday, now)
    return {
      person, occurrence: job.occurrence, count: job.count,
      body: remaining === 0 ? `今天是 ${person.name} 的生日，生日快乐！` : `${person.name} 的生日还有 ${remaining} 天（${birthday.getMonth() + 1}月${birthday.getDate()}日）。`,
    }
  })
}
