// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppStoreProvider, useAppStore } from '../app/AppStore'
import { TasksPage, type TaskView } from '../pages/TasksPage'
import { createDefaultSnapshot } from '../shared/defaults'
import type { QuickTodo, RecurringTodo } from '../shared/types'

const storage = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }))
vi.mock('../data/repository', () => ({ repository: storage }))
vi.mock('../pages/GoalsPage', () => ({ GoalsPage: () => null }))
vi.mock('canvas-confetti', () => ({ default: { create: () => vi.fn() } }))

const timestamp = new Date().toISOString()
const base: QuickTodo = { id: 'medium', title: '普通事项', priority: 'medium', dueDate: '', completed: false, completedAt: null, createdAt: timestamp, updatedAt: timestamp }
const routine: RecurringTodo = { id: 'routine', title: '每日拉伸', priority: 'low', frequency: 'daily', startDate: '2020-01-01', paused: false, createdAt: timestamp, updatedAt: timestamp }
let store: ReturnType<typeof useAppStore>
function TestPage({ view = 'todos' }: { view?: TaskView }) { store = useAppStore(); return <TasksPage view={view} onViewChange={() => undefined} /> }

async function open() {
  const snapshot = createDefaultSnapshot()
  snapshot.todos = [base, { ...base, id: 'high', title: '重要事项', priority: 'high' }, { ...base, id: 'low', title: '稍后处理', priority: 'low' }, { ...base, id: 'done', title: '已经完成', priority: 'high', completed: true, completedAt: timestamp }]
  snapshot.recurringTodos = [routine]
  storage.load.mockResolvedValue(snapshot)
  let rendered!: ReturnType<typeof render>
  await act(async () => { rendered = render(<AppStoreProvider><TestPage /></AppStoreProvider>) })
  return rendered
}

describe('todo priority controls', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    HTMLElement.prototype.scrollTo = vi.fn()
    storage.save.mockResolvedValue(undefined)
  })
  afterEach(cleanup)

  it('toggles progress ahead of priority, persists it, and clears it on completion', async () => {
    const rendered = await open()
    const titles = () => [...document.querySelectorAll<HTMLInputElement>('.quick-list .todo-copy input')].map((input) => input.value)
    fireEvent.click(screen.getByRole('button', { name: '稍后处理：标记为正在进行中' }))
    expect(titles()).toEqual(['稍后处理', '重要事项', '普通事项', '已经完成'])
    expect(screen.getByRole('button', { name: '稍后处理：正在进行中，点击关闭' }).getAttribute('aria-pressed')).toBe('true')
    await act(async () => { await store.flush() })
    expect(storage.save).toHaveBeenLastCalledWith({ todos: store.snapshot!.todos })
    expect(store.snapshot!.todos.find((todo) => todo.id === 'low')?.inProgress).toBe(true)
    rendered.rerender(<AppStoreProvider><TestPage view="goals" /></AppStoreProvider>)
    rendered.rerender(<AppStoreProvider><TestPage view="todos" /></AppStoreProvider>)
    expect(titles()[0]).toBe('稍后处理')
    fireEvent.click(screen.getByRole('button', { name: '稍后处理：正在进行中，点击关闭' }))
    expect(titles()).toEqual(['重要事项', '普通事项', '稍后处理', '已经完成'])
    fireEvent.click(screen.getByRole('button', { name: '稍后处理：标记为正在进行中' }))
    fireEvent.click(screen.getAllByRole('button', { name: '完成待办' })[0])
    expect(store.snapshot!.todos.find((todo) => todo.id === 'low')).toMatchObject({ completed: true, inProgress: false })
    expect(titles().slice(0, 2)).toEqual(['重要事项', '普通事项'])
  })

  it('cycles temporary todo priority in place and persists only todos', async () => {
    await open()
    const titles = () => [...document.querySelectorAll<HTMLInputElement>('.quick-list .todo-copy input')].map((input) => input.value)
    expect(titles()).toEqual(['重要事项', '普通事项', '稍后处理', '已经完成'])
    fireEvent.click(screen.getByRole('button', { name: '重要事项：高优先级，点击切换为低优先级' }))
    expect(titles()).toEqual(['重要事项', '普通事项', '稍后处理', '已经完成'])
    expect(screen.getByRole('button', { name: '重要事项：低优先级，点击切换为中优先级' }).closest('.todo-row')?.classList.contains('priority-low')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '重要事项：低优先级，点击切换为中优先级' }))
    expect(titles()).toEqual(['重要事项', '普通事项', '稍后处理', '已经完成'])
    fireEvent.click(screen.getByRole('button', { name: '重要事项：中优先级，点击切换为高优先级' }))
    expect(titles()[0]).toBe('重要事项')
    expect(screen.getByRole('button', { name: '重要事项：高优先级，点击切换为低优先级' }).closest('.todo-row')?.classList.contains('priority-high')).toBe(true)
    await act(async () => { await store.flush() })
    expect(storage.save).toHaveBeenLastCalledWith({ todos: store.snapshot!.todos })
  })

  it('keeps legacy routines out of quick todos without erasing them', async () => {
    await open()
    expect(screen.queryByText(routine.title)).toBeNull()
    expect(screen.queryByText('清单复盘')).toBeNull()
    expect(store.snapshot!.recurringTodos[0]).toEqual(routine)
  })

  it('applies the latest priorities after leaving and reentering the page', async () => {
    const rendered = await open()
    const quickTitles = () => [...document.querySelectorAll<HTMLInputElement>('.quick-list .todo-copy input')].map((input) => input.value)
    fireEvent.click(screen.getByRole('button', { name: '重要事项：高优先级，点击切换为低优先级' }))
    const titleInput = screen.getByDisplayValue('普通事项')
    fireEvent.change(titleInput, { target: { value: '普通事项已编辑' } })
    fireEvent.blur(titleInput)
    expect(quickTitles()).toEqual(['重要事项', '普通事项已编辑', '稍后处理', '已经完成'])
    rendered.rerender(<AppStoreProvider><TestPage view="goals" /></AppStoreProvider>)
    rendered.rerender(<AppStoreProvider><TestPage view="todos" /></AppStoreProvider>)
    expect(quickTitles()).toEqual(['普通事项已编辑', '重要事项', '稍后处理', '已经完成'])
    expect(storage.load).toHaveBeenCalledOnce()
  })

  it('restores a deleted temporary todo with its original fields', async () => {
    await open()
    const todo = screen.getByDisplayValue(base.title).closest<HTMLElement>('.todo-row')!
    fireEvent.click(within(todo).getByRole('button', { name: '删除待办' }))
    expect(store.snapshot!.todos.some((item) => item.id === base.id)).toBe(false)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(store.snapshot!.todos.find((item) => item.id === base.id)).toEqual(base)
    expect(screen.queryByRole('button', { name: '撤销' })).toBeNull()
  })
})
