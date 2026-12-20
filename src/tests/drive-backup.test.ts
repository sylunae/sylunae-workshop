// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { registerGoogleDriveBackup } from '../../electron/main/googleDriveBackup'
import { followCoverMoves } from '../countdowns/normalize'
import { createDefaultSnapshot } from '../shared/defaults'
import type { DriveData, DrivePublishGuard, MediaResult } from '../shared/driveBackup'
import { gunzipSync } from 'node:zlib'
import { createAndroidDriveBackup } from '../platform/androidDriveBackup'

const native = vi.hoisted(() => ({
  objects: vi.fn(), latest: vi.fn(), status: vi.fn(), inspect: vi.fn(), upload: vi.fn(), removeSave: vi.fn(), stage: vi.fn(), discard: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({ Capacitor: { convertFileSrc: (uri: string) => uri }, registerPlugin: () => native }))

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, token?: string, guard?: DrivePublishGuard) => Promise<unknown>>(),
  load: vi.fn(),
  directory: '',
  cloudPath: '',
  reads: 0,
  mutate: false,
}))
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, stat: async (path: string, options: { bigint: true }) => {
    const info = await fs.stat(path, options)
    if (path !== mock.cloudPath) return info
    // Simulate a provider changing ctime but leaving size and mtime unchanged.
    if (++mock.reads === 2 && mock.mutate) await fs.writeFile(path, 'BBBB')
    return { ...info, isFile: () => true, ctimeNs: BigInt(mock.reads) }
  } }
})
vi.mock('electron', () => ({ app: { getPath: () => mock.directory }, ipcMain: { handle: (key: string, fn: never) => mock.handlers.set(key, fn) } }))
vi.mock('../../electron/main/database', () => ({ loadSnapshot: mock.load, getNoteAsset: () => null, putNoteAsset: (bytes: Buffer) => hash(bytes) }))
vi.mock('../../electron/main/resourceManager', () => ({ listResources: async () => ({ items: [] }) }))
vi.mock('../../electron/main/googleDriveAuth', () => ({
  GoogleDriveAuth: class { async token() { return 'test-token' } },
  readGoogleJson: async (response: Response) => {
    if (!response.ok) throw new Error('HTTP ' + response.status)
    return response.json()
  },
}))

afterEach(() => vi.unstubAllGlobals())

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const call = (key: string, token?: string, guard?: DrivePublishGuard) =>
  mock.handlers.get('drive:' + key)!({ sender: { isDestroyed: () => true } }, token, guard)

function setupDrive() {
  const saved = new Map<string, { bytes: Buffer; role: string }>()
  const sessions = new Map<string, { role: string; bytes: Buffer }>()
  let sequence = 0
  const record = (role: string, bytes: Buffer) => {
    const id = 'file-' + sequence++
    saved.set(id, { role, bytes })
    return Response.json({ id, size: String(bytes.length), sha256Checksum: hash(bytes) })
  }
  let rejectMedia = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    if (url.startsWith('capacitor://')) return new Response(new Uint8Array(saved.get(url.slice('capacitor://'.length))!.bytes))
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer test-token')
    const address = new URL(url)
    if (address.pathname.endsWith('/about')) return Response.json({ user: { permissionId: 'account-id', emailAddress: 'test@example.com' } })
    if (address.searchParams.get('alt') === 'media') {
      const file = saved.get(address.pathname.split('/').at(-1)!)
      return file ? new Response(new Uint8Array(file.bytes)) : new Response(null, { status: 404 })
    }
    if (options.method === 'DELETE') {
      saved.delete(address.pathname.split('/').at(-1)!)
      return new Response(null, { status: 204 })
    }
    const mode = address.searchParams.get('uploadType')
    if (mode === 'multipart') {
      const body = Buffer.from(options.body as Uint8Array)
      const boundary = new Headers(options.headers).get('Content-Type')!.split('boundary=')[1]
      const headerEnd = body.indexOf('\r\n\r\n') + 4
      const endMetadata = body.indexOf('\r\n--' + boundary, headerEnd)
      const metadata = JSON.parse(body.subarray(headerEnd, endMetadata).toString())
      const dataStart = body.indexOf('\r\n\r\n', endMetadata) + 4
      const dataEnd = body.lastIndexOf('\r\n--' + boundary)
      if (rejectMedia) return new Response(null, { status: 403 })
      return record(metadata.appProperties.sylunae, body.subarray(dataStart, dataEnd))
    }
    if (mode === 'resumable') {
      const session = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=' + sessions.size
      const metadata = JSON.parse(options.body as string)
      sessions.set(session, { role: metadata.appProperties.sylunae, bytes: Buffer.alloc(0) })
      return new Response(null, { headers: { Location: session } })
    }
    const session = sessions.get(url)
    if (session) {
      if (rejectMedia) return new Response(null, { status: 403 })
      const contentRange = new Headers(options.headers).get('Content-Range')!
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange)!
      expect(Number(range[1])).toBe(session.bytes.length)
      session.bytes = Buffer.concat([session.bytes, Buffer.from(options.body as Uint8Array)])
      return session.bytes.length === Number(range[3])
        ? record(session.role, session.bytes)
        : new Response(null, { status: 308, headers: { Range: 'bytes=0-' + range[2] } })
    }
    const manifest = address.searchParams.get('orderBy') === 'createdTime desc'
    const role = address.searchParams.get('q')?.match(/value='([^']+)'/)?.[1]
    const records = [...saved].filter(([, value]) => value.role === role)
    return Response.json({
      files: (manifest ? records.slice(-1) : records).map(([id, { bytes }]) => ({
        id, size: String(bytes.length), sha256Checksum: hash(bytes),
      })),
    })
  }))
  return {
    saved,
    rejectMedia: () => { rejectMedia = true },
    saves: () => [...saved.values()].filter(({ role }) => role === 'save-v2'),
  }
}

