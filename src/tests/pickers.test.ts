// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { backupExportKey } from '../shared/backupPicker'

const mock = vi.hoisted(() => ({
  root: '', showOpenDialog: vi.fn(), showSaveDialog: vi.fn(),
}))
vi.mock('electron', () => ({ app: { getPath: () => mock.root }, dialog: mock }))

beforeEach(async () => {
  mock.root = await mkdtemp(join(tmpdir(), 'workshop-picker-'))
  mock.showOpenDialog.mockReset().mockResolvedValue({ canceled: true, filePaths: [] })
  mock.showSaveDialog.mockReset().mockResolvedValue({ canceled: true })
})
afterEach(async () => { await rm(mock.root, { recursive: true, force: true }) })

it('persists independent file and folder choices across restarts and cancellation', async () => {
  const { openPicker } = await import('../../electron/main/pickers')
  const folder = join(mock.root, '照片')
  await mkdir(folder)
  mock.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
    .mockResolvedValueOnce({ canceled: false, filePaths: [join(mock.root, 'a.png'), join(mock.root, 'b.png')] })
  await Promise.all([
    openPicker('folder', { properties: ['openDirectory'] }),
    openPicker('files', { properties: ['openFile', 'multiSelections'] }),
  ])
  vi.resetModules()
  const restarted = await import('../../electron/main/pickers')
  await restarted.openPicker('files', {})
  expect(mock.showOpenDialog).toHaveBeenLastCalledWith({ defaultPath: mock.root })
  await restarted.openPicker('folder', {})
  await restarted.openPicker('folder', {})
  expect(mock.showOpenDialog).toHaveBeenLastCalledWith({ defaultPath: folder })
  await rm(folder, { recursive: true })
  await restarted.openPicker('folder', { defaultPath: mock.root })
  expect(mock.showOpenDialog).toHaveBeenLastCalledWith({ defaultPath: mock.root })
})

it('keeps the new suggested filename and separates backup sections', async () => {
  const { savePicker } = await import('../../electron/main/pickers')
  await writeFile(join(mock.root, 'picker-directories.json'), '{bad')
  mock.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: join(mock.root, 'old.json') })
  await savePicker(backupExportKey('siyue-notes-backup-2026-12-25.json'), { defaultPath: 'old.json' })
  await savePicker(backupExportKey('siyue-tasks-backup-2026-12-26.json'), { defaultPath: 'tasks.json' })
  expect(mock.showSaveDialog).toHaveBeenLastCalledWith({ defaultPath: 'tasks.json' })
  await savePicker(backupExportKey('siyue-notes-backup-2026-12-26.json'), { defaultPath: 'new.json' })
  expect(mock.showSaveDialog).toHaveBeenLastCalledWith({ defaultPath: join(mock.root, 'new.json') })
})
