import type { CountdownEvent, ImageAsset } from '../shared/types'

type LegacyCountdownEvent = Omit<CountdownEvent, 'coverImagePath'> & { coverImageId?: string; coverImagePath?: string }

export function normalizeCountdowns(events: LegacyCountdownEvent[], imageAssets: ImageAsset[] = []): CountdownEvent[] {
  const assetPaths = new Map(imageAssets.map((asset) => [asset.id, asset.path]))
  return events.map((event) => {
    const { coverImageId, ...current } = event
    return {
      ...current,
      targetTime: event.targetTime ?? '09:00',
      precise: event.precise ?? false,
      repeat: event.repeat ?? (event.yearly ? 'yearly' : 'none'),
      mode: event.mode ?? 'auto',
      includeStartDay: event.includeStartDay ?? false,
      accent: event.accent ?? 'neutral',
      coverImagePath: event.coverImagePath || (coverImageId ? assetPaths.get(coverImageId) ?? '' : ''),
    }
  })
}

/** Follow confirmed library relocations only. Same-name files require user choice. */
export function followCoverMoves(events: CountdownEvent[], before: ImageAsset[], after: ImageAsset[]) {
  if (!events.some(item => item.coverImagePath)) return events
  const paths = new Map(after.filter(item => !item.missing).map(item => [item.id, item.path]))
  const moved = new Map<string, string>()
  for (const asset of before) {
    const path = paths.get(asset.id)
    if (path && path !== asset.path) moved.set(asset.path, path)
  }
  if (!moved.size) return events
  return events.map(item => {
    const path = moved.get(item.coverImagePath)
    return path ? { ...item, coverImagePath: path } : item
  })
}