it('publishes a single compressed save separately from batched media and guards both directions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sylunae-drive-test-'))
  mock.directory = directory
  try {
    const image = join(directory, 'test.png')
    const audio = join(directory, 'test.mp3')
    await writeFile(image, 'original image')
    const music = Buffer.alloc(9 * 1024 * 1024, 97)
    await writeFile(audio, music)
    const snapshot = createDefaultSnapshot()
    const dates = { createdAt: snapshot.settings.updatedAt, updatedAt: snapshot.settings.updatedAt }
    snapshot.tracks = [{ id: 'track', path: audio, title: '歌曲', cover: '', artist: '', album: '', albumArtist: '', albumId: null, duration: 1, missing: false, ...dates }]
    snapshot.imageLibrary.assets = [{ id: 'image', path: image, name: '图片', rootId: null, collectionIds: [], relativePath: 'test.png', extension: 'png',
      size: 14, mtimeMs: 0, width: 1, height: 1, aspectType: 'square', identity: 'image', hash: hash(Buffer.from('original image')), missing: false, metadata: {}, ...dates }]
    snapshot.notes = [{ id: 'note', title: '笔记', folderId: null, tags: [], pinned: false, deletedAt: null,
      createdAt: snapshot.settings.updatedAt, updatedAt: snapshot.settings.updatedAt, content: { type: 'doc', content: [
      { type: 'image', attrs: { src: 'data:image/png;base64,' + Buffer.from('original image').toString('base64') } },
    ] } }]
    snapshot.collectionExtras = {
      memes: [{ id: 'meme', text: '测试梗', createdAt: dates.createdAt }],
      stickerPacks: [{ id: 'pack', name: '贴图包', stickers: [{
        id: 'sticker', name: '', fileName: 'test.png', src: 'data:image/png;base64,' + Buffer.from('original image').toString('base64'),
      }] }],
    }
    mock.load.mockImplementation(() => snapshot)
    const drive = setupDrive()
    registerGoogleDriveBackup()

    const oldCover = join(directory, 'old', 'test.png')
    snapshot.countdowns = [{
      id: 'event', title: '旅行', targetDate: '2027-01-01', category: 'travel', note: '保留正文',
      targetTime: '10:00', precise: false, repeat: 'none', mode: 'auto', includeStartDay: false, accent: 'neutral',
      coverImagePath: oldCover, pinned: false, ...dates,
    }]
    const moved = followCoverMoves(snapshot.countdowns, [{ ...snapshot.imageLibrary.assets[0], path: oldCover }], snapshot.imageLibrary.assets)
    expect(moved[0].coverImagePath).toBe(image)
    const first = await call('prepare') as { token: string; missing: string[] }
    expect(first.missing).toEqual([])
    expect(first).toMatchObject({ covers: [{ id: 'event', path: oldCover, title: '任务箱 → 倒数日「旅行」的背景图片' }] })
    const guard = { accountId: 'account-id', head: null }
    const invoke = async (key: string, ...args: unknown[]) => Reflect.apply(mock.handlers.get('drive:' + key)!, undefined, [{ sender: { isDestroyed: () => true } }, ...args])
    const local = { snapshot, whiteNoise: [] }
    const empty = { snapshot: createDefaultSnapshot(), whiteNoise: [] }
    const { id } = await call('upload', first.token, guard) as { id: string }
    expect(drive.saved.size).toBe(1)
    const json = gunzipSync(drive.saves()[0].bytes).toString()
    expect(JSON.parse(json).snapshot.countdowns[0]).toMatchObject({ note: '保留正文', coverImagePath: '' })
    expect(snapshot.countdowns[0].coverImagePath).toBe(oldCover)
    snapshot.countdowns = moved
    expect(json).not.toContain('base64')
    expect(json).not.toContain('test.mp3')
    expect(json).toContain('sylunae-drive:note:' + hash(Buffer.from('original image')) + '.png')
    expect(await call('latest')).toMatchObject({ id, counts: { notes: 1, tracks: 1, images: 1 } })
    // Feed the exact desktop archive into the Android bridge, edit offline without
    // media, then pass the Android output back through the Electron IPC handlers.
    const phone = createAndroidDriveBackup(vi.fn())
    native.latest.mockResolvedValue({ id, uri: 'capacitor://' + id })
    native.status.mockResolvedValue({ connected: true, account: { id: guard.accountId, label: 'Phone' } })
    const fromDesktop = await phone.download(id, () => {}, empty)
    expect(fromDesktop.snapshot.imageLibrary.assets[0].missing).toBe(true)
    fromDesktop.snapshot.notes[0].title = '来自手机'
    let staged = Buffer.alloc(0)
    native.stage.mockImplementation(({ data, first }) => {
      staged = Buffer.concat([first ? Buffer.alloc(0) : staged, Buffer.from(data, 'base64')])
      return { path: 'staged' }
    })
    native.inspect.mockImplementation(() => ({ size: staged.length, sha256: hash(staged) }))
    native.discard.mockResolvedValue(undefined)
    native.removeSave.mockImplementation(({ id }) => { drive.saved.delete(id) })
    native.upload.mockImplementation(() => {
      drive.saved.set('phone', { role: 'save-v2', bytes: staged })
      return { id: 'phone' }
    })
    const phonePlan = await phone.prepare(fromDesktop.snapshot)
    expect(phonePlan.missing).toEqual([])
    await phone.upload(phonePlan.token, () => {}, { ...guard, head: id })
    const phoneResult = await invoke('download', 'phone', local) as DriveData
    expect(phoneResult.snapshot.notes[0].title).toBe('来自手机')
    expect(phoneResult.snapshot.tracks[0].path).toBe(audio)
    expect(drive.saved.size).toBe(1)

    const pending = await invoke('download', 'phone', empty) as DriveData
    expect(pending.snapshot.tracks[0].missing).toBe(true)
    expect(pending.snapshot.imageLibrary.assets[0].missing).toBe(true)
    expect((await invoke('download', 'phone', local)).snapshot.tracks[0].path).toBe(audio)
    const media = (action: string, group: string, value: DriveData) => invoke('media', action, { group, local: value }) as Promise<MediaResult>
    expect((await media('download', 'notes', pending)).missing).toEqual([expect.stringContaining('来自手机 · 云端没有原件')])
    expect((await media('upload', 'notes', local)).transferred).toBe(1)
    expect((await media('upload', 'all', local)).transferred).toBe(1)
    expect((await media('upload', 'all', local)).transferred).toBe(0)
    expect(drive.saved.size).toBe(3)
    const notes = await media('download', 'notes', pending)
    expect(notes.snapshot.notes[0].content.content?.[0].attrs?.src).toBe('sylunae-note-asset:' + hash(Buffer.from('original image')))
    expect(notes.snapshot.tracks[0].missing).toBe(true)
    const restored = await media('download', 'all', notes)
    expect(restored.snapshot.tracks[0].missing).toBe(false)
    expect((await readFile(restored.snapshot.tracks[0].path)).equals(music)).toBe(true)
    expect(await readFile(restored.snapshot.imageLibrary.assets[0].path, 'utf8')).toBe('original image')
    expect(restored.snapshot.collectionExtras.stickerPacks[0].stickers[0].src).toMatch(/^sylunae-note-asset:/)

    const stale = await invoke('prepare', pending.snapshot)
    expect(stale.missing).toEqual([])
    await expect(call('upload', stale.token, guard)).rejects.toThrow('云端')
    const second = await invoke('upload', stale.token, { ...guard, head: 'phone' })
    expect(drive.saves()).toHaveLength(1)
    expect(drive.saved.has('phone')).toBe(false)
    await expect(invoke('download', 'phone', empty)).rejects.toThrow('云端')
    const failed = await invoke('prepare', snapshot)
    drive.rejectMedia()
    await expect(invoke('upload', failed.token, { ...guard, head: second.id })).rejects.toThrow('HTTP 403')
    expect(await call('latest')).toMatchObject({ id: second.id })
    await rm(audio)
    expect((await invoke('prepare', snapshot)).missing).toEqual([expect.stringContaining('音乐箱 → 歌曲 · ' + audio + ' · 原位置找不到文件')])
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it.each([false, true])('checks OneDrive attribute changes against the bytes (modified: %s)', async mutate => {
  const directory = await mkdtemp(join(tmpdir(), 'sylunae-cloud-file-'))
  mock.directory = directory
  mock.cloudPath = join(directory, '【角色】图片.avif')
  mock.reads = 0
  mock.mutate = mutate
  try {
    await writeFile(mock.cloudPath, 'AAAA')
    const snapshot = createDefaultSnapshot()
    snapshot.settings.pomodoroAlarmPath = mock.cloudPath
    mock.load.mockReturnValue(snapshot)
    setupDrive()
    registerGoogleDriveBackup()
    const result = await call('prepare') as { missing: string[]; uploadBytes: number }
    expect(mock.reads).toBe(3)
    if (mutate) {
      expect(result.missing[0]).toContain('读取期间文件已变化')
      expect(result.uploadBytes).toBeGreaterThan(0)
    } else {
      expect(result.missing).toEqual([])
      expect(result.uploadBytes).toBeGreaterThan(0)
    }
  } finally {
    mock.cloudPath = ''
    await rm(directory, { recursive: true, force: true })
  }
})

it('can publish and restore records even when files, embedded assets and the alarm are unavailable', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'drive-unavailable-'))
  mock.directory = directory
  try {
    const snapshot = createDefaultSnapshot()
    const dates = { createdAt: snapshot.settings.updatedAt, updatedAt: snapshot.settings.updatedAt }
    snapshot.settings.pomodoroAlarmPath = join(directory, 'absent.wav')
    snapshot.tracks = [{ ...dates, id: 'song', path: join(directory, 'missing.mp3'), title: '歌曲', cover: '', artist: '', album: '', albumArtist: '', albumId: null, duration: 1, missing: true }]
    snapshot.notes = [{ ...dates, id: 'note', title: '笔记', folderId: null, tags: [], pinned: false, deletedAt: null,
      content: { type: 'doc', content: [
        { type: 'paragraph', content: [{ type: 'text', text: '保留文字' }] },
        { type: 'image', attrs: { src: 'blob:unreadable', caption: '保留图注' } },
      ] } }]
    snapshot.collectionExtras.stickerPacks = [{ id: 'pack', name: '贴纸', stickers: [{ id: 's', name: '失效', fileName: 'a.png', src: 'blob:gone' }] }]
    const source = JSON.stringify(snapshot)
    mock.load.mockReturnValue(snapshot)
    const drive = setupDrive()
    registerGoogleDriveBackup()
    const plan = await call('prepare') as { missing: string[]; token: string }
    expect(plan.missing).toHaveLength(4)
    expect(JSON.stringify(snapshot)).toBe(source)
    const { id } = await call('upload', plan.token, { accountId: 'account-id', head: null }) as { id: string }
    const text = gunzipSync(drive.saves()[0].bytes).toString()
    expect(text).not.toContain('missing.mp3')
    expect(text).not.toContain('blob:')
    const empty = { snapshot: createDefaultSnapshot(), whiteNoise: [] }
    const restored = await Reflect.apply(mock.handlers.get('drive:download')!, undefined, [{ sender: { isDestroyed: () => true } }, id, empty]) as DriveData
    expect(restored.snapshot.tracks[0]).toMatchObject({ title: '歌曲', missing: true })
    expect(restored.snapshot.notes[0].content.content?.[0].content?.[0].text).toBe('保留文字')
    expect(restored.snapshot.notes[0].content.content?.[1].attrs).toMatchObject({ caption: '保留图注', src: expect.stringMatching(/^sylunae-drive:note:[a-f0-9]{64}\.missing$/) })
    expect(restored.snapshot.collectionExtras.stickerPacks[0].stickers[0].src).toContain('.missing')
    native.latest.mockResolvedValue({ id, uri: 'capacitor://' + id })
    const phone = createAndroidDriveBackup(vi.fn())
    const onPhone = await phone.download(id, () => {}, empty)
    expect(onPhone.snapshot.notes).toEqual(restored.snapshot.notes)
    expect(onPhone.snapshot.tracks[0].missing).toBe(true)
    native.objects.mockResolvedValue({ files: [] })
    expect((await phone.media('download', 'all', onPhone, () => {})).transferred).toBe(0)
    mock.load.mockReturnValue(restored.snapshot)
    expect(await call('prepare')).toMatchObject({ missing: [] })
  } finally { await rm(directory, { recursive: true, force: true }) }
})
