import { Capacitor, registerPlugin } from '@capacitor/core'
import { manualDrive } from '../data/driveRestore'
import { decodeBytes, encodeBytes } from './binary'
import { nativeChunkSize } from './androidStorage'
import { driveExtensions, type DriveAccount, type DriveBackupAPI, type DriveObject } from '../shared/driveBackup'
import type { NativeCall } from './androidStorage'

interface WorkshopDrive {
  status(): Promise<{ configured: boolean; connected: boolean; account?: DriveAccount }>
  connect(): Promise<DriveAccount>
  disconnect(): Promise<void>
  objects(options: { page?: string }): Promise<{ nextPageToken?: string; files: Array<{ id: string; size?: string; sha256Checksum?: string }> }>
  stage(options: { token: string; name: string; data: string; first: boolean }): Promise<{ path: string }>
  discard(options: { token: string }): Promise<void>
  inspect(options: { path: string }): Promise<{ name: string; size: number; sha256: string; mime: string }>
  upload(options: { path: string; size: number; sha256: string; save?: boolean }): Promise<{ id: string }>
  latest(options?: { save: boolean }): Promise<{ id: null } | { id: string; uri: string }>
  removeSave(options: { id: string }): Promise<void>
  download(object: DriveObject): Promise<{ uri: string; reused: boolean }>
  materialize(options: { sha256: string; kind: string; extension: string; mime: string }): Promise<{ path: string; uri: string }>
}

const native = registerPlugin<WorkshopDrive>('WorkshopDrive')

type Source = Omit<DriveObject, 'id'> & { path: string }
async function remoteObjects() {
  const objects = new Map<string, { id: string; size: number }>()
  let page: string | undefined
  do {
    const result = await native.objects({ page })
    for (const file of result.files) if (file.sha256Checksum && file.size !== undefined) objects.set(file.sha256Checksum, { id: file.id, size: Number(file.size) })
    page = result.nextPageToken
  } while (page)
  return objects
}

async function stage(token: string, name: string, bytes: Uint8Array, mime: string): Promise<Source> {
  let path = ''
  for (let start = 0; start < bytes.length; start += nativeChunkSize) {
    const result = await native.stage({ token, name, data: encodeBytes(bytes.subarray(start, start + nativeChunkSize)), first: start === 0 })
    path = result.path
  }
  const result = await native.inspect({ path })
  return { path, size: result.size, sha256: result.sha256, mime }
}

async function read(uri: string) {
  const response = await fetch(Capacitor.convertFileSrc(uri), { cache: 'no-store' })
  if (!response.ok) throw new Error('无法读取已校验的存档。')
  return response
}

export function createAndroidDriveBackup(run: NativeCall): DriveBackupAPI {
  const account = async () => {
    const status = await native.status()
    if (!status.connected || !status.account) throw new Error('请先连接 Google Drive。')
    return status.account
  }
  const service = manualDrive({
    device: 'Android',
    account,
    head: async () => {
      const current = await native.latest({ save: true })
      const item = current.id === null ? await native.latest() : current
      if (item.id === null) return null
      return { id: item.id, legacy: current.id === null, bytes: new Uint8Array(await (await read(item.uri)).arrayBuffer()) }
    },
    save: bytes => putBytes(bytes, true),
    removeSave: id => native.removeSave({ id }),
    objects: remoteObjects,
    readLegacy: async object => (await read((await native.download(object)).uri)).json(),
    inspect: async (value, kind) => {
      const data = /^data:((?:image|audio)\/[\w.+-]+);base64,(.+)$/is.exec(value)
      if (data) {
        const source = decodeBytes(data[2])
        const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(source))
        const sha256 = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
        return { source, sha256, size: source.length, mime: data[1].toLowerCase() }
      }
      const note = /^sylunae-note-asset:([a-f0-9]{64})$/.exec(value)
      const local = value.startsWith(window.location.origin + '/_capacitor_file_') ? new URL(value).pathname : value
      if (!note && !local.startsWith('/_capacitor_file_') && !local.startsWith('file://') && kind !== 'path') return
      const source = note ? 'note-assets/' + note[1] : local
      const info = await native.inspect({ path: source })
      if (note && info.sha256 !== note[1]) throw new Error('笔记附件损坏。')
      const suffix = /\.[a-z0-9]{1,10}$/i.exec(info.name)?.[0].toLowerCase()
      return { source, size: info.size, sha256: info.sha256, mime: suffix && driveExtensions[suffix] || info.mime }
    },
    upload: async ({ source, size, sha256 }) => {
      if (typeof source === 'string') await native.upload({ path: source, size, sha256 })
      else await putBytes(source, false)
    },
    materialize: async (object, kind, extension) => {
      await native.download(object)
      const { path, uri } = await native.materialize({ sha256: object.sha256, kind, extension, mime: object.mime })
      return kind === 'note' ? 'sylunae-note-asset:' + object.sha256 : kind === 'path' ? path : new URL(Capacitor.convertFileSrc(uri)).pathname
    },
  })
  return {
    ...service, account,
    status: () => native.status(),
    connect: () => service.exclusive(async () => { service.reset(); return native.connect() }),
    disconnect: () => service.exclusive(async () => { service.reset(); await native.disconnect() }),
    hasRollback: async () => (await run<{ available: boolean }>('storage:hasDriveRollback')).available,
    rollback: () => service.exclusive(() => run<void>('storage:rollbackDrive')),
  }
}

async function putBytes(bytes: Uint8Array, save: boolean) {
  const token = crypto.randomUUID()
  try {
    const { path, size, sha256 } = await stage(token, 'data', bytes, 'application/octet-stream')
    return (await native.upload({ path, size, sha256, save })).id
  } finally { await native.discard({ token }).catch(() => undefined) }
}
