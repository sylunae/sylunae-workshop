import { filePicker } from '../platform/filePicker'
import { saveBlob } from '../platform/saveFile'
import { useMediaQuery } from '../lib/useMediaQuery'
import { VirtualNoteList, type DirectoryRow } from '../components/VirtualNoteList'
import { DirectoryEntry, MoveNoteDialog } from '../components/NoteDirectory'
import { FolderInput, Pencil } from 'lucide-react'
import { noteImageDataUrl } from '../data/noteAssets'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { NoteCommands, type NoteCommand } from '../components/NoteCommands'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { TableKit } from '@tiptap/extension-table'
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import { ArchiveRestore, Bold, CheckSquare, ChevronRight, ChevronsUpDown, Code2, Columns3, Download, ExternalLink, Folder, FolderPlus, Heading2, Highlighter, ImagePlus, Italic, Link2, List, ListOrdered, MoreHorizontal, NotebookPen, PanelLeft, Pin, PinOff, Plus, Quote, Rows3, Search, Settings2, Sigma, Strikethrough, Table2, Trash2, Undo2, Upload, X } from 'lucide-react'
import { NodeSelection } from '@tiptap/pm/state'
import { useAppStore } from '../app/AppStore'
import type { Note, NoteFolder } from '../shared/types'
import { formatDate, newId, nowIso } from '../utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '../components/ui/dropdown-menu'
import { noteSearchText } from '../editor/noteSearch'
import { EmptyState } from '../components/Icons'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { PromptDialog } from '../components/PromptDialog'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog'
import { Textarea } from '../components/ui/textarea'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '../components/ui/sheet'
import { MarkdownPaste } from '../editor/markdownPaste'
import { BlockMath, InlineMath } from '../editor/noteMath'
import { createNoteContentSaver } from '../editor/noteContentSaver'
import { applyNotePatch } from '../editor/notePatch'
import { applyNoteLink, noteLinkAtSelection, removeNoteLink } from '../editor/noteLink'
import { LinkBookmark } from '../editor/linkBookmark'
import { isImageNodeSelection, NoteImage, readImageFile } from '../editor/noteImage'
import { markdownExport, markdownFileName, splitMarkdownNote } from '../editor/noteMarkdown'
import { Switch } from '../components/ui/switch'
import { defaultHighlightColor, highlightColor, NoteHighlight } from '../editor/noteHighlight'
import { spaceNoteComposition, spaceNoteInput, spaceTitleInput } from '../editor/noteSpacing'
import { usePersistentState } from '../lib/usePersistentState'

type FolderFilter = 'all' | 'trash' | 'unfiled' | `folder:${string}`
const folderPreviewLimit = 5
const folderKey = (id: string): FolderFilter => `folder:${id}`
function noteFolder(note?: Pick<Note, 'folderId'>): FolderFilter {
  return note?.folderId ? folderKey(note.folderId) : 'unfiled'
}
const NoteDetailsSummary = DetailsSummary.extend({ content: 'inline*' })

export function NotesPage({ createOnOpen = false }: { createOnOpen?: boolean }) {
  const { snapshot, snapshotEpoch, update } = useAppStore()
  if (!snapshot) return null
  return <NotesWorkspace notes={snapshot.notes} folders={snapshot.folders} snapshotEpoch={snapshotEpoch} update={update} createOnOpen={createOnOpen} />
}

