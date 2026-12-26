import { app, dialog, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'

// Device-local hints only. Never use history to authorize file access or writes.
const historyPath = () => join(app.getPath('userData'), 'picker-directories.json')
let pending = Promise.resolve()

async function readHistory(): Promise<Record<string, string>> {
  try {
    const data = JSON.parse(await readFile(historyPath(), 'utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch { /* New profile or unreadable preferences. */ }
  return {}
}

async function previousDirectory(key: string) {
  await pending
  const path = (await readHistory())[key]
  if (typeof path === 'string' && isAbsolute(path) && await stat(path).then(info => info.isDirectory(), () => false)) return path
}

function remember(key: string, directory: string) {
  pending = pending.then(async () => {
    const history = await readHistory()
    if (history[key] === directory) return
    const path = historyPath()
    const temp = path + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temp, JSON.stringify({ ...history, [key]: directory }), { flag: 'wx' })
      await rename(temp, path)
    } finally { await unlink(temp).catch(() => {}) }
  }).catch(() => { /* A preference write failure must not discard the user's selection. */ })
  return pending
}

export async function openPicker(key: string, options: OpenDialogOptions) {
  const directory = await previousDirectory(key)
  const result = await dialog.showOpenDialog(directory ? { ...options, defaultPath: directory } : options)
  const first = result.filePaths[0]
  if (!result.canceled && first) await remember(key, options.properties?.includes('openDirectory') ? first : dirname(first))
  return result
}

export async function savePicker(key: string, options: SaveDialogOptions & { defaultPath: string }) {
  const directory = await previousDirectory(key)
  const defaultPath = directory ? join(directory, basename(options.defaultPath)) : options.defaultPath
  const result = await dialog.showSaveDialog({ ...options, defaultPath })
  if (!result.canceled && result.filePath) await remember(key, dirname(result.filePath))
  return result
}
