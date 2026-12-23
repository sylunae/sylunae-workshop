import { useEffect, useMemo, useRef, useState } from 'react'
import { Album, ArrowLeft, CheckSquare2, Disc3, FileMusic, FolderOpen, Heart, ListMusic, ListPlus, LocateFixed, MoreHorizontal, Pause, PencilLine, Play, Plus, Search, Trash2, UserRound, X } from 'lucide-react'
import type { MusicAlbum, MusicTrack } from '../shared/types'
import { unavailableMediaRef } from '../shared/driveBackup'
import { useAppStore } from '../app/AppStore'
import { albumCover, reconcileMusicLibrary } from '../music/albums'
import { formatDuration } from '../utils'
import { isAndroid } from '../platform/environment'
import { usePersistentState } from '../lib/usePersistentState'
import { BatchActionBar } from './BatchActionBar'
import { ConfirmDialog } from './ConfirmDialog'
import { ContentPagination } from './ContentPagination'
import { EmptyState } from './Icons'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Combobox } from './ui/combobox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu'
import { Input } from './ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'

const tabs = { tracks: '全部', recent: '最近添加', favorites: '收藏', albums: '专辑', artists: '艺人', playlists: '歌单' }
type Tab = keyof typeof tabs
const sorts = { added: '最近添加', title: '歌曲名称', artist: '艺人', album: '专辑', duration: '时长优先' }
type Sort = keyof typeof sorts
const pageSize = 60
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase()
const artistName = (track: MusicTrack) => track.artist || '未知艺术家'
const formTitles = { playlist: '加入歌单', album: '移到专辑', edit: '编辑信息' }
type Form = keyof typeof formTitles

interface MusicLibraryProps {
  tracks: MusicTrack[]
  albums: MusicAlbum[]
  view: 'tracks' | 'albums'
  currentId: string | null
  playing: boolean
  locateRequest: number
  onViewChange: (view: 'tracks' | 'albums') => void
  onPlay: (track: MusicTrack, ids: string[]) => void
  onToggle: () => void
  onAlbum: (album: MusicAlbum) => void
  onCreateAlbum: () => void
  onEdit: (track: MusicTrack) => void
  onRelocate: (track: MusicTrack) => Promise<void>
  onRemove: (ids: Set<string>) => void
  onError: (message: string) => void
}

