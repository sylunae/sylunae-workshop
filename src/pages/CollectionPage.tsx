import { useEffect, useRef } from 'react'
import { BookOpen, Images, Smile, Sticker } from 'lucide-react'
import { LibraryPage } from './LibraryPage'
import { ImageGalleryPage } from './ImageGalleryPage'
import { MemesPage } from './MemesPage'
import { StickersPage } from './StickersPage'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import type { WorkspaceView } from '../app/workspaceRoutes'

type CollectionView = WorkspaceView<'collection'>

export function CollectionPage({ view, onViewChange }: { view: CollectionView; onViewChange: (view: CollectionView) => void }) {
  const pageRef = useRef<HTMLElement>(null)
  useEffect(() => { pageRef.current?.scrollTo({ top: 0 }) }, [view])
  return <section ref={pageRef} className="page collection-hub-page">
    <Tabs value={view} onValueChange={(value) => onViewChange(value as CollectionView)} className="workspace-tabs">
      <TabsList className="workspace-tab-list" aria-label="收藏馆"><TabsTrigger value="bangumi"><BookOpen size={16} />Bangumi</TabsTrigger><TabsTrigger value="images"><Images size={16} />精选图片</TabsTrigger><TabsTrigger value="memes"><Smile size={16} />梗收集</TabsTrigger><TabsTrigger value="stickers"><Sticker size={16} />表情包</TabsTrigger></TabsList>
    </Tabs>
    {view === 'bangumi' && <LibraryPage embedded />}
    {view === 'images' && <ImageGalleryPage />}
    {view === 'memes' && <MemesPage />}
    {view === 'stickers' && <StickersPage />}
  </section>
}
