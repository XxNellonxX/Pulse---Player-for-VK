import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowLeft, Bell, Check, ChevronRight, Cloud, CloudOff, Disc3, FileAudio,
  FolderOpen, History, Home, Library, ListMusic, LoaderCircle, LogIn, Mic2,
  MoreHorizontal, Music2, Pause, Pencil, Play, Plus, Radio, RefreshCw, Search,
  Settings, Share2, SlidersHorizontal, Sparkles, Trash2, Upload, UserRound, Waves, X,
} from 'lucide-react'
import type { AppSettings, Playlist, Track, VkStatus } from './shared/contracts'
import type { SearchScope } from './musicSearch'
import { TrackArtwork } from './TrackArtwork'
import type { ArtistMusicRequest, VkArtistRef } from './shared/artists'

export type MobileTab = 'home' | 'search' | 'mix' | 'vibe' | 'library' | 'profile'

type MobileActions = {
  onTab: (tab: MobileTab) => void
  onBack: () => void
  onConnect: () => void
  onSync: () => void
  onOpenSettings: (tab?: 'themes' | 'appearance' | 'playback' | 'sources' | 'equalizer' | 'library' | 'account' | 'system') => void
  onOpenPage: (page: 'playlists' | 'history' | 'local' | 'upload' | 'updates' | 'snippets' | 'catalog') => void
  onOpenPlaylist: (id: string) => void
  onPlay: (track: Track, context: Track[]) => void
  onToggle: () => void
  onNext: () => void
  onOpenScene: () => void
  onOpenLyrics: () => void
  onAdd: (track: Track) => Promise<unknown>
  onAddToPlaylist: (track: Track) => void
  onQueue: (track: Track) => void
  onShare: (track: Track) => void
  onInfo: (track: Track) => void
  onArtist: (artist: string, reference?: VkArtistRef) => void
  onSearch: (value: string) => void
  onScope: (scope: SearchScope) => void
  onOpenSearch: (scope: SearchScope) => void
  onLoadMoreSearch: () => void
  onLoadMore: () => void
  onRetrySearch: () => void
  onShowMore: () => void
  onNewPlaylist: () => void
  onEditPlaylist: () => void
  onDeletePlaylist: () => void
  onOpenQueue: () => void
  onOpenVkMusic: () => void
  onDisconnect: () => void
  onOpenActions: (track: Track) => void
  onCloseActions: () => void
  onRename: (name: string) => void
}

export type MobilePulseProps = {
  tab: MobileTab
  page: string
  query: string
  searchScope: SearchScope
  searchBusy: boolean
  searchError: string
  searchNote: string
  searchHasMore: boolean
  searchMoreBusy: boolean
  tracks: Track[]
  pageTracks: Track[]
  playlists: Playlist[]
  selectedPlaylist: Playlist | null
  canEditSelectedPlaylist: boolean
  vkStatus: VkStatus | null
  connecting: boolean
  syncing: boolean
  isUploading: boolean
  current: Track | null
  playing: boolean
  buffering: boolean
  position: number
  duration: number
  addedTrackIds: Set<string>
  addingTrackIds: Set<string>
  visibleCount: number
  settings: AppSettings
  version: string
  appIcon: string
  mixContent: ReactNode
  vibeContent: ReactNode
  artistContent: ReactNode
  catalogContent: ReactNode
  settingsContent: ReactNode
  uploadContent: ReactNode
  actionTrack: Track | null
  actions: MobileActions
}

const scopeLabels: Array<{ id: SearchScope; label: string }> = [
  { id: 'all', label: 'Всё' },
  { id: 'mine', label: 'Моя музыка' },
  { id: 'soundcloud', label: 'SoundCloud' },
  { id: 'yandex', label: 'Яндекс' },
]

const pageLabels: Record<string, string> = {
  artist: 'Исполнитель', updates: 'Новинки артистов', snippets: 'Сниппеты', catalog: 'Каталог артистов',
  playlists: 'Плейлисты', history: 'История', local: 'Локальные файлы', upload: 'Загрузить музыку',
  settings: 'Настройки',
}

