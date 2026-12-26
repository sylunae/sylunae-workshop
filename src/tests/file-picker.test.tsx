// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { filePicker, pickBrowserFolder } from '../platform/filePicker'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('passes stable ids and forwards multiple files without reopening on cancel', async () => {
  const files = [new File([], 'a.png'), new File([], 'b.png')]
  const show = vi.fn().mockResolvedValueOnce(files.map(file => ({ getFile: async () => file })))
    .mockRejectedValueOnce(new DOMException('cancel', 'AbortError'))
  vi.stubGlobal('showOpenFilePicker', show)
  vi.stubGlobal('DataTransfer', class {
    files: File[] = []
    items = { add: (file: File) => this.files.push(file) }
  })
  const change = vi.fn()
  const { container } = render(<>
    <input type="file" multiple accept="image/*" onClick={filePicker('wallpaper')} onChange={change} />
    <input type="file" onClick={filePicker('notes-image')} onChange={change} />
  </>)
  const [first, second] = Array.from(container.querySelectorAll('input'))
  Object.defineProperty(first, 'files', { writable: true, value: [] })
  fireEvent.click(first)
  await waitFor(() => expect(change).toHaveBeenCalledTimes(1))
  expect(first.files).toEqual(files)
  expect(show).toHaveBeenCalledWith(expect.objectContaining({ id: 'wallpaper', multiple: true }))
  fireEvent.click(second)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'notes-image', multiple: false }))
  expect(show).toHaveBeenCalledTimes(2)
  expect(change).toHaveBeenCalledTimes(1)
})

it('preserves nested paths for folder search and distinguishes cancellation from unsupported browsers', async () => {
  const pick = () => pickBrowserFolder('search-folder', name => name.endsWith('.png'))
  expect(await pick()).toBeUndefined()
  const folder = { kind: 'directory', name: 'nested', async *values() {
    yield { kind: 'file', name: 'a.png', getFile: async () => new File([], 'a.png') }
    yield { kind: 'file', name: 'skip.txt' }
  } }
  const show = vi.fn().mockResolvedValueOnce({ name: 'root', async *values() { yield folder } })
    .mockRejectedValueOnce(new DOMException('cancel', 'AbortError'))
  vi.stubGlobal('showDirectoryPicker', show)
  const selected = await pick()
  expect(show).toHaveBeenCalledWith({ id: 'search-folder' })
  expect(selected?.files.map(file => file.webkitRelativePath)).toEqual(['root/nested/a.png'])
  expect(await pick()).toBeNull()
})
