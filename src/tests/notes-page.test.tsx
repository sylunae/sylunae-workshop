// @vitest-environment jsdom
import { createContext, useContext, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { NotesPage } from '../pages/NotesPage'
import { createDefaultSnapshot } from '../shared/defaults'
import type { AppSnapshot, Note } from '../shared/types'

vi.mock('../app/AppStore', () => ({ useAppStore: () => useContext(TestStore) }))

const timestamp = '2026-01-01T00:00:00Z'
const folder = { id: 'travel', name: 'Travel', createdAt: timestamp, updatedAt: timestamp }
function note(id: string, title: string, folderId: string | null = null, deletedAt: string | null = null): Note {
  return { id, title, folderId, deletedAt, tags: [], pinned: false, createdAt: timestamp, updatedAt: timestamp,
    content: { type: 'doc', content: [{ type: 'paragraph' }] } }
}

let snapshot: AppSnapshot
const TestStore = createContext<ReturnType<typeof useTestStore> | null>(null)
function useTestStore() {
  const [value, setValue] = useState(snapshot)
  snapshot = value
  return { snapshot: value, update: setValue, snapshotEpoch: 0 }
}
function mount() {
  function Harness() {
    return <TestStore.Provider value={useTestStore()}><NotesPage /></TestStore.Provider>
  }
  render(<Harness />)
}

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function menu(name: string) {
  fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' })
}

function search(value: string) {
  fireEvent.change(screen.getByLabelText('搜索笔记'), { target: { value } })
}

function slash(instance: Editor, query: string) {
  act(() => { instance.commands.insertContent('/' + query) })
  fireEvent.keyDown(instance.view.dom, { key: 'Enter' })
}

it('inserts and edits LaTeX from slash commands and saves the formula with the note', async () => {
  snapshot.notes = [note('math', 'Math')]
  mount()
  const instance = await editor()
  slash(instance, '公式')
  fireEvent.change(screen.getByRole('textbox', { name: 'LaTeX 公式源码' }), { target: { value: 'x^2' } })
  click('插入')
  expect(instance.view.dom.querySelector('[data-note-math="inline"] .katex')).toBeTruthy()

  act(() => { instance.commands.setNodeSelection(1) })
  fireEvent.keyDown(instance.view.dom, { key: 'Enter' })
  const source = screen.getByRole('textbox', { name: 'LaTeX 公式源码' })
  expect(source).toHaveProperty('value', 'x^2')
  fireEvent.change(source, { target: { value: '\\frac{1}{2}' } })
  click('保存')
  act(() => { window.dispatchEvent(new Event('sylunae:flush-editors')) })
  expect(snapshot.notes[0].content.content?.[0].content?.[0]).toMatchObject({
    type: 'inlineMath', attrs: { latex: '\\frac{1}{2}' },
  })
  search('\\frac')
  expect(screen.getByRole('button', { name: /^Math/ })).toBeTruthy()
})

async function editor() {
  await screen.findByLabelText('笔记标题')
  return (document.querySelector('.tiptap') as HTMLElement & { editor: Editor }).editor
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => new DOMRect()
  vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue([] as unknown as DOMRectList)
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 12, 18))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  snapshot = createDefaultSnapshot()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('shows five recent notes, promotes opened notes and remembers both collapsed sections', () => {
  snapshot.folders = [folder]
  snapshot.notes = [
    { ...note('star', 'Favorite'), pinned: true },
    ...Array.from({ length: 6 }, (_, i) => note(String(i), `Visit ${i + 1}`, folder.id)),
    note('removed', 'Deleted', null, timestamp),
  ]
  mount()
  const shortcuts = () => Array.from(document.querySelectorAll('[data-shortcut="true"] .note-tree-item'), (item) => item.textContent)
  expect(shortcuts()).toEqual(['Favorite', 'Visit 1', 'Visit 2', 'Visit 3', 'Visit 4', 'Visit 5'])
  click('展开更多')
  click('Visit 6')
  expect(shortcuts()[1]).toBe('Visit 6')
  click('最近')
  click('置顶')
  cleanup()
  mount()
  expect(shortcuts()).toEqual([])
  click('最近')
  expect(shortcuts()).toEqual(['Visit 6', 'Visit 1', 'Visit 2', 'Visit 3', 'Visit 4'])
  search('Favorite')
  expect(screen.getByRole('button', { name: 'Favorite' })).toBeTruthy()
  search('')
  expect(screen.getByRole('button', { name: '置顶' }).getAttribute('aria-expanded')).toBe('false')
})

