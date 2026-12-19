import { Capacitor } from '@capacitor/core'

export function mediaSource(source: string): string {
  if (source.startsWith('sylunae-drive:')) return ''
  return Capacitor.getPlatform() === 'android' && source.startsWith('file://') ? Capacitor.convertFileSrc(source) : source
}
