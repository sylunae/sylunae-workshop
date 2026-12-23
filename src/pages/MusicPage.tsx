import { MusicLibrary } from '../components/MusicLibrary'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, CloudRain, Link2, ListMusic, LocateFixed, Music2, Pause, Play, Plus, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2 } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import type { MusicAlbum, MusicMetadataUpdate, MusicTrack } from '../shared/types'
import { formatDuration } from '../utils'
import { reconcileMusicLibrary, trackCover } from '../music/albums'
import { EmptyState } from '../components/Icons'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Slider } from '../components/ui/slider'
import { MusicMetadataSheet } from '../components/MusicMetadataSheet'
import { MusicAlbumSheet } from '../components/MusicAlbumSheet'
import { MusicImportDialog } from '../components/MusicImportDialog'
import { OnlineMusicDialog, type ResolvedOnlineMusic } from '../components/OnlineMusicDialog'
import { AudioWaveform } from '../components/AudioWaveform'
import { adjacentTrack, playbackQueue } from '../music/playback'
import { isAndroid } from '../platform/environment'
import { nativePlayer, playerCommand, setNativeQueue, type NativePlaybackState } from '../platform/player'
import { mergeTransferredTracks } from '../music/transfer'
import { usePersistentState } from '../lib/usePersistentState'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'

type RepeatMode = 'off' | 'all' | 'one'

function orderedQueue(tracks: MusicTrack[], albumId: string | null, ids: string[] | null) {
  if (!ids) return playbackQueue(tracks, albumId)
  const byId = new Map(tracks.map((track) => [track.id, track]))
  return ids.map((id) => byId.get(id)).filter((track): track is MusicTrack => Boolean(track && !track.missing))
}