export function MusicLibrary({ tracks, albums, view, currentId, playing, locateRequest, onViewChange, onPlay, onToggle, onAlbum, onCreateAlbum, onEdit, onRelocate, onRemove, onError }: MusicLibraryProps) {
  const { update } = useAppStore()
  const [filter, setFilter] = useState<Tab>('tracks')
  const tab = view === 'albums' ? 'albums' : filter
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = usePersistentState<Sort>('music.sort', 'added')
  const [page, setPage] = useState(1)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [removing, setRemoving] = useState<Set<string> | null>(null)
  const [form, setForm] = useState<{ kind: Form; ids: Set<string> } | null>(null)
  const [name, setName] = useState('')
  const [albumArtist, setAlbumArtist] = useState('')
  const anchor = useRef<string | null>(null)
  const library = useRef<HTMLDivElement>(null)
  const activeRow = useRef<HTMLDivElement>(null)
  const [locating, setLocating] = useState(false)
  const lastLocate = useRef(locateRequest)
  const term = normalize(query)
  const browsingGroups = (tab === 'artists' || tab === 'playlists') && !group
  const playlists = useMemo(() => [...new Set(tracks.flatMap((track) => track.playlists ?? []))].sort(collator.compare), [tracks])
  const albumTracks = useMemo(() => {
    const result = new Map<string, MusicTrack[]>()
    for (const track of tracks) {
      if (!track.albumId) continue
      const members = result.get(track.albumId) ?? []
      members.push(track)
      result.set(track.albumId, members)
    }
    return result
  }, [tracks])
  const albumById = useMemo(() => new Map(albums.map((album) => [album.id, album])), [albums])
  const groups = useMemo(() => {
    if (!browsingGroups) return []
    const counts = new Map<string, number>()
    for (const track of tracks) {
      const keys = tab === 'artists' ? [artistName(track)] : track.playlists ?? []
      for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts].filter(([key]) => normalize(key).includes(term)).sort(([a], [b]) => collator.compare(a, b))
  }, [tracks, browsingGroups, tab, term])
  const filteredAlbums = useMemo(() => albums.filter((album) => normalize(album.title + ' ' + album.artist).includes(term)), [albums, term])
  const filtered = useMemo(() => {
    if (tab === 'albums' || browsingGroups) return []
    const recent = Date.now() - 30 * 86400000
    const result = tracks.filter((track) => {
      if (tab === 'recent' && !(Date.parse(track.createdAt) >= recent)) return false
      if (tab === 'favorites' && !track.favorite) return false
      if (tab === 'artists' && artistName(track) !== group) return false
      if (tab === 'playlists' && !track.playlists?.includes(group)) return false
      return !term || normalize([track.title, track.artist, track.album, track.albumArtist].join(' ')).includes(term)
    })
    return result.sort((a, b) => {
      if (sort === 'added') return b.createdAt.localeCompare(a.createdAt)
      if (sort === 'duration') return b.duration - a.duration
      return collator.compare(a[sort], b[sort]) || collator.compare(a.title, b.title)
    })
  }, [tracks, tab, browsingGroups, group, term, sort])
  const total = tab === 'albums' ? filteredAlbums.length : browsingGroups ? groups.length : filtered.length
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(pageCount, page)
  const start = (currentPage - 1) * pageSize
  const selectedCount = useMemo(() => selection ? filtered.filter((track) => selection.has(track.id)).length : 0, [filtered, selection])
  const all = filtered.length > 0 && selectedCount === filtered.length
  const leaveSelection = () => { setSelection(null); anchor.current = null }
  useEffect(() => {
    const root = library.current
    const page = root?.closest('.music-page')
    if (root && page) {
      const offset = root.getBoundingClientRect().top - page.getBoundingClientRect().top
      if (offset < 0) page.scrollTop += offset
    }
  }, [tab, group, term, sort])
  const changeTab = (next: Tab) => {
    setFilter(next === 'albums' ? 'tracks' : next)
    const nextView = next === 'albums' ? 'albums' : 'tracks'
    if (view !== nextView) onViewChange(nextView)
    setGroup('')
    setQuery('')
    setPage(1)
    leaveSelection()
  }
  useEffect(() => {
    if (view === 'albums') { setFilter('tracks'); setGroup(''); leaveSelection(); setPage(1) }
  }, [view])
  useEffect(() => {
    if (lastLocate.current === locateRequest) return
    lastLocate.current = locateRequest
    setFilter('tracks')
    setGroup('')
    setQuery('')
    setLocating(true)
  }, [locateRequest])
  useEffect(() => {
    if (!locating || tab !== 'tracks' || term) return
    const index = filtered.findIndex((track) => track.id === currentId)
    if (index >= 0 && Math.floor(index / pageSize) + 1 !== currentPage) {
      setPage(Math.floor(index / pageSize) + 1)
      return
    }
    activeRow.current?.scrollIntoView({ block: 'center' })
    setLocating(false)
  }, [locating, filtered, currentId, currentPage, tab, term])
  const toggle = (id: string, shift: boolean) => {
    if (!selection) return
    const next = new Set(selection)
    const first = shift ? filtered.findIndex((track) => track.id === anchor.current) : -1
    if (first >= 0) {
      const last = filtered.findIndex((track) => track.id === id)
      for (let i = Math.min(first, last); i <= Math.max(first, last); i++) next.add(filtered[i].id)
    } else if (next.has(id)) next.delete(id)
    else next.add(id)
    anchor.current = id
    setSelection(next)
  }
  const toggleAll = () => {
    const next = new Set(selection)
    for (const track of filtered) {
      if (all) next.delete(track.id)
      else next.add(track.id)
    }
    anchor.current = null
    setSelection(next)
  }
  const changeTracks = (ids: Set<string>, patch: (track: MusicTrack) => Partial<MusicTrack>, reconcile = false) => {
    const updatedAt = new Date().toISOString()
    update((state) => {
      const changed = state.tracks.map((track) => ids.has(track.id) ? { ...track, ...patch(track), updatedAt } : track)
      return reconcile ? { ...state, ...reconcileMusicLibrary(changed, state.albums) } : { ...state, tracks: changed }
    })
  }
  const openForm = (kind: Form, ids: Set<string>) => {
    setName('')
    setAlbumArtist('')
    setForm({ kind, ids })
  }
  const submit = () => {
    if (!form) return
    const value = name.trim()
    const artist = albumArtist.trim()
    if (!value && !(form.kind === 'edit' && artist)) return
    if (form.kind === 'playlist') {
      const playlist = playlists.find((key) => normalize(key) === normalize(value)) ?? value
      changeTracks(form.ids, (track) => ({ playlists: [...new Set([...(track.playlists ?? []), playlist])] }))
    } else if (form.kind === 'album') {
      const album = albums.find((item) => normalize(item.title) === normalize(value))
      changeTracks(form.ids, () => ({ album: album?.title ?? value, albumId: album?.id ?? null, albumArtist: album?.artist ?? '' }), true)
    } else {
      changeTracks(form.ids, () => ({ ...(value && { artist: value }), ...(artist && { albumArtist: artist }) }), true)
    }
    setForm(null)
    leaveSelection()
  }
  const showGroup = (key: string) => { setGroup(key); setPage(1); setQuery(''); leaveSelection() }
  const options = useMemo(() => albums.map((item) => item.title), [albums])
  const destinations = form?.kind === 'playlist' ? playlists : options
  const destinationLabel = form?.kind === 'playlist' ? '歌单名称' : '专辑名称'

  return <div className="music-library" ref={library} data-selecting={Boolean(selection)}>
    <div className="music-library-toolbar">
      <Tabs value={tab} onValueChange={(next) => changeTab(next as Tab)}>
        <TabsList aria-label="音乐资料库视图">{Object.entries(tabs).map(([key, label]) =>
          <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}</TabsList>
      </Tabs>
      <div className="music-filters">
        <label className="search-box"><Search size={16} />
          <Input className="inline-input" aria-label="搜索音乐资料库" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }}
            placeholder={browsingGroups ? '搜索' + tabs[tab] : tab === 'albums' ? '搜索专辑或艺人' : '搜索歌曲、艺人、专辑'} />
          {query && <Button variant="ghost" size="icon-xs" aria-label="清除搜索" onClick={() => { setQuery(''); setPage(1) }}><X /></Button>}
        </label>
        {tab === 'albums' ? <Button variant="outline" onClick={onCreateAlbum}><Plus />新建专辑</Button> : !browsingGroups &&
          <Select value={sort} onValueChange={(value) => { setSort(value as Sort); setPage(1) }}>
            <SelectTrigger aria-label="歌曲排序"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(sorts).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
          </Select>}
      </div>
    </div>
    {(group || term || tab === 'recent' || tab === 'favorites') && <div className="music-result-info">
      {group && <Button variant="ghost" onClick={() => showGroup('')}><ArrowLeft /><span className="user-content">{group}</span></Button>}
      {tab === 'recent' && '近 30 天 · '}{total} {browsingGroups || tab === 'albums' ? '项' : '首'}
    </div>}
    {!total ? <EmptyState icon={<FileMusic size={26} />} title={term ? '没有匹配结果' : '暂无' + (tab === 'tracks' || tab === 'recent' || group ? '歌曲' : tabs[tab])} />
      : browsingGroups ? <div className="music-group-grid">{groups.slice(start, start + pageSize).map(([key, count]) =>
        <button key={key} onClick={() => showGroup(key)}>{tab === 'artists' ? <UserRound /> : <ListMusic />}<strong className="user-content">{key}</strong><span>{count} 首</span></button>)}</div>
      : tab === 'albums' ? <div className="music-album-grid">{filteredAlbums.slice(start, start + pageSize).map((album) => {
        const members = albumTracks.get(album.id) ?? []
        const cover = albumCover(album, members)
        return <button className="music-album-card" key={album.id} onClick={() => onAlbum(album)}>
          <div className="music-album-cover">{cover ? <img loading="lazy" src={cover} alt="" /> : <Disc3 size={42} />}</div>
          <div className="music-album-info"><strong className="private-music-title">{album.title}</strong><span className="private-music-artist">{album.artist}</span><small>{members.length} 首歌曲</small></div>
        </button>
      })}</div>
      : <div className="track-table">{filtered.slice(start, start + pageSize).map((track, index) => {
        const active = currentId === track.id
        const checked = selection?.has(track.id)
        const album = track.albumId ? albumById.get(track.albumId) : undefined
        const play = () => active ? onToggle() : onPlay(track, filtered.map((item) => item.id))
        const missing = unavailableMediaRef.test(track.path) ? '原件缺失' : track.path.startsWith('sylunae-drive:') ? '音频未下载' : '文件已移动或删除'
        return <div key={track.id} ref={active ? activeRow : undefined}
          className={`track-row${active ? ' active' : ''}${checked ? ' selected' : ''}${track.missing ? ' missing' : ''}`}
          onClick={(event) => {
            const target = event.target as Element
            if (!event.currentTarget.contains(target) || target.closest('button') || event.detail > 1) return
            if (selection) toggle(track.id, event.shiftKey)
            else if (!track.missing) play()
          }}>
          {selection ? <Checkbox aria-label={`选择 ${track.title}`} checked={checked} onClick={(event) => { event.stopPropagation(); toggle(track.id, event.shiftKey) }} />
            : <button className="track-play" aria-label={`${active && playing ? '暂停' : '播放'} ${track.title}`} disabled={track.missing} onClick={play}>
              {active ? playing ? <Pause size={16} /> : <Play size={16} /> : <><span>{start + index + 1}</span><Play size={16} /></>}
            </button>}
          <div className="track-title">
            <strong className="private-music-title">{track.title}</strong>
            {track.favorite && <Heart size={14} fill="currentColor" aria-label="已收藏" />}
            <span className={track.missing ? 'track-missing' : 'private-music-artist'}>{track.missing ? missing : artistName(track)}</span>
          </div>
          <span className="track-artist private-music-artist">{artistName(track)}</span>
          {album && !selection ? <button className="track-album track-album-link private-music-album" onClick={() => onAlbum(album)}>{track.album}</button>
            : <span className="track-album private-music-album">{track.album}</span>}
          <span className="track-duration">{formatDuration(track.duration)}</span>
          {!selection && <div className="track-actions">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`更多歌曲操作：${track.title}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => { anchor.current = track.id; setSelection(new Set([track.id])) }}><CheckSquare2 />批量选择</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => changeTracks(new Set([track.id]), (item) => ({ favorite: !item.favorite }))}><Heart />{track.favorite ? '取消收藏' : '收藏'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openForm('playlist', new Set([track.id]))}><ListPlus />加入歌单</DropdownMenuItem>
                {tab === 'playlists' && <DropdownMenuItem onSelect={() => changeTracks(new Set([track.id]), (item) => ({ playlists: item.playlists?.filter((key) => key !== group) }))}>从歌单移除</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => openForm('album', new Set([track.id]))}><Album />移到专辑</DropdownMenuItem>
                {track.missing && <DropdownMenuItem onSelect={() => void onRelocate(track).catch(() => onError('无法重新关联音频文件'))}><LocateFixed />重新定位</DropdownMenuItem>}
                <DropdownMenuItem disabled={track.missing} onSelect={() => void window.sylunae?.music.showInFolder(track.path).catch(() => onError('无法打开音频文件'))}><FolderOpen />{isAndroid ? '导出音频文件' : '在文件夹中显示'}</DropdownMenuItem>
                <DropdownMenuItem disabled={track.missing} onSelect={() => onEdit(track)}><PencilLine />编辑元信息</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(new Set([track.id]))}><Trash2 />移除索引</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>}
        </div>
      })}</div>}
    <ContentPagination page={currentPage} pageCount={pageCount} onPageChange={setPage} scrollTargetRef={library} />
    {selection && <BatchActionBar count={selection.size} unit="首" visibleCount={filtered.length} hiddenCount={selection.size - selectedCount}
      allSelected={all} onToggleAll={toggleAll} onClose={leaveSelection}>
      <Button variant="ghost" disabled={!selection.size} onClick={() => openForm('playlist', selection)}>加入歌单</Button>
      <Button variant="ghost" disabled={!selection.size} onClick={() => openForm('album', selection)}>移到专辑</Button>
      <Button variant="ghost" disabled={!selection.size} onClick={() => openForm('edit', selection)}>编辑信息</Button>
      {tab === 'playlists' ? <Button variant="ghost" className="batch-danger" disabled={!selection.size} onClick={() => {
        changeTracks(selection, (item) => ({ playlists: item.playlists?.filter((key) => key !== group) }))
        leaveSelection()
      }}>从歌单移除</Button> : <Button variant="ghost" className="batch-danger" disabled={!selection.size} onClick={() => setRemoving(selection)}>移除</Button>}
    </BatchActionBar>}
    <Dialog open={Boolean(form)} onOpenChange={(open) => { if (!open) setForm(null) }}>
      {form && <DialogContent className="music-album-action-dialog">
        <DialogHeader><DialogTitle>{formTitles[form.kind]} · {form.ids.size} 首</DialogTitle>
          <DialogDescription>{form.kind === 'edit' ? '留空的字段保持不变，仅修改资料库。' : form.kind === 'album' ? '歌曲将从原专辑移出，仅修改资料库。' : '可选择已有歌单或输入新名称。'}</DialogDescription>
        </DialogHeader>
        <div className="music-album-action-fields">
          {form.kind === 'edit' ? <>
            <label>艺人<Input autoFocus value={name} onChange={(event) => setName(event.target.value)} /></label>
            <label>专辑艺人<Input value={albumArtist} onChange={(event) => setAlbumArtist(event.target.value)} /></label>
          </> : !destinations.length ? <Input autoFocus value={name} onChange={(event) => setName(event.target.value)}
            aria-label={destinationLabel} placeholder={destinationLabel} />
            : <Combobox className="music-destination" autoFocus value={name} onValueChange={setName} options={destinations} aria-label={destinationLabel}
            placeholder={destinationLabel} emptyMessage="输入新名称即可创建" />}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setForm(null)}>取消</Button>
          <Button disabled={!name.trim() && !albumArtist.trim()} onClick={submit}>{form.kind === 'edit' ? '保存' : formTitles[form.kind]}</Button>
        </DialogFooter>
      </DialogContent>}
    </Dialog>
    <ConfirmDialog open={Boolean(removing)} onOpenChange={(open) => { if (!open) setRemoving(null) }}
      title={selection ? `移除选中的 ${removing?.size ?? 0} 首歌曲？` : '从资料库移除？'}
      description={<>仅移除{!selection && <span className="private-music-title">《{tracks.find((item) => removing?.has(item.id))?.title}》</span>}索引，原始音频文件不会被删除。</>}
      confirmLabel="移除索引" destructive icon={<Trash2 />} onConfirm={() => { if (removing) onRemove(removing); setRemoving(null); leaveSelection() }} />
  </div>
}
