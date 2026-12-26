import type { MouseEvent } from 'react'

type Directory = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemFileHandle | Directory>
}
type PickerWindow = Window & {
  showOpenFilePicker?: (options: {
    id: string
    multiple: boolean
    types?: { accept: Record<string, string[]> }[]
  }) => Promise<FileSystemFileHandle[]>
  showDirectoryPicker?: (options: { id: string }) => Promise<Directory>
}

const extensions: Record<string, string[]> = {
  'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.svg', '.tif', '.tiff', '.heic'],
  'audio/*': ['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus', '.webm', '.wma'],
  'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'], 'image/gif': ['.gif'],
}

function fileTypes(accept: string) {
  if (!accept) return undefined
  const tokens = accept.split(',')
  const suffixes = tokens.flatMap(token => token.startsWith('.') ? [token] : extensions[token] ?? [])
  const mime = tokens.find(token => token.includes('/')) ?? 'application/octet-stream'
  return [{ accept: { [mime]: [...new Set(suffixes)] } }]
}

// Chromium associates a picker id with its own recent directory. Keep the input
// as the fallback and deliver a normal FileList to existing change handlers.
const fallback = new WeakSet<HTMLInputElement>()
export function filePicker(id: string) {
  return (event: MouseEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const browser = window as PickerWindow
    if (!browser.showOpenFilePicker || !window.DataTransfer || fallback.has(input)) return
    event.preventDefault()
    event.stopPropagation()
    void browser.showOpenFilePicker({ id, multiple: input.multiple, types: fileTypes(input.accept) })
      .then(async handles => {
        if (!handles.length || !input.isConnected) return
        const transfer = new DataTransfer()
        for (const file of await Promise.all(handles.map(handle => handle.getFile()))) transfer.items.add(file)
        input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }).catch(error => {
        if (error?.name === 'AbortError' || !input.isConnected) return
        fallback.add(input)
        try { input.click() } finally { fallback.delete(input) }
      })
  }
}

export async function pickBrowserFolder(id: string, include: (name: string) => boolean) {
  const browser = window as PickerWindow
  if (!browser.showDirectoryPicker) return undefined
  let root: Directory
  try { root = await browser.showDirectoryPicker({ id }) }
  catch (error) {
    if (typeof error === 'object' && error && 'name' in error && error.name === 'AbortError') return null
    return undefined
  }
  const files: File[] = []
  async function visit(directory: Directory, path: string) {
    for await (const entry of directory.values()) {
      const relative = path + '/' + entry.name
      if (entry.kind === 'directory') await visit(entry, relative)
      else if (include(entry.name)) {
        const file = await entry.getFile()
        Object.defineProperty(file, 'webkitRelativePath', { value: relative })
        files.push(file)
      }
    }
  }
  await visit(root, root.name)
  return { name: root.name, files }
}
