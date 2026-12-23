import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/core'
import { Popover, PopoverAnchor, PopoverContent } from './ui/popover'
import { Button } from './ui/button'

export interface NoteCommand {
  label: string
  icon: ReactNode
  keywords: string
  run: () => void
  disabled?: boolean
}

function slashAtCursor(editor: Editor) {
  const { empty, $from } = editor.state.selection
  if (!empty || !$from.parent.isTextblock || editor.isActive('codeBlock') || editor.isActive('code')) return null
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 32), $from.parentOffset, '', '\uFFFC')
  const match = before.match(/(?:^|\s)(\/[^\s/]{0,24})$/u)
  if (!match) return null
  return { from: $from.pos - match[1].length, to: $from.pos, query: match[1].slice(1).toLowerCase() }
}

// Keep the slash as ordinary note text until a command is actually chosen.
export function NoteCommands({ editor, commands }: { editor: Editor; commands: NoteCommand[] }) {
  const [range, setRange] = useState<ReturnType<typeof slashAtCursor>>(null)
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const anchor = useRef({
    getBoundingClientRect: () => {
      if (editor.isDestroyed) return new DOMRect()
      const { left, top, bottom } = editor.view.coordsAtPos(editor.state.selection.from)
      return new DOMRect(left, top, 1, bottom - top)
    },
  })

  useEffect(() => {
    const update = ({ transaction }: { transaction: import('@tiptap/pm/state').Transaction }) => {
      if (!transaction.docChanged && !transaction.selectionSet) return
      setRange(transaction.docChanged && editor.isEditable ? slashAtCursor(editor) : null)
      setIndex(0)
    }
    editor.on('transaction', update)
    return () => { editor.off('transaction', update) }
  }, [editor])

  const items = range ? commands.filter(({ label, keywords, disabled }) => !disabled && (label + keywords).includes(range.query)) : []
  const run = (item: NoteCommand) => {
    const current = slashAtCursor(editor)
    if (!current || current.from !== range?.from || current.to !== range.to) return
    setRange(null)
    if (editor.commands.deleteRange({ from: current.from, to: current.to })) item.run()
  }
  useLayoutEffect(() => {
    if (!items.length) return
    list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' })
    const surface = editor.view.dom
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing || editor.view.composing) return
      if (event.key === 'Escape') setRange(null)
      else if (event.key === 'ArrowDown') setIndex((index + 1) % items.length)
      else if (event.key === 'ArrowUp') setIndex((index + items.length - 1) % items.length)
      else if (event.key === 'Enter' && items[index]) run(items[index])
      else return
      event.stopPropagation()
      event.preventDefault()
    }
    surface.addEventListener('keydown', handleKey, true)
    return () => surface.removeEventListener('keydown', handleKey, true)
  })
  if (!items.length) return null
  return <Popover open onOpenChange={(open) => { if (!open) setRange(null) }}>
    <PopoverAnchor virtualRef={anchor} />
    <PopoverContent className="note-commands" align="start" collisionPadding={12} hideWhenDetached
      onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}
      onPointerDownOutside={() => setRange(null)} aria-label="插入内容">
      <div role="listbox" aria-label="笔记命令" ref={list}>
        {items.map((item, i) => <Button key={item.label} role="option" aria-selected={index === i} variant="ghost"
          onMouseDown={(event) => event.preventDefault()} onClick={() => run(item)}>
          {item.icon}{item.label}
        </Button>)}
      </div>
    </PopoverContent>
  </Popover>
}