const NotesWorkspace = memo(function NotesWorkspace({ notes, folders, snapshotEpoch, update, createOnOpen }: { notes: Note[]; folders: import('../shared/types').NoteFolder[]; snapshotEpoch: number; update: ReturnType<typeof useAppStore>['update']; createOnOpen: boolean }) {
  const [savedColor, setHighlightColor] = usePersistentState('notes.highlightColor', defaultHighlightColor)
  const markerColor = highlightColor(savedColor)
  const [autoSpacing, setAutoSpacing] = usePersistentState('notes.autoSpacing', false)
  const [requestedFilter, setFolderFilter] = useState<FolderFilter>('all')
  const activeFolder = folders.find((folder) => folderKey(folder.id) === requestedFilter)
  const folderFilter = requestedFilter.startsWith('folder:') && !activeFolder ? 'all' : requestedFilter
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = usePersistentState<string | null>('navigation.notesSelectedId', null)
  const [folderPrompt, setFolderPrompt] = useState<NoteFolder | 'new' | null>(null)
  const [movingId, setMovingId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<FolderFilter | null>(null)
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<NoteFolder | null>(null)
  const [trashed, setTrashed] = useState<{ id: string; deletedAt: string } | null>(null)
  const [newNoteId, setNewNoteId] = useState<string | null>(null)
  const clearNewNoteFocus = useCallback(() => setNewNoteId(null), [])
  const [browserOpen, setBrowserOpen] = useState(false)
  const beforeTrash = useRef<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Note | null>(null)
  const createdOnOpen = useRef(false)
  const noteById = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes])
  const moving = movingId ? noteById.get(movingId) : undefined
  const renaming = renamingId ? noteById.get(renamingId) : undefined
  const selected = selectedId ? noteById.get(selectedId) ?? null : null
  const compact = useMediaQuery('(max-width: 900px)')
  const [collapsed, setCollapsed] = usePersistentState('navigation.notesDirectoryCollapsed', false)
  const [pinnedClosed, setPinnedClosed] = usePersistentState('navigation.notesPinnedClosed', false)
  const [recentClosed, setRecentClosed] = usePersistentState('navigation.notesRecentClosed', false)
  const [recentIds, setRecentIds] = usePersistentState<string[]>('navigation.notesRecentIds', [])
  const [recentLimit, setRecentLimit] = useState(folderPreviewLimit)
  const inTrash = folderFilter === 'trash'
  const cleanQuery = query.trim().toLowerCase()
  const visibleNotes = useMemo(() => notes
    .filter((note) => Boolean(note.deletedAt) === inTrash && (!cleanQuery || noteSearchText(note).includes(cleanQuery)))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || noteTime(b) - noteTime(a)),
  [notes, inTrash, cleanQuery])

  // Filtering the directory should not discard a draft or reset the editor's undo history.
  const editorNote = selected && Boolean(selected.deletedAt) === inTrash ? selected : visibleNotes[0]
  const openedId = inTrash ? undefined : editorNote?.id
  useEffect(() => {
    if (openedId && recentIds[0] !== openedId) {
      setRecentIds((ids) => [openedId, ...ids.filter((id) => id !== openedId)].slice(0, 50))
    }
  }, [openedId, recentIds, setRecentIds])
  const recent = useMemo(() => {
    if (inTrash || cleanQuery || recentClosed) return []
    const result: Note[] = []
    const seen = new Set<string>()
    const include = (note: Note | undefined) => {
      if (!note || note.deletedAt || note.pinned || seen.has(note.id)) return
      seen.add(note.id)
      result.push(note)
    }
    for (const id of recentIds) include(noteById.get(id))
    // On first use, fill the list from the existing modification order.
    for (const note of visibleNotes) {
      if (result.length >= 50) break
      include(note)
    }
    return result
  }, [inTrash, cleanQuery, recentClosed, recentIds, noteById, visibleNotes])
  useEffect(() => {
    if (selectedId !== (editorNote?.id ?? null)) setSelectedId(editorNote?.id ?? null)
  }, [editorNote, selectedId, setSelectedId])

  const grouped = useMemo(() => {
    const byFolder = new Map<string | null, Note[]>()
    const pinned: Note[] = []
    const known = new Set(folders.map((folder) => folder.id))
    for (const note of visibleNotes) {
      if (note.pinned) { pinned.push(note); continue }
      const id = note.folderId && known.has(note.folderId) ? note.folderId : null
      const group = byFolder.get(id) ?? []
      group.push(note)
      byFolder.set(id, group)
    }
    return { byFolder, pinned }
  }, [folders, visibleNotes])
  const [expanded, setExpanded] = useState<Map<FolderFilter, 'preview' | 'all'>>(
    () => new Map([[noteFolder(editorNote), 'preview']]),
  )
  const changeFolder = (key: FolderFilter) => {
    setFolderFilter(key)
    setExpanded((current) => current.has(key) ? current : new Map(current).set(key, 'preview'))
  }
  const toggleGroup = (key: FolderFilter) => {
    if (cleanQuery) setQuery('')
    setFolderFilter(key)
    setExpanded((current) => {
      const next = new Map(current)
      if (next.has(key) && !cleanQuery) next.delete(key)
      else next.set(key, 'preview')
      return next
    })
  }
  const creationFolder = folderFilter === 'all' ? folders.find((folder) => folder.id === editorNote?.folderId) : activeFolder

  const saveNote = useCallback((id: string, patch: Partial<Note>) => update((state) => {
    const index = state.notes.findIndex((note) => note.id === id)
    if (index < 0) return state
    const nextNote = applyNotePatch(state.notes[index], patch, nowIso())
    if (nextNote === state.notes[index]) return state
    const nextNotes = [...state.notes]
    nextNotes[index] = nextNote
    return { ...state, notes: nextNotes }
  }), [update])
  const addNote = (folderId: string | null = creationFolder?.id ?? null) => {
    const now = nowIso()
    const note: Note = { id: newId(), title: '无标题笔记', content: { type: 'doc', content: [{ type: 'paragraph' }] }, folderId, tags: [], pinned: false, deletedAt: null, createdAt: now, updatedAt: now }
    update((state) => ({ ...state, notes: [note, ...state.notes] }))
    setQuery('')
    changeFolder(noteFolder(note))
    setBrowserOpen(false)
    setSelectedId(note.id)
    setNewNoteId(note.id)
  }
  useEffect(() => {
    if (!createOnOpen || createdOnOpen.current) return
    createdOnOpen.current = true
    addNote()
  }, [createOnOpen])
  const renameTarget = typeof folderPrompt === 'object' ? folderPrompt : null
  const validateFolderName = (name: string) => folders.some((folder) =>
    folder.id !== renameTarget?.id && folder.name.trim().toLowerCase() === name.toLowerCase())
    ? '已有同名文件夹，请使用其他名称。' : null
  const moveNote = (note: Note, folderId: string | null) => {
    if (note.folderId === folderId || note.deletedAt) return
    saveNote(note.id, { folderId })
    changeFolder(noteFolder({ folderId }))
    setMovingId(null)
  }
  const saveFolder = (name: string) => {
    const now = nowIso()
    if (folderPrompt === 'new') {
      const id = newId()
      update((state) => ({
        ...state, folders: [...state.folders, { id, name, createdAt: now, updatedAt: now }],
        notes: moving ? state.notes.map((note) => note.id === moving.id ? applyNotePatch(note, { folderId: id }, now) : note) : state.notes,
      }))
      setMovingId(null)
      setQuery('')
      changeFolder(folderKey(id))
    } else if (renameTarget && renameTarget.name !== name) {
      update((state) => ({
        ...state, folders: state.folders.map((folder) => folder.id === renameTarget.id ? { ...folder, name, updatedAt: now } : folder),
      }))
    }
  }
  const deleteFolder = (folder: NoteFolder) => {
    const now = nowIso()
    update((state) => ({
      ...state,
      folders: state.folders.filter((item) => item.id !== folder.id),
      notes: state.notes.some((note) => note.folderId === folder.id)
        ? state.notes.map((note) => note.folderId === folder.id ? applyNotePatch(note, { folderId: null }, now) : note)
        : state.notes,
    }))
    if (folderFilter === folderKey(folder.id) || editorNote?.folderId === folder.id) changeFolder('unfiled')
  }
  const selectFromBrowser = (id: string) => {
    const note = noteById.get(id)
    if (note && !note.deletedAt) changeFolder(noteFolder(note))
    setSelectedId(id)
    setBrowserOpen(false)
  }
  const moveToTrash = (note: Note) => {
    const deletedAt = nowIso()
    saveNote(note.id, { deletedAt })
    setTrashed({ id: note.id, deletedAt })
  }
  const lastTrashed = trashed ? noteById.get(trashed.id) : undefined
  const undoable = lastTrashed?.deletedAt && lastTrashed.deletedAt === trashed?.deletedAt ? lastTrashed : null
  const undoTrash = () => {
    if (!undoable) return
    saveNote(undoable.id, { deletedAt: null })
    changeFolder(noteFolder(undoable))
    setQuery('')
    setSelectedId(undoable.id)
    setTrashed(null)
  }
  const restore = (note: Note) => {
    saveNote(note.id, { deletedAt: null })
    setQuery('')
    changeFolder(noteFolder(note))
    setBrowserOpen(false)
  }
  const destroy = (note: Note) => {
    update((state) => ({ ...state, notes: state.notes.filter((item) => item.id !== note.id) }))
    if (editorNote?.id === note.id) setSelectedId(null)
  }

  const endDrag = () => { setDraggingId(null); setDropTarget(null) }
  const wrapNote = (note: Note, item: React.ReactNode, recent: boolean) => <DirectoryEntry data-shortcut={recent || note.pinned}
    label={`管理笔记：${note.title || '无标题笔记'}`} draggable={!compact && !inTrash}
    onDragStart={(event) => {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-workshop-note', note.id)
      setDraggingId(note.id)
    }} onDragEnd={endDrag}
    actions={inTrash ? <>
      <DropdownMenuItem onSelect={() => restore(note)}><ArchiveRestore />恢复笔记</DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onSelect={() => setDeleteTarget(note)}><Trash2 />永久删除</DropdownMenuItem>
    </> : <>
      <DropdownMenuItem onSelect={() => setMovingId(note.id)}><FolderInput />移动到…</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => setRenamingId(note.id)}><Pencil />重命名</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => {
        saveNote(note.id, { pinned: !note.pinned })
        if (note.pinned) changeFolder(noteFolder(note))
      }}>{note.pinned ? <PinOff /> : <Pin />}{note.pinned ? '取消置顶' : '置顶'}</DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onSelect={() => moveToTrash(note)}><Trash2 />移至回收站</DropdownMenuItem>
    </>}>{item}</DirectoryEntry>
  const rows: DirectoryRow[] = []
  const appendNotes = (items: Note[]) => {
    for (const note of items) rows.push({ kind: 'note', note })
  }
  const group = (id: string, content: React.ReactNode) => rows.push({ kind: 'group', id, content })
  const addGroup = (folder?: NoteFolder) => {
    const key = folder ? folderKey(folder.id) : 'unfiled'
    const items = grouped.byFolder.get(folder?.id ?? null) ?? []
    if (cleanQuery && !items.length) return
    const open = Boolean(cleanQuery) || expanded.has(key)
    const folderId = folder?.id ?? null
    const dragged = draggingId ? noteById.get(draggingId) : undefined
    group(key, <DirectoryEntry label={`管理文件夹：${folder?.name ?? '无文件夹'}`}
      data-drop-target={dropTarget === key}
      onDragOver={(event) => {
        if (!dragged || dragged.folderId === folderId) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        if (dropTarget !== key) setDropTarget(key)
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null)
      }}
      onDrop={(event) => {
        if (!dragged || event.dataTransfer.getData('application/x-workshop-note') !== dragged.id) return
        event.preventDefault()
        endDrag()
        moveNote(dragged, folderId)
      }}
      actions={<>
        <DropdownMenuItem onSelect={() => addNote(folderId)}><Plus />在此新建笔记</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setFolderPrompt('new')}><FolderPlus />新建文件夹</DropdownMenuItem>
        {folder && <>
          <DropdownMenuItem onSelect={() => setFolderPrompt(folder)}><Pencil />重命名</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleteFolderTarget(folder)}><Trash2 />删除文件夹</DropdownMenuItem>
        </>}
      </>}>
      <button className="note-tree-folder" aria-expanded={open} aria-pressed={folderFilter === key}
        onClick={() => toggleGroup(key)}>
        <ChevronRight size={14} />
        <span className={folder ? 'user-content' : undefined}>{folder?.name ?? '无文件夹'}</span>
      </button>
      <small aria-hidden="true">{items.length}</small>
    </DirectoryEntry>)
    if (!open) return
    const canToggle = !cleanQuery && items.length > folderPreviewLimit
    const showAll = expanded.get(key) === 'all'
    appendNotes(canToggle && !showAll ? items.slice(0, folderPreviewLimit) : items)
    if (canToggle) {
      group(`more:${key}`, <button className="note-tree-item note-tree-more" aria-expanded={showAll}
        onClick={() => setExpanded((current) => new Map(current).set(key, showAll ? 'preview' : 'all'))}>
        {showAll ? '收起' : `展开全部（${items.length}）`}
      </button>)
    }
  }
  if (inTrash) {
    group('trash', <span>回收站</span>)
    appendNotes(visibleNotes)
  } else {
    const section = (id: string, title: string, closed: boolean, toggle: () => void) =>
      group(id, <button className="note-tree-section" aria-expanded={!closed} onClick={toggle}>
        <ChevronRight size={14} />{title}
      </button>)
    if (grouped.pinned.length) {
      if (cleanQuery) group('pinned', <span>置顶</span>)
      else section('pinned', '置顶', pinnedClosed, () => setPinnedClosed(!pinnedClosed))
      if (cleanQuery || !pinnedClosed) appendNotes(grouped.pinned)
    }
    if (!cleanQuery && visibleNotes.length > grouped.pinned.length) {
      section('recent', '最近', recentClosed, () => {
        setRecentClosed(!recentClosed)
        setRecentLimit(folderPreviewLimit)
      })
      for (const note of recent.slice(0, recentLimit)) rows.push({ kind: 'note', note, recent: true })
      if (recent.length > folderPreviewLimit) {
        const more = recentLimit < recent.length
        group('recent-more', <button className="note-tree-item note-tree-more"
          onClick={() => setRecentLimit(more ? recentLimit + folderPreviewLimit : folderPreviewLimit)}>
          {more ? '展开更多' : '收起更多'}
        </button>)
      }
    }
    group('folders', <span>文件夹</span>)
    for (const folder of folders) addGroup(folder)
    addGroup()
  }
  if (!visibleNotes.length && (cleanQuery || inTrash)) {
    group('empty', <span role="status">{cleanQuery ? '没有匹配的笔记' : '回收站是空的'}</span>)
  }
  const directory = <div className="note-directory">
    <label className="search-box">
      <Search size={16} />
      <Input className="inline-input" aria-label="搜索笔记" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={inTrash ? '搜索回收站' : '搜索笔记'} />
      {query && <button className="icon-button" aria-label="清除搜索" onClick={() => setQuery('')}><X size={16} /></button>}
    </label>
    <div className="note-directory-actions">
      <Button className="note-directory-new" variant="ghost" onClick={() => addNote()}><Plus />新建笔记</Button>
      {!inTrash && <Button variant="ghost" size="sm" onClick={() => setFolderPrompt('new')}><FolderPlus />新建文件夹</Button>}
    </div>
    <VirtualNoteList rows={rows} selectedId={editorNote?.id ?? null} onSelect={selectFromBrowser} wrapNote={wrapNote}
      resetKey={`${inTrash}:${cleanQuery}`} revealId={cleanQuery ? null : editorNote?.id} />
    <div className="note-directory-footer">
      <Button variant="ghost" className="note-directory-trash" aria-pressed={inTrash} onClick={() => {
        setQuery('')
        if (inTrash) {
          const previous = beforeTrash.current ? noteById.get(beforeTrash.current) : undefined
          setSelectedId(previous?.id ?? null)
          changeFolder(noteFolder(previous))
        } else {
          beforeTrash.current = editorNote?.id ?? null
          setFolderFilter('trash')
        }
      }}>{inTrash ? <><NotebookPen />返回笔记</> : <><Trash2 />回收站</>}</Button>
      <Dialog>
        <DialogTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="笔记本设置" title="笔记本设置"><Settings2 /></Button></DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>笔记本设置</DialogTitle>
          </DialogHeader>
          <label className="note-spacing-setting">
            <span>中英间空格</span>
            <Switch aria-label="中英文之间自动加空格" checked={autoSpacing} onCheckedChange={setAutoSpacing} />
          </label>
          <label className="color-field">
            <input type="color" aria-label="高光颜色" value={markerColor} onChange={(event) => setHighlightColor(event.target.value)} />
            <span>高光颜色</span>
            <output>{markerColor.toUpperCase()}</output>
          </label>
        </DialogContent>
      </Dialog>
    </div>
  </div>
  const directoryToggle = compact
    ? <SheetTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="笔记列表"><PanelLeft /></Button></SheetTrigger>
    : <Button variant="ghost" size="icon-sm" aria-expanded={!collapsed} aria-label={collapsed ? '展开目录' : '收起目录'} onClick={() => setCollapsed(!collapsed)}><PanelLeft /></Button>

  return <Sheet open={compact && browserOpen} onOpenChange={setBrowserOpen}><section className="page notes-page">
    {!compact && !collapsed && <aside aria-label="笔记目录">{directory}</aside>}
    <div className="editor-pane">
      {undoable && <div className="notes-trash-feedback">
        <span role="status">笔记已移至回收站</span>
        <Button variant="ghost" onClick={undoTrash}>撤销</Button>
        <button className="icon-button" aria-label="关闭删除提示" onClick={() => setTrashed(null)}><X size={16} /></button>
      </div>}
      {editorNote
        ? <NoteEditor key={snapshotEpoch + ":" + editorNote.id}
            markerColor={markerColor} autoSpacing={autoSpacing} directoryToggle={directoryToggle} note={editorNote} folders={folders} inTrash={inTrash}
            focusTitle={newNoteId === editorNote.id} onTitleFocused={clearNewNoteFocus}
            onSave={(patch) => {
              saveNote(editorNote.id, patch)
              if (patch.folderId !== undefined || patch.pinned === false) changeFolder(noteFolder({ ...editorNote, ...patch }))
            }}
            onTrash={() => moveToTrash(editorNote)}
            onRestore={() => restore(editorNote)} onDestroy={() => setDeleteTarget(editorNote)} />
        : <><div className="note-editor-top">{directoryToggle}</div>
          <EmptyState icon={<NotebookPen size={25} />}
            title={cleanQuery ? '没有匹配的笔记' : inTrash ? '回收站是空的' : '暂无笔记'}
            action={!inTrash && (compact || collapsed) ? <Button onClick={() => addNote()}><Plus />新建笔记</Button> : undefined} /></>}
    </div>
    {compact && <SheetContent aria-describedby={undefined} side="left" className="notes-browser-sheet" onCloseAutoFocus={(event) => {
      if (newNoteId) event.preventDefault()
    }}>
      <SheetHeader><SheetTitle>笔记列表</SheetTitle></SheetHeader>
      {directory}
    </SheetContent>}
    {moving && !folderPrompt && <MoveNoteDialog note={moving} folders={folders} onClose={() => setMovingId(null)}
      onMove={(id) => moveNote(moving, id)} onCreate={() => setFolderPrompt('new')} />}
    <PromptDialog open={Boolean(renaming)} title="重命名笔记" initialValue={renaming?.title} confirmLabel="保存"
      onOpenChange={(open) => { if (!open) setRenamingId(null) }} onSubmit={(title) => { if (renaming) saveNote(renaming.id, { title }) }} />
    <PromptDialog open={folderPrompt !== null} onOpenChange={(open) => { if (!open) setFolderPrompt(null) }}
      title={renameTarget ? '重命名文件夹' : '新建文件夹'} initialValue={renameTarget?.name}
      placeholder="文件夹名称" confirmLabel={renameTarget ? '保存' : moving ? '创建并移动' : '创建'} validate={validateFolderName} onSubmit={saveFolder} />
    <ConfirmDialog open={deleteFolderTarget !== null} onOpenChange={(open) => { if (!open) setDeleteFolderTarget(null) }}
      title="删除文件夹？" description={<>删除「<span className="user-content">{deleteFolderTarget?.name}</span>」后，文件夹内的笔记会归入「无文件夹」。已在回收站的笔记仍留在回收站。</>}
      confirmLabel="删除文件夹" destructive icon={<Trash2 />} onConfirm={() => { if (deleteFolderTarget) deleteFolder(deleteFolderTarget) }} />
    <ConfirmDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }} title="永久删除笔记？" description={deleteTarget ? <><span>《</span><span className="user-content">{deleteTarget.title}</span><span>》将被永久删除，此操作无法撤销。</span></> : ''} confirmLabel="永久删除" destructive icon={<Trash2 />} onConfirm={() => { if (deleteTarget) destroy(deleteTarget); setDeleteTarget(null) }} />
  </section></Sheet>
})

