import { afterEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'

const mock = vi.hoisted(() => ({
  handle: vi.fn(), on: vi.fn(), menu: vi.fn(), login: vi.fn(), write: vi.fn(),
}))
vi.mock('node:fs', () => ({
  existsSync: () => false, readFileSync: vi.fn(), writeFileSync: mock.write, renameSync: vi.fn(),
}))
vi.mock('electron', () => ({
  app: {
    isPackaged: true, on: vi.fn(), getAppPath: () => '.', getPath: () => '.',
    getLoginItemSettings: () => ({ openAtLogin: true, executableWillLaunchAtLogin: true }),
    setLoginItemSettings: mock.login,
  },
  ipcMain: { handle: mock.handle, on: mock.on },
  Menu: { buildFromTemplate: mock.menu },
  nativeImage: { createFromPath: () => ({ isEmpty: () => false, resize: vi.fn() }) },
  powerMonitor: { on: vi.fn() },
  Tray: class { setToolTip() {} on() {} setContextMenu() {} },
}))

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('keeps login launch silent, restores on activation, supports pause and bypasses tray on quit', async () => {
  vi.useFakeTimers()
  const argv = process.argv
  process.argv = [...argv, '--workshop-login']
  try {
    const { registerReminders, reveal, themeReady, minimizeToTray } = await import('../../electron/main/reminders')
    const win = Object.assign(new EventEmitter(), {
      show: vi.fn(), focus: vi.fn(), hide: vi.fn(), close: vi.fn(),
      isDestroyed: () => false, isMinimized: () => false,
      webContents: { isDestroyed: () => false, send: vi.fn() },
    }) as unknown as BrowserWindow
    registerReminders(win)
    if (process.platform !== 'win32') {
      expect(minimizeToTray(win)).toBe(false)
      return
    }
    themeReady(win)
    expect(win.show).not.toHaveBeenCalled()
    expect(mock.login).not.toHaveBeenCalled()
    reveal()
    expect(win.show).toHaveBeenCalledOnce()
    expect(minimizeToTray(win)).toBe(true)
    expect(win.hide).toHaveBeenCalledOnce()
    const configure = mock.handle.mock.calls.find(([key]) => key === 'reminders:configure')![1]
    expect(configure({}, { login: true, paused: true }).paused).toBe(true)
    expect(mock.login).toHaveBeenCalledWith(expect.objectContaining({ openAtLogin: true, args: ['--workshop-login'] }))
    expect(mock.write).toHaveBeenCalledOnce()
    configure({}, { tray: false })
    expect(minimizeToTray(win)).toBe(false)
    configure({}, { tray: true })
    mock.menu.mock.calls.at(-1)![0].at(-1).click()
    expect(win.close).toHaveBeenCalledOnce()
    expect(minimizeToTray(win)).toBe(false)
  } finally { process.argv = argv }
})