it('moves a different note from its context menu without replacing the editor', async () => {
  snapshot.folders = [folder]
  snapshot.notes = [note('a', 'Current'), note('b', 'Second')]
  mount()
  click('最近')
  const instance = await editor()
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Second' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /移动到/ }))
  const dialog = within(screen.getByRole('dialog', { name: '移动笔记' }))
  fireEvent.change(dialog.getByLabelText('搜索文件夹'), { target: { value: 'trav' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Travel' }))
  expect(snapshot.notes.map((item) => item.folderId)).toEqual([null, folder.id])
  expect(await editor()).toBe(instance)
  menu('管理笔记：Second')
  fireEvent.click(screen.getByRole('menuitem', { name: /移动到/ }))
  click('新建文件夹并移动')
  fireEvent.change(screen.getByPlaceholderText('文件夹名称'), { target: { value: 'Ideas' } })
  click('创建并移动')
  expect(snapshot.folders[1].name).toBe('Ideas')
  expect(snapshot.notes[1].folderId).toBe(snapshot.folders[1].id)
  expect(await editor()).toBe(instance)
})

it('creates directly in a collapsed folder and accepts a dragged note in unfiled', () => {
  snapshot.folders = [folder]
  snapshot.notes = [note('a', 'Current')]
  mount()
  click('最近')
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Travel' }))
  fireEvent.click(screen.getByRole('menuitem', { name: '在此新建笔记' }))
  expect(snapshot.notes[0].folderId).toBe(folder.id)
  const dataTransfer = { setData: vi.fn(), getData: () => snapshot.notes[0].id }
  const target = screen.getByRole('button', { name: '无文件夹' })
  fireEvent.dragStart(screen.getByRole('button', { name: '无标题笔记' }), { dataTransfer })
  fireEvent.dragOver(target, { dataTransfer })
  fireEvent.drop(target, { dataTransfer })
  expect(snapshot.notes[0].folderId).toBeNull()
  expect(screen.queryByRole('button', { name: '全部折叠' })).toBeNull()
})

it('previews five notes per folder and keeps all search matches accessible', () => {
  snapshot.folders = [folder]
  snapshot.notes = Array.from({ length: 6 }, (_, i) => note(String(i), `Trip ${i + 1}`, folder.id))
  mount()
  click('最近')
  expect(screen.getByText('Trip 5')).toBeTruthy()
  expect(screen.queryByText('Trip 6')).toBeNull()
  click('展开全部（6）')
  expect(screen.getByText('Trip 6')).toBeTruthy()
  click('收起')
  expect(screen.queryByText('Trip 6')).toBeNull()
  click('展开全部（6）')
  click('Travel')
  click('Travel')
  expect(screen.queryByText('Trip 6')).toBeNull()
  search('Trip')
  expect(screen.getByText('Trip 6')).toBeTruthy()
  expect(screen.queryByText(/展开全部/)).toBeNull()
})

it('validates names, renames in place, and deletes the folder while preserving live and trashed notes', async () => {
  snapshot.folders = [folder, { ...folder, id: 'other', name: 'Other' }]
  snapshot.notes = [note('live', 'Active', folder.id), note('trash', 'Trashed', folder.id, timestamp)]
  mount()
  click('新建文件夹')
  fireEvent.change(screen.getByRole('dialog').querySelector('input')!, { target: { value: ' travel ' } })
  click('创建')
  expect(screen.getByText(/已有同名文件夹/)).toBeTruthy()
  click('取消')

  menu('管理文件夹：Travel')
  fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
  const input = screen.getByRole('dialog').querySelector('input')!
  expect(input.value).toBe('Travel')
  fireEvent.change(input, { target: { value: 'Other' } })
  click('保存')
  expect(screen.getByText(/已有同名文件夹/)).toBeTruthy()
  fireEvent.change(input, { target: { value: 'Journeys' } })
  click('保存')
  expect(snapshot.folders[0]).toMatchObject({ id: folder.id, name: 'Journeys' })

  click(/^Journeys/)
  menu('管理文件夹：Journeys')
  fireEvent.click(screen.getByRole('menuitem', { name: '删除文件夹' }))
  click('删除文件夹')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(snapshot.folders.map(({ id }) => id)).toEqual(['other'])
  expect(snapshot.notes.map(({ id, folderId, deletedAt }) => [id, folderId, deletedAt]))
    .toEqual([['live', null, null], ['trash', null, timestamp]])
  expect(screen.getByRole('button', { name: /^无文件夹/ }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByLabelText('笔记标题')).toHaveProperty('value', 'Active')
})

it('keeps editing when a search stops matching, and creates a focused note in the current folder', async () => {
  snapshot.folders = [folder]
  snapshot.notes = [{ ...note('target', 'Original', folder.id), content: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'unique phrase' }] },
  ] } }, note('other', 'Other', folder.id)]
  mount()
  click(/^Travel/)
  const instance = await editor()
  search('unique phrase')
  const title = screen.getByLabelText('笔记标题')
  act(() => {
    instance.commands.clearContent()
    instance.emit('blur', { editor: instance, event: new FocusEvent('blur'), transaction: instance.state.tr })
  })
  expect(screen.getByText('没有匹配的笔记')).toBeTruthy()
  expect(screen.getByLabelText('笔记标题')).toBe(title)
  expect(instance.can().undo()).toBe(true)
  click('新建笔记')
  await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('笔记标题'))
  expect(screen.getByLabelText('搜索笔记')).toHaveProperty('value', '')
  expect(screen.getByLabelText('笔记标题')).toHaveProperty('value', '无标题笔记')
  expect(snapshot.notes[0].folderId).toBe(folder.id)
  expect(screen.getByRole('button', { name: /^Travel/ }).getAttribute('aria-pressed')).toBe('true')
})

