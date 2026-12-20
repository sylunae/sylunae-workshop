import { z } from 'zod'
import { snapshotSectionKeys } from '../data/snapshotSections'
import type { AppSnapshot } from './types'
import { createDefaultSnapshot } from './defaults'

export const driveBackupFormat = 'sylunae-drive-backup'
export const driveSectionKeys = [...snapshotSectionKeys, 'customWhiteNoise'] as const
const requiredDriveSections = driveSectionKeys.filter((key) => key !== 'collectionExtras')
export const driveHash = /^[a-f0-9]{64}$/
export const driveFileId = /^[A-Za-z0-9_-]{1,256}$/
// Reserve .missing in the existing portable format so older readers can still open the archive.
export const unavailableMediaRef = /^sylunae-drive:(path|inline|note):[a-f0-9]{64}\.missing$/
export const driveMediaRef = /^sylunae-drive:(path|inline|note):([a-f0-9]{64})(\.[a-z0-9]{1,10})?$/

export const driveObjectSchema = z.object({
  id: z.string().regex(driveFileId),
  sha256: z.string().regex(driveHash),
  size: z.number().int().nonnegative(),
  mime: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/),
})
const ancestorWindow = 256

export type DriveObject = z.infer<typeof driveObjectSchema>

export const driveManifestSchema = z.object({
  format: z.literal(driveBackupFormat),
  version: z.literal(1),
  createdAt: z.iso.datetime(),
  device: z.string(),
  ancestors: z.array(z.string().regex(driveFileId)).max(ancestorWindow).optional(),
  writeId: z.uuid().optional(),
  sections: z.object({
    ...Object.fromEntries(requiredDriveSections.map((key) => [key, driveObjectSchema])) as Record<typeof requiredDriveSections[number], typeof driveObjectSchema>,
    collectionExtras: driveObjectSchema.optional(),
  }).strict(),
  media: z.array(driveObjectSchema),
  counts: z.object({
    notes: z.number().int().nonnegative(),
    tracks: z.number().int().nonnegative(),
    images: z.number().int().nonnegative(),
  }),
}).superRefine(({ media }, context) => {
  if (new Set(media.map(({ sha256 }) => sha256)).size !== media.length) {
    context.addIssue({ code: 'custom', path: ['media'], message: '备份清单包含重复资源' })
  }
})

export type DriveManifest = z.infer<typeof driveManifestSchema>
export type DriveBackupInfo = Pick<DriveManifest, 'createdAt' | 'device' | 'counts'> & { id: string; bytes: number; legacy?: boolean }
export type DriveAccount = { id: string; label: string; availableBytes?: number }
export type DriveProgress = { message: string; completed: number; total: number }
export type DriveUploadResult = { id: string; createdAt: string; cleanupFailed?: boolean }
export type DriveRestorePlan = DriveBackupInfo
export const mediaGroups = { all: '全部资源', notes: '笔记附件', images: '精选图片', music: '音乐与封面', stickers: '表情包', noise: '自定义白噪音', other: '壁纸、铃声等' }
export type MediaGroup = keyof typeof mediaGroups
export type DriveData = { snapshot: AppSnapshot; whiteNoise: DriveWhiteNoise }
export type CoverIssue = { id: string; title: string; path: string; reason: string }
export type MediaResult = DriveData & { covers?: CoverIssue[]; transferred: number; reused: number; missing: string[] }
export type DriveRestoredObject = { file: string; reused: boolean }
export const drivePublishGuard = z.object({ accountId: z.string().min(1), head: z.string().regex(driveFileId).nullable() })
export type DrivePublishGuard = z.infer<typeof drivePublishGuard>
export const driveHeadChanged = '云端存档已变化，请重新核对后操作。'
export type DriveUploadPlan = DriveManifest['counts'] & {
  token: string
  account: DriveAccount
  covers?: CoverIssue[]
  uploadBytes: number
  missing: string[]
}

export type DriveMediaKind = 'path' | 'inline' | 'note'
export type DriveMediaTransform = (source: string, kind: DriveMediaKind, label: string, group?: MediaGroup, countdownId?: string) => Promise<string>

export const customWhiteNoiseSchema = z.array(z.object({
  id: z.string().min(1),
  title: z.string(),
  localPath: z.string().min(1),
  duration: z.number().nonnegative(),
  size: z.number().int().nonnegative(),
}))
export type DriveWhiteNoise = z.infer<typeof customWhiteNoiseSchema>

type DriveConnection = {
  importDevelopmentClient?: () => Promise<boolean>
  status: () => Promise<{ configured: boolean; connected: boolean; account?: DriveAccount }>
  connect: () => Promise<DriveAccount>
  cancelConnect?: () => Promise<void>
  disconnect: () => Promise<void>
}
export type DriveBackupAPI = DriveConnection & {
  account: () => Promise<DriveAccount>
  prepare: (snapshot: AppSnapshot, whiteNoise?: DriveWhiteNoise) => Promise<DriveUploadPlan>
  upload: (token: string, onProgress: (progress: DriveProgress) => void, guard: DrivePublishGuard) => Promise<DriveUploadResult>
  latest: () => Promise<DriveBackupInfo | null>
  download: (id: string, onProgress: (progress: DriveProgress) => void, local: DriveData) => Promise<DriveData>
  media: (action: 'upload' | 'download', group: MediaGroup, local: DriveData, onProgress: (progress: DriveProgress) => void) => Promise<MediaResult>
  hasRollback: () => Promise<boolean>
  rollback: () => Promise<void>
}

