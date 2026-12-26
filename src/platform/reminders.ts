import { LocalNotifications } from '@capacitor/local-notifications'
import type { Reminder } from '../shared/notifications'
import type { PomodoroState } from '../shared/types'

export const pomodoroNotificationId = 2000000001
let notifications: Promise<unknown> = Promise.resolve()

export function syncAndroidPomodoro(timer: Pick<PomodoroState, 'running' | 'endsAt' | 'mode'>) {
  const next = notifications.then(async () => {
    // Do not cancel a due alarm while Android is still waking the device.
    if (timer.running && timer.endsAt && Date.parse(timer.endsAt) <= Date.now()) return
    const pending = await LocalNotifications.getPending()
    const alarm = pending.notifications.find(item => item.id === pomodoroNotificationId)
    if (alarm && (!alarm.schedule?.at || new Date(alarm.schedule.at).getTime() > Date.now())) {
      await LocalNotifications.cancel({ notifications: [{ id: pomodoroNotificationId }] })
    }
    if (!timer.running || !timer.endsAt || Date.parse(timer.endsAt) <= Date.now()) return
    let permissions = await LocalNotifications.checkPermissions()
    if (permissions.display === 'prompt') permissions = await LocalNotifications.requestPermissions()
    if (permissions.display !== 'granted') return
    await LocalNotifications.schedule({ notifications: [{
      id: pomodoroNotificationId, title: '丝月工坊 · 番茄钟',
      body: timer.mode === 'focus' ? '专注结束，休息一下吧。' : '休息结束，开始下一段专注。',
      schedule: { at: new Date(timer.endsAt), allowWhileIdle: true },
    }] })
  })
  notifications = next.catch(() => undefined)
  return next
}

// Reserve one non-overlapping range per producer. Keep the native alarms
// intact on refresh, including while Android is deferring an idle alarm.
export function syncAndroidPlan(source: string, base: number, jobs: Reminder[], sent: (key: string, at: number) => void) {
  const next = notifications.then(async () => {
    const storage = 'sylunae:alarms:' + source
    type Registration = { key: string; at: number; scheduled: number; id: number; signature: number }
    const previous: Registration[] = JSON.parse(localStorage.getItem(storage) ?? '[]')
    const { notifications: pending } = await LocalNotifications.getPending()
    const ids = new Set(pending.map(item => item.id).filter(id => id >= base && id < base + 10000))
    const now = Date.now()
    const keep: Registration[] = []
    const add: Array<{ job: Reminder; record: Registration }> = []
    let id = base
    if (jobs.length) {
      let permission = await LocalNotifications.checkPermissions()
      if (permission.display === 'prompt') permission = await LocalNotifications.requestPermissions()
      if (permission.display !== 'granted' || !(await LocalNotifications.areEnabled()).value) jobs = []
    }
    // Reconcile elapsed alarms before replacing future ones. A catch-up can
    // shift the next interval, so wait for its persisted delivery first.
    const elapsed = previous.filter(old => old.scheduled <= now && !ids.has(old.id) &&
      jobs.some(job => job.key === old.key && job.at <= now))
    if (elapsed.length) {
      for (const old of elapsed) sent(old.key, old.scheduled)
      return
    }
    for (const job of jobs.slice(0, 400)) {
      const old = previous.find(item => item.key === job.key)
      const signature = Array.from(job.title + job.body).reduce((sum, c) => Math.imul(sum, 31) + c.charCodeAt(0) | 0, 0)
      if (old && ids.has(old.id) && old.at === job.at && old.signature === signature) {
        keep.push(old)
      } else {
        while (ids.has(id) || previous.some(item => item.id === id)) id++
        add.push({ job, record: { key: job.key, id: id++, at: job.at, scheduled: Math.max(job.at, now), signature } })
      }
    }
    const obsolete = [...ids].filter(id => !keep.some(item => item.id === id))
    if (obsolete.length) await LocalNotifications.cancel({ notifications: obsolete.map(id => ({ id })) })
    if (add.length) {
      await LocalNotifications.schedule({ notifications: add.map(({ job, record }) => ({
        id: record.id, title: job.title, body: job.body,
        schedule: { at: new Date(Math.max(job.at, Date.now() + 1000)), allowWhileIdle: true },
      })) })
    }
    const saved = JSON.stringify([...keep, ...add.map(item => item.record)])
    if (saved !== JSON.stringify(previous)) localStorage.setItem(storage, saved)
  })
  notifications = next.catch(() => undefined)
  return next
}