export function MusicPage({ view: controlledView, onViewChange, onNowPlayingChange, onOpenWhiteNoise }: { view?: 'tracks' | 'albums'; onViewChange?: (view: 'tracks' | 'albums') => void; onNowPlayingChange: (track: MusicTrack | null) => void; onOpenWhiteNoise: () => void }) {
  const { snapshot, snapshotEpoch, update } = useAppStore()
  const tracks = snapshot?.tracks || []
  const albums = snapshot?.albums || []
  const [storedView, setStoredView] = usePersistentState<'tracks' | 'albums'>('navigation.musicView', 'tracks')
  const view = controlledView ?? storedView
  const setView = onViewChange ?? setStoredView
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = usePersistentState('music.volume', 0.8)
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<RepeatMode>('off')
  const [queueAlbumId, setQueueAlbumId] = useState<string | null>(null)
  const [playerError, setPlayerError] = useState('')
  const [audioUrl, setAudioUrl] = useState('')
  const [nativeReady, setNativeReady] = useState(false)
  const nativeCurrent = useRef<NativePlaybackState | null>(null)
  const [createAlbumOpen, setCreateAlbumOpen] = useState(false)
  const [newAlbumTitle, setNewAlbumTitle] = useState('')
  const [newAlbumArtist, setNewAlbumArtist] = useState('')
  const [createAlbumError, setCreateAlbumError] = useState('')
  const [editTarget, setEditTarget] = useState<MusicTrack | null>(null)
  const [albumTarget, setAlbumTarget] = useState<MusicAlbum | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [onlineOpen, setOnlineOpen] = useState(false)
  const [onlineTrack, setOnlineTrack] = useState<MusicTrack | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const playbackRequest = useRef(0)
  const onlineSource = useRef<{ url: string; refreshed: boolean } | null>(null)
  const releasingForEdit = useRef(false)
  const current = useMemo(() => onlineTrack ?? tracks.find((track) => track.id === currentId) ?? null, [onlineTrack, tracks, currentId])
  const currentCover = useMemo(() => current ? trackCover(current, albums, tracks) : '', [current, albums, tracks])
  const [queueIds, setQueueIds] = useState<string[] | null>(null)
  const [showDetails, setShowDetails] = useState(false)
  const [locateRequest, setLocateRequest] = useState(0)
  const nativeQueueTracks = useRef(tracks)
  const queue = useMemo(() => orderedQueue(tracks, queueAlbumId, queueIds), [tracks, queueAlbumId, queueIds])
  const locateCurrent = () => {
    setView('tracks')
    setLocateRequest((value) => value + 1)
  }

  useEffect(() => {
    if (!isAndroid) return
    let disposed = false
    const sync = (state: NativePlaybackState) => {
      if (disposed) return
      nativeCurrent.current = state
      setNativeReady(true)
      const music = state.id && !state.id.startsWith('ambient:')
      if (music) { setCurrentId(state.id); setPosition(state.position); setDuration(state.duration) }
      setPlaying(Boolean(music && state.playing))
      if (music) { setShuffle(state.shuffle); setRepeat(state.repeat) }
    }
    const listener = nativePlayer.addListener('state', sync)
    const errors = nativePlayer.addListener('playbackError', (error) => { if (!disposed) { setPlayerError(error.message); setPlaying(false) } })
    void playerCommand('state').then(sync).catch((error) => setPlayerError(String(error)))
    return () => { disposed = true; void listener.then((handle) => handle.remove()); void errors.then((handle) => handle.remove()) }
  }, [])

  useEffect(() => {
    if (isAndroid && nativeReady) void playerCommand('volume', { volume }).catch(() => setPlayerError('无法设置音量'))
  }, [volume, nativeReady])
  useEffect(() => {
    if (isAndroid && nativeReady && !nativeCurrent.current?.id?.startsWith('ambient:')) void playerCommand('modes', { shuffle, repeat }).catch(() => setPlayerError('无法设置播放模式'))
  }, [shuffle, repeat, nativeReady])
  useEffect(() => {
    // playTrack already installed the queue when only its order changed.
    if (nativeQueueTracks.current === tracks) return
    nativeQueueTracks.current = tracks
    const state = nativeCurrent.current
    if (!isAndroid || !state?.id || state.id.startsWith('ambient:')) return
    if (!queue.some((track) => track.id === state.id)) { void playerCommand('stop').catch(() => {}); setCurrentId(null); return }
    void setNativeQueue(queue, state.id, state.playing).catch(() => setPlayerError('无法更新播放队列'))
  }, [queue, tracks])

  useEffect(() => {
    if (!window.sylunae || tracks.length === 0) return
    void window.sylunae.music.checkPaths(tracks.map((track) => track.path)).then((result) => {
      if (tracks.some((track) => track.missing === result[track.path])) {
        update((state) => ({ ...state, tracks: state.tracks.map((track) => ({ ...track, missing: !result[track.path] })) }))
      }
    })
  }, [])

  useEffect(() => { if (audio.current) audio.current.volume = volume }, [volume])

  useEffect(() => {
    onNowPlayingChange(playing && current ? { ...current, cover: currentCover } : null)
  }, [current, currentCover, playing, onNowPlayingChange])

  const addImportedTracks = (picked: MusicTrack[]) => {
    update((state) => {
      if (isAndroid) return { ...state, ...reconcileMusicLibrary(mergeTransferredTracks(state.tracks, picked), state.albums) }
      const paths = new Set(state.tracks.map((track) => track.path))
      const additions = picked.filter((track) => {
        if (paths.has(track.path)) return false
        paths.add(track.path)
        return true
      })
      const library = reconcileMusicLibrary([...state.tracks, ...additions], state.albums)
      return { ...state, ...library }
    })
  }

  const playTrack = async (track: MusicTrack, albumId: string | null = null, ids: string[] | null = null) => {
    if (!window.sylunae || track.missing) return
    const request = ++playbackRequest.current
    setPlayerError('')
    try {
      if (isAndroid) {
        await playerCommand('modes', { shuffle, repeat })
        await playerCommand('volume', { volume })
        await setNativeQueue(orderedQueue(tracks, albumId, ids), track.id, true)
        if (request !== playbackRequest.current) return
        setQueueIds(ids)
        setQueueAlbumId(albumId)
        setCurrentId(track.id)
        return
      }
      const url = await window.sylunae.music.getAudioUrl(track.path)
      if (request !== playbackRequest.current || !audio.current) return
      onlineSource.current = null
      setOnlineTrack(null)
      setQueueIds(ids)
      setQueueAlbumId(albumId)
      setAudioUrl(url)
      if (audio.current.src !== url) {
        audio.current.src = url
      }
      setCurrentId(track.id)
      await audio.current.play()
    } catch {
      if (request === playbackRequest.current) setPlayerError('无法播放这个文件，请确认文件仍然存在。')
    }
  }

  const playOnline = (url: string, music: ResolvedOnlineMusic) => {
    const element = audio.current
    if (!element) return
    const request = ++playbackRequest.current
    const now = new Date().toISOString()
    onlineSource.current = { url, refreshed: false }
    setOnlineTrack({
      id: url, path: '', title: music.title, artist: music.artist, album: '在线音乐',
      albumArtist: '', albumId: null, duration: music.duration, cover: music.cover,
      missing: false, createdAt: now, updatedAt: now,
    })
    setCurrentId(null)
    setPlaying(false)
    setQueueAlbumId(null)
    setQueueIds(null)
    setPlayerError('')
    setAudioUrl('')
    setPosition(0)
    setDuration(music.duration)
    element.src = music.streamUrl
    void element.play().catch(() => {
      if (request === playbackRequest.current && !element.error) setPlayerError('无法播放在线音乐，请重试。')
    })
  }

  const recoverOnlinePlayback = async () => {
    const element = audio.current
    const source = onlineSource.current
    const resolve = window.sylunae?.music.resolveYoutubeAudio
    if (!source || !element || !resolve) return
    if (source.refreshed) { setPlayerError('在线音频加载失败，请重新打开链接。'); return }
    source.refreshed = true
    const request = playbackRequest.current
    try {
      const music = await resolve(source.url)
      if (request !== playbackRequest.current || onlineSource.current !== source) return
      const resumeAt = element.currentTime
      element.src = music.streamUrl
      if (resumeAt > 0) element.currentTime = resumeAt
      await element.play()
    } catch {
      if (request === playbackRequest.current) setPlayerError('在线音频加载失败，请重新打开链接。')
    }
  }

  const adjacent = (direction: 1 | -1) => {
    if (isAndroid) { void playerCommand(direction === 1 ? 'next' : 'previous').catch(() => setPlayerError('切歌失败')); return }
    const next = adjacentTrack(queue, currentId, direction, shuffle)
    if (next) void playTrack(next, queueAlbumId, queueIds)
  }

  const togglePlay = () => {
    if (!current) { if (tracks[0]) void playTrack(tracks[0]); return }
    if (isAndroid) {
      if (nativeCurrent.current?.id !== current.id) void playTrack(current, queueAlbumId, queueIds)
      else void playerCommand(playing ? 'pause' : 'play').catch(() => setPlayerError('播放操作失败'))
      return
    }
    if (!audio.current) return
    if (playing) { audio.current.pause(); setPlaying(false) }
    else if (onlineTrack && audio.current.error) {
      if (onlineSource.current) onlineSource.current.refreshed = false
      setPlayerError('')
      void recoverOnlinePlayback()
    } else void audio.current.play().catch(() => setPlayerError('无法继续播放，请重试。'))
  }

  const onEnded = () => {
    if (repeat === 'one' && audio.current) { audio.current.currentTime = 0; void audio.current.play().catch(() => {}); return }
    if (onlineTrack) { setPlaying(false); return }
    if (repeat === 'off' && currentId === queue.at(-1)?.id && !shuffle) { setPlaying(false); return }
    adjacent(1)
  }

  const removeSelectedTracks = (selectedTrackIds: Set<string>) => {
    if (isAndroid && selectedTrackIds.has(currentId || '')) void playerCommand('stop').catch(() => {})
    if (selectedTrackIds.has(currentId || '')) {
      audio.current?.pause()
      setCurrentId(null)
      setAudioUrl('')
      setPlaying(false)
    }
    update((state) => ({ ...state, ...reconcileMusicLibrary(state.tracks.filter((track) => !selectedTrackIds.has(track.id)), state.albums) }))
  }

  const createAlbum = () => {
    const title = newAlbumTitle.trim()
    if (!title) { setCreateAlbumError('请输入专辑名称'); return }
    const key = title.normalize('NFKC').toLocaleLowerCase()
    if (albums.some((album) => album.title.normalize('NFKC').trim().toLocaleLowerCase() === key)) {
      setCreateAlbumError('已存在同名专辑')
      return
    }
    const now = new Date().toISOString()
    const album: MusicAlbum = {
      id: crypto.randomUUID(), title, artist: newAlbumArtist.trim() || '未知艺术家', cover: '',
      createdAt: now, updatedAt: now, keepEmpty: true,
    }
    update((state) => ({ ...state, albums: [...state.albums, album] }))
    setNewAlbumTitle('')
    setNewAlbumArtist('')
    setCreateAlbumError('')
    setCreateAlbumOpen(false)
    setView('albums')
  }

  const relocate = async (track: MusicTrack) => {
    if (!window.sylunae) return
    const replacement = await window.sylunae.music.relocate(track.id)
    if (!replacement) return
    update((state) => ({ ...state, ...reconcileMusicLibrary(state.tracks.map((item) => item.id === track.id ? isAndroid ? { ...item, path: replacement.path, duration: replacement.duration, missing: false, cover: item.cover || replacement.cover, updatedAt: replacement.updatedAt } : { ...item, ...replacement, id: item.id, createdAt: item.createdAt } : item), state.albums) }))
  }

  const saveMetadata = async (input: MusicMetadataUpdate) => {
    if (!window.sylunae) return
    if (isAndroid) {
      const replacement = await window.sylunae.music.updateMetadata(input)
      update((state) => ({ ...state, ...reconcileMusicLibrary(state.tracks.map((track) => track.id === input.id ? { ...track, ...replacement, id: track.id, albumId: track.albumId, createdAt: track.createdAt } : track), state.albums) }))
      return
    }
    const element = audio.current
    const isCurrent = currentId === input.id && Boolean(element?.src)
    const wasPlaying = isCurrent && playing
    const resumeAt = isCurrent ? element?.currentTime || 0 : 0
    if (isCurrent && element) {
      releasingForEdit.current = true
      element.pause()
      element.removeAttribute('src')
      element.load()
    }
    try {
      const replacement = await window.sylunae.music.updateMetadata(input)
      update((state) => ({ ...state, ...reconcileMusicLibrary(state.tracks.map((item) => item.id === input.id ? { ...item, ...replacement, id: item.id, createdAt: item.createdAt } : item), state.albums) }))
    } finally {
      if (isCurrent && element) {
        try {
          const url = await window.sylunae.music.getAudioUrl(input.path)
          element.src = url
          await new Promise<void>((resolve, reject) => {
            const loaded = () => { cleanup(); resolve() }
            const failed = () => { cleanup(); reject(new Error('reload failed')) }
            const cleanup = () => { element.removeEventListener('loadedmetadata', loaded); element.removeEventListener('error', failed) }
            element.addEventListener('loadedmetadata', loaded)
            element.addEventListener('error', failed)
            element.load()
          })
          element.currentTime = Math.min(resumeAt, element.duration || resumeAt)
          if (wasPlaying) await element.play()
        } catch {
          setPlayerError('元信息已保存，但播放器重新加载文件失败。')
        } finally {
          releasingForEdit.current = false
        }
      }
    }
  }

  const saveAlbumCover = (albumId: string, cover: string) => {
    update((state) => ({ ...state, albums: state.albums.map((album) => album.id === albumId ? { ...album, cover, updatedAt: new Date().toISOString() } : album) }))
  }

  // Keep playback position updates out of the library.
  const library = useMemo(() => <MusicLibrary key={snapshotEpoch} tracks={tracks} albums={albums} view={view} onViewChange={setView}
      currentId={currentId} playing={playing} locateRequest={locateRequest}
      onPlay={(track, ids) => void playTrack(track, null, ids)} onToggle={togglePlay}
      onAlbum={setAlbumTarget} onCreateAlbum={() => { setCreateAlbumError(''); setCreateAlbumOpen(true) }}
      onEdit={setEditTarget} onRelocate={relocate} onRemove={removeSelectedTracks} onError={setPlayerError} />,
    [snapshotEpoch, tracks, albums, view, setView, currentId, playing, locateRequest, shuffle, repeat, volume, queueAlbumId, queueIds, onlineTrack, update])

  if (!window.sylunae) return <section className="page"><header className="page-header"><Button variant="outline" className="button" onClick={onOpenWhiteNoise}><CloudRain size={17} />白噪音<ArrowRight size={15} /></Button></header><EmptyState icon={<Music2 size={27} />} title="客户端专属" /></section>

  return <section className="page music-page">
    <header className="page-header">
      <span className="music-total">{tracks.length} 首</span>
      <div className="music-header-actions">
        <Button variant="outline" className="button" onClick={onOpenWhiteNoise}><CloudRain size={17} />白噪音<ArrowRight className="music-header-arrow" size={15} /></Button>
        {window.sylunae.music.resolveYoutubeAudio && <Button variant="outline" className="button music-online-action" onClick={() => setOnlineOpen(true)}><Link2 size={17} />在线音乐</Button>}
        <Button className="button" onClick={() => setImportOpen(true)}><Plus size={17} />添加音乐</Button>
      </div>
    </header>
    {showDetails && current && <div
      className={`music-hero ${playing && currentCover ? 'is-playing' : ''}`}
      style={{ '--music-hero-cover': currentCover ? `url(${JSON.stringify(currentCover)})` : 'none' } as CSSProperties}
    >
      <div className="hero-art" data-playing={Boolean(current && playing)} aria-hidden="true">
        <div className="hero-record">
          {currentCover ? <img src={currentCover} alt="" /> : <Music2 strokeWidth={1.7} />}
        </div>
        <span className="hero-tonearm" />
      </div>
      <div className="music-hero-content">
        <div className="hero-copy"><span>正在播放</span><h2 className={current ? 'private-music-title' : undefined}>{current?.title || '未选择音乐'}</h2>{current && <p className="user-content">{current.artist} · {current.album}</p>}</div>
        {current && audioUrl && !isAndroid ? <AudioWaveform media={audio.current} src={audioUrl} /> : <div className="audio-waveform-placeholder" aria-hidden><span /></div>}
      </div>
    </div>}
    {playerError && <div className="notice error">{playerError}</div>}
    {library}

    <div inert={!current} className={`player-bar ${current ? 'visible' : ''}`}>
      <audio ref={audio} onPlaying={() => setPlaying(true)} onPause={() => { if (!releasingForEdit.current) setPlaying(false) }} onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)} onLoadedMetadata={(event) => { if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration) }} onEnded={onEnded} onError={() => { if (!releasingForEdit.current) { setPlaying(false); if (onlineSource.current) void recoverOnlinePlayback(); else setPlayerError('音频加载失败') } }} />
      <div className="player-track"><button className="tiny-cover large" aria-label="播放详情" aria-expanded={showDetails} onClick={() => { setShowDetails(!showDetails); audio.current?.closest('.music-page')?.scrollTo?.({ top: 0 }) }}>{currentCover ? <img src={currentCover} alt="" /> : <ListMusic size={17} />}</button><div><strong className={current ? 'private-music-title' : undefined}>{current?.title || '未选择'}</strong><span className={current?.artist ? 'private-music-artist' : undefined}>{current?.artist || '—'}</span></div>
        {currentId && <Button className="locate-track" size="icon-sm" variant="ghost" title="定位当前歌曲" aria-label="定位当前歌曲" onClick={locateCurrent}><LocateFixed /></Button>}
      </div>
      <div className="player-center"><div className="player-controls"><button aria-label="随机播放" aria-pressed={shuffle} className={shuffle ? 'active' : ''} onClick={() => setShuffle(!shuffle)}><Shuffle size={16} /></button><button aria-label="上一首" onClick={() => adjacent(-1)}><SkipBack size={18} fill="currentColor" /></button><button aria-label={playing ? '暂停' : '播放'} className="play-main" onClick={togglePlay}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button><button aria-label="下一首" onClick={() => adjacent(1)}><SkipForward size={18} fill="currentColor" /></button><button aria-label="循环播放" className={repeat !== 'off' ? 'active' : ''} onClick={() => setRepeat(repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off')}>{repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}</button></div>
        <div className="progress-control"><span>{formatDuration(position)}</span><Slider min={0} max={Math.max(duration, 1)} step={1} value={[Math.min(position, duration || 0)]} onValueChange={([value]) => { if (isAndroid) void playerCommand('seek', { position: value }).catch(() => setPlayerError('无法调整播放进度')); else if (audio.current) audio.current.currentTime = value }} aria-label="播放进度" /><span>{formatDuration(duration)}</span></div></div>
      <div className="volume-control">{volume < 0.05 ? <Volume1 size={17} /> : <Volume2 size={17} />}<Slider min={0} max={1} step={0.01} value={[volume]} onValueChange={([value]) => setVolume(value)} aria-label="音量" /></div>
    </div>
    {editTarget && <MusicMetadataSheet track={editTarget} albums={albums} onClose={() => setEditTarget(null)} onSave={saveMetadata} />}
    {albumTarget && <MusicAlbumSheet album={albumTarget} tracks={tracks.filter((track) => track.albumId === albumTarget.id)} onClose={() => setAlbumTarget(null)} onSave={(cover) => saveAlbumCover(albumTarget.id, cover)} onPlay={(track) => { void playTrack(track, albumTarget.id); setAlbumTarget(null) }} />}
    <MusicImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={addImportedTracks} />
    {window.sylunae.music.resolveYoutubeAudio && <OnlineMusicDialog open={onlineOpen} onOpenChange={setOnlineOpen} onPlay={playOnline} />}
    <Dialog open={createAlbumOpen} onOpenChange={setCreateAlbumOpen}>
      <DialogContent aria-describedby={undefined} className="music-album-action-dialog">
        <DialogHeader><DialogTitle>新建专辑</DialogTitle></DialogHeader>
        <div className="music-album-action-fields">
          <label htmlFor="new-music-album-title">专辑名称</label>
          <Input id="new-music-album-title" autoFocus value={newAlbumTitle} onChange={(event) => { setNewAlbumTitle(event.target.value); setCreateAlbumError('') }} onKeyDown={(event) => { if (event.key === 'Enter') createAlbum() }} placeholder="输入专辑名称" />
          <label htmlFor="new-music-album-artist">艺术家</label>
          <Input id="new-music-album-artist" value={newAlbumArtist} onChange={(event) => setNewAlbumArtist(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') createAlbum() }} placeholder="可选" />
          {createAlbumError && <p className="music-import-error">{createAlbumError}</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setCreateAlbumOpen(false)}>取消</Button><Button onClick={createAlbum} disabled={!newAlbumTitle.trim()}>创建专辑</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
}
