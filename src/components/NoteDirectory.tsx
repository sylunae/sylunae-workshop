import { useState, type ReactNode, type HTMLAttributes } from 'react'
import { Check, Folder, FolderPlus, MoreHorizontal } from 'lucide-react'
import type { Note, NoteFolder } from '../shared/types'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './ui/dropdown-menu'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Button } from './ui/button'

export function DirectoryEntry({ label, actions, children, ...props }: HTMLAttributes<HTMLDivElement> & {
  label: string
  actions: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return <div {...props} className="note-tree-entry" onContextMenu={(event) => {
    event.preventDefault()
    setOpen(true)
  }}>
    {children}
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button className="icon-button" aria-label={label}><MoreHorizontal size={17} /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="note-entry-menu" align="end">{actions}</DropdownMenuContent>
    </DropdownMenu>
  </div>
}

export function MoveNoteDialog({ note, folders, onMove, onCreate, onClose }: {
  note: Note
  folders: NoteFolder[]
  onMove: (folderId: string | null) => void
  onCreate: () => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const destinations = [{ id: null, name: '无文件夹' }, ...folders]
    .filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()))
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle>移动笔记</DialogTitle></DialogHeader>
      <div className="private-note-title truncate">{note.title || '无标题笔记'}</div>
      <Input aria-label="搜索文件夹" placeholder="搜索文件夹" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="note-move-list">
        {destinations.map(({ id, name }) => <Button key={id === null ? 'unfiled' : `folder:${id}`} variant="ghost"
          disabled={id === note.folderId} onClick={() => onMove(id)}>
          <Folder /><span className="user-content truncate">{name}</span>
          {id === note.folderId && <Check aria-label="当前位置" />}
        </Button>)}
        {!destinations.length && <p role="status">没有匹配的文件夹</p>}
      </div>
      <Button variant="outline" onClick={onCreate}><FolderPlus />新建文件夹并移动</Button>
    </DialogContent>
  </Dialog>
}
