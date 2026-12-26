export function backupExportKey(name?: string) {
  const section = typeof name === 'string' && /^siyue-(home|tasks|notes|music|collection|tools|settings)-backup-/.exec(name)
  return section ? 'backup-export-' + section[1] : 'backup-export'
}