it('filters unfiled notes, finds bookmark metadata, and reopens a note after undoing trash', async () => {
  snapshot.notes = [
    { ...note('bookmark', 'Reference'), content: { type: 'doc', content: [{ type: 'linkBookmark',
      attrs: { label: 'Trail Guide', description: 'Mountain routes', host: 'example.org', href: 'https://example.org/maps' } }] } },
    note('filed', 'Filed note', folder.id),
  ]
  snapshot.folders = [folder]
  mount()
  click('最近')
  const list = within(document.querySelector('.virtual-note-list') as HTMLElement)
  expect(list.queryByText('Filed note')).toBeNull()
  search('mountain routes')
  fireEvent.click(list.getByRole('button', { name: /^Reference/ }))
  await editor()
  menu('笔记操作')
  fireEvent.click(screen.getByRole('menuitem', { name: '移至回收站' }))
  expect(snapshot.notes[0].deletedAt).toBeTruthy()
  click('撤销')
  expect(snapshot.notes[0].deletedAt).toBeNull()
  expect(await screen.findByLabelText('笔记标题')).toHaveProperty('value', 'Reference')
})

it('updates formatting, link, and table controls on editor transactions', async () => {
  snapshot.notes = [note('editor', 'Formatting')]
  mount()
  const instance = await editor()
  act(() => { instance.commands.setContent('<p><strong>Bold</strong> Plain <a href="https://example.org">Link</a></p>') })
  expect(screen.queryByRole('toolbar')).toBeNull()
  act(() => {
    instance.view.dom.focus()
    instance.commands.setTextSelection({ from: 1, to: 5 })
  })
  expect((await screen.findByRole('button', { name: '粗体' })).getAttribute('aria-pressed')).toBe('true')
  act(() => { instance.commands.setTextSelection(13) })
  await waitFor(() => expect(screen.queryByRole('toolbar')).toBeNull())
  menu('链接操作')
  const open = vi.spyOn(window, 'open').mockImplementation(() => null)
  fireEvent.click(screen.getByRole('menuitem', { name: '打开链接' }))
  expect(open).toHaveBeenCalledWith('https://example.org', '_blank', 'noopener,noreferrer')
  menu('链接操作')
  fireEvent.click(screen.getByRole('menuitem', { name: '修改链接' }))
  const input = screen.getByRole('dialog').querySelector('input')!
  fireEvent.change(input, { target: { value: 'https://example.com/updated' } })
  click('应用链接')
  expect(instance.getHTML()).toContain('href="https://example.com/updated"')
  expect(instance.getText()).toBe('Bold Plain Link')
  menu('链接操作')
  fireEvent.click(screen.getByRole('menuitem', { name: '移除链接' }))
  expect(instance.getHTML()).not.toContain('<a ')
  act(() => { instance.commands.setContent('<p></p>') })
  slash(instance, 'table')
  menu('表格操作')
  fireEvent.click(screen.getByRole('menuitem', { name: '在下方添加行' }))
  expect(instance.view.dom.querySelectorAll('tr')).toHaveLength(4)
})

