import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from './ui/button'

interface BatchActionBarProps {
  count: number
  unit: string
  allSelected: boolean
  visibleCount: number
  hiddenCount?: number
  onToggleAll: () => void
  onClose: () => void
  children: ReactNode
}

export function BatchActionBar({ count, unit, allSelected, visibleCount, hiddenCount = 0, onToggleAll, onClose, children }: BatchActionBarProps) {
  return <div className="batch-action-dock">
    <div className="batch-action-bar" role="group" aria-label="批量操作">
      <strong aria-live="polite">已选 {count} {unit}{hiddenCount > 0 && <small>（隐藏 {hiddenCount}）</small>}</strong>
      <Button variant="ghost" disabled={!visibleCount} onClick={onToggleAll} title="仅限当前筛选结果">
        {allSelected ? '取消全选' : '全选'}
      </Button>
      <div className="batch-actions">{children}</div>
      <Button className="batch-close" variant="ghost" size="icon-sm" aria-label="退出批量选择" onClick={onClose}><X /></Button>
    </div>
  </div>
}
