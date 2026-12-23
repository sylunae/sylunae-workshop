// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NzTool } from '../components/NzTool'
import { createDefaultSnapshot } from '../shared/defaults'
import { dayAt, dayInfo, newPlan, progress } from '../shared/nzPlan'
import { applyPartialBackup, createBackup, createPartialBackup, parseBackup, parsePartialBackup } from '../data/backup'
import { changedSnapshotSections } from '../data/snapshotSections'
import { readWorkspaceRoute, workspaceHref } from '../app/workspaceRoutes'

let snapshot = createDefaultSnapshot()
vi.mock('../app/AppStore', () => ({
  useAppStore: () => ({
    snapshot,
    update: (recipe: (state: typeof snapshot) => typeof snapshot) => { snapshot = recipe(snapshot) },
  }),
}))
afterEach(() => {
  cleanup()
  document.documentElement.classList.remove('dark')
  snapshot = createDefaultSnapshot()
})

it.each(['light', 'dark'])('tracks a local session, edits, undo and future days in %s', theme => {
  if (theme === 'dark') document.documentElement.classList.add('dark')
  expect(readWorkspaceRoute(workspaceHref('tools', 'nz'))).toEqual({ tool: 'tools', view: 'nz' })
  const initial = snapshot
  const ui = <NzTool onBody={() => {}} />
  const view = render(ui)
  const refresh = () => view.rerender(<NzTool onBody={() => {}} />)
  const check = () => screen.getByRole('checkbox', { name: '清洁与护理' })
  expect(snapshot.nzPlan).toBeNull()
  fireEvent.click(check())
  refresh()
  expect(changedSnapshotSections(initial, snapshot)).toEqual({ nzPlan: snapshot.nzPlan })
  expect(check().getAttribute('aria-checked')).toBe('true')
  fireEvent.click(check())
  refresh()
  expect(check().getAttribute('aria-checked')).toBe('false')
  fireEvent.click(screen.getByLabelText('编辑专项与复盘'))
  fireEvent.change(screen.getByLabelText('专项'), { target: { value: '练习 A' } })
  fireEvent.click(screen.getByText('保存'))
  refresh()
  expect(screen.getByRole('checkbox', { name: '练习 A' })).toBeTruthy()
  fireEvent.click(screen.getByLabelText('后一天'))
  expect(check().hasAttribute('disabled')).toBe(true)
  fireEvent.mouseDown(screen.getByText('技能'), { button: 0 })
  fireEvent.click(screen.getByText('确定眉形'))
  refresh()
  expect(snapshot.nzPlan?.levels['眉妆']).toBe(2)
  fireEvent.click(screen.getAllByText('安排到今天')[0])
  fireEvent.click(screen.getByText('保存'))
  refresh()
  expect(screen.getByRole('checkbox', { name: '眉妆 · 左右协调' })).toBeTruthy()
})

it('keeps local dates across the year and counts only active days and recent looks', () => {
  const plan = newPlan('2026-12-31')
  expect(dayAt(plan.start, 1)).toBe('2027-01-01')
  expect(dayInfo(plan, '2027-01-05').full).toBe(true)
  expect(dayInfo(plan, '2027-01-30').stage).toBe('每周专项')
  for (const i of [0, 29, 30, 32]) plan.entries[dayAt(plan.start, i)] = { focus: 'A', done: ['look'], note: '' }
  expect(progress(plan, dayAt(plan.start, 31))).toEqual({ days: 3, looks: 2, streak: 2 })
})

it('round trips full and tools backups, including older versions', () => {
  snapshot.nzPlan = newPlan('2026-12-31')
  snapshot.nzPlan.entries['2026-12-31'] = { focus: 'A', done: ['focus'], note: 'B' }
  const full = JSON.stringify(createBackup(snapshot))
  const tools = JSON.stringify(createPartialBackup(snapshot, 'tools'))
  const legacy = (s: string) => JSON.stringify(JSON.parse(s), (k, v) => k === 'nzPlan' ? undefined : v)
  expect(parseBackup(full).snapshot.nzPlan).toEqual(snapshot.nzPlan)
  expect(applyPartialBackup(createDefaultSnapshot(), parsePartialBackup(tools)).nzPlan).toEqual(snapshot.nzPlan)
  expect(parseBackup(legacy(full)).snapshot.nzPlan).toBeNull()
  expect(applyPartialBackup(snapshot, parsePartialBackup(legacy(tools))).nzPlan).toEqual(snapshot.nzPlan)
})