it('keeps the compact browser open while creating, renaming, and deleting a folder', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  snapshot.notes = [note('original', 'Original')]
  mount()
  await editor()
  click('笔记列表')
  click('最近')
  const browser = screen.getByRole('dialog', { name: '笔记列表' })
  expect(within(browser).getByLabelText('搜索笔记')).toBeTruthy()
  click('新建文件夹')
  const create = screen.getByRole('dialog', { name: '新建文件夹' })
  fireEvent.change(within(create).getByRole('textbox'), { target: { value: 'Ideas' } })
  click('创建')
  expect(screen.getByRole('dialog', { name: '笔记列表' })).toBe(browser)
  menu('管理文件夹：Ideas')
  fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
  const rename = screen.getByRole('dialog', { name: '重命名文件夹' })
  fireEvent.change(within(rename).getByRole('textbox'), { target: { value: 'Drafts' } })
  click('保存')
  expect(within(browser).getByRole('button', { name: 'Drafts' })).toBeTruthy()
  menu('管理文件夹：Drafts')
  fireEvent.click(screen.getByRole('menuitem', { name: '删除文件夹' }))
  click('删除文件夹')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(within(browser).getByRole('button', { name: '无文件夹' })).toBeTruthy()
  expect(within(browser).getByRole('button', { name: /^Original/ })).toBeTruthy()
})

it('keeps pinned notes unique, searches collapsed folders and preserves editor history in focus mode', async () => {
  snapshot.folders = [folder]
  snapshot.notes = [
    { ...note('pinned', 'Pinned'), pinned: true },
    note('hidden', 'Osaka', folder.id),
  ]
  mount()
  const instance = await editor()
  const directory = within(screen.getByRole('complementary', { name: '笔记目录' }))
  click('最近')
  expect(directory.getAllByRole('button', { name: 'Pinned' })).toHaveLength(1)
  expect(directory.queryByText('Osaka')).toBeNull()
  search('Osaka')
  click('Osaka')
  search('')
  const selected = await editor()
  expect(selected).not.toBe(instance)
  act(() => { selected.commands.insertContent('Draft') })
  click('收起目录')
  expect(screen.queryByLabelText('搜索笔记')).toBeNull()
  expect(await editor()).toBe(selected)
  expect(selected.can().undo()).toBe(true)
  click('展开目录')
  expect(screen.getByRole('button', { name: 'Osaka' }).getAttribute('aria-current')).toBe('true')
  click('回收站')
  click('返回笔记')
  await waitFor(() => expect(screen.getByLabelText('笔记标题')).toHaveProperty('value', 'Osaka'))
  expect((await editor()).getText()).toBe('Draft')
})

it('leaves ordinary slashes intact and supports dismissing or selecting a command', async () => {
  snapshot.notes = [note('commands', 'Writing')]
  mount()
  const instance = await editor()
  act(() => { instance.commands.insertContent('2026/12/23') })
  expect(screen.queryByRole('listbox')).toBeNull()
  act(() => { instance.commands.insertContent(' /') })
  expect(screen.getByRole('option', { name: '待办列表' })).toBeTruthy()
  fireEvent.keyDown(instance.view.dom, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(instance.getText()).toBe('2026/12/23 /')
  act(() => { instance.commands.setContent('<p>/</p>') })
  fireEvent.keyDown(instance.view.dom, { key: 'ArrowDown' })
  expect(screen.getByRole('option', { name: '插入表格' }).getAttribute('aria-selected')).toBe('true')
  fireEvent.keyDown(instance.view.dom, { key: 'Enter' })
  expect(instance.view.dom.querySelectorAll('tr')).toHaveLength(3)
  expect(instance.getText()).not.toContain('/')
})

it('keeps pending images between text and caption while editing a downloaded note', async () => {
  const item = note('pending', 'Pending')
  const src = 'sylunae-drive:note:' + 'a'.repeat(64) + '.png'
  item.content = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'before image' }] },
    { type: 'image', attrs: { src, caption: 'caption' } },
    { type: 'paragraph', content: [{ type: 'text', text: 'after image' }] },
  ] }
  snapshot.notes = [item]
  mount()
  const instance = await editor()
  expect(instance.view.dom.textContent).toMatch(/before image此图片未下载.*captionafter image/)
  expect(instance.view.dom.querySelector('img')).toBeNull()
  expect(instance.getJSON().content?.[1].attrs?.src).toBe(src)
})

