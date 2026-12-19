import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { repository } from '../data/repository'
import { changedSnapshotSections, snapshotPatchEntries, type SnapshotSectionKey } from '../data/snapshotSections'
import type { AppSnapshot, AppSnapshotPatch } from '../shared/types'
import type { DriveData, DriveWhiteNoise } from '../shared/driveBackup'
import { removeExpiredTodos, todoExpiresAt } from '../todos/cleanup'
import { flushSync } from 'react-dom'
import { App as CapacitorApp } from '@capacitor/app'
import { isAndroid } from '../platform/environment'
import { preserveDeviceState, sameDriveData, withUnchangedDriveResources } from './driveLocalState'

interface AppStoreValue {
  snapshot: AppSnapshot | null
  snapshotEpoch: number
  loading: boolean
  saving: boolean
  error: string
  update: (recipe: (current: AppSnapshot) => AppSnapshot) => void
  replace: (snapshot: AppSnapshot, whiteNoise?: DriveWhiteNoise) => Promise<AppSnapshot>
  rollbackDrive: () => Promise<void>
  flush: () => Promise<AppSnapshot | null>
  installDrive: (expected: DriveData, next: DriveData, mediaOnly?: boolean) => Promise<void>
}

const AppStoreContext = createContext<AppStoreValue | null>(null)

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [snapshotEpoch, setSnapshotEpoch] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const latest = useRef<AppSnapshot | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingPatch = useRef<AppSnapshotPatch>({})
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const queuedSaveId = useRef(0)
  const failedSections = useRef(new Set<SnapshotSectionKey>())
  const replacing = useRef(false)

  useEffect(() => {
    repository.load()
      .then((value) => { latest.current = value; setSnapshot(value) })
      .catch(() => setError('无法读取本地数据'))
      .finally(() => setLoading(false))
  }, [])

  const persist = useCallback((patch: AppSnapshotPatch): Promise<void> => {
    const entries = snapshotPatchEntries(patch)
    if (entries.length === 0) return saveQueue.current
    const saveId = ++queuedSaveId.current
    setSaving(true)
    const operation = saveQueue.current.then(async () => {
      try {
        await repository.save(patch)
        entries.forEach(({ key }) => failedSections.current.delete(key))
      } catch (cause) {
        entries.forEach(({ key }) => failedSections.current.add(key))
        throw cause
      }
    })
    saveQueue.current = operation.catch(() => undefined)
    void operation
      .then(() => setError(''))
      .catch(() => setError('保存失败，请稍后重试'))
      .finally(() => {
        if (saveId === queuedSaveId.current && snapshotPatchEntries(pendingPatch.current).length === 0) setSaving(false)
      })
    return operation
  }, [])

  const drainPending = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const patch = pendingPatch.current
    pendingPatch.current = {}
    return persist(patch)
  }, [persist])

  const update = useCallback((recipe: (current: AppSnapshot) => AppSnapshot) => {
    if (replacing.current) return
    setSnapshot((current) => {
      if (!current || replacing.current) return current
      const next = recipe(current)
      if (next === current) return current
      latest.current = next
      Object.assign(pendingPatch.current, changedSnapshotSections(current, next))
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => { void drainPending() }, 350)
      return next
    })
  }, [drainPending])

  const todos = snapshot?.todos
  useEffect(() => {
    if (!todos) return
    let cleanupTimer: ReturnType<typeof setTimeout>
    const sweep = () => {
      clearTimeout(cleanupTimer)
      const now = Date.now()
      update((current) => {
        const remaining = removeExpiredTodos(current.todos, now)
        return remaining === current.todos ? current : { ...current, todos: remaining }
      })
      // Recheck after sleep or clock changes, even while another page is open.
      const expirations = (latest.current?.todos ?? []).map(todoExpiresAt).filter((time): time is number => time !== null && time > now)
      const delay = expirations.reduce((next, time) => Math.min(next, time - now), 60_000)
      cleanupTimer = setTimeout(sweep, delay)
    }
    sweep()
    window.addEventListener('focus', sweep)
    document.addEventListener('visibilitychange', sweep)
    return () => {
      clearTimeout(cleanupTimer)
      window.removeEventListener('focus', sweep)
      document.removeEventListener('visibilitychange', sweep)
    }
  }, [todos, update])

  const flush = useCallback(async () => {
    if (replacing.current) throw new Error('正在导入，请等待当前操作完成。')
    flushSync(() => window.dispatchEvent(new Event('sylunae:flush-editors')))
    const current = latest.current
    await drainPending()
    if (current && failedSections.current.size > 0) {
      if (latest.current !== current) throw new Error('本地数据仍在保存，请稍后重试。')
      const retry: AppSnapshotPatch = {}
      failedSections.current.forEach((key) => Object.assign(retry, { [key]: current[key] }))
      await persist(retry)
    }
    return current
  }, [drainPending, persist])

  useEffect(() => {
    const saveBeforeSuspend = () => { if (document.visibilityState === 'hidden') void flush().catch(() => setError('保存失败，请重新打开后重试')) }
    document.addEventListener('visibilitychange', saveBeforeSuspend)
    const mobile = isAndroid ? CapacitorApp.addListener('appStateChange', ({ isActive }) => { if (!isActive) void flush().catch(() => setError('保存失败，请重新打开后重试')) }) : null
    return () => { document.removeEventListener('visibilitychange', saveBeforeSuspend); void mobile?.then((handle) => handle.remove()) }
  }, [flush])

  const replaceWith = useCallback(async (replaceStored: (previous: AppSnapshot | null) => Promise<AppSnapshot>, preservePrevious: boolean, expected?: AppSnapshot) => {
    if (replacing.current) throw new Error('正在导入，请等待当前操作完成。')
    flushSync(() => window.dispatchEvent(new Event('sylunae:flush-editors')))
    const previous = latest.current
    if (expected && (!previous || !sameDriveData(expected, previous))) return null
    const root = expected && document.body
    const wasInert = root ? root.inert : false
    replacing.current = true
    if (root) root.inert = true
    try {
      await drainPending()
      if (preservePrevious && latest.current && failedSections.current.size) {
        const retry: AppSnapshotPatch = {}
        for (const key of failedSections.current) Object.assign(retry, { [key]: latest.current[key] })
        await persist(retry)
      }
      const operation = saveQueue.current.then(() => replaceStored(previous))
      saveQueue.current = operation.then(() => undefined, () => undefined)
      const persisted = await operation
      failedSections.current.clear()
      latest.current = persisted
      flushSync(() => {
        setSnapshot(persisted)
        setSnapshotEpoch((epoch) => epoch + 1)
      })
      return persisted
    }
    finally {
      if (root) root.inert = wasInert
      replacing.current = false
    }
  }, [drainPending, persist])

  const replace = useCallback(async (value: AppSnapshot, whiteNoise?: DriveWhiteNoise) =>
    (await replaceWith(() => repository.replace(value, whiteNoise), whiteNoise !== undefined))!, [replaceWith])

  const installDrive = useCallback(async (expected: DriveData, next: DriveData, mediaOnly = false) => {
    let installed = false
    await withUnchangedDriveResources(expected.whiteNoise, async () => {
      installed = Boolean(await replaceWith(previous =>
        repository.replace(preserveDeviceState(previous!, next.snapshot), next.whiteNoise, mediaOnly),
      true, expected.snapshot))
    })
    if (!installed) throw new Error('本地内容已变化，未覆盖。请重新操作。')
    window.dispatchEvent(new Event('sylunae-resources-changed'))
  }, [replaceWith])

  const rollbackDrive = useCallback(async () => { await replaceWith(async () => {
    const drive = window.sylunae?.driveBackup
    if (!drive) throw new Error('当前设备没有云端恢复记录。')
    await drive.rollback()
    return repository.load()
  }, true) }, [replaceWith])

  useEffect(() => window.sylunae?.system.onBeforeClose?.(async () => { await flush() }), [flush])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
    if (snapshotPatchEntries(pendingPatch.current).length > 0) void repository.save(pendingPatch.current)
  }, [])

  const value = useMemo(() => ({ snapshot, snapshotEpoch, loading, saving, error, update, replace, rollbackDrive, flush, installDrive }), [snapshot, snapshotEpoch, loading, saving, error, update, replace, rollbackDrive, flush, installDrive])
  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>
}

export function useAppStore(): AppStoreValue {
  const value = useContext(AppStoreContext)
  if (!value) throw new Error('useAppStore must be used inside AppStoreProvider')
  return value
}
