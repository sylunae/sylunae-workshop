// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AppStoreProvider } from '../app/AppStore'
import { GoogleDriveBackupSettings } from '../components/GoogleDriveBackupSettings'
import { createDefaultSnapshot } from '../shared/defaults'
import type { DriveBackupAPI, DriveData } from '../shared/driveBackup'
import type { SylunaeAPI } from '../shared/types'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete window.sylunae
  document.documentElement.classList.remove('dark')
})

it.each(['light', 'dark'])('requires explicit actions, keeps rollback after media download (%s)', async theme => {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const original = createDefaultSnapshot()
  original.settings.displayName = 'Original'
  let current = original
  const snapshot = createDefaultSnapshot()
  snapshot.settings.displayName = 'Cloud'
  const now = snapshot.settings.updatedAt
  snapshot.notes = [{
    id: 'note', title: '旅行日记', createdAt: now, updatedAt: now, folderId: null, deletedAt: null, pinned: false, tags: [],
    content: { type: 'doc', content: [{ type: 'image', attrs: { src: 'sylunae-drive:note:' + 'a'.repeat(64) + '.jpg' } }] },
  }]
  const account = { id: 'a', label: 'test' }
  const head = { id: 'save', bytes: 99, device: 'Android', createdAt: now, counts: { notes: 1, tracks: 0, images: 0 } }
  const latest = vi.fn(async () => head)
  const upload = vi.fn(async () => ({ id: 'new', createdAt: now }))
  const download = vi.fn(async () => ({ snapshot, whiteNoise: [] }))
  const rollback = vi.fn(async () => { current = original })
  const media = vi.fn(async (_action: string, _group: string, local: DriveData) => {
    const next = structuredClone(local)
    next.snapshot.notes[0].content.content![0].attrs!.src = 'sylunae-note-asset:' + 'a'.repeat(64)
    return { ...next, transferred: 1, reused: 0, missing: [] }
  })
  const api: DriveBackupAPI = {
    status: async () => ({ configured: true, connected: true, account }),
    connect: async () => account, disconnect: async () => {}, account: async () => account,
    prepare: async () => ({ token: 'token', account, ...head.counts, uploadBytes: 100, missing: [] }),
    latest, upload, download, rollback, media, hasRollback: async () => current !== original,
  }
  const replace = vi.fn(async (data: typeof current) => { current = data })
  let close: (() => Promise<void>) | undefined
  window.sylunae = {
    driveBackup: api, platform: 'win32', resources: { list: async () => ({ items: [] }) },
    storage: { load: async () => current, replace, save: async () => {} },
    system: { onBeforeClose: (handler: () => Promise<void>) => { close = handler; return () => {} } },
  } as unknown as SylunaeAPI
  render(<AppStoreProvider><GoogleDriveBackupSettings api={api} /></AppStoreProvider>)
  const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
  await screen.findByText('覆盖云端存档')
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('focus'))
  await close!()
  expect(latest).not.toHaveBeenCalled()
  expect(screen.queryByText('自动同步')).toBeNull()
  await click('下载云端存档')
  const dialog = within(await screen.findByRole('alertdialog'))
  expect(dialog.getByText(/Android/)).toBeTruthy()
  expect(download).not.toHaveBeenCalled()
  await click('下载并恢复')
  await screen.findByText('笔记附件 · 旅行日记')
  expect(replace).toHaveBeenCalledWith(expect.objectContaining({ notes: snapshot.notes }), [], false)
  expect(media).not.toHaveBeenCalled()
  await click(/下载缺失资源（1）/)
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(2))
  expect(replace).toHaveBeenLastCalledWith(expect.anything(), [], true)
  await click('撤销上次恢复')
  await click('回退本地数据')
  await screen.findByText('已回到云端恢复之前的本地版本。')
  expect(current).toBe(original)
  expect(screen.queryByText('撤销上次恢复')).toBeNull()
  await click('覆盖云端存档')
  await screen.findByRole('alertdialog')
  expect(upload).not.toHaveBeenCalled()
  await click('开始上传')
  await waitFor(() => expect(upload).toHaveBeenCalledWith('token', expect.any(Function), { accountId: 'a', head: 'save' }))
})


it.each(['repair', 'skip', 'mixed'])('explains a moved background and waits for a decision (%s)', async choice => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const original = createDefaultSnapshot()
  const path = 'C:/old/flower.avif'
  const next = 'C:/new/flower.avif'
  original.countdowns = [{ id: 'event', title: '旅行', coverImagePath: path } as typeof original.countdowns[number]]
  original.imageLibrary.assets = [{ id: 'image', name: 'flower.avif', path: next } as typeof original.imageLibrary.assets[number]]
  const save = vi.fn(async () => {})
  const upload = vi.fn()
  const account = { id: 'me', label: 'me' }
  const api = {
    status: async () => ({ configured: true, connected: true, account }), hasRollback: async () => false,
    latest: async () => null, upload,
    prepare: async () => ({
      account, token: 'token', uploadBytes: 12, notes: 0, tracks: 0, images: 1, missing: choice === 'mixed' ? ['音乐箱 → 旧歌 · 文件缺失'] : [],
      covers: [{ id: 'event', title: '任务箱 → 倒数日「旅行」的背景图片', path, reason: '文件不存在' }],
    }),
  } as unknown as DriveBackupAPI
  window.sylunae = {
    system: {}, resources: { list: async () => ({ items: [] }) }, storage: { load: async () => original, save },
  } as unknown as SylunaeAPI
  render(<AppStoreProvider><GoogleDriveBackupSettings api={api} /></AppStoreProvider>)
  fireEvent.click(await screen.findByText('覆盖云端存档'))
  await screen.findByText('任务箱 → 倒数日「旅行」的背景图片')
  expect(screen.getByText(/原位置/).textContent).toContain(path)
  expect(screen.getByText(/图库中有同名图片/).textContent).toContain(next)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  if (choice === 'repair') {
    fireEvent.click(screen.getByText('改用这张图库图片'))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      countdowns: [expect.objectContaining({ id: 'event', coverImagePath: next })],
    })))
  } else {
    fireEvent.click(screen.getByText(choice === 'mixed' ? '跳过缺失文件，继续备份' : '跳过缺失背景，继续备份'))
    expect((await screen.findByRole('alertdialog')).textContent).toContain('本机不变')
    expect(save).not.toHaveBeenCalled()
  }
  expect(upload).not.toHaveBeenCalled()
})
