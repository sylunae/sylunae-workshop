// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act, createRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PageFind } from '../components/PageFind'
import { findPageText } from '../lib/pageFind'

let narrow = false
beforeEach(() => {
  narrow = false
  vi.stubGlobal('matchMedia', () => ({ matches: narrow, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each([
  { android: true, narrowViewport: false },
  { android: false, narrowViewport: true },
])('opens from the launcher and restores focus ($android, $narrowViewport)', ({ android, narrowViewport }) => {
  narrow = narrowViewport
  const content = createRef<HTMLElement>()
  render(<>
    <main ref={content} />
    <PageFind content={content} android={android} pageKey="home" />
  </>)
  const button = screen.getByRole('button', { name: '页内查找' })
  button.focus()
  fireEvent.click(button)
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '页内查找' }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('search')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '页内查找' }))
})

it('matches across inline formatting with literal punctuation and skips collapsed or hidden text', () => {
  const { container } = render(<main>
    <p>目标 <strong style={{ display: 'inline' }}>[A]</strong> 目标 [a]</p>
    <p hidden>目标 [a]</p>
    <details><summary>展开</summary><p>目标 [a]</p></details>
    <p>目标</p><p>[a]</p>
    <div data-page-find-ui>目标 [a]</div>
  </main>)
  const results = findPageText(container.querySelector('main')!, '目标 [a]')
  expect(results.map(String)).toEqual(['目标 [A]', '目标 [a]'])
})

it('starts at the visible match, wraps navigation, and closes from Escape', () => {
  vi.useFakeTimers()
  const rect = (top: number) => new DOMRect(0, top, 100, 20)
  const getClientRects = function (this: Range) {
    return [rect(this.startContainer.parentElement?.dataset.top === 'visible' ? 120 : -300)]
  }
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: getClientRects })
  const content = createRef<HTMLElement>()
  try {
    render(<>
      <main ref={content}><p>丝月</p><p data-top="visible">丝月</p></main>
      <PageFind content={content} android={false} pageKey="notes" />
    </>)
    expect(screen.queryByRole('button', { name: '页内查找' })).toBeNull()
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true })
    const input = screen.getByRole('textbox', { name: '页内查找' })
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: '丝月' } })
    act(() => { vi.advanceTimersByTime(100) })
    expect(screen.getByRole('status').textContent).toBe('2 / 2')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('status').textContent).toBe('1 / 2')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(screen.getByRole('status').textContent).toBe('2 / 2')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('search')).toBeNull()
  } finally {
    Reflect.deleteProperty(Range.prototype, 'getClientRects')
  }
})
