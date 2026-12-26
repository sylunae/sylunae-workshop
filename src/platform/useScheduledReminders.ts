import { useEffect, useRef } from 'react'
import type { Reminder } from '../shared/notifications'
import { syncAndroidPlan } from './reminders'

export interface ReminderChannel<Job extends Reminder> {
  source: string
  androidBase: number
  external: boolean
  plan(now: Date, ahead: boolean): Job[]
  delivered(job: Job, at: number): void
  toast?: (job: Job) => void
  send?: (job: Job) => Promise<boolean>
}

async function browserNotification(job: Reminder) {
  if (!window.isSecureContext || !('Notification' in window) || Notification.permission !== 'granted') return false
  try { new Notification(job.title, { body: job.body }); return true }
  catch { return false }
}

// Mount once per source at app level. Memoize the channel by the data
// that changes its schedule, never by the entire application snapshot.
export function useScheduledReminders<Job extends Reminder>(channel: ReminderChannel<Job> | null) {
  const claimed = useRef(new Set<string>())
  const shown = useRef(new Set<string>())
  useEffect(() => {
    if (!channel) return
    const desktop = window.sylunae?.system.reminders
    const android = window.sylunae?.platform === 'android'
    const external = channel.external
    let active = true
    let paused = Boolean(desktop)
    let plan: Job[] = []
    let lastSync: string | undefined
    let nextSync = 0
    const toast = (job: Job) => {
      if (!channel.toast || document.hidden || shown.current.has(job.key)) return
      shown.current.add(job.key)
      channel.toast(job)
    }
    const record = (job: Job, at: number) => {
      if (!active) return
      if (at >= job.at && at < job.expires) toast(job)
      channel.delivered(job, at)
    }
    const sent = (key: string, at: number) => {
      const job = plan.find(item => item.key === key)
      if (job) record(job, at)
    }
    const tick = () => {
      if (!active) return
      const now = new Date()
      plan = channel.plan(now, android && external)
        .filter(job => job.expires > +now)
        .sort((a, b) => a.at - b.at)
      const live = new Set(plan.map(job => job.key))
      for (const key of shown.current) if (!live.has(key)) shown.current.delete(key)
      const signature = JSON.stringify(plan.map(job => [job.key, job.at, job.expires, job.title, job.body]))
      if (desktop && signature !== lastSync) {
        desktop.replace(channel.source, external ? plan : [])
        lastSync = signature
      }
      if (paused) return
      if (android && (signature !== lastSync || +now >= nextSync)) {
        lastSync = signature
        nextSync = external && plan.length ? Math.min(plan[0].at, +now + 3600000) : Infinity
        void syncAndroidPlan(channel.source, channel.androidBase, external ? plan : [], sent).catch(error => {
          nextSync = 0
          console.warn('通知排程失败', error)
        })
      }
      for (const job of plan) {
        if (job.at > +now || claimed.current.has(job.key)) continue
        toast(job)
        if (!external) {
          if (channel.toast && !document.hidden) record(job, +now)
        } else if (!desktop && !android) {
          claimed.current.add(job.key)
          void (channel.send ?? browserNotification)(job).catch(() => false).then(ok => {
            claimed.current.delete(job.key)
            if (ok) record(job, Date.now())
          })
        }
      }
    }
    const unsubscribe = desktop?.subscribe(event => {
      if (event.type === 'sent') {
        if (event.source === channel.source) sent(event.key, event.at)
      } else {
        if (event.type === 'preferences') paused = event.value.paused
        tick()
      }
    })
    if (desktop) void desktop.configure().then(value => { paused = value.paused; tick() }).catch(console.warn)
    tick()
    const refresh = () => { nextSync = 0; tick() }
    const timer = window.setInterval(tick, 30000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      unsubscribe?.()
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [channel])
}
