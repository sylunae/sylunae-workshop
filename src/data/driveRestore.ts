import { z } from 'zod'
import { validateBackup } from './backup'
import {
  customWhiteNoiseSchema, driveBackupFormat, driveExtensionForMime, driveExtensions, driveHeadChanged,
  driveManifestSchema, driveMediaRef, driveSectionKeys, mapDriveSnapshotMedia, mediaGroups,
  type DriveBackupAPI, type DriveBackupInfo, type DriveData, type DriveMediaKind, type DriveMediaTransform,
  type DriveObject, type DriveUploadPlan,
} from '../shared/driveBackup'

type Source = Omit<DriveObject, 'id'> & { source: string | Uint8Array }
type Head = { id: string; bytes: Uint8Array; legacy: boolean }
type Storage = {
  device: string
  account: DriveBackupAPI['account']
  head: () => Promise<Head | null>
  save: (bytes: Uint8Array) => Promise<string>
  removeSave: (id: string) => Promise<void>
  readLegacy: (object: DriveObject) => Promise<unknown>
  objects: () => Promise<Map<string, { id: string; size: number }>>
  inspect: (value: string, kind: DriveMediaKind) => Promise<Source | undefined>
  upload: (source: Source) => Promise<void>
  materialize: (object: DriveObject, kind: DriveMediaKind, extension: string) => Promise<string>
}

const archiveSchema = z.object({
  format: z.literal(driveBackupFormat), version: z.literal(2), device: z.string(), createdAt: z.iso.datetime(),
  snapshot: z.record(z.string(), z.unknown()), whiteNoise: customWhiteNoiseSchema,
})
const counts = (snapshot: DriveData['snapshot']) => ({
  notes: snapshot.notes.length, tracks: snapshot.tracks.length, images: snapshot.imageLibrary.assets.length,
})

async function mapData(local: DriveData, transform: DriveMediaTransform): Promise<DriveData> {
  const snapshot = await mapDriveSnapshotMedia(local.snapshot, transform)
  const whiteNoise = []
  for (const item of local.whiteNoise) whiteNoise.push({ ...item, localPath: await transform(item.localPath, 'path', item.title, 'noise') })
  return { snapshot, whiteNoise }
}

function markMissing(data: DriveData) {
  for (const item of [...data.snapshot.tracks, ...data.snapshot.imageLibrary.assets]) item.missing = driveMediaRef.test(item.path)
  return data
}

function portableUrl(source: string, kind: DriveMediaKind) {
  if (kind === 'path') return false
  return /^https?:\/\//i.test(source) || /^(?:\.\/)?(?:resources|images)\/[\w./-]+$/.test(source) && !source.includes('..')
}

async function unpack(bytes: Uint8Array) {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'))
  let size = 0
  const limited = stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.length
      if (size > 64 * 1024 ** 2) throw new Error('存档解压后超过 64 MiB。')
      controller.enqueue(chunk)
    },
  }))
  return archiveSchema.parse(await new Response(limited).json())
}

function mediaError(label: string, error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  const reason = code === 'ENOENT' ? '文件不存在，请重新定位'
    : ['EACCES', 'EPERM', 'EBUSY'].includes(code) ? '没有读取权限或文件被占用'
    : error instanceof Error && !code && error.message ? error.message
    : '请确认文件已下载到本机并可读取' + (code ? '（' + code + '）' : '')
  return (label || '未命名文件') + ' · ' + reason
}

