// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BodyTool } from '../components/BodyTool'
import { createDefaultSnapshot } from '../shared/defaults'
import { applyPartialBackup, createBackup, createPartialBackup, parseBackup, parsePartialBackup } from '../data/backup'
import { changedSnapshotSections } from '../data/snapshotSections'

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

it.each(['light', 'dark'])('logs only committed changes and shows per-metric history in %s mode', theme => {
  if (theme === 'dark') document.documentElement.classList.add('dark')
  const initial = snapshot
  render(<BodyTool />)
  const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
  const click = (label: string) => fireEvent.click(screen.getByText(label))
  click('记录数据')
  fill('体重当前值', '65.5')
  fill('体重目标值', '62')
  fill('体脂率当前值', '101')
  click('保存')
  expect(snapshot.bodyRecords).toHaveLength(0)
  fill('体脂率当前值', '20')
  click('保存')
  expect(snapshot.bodyRecords).toHaveLength(3)
  expect(changedSnapshotSections(initial, snapshot)).toEqual({ bodyRecords: snapshot.bodyRecords })
  click('体重')
  click('保存')
  expect(snapshot.bodyRecords).toHaveLength(3)
  click('体重')
  fill('体重当前值', '64')
  fill('体重目标值', '')
  click('保存')
  click('体重')
  expect(screen.getByText(/65.5 kg → 64 kg/)).toBeTruthy()
  expect(screen.getByText(/62 kg → 已清空/)).toBeTruthy()
  expect(screen.queryByText(/20 %/)).toBeNull()
  expect(snapshot.bodyRecords).toHaveLength(5)
})

it('round trips records and accepts backups from before the tool existed', () => {
  snapshot.bodyRecords = [{ metric: 'weight', field: 'current', value: 65, at: new Date().toISOString() }]
  const full = JSON.stringify(createBackup(snapshot))
  expect(parseBackup(full).snapshot.bodyRecords).toEqual(snapshot.bodyRecords)
  const partial = JSON.stringify(createPartialBackup(snapshot, 'tools'))
  expect(applyPartialBackup(createDefaultSnapshot(), parsePartialBackup(partial)).bodyRecords).toEqual(snapshot.bodyRecords)
  const legacy = (source: string) => JSON.stringify(JSON.parse(source), (key, value) => key === 'bodyRecords' ? undefined : value)
  expect(parseBackup(legacy(full)).snapshot.bodyRecords).toEqual([])
  expect(applyPartialBackup(snapshot, parsePartialBackup(legacy(partial))).bodyRecords).toEqual(snapshot.bodyRecords)
})
