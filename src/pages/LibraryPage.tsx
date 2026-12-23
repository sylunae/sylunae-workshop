import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, RefreshCw, Search, Sparkles, Star, X } from 'lucide-react'
import { useAppStore } from '../app/AppStore'
import { COLLECTION_LABELS, fetchBangumiCollection, SUBJECT_LABELS } from '../data/bangumi'
import { clearBangumiCoverCache, loadBangumiCover } from '../data/bangumiCoverCache'
import type { BangumiCollectionItem, BangumiCollectionType, BangumiProfileCache, BangumiSubjectType } from '../shared/types'
import { formatDate } from '../utils'
import { Button } from '../components/ui/button'
import { EmptyState, Spinner } from '../components/Icons'
import { ContentPagination } from '../components/ContentPagination'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { usePersistentState } from '../lib/usePersistentState'

const PAGE_SIZE = 12
const SUBJECT_TYPES = [2, 3, 4, 6, 1] as const satisfies readonly BangumiSubjectType[]
const COLLECTION_TYPES = [1, 2, 3, 4, 5] as const satisfies readonly BangumiCollectionType[]

export function LibraryPage({ embedded = false }: { embedded?: boolean }) {
  const contentRef = useRef<HTMLElement>(null)
  const { snapshot } = useAppStore()
  const [subjectType, setSubjectType] = usePersistentState<BangumiSubjectType>('navigation.librarySubjectType', 2)
  const [collectionType, setCollectionType] = usePersistentState<BangumiCollectionType | 0>('navigation.libraryCollectionType', 0)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<BangumiCollectionItem | null>(null)
  const [collection, setCollection] = useState<BangumiProfileCache | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [clearingCoverCache, setClearingCoverCache] = useState(false)
  const username = snapshot?.settings.bangumiUsername.trim() || ''
  const cache = collection

  useEffect(() => {
    setCollection(null)
    setSelected(null)
    setSyncError('')
    if (!username) {
      setSyncing(false)
      return
    }

    let active = true
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 20000)
    setSyncing(true)

    void fetchBangumiCollection(username, controller.signal)
      .then((result) => { if (active) setCollection(result) })
      .catch((error: Error) => {
        if (active) setSyncError(error.name === 'AbortError' ? '加载超时，请重新进入收藏库' : error.message)
      })
      .finally(() => {
        clearTimeout(timeout)
        if (active) setSyncing(false)
      })

    return () => {
      active = false
      clearTimeout(timeout)
      controller.abort()
    }
  }, [username, refreshKey])

  const refresh = async () => {
    if (syncing || clearingCoverCache) return
    setClearingCoverCache(true)
    setSyncError('')
    try {
      await clearBangumiCoverCache()
      setRefreshKey((value) => value + 1)
    } catch {
      setSyncError('无法清除图片缓存，请稍后重试')
    } finally {
      setClearingCoverCache(false)
    }
  }

  const subjectCounts = useMemo(() => {
    const counts = new Map<BangumiSubjectType, number>()
    for (const item of cache?.items || []) counts.set(item.subjectType, (counts.get(item.subjectType) || 0) + 1)
    return counts
  }, [cache?.items])

  const visibleSubjectTypes = useMemo(() => {
    const populated = SUBJECT_TYPES.filter((type) => subjectCounts.has(type))
    return populated.length > 0 ? populated : SUBJECT_TYPES.slice(0, 4)
  }, [subjectCounts])

  useEffect(() => {
    if (cache?.items.length && !subjectCounts.has(subjectType)) setSubjectType(visibleSubjectTypes[0])
  }, [cache?.items.length, subjectCounts, subjectType, visibleSubjectTypes])

  const statusCounts = useMemo(() => {
    const counts = new Map<BangumiCollectionType, number>()
    for (const item of cache?.items || []) {
      if (item.subjectType === subjectType) counts.set(item.collectionType, (counts.get(item.collectionType) || 0) + 1)
    }
    return counts
  }, [cache?.items, subjectType])

  const items = useMemo(() => (cache?.items || []).filter((item) => (
    item.subjectType === subjectType && (!collectionType || item.collectionType === collectionType)
  )), [cache?.items, subjectType, collectionType])

  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const pagedItems = useMemo(() => items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [items, page])

  useEffect(() => setPage(1), [subjectType, collectionType])
  useEffect(() => { if (page > pageCount) setPage(pageCount) }, [page, pageCount])

  const openExternal = (url: string) => window.sylunae?.system.openExternal(url) ?? window.open(url, '_blank', 'noopener,noreferrer')

  if (!username) {
    return <section className={`${embedded ? 'collection-content' : 'page'} library-page`}>
      <EmptyState icon={<Sparkles size={26} />} title="请在设置中填写 Bangumi 用户名" />
    </section>
  }

  return <section ref={contentRef} className={`${embedded ? 'collection-content' : 'page'} library-page`}>

    <div className="library-tabs-container">
      <Tabs className="library-tabs" value={String(subjectType)} onValueChange={(value) => setSubjectType(Number(value) as BangumiSubjectType)}>
        <TabsList aria-label="收藏类型">
          {visibleSubjectTypes.map((type) => <TabsTrigger key={type} value={String(type)}>
            <span>{SUBJECT_LABELS[type]}</span><span className="library-tab-count">{subjectCounts.get(type) || 0}</span>
          </TabsTrigger>)}
        </TabsList>
      </Tabs>

      <div className="library-actions"><Button variant="outline" className="button" onClick={() => void refresh()} disabled={syncing || clearingCoverCache}>
        <RefreshCw size={15} className={syncing || clearingCoverCache ? 'spin' : undefined} />刷新
      </Button></div>
    </div>


    <Tabs className="library-statuses" value={String(collectionType)} onValueChange={(value) => setCollectionType(Number(value) as BangumiCollectionType | 0)}>
      <TabsList aria-label="收藏状态">
        <TabsTrigger value="0">全部 <span>({subjectCounts.get(subjectType) ?? 0})</span></TabsTrigger>
        {COLLECTION_TYPES.map((type) => statusCounts.get(type) ? <TabsTrigger key={type} value={String(type)}>{COLLECTION_LABELS[type]} <span>({statusCounts.get(type)})</span></TabsTrigger> : null)}
      </TabsList>
    </Tabs>

    {syncError && <div className="notice error"><span>{syncError}</span><button onClick={() => setSyncError('')} aria-label="关闭提示"><X size={15} /></button></div>}
    {syncing ? <div className="center-loading"><Spinner /><span>正在读取你的公开收藏…</span></div> : items.length === 0 ?
      <EmptyState icon={<Search size={24} />} title={cache ? '这个分类还没有条目' : '未能读取收藏'} /> : <>
        <div className="collection-grid">{pagedItems.map((item) => <CollectionCard key={`${item.subjectId}-${refreshKey}`} item={item} onClick={() => setSelected(item)} />)}</div>
        <ContentPagination page={page} pageCount={pageCount} onPageChange={setPage} scrollTargetRef={contentRef} />
      </>}
    {cache && <div className="sync-caption">本次加载：{formatDate(cache.syncedAt, true)} · 封面已缓存到本地</div>}

    {selected && <Sheet open onOpenChange={(open) => { if (!open) setSelected(null) }}><SheetContent className="detail-drawer" showCloseButton>
      <div className="drawer-cover">{selected.cover ? <BangumiCover key={refreshKey} src={selected.cover} alt="" /> : <div className="cover-placeholder"><Sparkles /></div>}</div>
      <div className="drawer-content"><div className="badge-row"><span className="badge">{SUBJECT_LABELS[selected.subjectType]}</span><span className="badge accent">{COLLECTION_LABELS[selected.collectionType]}</span></div>
        <SheetTitle asChild><h2>{selected.nameCn || selected.name}</h2></SheetTitle><SheetDescription asChild><div className="original-title">{selected.nameCn && selected.name !== selected.nameCn ? selected.name : '收藏条目详情'}</div></SheetDescription>
        <div className="stat-row"><div><span>站点评分</span><strong>{selected.score || '—'}</strong></div><div><span>我的评分</span><strong>{selected.rate || '—'}</strong></div><div><span>排名</span><strong>{selected.rank ? `#${selected.rank}` : '—'}</strong></div></div>
        {selected.summary && <p className="summary">{selected.summary}</p>}
        {selected.comment && <blockquote className="private-personal-comment">{selected.comment}</blockquote>}
        {selected.tags.length > 0 && <div className="tag-row">{selected.tags.map((tag) => <span className="private-personal-tag" key={tag}>#{tag}</span>)}</div>}
        <dl><dt>平台</dt><dd>{selected.platform || '—'}</dd><dt>首发日期</dt><dd>{selected.airDate || '—'}</dd><dt>收藏更新</dt><dd>{formatDate(selected.updatedAt, true)}</dd></dl>
        <Button className="button full" onClick={() => void openExternal(selected.url)}>在 Bangumi 中查看 <ExternalLink size={15} /></Button>
      </div>
    </SheetContent></Sheet>}
  </section>
}

function CollectionCard({ item, onClick }: { item: BangumiCollectionItem; onClick: () => void }) {
  const shownTags = item.tags.slice(0, 3)
  const hiddenTagCount = item.tags.length - shownTags.length
  const year = item.airDate.match(/^\d{4}/)?.[0]
  const hasPersonalRating = item.rate > 0

  return <button className="collection-card" onClick={onClick} aria-label={`查看 ${item.nameCn || item.name}`}>
    <div className="collection-cover">
      {item.cover ? <BangumiCover src={item.cover} alt="" loading="lazy" /> : <div className="cover-placeholder"><Sparkles /></div>}
      <span className={`collection-state state-${item.collectionType}`}>{COLLECTION_LABELS[item.collectionType]}</span>
      <span className={`collection-score${hasPersonalRating ? '' : ' website-score'}`}><Star size={13} fill="currentColor" />{formatScore(hasPersonalRating ? item.rate : item.score)}</span>
      <div className="collection-title private-personal-tag"><h3>{item.nameCn || item.name}</h3>{year && <span>{year}</span>}</div>
    </div>
    <div className="collection-tags">
      {shownTags.map((tag) => <span className="private-personal-tag" key={tag}>{tag}</span>)}
      {hiddenTagCount > 0 && <span>+{hiddenTagCount}</span>}
      {item.tags.length === 0 && item.platform && <span>{item.platform}</span>}
    </div>
  </button>
}

function BangumiCover({ src, alt, loading }: { src: string; alt: string; loading?: 'lazy' | 'eager' }) {
  const [imageSrc, setImageSrc] = useState(src)

  useEffect(() => {
    let active = true
    let objectUrl = ''
    setImageSrc(src)
    void loadBangumiCover(src).then((url) => {
      if (!active) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url)
        return
      }
      objectUrl = url.startsWith('blob:') ? url : ''
      setImageSrc(url)
    })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src])

  return <img src={imageSrc} alt={alt} loading={loading} decoding="async" />
}

function formatScore(score: number): string {
  if (!score) return '—'
  return Number.isInteger(score) ? String(score) : score.toFixed(1)
}
