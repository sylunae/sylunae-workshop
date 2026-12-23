import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { findPageText, nearestPageMatch, revealPageMatch } from '../lib/pageFind'
import { useMediaQuery } from '../lib/useMediaQuery'
import { Button } from './ui/button'
import { Input } from './ui/input'

const dialogSelector = ':is([role="dialog"], [role="alertdialog"])'
const allHighlights = 'page-find-matches'
const activeHighlight = 'page-find-current'

export function PageFind({ content, android, pageKey }: { content: RefObject<HTMLElement | null>; android: boolean; pageKey: string }) {
  const narrow = useMediaQuery('(max-width: 760px)')
  const [dialog, setDialog] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [composing, setComposing] = useState(false)
  const [position, setPosition] = useState({ index: -1, total: 0 })
  const input = useRef<HTMLInputElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const matches = useRef<Range[]>([])
  const current = useRef(-1)

  useLayoutEffect(() => {
    const updateDialog = () => {
      const dialogs = document.querySelectorAll<HTMLElement>(`${dialogSelector}[data-state="open"]`)
      const top = dialogs.item(dialogs.length - 1)
      setDialog(top)
      if (top) observer.observe(top, { attributes: true, attributeFilter: ['data-state'] })
    }
    const observer = new MutationObserver(updateDialog)
    observer.observe(document.body, { childList: true })
    updateDialog()
    return () => observer.disconnect()
  }, [])

  const activate = useCallback((index: number, reveal: boolean) => {
    current.current = index
    setPosition({ index, total: matches.current.length })
    const match = matches.current[index]
    CSS.highlights?.delete(activeHighlight)
    if (!match || !bar.current) return
    if (CSS.highlights) {
      const highlight = new Highlight(match)
      highlight.priority = 1
      CSS.highlights.set(activeHighlight, highlight)
    }
    if (reveal) revealPageMatch(match, bar.current)
  }, [])

  useLayoutEffect(() => {
    const root = dialog ?? content.current
    if (!open || !root || !query || composing) return

    const refresh = (initial: boolean) => {
      if (!bar.current) return
      const previous = matches.current[current.current]
      const results = findPageText(root, query)
      matches.current = results
      if (CSS.highlights) {
        const highlight = new Highlight()
        for (const range of results) highlight.add(range)
        CSS.highlights.set(allHighlights, highlight)
      }
      const retained = previous ? results.findIndex((range) =>
        range.startContainer === previous.startContainer && range.startOffset === previous.startOffset) : -1
      activate(retained >= 0 ? retained : nearestPageMatch(results, bar.current), initial || !previous)
    }

    // Updates to the current page are coalesced without observing the search bar itself.
    let timer: number | undefined
    const observer = new MutationObserver((records) => {
      if (records.every(({ target }) => bar.current?.contains(target))) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => refresh(false), 100)
    })
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'inert', 'open', 'class'] })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-private-mode'] })
    timer = window.setTimeout(() => refresh(true), 80)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
      CSS.highlights?.delete(allHighlights)
      CSS.highlights?.delete(activeHighlight)
      matches.current = []
      current.current = -1
      setPosition({ index: -1, total: 0 })
    }
  }, [activate, composing, content, dialog, open, pageKey, query])

  const show = useCallback(() => {
    if (!open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      // Keep focus in the same touch gesture so Android can open its keyboard.
      flushSync(() => setOpen(true))
    }
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }, [open])

  const close = useCallback(() => {
    const restoreFocus = bar.current?.contains(document.activeElement)
    flushSync(() => {
      setOpen(false)
      setComposing(false)
    })
    if (restoreFocus) {
      const previous = returnFocus.current
      const target = previous?.isConnected && previous !== document.body ? previous : trigger.current
      target?.focus({ preventScroll: true })
    }
    returnFocus.current = null
  }, [])

  const move = useCallback((direction: number) => {
    const total = matches.current.length
    if (!total) return
    if (android && document.activeElement === input.current) input.current?.blur()
    activate((current.current + direction + total) % total, true)
  }, [activate, android])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      const find = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f'
      if (!find && !(open && (event.key === 'Escape' || event.key === 'F3'))) return
      event.preventDefault()
      event.stopPropagation()
      if (find) show()
      else if (event.key === 'Escape') close()
      else move(event.shiftKey ? -1 : 1)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [close, move, open, show])

  const controls = open ? <div ref={bar} className="page-find-bar" role="search" aria-label="页内查找" data-page-find-ui data-page-find-bar>
    <Input className="inline-input" ref={input} type="text" aria-label="页内查找" autoComplete="off" spellCheck={false} enterKeyHint="search"
      placeholder="查找页内文字" value={query} onChange={(event) => setQuery(event.target.value)}
      onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing || composing) return
        event.preventDefault()
        if (android) {
          input.current?.blur()
          activate(current.current, true)
        } else move(event.shiftKey ? -1 : 1)
      }} />
    <span className="page-find-count" role="status">{query && !composing && (position.total ? `${position.index + 1} / ${position.total}` : '无匹配')}</span>
    <Button type="button" variant="ghost" size="icon" aria-label="上一个匹配" title="上一个匹配" disabled={!position.total} onClick={() => move(-1)}><ChevronUp /></Button>
    <Button type="button" variant="ghost" size="icon" aria-label="下一个匹配" title="下一个匹配" disabled={!position.total} onClick={() => move(1)}><ChevronDown /></Button>
    <Button type="button" variant="ghost" size="icon" aria-label="关闭查找" title="关闭查找" onClick={close}><X /></Button>
  </div> : null

  const compactLauncher = narrow && !dialog
  const launcher = (narrow || android) && !open && (!dialog || dialog.matches('.settings-drawer, .settings-modal, .legal-dialog')) && <Button ref={trigger} type="button" variant="outline" size="icon"
    className={compactLauncher ? 'page-find-trigger mobile-menu' : 'page-find-trigger'}
    aria-label="页内查找" onClick={show} data-page-find-ui><Search className={compactLauncher ? 'size-5' : undefined} /></Button>

  return dialog
    ? createPortal(<div className="dialog-page-find" data-page-find-ui>{controls}{launcher}</div>, dialog)
    : <>{controls}{launcher}</>
}
