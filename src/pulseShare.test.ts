import { describe, expect, it } from 'vitest'
import type { Track } from './shared/contracts'
import { pulseShareLink, pulseShareMessage, shareChannelUrl, sharePlatform } from './pulseShare'

function track(overrides: Partial<Track>): Track {
  return { id: 'track', title: 'Название', artist: 'Исполнитель', album: '', duration: 120, url: '', source: 'local', addedAt: 1, available: true, ...overrides }
}

describe('pulseShareLink', () => {
  it('builds a public VK audio page from stable remote ids instead of a local or playback URL', () => {
    const value = track({ source: 'vk', url: 'vk-web://-100/42', remote: { ownerId: -100, audioId: 42 } })
    expect(pulseShareLink(value)).toBe('https://vk.com/audio-100_42')
    expect(pulseShareMessage(value)).toBe('Слушай в VK: Исполнитель — Название\nhttps://vk.com/audio-100_42')
  })

  it('normalizes a VK public page and drops tracking parameters', () => {
    const value = track({ source: 'vk', url: 'https://m.vk.ru/audio-100_42?utm_source=share' })
    expect(pulseShareLink(value)).toBe('https://vk.ru/audio-100_42')
  })

  it('uses a clean SoundCloud track permalink and removes tracking parameters', () => {
    const value = track({
      source: 'soundcloud', url: 'https://soundcloud.com/fixture/other',
      soundcloud: { id: '42', streamable: true, permalinkUrl: 'https://m.soundcloud.com/fixture/song?utm_source=pulse#player' },
    })
    expect(pulseShareLink(value)).toBe('https://soundcloud.com/fixture/song')
    expect(sharePlatform(value)).toBe('https://soundcloud.com/fixture/song')
    expect(pulseShareMessage(value)).toBe('Слушай в SoundCloud: Исполнитель — Название\nhttps://soundcloud.com/fixture/song')
  })

  it('falls back to the sanitized SoundCloud track URL when the permalink field is absent', () => {
    const value = track({ source: 'soundcloud', url: 'https://www.soundcloud.com/fixture/song/?utm_medium=api' })
    expect(pulseShareLink(value)).toBe('https://soundcloud.com/fixture/song')
  })

  it('does not share local files or invent a link for them', () => {
    for (const url of ['', 'C:\\Music\\song.mp3', 'http://asset.localhost/song.mp3', 'http://127.0.0.1:5173/?track=x']) {
      const value = track({ source: 'local', url })
      expect(pulseShareLink(value)).toBeNull()
      expect(sharePlatform(value)).toBe('')
      expect(pulseShareMessage(value)).toBe('Слушай в Pulse: Исполнитель — Название\nПубличной ссылки на локальный трек нет.')
      expect(pulseShareMessage(value)).not.toMatch(/https?:\/\/|localhost|127\.0\.0\.1/i)
    }
  })

  it('rejects private capabilities, local hosts, non-track pages and non-HTTPS URLs', () => {
    const cases: Track[] = [
      track({ source: 'soundcloud', url: 'https://soundcloud.com/fixture/song?secret_token=PRIVATE' }),
      track({ source: 'soundcloud', url: 'https://soundcloud.com/fixture/song?token=PRIVATE', soundcloud: { id: '42', streamable: true, permalinkUrl: 'https://soundcloud.com/fixture/song?access_token=PRIVATE' } }),
      track({ source: 'soundcloud', url: 'http://soundcloud.com/fixture/song' }),
      track({ source: 'soundcloud', url: 'https://soundcloud.com.evil.test/fixture/song' }),
      track({ source: 'soundcloud', url: 'https://127.0.0.1/fixture/song' }),
      track({ source: 'soundcloud', url: 'https://soundcloud.com/messages' }),
      track({ source: 'soundcloud', url: 'https://user:pass@soundcloud.com/fixture/song' }),
      track({ source: 'vk', url: 'https://vk.com/audio?access_token=PRIVATE' }),
      track({ source: 'vk', url: 'http://vk.com/audio1_2' }),
      track({ source: 'vk', url: 'https://vk.com.evil.test/audio1_2' }),
      track({ source: 'vk', url: 'http://localhost/audio1_2' }),
      track({ source: 'vk', url: 'vk-audio://1/2', remote: { ownerId: 0, audioId: 2 } }),
      track({ source: 'vk', url: 'vk-audio://1/2', remote: { ownerId: 1, audioId: 0 } }),
    ]
    for (const value of cases) expect(pulseShareLink(value)).toBeNull()
  })

  it('opens the same trusted message destinations on every platform', () => {
    expect(shareChannelUrl('vk')).toBe('https://vk.com/im')
    expect(shareChannelUrl('soundcloud')).toBe('https://soundcloud.com/messages')
  })
})
