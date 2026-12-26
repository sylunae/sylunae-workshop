import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, powerMonitor, Tray } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ReminderQueue, type DesktopPreferences, type ReminderEvent } from '../../src/shared/notifications'

const windows = process.platform === 'win32'
const login = { path: process.execPath, args: ['--workshop-login'] }
let tray: Tray | undefined
let prefs: DesktopPreferences = { login: false, hidden: true, tray: true, paused: false, canLogin: false, canTray: false }
let hidden = false
let owner: BrowserWindow
let exiting = false

export function reveal() {
  if (exiting || !owner || owner.isDestroyed()) return
  hidden = false
  if (owner.isMinimized()) owner.restore()
  owner.show()
  owner.focus()
}

export function themeReady(window: BrowserWindow | null) {
  if (!exiting && window && (!hidden || window !== owner)) window.show()
}

export function minimizeToTray(window: BrowserWindow) {
  if (!tray || !prefs.tray || exiting || window !== owner) return false
  hidden = true
  window.hide()
  return true
}

export async function notify(title: string, body: string) {
  if (prefs.paused || !Notification.isSupported() || typeof body !== 'string' || body.length > 1000) return false
  return new Promise<boolean>((resolve) => {
    const notification = new Notification({ title, body, silent: true })
    const timeout = setTimeout(() => resolve(false), 15000)
    const finish = (ok: boolean) => { clearTimeout(timeout); resolve(ok) }
    notification.once('show', () => finish(true))
    notification.once('failed', () => finish(false))
    notification.on('click', reveal)
    notification.show()
  })
}

export function registerReminders(window: BrowserWindow) {
  const registered = Boolean(owner)
  owner = window
  window.once('closed', () => { if (exiting) app.quit() })
  if (registered) return
  const path = join(app.getPath('userData'), 'desktop-reminders.json')
  try {
    if (existsSync(path)) {
      const saved = JSON.parse(readFileSync(path, 'utf8'))
      prefs.hidden = saved.hidden !== false
      prefs.tray = saved.tray !== false
      prefs.paused = saved.paused === true
    }
  } catch (error) { console.warn('无法读取通知设置', error) }

  const emit = (message: ReminderEvent) => {
    if (!owner.isDestroyed() && !owner.webContents.isDestroyed()) owner.webContents.send('reminders:event', message)
  }
  const queue = new ReminderQueue(job => notify(job.title, job.body), emit)
  let timer: NodeJS.Timeout | undefined
  function run() {
    clearTimeout(timer)
    if (!prefs.paused && !owner.isDestroyed()) timer = setTimeout(run, queue.tick())
  }
  function menu() {
    tray?.setContextMenu(Menu.buildFromTemplate([
      { label: '打开丝月工坊', click: reveal },
      { label: prefs.paused ? '恢复通知' : '暂停通知', click: () => {
        try { configure({ paused: !prefs.paused }) } catch (error) { console.warn(error); reveal() }
      } },
      { type: 'separator' },
      { label: '彻底退出', click: () => { exiting = true; owner.close() } },
    ]))
  }
  function configure(patch?: Partial<DesktopPreferences>) {
    if (patch) {
      const next = { ...prefs }
      for (const key of ['hidden', 'tray', 'paused'] as const) {
        if (typeof patch[key] === 'boolean') next[key] = patch[key]
      }
      if (prefs.canLogin && typeof patch.login === 'boolean') {
        app.setLoginItemSettings({ ...login, openAtLogin: patch.login })
      }
      writeFileSync(path + '.tmp', JSON.stringify({ tray: next.tray, hidden: next.hidden, paused: next.paused }))
      renameSync(path + '.tmp', path)
      prefs = next
      if (!prefs.tray && hidden) reveal()
      menu()
    }
    if (prefs.canLogin) {
      const status = app.getLoginItemSettings(login)
      prefs.login = status.openAtLogin && status.executableWillLaunchAtLogin
    }
    if (patch) { emit({ type: 'preferences', value: prefs }); run() }
    return prefs
  }

  if (windows) {
    try {
      const icon = nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png'))
      if (icon.isEmpty()) throw new Error('找不到托盘图标')
      tray = new Tray(icon.resize({ width: 32, height: 32 }))
      tray.setToolTip('丝月工坊')
      tray.on('click', reveal)
      menu()
      prefs.canTray = true
      prefs.canLogin = app.isPackaged
      hidden = prefs.hidden && process.argv.includes('--workshop-login')
    } catch (error) { tray?.destroy(); tray = undefined; console.warn(error) }
  }
  ipcMain.handle('reminders:configure', (_event, patch) => configure(patch))
  ipcMain.handle('reminders:test', () => notify('丝月工坊', '测试通知已送达。'))
  ipcMain.on('reminders:replace', (event, source, jobs) => {
    if (event.sender !== owner.webContents || typeof source !== 'string' || !Array.isArray(jobs)) return
    queue.replace(source, jobs)
    run()
  })
  powerMonitor.on('resume', () => { emit({ type: 'refresh' }); run() })
  app.on('will-quit', () => { clearTimeout(timer); tray?.destroy() })
}
