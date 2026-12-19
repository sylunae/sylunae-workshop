import { app, ipcMain } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import { hostname } from 'node:os'
import { extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { driveExtensions, drivePublishGuard, type DriveAccount, type DriveData, type DriveObject, type DriveProgress, type DriveWhiteNoise, type MediaGroup } from '../../src/shared/driveBackup'
import { manualDrive } from '../../src/data/driveRestore'
import { getNoteAsset, hasDriveRollback, loadSnapshot, putNoteAsset, rollbackDriveSnapshot } from './database'
import { listResources } from './resourceManager'
import { GoogleDriveAuth } from './googleDriveAuth'
import { bufferHash, GoogleDriveFiles, type UploadSource } from './googleDriveFiles'

type ObjectSource = { sha256: string; size: number; mime: string; source: UploadSource }
const mediaHashes = new Map<string, { signature: string; object: ObjectSource }>()

export function driveMediaPath(name: string): string | undefined {
  if (/^[a-f0-9]{64}(?:\.[a-z0-9]{1,10})?$/.test(name)) return join(app.getPath('userData'), 'drive-media', name)
}

function bufferObject(source: Buffer, mime: string): ObjectSource {
  return { source, mime, sha256: bufferHash(source), size: source.length }
}

async function fileObject(path: string): Promise<ObjectSource> {
  const signature = async () => {
    const details = await stat(path, { bigint: true })
    if (!details.isFile() || details.size === 0n) throw new Error('文件不可读取')
    const content = [details.dev, details.ino, details.size, details.mtimeNs].join(':')
    return { content, key: content + ':' + details.ctimeNs, size: Number(details.size) }
  }
  const before = await signature()
  const cached = mediaHashes.get(path)
  if (cached?.signature === before.key) return cached.object

  const digest = async () => {
    const hash = createHash('sha256')
    let bytes = 0
    for await (const chunk of createReadStream(path)) {
      bytes += chunk.length
      hash.update(chunk)
    }
    if (bytes !== before.size) throw new Error('文件大小已变化，请重试')
    return hash.digest('hex')
  }
  const sha256 = await digest()
  let after = await signature()
  if (after.content !== before.content) throw new Error('读取期间文件已变化，请重试')
  // OneDrive can update only ctime when hydrating a placeholder on first read.
  // Verify the bytes again before accepting or caching a metadata-only change.
  if (after.key !== before.key) {
    const verified = await digest()
    after = await signature()
    if (after.content !== before.content || verified !== sha256) throw new Error('读取期间文件已变化，请重试')
  }
  const object = { source: path, mime: driveExtensions[extname(path).toLowerCase()] ?? 'application/octet-stream', sha256, size: before.size }
  if (mediaHashes.size >= 4096) mediaHashes.delete(mediaHashes.keys().next().value!)
  mediaHashes.set(path, { signature: after.key, object })
  return object
}

async function inspect(source: string) {
  const embedded = /^data:((?:image|audio)\/[\w.+-]+);base64,(.+)$/is.exec(source)
  const note = /^sylunae-note-asset:([a-f0-9]{64})$/.exec(source)
  let path = source
  if (source.startsWith('file://')) path = fileURLToPath(source)
  const mediaUrl = /^sylunae-media:\/\/(?:image|audio)\/([A-Za-z0-9_-]+)$/.exec(source)
  if (mediaUrl) path = Buffer.from(mediaUrl[1], 'base64url').toString()
  if (source.startsWith('sylunae-media://drive/')) path = driveMediaPath(source.slice('sylunae-media://drive/'.length)) ?? source
  return embedded
    ? bufferObject(Buffer.from(embedded[2], 'base64'), embedded[1].toLowerCase())
    : note ? storedNote(note[1]) : isAbsolute(path) ? fileObject(path) : undefined
}

function storedNote(id: string) {
  const asset = getNoteAsset(id)
  if (!asset) throw new Error('笔记附件缺失')
  const object = bufferObject(Buffer.from(asset.bytes), asset.mime)
  if (object.sha256 !== id) throw new Error('笔记附件损坏')
  return object
}

export function registerGoogleDriveBackup() {
  const auth = new GoogleDriveAuth()
  const drive = new GoogleDriveFiles((force) => auth.token(force))
  const cachedPath = (object: DriveObject) => join(app.getPath('userData'), 'drive-objects', object.sha256)
  const download = (object: DriveObject) => drive.download(object, cachedPath(object))
  const service = manualDrive({
    device: hostname(),
    account: () => drive.account(),
    head: async () => {
      const current = await drive.latest('save-v2')
      const item = current ?? await drive.latest()
      if (!item) return null
      return { id: item.id, bytes: await readFile((await download(item)).file), legacy: !current }
    },
    save: async bytes => {
      const body = Buffer.from(bytes)
      return drive.upload('sylunae.json.gz', 'save-v2', body, body.length, bufferHash(body))
    },
    removeSave: id => drive.removeSave(id),
    readLegacy: async object => JSON.parse(await readFile((await download(object)).file, 'utf8')),
    objects: () => drive.objects(),
    inspect,
    upload: async ({ sha256, source, size }) => {
      await drive.upload(sha256, 'object-v1', typeof source === 'string' ? source : Buffer.from(source), size, sha256)
    },
    materialize: async (object, kind, extension) => {
      const { file } = await download(object)
      if (kind === 'note') return 'sylunae-note-asset:' + putNoteAsset(await readFile(file), object.mime)
      if (kind === 'inline' && object.mime === 'image/svg+xml') return 'data:image/svg+xml;base64,' + (await readFile(file)).toString('base64')
      const name = object.sha256 + (extension || '.bin')
      const target = driveMediaPath(name)!
      await mkdir(join(app.getPath('userData'), 'drive-media'), { recursive: true })
      const partial = target + '.' + randomUUID() + '.part'
      try {
        await copyFile(file, partial)
        await rename(partial, target)
      } finally { await unlink(partial).catch(() => undefined) }
      return kind === 'path' ? target : 'sylunae-media://drive/' + name
    },
  })
  let connecting: { controller: AbortController; task: Promise<DriveAccount> } | undefined
  const exclusive = <T>(action: () => Promise<T>) => () => service.exclusive(action)
  ipcMain.handle('drive:status', () => auth.status())
  if (!app.isPackaged) ipcMain.handle('drive:import-development-client', exclusive(() => auth.importDevelopmentClient()))
  ipcMain.handle('drive:account', exclusive(() => drive.account()))
  const cancelConnect = () => connecting?.controller.abort(new Error('已取消 Google Drive 授权。'))
  ipcMain.handle('drive:cancel-connect', cancelConnect)
  ipcMain.handle('drive:connect', async () => {
    const previous = connecting
    if (previous) {
      cancelConnect()
      await previous.task.catch(() => undefined)
      if (connecting && connecting !== previous) return connecting.task
    }
    const controller = new AbortController()
    const task = exclusive(async () => {
      service.reset()
      await auth.connect(controller.signal)
      return drive.account(controller.signal)
    })()
    const attempt = { controller, task }
    connecting = attempt
    try { return await task }
    finally { if (connecting === attempt) connecting = undefined }
  })
  ipcMain.handle('drive:disconnect', exclusive(async () => { service.reset(); await auth.disconnect() }))
  ipcMain.handle('drive:has-rollback', () => hasDriveRollback())
  ipcMain.handle('drive:rollback', exclusive(async () => rollbackDriveSnapshot()))
  const progress = (event: Electron.IpcMainInvokeEvent) => (value: DriveProgress) => {
    if (!event.sender.isDestroyed()) event.sender.send('drive:progress', value)
  }
  ipcMain.handle('drive:latest', service.latest)
  ipcMain.handle('drive:prepare', async (_event, snapshot = loadSnapshot(), whiteNoise?: DriveWhiteNoise) => {
    const items = whiteNoise ?? (await listResources()).items.filter(item => item.origin === 'custom' && item.localPath)
      .map(({ id, title, localPath, duration, size }) => ({ id, title, localPath: localPath!, duration, size }))
    return service.prepare(snapshot, items)
  })
  ipcMain.handle('drive:upload', (event, token, guard) => service.upload(token, progress(event), drivePublishGuard.parse(guard)))
  ipcMain.handle('drive:download', (event, id, local: DriveData) => service.download(id, progress(event), local))
  ipcMain.handle('drive:media', (event, action, options: { group: MediaGroup; local: DriveData }) =>
    service.media(action, options.group, options.local, progress(event)))
}
