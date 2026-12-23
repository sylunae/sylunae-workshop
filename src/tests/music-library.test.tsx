// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDefaultSnapshot } from '../shared/defaults'
import { MusicLibrary } from '../components/MusicLibrary'

const update = vi.hoisted(() => vi.fn())
vi.mock('../app/AppStore', () => ({ useAppStore: () => ({ update }) }))

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  update.mockClear()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function setup(count = 4) {
  const state = createDefaultSnapshot()
  state.tracks = Array.from({ length: count }, (_, i) => ({
    id: String(i), path: i + '.mp3', title: 'Song ' + i, artist: 'Artist', album: '', albumArtist: '',
    albumId: null, duration: 120, cover: '', missing: false, createdAt: '', updatedAt: '',
  }))
  const onPlay = vi.fn()
  render(<MusicLibrary tracks={state.tracks} albums={[]} view="tracks" onViewChange={vi.fn()} currentId={null}
    playing={false} locateRequest={0} onPlay={onPlay} onToggle={vi.fn()} onAlbum={vi.fn()} onCreateAlbum={vi.fn()}
    onEdit={vi.fn()} onRelocate={vi.fn()} onRemove={vi.fn()} onError={vi.fn()} />)
  return { onPlay, result: () => update.mock.calls[0][0](state) as typeof state }
}

async function selectFirst() {
  fireEvent.keyDown(screen.getByLabelText('更多歌曲操作：Song 0'), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('menuitem', { name: '批量选择' }))
}

it('enters selection only from More, supports range selection and preserves hidden selections', async () => {
  const { onPlay } = setup()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByLabelText('批量操作')).toBeNull()
  await selectFirst()
  expect(screen.getByLabelText('选择 Song 0').getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByText('Song 2'), { shiftKey: true })
  expect(screen.getByText('已选 3 首')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('选择 Song 1'))
  expect(screen.getByText('已选 2 首')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('搜索音乐资料库'), { target: { value: 'Song 3' } })
  fireEvent.click(screen.getByText('全选'))
  expect(screen.getByLabelText('批量操作').textContent).toContain('已选 3 首（隐藏 2）')
  fireEvent.click(screen.getByText('取消全选'))
  expect(screen.getByText('已选 2 首')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('退出批量选择'))
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(onPlay).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Song 3'))
  expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ id: '3' }), ['3'])
})

it('adds every matching page to a playlist in one update', async () => {
  const { result } = setup(61)
  await selectFirst()
  fireEvent.click(screen.getByText('全选'))
  fireEvent.click(screen.getByText('2', { selector: 'a' }))
  expect(screen.getByLabelText('选择 Song 60').getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByText('加入歌单'))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('歌单名称'), { target: { value: 'Night' } })
  fireEvent.click(dialog.getByRole('button', { name: '加入歌单' }))
  expect(update).toHaveBeenCalledTimes(1)
  expect(result().tracks.filter(track => track.playlists?.includes('Night'))).toHaveLength(61)
  expect(screen.queryByLabelText('批量操作')).toBeNull()
})

it('moves only selected songs to a new album', async () => {
  const { result } = setup()
  await selectFirst()
  fireEvent.click(screen.getByText('Song 2'))
  fireEvent.click(screen.getByText('移到专辑'))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('专辑名称'), { target: { value: 'Moon' } })
  fireEvent.click(dialog.getByRole('button', { name: '移到专辑' }))
  const { tracks, albums } = result()
  expect(albums).toHaveLength(1)
  expect(tracks.map(track => track.albumId)).toEqual([albums[0].id, null, albums[0].id, null])
})