function durationLabel(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`
}

function trackSaved(track: Track, added: Set<string>) {
  return added.has(track.id) || track.source === 'local'
    || track.source === 'vk' && track.remote?.inLibrary !== false
    || track.source === 'soundcloud' && track.soundcloud?.inLibrary === true
    || track.source === 'yandex' && track.yandex?.inLibrary === true
}

type MobileTrackRowProps = {
  track: Track; context: Track[]; index: number; active: boolean; playing: boolean
  saved: boolean; adding: boolean; showAdd: boolean
  onPlay: (track: Track, context: Track[]) => void
  onAdd: (track: Track) => Promise<unknown>
  onOpenActions: (track: Track) => void
}

/** One phone-sized track row. Memoised: playback ticks change only the tiny
 *  progress bar and the active row, so the rest of a long list stays untouched. */
const MobileTrackRow = memo(function MobileTrackRow({ track, context, active, playing, saved, adding, showAdd, onPlay, onAdd, onOpenActions }: MobileTrackRowProps) {
  return <div className={`mp-track ${active ? 'is-active' : ''}`}>
    <button className="mp-track-main" onClick={() => onPlay(track, context)} aria-label={`${active && playing ? 'Пауза' : 'Слушать'} — ${track.title}, ${track.artist}`}>
      <span className="mp-track-art"><TrackArtwork track={track} /></span>
      <span className="mp-track-copy"><strong>{track.title}</strong><small>{track.artist}</small></span>
      <span className="mp-track-side">
        {active ? <span className={`mp-playing-mark ${playing ? 'is-playing' : ''}`} aria-hidden="true"><i /><i /><i /></span> : <span className="mp-track-duration">{durationLabel(track.duration)}</span>}
      </span>
    </button>
    {showAdd && !saved && <button className="mp-track-add" disabled={adding} onClick={() => void onAdd(track)} aria-label={`Сохранить ${track.title}`}>{adding ? <LoaderCircle size={18} className="spin" /> : <Plus size={18} />}</button>}
    <button className="mp-track-more" onClick={() => onOpenActions(track)} aria-label={`Действия с треком ${track.title}`}><MoreHorizontal size={20} /></button>
  </div>
})

function AccountAvatar({ status, size = 'normal', name }: { status: VkStatus | null; size?: 'normal' | 'large'; name?: string }) {
  const user = status?.user
  const label = name?.trim() || user?.name || ''
  return <span className={`mp-avatar mp-avatar-${size}`}>
    {user?.avatar ? <img src={user.avatar} alt="" loading="lazy" decoding="async" /> : label ? label.slice(0, 1).toUpperCase() : <UserRound size={size === 'large' ? 28 : 18} />}
  </span>
}

export function MobilePulse(props: MobilePulseProps) {
  const {
    tab, page, query, searchScope, searchBusy, searchError, searchNote, searchHasMore, searchMoreBusy,
    tracks, pageTracks, playlists, selectedPlaylist, canEditSelectedPlaylist, vkStatus, connecting, syncing,
    current, playing, buffering, position, duration, addedTrackIds, addingTrackIds, visibleCount,
    version, appIcon, mixContent, vibeContent, artistContent, catalogContent, settingsContent, uploadContent, actionTrack, actions, settings,
  } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [libraryMode, setLibraryMode] = useState<'library' | 'uploaded'>('library')
  const [showAllArtists, setShowAllArtists] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  // A failed background refresh must not look like a signed-out phone: the VK
  // account is confirmed (user is known) and the cached library stays usable.
  const connected = vkStatus?.state === 'connected' || (vkStatus?.state === 'error' && Boolean(vkStatus?.user?.id))
  const pendingLogin = connecting || vkStatus?.state === 'connecting' || vkStatus?.state === 'waiting-login'
  const userId = vkStatus?.user?.id
  // The listener may pick any nickname for this device; it wins over the VK
  // account name everywhere a personal greeting or profile title is shown.
  const customName = (settings.displayName || '').trim()
  const accountName = connected && vkStatus?.user?.name ? vkStatus.user.name : ''
  const profileName = customName || accountName

  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }) }, [page, tab])
  useEffect(() => { if (page === 'search') searchRef.current?.focus({ preventScroll: true }) }, [page])

  // App passes the same filtered library collection used by the desktop page,
  // including matched service-import tracks and excluding search-only rows.
  const ownTracks = useMemo(() => tracks, [tracks])
  const recentTracks = useMemo(() => ownTracks.slice(0, 6), [ownTracks])
  const uploadedTracks = useMemo(() => pageTracks.filter(track => track.source === 'local' || (track.source === 'vk' && track.remote?.ownerId === userId)), [pageTracks, userId])
  const visibleTracks = libraryMode === 'uploaded' ? uploadedTracks.slice(0, visibleCount) : pageTracks.slice(0, visibleCount)
  const artists = useMemo(() => {
    const unique = new Map<string, { name: string; reference?: VkArtistRef; artwork?: string }>()
    for (const track of ownTracks) {
      if (unique.size >= 12) break
      const name = track.artist.trim()
      if (!name || unique.has(name)) continue
      unique.set(name, { name, reference: track.artistRefs?.[0], artwork: track.artwork })
    }
    return [...unique.values()]
  }, [ownTracks])
  const playlistsCount = playlists.length
  const localCount = useMemo(() => tracks.filter(track => track.source === 'local').length, [tracks])
  const downloadedCount = useMemo(() => tracks.filter(track => track.source === 'vk' && track.remote?.ownerId === userId).length, [tracks, userId])

  const renderRows = (list: Track[], context: Track[], showAdd = false) => list.map((track, index) => (
    <MobileTrackRow
      key={`${track.id}-${index}`}
      track={track}
      context={context}
      index={index}
      active={current?.id === track.id}
      playing={playing}
      saved={trackSaved(track, addedTrackIds)}
      adding={addingTrackIds.has(track.id)}
      showAdd={showAdd}
      onPlay={actions.onPlay}
      onAdd={actions.onAdd}
      onOpenActions={actions.onOpenActions}
    />
  ))

  const loginCard = (compact = false) => <section className={`mp-login-card ${compact ? 'is-compact' : ''}`}>
    <div className="mp-login-glow" aria-hidden="true" />
    <span className="mp-eyebrow"><span className="mp-live-dot" /> PULSE + VK</span>
    <h2>Вся ваша музыка<br /><em>в одном приложении.</em></h2>
    <p>Войдите один раз через VK — треки, плейлисты и исполнители сами появятся здесь. Пароль остаётся на официальной странице VK.</p>
    <button className="mp-connect-button" disabled={connecting} onClick={actions.onConnect}>
      {connecting ? <LoaderCircle size={19} className="spin" /> : <LogIn size={19} />}
      {connecting ? 'Открываем VK…' : pendingLogin ? 'Открыть окно VK' : 'Войти через VK'}
    </button>
    {pendingLogin && vkStatus?.message ? <div className="mp-login-status" role="status">{vkStatus.message}</div> : null}
    <div className="mp-login-steps"><span>1. Вход в VK</span><span>2. Музыка сама появится в Pulse</span></div>
  </section>

  const renderTopHome = () => <header className="mp-home-head">
    <button className="mp-brand" onClick={() => actions.onTab('home')} aria-label="Pulse, на главную"><img src={appIcon} alt="" /><span><strong>PULSE</strong><small>музыка без лишнего</small></span></button>
    <div className="mp-home-head-actions">
      {connected && <button className={`mp-head-button ${syncing ? 'is-busy' : ''}`} onClick={actions.onSync} disabled={syncing} aria-label="Обновить библиотеку VK"><RefreshCw size={18} className={syncing ? 'spin' : ''} /></button>}
      <button className="mp-head-avatar" onClick={() => actions.onTab('profile')} aria-label="Открыть профиль"><AccountAvatar status={vkStatus} name={customName} /></button>
    </div>
  </header>

  const renderHomeScreen = () => <>
    {renderTopHome()}
    <div className="mp-home-greeting"><span>{new Date().getHours() < 12 ? 'Доброе утро' : new Date().getHours() < 18 ? 'Добрый день' : 'Добрый вечер'}</span><h1>{customName ? customName.split(' ')[0] : connected && vkStatus?.user?.name ? vkStatus.user.name.split(' ')[0] : 'Ваш Pulse'}</h1></div>
    {!connected ? loginCard() : <div className="mp-sync-strip">
      <span className="mp-sync-icon"><Check size={16} /></span><div><strong>VK подключён</strong><small>{syncing ? 'Обновляем библиотеку…' : `${ownTracks.length.toLocaleString('ru-RU')} треков · ${playlistsCount} плейлистов`}</small></div><button onClick={actions.onSync} disabled={syncing} aria-label="Синхронизировать VK"><RefreshCw size={17} className={syncing ? 'spin' : ''} /></button>
    </div>}
    <section className="mp-mix-hero" aria-label="Pulse Mix">
      <div className="mp-mix-hero-orbit orbit-a" aria-hidden="true" /><div className="mp-mix-hero-orbit orbit-b" aria-hidden="true" />
      <span className="mp-eyebrow"><Sparkles size={13} /> PULSE MIX</span>
      <h2>Микс под ваше настроение</h2>
      <p>Знакомая музыка и новые находки рядом. Начинайте слушать в один тап.</p>
      <div className="mp-hero-actions">
        <button className="mp-hero-play" onClick={() => actions.onTab('mix')}><Play size={18} fill="currentColor" /> Открыть микс</button>
        <button className="mp-hero-icon" onClick={() => actions.onOpenSettings('playback')} aria-label="Настройки воспроизведения"><SlidersHorizontal size={20} /></button>
      </div>
    </section>
    <section className="mp-quick-row" aria-label="Быстрый доступ">
      <button className="mp-quick-tile tile-library" onClick={() => actions.onTab('library')}><span className="mp-tile-icon"><Library size={21} /></span><strong>Моя музыка</strong><small>{ownTracks.length.toLocaleString('ru-RU')}</small></button>
      <button className="mp-quick-tile tile-playlists" onClick={() => actions.onOpenPage('playlists')}><span className="mp-tile-icon"><ListMusic size={21} /></span><strong>Плейлисты</strong><small>{playlistsCount}</small></button>
      <button className="mp-quick-tile tile-history" onClick={() => actions.onOpenPage('history')}><span className="mp-tile-icon"><History size={21} /></span><strong>Недавнее</strong><small>история</small></button>
      <button className="mp-quick-tile tile-upload" onClick={() => actions.onOpenPage('upload')}><span className="mp-tile-icon"><Upload size={21} /></span><strong>Загрузить</strong><small>в VK</small></button>
    </section>
    {recentTracks.length > 0 && <section className="mp-section">
      <div className="mp-section-head"><div><span className="mp-section-kicker">ИЗ ВАШЕЙ МУЗЫКИ</span><h2>Недавно добавленные</h2></div><button className="mp-link-button" onClick={() => actions.onTab('library')}>Все <ChevronRight size={16} /></button></div>
      <div className="mp-stack-list">{renderRows(recentTracks, recentTracks)}</div>
    </section>}
    {artists.length > 0 && <section className="mp-section">
      <div className="mp-section-head"><div><span className="mp-section-kicker">ВАШИ ИСПОЛНИТЕЛИ</span><h2>Слушать снова</h2></div><button className="mp-link-button" onClick={() => setShowAllArtists(value => !value)}>{showAllArtists ? 'Свернуть' : 'Ещё'}</button></div>
      <div className="mp-artist-rail">{(showAllArtists ? artists : artists.slice(0, 6)).map((artist, index) => <button className="mp-artist-card" key={artist.name} onClick={() => actions.onArtist(artist.name, artist.reference)}>
        <span className={`mp-artist-art art-${index % 4}`}>{artist.artwork ? <img src={artist.artwork} alt="" loading="lazy" decoding="async" /> : <span>{artist.name.slice(0, 1).toUpperCase()}</span>}</span><strong>{artist.name}</strong><small>Открыть артиста</small>
      </button>)}</div>
    </section>}
    {ownTracks.length === 0 && connected && <section className="mp-empty-card"><span className="mp-empty-icon"><Music2 size={26} /></span><h3>Библиотека пока пустая</h3><p>Нажмите «Синхронизировать» — Pulse подтянет музыку и плейлисты из вашего VK.</p><button className="mp-secondary-button" onClick={actions.onSync} disabled={syncing}><RefreshCw size={17} className={syncing ? 'spin' : ''} /> Синхронизировать</button></section>}
  </>

  const renderSearchScreen = () => <>
    <header className="mp-screen-head"><span className="mp-eyebrow">НАЙДИТЕ СВОЙ ЗВУК</span><h1>Поиск</h1></header>
    <div className="mp-search-box"><Search size={20} /><input ref={searchRef} id="global-search" value={query} onChange={event => actions.onSearch(event.target.value)} placeholder="Трек, исполнитель или альбом" autoComplete="off" enterKeyHint="search" />{query && <button onClick={() => actions.onSearch('')} aria-label="Очистить поиск"><X size={17} /></button>}</div>
    <div className="mp-scope-row">{scopeLabels.map(scope => <button key={scope.id} className={searchScope === scope.id ? 'active' : ''} onClick={() => actions.onScope(scope.id)}>{scope.label}</button>)}</div>
    {!query.trim() ? <section className="mp-search-start">
      <div className="mp-search-orb"><Search size={27} /></div><h2>Что включим сегодня?</h2><p>Ищите одновременно в своей музыке, VK, SoundCloud и Яндекс Музыке.</p>
      <div className="mp-search-suggestions"><button onClick={() => actions.onScope('soundcloud')}><span className="suggest-sc"><Cloud size={18} /></span><span><strong>SoundCloud</strong><small>Инди, ремиксы и независимые артисты</small></span><ChevronRight size={17} /></button><button onClick={() => actions.onScope('yandex')}><span className="suggest-ya"><Music2 size={18} /></span><span><strong>Яндекс Музыка</strong><small>Треки и быстрый поиск без ожидания</small></span><ChevronRight size={17} /></button><button onClick={() => actions.onScope('mine')}><span className="suggest-my"><Library size={18} /></span><span><strong>Моя музыка</strong><small>Только то, что уже сохранено в Pulse</small></span><ChevronRight size={17} /></button></div>
    </section> : <section className="mp-section mp-search-results">
      <div className="mp-search-status" role="status">{searchBusy ? <><LoaderCircle size={15} className="spin" /> Ищем подходящие треки…</> : searchError ? <><CloudOff size={15} /><span>{searchError}</span><button onClick={actions.onRetrySearch}>Повторить</button></> : <><span>{pageTracks.length} результатов</span><small>{searchNote}</small></>}</div>
      {visibleTracks.length > 0 ? <div className="mp-stack-list">{renderRows(visibleTracks, pageTracks, true)}</div> : !searchBusy && <div className="mp-empty-inline"><Search size={24} /><strong>Пока ничего не нашлось</strong><span>Проверьте запрос или попробуйте другой источник.</span></div>}
      {pageTracks.length > visibleCount && <button className="mp-secondary-button mp-wide-button" onClick={actions.onShowMore}>Показать ещё · {pageTracks.length - visibleCount}</button>}
      {searchHasMore && <button className="mp-secondary-button mp-wide-button" disabled={searchMoreBusy} onClick={actions.onLoadMoreSearch}>{searchMoreBusy ? <LoaderCircle size={17} className="spin" /> : <Plus size={17} />} Показать ещё из источника</button>}
    </section>}
  </>

  const renderLibraryScreen = () => <>
    <header className="mp-screen-head mp-library-head"><div><span className="mp-eyebrow">ВАША КОЛЛЕКЦИЯ</span><h1>Библиотека</h1></div><button className="mp-round-button" onClick={actions.onNewPlaylist} aria-label="Создать плейлист"><Plus size={21} /></button></header>
    <div className="mp-segment" style={{ '--mp-seg': libraryMode === 'uploaded' ? 1 : 0 } as CSSProperties}><button className={libraryMode === 'library' ? 'active' : ''} onClick={() => setLibraryMode('library')}>Библиотека</button><button className={libraryMode === 'uploaded' ? 'active' : ''} onClick={() => setLibraryMode('uploaded')}>Загружено</button></div>
    <button className="mp-library-search" onClick={() => actions.onOpenSearch('mine')}><Search size={19} /><span>Поиск в библиотеке</span></button>
    <section className="mp-section">
      <div className="mp-section-head"><div><span className="mp-section-kicker">{libraryMode === 'uploaded' ? 'ВАШИ ФАЙЛЫ' : 'В ВАШЕЙ МУЗЫКЕ'}</span><h2>{libraryMode === 'uploaded' ? 'Загруженные треки' : 'Мои треки'} <em>{(libraryMode === 'uploaded' ? uploadedTracks.length : pageTracks.length).toLocaleString('ru-RU')}</em></h2></div>{libraryMode === 'library' && <button className="mp-round-button is-small" onClick={() => actions.onOpenSearch('mine')} aria-label="Искать в библиотеке"><Search size={18} /></button>}</div>
      {visibleTracks.length > 0 ? <div className="mp-stack-list">{renderRows(visibleTracks, libraryMode === 'uploaded' ? uploadedTracks : pageTracks)}</div> : <div className="mp-empty-inline"><span className="mp-empty-icon"><Music2 size={24} /></span><strong>{libraryMode === 'uploaded' ? 'Здесь пока нет загруженных треков' : 'Библиотека пока пустая'}</strong><span>{connected ? 'Обновите библиотеку или добавьте первый трек через поиск.' : 'Войдите через VK — музыка и плейлисты появятся автоматически.'}</span>{!connected && <button className="mp-connect-button is-small" onClick={actions.onConnect}><LogIn size={17} /> Войти через VK</button>}</div>}
      {((libraryMode === 'uploaded' ? uploadedTracks.length : pageTracks.length) > visibleCount) && <button className="mp-secondary-button mp-wide-button" onClick={actions.onShowMore}>Показать ещё</button>}
    </section>
    <section className="mp-section"><div className="mp-section-head"><div><span className="mp-section-kicker">ЕЩЁ</span><h2>Быстрые разделы</h2></div></div>
      <div className="mp-shortcut-grid">
        <button className="sc-playlists" onClick={() => actions.onOpenPage('playlists')}><span><ListMusic size={20} /></span><strong>Плейлисты</strong><small>{playlistsCount} коллекций</small></button>
        <button className="sc-history" onClick={() => actions.onOpenPage('history')}><span><History size={20} /></span><strong>Недавно слушали</strong><small>История</small></button>
        <button className="sc-snippets" onClick={() => actions.onOpenPage('snippets')}><span><Radio size={20} /></span><strong>Сниппеты</strong><small>Новые фрагменты VK</small></button>
        <button className="sc-updates" onClick={() => actions.onOpenPage('updates')}><span><Bell size={20} /></span><strong>Новинки</strong><small>Ваши исполнители</small></button>
        <button className="sc-local" onClick={() => actions.onOpenPage('local')}><span><FolderOpen size={20} /></span><strong>Локальные файлы</strong><small>{localCount} на устройстве</small></button>
        <button className="sc-upload" onClick={() => actions.onOpenPage('upload')}><span><Upload size={20} /></span><strong>Добавить музыку</strong><small>Файл, ссылка, импорт</small></button>
        <button className="sc-catalog" onClick={() => actions.onOpenPage('catalog')}><span><Mic2 size={20} /></span><strong>Каталог артистов</strong><small>Найти и подписаться</small></button>
        <button className="sc-mix" onClick={() => actions.onTab('mix')}><span><Sparkles size={20} /></span><strong>Pulse Mix</strong><small>Подобрать настроение</small></button>
        <button className="sc-vibe" onClick={() => actions.onTab('vibe')}><span><Waves size={20} /></span><strong>Вайб</strong><small>Капсулы момента и похожее</small></button>
      </div>
    </section>
  </>

  const renderPlaylistsScreen = () => <>
    <header className="mp-detail-head"><button className="mp-back" onClick={actions.onBack} aria-label="Назад"><ArrowLeft size={22} /></button><div><span className="mp-eyebrow">КОЛЛЕКЦИИ</span><h1>Плейлисты</h1></div><button className="mp-round-button is-small" onClick={actions.onNewPlaylist} aria-label="Новый плейлист"><Plus size={20} /></button></header>
    {selectedPlaylist ? <>
      <section className="mp-playlist-hero">
        <div className="mp-playlist-cover">{selectedPlaylist.artwork ? <img src={selectedPlaylist.artwork} alt="" /> : <ListMusic size={38} />}</div>
        <div><span className="mp-eyebrow">{selectedPlaylist.remote ? 'ПЛЕЙЛИСТ VK' : 'ВАШ ПЛЕЙЛИСТ'}</span><h2>{selectedPlaylist.title}</h2><p>{selectedPlaylist.trackIds.length} треков{selectedPlaylist.description ? ` · ${selectedPlaylist.description}` : ''}</p></div>
        <div className="mp-playlist-actions"><button className="mp-hero-play" disabled={!pageTracks.length} onClick={() => pageTracks[0] && actions.onPlay(pageTracks[0], pageTracks)}><Play size={18} fill="currentColor" /> Слушать</button>{canEditSelectedPlaylist && <><button className="mp-circle-action" onClick={actions.onEditPlaylist} aria-label="Редактировать плейлист"><Settings size={19} /></button><button className="mp-circle-action is-danger" onClick={actions.onDeletePlaylist} aria-label="Удалить плейлист"><Trash2 size={19} /></button></>}</div>
      </section>
      {pageTracks.length ? <section className="mp-section"><div className="mp-stack-list">{renderRows(pageTracks.slice(0, visibleCount), pageTracks)}</div>{pageTracks.length > visibleCount && <button className="mp-secondary-button mp-wide-button" onClick={actions.onShowMore}>Показать ещё</button>}</section> : <div className="mp-empty-inline"><span className="mp-empty-icon"><ListMusic size={25} /></span><strong>{selectedPlaylist.contentUnavailable ? 'VK ограничил доступ к плейлисту' : 'Плейлист пока пуст'}</strong><span>{selectedPlaylist.contentUnavailable ? 'Название и обложка сохранены. Содержимое временно недоступно.' : 'Добавьте треки из библиотеки через меню трека.'}</span></div>}
    </> : playlists.length ? <div className="mp-playlist-list">{playlists.map((playlist, index) => <button className="mp-playlist-row" key={playlist.id} onClick={() => actions.onOpenPlaylist(playlist.id)}>
      <span className={`mp-playlist-thumb pl-${index % 4}`}>{playlist.artwork ? <img src={playlist.artwork} alt="" loading="lazy" decoding="async" /> : <ListMusic size={24} />}</span><span className="mp-playlist-copy"><strong>{playlist.title}</strong><small>{playlist.remote ? 'VK' : 'Pulse'} · {playlist.contentUnavailable ? 'содержимое недоступно' : `${playlist.trackIds.length} треков`}</small></span><ChevronRight size={19} />
    </button>)}</div> : <div className="mp-empty-inline"><span className="mp-empty-icon"><ListMusic size={27} /></span><strong>Соберите первый плейлист</strong><span>Любимые треки под настроение — в пару нажатий.</span><button className="mp-connect-button is-small" onClick={actions.onNewPlaylist}><Plus size={18} /> Создать плейлист</button></div>}
  </>

  const renderSimpleTrackScreen = (title: string, emptyTitle: string) => <>
    <header className="mp-detail-head"><button className="mp-back" onClick={actions.onBack} aria-label="Назад"><ArrowLeft size={22} /></button><div><span className="mp-eyebrow">PULSE</span><h1>{title}</h1></div></header>
    {pageTracks.length ? <section className="mp-section"><div className="mp-stack-list">{renderRows(pageTracks.slice(0, visibleCount), pageTracks)}</div>{pageTracks.length > visibleCount && <button className="mp-secondary-button mp-wide-button" onClick={actions.onShowMore}>Показать ещё</button>}</section> : <div className="mp-empty-inline"><span className="mp-empty-icon"><FileAudio size={26} /></span><strong>{emptyTitle}</strong><span>{title === 'Локальные файлы' ? 'Добавьте MP3 — файлы останутся на устройстве.' : 'Здесь появятся треки, которые вы слушали.'}</span></div>}
  </>

  const renderDetailScreen = () => <>
    <header className="mp-detail-head"><button className="mp-back" onClick={actions.onBack} aria-label="Назад"><ArrowLeft size={22} /></button><div><span className="mp-eyebrow">PULSE</span><h1>{pageLabels[page] || 'Раздел'}</h1></div></header>
    <div className={`mp-embed mp-embed-${page}`}>
      {page === 'settings' ? settingsContent : page === 'upload' ? uploadContent : page === 'catalog' ? catalogContent : artistContent}
    </div>
  </>

  const renderMixScreen = () => <>
    <header className="mp-screen-head mp-mix-head"><span className="mp-eyebrow"><Sparkles size={14} /> PULSE MIX</span><h1>Миксы</h1><p>Подберите звучание под момент — Pulse соберёт его из вашей музыки и находок.</p></header>
    <section className="mp-mix-hero is-compact"><div className="mp-mix-hero-orbit orbit-a" aria-hidden="true" /><div className="mp-mix-hero-orbit orbit-b" aria-hidden="true" /><span className="mp-eyebrow">ДИНАМИЧЕСКАЯ ПОДБОРКА</span><h2>Ваш микс уже готов</h2><p>Настройте энергию, знакомость и новизну ниже. Начните с любой точки.</p></section>
    <div className="mp-embed mp-embed-mix">{mixContent}</div>
  </>

  const renderVibeScreen = () => <>
    <header className="mp-screen-head mp-vibe-head"><span className="mp-eyebrow"><Sparkles size={14} /> PULSE VIBE</span><h1>Вайб</h1><p>Капсулы момента из вашей музыки и поиск похожего по звучанию.</p></header>
    <div className="mp-embed mp-embed-mix mp-embed-vibe">{vibeContent}</div>
  </>

  const settingsButton = (icon: ReactNode, title: string, note: string, onClick: () => void, tone = '') => <button className={`mp-profile-row ${tone}`} onClick={onClick}><span className="mp-profile-row-icon">{icon}</span><span className="mp-profile-row-copy"><strong>{title}</strong><small>{note}</small></span><ChevronRight size={19} /></button>

  const renderProfileScreen = () => <>
    <header className="mp-profile-head"><span className="mp-eyebrow">АККАУНТ</span><div className="mp-profile-id"><AccountAvatar status={vkStatus} size="large" name={customName} /><div><div className="mp-profile-name-row"><h1>{profileName || 'Гостевой режим'}</h1><button className="mp-rename-button" onClick={() => { setRenameValue(customName || accountName); setRenameOpen(true) }} aria-label="Изменить имя" title="Изменить имя"><Pencil size={14} /></button></div><p>{connected ? 'VK подключён · музыка синхронизируется' : 'Войдите через VK, чтобы открыть музыку'}</p></div></div></header>
    {!connected ? loginCard(true) : <section className="mp-account-card">
      <div className="mp-account-status"><span className="mp-sync-icon"><Check size={17} /></span><div><strong>Синхронизация VK</strong><small>{vkStatus.lastSyncAt ? `Обновлено ${new Date(vkStatus.lastSyncAt).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Ещё не обновлялась'}</small></div></div>
      <div className="mp-account-stats"><span><strong>{ownTracks.length.toLocaleString('ru-RU')}</strong><small>треков</small></span><span><strong>{playlistsCount}</strong><small>плейлистов</small></span><span><strong>{downloadedCount}</strong><small>загружено</small></span></div>
      <div className="mp-account-buttons"><button className="mp-secondary-button" onClick={actions.onSync} disabled={syncing}><RefreshCw size={17} className={syncing ? 'spin' : ''} /> Синхронизировать</button><button className="mp-secondary-button" onClick={actions.onOpenVkMusic}><Music2 size={17} /> VK Музыка</button></div>
      <button className="mp-text-button is-danger" onClick={actions.onDisconnect}>Отключить аккаунт</button>
    </section>}
    <section className="mp-profile-group"><h2>Музыка</h2>
      {settingsButton(<ListMusic size={20} />, 'Плейлисты', `${playlistsCount} коллекций в библиотеке`, () => actions.onOpenPage('playlists'))}
      {settingsButton(<Bell size={20} />, 'Новинки артистов', 'Релизы тех, кого вы слушаете', () => actions.onOpenPage('updates'))}
      {settingsButton(<Radio size={20} />, 'Сниппеты', 'Короткие фрагменты из подборки VK', () => actions.onOpenPage('snippets'))}
      {settingsButton(<Mic2 size={20} />, 'Каталог артистов', 'Найти карточку исполнителя', () => actions.onOpenPage('catalog'))}
    </section>
    <section className="mp-profile-group"><h2>Настройки</h2>
      {settingsButton(<Settings size={20} />, 'Оформление и поведение', 'Темы, звук, эквалайзер и анимации', () => actions.onOpenSettings())}
      {settingsButton(<Cloud size={20} />, 'Источники музыки', 'VK, SoundCloud и Яндекс Музыка', () => actions.onOpenSettings('sources'))}
      {settingsButton(<FolderOpen size={20} />, 'Библиотека и загрузки', 'Импорт, локальные файлы и загрузка', () => actions.onOpenPage('upload'))}
      {settingsButton(<SlidersHorizontal size={20} />, 'Эквалайзер', 'Настройте частоты и эффекты', () => actions.onOpenSettings('equalizer'))}
    </section>
    <section className="mp-profile-group"><h2>Ещё</h2>
      {settingsButton(<ListMusic size={20} />, 'Очередь воспроизведения', 'Текущая последовательность треков', actions.onOpenQueue)}
      {settingsButton(<Share2 size={20} />, 'Текущий трек', current ? current.title : 'Ничего не играет', () => current ? actions.onOpenScene() : actions.onOpenSearch('all'))}
    </section>
    <div className="mp-about"><img src={appIcon} alt="" /><span><strong>Pulse for VK</strong><small>Версия {version}</small></span></div>
  </>

  let screen: ReactNode
  if (page === 'mix') screen = renderMixScreen()
  else if (page === 'vibe') screen = renderVibeScreen()
  else if (page === 'search') screen = renderSearchScreen()
  else if (page === 'playlists') screen = renderPlaylistsScreen()
  else if (page === 'history') screen = renderSimpleTrackScreen('История', 'История пока пустая')
  else if (page === 'local') screen = renderSimpleTrackScreen('Локальные файлы', 'Локальных файлов пока нет')
  else if (page === 'settings' || page === 'upload' || page === 'artist' || page === 'updates' || page === 'snippets' || page === 'catalog') screen = renderDetailScreen()
  else if (tab === 'home') screen = renderHomeScreen()
  else if (tab === 'profile') screen = renderProfileScreen()
  else if (tab === 'search') screen = renderSearchScreen()
  else screen = renderLibraryScreen()

  const tabOrder: MobileTab[] = ['home', 'search', 'mix', 'vibe', 'library', 'profile']
  const screenDepth = page === 'playlists' ? (selectedPlaylist ? 2 : 1) : ['settings', 'upload', 'artist', 'updates', 'snippets', 'catalog', 'history', 'local'].includes(page) ? 1 : 0
  const navKey = tab + ':' + page + ':' + (selectedPlaylist?.id || '')
  const lastNav = useRef({ key: navKey, depth: screenDepth, tabIndex: tabOrder.indexOf(tab) })
  const navClass = lastNav.current.key === navKey ? '' : screenDepth !== lastNav.current.depth
    ? (screenDepth > lastNav.current.depth ? 'is-forward' : 'is-back')
    : (tabOrder.indexOf(tab) !== lastNav.current.tabIndex ? (tabOrder.indexOf(tab) > lastNav.current.tabIndex ? 'is-tab-next' : 'is-tab-prev') : 'is-swap')
  useEffect(() => { lastNav.current = { key: navKey, depth: screenDepth, tabIndex: tabOrder.indexOf(tab) } }, [navKey])
  const progress = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0
  const tabIndex = Math.max(0, (['home', 'search', 'mix', 'vibe', 'library', 'profile'] as MobileTab[]).indexOf(tab))
  const tabbar = <nav className="mp-tabbar" style={{ '--mp-tab': tabIndex } as CSSProperties} aria-label="Основная навигация">
    <span className="mp-tab-indicator" aria-hidden="true" />
    <button className={tab === 'home' ? 'active' : ''} aria-current={tab === 'home' ? 'page' : undefined} onClick={() => actions.onTab('home')}><Home size={22} /><span>Главная</span></button>
    <button className={tab === 'search' ? 'active' : ''} aria-current={tab === 'search' ? 'page' : undefined} onClick={() => actions.onTab('search')}><Search size={22} /><span>Поиск</span></button>
    <button className={tab === 'mix' ? 'active' : ''} aria-current={tab === 'mix' ? 'page' : undefined} onClick={() => actions.onTab('mix')}><Disc3 size={22} /><span>Микс</span></button>
    <button className={tab === 'vibe' ? 'active' : ''} aria-current={tab === 'vibe' ? 'page' : undefined} onClick={() => actions.onTab('vibe')}><Sparkles size={22} /><span>Вайб</span></button>
    <button className={tab === 'library' ? 'active' : ''} aria-current={tab === 'library' ? 'page' : undefined} onClick={() => actions.onTab('library')}><Library size={22} /><span>Музыка</span></button>
    <button className={tab === 'profile' ? 'active' : ''} aria-current={tab === 'profile' ? 'page' : undefined} onClick={() => actions.onTab('profile')}><UserRound size={22} /><span>Профиль</span></button>
  </nav>

  return <div className="mp-shell">
    <div className="mp-scroll" ref={scrollRef}><div key={`${page}:${tab}:${selectedPlaylist?.id || ''}`} className={`mp-screen-transition ${navClass}`}>{screen}</div></div>
    {current && <div className="mp-dock">
      <div className="mp-mini-player">
        <button className="mp-mini-main" onClick={actions.onOpenScene} aria-label={`Открыть плеер: ${current.title}`}>
          <span className="mp-mini-art"><TrackArtwork track={current} /></span>
          <span className="mp-mini-copy"><strong>{current.title}</strong><small>{current.artist}</small></span>
        </button>
        <button className="mp-mini-button is-primary" onClick={actions.onToggle} aria-label={playing ? 'Пауза' : 'Играть'}>{buffering ? <LoaderCircle size={20} className="spin" /> : playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
        <button className="mp-mini-button" onClick={actions.onNext} aria-label="Следующий трек"><ChevronRight size={22} /></button>
        <span className="mp-mini-progress" aria-hidden="true"><i style={{ transform: `scaleX(${progress})` }} /></span>
      </div>
      {tabbar}
    </div>}
    {!current && <div className="mp-dock is-empty">{tabbar}</div>}
    {actionTrack && <>
      <button className="mp-sheet-backdrop" onClick={actions.onCloseActions} aria-label="Закрыть меню трека" />
      <section className="mp-action-sheet" role="dialog" aria-modal="true" aria-label={`Действия с треком ${actionTrack.title}`}>
        <div className="mp-sheet-handle" aria-hidden="true" />
        <div className="mp-sheet-track"><span className="mp-mini-art"><TrackArtwork track={actionTrack} /></span><span><strong>{actionTrack.title}</strong><small>{actionTrack.artist}</small></span></div>
        <div className="mp-sheet-actions">
          <button onClick={() => { actions.onInfo(actionTrack); actions.onCloseActions() }}><span><Music2 size={19} /></span>О треке</button>
          <button onClick={() => { actions.onQueue(actionTrack); actions.onCloseActions() }}><span><ListMusic size={19} /></span>В очередь</button>
          <button onClick={() => { actions.onAddToPlaylist(actionTrack); actions.onCloseActions() }}><span><Plus size={19} /></span>В плейлист</button>
          <button onClick={() => { actions.onShare(actionTrack); actions.onCloseActions() }}><span><Share2 size={19} /></span>Поделиться</button>
          <button onClick={() => { actions.onArtist(actionTrack.artist, actionTrack.artistRefs?.[0]); actions.onCloseActions() }}><span><Mic2 size={19} /></span>К исполнителю</button>
          {!trackSaved(actionTrack, addedTrackIds) && <button onClick={() => { void actions.onAdd(actionTrack); actions.onCloseActions() }}><span><Plus size={19} /></span>Сохранить в мою музыку</button>}
        </div>
      </section>
    </>}
    {renameOpen && <>
      <button className="mp-sheet-backdrop" onClick={() => setRenameOpen(false)} aria-label="Закрыть переименование" />
      <section className="mp-action-sheet mp-rename-sheet" role="dialog" aria-modal="true" aria-label="Как вас называть">
        <div className="mp-sheet-handle" aria-hidden="true" />
        <span className="mp-eyebrow">ПРОФИЛЬ</span>
        <h2>Как вас называть?</h2>
        <p>Имя показывается в приветствии и профиле и сохраняется на этом устройстве.</p>
        <form onSubmit={event => { event.preventDefault(); actions.onRename(renameValue); setRenameOpen(false) }}>
          <input className="mp-rename-input" value={renameValue} onChange={event => setRenameValue(event.target.value)} maxLength={48} placeholder={accountName || 'Ваше имя'} autoFocus enterKeyHint="done" aria-label="Новое имя" />
          <div className="mp-rename-actions">
            <button type="submit" className="mp-primary-button">Сохранить</button>
            {customName && <button type="button" className="mp-text-button" onClick={() => { actions.onRename(''); setRenameOpen(false) }}>Сбросить имя</button>}
          </div>
        </form>
      </section>
    </>}
  </div>
}

export default MobilePulse
