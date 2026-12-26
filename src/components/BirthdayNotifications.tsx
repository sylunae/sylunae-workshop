import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Toast } from 'radix-ui'
import { Cake, X } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import { birthdayPlan, type BirthdayJob } from '../birthdays/reminders'
import { useScheduledReminders, type ReminderChannel } from '../platform/useScheduledReminders'
import { Button } from './ui/button'

export function externalNotificationStatus(action = '允许系统通知'): string {
  if (window.sylunae?.platform === 'android') return 'Android 使用系统通知，请在系统设置中允许丝月工坊发送通知。'
  if (window.sylunae) return '桌面端使用系统通知，请在系统设置中允许丝月工坊发送通知。'
  if (!window.isSecureContext || !('Notification' in window)) return '当前环境不支持系统通知；App 内提醒仍可使用。网页请使用 HTTPS 或 localhost。'
  if (Notification.permission === 'denied') return '系统通知已被浏览器阻止，请在网站权限中手动允许。'
  return Notification.permission === 'granted' ? '已允许浏览器系统通知。' : `点击「${action}」授权浏览器发送提醒。`
}

export async function sendBirthdayNotification(body: string): Promise<boolean> {
  try {
    if (window.sylunae) return await window.sylunae.system.notifyBirthday(body)
    if (!window.isSecureContext || !('Notification' in window) || Notification.permission !== 'granted') return false
    new Notification('丝月工坊 · 生日提醒', { body })
    return true
  } catch { return false }
}

const BirthdayToastContext = createContext<(body: string) => void>(() => undefined)
export const useBirthdayToast = () => useContext(BirthdayToastContext)

export function BirthdayNotifications({ children }: { children: ReactNode }) {
  const { snapshot, update } = useAppStore()
  const [messages, setMessages] = useState<Array<{ id: number; body: string }>>([])
  const sequence = useRef(0)
  const showToast = useCallback((body: string) => {
    const id = ++sequence.current
    setMessages((current) => [...current, { id, body }])
  }, [])

  const state = snapshot?.birthdays
  const enabled = snapshot?.settings.systemNotifications !== false
  const catchUp = snapshot?.settings.catchUpNotifications !== false
  const channel = useMemo<ReminderChannel<BirthdayJob> | null>(() => {
    if (!state) return null
    return {
      source: 'birthday',
      androidBase: 1900000000,
      external: enabled && state.settings.external,
      plan: (now, ahead) => birthdayPlan(state, now, catchUp, ahead),
      toast: state.settings.toast ? job => showToast(job.body) : undefined,
      send: job => sendBirthdayNotification(job.body),
      delivered: (job, at) => update(current => {
        const { birthdays } = current
        const prior = birthdays.deliveries[job.personId]
        if (prior?.occurrence === job.occurrence && prior.count >= job.count) return current
        if (birthdays.people !== state.people || birthdays.settings !== state.settings) return current
        const entry = { occurrence: job.occurrence, count: job.count, lastSentAt: new Date(at).toISOString() }
        return { ...current, birthdays: { ...birthdays, deliveries: { ...birthdays.deliveries, [job.personId]: entry } } }
      }),
    }
  }, [state, enabled, catchUp, update, showToast])
  useScheduledReminders(channel)

  return <BirthdayToastContext.Provider value={showToast}>
    <Toast.Provider duration={10000} swipeDirection="right" label="生日通知">
      {children}
      {messages.map((message) => <Toast.Root key={message.id} className="birthday-toast" onOpenChange={(open) => { if (!open) setMessages((current) => current.filter((item) => item.id !== message.id)) }}>
        <Cake size={22} />
        <div><Toast.Title className="birthday-toast-title">生日提醒</Toast.Title><Toast.Description className="user-content">{message.body}</Toast.Description></div>
        <Toast.Close asChild><Button variant="ghost" size="icon" aria-label="关闭生日提醒"><X size={16} /></Button></Toast.Close>
      </Toast.Root>)}
      <Toast.Viewport className="birthday-toast-viewport" />
    </Toast.Provider>
  </BirthdayToastContext.Provider>
}
