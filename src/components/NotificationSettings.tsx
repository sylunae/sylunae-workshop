import { useEffect, useState } from 'react'
import { Bell, Monitor } from 'lucide-react'
import { LocalNotifications } from '@capacitor/local-notifications'
import { useAppStore } from '../app/AppStore'
import type { DesktopPreferences } from '../shared/notifications'
import { externalNotificationStatus } from './BirthdayNotifications'
import { BirthdaySettingsDialog } from './BirthdayTool'
import { Button } from './ui/button'
import { Switch } from './ui/switch'

function Toggle({ title, hint, checked, disabled, change }: {
  title: string; hint?: string; checked: boolean; disabled?: boolean; change: (checked: boolean) => void
}) {
  return <label className="privacy-mode-control">
    <span><strong>{title}</strong>{hint && <small>{hint}</small>}</span>
    <Switch aria-label={title} checked={checked} disabled={disabled} onCheckedChange={change} />
  </label>
}

export function NotificationSettings() {
  const { snapshot, update } = useAppStore()
  const desktop = window.sylunae?.system.reminders
  const android = window.sylunae?.platform === 'android'
  const [device, setDevice] = useState<DesktopPreferences>()
  const [message, setMessage] = useState('')
  const [editing, setEditing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [permission, setPermission] = useState(() => externalNotificationStatus('测试系统通知'))
  useEffect(() => {
    const refresh = () => {
      if (desktop) void desktop.configure().then(setDevice).catch(() => setMessage('无法读取启动设置。'))
      else if (android) void Promise.all([LocalNotifications.areEnabled(), LocalNotifications.checkExactNotificationSetting()])
        .then(([allowed, exact]) => setPermission(!allowed.value ? '请在 Android 设置中允许通知。' :
          exact.exact_alarm === 'granted' ? 'Android 已允许通知和精确闹钟。' : '未允许精确闹钟，Android 可能延迟提醒。'))
        .catch(() => setPermission(externalNotificationStatus()))
      else setPermission(externalNotificationStatus('测试系统通知'))
    }
    refresh()
    window.addEventListener('focus', refresh)
    const off = desktop?.subscribe(event => { if (event.type === 'preferences') setDevice(event.value) })
    return () => { off?.(); window.removeEventListener('focus', refresh) }
  }, [desktop, android])
  if (!snapshot) return null
  const { settings, birthdays } = snapshot
  const enabled = settings.systemNotifications !== false
  const change = (key: 'systemNotifications' | 'pomodoroNotifications' | 'catchUpNotifications') => (value: boolean) => {
    update(current => ({ ...current, settings: { ...current.settings, [key]: value, updatedAt: new Date().toISOString() } }))
  }
  const configure = (key: 'login' | 'tray' | 'hidden' | 'paused') => async (value: boolean) => {
    if (!desktop) return
    try {
      const result = await desktop.configure({ [key]: value })
      setDevice(result)
      setMessage(result[key] === value ? '' : '请在 Windows 的「启动应用」中检查丝月工坊。')
    } catch { setMessage('无法保存本机设置，请重试。') }
  }
  async function test() {
    setTesting(true)
    try {
      let ok = false
      if (desktop) ok = await desktop.test()
      else if (android) {
        if ((await LocalNotifications.requestPermissions()).display === 'granted') {
          await LocalNotifications.schedule({ notifications: [{ id: 2000000002, title: '丝月工坊', body: '测试通知已送达。', isExactNotification: false }] })
          ok = true
        }
      } else if (window.isSecureContext && 'Notification' in window && await Notification.requestPermission() === 'granted') {
        new Notification('丝月工坊', { body: '测试通知已送达。' })
        ok = true
      }
      setPermission(externalNotificationStatus())
      setMessage(ok ? '已发送测试通知。若没有横幅，请检查通知中心和勿扰模式。' : '发送失败，请检查通知权限。')
    } catch { setMessage('发送失败，请检查系统通知设置。') }
    finally { setTesting(false) }
  }
  return <>
    {device?.canTray && <section className="settings-pane notification-pane">
      <div className="settings-title"><span><Monitor /></span><div><h3>启动与后台运行</h3><p>仅此电脑生效。可从托盘菜单彻底退出。</p></div></div>
      <Toggle title="登录 Windows 时自动启动" checked={device.login} disabled={!device.canLogin} hint={!device.canLogin ? '安装正式版后可用' : undefined} change={configure('login')} />
      <Toggle title="自动启动时隐藏主窗口" checked={device.hidden} disabled={!device.login} change={configure('hidden')} />
      <Toggle title="关闭窗口时最小化到托盘" checked={device.tray} change={configure('tray')} />
      <Toggle title="暂停通知" hint="暂停期间仍会计时，恢复后按补发设置处理。" checked={device.paused} change={configure('paused')} />
    </section>}
    <section className="settings-pane notification-pane">
      <div className="settings-title"><span><Bell /></span><div><h3>通知</h3><p>{permission}</p></div></div>
      <Toggle title="允许系统通知" hint={desktop ? '彻底退出后停止发送。' : android ? '定时提醒由 Android 系统发送。' : '请保持网页打开。'} checked={enabled} change={change('systemNotifications')} />
      <Toggle title="番茄钟系统通知" hint="结束铃声可在「专注」中单独设置。" checked={settings.pomodoroNotifications !== false} disabled={!enabled} change={change('pomodoroNotifications')} />
      <Toggle title="生日提醒" hint={birthdays.settings.enabled && !birthdays.settings.toast && !(enabled && birthdays.settings.external) ? '当前没有可用的提醒方式。' : undefined} checked={birthdays.settings.enabled} change={value => update(current => ({ ...current, birthdays: { ...current.birthdays, settings: { ...current.birthdays.settings, enabled: value } } }))} />
      <Toggle title="补发错过的提醒" hint="生日最晚补发到当天结束，番茄钟保留一小时。关闭后仅保留 90 秒宽限。" checked={settings.catchUpNotifications !== false} change={change('catchUpNotifications')} />
      <div className="settings-actions">
        <Button variant="outline" onClick={() => setEditing(true)}>生日通知设置</Button>
        <Button variant="outline" disabled={testing || device?.paused || !enabled} onClick={test}>{testing ? '发送中…' : '测试系统通知'}</Button>
      </div>
      {message && <small className="settings-note" role="status">{message}</small>}
    </section>
    {editing && <BirthdaySettingsDialog settings={birthdays.settings} onClose={() => setEditing(false)} onSave={value => {
      update(current => ({ ...current, birthdays: { ...current.birthdays, settings: value } }))
      setEditing(false)
    }} />}
  </>
}
