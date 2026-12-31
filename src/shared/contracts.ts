import type { ArtistMusicRequest, ArtistMusicResult } from './artists'
import type { EqualizerSettings } from './equalizer'
export type RemoteTrack = { ownerId: number; audioId: number; accessKey?: string; inLibrary?: boolean; searchResult?: boolean }
export type RemotePlaylist = { ownerId: number; playlistId: number; accessKey?: string }
export type SoundCloudUploader = {
  id: string; username: string; permalinkUrl?: string; avatarUrl?: string;
  fullName?: string; followers?: number; trackCount?: number; description?: string; verified?: boolean;
};
export type SoundCloudTrackRef = {
  id: string; permalinkUrl?: string; uploader?: SoundCloudUploader;
  streamable: boolean; searchResult?: boolean; inLibrary?: boolean;
};
export type YandexTrackRef = {
  id: string; albumId?: string; webUrl?: string; inLibrary?: boolean;
  previewOnly?: boolean; previewDuration?: number;
};
export type TrackLanguage = 'ru' | 'en' | 'unknown'
export type TrackLanguageSource = 'lyrics'
export type Track = {
  genre?: string; releaseYear?: number;
  id: string; title: string; artist: string; album: string; duration: number;
  artwork?: string; url: string; source: 'local' | 'vk' | 'soundcloud' | 'yandex'; addedAt: number;
  available: boolean; remote?: RemoteTrack;
  artistRefs?: Array<{ id: string; name: string; provider?: 'vk' | 'soundcloud' }>;
  soundcloud?: SoundCloudTrackRef;
  yandex?: YandexTrackRef;
  version?: string; isrc?: string; explicit?: boolean;
  artistCard?: 'present' | 'absent' | 'unknown';
  /** Language is set only after analysis of confirmed lyrics. */
  language?: TrackLanguage; languageConfidence?: number; languageEnglishShare?: number;
  languageSource?: TrackLanguageSource; languageCheckedAt?: number; languageReason?: string;
};
export type Playlist = {
  id: string; title: string; trackIds: string[]; createdAt: number;
  remote?: RemotePlaylist; description?: string; artwork?: string; syncedAt?: number;
  contentUnavailable?: boolean; remoteTrackCount?: number;
};
export type AppSettings = {
  theme: 'dark' | 'light' | 'system' | 'high-contrast'; style: 'minimal' | 'compact' | 'soft';
  palette?: string;
  accent: string; density: 'comfortable' | 'compact'; textScale: number;
  reducedMotion: boolean; volume: number; repeat: 'off' | 'all' | 'one';
  shuffle: boolean; closeToTray: boolean; autoplay: boolean; autoSkip: boolean;
  equalizer: EqualizerSettings;
  visualizerEnabled: boolean;
  ambientEffects: boolean;
  /** Android: show the player and transport buttons on the lock screen. */
  lockscreenControls?: boolean;
  /** Local profile nickname chosen by the listener. Empty means "use the VK name". */
  displayName?: string;
  preferSoundCloud: boolean; preferExplicit: boolean; networkBypass: boolean;
};
export type PersistedState = {
  version: 1; tracks: Track[]; playlists: Playlist[]; history: string[];
  queue: string[]; currentTrackId: string | null; position: number; settings: AppSettings;
  /** Original order of the active album, playlist, search or library context. */
  queueSource?: string[];
  serviceImports?: import('./collectionImports').ImportedCollection[];
};
export type Capability = { id: string; label: string; status: 'unknown' | 'verified' | 'unsupported'; detail: string; checkedAt?: number };
export type VkStatus = {
  state: 'not-configured' | 'disconnected' | 'connecting' | 'waiting-login' | 'connected' | 'error';
  message: string; user?: { id: number; name: string; avatar?: string };
  capabilities: Capability[]; lastSyncAt?: number; requiresReauth?: boolean;
  mode?: 'web' | 'api'; syncProgress?: VkSyncProgress;
};
export type VkSyncProgress = { phase: string; tracks: number; playlists: number; completedPlaylists: number };
export type PlaybackNetwork = 'idle' | 'loading' | 'ready' | 'stalled' | 'offline' | 'recovering' | 'error';
export type VkWebPlayback = { id: string | null; requestedId?: string | null; playing: boolean; buffering: boolean; recovering?: boolean; seeking?: boolean; advertising?: boolean; position: number; duration: number; buffered?: Array<[number, number]>; bufferedAhead?: number; network?: PlaybackNetwork; error?: string | null; ended: boolean; runId?: string; equalizerEnabled?: boolean; equalizerError?: string | null; visualizerActive?: boolean; visualizerError?: string | null; spectrum?: number[] | null };
export type VkWebSpectrum = { id: string | null; runId?: string; spectrum?: number[] | null };
export type VkWebCommand = { operation: 'play' | 'pause' | 'resume' | 'seek' | 'volume' | 'stop' | 'equalizer'; id?: string; position?: number; volume?: number; equalizer?: EqualizerSettings; visualizer?: boolean };
export type VkSnapshot = {
  status: VkStatus; tracks: Track[]; playlists: Playlist[]; complete: boolean;
  syncedAt?: number | null; error?: string; mutationConfirmed?: boolean;
  mode?: 'web' | 'api'; progress?: VkSyncProgress;
  clearRemote?: boolean;
  unchanged?: boolean;
  createdPlaylistId?: string;
  addedTrack?: { sourceId: string; ownedId: string };
};
export type DesktopCommand = 'play-pause' | 'next' | 'previous' | 'import';
export type MusicImportItem = { name: string; status: 'uploaded' | 'local' | 'failed' | 'uncertain' | 'skipped'; message: string; trackId?: string; track?: Track };
export type UploadBatchResult = { items: MusicImportItem[]; cancelled: boolean; accountId?: number };
export type ImportProgress = { phase: string; message: string; current: number; total: number };
export type AppRelease = { currentVersion: string; latestVersion: string | null; available: boolean; notes: string; releaseUrl: string | null; downloadUrl: string | null };
export type BypassStatus = { supported: boolean; installed: boolean; running: boolean; profile?: string; phase: string; message: string; requiresAdmin: boolean };
export type AutostartStatus = { supported: boolean; enabled: boolean; requiresApproval: boolean; message: string };
export type SoundCloudStatus = { configured: boolean; proxy: boolean; message: string; managed?: boolean; mode?: string };
export interface DesktopAPI {
  analyzeTrackLanguage?(id: string, force?: boolean): Promise<TrackLanguageResult>;
  getTrackLyrics?(id: string): Promise<TrackLyricsResult>;
  getAutostart?(): Promise<AutostartStatus>;
  setAutostart?(enabled: boolean): Promise<AutostartStatus>;
  setFocusWindowMode?(mode: 'normal' | 'widget' | 'mini'): Promise<void>;
  setTrayVisualizer?(levels: number[], playing: boolean, tooltip?: string | null): Promise<void>;
  setTaskbarProgress?(percent: number | null, playing: boolean): Promise<void>;
  bypassStatus?(): Promise<BypassStatus>;
  bypassStart?(): Promise<BypassStatus>;
  bypassStop?(): Promise<BypassStatus>;
  readServicePlaylist?(url: string): Promise<import('./serviceImports').ServicePlaylistSource>;
  serviceImportStatus?(): Promise<import('./serviceImports').ServiceImportStatus>;
  connectServiceImport?(input: { service: import('./serviceImports').ImportService; clientId?: string }): Promise<import('./serviceImports').ServiceImportStatus>;
  disconnectServiceImport?(service: import('./serviceImports').ImportService): Promise<import('./serviceImports').ServiceImportStatus>;
  listServicePlaylists?(service: import('./serviceImports').ImportService): Promise<import('./serviceImports').ServicePlaylistDescriptor[]>;
  cancelServiceImport?(): Promise<void>;
  catalogWatchStatus?(): Promise<import('./catalog').CatalogWatchState>;
  setCatalogFollowed?(id: string, followed: boolean): Promise<import('./catalog').CatalogWatchState>;
  refreshCatalog?(): Promise<import('./catalog').CatalogWatchState>;
  cancelCatalogRefresh?(): Promise<import('./catalog').CatalogWatchState>;
  onCatalogUpdate?(callback: (state: import('./catalog').CatalogWatchState) => void): () => void;
  searchCatalogArtists?(query: string, offset?: number): Promise<import('./catalog').CatalogArtistSearch>;
  getCatalogArtist?(id: string, offset?: number): Promise<import('./catalog').CatalogArtistPage>;
  statusCatalogRoute?(): Promise<{ proxy: boolean; available?: boolean; message: string }>;
  configureCatalogRoute?(proxy: string): Promise<void>;
  soundCloudStatus?(): Promise<SoundCloudStatus>;
  configureSoundCloud?(input: { clientId: string; clientSecret: string; proxy?: string }): Promise<void>;
  importSoundCloudCredentials?(): Promise<SoundCloudStatus | null>;
  checkSoundCloudConnection?(): Promise<SoundCloudStatus>;
  searchSoundCloud?(query: string): Promise<{ collection: import('./sourceMatching').SoundCloudCandidate[]; hasMore?: boolean }>;
  searchSoundCloudEditions?(query: string): Promise<Track[]>;
  searchSoundCloudTracks?(query: string, cursor?: string): Promise<{ items: Track[]; nextHref?: string }>;
  searchYandexTracks?(query: string, page?: number): Promise<{ items: Track[]; hasMore: boolean; page: number }>;
  resolveSoundCloudCandidate?(url: string): Promise<import('./sourceMatching').SoundCloudCandidate>;
  bindSoundCloud?(trackId: string, sourceId: string | null, selection?: 'user' | 'metadata'): Promise<void>;
  soundCloudBinding?(trackId: string): Promise<import('./sourceMatching').SoundCloudBinding | null>;
  resolveSoundCloud?(trackId: string): Promise<{ url: string; title: string; explicit?: boolean; sourceId: string; format?: string }>;
  resolveSoundCloudTrack?(trackId: string): Promise<{ url: string; title: string; explicit?: boolean; sourceId: string; format?: string }>;
  resolveYandexTrack?(trackId: string): Promise<{ url: string; trackId: string; quality: string; codec: string; preview: boolean }>;
  saveSoundCloudTrack?(trackId: string): Promise<Track>;
  releaseSoundCloud?(url?: string): Promise<void>;
  getState(): Promise<PersistedState | null>;
  saveState(state: PersistedState): Promise<void>;
  getDial?(): Promise<Record<'energy' | 'dark' | 'novelty', number> | null>;
  saveDial?(dial: Record<'energy' | 'dark' | 'novelty', number>): Promise<void>;
  importFiles(): Promise<Track[]>;
  uploadFilesToVk?(): Promise<UploadBatchResult>;
  uploadLocalTrackToVk?(id: string): Promise<UploadBatchResult>;
  attachVkSource?(id: string): Promise<{ attached: boolean }>;
  importFromUrl?(url: string, destination: 'vk' | 'local', proxy?: string): Promise<UploadBatchResult>;
  onImportProgress?(callback: (progress: ImportProgress) => void): () => void;
  onAppNotice?(callback: (message: string) => void): () => void;
  removeTrack(id: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  openVkMusic(): Promise<void>;
  getVkStatus(): Promise<VkStatus>;
  connectVk(): Promise<VkStatus>;
  disconnectVk(): Promise<VkStatus>;
  refreshVk(): Promise<VkSnapshot>;
  addVkTrack(track: Track): Promise<VkSnapshot>;
  deleteVkTrack(id: string): Promise<VkSnapshot>;
  vkPlaylistChange(input: { operation: 'create' | 'rename' | 'delete' | 'add-track' | 'remove-track' | 'edit'; playlistId?: string; title?: string; description?: string; trackIds?: string[]; track?: Track }): Promise<VkSnapshot>;
  searchVk(query: string): Promise<Track[]>;
  artistMusic?(input: ArtistMusicRequest): Promise<ArtistMusicResult>;
  resolveVkTrack(id: string): Promise<Track>;
  vkWebControl?(command: VkWebCommand): Promise<{ accepted: boolean; pending?: boolean; error?: string; equalizerError?: string | null; visualizerError?: string | null }>;
  onVkUpdate?(callback: (snapshot: VkSnapshot) => void): () => void;
  onVkPlayback?(callback: (status: VkWebPlayback) => void): () => void;
  onVkSpectrum?(callback: (sample: VkWebSpectrum) => void): () => void;
  getVersion(): Promise<string>;
  checkAppRelease?(): Promise<AppRelease>;
  exportDiagnostics(): Promise<string | null>;
  onCommand(callback: (command: DesktopCommand) => void): () => void;
  onCloseRequest?(callback: () => Promise<void>): () => void;
}
export type TrackLanguageResult = {
  trackId: string; title: string; artist: string; duration: number; source: string; version?: string | null;
  language: TrackLanguage; languageSource: 'lyrics'; languageConfidence: number; languageEnglishShare?: number | null;
  languageCheckedAt: number; languageReason: string;
};
export type TrackLyricsResult = { trackId: string; title: string; artist: string; text?: string | null; synced?: string | null; source: 'embedded' | 'lrclib' | 'netease' | 'lyricsovh' | 'popcat'; reason?: string | null };
declare global { interface Window { desktop?: DesktopAPI } }
