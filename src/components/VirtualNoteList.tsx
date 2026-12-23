import { memo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Note } from '../shared/types'

export type DirectoryRow =
  | { kind: 'note'; note: Note }
  | { kind: 'group'; id: string; content: ReactNode }

export const VirtualNoteList = memo(function VirtualNoteList({ rows, selectedId, onSelect, resetKey, revealId }: {
  rows: DirectoryRow[]
  selectedId: string | null
  onSelect: (id: string) => void
  resetKey: string
  revealId?: string | null
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(600)
  const rowHeight = 38
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(() => setHeight(element.clientHeight))
    observer.observe(element)
    setHeight(element.clientHeight)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0
    setScrollTop(0)
  }, [resetKey])
  const lastReveal = useRef<string | null>(null)
  useEffect(() => {
    const element = viewport.current
    // Expanding a different folder must not scroll the directory back to the editor.
    if (!revealId) { lastReveal.current = null; return }
    if (!element || lastReveal.current === revealId) return
    const revealIndex = rows.findIndex((row) => row.kind === 'note' && row.note.id === revealId)
    if (revealIndex < 0) return
    lastReveal.current = revealId
    const top = revealIndex * rowHeight
    if (top < element.scrollTop || top + rowHeight > element.scrollTop + element.clientHeight) {
      element.scrollTop = top
      setScrollTop(element.scrollTop)
    }
  }, [rows, revealId])
  const start = Math.min(Math.max(0, rows.length - 1), Math.max(0, Math.floor(scrollTop / rowHeight) - 6))
  const end = Math.min(rows.length, start + Math.ceil(height / rowHeight) + 12)
  return <div ref={viewport} className="virtual-note-list" onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)} style={{ '--note-row-height': `${rowHeight}px` } as CSSProperties}>
    <div aria-hidden="true" style={{ height: start * rowHeight }} />
    {rows.slice(start, end).map((row) => row.kind === 'group'
      ? <div className="note-tree-group" key={`group:${row.id}`}>{row.content}</div>
      : <NoteListItem key={row.note.id} note={row.note} selected={selectedId === row.note.id} onSelect={onSelect} />)}
    <div aria-hidden="true" style={{ height: (rows.length - end) * rowHeight }} />
  </div>
})

const NoteListItem = memo(function NoteListItem({ note, selected, onSelect }: { note: Note; selected: boolean; onSelect: (id: string) => void }) {
  return <button type="button" className="note-tree-item" aria-current={selected || undefined} onClick={() => onSelect(note.id)}>
    <span className={note.title ? 'private-note-title' : undefined}>{note.title || '无标题笔记'}</span>
  </button>
})