const noteTimes = new WeakMap<Note, number>()
function noteTime(note: Note) {
  let value = noteTimes.get(note)
  if (value === undefined) { value = Date.parse(note.updatedAt) || 0; noteTimes.set(note, value) }
  return value
}


function NoteSaveStatus({ deletedAt }: { deletedAt: Note['deletedAt'] }) {
  const { saving, error } = useAppStore()
  return <span className="note-save-status">{deletedAt ? `删除于 ${formatDate(deletedAt, true)}` : error ? '保存异常' : saving ? '正在保存…' : '自动保存'}</span>
}

function NoteEditor({ markerColor, autoSpacing, directoryToggle, note, folders, inTrash, focusTitle, onTitleFocused, onSave, onTrash, onRestore, onDestroy }: { markerColor: string; autoSpacing: boolean; directoryToggle: React.ReactNode; note: Note; folders: NoteFolder[]; inTrash: boolean; focusTitle: boolean; onTitleFocused: () => void; onSave: (patch: Partial<Note>) => void; onTrash: () => void; onRestore: () => void; onDestroy: () => void }) {
  const [operationError, setOperationError] = useState('')
  const [promptKind, setPromptKind] = useState<'link' | 'image-link' | null>(null)
  const [imageSourceOpen, setImageSourceOpen] = useState(false)
  const [captionPosition, setCaptionPosition] = useState<number | null>(null)
  const [formula, setFormula] = useState<{ position?: number; type: 'inlineMath' | 'blockMath'; latex: string } | null>(null)
  const [pendingImport, setPendingImport] = useState<string | null>(null)
  const [titleDraft, setTitleDraft] = useState(note.title)
  const [scrollArea, setScrollArea] = useState<HTMLDivElement | null>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const markdownInput = useRef<HTMLInputElement>(null)
  const saveRef = useRef(onSave)
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const titleDeadline = useRef<ReturnType<typeof setTimeout> | null>(null)
  const contentSaver = useRef<ReturnType<typeof createNoteContentSaver> | null>(null)
  if (!contentSaver.current) contentSaver.current = createNoteContentSaver((content) => saveRef.current({ content }))
  const pendingTitle = useRef<string | null>(null)
  saveRef.current = onSave

  const commitContent = () => contentSaver.current?.flush()
  const clearTitleTimers = () => {
    if (titleTimer.current) clearTimeout(titleTimer.current)
    if (titleDeadline.current) clearTimeout(titleDeadline.current)
    titleTimer.current = titleDeadline.current = null
  }
  const commitTitle = () => {
    clearTitleTimers()
    if (pendingTitle.current === null) return
    const title = pendingTitle.current
    pendingTitle.current = null
    saveRef.current({ title })
  }
  const scheduleTitle = (title: string) => {
    setTitleDraft(title)
    pendingTitle.current = title
    if (titleTimer.current) clearTimeout(titleTimer.current)
    titleTimer.current = setTimeout(commitTitle, 500)
    titleDeadline.current ??= setTimeout(commitTitle, 10_000)
  }
  const editor = useEditor({
    // Creating the editor during render can leave a destroyed instance behind
    // when React abandons or replays the initial render (for example on reload).
    immediatelyRender: false,
    extensions: [StarterKit.configure({ link: false }), Link.configure({ openOnClick: false, autolink: true }), NoteHighlight, NoteImage.configure({ allowBase64: true }), Placeholder.configure({ placeholder: '输入 / 插入内容' }), TaskList, TaskItem.configure({ nested: true }), TableKit.configure({ table: { resizable: true } }), Details.configure({ persist: true, HTMLAttributes: { class: 'note-details' }, renderToggleButton: ({ element, isOpen, node }) => { const label = node.textContent || '折叠内容'; element.setAttribute('aria-label', isOpen ? `收起：${label}` : `展开：${label}`); element.setAttribute('title', isOpen ? '收起内容' : '展开内容') } }), NoteDetailsSummary, DetailsContent, LinkBookmark, InlineMath, BlockMath, Markdown, MarkdownPaste],
    content: note.content,
    editable: !inTrash,
    editorProps: {
      attributes: { class: 'tiptap-editor' },
      handleTextInput: (view, from, to, text) => autoSpacing && spaceNoteInput(view, from, to, text),
      handleDOMEvents: {
        compositionend(view, event) {
          if (autoSpacing) spaceNoteComposition(view, event.data)
          return false
        },
      },
      handleClickOn: (view, _pos, node, nodePos, _event, direct) => {
        if (!direct || inTrash) return false
        const type = node.type.name
        if (type === 'inlineMath' || type === 'blockMath') {
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)))
          setFormula({ position: nodePos, type, latex: node.attrs.latex })
          return true
        }
        if (type === 'image') {
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)))
          setCaptionPosition(nodePos)
          return true
        }
        return false
      },
      handleKeyDown: (view, event) => {
        if (event.key !== 'Enter' || inTrash) return false
        const { selection } = view.state
        if (selection instanceof NodeSelection) {
          const type = selection.node.type.name
          if (type === 'inlineMath' || type === 'blockMath') {
            event.preventDefault()
            setFormula({ position: selection.from, type, latex: selection.node.attrs.latex })
            return true
          }
        }
        if (isImageNodeSelection(selection)) {
          event.preventDefault()
          setCaptionPosition(selection.from)
          return true
        }
        return false
      },
      handleDrop: (view, event) => {
        if (inTrash) return false
        const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith('image/'))
        if (!files.length) return false

        event.preventDefault()
        const dropPosition = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from
        void Promise.all(files.map(readImageFile)).then((sources) => {
          if (!editor || editor.isDestroyed) return
          const position = Math.min(dropPosition, view.state.doc.content.size)
          const images = sources.map((src) => ({ type: 'image', attrs: { src } }))
          editor.chain().focus().insertContentAt(position, images).run()
        }).catch(() => setOperationError('图片保存失败，请重试。'))
        return true
      },
    },
    onCreate: ({ editor: instance }) => contentSaver.current?.reset(instance.state.doc),
    onUpdate: ({ editor: instance, transaction }) => {
      if (transaction.docChanged) {
        contentSaver.current?.schedule(instance.state.doc)
      }
    },
    onBlur: commitContent,
  })

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.setEditable(!inTrash)
  }, [editor, inTrash])

  useEffect(() => setTitleDraft(note.title), [note.title])

  useEffect(() => {
    const commitBeforeSuspend = () => { commitTitle(); commitContent() }
    window.addEventListener('sylunae:flush-editors', commitBeforeSuspend)
    return () => window.removeEventListener('sylunae:flush-editors', commitBeforeSuspend)
  }, [])

  useEffect(() => () => {
    commitTitle()
    commitContent()
  }, [])

  const toolbar = useEditorState({
    editor,
    selector: ({ editor }) => editor && {
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      strike: editor.isActive('strike'),
      highlight: editor.isActive('highlight'),
      heading: editor.isActive('heading', { level: 2 }),
      codeBlock: editor.isActive('codeBlock'),
      code: editor.isActive('code'),
      table: editor.isActive('table'),
      link: noteLinkAtSelection(editor),
      canUndo: editor.can().undo(),
    },
  })
  const toolbarReady = Boolean(toolbar)
  useEffect(() => {
    if (!toolbarReady || !focusTitle || !titleInput.current) return
    titleInput.current.focus()
    titleInput.current.select()
    onTitleFocused()
  }, [toolbarReady, focusTitle, onTitleFocused])
  if (!editor || editor.isDestroyed || !toolbar) return null
  const openFormula = () => {
    const { selection } = editor.state
    if (selection instanceof NodeSelection) {
      const type = selection.node.type.name
      if (type === 'inlineMath' || type === 'blockMath') {
        setFormula({ position: selection.from, type, latex: selection.node.attrs.latex })
        return
      }
    }
    setFormula({ type: 'inlineMath', latex: '' })
  }
  const formulaLatex = formula?.latex.trim() ?? ''
  const formulaNeedsBlock = formula?.type === 'inlineMath' && formulaLatex.includes('\n')
  const saveFormula = () => {
    if (!formula || !formulaLatex || formulaNeedsBlock) return
    const { position, type } = formula
    const saved = position === undefined
      ? editor.commands.insertContent({ type, attrs: { latex: formulaLatex } })
      : editor.commands.command(({ tr }) => {
        const node = tr.doc.nodeAt(position)
        if (node?.type.name !== type) return false
        tr.setNodeMarkup(position, undefined, { latex: formulaLatex })
        return true
      })
    if (saved) setFormula(null)
  }
  const setLink = (url: string) => applyNoteLink(editor, url)
  const openLink = (url: string) => {
    if (!/^https?:\/\//i.test(url)) return
    if (window.sylunae) void window.sylunae.system.openExternal(url).catch(() => setOperationError('无法打开链接，请重试。'))
    else window.open(url, '_blank', 'noopener,noreferrer')
  }
  const addImage = (url: string) => editor.chain().focus().setImage({ src: url }).run()
  const addImageFile = async (file: File) => {
    try {
      const src = await readImageFile(file)
      if (!editor.isDestroyed) { addImage(src); setOperationError('') }
    } catch { setOperationError('图片保存失败，请重试。') }
  }
  const caption = captionPosition === null ? '' : editor.state.doc.nodeAt(captionPosition)?.attrs.caption || ''
  const saveCaption = (value: string) => {
    if (captionPosition === null) return
    editor.chain().focus().command(({ tr }) => {
      const image = tr.doc.nodeAt(captionPosition)
      if (image?.type.name !== 'image') return false
      tr.setNodeMarkup(captionPosition, undefined, { ...image.attrs, caption: value || null })
      return true
    }).run()
  }
  const deleteCaptionedImage = () => {
    if (captionPosition === null) return
    editor.chain().focus().command(({ tr }) => {
      const image = tr.doc.nodeAt(captionPosition)
      if (image?.type.name !== 'image') return false
      tr.delete(captionPosition, captionPosition + image.nodeSize)
      return true
    }).run()
    setCaptionPosition(null)
  }
  const exportMarkdown = async () => {
    try {
      commitTitle()
      commitContent()
      let markdown = editor.getMarkdown()
      const references = new Set(markdown.match(/sylunae-note-asset:[a-f0-9]{64}/g) ?? [])
      for (const reference of references) markdown = markdown.replaceAll(reference, await noteImageDataUrl(reference))
      const file = new Blob([markdownExport(titleDraft, markdown)], { type: 'text/markdown;charset=utf-8' })
      await saveBlob(markdownFileName(titleDraft), file, 'notes-export')
    } catch { setOperationError('导出失败，请确认笔记图片可读取后重试。') }
  }
  const importMarkdown = () => {
    if (pendingImport === null) return
    const imported = splitMarkdownNote(pendingImport)
    editor.commands.setContent(imported.content, { contentType: 'markdown', emitUpdate: false })
    const patch: Partial<Note> = { content: editor.getJSON() }
    if (imported.title) {
      setTitleDraft(imported.title)
      patch.title = imported.title
    }
    contentSaver.current?.reset(editor.state.doc)
    clearTitleTimers()
    pendingTitle.current = null
    onSave(patch)
    setPendingImport(null)
  }
  const action = (title: string, icon: React.ReactNode, run: () => void, pressed: boolean) =>
    <Button size="icon-sm" variant="ghost" aria-label={title} title={title} aria-pressed={pressed} onClick={run}>{icon}</Button>
  const insertDetails = () => editor.chain().focus().setDetails().command(({ tr }) => {
    let detailsPosition: number | null = null
    for (let depth = tr.selection.$from.depth; depth > 0; depth -= 1) {
      if (tr.selection.$from.node(depth).type.name === 'details') {
        detailsPosition = tr.selection.$from.before(depth)
        break
      }
    }
    if (detailsPosition === null) return false
    const details = tr.doc.nodeAt(detailsPosition)
    if (!details) return false
    tr.setNodeMarkup(detailsPosition, undefined, { ...details.attrs, open: true })
    return true
  }).run()

  const commands: NoteCommand[] = [
    { label: '待办列表', keywords: 'todo task', icon: <CheckSquare />, run: () => editor.chain().focus().toggleTaskList().run() },
    { label: '插入表格', keywords: 'table', icon: <Table2 />, disabled: toolbar.table, run: () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { label: '插入图片', keywords: 'image photo', icon: <ImagePlus />, run: () => setImageSourceOpen(true) },
    { label: '插入或编辑公式', keywords: 'math latex', icon: <Sigma />, run: openFormula, disabled: toolbar.codeBlock || toolbar.code },
    { label: '二级标题', keywords: 'h2 heading', icon: <Heading2 />, run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: '项目列表', keywords: 'bullet list', icon: <List />, run: () => editor.chain().focus().toggleBulletList().run() },
    { label: '编号列表', keywords: 'ordered list', icon: <ListOrdered />, run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: '引用', keywords: 'quote', icon: <Quote />, run: () => editor.chain().focus().toggleBlockquote().run() },
    { label: '代码块', keywords: 'code', icon: <Code2 />, run: () => editor.chain().focus().toggleCodeBlock().run() },
    { label: '插入折叠区块', keywords: 'details toggle', icon: <ChevronsUpDown />, run: insertDetails },
    { label: '添加链接', keywords: 'link url', icon: <Link2 />, run: () => setPromptKind('link') },
  ]
  return <div className="note-editor-wrap">
    <div className="note-editor-top">
      {directoryToggle}
      <div className="note-breadcrumb">
        <Select value={note.folderId !== null && folders.some((folder) => folder.id === note.folderId) ? folderKey(note.folderId) : 'unfiled'}
          disabled={inTrash} onValueChange={(value) => onSave({ folderId: value === 'unfiled' ? null : value.slice('folder:'.length) })}>
          <SelectTrigger aria-label="笔记所属文件夹" size="sm"><SelectValue className={note.folderId !== null ? 'user-content' : undefined} /></SelectTrigger>
          <SelectContent><SelectItem value="unfiled">无文件夹</SelectItem>{folders.map((folder) => <SelectItem key={folder.id} value={folderKey(folder.id)}><span className="user-content">{folder.name}</span></SelectItem>)}</SelectContent>
        </Select>
        <span aria-hidden="true">/</span>
        <span className="private-note-title">{titleDraft || '无标题笔记'}</span>
      </div>
      <NoteSaveStatus deletedAt={note.deletedAt} />
      {!inTrash && toolbar.link && <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="链接操作" title="链接操作"><Link2 size={16} /></Button></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem disabled={!/^https?:\/\//i.test(toolbar.link)} onSelect={() => openLink(toolbar.link)}><ExternalLink />打开链接</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setPromptKind('link')}>修改链接</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => removeNoteLink(editor)}>移除链接</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
      {!inTrash && toolbar.table && <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="表格操作" title="表格操作"><Table2 size={16} /></Button></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => editor.chain().focus().addRowAfter().run()}><Rows3 />在下方添加行</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => editor.chain().focus().addColumnAfter().run()}><Columns3 />在右侧添加列</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => editor.chain().focus().deleteRow().run()}>删除当前行</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => editor.chain().focus().deleteColumn().run()}>删除当前列</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => editor.chain().focus().deleteTable().run()}><Trash2 />删除当前表格</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="笔记操作"><MoreHorizontal size={19} /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {inTrash ? <>
            <DropdownMenuItem onSelect={onRestore}><ArchiveRestore />恢复笔记</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onDestroy}><Trash2 />永久删除</DropdownMenuItem>
          </> : <>
            <DropdownMenuItem onSelect={() => onSave({ pinned: !note.pinned })}>{note.pinned ? <PinOff /> : <Pin />}{note.pinned ? '取消置顶' : '置顶'}</DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Plus />插入内容</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {commands.map((command) => <DropdownMenuItem key={command.label} disabled={command.disabled} onSelect={() => { command.run() }}>
                  {command.icon}{command.label}
                </DropdownMenuItem>)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem disabled={!toolbar.canUndo} onSelect={() => { editor.chain().focus().undo().run() }}><Undo2 />撤销编辑</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => markdownInput.current?.click()}><Upload />导入 Markdown</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportMarkdown()}><Download />导出 Markdown</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onTrash}><Trash2 />移至回收站</DropdownMenuItem>
          </>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <div className="note-writing-scroll" ref={setScrollArea}>
      <div className="note-writing-column">
        <Input ref={titleInput} className="inline-input note-title-input" aria-label="笔记标题" value={titleDraft}
          disabled={inTrash} onBlur={commitTitle}
          onChange={(event) => {
            const input = event.nativeEvent as InputEvent
            if (autoSpacing && !input.isComposing && input.inputType === 'insertText') {
              spaceTitleInput(event.currentTarget, input.data)
            }
            scheduleTitle(event.currentTarget.value)
          }}
          onCompositionEnd={(event) => {
            if (!autoSpacing || !event.data) return
            spaceTitleInput(event.currentTarget, event.data)
            scheduleTitle(event.currentTarget.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              editor.commands.focus('start')
            }
          }} placeholder="无标题笔记" />
        <EditorContent className="note-editor-content" editor={editor} />
      </div>
    </div>
    {!inTrash && <>
      {scrollArea && <BubbleMenu editor={editor} className="note-format-menu" role="toolbar" aria-label="文字格式"
        appendTo={() => document.body} updateDelay={75}
        options={{ strategy: 'fixed', placement: 'top', offset: 8, shift: { padding: 8 }, flip: true, scrollTarget: scrollArea ?? window }}
        shouldShow={({ state, view }) => view.hasFocus() && !state.selection.empty && !(state.selection instanceof NodeSelection)}
        onMouseDown={(event) => event.preventDefault()}>
        {action('粗体', <Bold />, () => editor.chain().focus().toggleBold().run(), toolbar.bold)}
        {action('斜体', <Italic />, () => editor.chain().focus().toggleItalic().run(), toolbar.italic)}
        {action('高光', <Highlighter />, () => {
          const chain = editor.chain().focus()
          if (toolbar.highlight) chain.unsetMark('highlight').run()
          else chain.setMark('highlight', { color: markerColor }).run()
        }, toolbar.highlight)}
        {action('删除线', <Strikethrough />, () => editor.chain().focus().toggleStrike().run(), toolbar.strike)}
        {action('二级标题', <Heading2 />, () => editor.chain().focus().toggleHeading({ level: 2 }).run(), toolbar.heading)}
        {action(toolbar.link ? '修改链接' : '添加链接', <Link2 />, () => setPromptKind('link'), Boolean(toolbar.link))}
      </BubbleMenu>}
      <NoteCommands editor={editor} commands={commands} />
    </>}
    <Dialog open={formula !== null} onOpenChange={(open) => { if (!open) setFormula(null) }}>
      {formula && <DialogContent aria-describedby={undefined} size="md" onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (!editor.isDestroyed) editor.commands.focus()
      }}>
        <DialogHeader>
          <DialogTitle>{formula.position === undefined ? '插入公式' : '编辑公式'}</DialogTitle>

        </DialogHeader>
        {formula.position === undefined && <Select value={formula.type} onValueChange={(type: 'inlineMath' | 'blockMath') => setFormula({ ...formula, type })}>
          <SelectTrigger aria-label="公式排版"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="inlineMath">行内公式</SelectItem><SelectItem value="blockMath">独立公式</SelectItem></SelectContent>
        </Select>}
        <Textarea autoFocus aria-label="LaTeX 公式源码" aria-invalid={formulaNeedsBlock || undefined} className="note-math-source" rows={4} spellCheck={false}
          value={formula.latex} onChange={(event) => setFormula({ ...formula, latex: event.target.value })} />
        {formulaNeedsBlock && <p className="prompt-error">多行 LaTeX 请输入独立公式。</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setFormula(null)}>取消</Button>
          <Button disabled={!formulaLatex || formulaNeedsBlock} onClick={saveFormula}>{formula.position === undefined ? '插入' : '保存'}</Button>
        </DialogFooter>
      </DialogContent>}
    </Dialog>
    {operationError && <div className="notice" role="alert">{operationError}</div>}
    <input ref={markdownInput} hidden type="file" onClick={filePicker('notes-markdown')} accept="text/markdown,.md,.markdown,text/plain,.txt" onChange={(event) => { const file = event.target.files?.[0]; if (file) void file.text().then(setPendingImport); event.currentTarget.value = '' }} />
    <PromptDialog open={promptKind === 'link'} onOpenChange={(open) => { if (!open) setPromptKind(null) }} title={toolbar.link ? '修改链接' : '添加链接'} initialValue={toolbar.link || 'https://'} placeholder="https://example.com" confirmLabel="应用链接" validate={(value) => /^https?:\/\/[^\s]+$/i.test(value) ? null : '请输入完整的 HTTP 或 HTTPS 链接'} onSubmit={setLink} />
    <Dialog open={imageSourceOpen} onOpenChange={setImageSourceOpen}><DialogContent aria-describedby={undefined} className="image-source-dialog"><DialogHeader><DialogTitle>插入图片</DialogTitle></DialogHeader><div className="image-source-actions"><Button variant="outline" className="button" onClick={() => { setImageSourceOpen(false); setPromptKind('image-link') }}><Link2 size={17} />使用图片链接</Button><Button className="button" onClick={() => imageInput.current?.click()}><Folder size={17} />从文件夹选择</Button></div><input ref={imageInput} hidden type="file" onClick={filePicker('notes-image')} accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) { setImageSourceOpen(false); void addImageFile(file) } event.currentTarget.value = '' }} /></DialogContent></Dialog>
    <PromptDialog open={promptKind === 'image-link'} onOpenChange={(open) => { if (!open) setPromptKind(null) }} title="通过链接插入图片" placeholder="https://example.com/image.png" confirmLabel="插入图片" validate={(value) => /^https:\/\//i.test(value) ? null : '请输入 HTTPS 图片地址'} onSubmit={addImage} />
    <PromptDialog open={captionPosition !== null} onOpenChange={(open) => { if (!open) setCaptionPosition(null) }} title="图片说明" description="留空将移除说明。" initialValue={caption} placeholder="输入图片说明" confirmLabel="保存说明" destructiveLabel="删除图片" allowEmpty onSubmit={saveCaption} onDestructive={deleteCaptionedImage} />
    <ConfirmDialog open={pendingImport !== null} onOpenChange={(open) => { if (!open) setPendingImport(null) }} title="导入 Markdown？" description="将用导入文件替换当前笔记的正文；若文件以一级标题开头，笔记标题也会同步更新。" confirmLabel="导入并替换" icon={<Upload size={20} />} onConfirm={importMarkdown} />
  </div>
}
