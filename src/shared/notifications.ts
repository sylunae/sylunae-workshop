export interface Reminder {
  key: string
  title: string
  body: string
  at: number
  expires: number
}

export interface DesktopPreferences {
  login: boolean
  hidden: boolean
  tray: boolean
  paused: boolean
  canLogin: boolean
  canTray: boolean
}

export type ReminderEvent =
  | { type: 'preferences'; value: DesktopPreferences }
  | { type: 'sent'; source: string; key: string; at: number }
  | { type: 'refresh' }

export interface DesktopReminders {
  configure(patch?: Partial<Pick<DesktopPreferences, 'login' | 'hidden' | 'tray' | 'paused'>>): Promise<DesktopPreferences>
  replace(source: string, jobs: Reminder[]): void
  subscribe(listener: (message: ReminderEvent) => void): () => void
  test(): Promise<boolean>
}

export const grace = 90_000

export function validReminder(job: Reminder) {
  return job && typeof job.key === 'string' && job.key.length <= 1024 &&
    typeof job.title === 'string' && job.title.length <= 128 &&
    typeof job.body === 'string' && job.body.length <= 1000 &&
    Number.isSafeInteger(job.at) && Number.isSafeInteger(job.expires) && job.expires > job.at
}

// Each producer replaces only its own jobs. A refresh during delivery must
// neither duplicate an in-flight request nor acknowledge a cancelled one.
export class ReminderQueue {
  private sources = new Map<string, Map<string, Reminder>>()
  private pending = new Set<string>()
  private sent = new Map<string, number>()
  private retry = new Map<string, number>()

  constructor(private show: (job: Reminder) => Promise<boolean>, private emit: (event: ReminderEvent) => void) {}

  replace(source: string, jobs: Reminder[]) {
    this.sources.set(source, new Map(jobs.filter(validReminder).map(job => [job.key, job])))
  }

  tick(now = Date.now()) {
    for (const [id, until] of this.sent) if (now >= until) this.sent.delete(id)
    for (const [id, until] of this.retry) if (now >= until) this.retry.delete(id)
    let next = now + 60_000
    for (const [source, jobs] of this.sources) for (const [key, job] of jobs) {
      const id = JSON.stringify([source, key])
      if (job.expires <= now || this.pending.has(id) || this.sent.has(id)) continue
      const at = Math.max(job.at, this.retry.get(id) ?? 0)
      if (at > now) { next = Math.min(next, at); continue }
      this.pending.add(id)
      void this.show(job).catch(() => false).then(ok => {
        this.pending.delete(id)
        if (!ok) { this.retry.set(id, Date.now() + 30_000); return }
        if (!this.sources.get(source)?.has(key)) return
        this.sent.set(id, job.expires)
        this.emit({ type: 'sent', source, key, at: Date.now() })
      })
      next = Math.min(next, now + 31_000)
    }
    return next - now
  }
}
