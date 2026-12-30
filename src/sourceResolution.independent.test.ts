import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings, DesktopAPI, Track } from './shared/contracts'
import type { SoundCloudCandidate } from './shared/sourceMatching'
import { playbackSoundCloudMatches, shouldSearchSoundCloud, soundCloudSource } from './sourceResolution'

const track: Track = { id: 'vk-101-7', title: 'Song', artist: 'Artist', album: '', duration: 180, source: 'vk', url: 'vk-web://101/7', available: true, artistCard: 'absent', addedAt: 1, remote: { ownerId: 101, audioId: 7, inLibrary: true } }
// Simulate an existing profile: the removed preference may still be true on
// disk. It must not re-enable edition discovery or reject an ordinary source.
const settings = { preferSoundCloud: true, preferExplicit: true } as AppSettings
const candidate = (changes: Partial<SoundCloudCandidate> = {}): SoundCloudCandidate => ({ id: '123', title: 'Song', artist: 'Artist', duration: 180, streamable: true, ...changes })
const deferred = <T>() => { let resolve!: (value: T) => void, reject!: (value: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const flush = async () => { for (let n = 0; n < 20; n++) await Promise.resolve() }
function fixture(overrides: Partial<DesktopAPI> = {}) {
  const source = { url: 'http://pulse-media.localhost/session-a/0', title: 'Song', sourceId: '123' }
  const api = { soundCloudBinding: vi.fn(async () => null), soundCloudStatus: vi.fn(async () => ({ configured: true, proxy: false, message: '' })), searchSoundCloud: vi.fn(async () => ({ collection: [candidate()], hasMore: false })), bindSoundCloud: vi.fn(async () => {}), resolveSoundCloud: vi.fn(async () => source), releaseSoundCloud: vi.fn(async () => {}), ...overrides }
  vi.stubGlobal('window', { desktop: api })
  return { api, source }
}
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('independent SoundCloud source coordinator boundaries', () => {
  it('does no provider work when the preference is disabled', async () => {
    const { api } = fixture()
    expect(await soundCloudSource(track, { ...settings, preferSoundCloud: false }, new AbortController().signal, true)).toBeNull()
    expect(api.soundCloudBinding).not.toHaveBeenCalled()
  })
  it('prioritizes discovery for missing card evidence under the user preference while preserving known linked records', () => {
    for (const artistCard of ['absent', 'unknown', undefined] as const) expect(shouldSearchSoundCloud({ ...track, artistCard }, settings)).toBe(true)
    expect(shouldSearchSoundCloud({ ...track, source: 'local' }, settings, true)).toBe(false)
    for (const changed of [{ artistCard: 'present' as const }, { artistCard: 'unknown' as const, artistRefs: [{ id: '7', name: 'Artist' }] }, { artistRefs: [{ id: '7', name: 'Artist' }] }]) expect(shouldSearchSoundCloud({ ...track, ...changed }, settings)).toBe(false)
    expect(shouldSearchSoundCloud({ ...track, artistCard: 'present' }, settings, true)).toBe(true)
    expect(shouldSearchSoundCloud({ ...track, available: false }, settings)).toBe(true)
    expect(shouldSearchSoundCloud({ ...track, available: false }, { ...settings, preferSoundCloud: false })).toBe(false)
  })
  it('a VK-only restriction does not block discovery or a saved independent source', async () => {
    const wanted = { ...track, available: false, artistCard: 'present' as const }
    expect(shouldSearchSoundCloud(wanted, settings)).toBe(true)
    const { api, source } = fixture()
    expect(await soundCloudSource(wanted, settings, new AbortController().signal)).toEqual(source)
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, '123', 'metadata')
    expect(wanted.available).toBe(false)
    const saved = fixture({ soundCloudBinding: vi.fn(async () => ({ ...candidate(), selection: 'user' as const })) })
    expect(await soundCloudSource(wanted, settings, new AbortController().signal)).toEqual(saved.source)
    expect(saved.api.searchSoundCloud).not.toHaveBeenCalled()
  })
  it('a VK-only restriction reports a missing independent source without retrying VK', async () => {
    const { api } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [] })) })
    await expect(soundCloudSource({ ...track, available: false }, settings, new AbortController().signal)).rejects.toThrow(/выберите/)
    expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('pre-searches a healthy old record without confirmed artist-card evidence', async () => {
    const { api, source } = fixture()
    expect(await soundCloudSource({ ...track, artistCard: undefined }, settings, new AbortController().signal)).toEqual(source)
    expect(api.searchSoundCloud).toHaveBeenCalledOnce()
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, '123', 'metadata')
  })
  it('missing credentials leave playback on VK without querying or binding SoundCloud', async () => {
    const { api } = fixture({ soundCloudStatus: vi.fn(async () => ({ configured: false, proxy: false, message: 'not configured' })) })
    expect(await soundCloudSource(track, settings, new AbortController().signal)).toBeNull()
    expect(api.searchSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('restores the saved track-scoped selection without repeating global search', async () => {
    const { api, source } = fixture({ soundCloudBinding: vi.fn(async () => candidate()) })
    expect(await soundCloudSource({ ...track, artistCard: 'present' }, settings, new AbortController().signal)).toEqual(source)
    expect(api.soundCloudBinding).toHaveBeenCalledExactlyOnceWith(track.id)
    expect(api.resolveSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id)
    expect(api.searchSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('autobinds one strict metadata proposal without making a catalog-wide identity claim', async () => {
    const { api, source } = fixture()
    expect(await soundCloudSource(track, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, '123', 'metadata')
    expect(api.searchSoundCloud).toHaveBeenCalledOnce()
  })
  it('does not choose between clean and explicit editions after the rollback', async () => {
    const { api } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ id: 'clean', title: 'Song (Clean)', explicit: false }), candidate({ id: 'dirty', title: 'Song (Explicit)', explicit: true })], hasMore: true })) })
    await expect(soundCloudSource(track, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
    expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('allows a unique clean provider result after the rollback', async () => {
    const { api, source } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ id: 'clean', title: 'Song (Clean)', explicit: false })], hasMore: true })) })
    expect(await soundCloudSource(track, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, 'clean', 'metadata')
  })
  it('keeps a healthy linked VK source despite the legacy saved explicit preference', async () => {
    const { api } = fixture()
    expect(await soundCloudSource({ ...track, artistCard: 'present' }, settings, new AbortController().signal)).toBeNull()
    expect(api.searchSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('does not search or replace healthy linked playback even when an explicit alternative exists', async () => {
    const { api } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ id: 'unrated' }), candidate({ id: 'uncensored', explicit: true })] })) })
    expect(await soundCloudSource({ ...track, artistCard: 'present' }, settings, new AbortController().signal)).toBeNull()
    expect(api.searchSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('an unrated exact source is accepted despite a legacy true preference', () => {
    expect(playbackSoundCloudMatches(track, [candidate()], settings).map(item => item.candidate.id)).toEqual(['123'])
    expect(playbackSoundCloudMatches(track, [candidate({ artist: 'Wrong Artist' })], settings)).toEqual([])
    expect(playbackSoundCloudMatches(track, [candidate({ duration: 120 })], settings)).toEqual([])
  })
  it('an unrated automatic binding restores without rediscovery despite a legacy true preference', async () => {
    const { api, source } = fixture({ soundCloudBinding: vi.fn(async () => ({ ...candidate(), selection: 'metadata' as const })) })
    expect(await soundCloudSource(track, settings, new AbortController().signal)).toEqual(source)
    expect(api.resolveSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id)
    expect(api.searchSoundCloud).not.toHaveBeenCalled()
  })
  it('a failed linked VK source can use an unrated exact recording without labelling it explicit', async () => {
    const { api, source } = fixture()
    expect(await soundCloudSource({ ...track, artistCard: 'present' }, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, '123', 'metadata')
    expect(source).not.toHaveProperty('explicit')
  })
  it('starts breath from the first exact result even when the provider cursor remains', async () => {
    const wanted = { ...track, title: 'breath', artist: 't1de', duration: 94 }
    const { api, source } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ id: '2408295021', title: 'breath', artist: 't1de', duration: 93.978 }), candidate({ id: 'other', title: 'regret ft t1de', artist: 'kerosene', duration: 99.944 })], hasMore: true })) })
    expect(await soundCloudSource(wanted, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, '2408295021', 'metadata')
    expect(api.searchSoundCloud).toHaveBeenCalledOnce()
  })
  it('rejects competing exact results while allowing a unique exact proposal alongside weaker reviews', async () => {
    const { api, source } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate(), candidate({ id: 'review', duration: 186 })], hasMore: true })) })
    expect(await soundCloudSource(track, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.searchSoundCloud).toHaveBeenCalledOnce()
    fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate(), candidate({ id: 'another-exact', duration: 181 })], hasMore: true })) })
    await expect(soundCloudSource(track, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
  })
  it('uses bounded normalized follow-up queries without treating title-only results as performer evidence', async () => {
    let reads = 0
    const { api, source } = fixture({ searchSoundCloud: vi.fn(async () => ++reads === 1 ? { collection: [], hasMore: true } : { collection: [candidate()], hasMore: false }) })
    expect(await soundCloudSource(track, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.searchSoundCloud).toHaveBeenCalledTimes(2)
    const failed = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ artist: 'Unrelated Uploader' })], hasMore: true })) })
    await expect(soundCloudSource(track, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
    expect(failed.api.searchSoundCloud).toHaveBeenCalledTimes(3)
    expect(failed.api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('does not start the managed audio watchdog until metadata selection has finished', async () => {
    const pending = deferred<{ collection: SoundCloudCandidate[]; hasMore: boolean }>(), managed = vi.fn()
    const { api, source } = fixture({ soundCloudStatus: vi.fn(async () => ({ configured: true, proxy: false, managed: true, message: '' })), searchSoundCloud: vi.fn(() => pending.promise) })
    const run = soundCloudSource(track, settings, new AbortController().signal, true, managed)
    await flush(); expect(managed).not.toHaveBeenCalled()
    pending.resolve({ collection: [candidate()], hasMore: true })
    expect(await run).toEqual(source)
    expect(managed).toHaveBeenCalledExactlyOnceWith(true)
    expect(api.bindSoundCloud).toHaveBeenCalledOnce()
  })
  it('enables the same bounded stream watchdog for direct and public SoundCloud routes', async () => {
    const pending = deferred<{ collection: SoundCloudCandidate[]; hasMore: boolean }>(), network = vi.fn()
    const { api } = fixture({ soundCloudStatus: vi.fn(async () => ({ configured: true, proxy: false, managed: false, mode: 'public', message: '' })), searchSoundCloud: vi.fn(() => pending.promise) })
    const run = soundCloudSource(track, settings, new AbortController().signal, true, network)
    await flush(); expect(network).not.toHaveBeenCalled()
    pending.resolve({ collection: [candidate()], hasMore: true })
    await run
    expect(network).toHaveBeenCalledExactlyOnceWith(true)
    expect(api.resolveSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id)
  })
  it('legacy bindings without provenance retain the user-selected recording even after a VK version correction', async () => {
    const { api, source } = fixture({ soundCloudBinding: vi.fn(async () => candidate({ title: 'Song (Acoustic)' })) })
    expect(await soundCloudSource({ ...track, version: 'Live' }, settings, new AbortController().signal)).toEqual(source)
    expect(api.searchSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('an explicit user binding is not replaced by automatic metadata matching', async () => {
    const chosen = { ...candidate({ title: 'Song (Acoustic)' }), selection: 'user' as const }
    const { api, source } = fixture({ soundCloudBinding: vi.fn(async () => chosen) })
    expect(await soundCloudSource({ ...track, version: 'Live' }, settings, new AbortController().signal)).toEqual(source)
    expect(api.resolveSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id)
    expect(api.searchSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('a still-exact automatic binding restores without a redundant provider search', async () => {
    const chosen = { ...candidate(), selection: 'metadata' as const }
    const { api, source } = fixture({ soundCloudBinding: vi.fn(async () => chosen) })
    expect(await soundCloudSource(track, settings, new AbortController().signal)).toEqual(source)
    expect(api.resolveSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id)
    expect(api.searchSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it.each([
    ['version', { version: 'Live' }],
    ['duration', { duration: 240 }],
    ['artist', { artist: 'Different Artist' }],
    ['title', { title: 'Different Song' }],
    ['known explicit edition', { explicit: true }],
    ['ISRC', { isrc: 'USABC2612346' }],
  ])('does not reuse a stale automatic binding after the VK %s changes', async (_, changes) => {
    const chosen = { ...candidate({ isrc: 'USABC2612345' }), selection: 'metadata' as const }
    const { api } = fixture({ soundCloudBinding: vi.fn(async () => chosen), searchSoundCloud: vi.fn(async () => ({ collection: [chosen], hasMore: false })) })
    await expect(soundCloudSource({ ...track, ...changes }, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
    expect(api.resolveSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('a stale automatic binding can be replaced only by a fresh unique strict matching recording', async () => {
    const chosen = { ...candidate(), selection: 'metadata' as const }, fresh = candidate({ id: '124', version: 'Live' })
    const { api, source } = fixture({ soundCloudBinding: vi.fn(async () => chosen), searchSoundCloud: vi.fn(async () => ({ collection: [chosen, fresh], hasMore: false })) })
    expect(await soundCloudSource({ ...track, version: 'Live' }, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, '124', 'metadata')
    expect(api.resolveSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id)
  })
  it('a strict refreshed metadata proposal is usable even when unrelated search pages remain', async () => {
    const chosen = { ...candidate(), selection: 'metadata' as const }
    const { api, source } = fixture({ soundCloudBinding: vi.fn(async () => chosen), searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ id: '124', version: 'Live' })], hasMore: true })) })
    expect(await soundCloudSource({ ...track, version: 'Live' }, settings, new AbortController().signal, true)).toEqual(source)
    expect(api.bindSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id, '124', 'metadata')
    expect(api.searchSoundCloud).toHaveBeenCalledOnce()
  })
  it('an ambiguous refreshed search never falls back to the stale automatically selected edition', async () => {
    const chosen = { ...candidate(), selection: 'metadata' as const }
    const { api } = fixture({ soundCloudBinding: vi.fn(async () => chosen), searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ id: '124', version: 'Live' }), candidate({ id: '125', version: 'Live' })] })) })
    await expect(soundCloudSource({ ...track, version: 'Live' }, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
    expect(api.resolveSoundCloud).not.toHaveBeenCalled(); expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it.each(['user', undefined] as const)('a manual choice made during search wins over an automatic suggestion (%s provenance)', async selection => {
    const pending = deferred<{ collection: SoundCloudCandidate[] }>()
    let selected: (SoundCloudCandidate & { selection?: 'user' | 'metadata' }) | null = null
    const { api } = fixture({
      soundCloudBinding: vi.fn(async () => selected), searchSoundCloud: vi.fn(() => pending.promise),
      resolveSoundCloud: vi.fn(async () => ({ url: 'http://pulse-media.localhost/user-choice/0', title: 'Song (Acoustic)', sourceId: selected?.id || 'not-selected' })),
    })
    const run = soundCloudSource(track, settings, new AbortController().signal, true)
    await flush(); selected = { ...candidate({ id: '124', title: 'Song (Acoustic)' }), selection }
    pending.resolve({ collection: [candidate()] })
    expect((await run)?.sourceId).toBe('124')
    expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).toHaveBeenCalledExactlyOnceWith(track.id)
  })
  it('a native conflict rejecting a late automatic write never starts its stale media', async () => {
    const { api } = fixture({ bindSoundCloud: vi.fn(async () => { throw Error('Источник уже выбран вами. Автоматический подбор отменён.') }) })
    await expect(soundCloudSource(track, settings, new AbortController().signal, true)).rejects.toThrow('Источник уже выбран вами')
    expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('cancellation during the final binding check cannot mutate or resolve after a late reply', async () => {
    const pending = deferred<SoundCloudCandidate | null>(), controller = new AbortController(); let reads = 0
    const { api } = fixture({ soundCloudBinding: vi.fn(() => ++reads === 1 ? Promise.resolve(null) : pending.promise) })
    const run = soundCloudSource(track, settings, controller.signal, true), rejected = expect(run).rejects.toMatchObject({ name: 'AbortError' })
    await flush(); expect(reads).toBe(2); controller.abort(); await rejected; pending.resolve(null); await flush()
    expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it.each([
    ['two uploads', { collection: [candidate(), candidate({ id: '124' })] }],
    ['wrong live version', { collection: [candidate({ title: 'Song (Live)' })] }],
    ['wrong remixer', { collection: [candidate({ version: 'DJ Two Remix' })] }],
    ['only preview', { collection: [candidate({ streamable: false })] }],
    ['unknown duration', { collection: [candidate({ duration: 0 })] }],
    ['contradictory ISRC', { collection: [candidate({ isrc: 'USABC2612346' })] }],
  ])('does not save or resolve %s', async (_, page) => {
    const wanted = { ...track, isrc: 'USABC2612345' }
    const { api } = fixture({ searchSoundCloud: vi.fn(async () => page) })
    await expect(soundCloudSource(wanted, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
    expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('a failed VK track with ambiguous matches asks for explicit source selection', async () => {
    const { api } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate(), candidate({ id: '124' })] })) })
    await expect(soundCloudSource(track, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
    expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('does not substitute a known clean edition for a requested explicit edition', async () => {
    const { api } = fixture({ searchSoundCloud: vi.fn(async () => ({ collection: [candidate({ title: 'Song (Clean)' })] })) })
    await expect(soundCloudSource({ ...track, explicit: true }, settings, new AbortController().signal, true)).rejects.toThrow(/выберите/)
    expect(api.bindSoundCloud).not.toHaveBeenCalled()
  })
  it('cancellation before invocation does not touch provider state', async () => {
    const { api } = fixture(); const c = new AbortController(); c.abort()
    await expect(soundCloudSource(track, settings, c.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(api.soundCloudBinding).not.toHaveBeenCalled()
  })
  it('a late search response after cancellation cannot bind or resolve', async () => {
    const pending = deferred<{ collection: SoundCloudCandidate[] }>()
    const { api } = fixture({ searchSoundCloud: vi.fn(() => pending.promise) }); const c = new AbortController()
    const run = soundCloudSource(track, settings, c.signal, true); const rejected = expect(run).rejects.toMatchObject({ name: 'AbortError' })
    await flush(); c.abort(); pending.resolve({ collection: [candidate()] }); await rejected
    expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('an allocated source arriving after cancellation releases only its exact session', async () => {
    const pending = deferred<{ url: string; title: string; sourceId: string }>()
    const { api } = fixture({ soundCloudBinding: vi.fn(async () => candidate()), resolveSoundCloud: vi.fn(() => pending.promise) }); const c = new AbortController()
    const run = soundCloudSource(track, settings, c.signal); const rejected = expect(run).rejects.toMatchObject({ name: 'AbortError' })
    await flush(); c.abort(); pending.resolve({ url: 'http://pulse-media.localhost/late-session-only/0', title: 'Song', sourceId: '123' }); await rejected
    expect(api.releaseSoundCloud).toHaveBeenCalledExactlyOnceWith('http://pulse-media.localhost/late-session-only/0')
  })
  it('an account-change failure while confirming the selected provider never resolves media', async () => {
    const { api } = fixture({ bindSoundCloud: vi.fn(async () => { throw Error('Сеанс изменился') }) })
    await expect(soundCloudSource(track, settings, new AbortController().signal, true)).rejects.toThrow('Сеанс изменился')
    expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('cancelling a hung metadata lookup rejects promptly rather than waiting for the upstream timeout', async () => {
    fixture({ soundCloudBinding: vi.fn(() => new Promise<SoundCloudCandidate | null>(() => {})) })
    const c = new AbortController(); let settled = false
    const run = soundCloudSource(track, settings, c.signal).then(() => { settled = true }, () => { settled = true })
    await flush(); c.abort(); await vi.advanceTimersByTimeAsync(100)
    expect(settled).toBe(true)
    if (settled) await run
  })
  it('an optional source cannot delay a working VK route beyond six seconds', async () => {
    fixture({ soundCloudBinding: vi.fn(async () => candidate()), soundCloudStatus: vi.fn(() => new Promise<never>(() => {})) })
    const run = soundCloudSource(track, settings, new AbortController().signal)
    const result = expect(run).resolves.toBeNull()
    await vi.advanceTimersByTimeAsync(6001); await result
  })
  it('a forced provider lookup ends after fifteen seconds with an actionable error', async () => {
    fixture({ soundCloudStatus: vi.fn(() => new Promise<never>(() => {})) })
    const run = soundCloudSource(track, settings, new AbortController().signal, true)
    const result = expect(run).rejects.toThrow(/15 секунд/)
    await vi.advanceTimersByTimeAsync(15001); await result
  })
  it('a required search response arriving after the deadline cannot create a saved binding', async () => {
    const pending = deferred<{ collection: SoundCloudCandidate[] }>()
    const { api } = fixture({ searchSoundCloud: vi.fn(() => pending.promise) })
    const run = soundCloudSource(track, settings, new AbortController().signal, true)
    const result = expect(run).rejects.toThrow(/15 секунд/)
    await flush(); await vi.advanceTimersByTimeAsync(15001); await result
    pending.resolve({ collection: [candidate()] }); await flush()
    expect(api.bindSoundCloud).not.toHaveBeenCalled(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
  it('a stream allocated after the deadline is released without affecting the new playback session', async () => {
    const pending = deferred<{ url: string; title: string; sourceId: string }>()
    const { api } = fixture({ soundCloudBinding: vi.fn(async () => candidate()), resolveSoundCloud: vi.fn(() => pending.promise) })
    const run = soundCloudSource(track, settings, new AbortController().signal)
    await flush(); await vi.advanceTimersByTimeAsync(6001); expect(await run).toBeNull()
    pending.resolve({ url: 'http://pulse-media.localhost/expired-attempt-only/0', title: 'Song', sourceId: '123' }); await flush()
    expect(api.releaseSoundCloud).toHaveBeenCalledExactlyOnceWith('http://pulse-media.localhost/expired-attempt-only/0')
  })
  it('cancelling while binding is in flight cannot start a provider stream afterwards', async () => {
    const pending = deferred<void>(); const c = new AbortController()
    const { api } = fixture({ bindSoundCloud: vi.fn(() => pending.promise) })
    const run = soundCloudSource(track, settings, c.signal, true); const rejection = expect(run).rejects.toMatchObject({ name: 'AbortError' })
    await flush(); expect(api.bindSoundCloud).toHaveBeenCalledOnce(); c.abort(); await rejection
    pending.resolve(); await flush(); expect(api.resolveSoundCloud).not.toHaveBeenCalled()
  })
})
