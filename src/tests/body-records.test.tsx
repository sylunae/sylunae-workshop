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

it('keeps old targets in history without offering or overwriting reference targets', () => {
  const old = { metric: 'height', field: 'target', value: 180, at: '2025-01-01T00:00:00.000Z' } as const
  snapshot.bodyRecords = [old]
  render(<BodyTool />)
  const click = (label: string) => fireEvent.click(screen.getByText(label))
  click('记录数据')
  expect(screen.queryByLabelText('身高目标值')).toBeNull()
  expect(screen.queryByLabelText('骨骼肩宽目标值')).toBeNull()
  expect(screen.getByLabelText('胸围目标值')).toBeTruthy()
  const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
  fill('腰围当前值', '72')
  fill('臀围当前值', '90')
  fill('身高当前值', '160')
  fill('腰围目标值', '70')
  click('保存')
  expect(snapshot.bodyRecords).toHaveLength(5)
  expect(snapshot.bodyRecords.at(-1)).toEqual(old)
  expect(screen.getByText('0.800')).toBeTruthy()
  expect(screen.getByText('0.450')).toBeTruthy()
  click('身高')
  expect(screen.queryByLabelText('身高目标值')).toBeNull()
  expect(screen.getByText(/目标值.*180 cm/)).toBeTruthy()
  click('取消')
  click('腰臀比')
  expect(screen.getByText('72 ÷ 90 = 0.800')).toBeTruthy()
  click('关闭')
  click('腰围')
  fill('腰围当前值', '')
  click('保存')
  expect(screen.queryByText('0.800')).toBeNull()
  expect(screen.queryByText('0.450')).toBeNull()
  click('腰高比')
  expect(screen.getByText('72 ÷ 160 = 0.450')).toBeTruthy()
})

it('saves the profile independently, cancels edits and restores it with backups', () => {
  snapshot.bodyProfile = { sex: 'unset', birthDate: '1990-02-03' }
  const original = snapshot
  render(<BodyTool />)
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  click('身体档案')
  fireEvent.keyDown(screen.getByRole('tab', { name: '女性' }), { key: 'Enter' })
  click('保存')
  expect(changedSnapshotSections(original, snapshot)).toEqual({ bodyProfile: { sex: 'female', birthDate: '1990-02-03' } })
  click('身体档案')
  fireEvent.keyDown(screen.getByRole('tab', { name: '男性' }), { key: 'Enter' })
  click('取消')
  expect(snapshot.bodyProfile?.sex).toBe('female')
  const full = JSON.stringify(createBackup(snapshot))
  const partial = JSON.stringify(createPartialBackup(snapshot, 'tools'))
  expect(parseBackup(full).snapshot.bodyProfile).toEqual(snapshot.bodyProfile)
  expect(applyPartialBackup(createDefaultSnapshot(), parsePartialBackup(partial)).bodyProfile).toEqual(snapshot.bodyProfile)
  const legacy = (source: string) => JSON.stringify(JSON.parse(source), (key, value) => key === 'bodyProfile' ? undefined : value)
  expect(parseBackup(legacy(full)).snapshot.bodyProfile).toBeNull()
  expect(applyPartialBackup(snapshot, parsePartialBackup(legacy(partial))).bodyProfile).toEqual(snapshot.bodyProfile)
  expect(() => parseBackup(full.replace('1990-02-03', '1990-02-30'))).toThrow()
})

it('compares only consecutive complete ratios', () => {
  snapshot.bodyRecords = [
    { metric: 'waist', field: 'current', value: 75, at: '2026-02-02T12:00:00Z' },
    { metric: 'waist', field: 'current', value: 80, at: '2026-02-01T12:00:00Z' },
    { metric: 'hips', field: 'current', value: 100, at: '2026-02-01T12:00:00Z' },
  ]
  render(<BodyTool />)
  fireEvent.click(screen.getByText('腰臀比'))
  expect(screen.getByText('上次 0.800 → 本次 0.750')).toBeTruthy()
})