export const driveExtensions: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac',
}
export const driveExtensionForMime = (mime: string) => Object.keys(driveExtensions).find(extension => driveExtensions[extension] === mime.toLowerCase()) ??
  ({ 'image/jpg': '.jpg', 'image/vnd.microsoft.icon': '.ico', 'audio/x-wav': '.wav', 'audio/mp3': '.mp3' } as Record<string, string>)[mime.toLowerCase()] ?? '.bin'

/** Media fields are explicit so note text and arbitrary user metadata stay untouched. */
export async function mapDriveSnapshotMedia(snapshot: AppSnapshot, map: DriveMediaTransform): Promise<AppSnapshot> {
  const inline = (source: string, label: string, group: MediaGroup = 'other') => source ? map(source, 'inline', label, group) : Promise.resolve(source)
  const path = (source: string, label: string, group: MediaGroup = 'other') => source ? map(source, 'path', label, group) : Promise.resolve(source)
  const mapItems = async <T, R>(items: T[], transform: (item: T) => Promise<R>) => {
    const result: R[] = []
    for (const item of items) result.push(await transform(item))
    return result
  }
  const noteNode = async (node: AppSnapshot['notes'][number]['content'], label: string): Promise<typeof node> => {
    const isIcon = node.type === 'linkBookmark'
    const image = isIcon ? node.attrs?.iconUrl : node.type === 'image' ? node.attrs?.src : undefined
    const attrs = typeof image === 'string' && image
      ? { ...node.attrs, [isIcon ? 'iconUrl' : 'src']: await map(image, isIcon ? 'inline' : 'note', label, 'notes') }
      : node.attrs
    return { ...node, attrs, content: node.content && await mapItems(node.content, (child) => noteNode(child, label)) }
  }
  const settings = snapshot.settings
  const companion = Array.isArray(settings.deskCompanion?.characters) ? settings.deskCompanion : createDefaultSnapshot().settings.deskCompanion
  return {
    ...snapshot,
    settings: {
      ...settings,
      pomodoroAlarmPath: await path(settings.pomodoroAlarmPath, '设置 → 番茄钟提示音'),
      homeWallpaper: await inline(settings.homeWallpaper, '首页壁纸'),
      homeWallpapers: await mapItems(settings.homeWallpapers, async (item) => ({
        ...item, image: await inline(item.image, '首页 → 壁纸「' + (item.title || '未命名') + '」'),
      })),
      deskCompanion: {
        ...companion,
        characters: await mapItems(companion.characters, async (character) => ({
          ...character,
          image: await inline(character.image, '桌面小伙伴 → ' + character.name + '的图片'),
          pressSound: await inline(character.pressSound, `桌面小伙伴 → ${character.name}按下音效`),
          releaseSound: await inline(character.releaseSound, `桌面小伙伴 → ${character.name}松开音效`),
        })),
      },
    },
    bangumi: snapshot.bangumi && { ...snapshot.bangumi, items: await mapItems(snapshot.bangumi.items, async (item) => ({
      ...item, cover: await inline(item.cover, item.name),
    })) },
    tracks: await mapItems(snapshot.tracks, async (track) => ({
      ...track, path: await path(track.path, track.title, 'music'), cover: await inline(track.cover, `${track.title}封面`, 'music'),
    })),
    albums: await mapItems(snapshot.albums, async (album) => ({ ...album, cover: await inline(album.cover, `${album.title}封面`, 'music') })),
    notes: await mapItems(snapshot.notes, async (note) => ({ ...note, content: await noteNode(note.content, note.title || '笔记附件') })),
    collectionExtras: {
      ...snapshot.collectionExtras,
      stickerPacks: await mapItems(snapshot.collectionExtras.stickerPacks, async (pack) => ({
        ...pack,
        stickers: await mapItems(pack.stickers, async (sticker) => ({
          ...sticker, src: await map(sticker.src, 'note', pack.name + ' → ' + (sticker.name || sticker.fileName), 'stickers'),
        })),
      })),
    },
    imageLibrary: {
      ...snapshot.imageLibrary,
      assets: await mapItems(snapshot.imageLibrary.assets, async (asset) => ({ ...asset, path: await path(asset.path, asset.name, 'images') })),
    },
    countdowns: await mapItems(snapshot.countdowns, async (item) => ({ ...item, coverImagePath: item.coverImagePath && await map(item.coverImagePath, 'path', `任务箱 → 倒数日「${item.title}」的背景图片`, 'other', item.id) })),
    launcherLinks: await mapItems(snapshot.launcherLinks, async (item) => ({
      ...item, faviconUrl: item.faviconUrl && await inline(item.faviconUrl, `${item.title}图标`),
    })),
  }
}