it('spaces only new title and body input, including IME commits, and remembers the switch', async () => {
  snapshot.notes = [note('spacing', '旧ABC文')]
  mount()
  const instance = await editor()
  function type(text: string) {
    act(() => {
      const { view } = instance
      const { from, to } = view.state.selection
      const fallback = () => view.state.tr.insertText(text, from, to)
      if (!view.props.handleTextInput?.(view, from, to, text, fallback)) view.dispatch(fallback())
    })
  }
  type('旧ABC文。')
  click('笔记本设置')
  const toggle = screen.getByRole('switch', { name: '中英文之间自动加空格' })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  fireEvent.keyDown(toggle, { key: 'Escape' })
  expect(instance.getText()).toBe('旧ABC文。')
  const title = screen.getByLabelText('笔记标题') as HTMLInputElement
  expect(title.value).toBe('旧ABC文')
  fireEvent.input(title, { target: { value: '旧ABC文AI' }, inputType: 'insertText', data: 'AI' })
  expect(title.value).toBe('旧ABC文 AI')
  type('这是')
  for (const letter of 'DDoS') type(letter)
  expect(instance.getText()).toBe('旧ABC文。这是 DDoS')
  act(() => { instance.commands.insertContent('攻击') })
  fireEvent.compositionEnd(instance.view.dom, { data: '攻击' })
  await waitFor(() => expect(instance.getText()).toBe('旧ABC文。这是 DDoS 攻击'))
  act(() => { instance.commands.setContent('<p>这是攻击</p>'); instance.commands.setTextSelection(3) })
  for (const letter of 'DDoS') type(letter)
  expect(instance.getText()).toBe('这是 DDoS 攻击')
  act(() => { instance.commands.deleteRange({ from: 3, to: 4 }) })
  expect(instance.getText()).toBe('这是DDoS 攻击')
  cleanup()
  mount()
  await editor()
  click('笔记本设置')
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
})

it('toggles highlights on selections and keeps each color when reopening a note', async () => {
  snapshot.notes = [note('highlight', 'Highlights')]
  mount()
  const instance = await editor()
  act(() => { instance.commands.setContent('<p><strong>重点</strong>和细节</p>') })
  async function selectText(from: number, to: number) {
    act(() => {
      instance.view.dom.focus()
      instance.commands.setTextSelection({ from, to })
    })
    return screen.findByRole('button', { name: '高光' })
  }
  const button = await selectText(1, 3)
  fireEvent.click(button)
  expect(button.getAttribute('aria-pressed')).toBe('true')
  expect(instance.view.dom.querySelector('mark')?.dataset.color).toBe('#ffff00')
  fireEvent.click(button)
  expect(instance.view.dom.querySelector('mark')).toBeNull()
  expect(instance.view.dom.querySelector('strong')?.textContent).toBe('重点')
  fireEvent.click(button)
  click('笔记本设置')
  const picker = screen.getByLabelText('高光颜色')
  fireEvent.change(picker, { target: { value: '#123456' } })
  fireEvent.keyDown(picker, { key: 'Escape' })
  fireEvent.click(await selectText(4, 6))
  expect(instance.getMarkdown()).toContain('data-color="#123456"')
  act(() => { instance.view.dom.blur() })
  await waitFor(() => expect(snapshot.notes[0].content).toEqual(instance.getJSON()))
  cleanup()
  mount()
  const reopened = await editor()
  const marks = [...reopened.view.dom.querySelectorAll('mark')]
  expect(marks.map(mark => [mark.textContent, mark.dataset.color])).toEqual([['重点', '#ffff00'], ['细节', '#123456']])
  expect(marks[1].style.color).toBe('rgb(255, 255, 255)')
  click('笔记本设置')
  expect(screen.getByLabelText('高光颜色')).toHaveProperty('value', '#123456')
})
