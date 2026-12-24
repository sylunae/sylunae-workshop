// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { BodyTool } from '../components/BodyTool'
import { NzTool } from '../components/NzTool'
import { Button } from '../components/ui/button'
import { Popover, PopoverTrigger } from '../components/ui/popover'
import { Tooltip, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip'
import { DropdownMenu, DropdownMenuTrigger } from '../components/ui/dropdown-menu'
import { createDefaultSnapshot } from '../shared/defaults'

vi.mock('../app/AppStore', () => ({ useAppStore: () => ({ snapshot: createDefaultSnapshot() }) }))

const styles = readFileSync('src/styles.css', 'utf8')
const sheet = document.createElement('style')
beforeEach(() => {
  // jsdom does not resolve var() in computed dimensions. Use the stylesheet's
  // default token values while keeping the production selectors intact.
  sheet.textContent = styles.replace(/^@import .*$/gm, '').replace(/var\((--control-[\w-]+)\)/g, (original, token) =>
    styles.match(new RegExp(token + ': ([^;]+);'))?.[1] ?? original)
  document.head.append(sheet)
})
afterEach(() => {
  cleanup()
  sheet.remove()
  document.documentElement.classList.remove('dark')
  delete document.documentElement.dataset.platform
})

function expectControl(element: HTMLElement) {
  const style = getComputedStyle(element)
  expect(style.height).toBe('38px')
  expect(style.borderRadius).toBe('9px')
}

it.each(['light', 'dark'])('keeps tool actions on the shared size in %s mode', theme => {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.dataset.platform = 'electron'
  render(<><BodyTool /><NzTool onBody={() => {}} /></>)
  const button = (name: string) => screen.getByRole('button', { name })
  expectControl(button('身体档案'))
  expectControl(button('记录数据'))
  expectControl(screen.getByRole('link', { name: '身材记录' }))
  expectControl(button('前一天'))
  expectControl(button('后一天'))
  fireEvent.click(button('后一天'))
  expectControl(button('今天'))
  fireEvent.mouseDown(screen.getByText('技能'), { button: 0 })
  expectControl(screen.getAllByText('安排到今天')[0])
})

it('keeps trigger semantics without dropping control sizing or enlarging explicit compact buttons', () => {
  render(<>
    <Popover><PopoverTrigger asChild><Button variant="outline">选日期</Button></PopoverTrigger></Popover>
    <TooltipProvider><Tooltip><TooltipTrigger asChild><Button>提示</Button></TooltipTrigger></Tooltip></TooltipProvider>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="secondary">菜单</Button></DropdownMenuTrigger></DropdownMenu>
    <Button size="sm">紧凑</Button>
  </>)
  for (const label of ['选日期', '提示', '菜单']) {
    const button = screen.getByText(label)
    expect(button.dataset.slot).toMatch(/-trigger$/)
    expectControl(button)
  }
  expect(getComputedStyle(screen.getByText('紧凑')).height).not.toBe('38px')
})
