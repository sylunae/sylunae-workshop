// @vitest-environment node
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { createAndroidDriveBackup } from '../platform/androidDriveBackup'
import type { NativeCall } from '../platform/androidStorage'
import { createDefaultSnapshot } from '../shared/defaults'
import { driveBackupFormat, driveSectionKeys, type DriveObject } from '../shared/driveBackup'

const native = vi.hoisted(() => ({
  latest: vi.fn(), download: vi.fn(), materialize: vi.fn(), space: vi.fn(),
  status: vi.fn(), objects: vi.fn(), stage: vi.fn(), discard: vi.fn(), inspect: vi.fn(), upload: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { convertFileSrc: (uri: string) => uri },
  registerPlugin: () => native,
}))
afterEach(() => vi.unstubAllGlobals())

it('imports legacy desktop data first, resolves media separately and publishes a portable Android archive', async () => {
  const snapshot = createDefaultSnapshot()
  const now = snapshot.settings.updatedAt
  const bodies = new Map<string, string>()
  const object = (text: string, mime = 'application/json'): DriveObject => {
    const sha256 = createHash('sha256').update(text).digest('hex')
    const id = 'object-' + sha256
    bodies.set(id, text)
    return { id, sha256, size: Buffer.byteLength(text), mime }
  }
  const picture = object('picture-bytes', 'image/png')
  const music = object('music-bytes', 'audio/mpeg')
  const noteRef = 'sylunae-drive:note:' + picture.sha256
  const imageRef = 'sylunae-drive:path:' + picture.sha256 + '.png'
  const musicRef = 'sylunae-drive:path:' + music.sha256 + '.mp3'
  snapshot.notes = [{
    id: 'note', title: '测试笔记', folderId: null, tags: [], pinned: false, deletedAt: null, createdAt: now, updatedAt: now,
    content: { type: 'doc', content: [{ type: 'image', attrs: { src: noteRef } }] },
  }]
  snapshot.tracks = [{
    id: 'track', path: musicRef, title: '测试音乐', artist: '', album: '', albumArtist: '', albumId: null, duration: 1,
    cover: 'sylunae-drive:inline:' + picture.sha256 + '.png', missing: false, createdAt: now, updatedAt: now,
  }]
  snapshot.imageLibrary.assets = [{
    id: 'picture', path: imageRef, name: '测试原图', rootId: null, collectionIds: [], relativePath: 'test.png',
    extension: '.png', size: picture.size, mtimeMs: 0, width: 1, height: 1, aspectType: 'square', identity: 'picture',
    hash: picture.sha256, missing: false, metadata: {}, createdAt: now, updatedAt: now,
  }]
  const payloads = { ...snapshot, customWhiteNoise: [{ id: 'custom', title: '音效', localPath: musicRef, duration: 1, size: music.size }] }
  const manifest = object(JSON.stringify({
    format: driveBackupFormat, version: 1, createdAt: now, device: 'desktop',
    sections: Object.fromEntries(driveSectionKeys.map((key) => [key, object(JSON.stringify(payloads[key]))])),
    media: [picture, music], counts: { notes: 1, images: 1, tracks: 1 },
  }))
  const uri = (id: string) => 'https://localhost/' + id
  vi.stubGlobal('fetch', async (url: string) => new Response(bodies.get(url.split('/').at(-1)!) ?? null))
  native.latest.mockImplementation(options => options?.save ? { id: null } : { id: manifest.id, uri: uri(manifest.id) })
  native.download.mockImplementation(async (entry: DriveObject) => ({ uri: uri(entry.id), reused: entry.id === picture.id }))
  native.space.mockResolvedValue({ bytes: 1_000_000, needed: 1_000, cached: 1 })
  native.materialize.mockImplementation(async ({ sha256, kind, extension }) => ({
    path: 'drive-media/' + sha256 + extension,
    uri: 'https://localhost/_capacitor_file_/drive-media/' + sha256 + extension,
    kind,
  }))
  const storage = vi.fn()
  const backup = createAndroidDriveBackup(storage as unknown as NativeCall)
  expect(await backup.latest()).toMatchObject({ id: manifest.id, device: 'desktop', counts: { notes: 1, images: 1, tracks: 1 } })
  const empty = { snapshot: createDefaultSnapshot(), whiteNoise: [] }
  const pending = await backup.download(manifest.id, () => {}, empty)
  expect(pending.snapshot.tracks[0].missing).toBe(true)
  expect(pending.snapshot.notes[0].content.content?.[0].attrs?.src).toBe(noteRef + '.png')
  expect(native.download.mock.calls.some(([entry]) => entry.id === picture.id || entry.id === music.id)).toBe(false)
  native.objects.mockResolvedValue({ files: [picture, music].map((entry) => ({ id: entry.id, size: String(entry.size), sha256Checksum: entry.sha256 })) })
  const restore = await backup.media('download', 'all', pending, () => {})
  expect(restore.snapshot.notes[0].content.content?.[0].attrs?.src).toBe('sylunae-note-asset:' + picture.sha256)
  expect(restore.snapshot.tracks[0].path).toBe('drive-media/' + music.sha256 + '.mp3')
  expect(restore.snapshot.tracks[0].cover).toBe('/_capacitor_file_/drive-media/' + picture.sha256 + '.png')
  expect(restore.snapshot.imageLibrary.assets[0].path).toBe('drive-media/' + picture.sha256 + '.png')
  expect(restore.whiteNoise[0].localPath).toBe(restore.snapshot.tracks[0].path)
  expect(native.materialize).toHaveBeenCalledWith(expect.objectContaining({ kind: 'note', mime: 'image/png' }))

  native.download.mockImplementation(async (entry: DriveObject) => {
    if (entry.id === music.id) throw new Error('摘要校验失败')
    return { uri: uri(entry.id) }
  })
  const partial = await backup.media('download', 'music', pending, () => {})
  expect(partial.missing).toEqual([expect.stringContaining('摘要校验失败')])
  expect(partial.snapshot.tracks[0].path).toBe(musicRef)
  expect(partial.snapshot.tracks[0].cover).toContain('/_capacitor_file_/drive-media/')
  expect(partial.transferred).toBe(1)
  expect(storage).not.toHaveBeenCalled()

  // Re-upload on Android using the media restored from the desktop fixture.
  vi.stubGlobal('window', { location: { origin: 'https://localhost' } })
  native.status.mockResolvedValue({ connected: true, account: { id: 'account', label: 'test' } })
  const sections = new Map<string, Buffer>()
  const localFiles = new Map([
    ['note-assets/' + picture.sha256, Buffer.from('picture-bytes')],
    ['drive-media/' + music.sha256 + '.mp3', Buffer.from('music-bytes')],
    ['drive-media/' + picture.sha256 + '.png', Buffer.from('picture-bytes')],
    ['/_capacitor_file_/drive-media/' + picture.sha256 + '.png', Buffer.from('picture-bytes')],
  ])
  native.stage.mockImplementation(async ({ token, name, data, first }) => {
    const path = token + '-' + name
    const chunk = Buffer.from(data, 'base64')
    sections.set(path, first ? chunk : Buffer.concat([sections.get(path)!, chunk]))
    return { path }
  })
  native.inspect.mockImplementation(async ({ path }) => {
    const bytes = localFiles.get(path) ?? sections.get(path)
    if (!bytes) throw new Error('Missing fixture: ' + path)
    return { name: path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), mime: path.startsWith('note-assets/') ? 'image/png' : 'application/octet-stream' }
  })
  native.objects.mockResolvedValue({ files: [picture, music].map((entry) => ({ id: entry.id, size: String(entry.size), sha256Checksum: entry.sha256 })) })
  native.upload.mockImplementation(async ({ sha256 }) => ({ id: 'android-' + sha256 }))
  native.discard.mockResolvedValue(undefined)
  storage.mockResolvedValue({ value: [] })
  const plan = await backup.prepare(restore.snapshot)
  expect(plan.missing).toEqual([])
  const published = await backup.upload(plan.token, () => {}, { accountId: 'account', head: manifest.id })
  expect(native.upload).toHaveBeenCalledTimes(1)
  const upload = native.upload.mock.calls[0][0]
  expect(upload.save).toBe(true)
  const archive = sections.get(upload.path)!
  const body = JSON.parse(gunzipSync(archive).toString())
  expect(body).toMatchObject({ device: 'Android', version: 2 })
  expect(body.snapshot.notes[0].content.content[0].attrs.src).toBe(noteRef + '.png')
  expect(body.snapshot.tracks[0].path).toBe(musicRef)
  native.latest.mockResolvedValue({ id: published.id, uri: uri(published.id) })
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(archive)))
  const next = await backup.download(published.id, () => {}, empty)
  expect(next.snapshot.tracks[0].path).toBe(musicRef)
  expect(next.snapshot.tracks[0].missing).toBe(true)
})
