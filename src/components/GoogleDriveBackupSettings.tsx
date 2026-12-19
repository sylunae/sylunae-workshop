import { useEffect, useState } from 'react'
import { Cloud, Download, FileWarning, Upload } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import { readDriveResources } from '../app/driveLocalState'
import type { DriveAccount, DriveBackupAPI, DriveBackupInfo, DriveProgress, DriveRestorePlan, DriveUploadPlan } from '../shared/driveBackup'
import { ConfirmDialog } from './ConfirmDialog'
import { Button } from './ui/button'
import { Progress } from './ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { driveMediaRef, mapDriveSnapshotMedia, mediaGroups, type DriveData, type MediaGroup } from '../shared/driveBackup'

const countText = ({ notes, tracks, images }: DriveUploadPlan | DriveBackupInfo['counts']) =>
  '笔记 ' + notes + ' 条 · 音乐 ' + tracks + ' 首 · 图片 ' + images + ' 张'

function sizeText(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB'
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MiB'
  return (bytes / 1024 ** 3).toFixed(2) + ' GiB'
}

function dateText(date: string) { return new Date(date).toLocaleString() }

export function GoogleDriveBackupSettings({ api }: { api: DriveBackupAPI }) {
  const { flush, installDrive, rollbackDrive, snapshot, snapshotEpoch } = useAppStore()
  const [group, setGroup] = useState<MediaGroup>('all')
  const [pending, setPending] = useState<string[]>([])
  const [configured, setConfigured] = useState<boolean>()
  const [connected, setConnected] = useState(false)
  const [account, setAccount] = useState<DriveAccount>()
  const [busy, setBusy] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [progress, setProgress] = useState<DriveProgress>()
  const [upload, setUpload] = useState<{ plan: DriveUploadPlan; head: DriveBackupInfo | null }>()
  const [restore, setRestore] = useState<DriveRestorePlan>()
  const [missing, setMissing] = useState<string[]>([])
  const [rollbackAvailable, setRollbackAvailable] = useState(false)
  const [confirmRollback, setConfirmRollback] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean }>()

  useEffect(() => {
    if (!snapshot || !connected) return
    let active = true
    const labels = new Map<string, string>()
    const collect = async (value: string, _: string, label: string, section: MediaGroup = 'other') => {
      if (driveMediaRef.test(value) && (group === 'all' || group === section)) labels.set(value, mediaGroups[section] + ' · ' + label)
      return value
    }
    void mapDriveSnapshotMedia(snapshot, collect).then(async () => {
      for (const item of await readDriveResources()) await collect(item.localPath, 'path', item.title, 'noise')
      if (active) setPending([...labels.values()])
    }).catch(() => { if (active) setPending([...labels.values()]) })
    return () => { active = false }
    // Settings is modal. Re-index only on opening, restoring or changing the filter.
  }, [snapshotEpoch, Boolean(snapshot), connected, group])

  useEffect(() => {
    let active = true
    void api.status().then((status) => {
      if (active) {
        setConfigured(status.configured)
        setConnected(status.connected)
        setAccount(status.account)
      }
    }).catch(() => { if (active) setMessage({ text: '无法读取 Google Drive 连接状态。', error: true }) })
    const refreshRollback = () => void api.hasRollback().then((available) => {
      if (active) setRollbackAvailable(available)
    }).catch(() => { /* The restore itself can still be used. */ })
    refreshRollback()
    window.addEventListener('sylunae-resources-changed', refreshRollback)
    return () => { active = false; window.removeEventListener('sylunae-resources-changed', refreshRollback) }
  }, [api])

  const run = async (work: () => Promise<void>, showInDialog = false) => {
    setBusy(true)
    setMessage(undefined)
    try { await work() }
    catch (error) {
      if (showInDialog) throw error
      setMessage({ text: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : 'Google Drive 操作失败。', error: true })
    } finally { setBusy(false); setProgress(undefined) }
  }

  const connect = () => void run(async () => {
    setConnecting(true)
    try {
      setAccount(await api.connect())
      setConnected(true)
      setMessage({ text: '已连接 Google Drive。' })
    } finally { setConnecting(false) }
  })

  const cancelConnect = () => void api.cancelConnect?.().catch(() => {
    setMessage({ text: '取消授权失败，请稍后重试。', error: true })
  })

  const importClient = () => void run(async () => {
    if (await api.importDevelopmentClient?.()) {
      setConfigured(true)
      setMessage({ text: '桌面 OAuth 配置已导入，可以连接 Google Drive。' })
    }
  })

  const disconnect = (showInDialog = false) => run(async () => {
    await api.disconnect()
    setConnected(false)
    setAccount(undefined)
    setMissing([])
    setMessage({ text: '已断开此设备的连接。' })
  }, showInDialog)

  const localData = async (): Promise<DriveData> => {
    const current = await flush()
    if (!current) throw new Error('本地数据尚未加载。')
    return { snapshot: current, whiteNoise: await readDriveResources() }
  }

  const transfer = (action: 'upload' | 'download') => void run(async () => {
    setMissing([])
    setProgress({ message: '正在检查媒体资源', completed: 0, total: 0 })
    const local = await localData()
    const result = await api.media(action, group, local, setProgress)
    if (action === 'download' && result.transferred) await installDrive(local, result, true)
    setMissing(result.missing)
    const summary = (action === 'upload' ? '已上传 ' : '已补齐 ') + result.transferred + ' 项，跳过重复资源 ' + result.reused + ' 项。'
    const detail = result.missing.length ? (action === 'upload' ? '以下文件无法读取。' : '云端缺少以下文件，请在原设备上传。') : ''
    setMessage({ text: summary + detail, error: Boolean(detail) })
  })

  const checkUpload = () => void run(async () => {
    setMissing([])
    setProgress({ message: '正在整理本机文件引用和压缩存档', completed: 0, total: 0 })
    const { snapshot, whiteNoise: resources } = await localData()
    const head = await api.latest()
    const plan = await api.prepare(snapshot, resources)
    setAccount(plan.account)
    if (plan.missing.length) {
      setMissing(plan.missing)
      setMessage({ text: '存档未覆盖。请检查以下文件。若使用 OneDrive，请确认文件已下载到本机后重试。', error: true })
    } else if (plan.account.availableBytes !== undefined && plan.uploadBytes > plan.account.availableBytes) {
      setMessage({ text: 'Google Drive 可用空间不足。', error: true })
    } else {
      setUpload({ plan, head })
    }
  })

  const checkRestore = () => void run(async () => {
    setMissing([])
    setProgress({ message: '正在读取云端存档信息', completed: 0, total: 0 })
    const backup = await api.latest()
    if (backup) {
      setRestore(backup)
    }
    else setMessage({ text: '此账号还没有云端备份。请先在一台设备上上传。' })
  })

  const progressView = progress && <div role="status">
    <p>{progress.message}{progress.total > 0 && ' · ' + progress.completed + ' / ' + progress.total}</p>
    {progress.total > 0 && <Progress value={progress.completed * 100 / progress.total} />}
  </div>
  const working = busy
  return <section className="settings-pane google-drive-settings">
    <div className="settings-title">
      <span><Cloud aria-hidden="true" size={20} /></span>
      <div><h3>Google Drive 备份</h3><p>仅手动传输。存档包含正文和文件索引，媒体原件请单独上传。</p></div>
    </div>
    {account && <p className="settings-note">当前账号 · <span className="user-content">{account.label}</span></p>}
    {configured === false && <p className="settings-note">{api.importDevelopmentClient
      ? '桌面开发版需要先导入 Google Cloud 的桌面 OAuth 客户端 JSON。'
      : '此版本暂不支持连接 Google Drive。'}</p>}
    {connecting && api.cancelConnect && <p className="settings-note" role="status">请在浏览器完成授权。若页面报错或已关闭，可以取消后重试。</p>}
    <div className="settings-actions">
      {configured === false && api.importDevelopmentClient && <Button variant="outline" disabled={working} onClick={importClient}>导入桌面 OAuth 配置</Button>}
      {configured && <Button variant="outline" disabled={working} onClick={connected ? () => setConfirmDisconnect(true) : connect}>
        {connected ? '断开连接' : '连接 Google Drive'}
      </Button>}
      {connecting && api.cancelConnect && <Button variant="outline" onClick={cancelConnect}>取消授权</Button>}
      {connected && <>
        <Button disabled={working} onClick={checkUpload}><Upload size={16} />覆盖云端存档</Button>
        <Button variant="outline" disabled={working} onClick={checkRestore}><Download size={16} />下载云端存档</Button>
      </>}
      {rollbackAvailable && <Button variant="outline" disabled={working} onClick={() => { setConfirmRollback(true) }}>撤销上次恢复</Button>}
    </div>
    {connected && <>
      <h4>媒体资源</h4>
      <p className="settings-note">选一个分类或全部资源。上传会跳过已有文件，下载只补齐本机缺少的文件。</p>
      <div className="settings-actions">
        <Select value={group} onValueChange={value => { setGroup(value as MediaGroup); setMissing([]); setMessage(undefined) }} disabled={working}>
          <SelectTrigger aria-label="媒体范围"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(mediaGroups).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" disabled={working} onClick={() => transfer('upload')}><Upload size={16} />上传缺失资源</Button>
        <Button variant="outline" disabled={working || !pending.length} onClick={() => transfer('download')}><Download size={16} />下载缺失资源（{pending.length}）</Button>
      </div>
      {pending.length > 0 && <details><summary>查看本机未下载的文件</summary>
        <ul className="google-drive-missing">{pending.map((name, i) => <li className="user-content" key={i}>{name}</li>)}</ul>
      </details>}
    </>}
    {!upload && !restore && progressView}
    {message && <p className={'notice ' + (message.error ? 'error' : 'success')} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {missing.length > 0 && <ul className="google-drive-missing">{missing.map((item) => <li className="user-content" key={item}>{item}</li>)}</ul>}
    <ConfirmDialog open={confirmDisconnect} onOpenChange={setConfirmDisconnect}
      title="断开 Google Drive 连接？" description="断开后，云端存档和媒体文件会继续保留。"
      confirmLabel="断开连接" destructive icon={<Cloud />} onConfirm={() => disconnect(true)} />
    <ConfirmDialog open={Boolean(upload)} onOpenChange={(open) => { if (!open) { setUpload(undefined) } }}
      title="覆盖云端存档？" confirmLabel="开始上传" destructive icon={<FileWarning />}
      description={upload && <>
        <span className="backup-preview">{upload.plan.account.label}{'\n'}{countText(upload.plan)}</span>
        <span className="backup-preview">仅保留一个云端存档，覆盖后无法找回旧存档。此次不上传媒体原件。</span>
        <span className="backup-preview">本机压缩存档 · {sizeText(upload.plan.uploadBytes)}</span>
        {upload.head && <span className="backup-preview">云端 · {upload.head.device} · {dateText(upload.head.createdAt)} · {countText(upload.head.counts)}</span>}
        {progressView}
      </>}
      onConfirm={() => run(async () => {
        if (!upload) return
        const accountId = upload.plan.account.id
        const result = await api.upload(upload.plan.token, setProgress, { accountId, head: upload.head?.id ?? null })
        setMessage({ text: result.cleanupFailed ? '已上传，但旧存档清理失败。' : '已覆盖云端存档。新媒体请单独上传。', error: result.cleanupFailed })
      }, true)} />
    <ConfirmDialog open={Boolean(restore)} onOpenChange={(open) => { if (!open) { setRestore(undefined) } }}
      title="用云端备份替换此设备的数据？" confirmLabel="下载并恢复" destructive icon={<FileWarning />}
      description={restore && <>
        <span className="backup-preview">{dateText(restore.createdAt)} · {restore.device}{'\n'}{countText(restore.counts)} · {sizeText(restore.bytes)}</span>
        {snapshot && <span className="backup-preview">本机 · {countText({ notes: snapshot.notes.length, tracks: snapshot.tracks.length, images: snapshot.imageLibrary.assets.length })}</span>}
        <span className="backup-preview">将覆盖本机修改并更新唯一的本地回退副本。缺少的媒体请单独下载。</span>
        {restore.legacy && <span className="backup-preview">旧版完整备份不含后来独立同步的笔记，请先核对原设备。</span>}
        {progressView}
      </>}
      onConfirm={() => run(async () => {
        if (!restore) return
        const local = await localData()
        const result = await api.download(restore.id, setProgress, local)
        await installDrive(local, result)
        setRollbackAvailable(true)
        setMessage({ text: '已恢复存档，可在媒体资源中补齐未下载的文件。' })
      }, true)} />
    <ConfirmDialog open={confirmRollback} onOpenChange={setConfirmRollback}
      title="回到云端恢复之前？" confirmLabel="回退本地数据" destructive icon={<FileWarning />}
      description="回退会替换当前数据、清除这次恢复以后的本地修改，且不能再次撤销。"
      onConfirm={() => run(async () => {
        await rollbackDrive()
        window.dispatchEvent(new Event('sylunae-resources-changed'))
        setRollbackAvailable(false)
        setMessage({ text: '已回到云端恢复之前的本地版本。' })
      }, true)} />
  </section>
}