export function manualDrive(storage: Storage) {
  let pending: { plan: DriveUploadPlan; bytes: Uint8Array } | undefined
  let busy = false
  async function exclusive<T>(task: () => Promise<T>) {
    if (busy) throw new Error('请等待上一次云端操作完成。')
    busy = true
    try { return await task() } finally { busy = false }
  }

  const latest = async (): Promise<DriveBackupInfo | null> => {
    const head = await storage.head()
    if (!head) return null
    if (head.legacy) {
      const manifest = driveManifestSchema.parse(JSON.parse(new TextDecoder().decode(head.bytes)))
      const bytes = Object.values(manifest.sections).reduce((sum, entry) => sum + entry.size, 0)
      return { id: head.id, legacy: true, device: manifest.device, createdAt: manifest.createdAt, counts: manifest.counts, bytes }
    }
    const archive = await unpack(head.bytes)
    const snapshot = validateBackup({ format: 'siyue-workshop-backup', version: 1, exportedAt: archive.createdAt, snapshot: archive.snapshot }).snapshot
    return { id: head.id, device: archive.device, createdAt: archive.createdAt, counts: counts(snapshot), bytes: head.bytes.length }
  }

  // Only keep references, never retain an entire library of decoded attachments.
  async function index(local: DriveData) {
    const missing = new Set<string>()
    const originals = new Map<string, string>()
    const references = new Map<string, string>()
    const data = await mapData(local, async (value, kind, label) => {
      const ref = driveMediaRef.exec(value)
      if (ref && ref[1] === kind) return value
      const url = value.replace(/^\/(resources\/fun\/desk-companion|images)\//, '$1/')
      if (portableUrl(url, kind)) return url
      try {
        const key = kind + ':' + value
        const known = references.get(key)
        if (known) return known
        const file = await storage.inspect(value, kind)
        if (!file?.size || (kind === 'note' && !file.mime.startsWith('image/'))) throw new Error()
        const ext = driveExtensionForMime(file.mime)
        if (kind === 'note' && ext === '.bin') throw new Error('不支持的图片类型。')
        const reference = 'sylunae-drive:' + kind + ':' + file.sha256 + ext
        references.set(key, reference)
        originals.set(kind + ':' + file.sha256, value)
        return reference
      } catch (error) {
        missing.add(mediaError(label, error))
        return value
      }
    })
    return { data, originals, missing: [...missing] }
  }

  const operations: Pick<DriveBackupAPI, 'latest' | 'prepare' | 'upload' | 'download' | 'media'> = {
    latest: () => exclusive(latest),
    prepare: (snapshot, whiteNoise = []) => exclusive(async () => {
      pending = undefined
      const account = await storage.account()
      const { data, missing } = await index({ snapshot, whiteNoise })
      const plan = { token: crypto.randomUUID(), account, ...counts(data.snapshot), missing, uploadBytes: 0 }
      if (missing.length) return plan
      data.snapshot.imageLibrary.roots = data.snapshot.imageLibrary.roots.map(root => ({ ...root, path: '', missing: true }))
      const createdAt = new Date().toISOString()
      const validated = validateBackup({ format: 'siyue-workshop-backup', version: 1, exportedAt: createdAt, snapshot: data.snapshot })
      const archive = archiveSchema.parse({
        format: driveBackupFormat, version: 2, createdAt, device: storage.device,
        snapshot: validated.snapshot, whiteNoise: data.whiteNoise,
      })
      const body = new Blob([JSON.stringify(archive)])
      if (body.size > 64 * 1024 ** 2) throw new Error('轻量存档超过 64 MiB，请检查是否包含大文件。')
      const bytes = new Uint8Array(await new Response(body.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
      if (bytes.length > 16 * 1024 ** 2) throw new Error('压缩存档超过 16 MiB，请先导出本地备份。')
      plan.uploadBytes = bytes.length
      pending = { plan, bytes }
      return plan
    }),
    upload: (token, progress, guard) => exclusive(async () => {
      if (!pending || token !== pending.plan.token) throw new Error('请重新检查存档。')
      const account = await storage.account()
      if (guard.accountId !== account.id || pending.plan.account.id !== account.id) throw new Error('云端账号已更换。')
      const head = await storage.head()
      if ((head?.id ?? null) !== guard.head) throw new Error(driveHeadChanged)
      progress({ message: '正在上传压缩存档', completed: 0, total: 1 })
      const id = await storage.save(pending.bytes)
      pending = undefined
      // Delete only our verified predecessor. Never delete legacy data or shared media.
      let cleanupFailed = false
      if (head && !head.legacy && head.id !== id) {
        try { await storage.removeSave(head.id) } catch { cleanupFailed = true }
      }
      return { id, createdAt: new Date().toISOString(), cleanupFailed }
    }),
    download: (id, progress, local) => exclusive(async () => {
      const head = await storage.head()
      if (!head || head.id !== id) throw new Error(driveHeadChanged)
      progress({ message: '正在校验存档并匹配本机文件', completed: 0, total: 0 })
      const legacyMime = new Map<string, string>()
      let state: unknown, whiteNoise: unknown, createdAt: string
      if (head.legacy) {
        const manifest = driveManifestSchema.parse(JSON.parse(new TextDecoder().decode(head.bytes)))
        createdAt = manifest.createdAt
        const sections: Record<string, unknown> = {}
        for (const key of driveSectionKeys) {
          const entry = manifest.sections[key]
          if (entry) sections[key] = await storage.readLegacy(entry)
        }
        for (const file of manifest.media) legacyMime.set(file.sha256, file.mime)
        state = sections
        whiteNoise = sections.customWhiteNoise
      } else {
        const archive = await unpack(head.bytes)
        state = archive.snapshot
        whiteNoise = archive.whiteNoise
        createdAt = archive.createdAt
      }
      const { snapshot } = validateBackup({ format: 'siyue-workshop-backup', version: 1, exportedAt: createdAt, snapshot: state })
      snapshot.imageLibrary.roots = snapshot.imageLibrary.roots.map(root => ({ ...root, path: '', missing: true }))
      const { originals } = await index(local)
      return markMissing(await mapData({ snapshot, whiteNoise: customWhiteNoiseSchema.parse(whiteNoise) }, async (value, kind) => {
        if (portableUrl(value, kind)) return value
        const ref = driveMediaRef.exec(value)
        if (!ref || ref[1] !== kind) throw new Error('存档包含无效的媒体引用。')
        const mime = legacyMime.get(ref[2])
        return originals.get(kind + ':' + ref[2]) ?? (mime && !ref[3] ? value + driveExtensionForMime(mime) : value)
      }))
    }),
    media: (action, group, local, progress) => exclusive(async () => {
      if (!Object.hasOwn(mediaGroups, group) || !['upload', 'download'].includes(action)) throw new Error('无效的资源操作。')
      const cloud = await storage.objects()
      const done = new Map<string, string>()
      const missing = new Set<string>()
      let transferred = 0, reused = 0, total = 0, completed = 0
      const selected = (value: string, section?: string) => (group === 'all' || group === section)
        && (action === 'download' ? driveMediaRef.test(value) : !driveMediaRef.test(value))
      await mapData(local, async (value, _, __, section) => { if (selected(value, section)) total++; return value })
      const data = await mapData(local, async (value, kind, label, section) => {
        if (!selected(value, section)) return value
        // Avoid flooding IPC and React when a large group is already present.
        if (completed % 25 === 0 || completed + 1 === total) progress({ message: action === 'upload' ? '检查并上传资源' : '检查并下载资源', completed, total })
        completed++
        if (action === 'upload') {
          if (portableUrl(value.replace(/^\/(resources|images)\//, '$1/'), kind)) return value
          let file
          try {
            file = await storage.inspect(value, kind)
            if (!file?.size) throw new Error('文件为空或无法读取')
          } catch (error) {
            missing.add(mediaError(label, error))
            return value
          }
          if (cloud.get(file.sha256)?.size === file.size || done.has(file.sha256)) reused++
          else { await storage.upload(file); done.set(file.sha256, value); transferred++ }
          return value
        }
        const [, expected, sha256, ext = ''] = driveMediaRef.exec(value)!
        const entry = cloud.get(sha256)
        if (expected !== kind || !entry) { missing.add(label); return value }
        if (done.has(value)) { reused++; return done.get(value)! }
        const mime = driveExtensions[ext] ?? 'application/octet-stream'
        const path = await storage.materialize({ ...entry, sha256, mime }, kind, ext)
        done.set(value, path)
        transferred++
        return path
      })
      progress({ message: '资源检查完成', completed, total })
      if (action === 'download') {
        const resolved = new Set(done.values())
        for (const item of [...data.snapshot.tracks, ...data.snapshot.imageLibrary.assets]) {
          if (resolved.has(item.path)) item.missing = false
        }
      }
      return { ...data, transferred, reused, missing: [...missing] }
    }),
  }
  return { ...operations, exclusive, reset: () => { pending = undefined } }
}
