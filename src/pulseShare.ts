import type { Track } from './shared/contracts'

export type ShareChannel = 'vk' | 'soundcloud'

const SOUNDCLOUD_HOSTS = new Set(['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com'])
const VK_HOSTS = new Set(['vk.com', 'www.vk.com', 'm.vk.com', 'vk.ru', 'www.vk.ru', 'm.vk.ru'])
const PRIVATE_QUERY = /^(?:access_token|key|secret_token|sig|signature|token)$/i

function parsePublicHttps(value: string): URL | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null
    if (url.searchParams.size > 0 && [...url.searchParams.keys()].some(key => PRIVATE_QUERY.test(key))) return null
    return url
  } catch {
    return null
  }
}

function cleanPublicUrl(url: URL, host: string): string {
  return `https://${host}${url.pathname.replace(/\/+$/, '')}`
}

function soundCloudShareLink(value: string | undefined): string | null {
  if (!value) return null
  const url = parsePublicHttps(value)
  if (!url || !SOUNDCLOUD_HOSTS.has(url.hostname)) return null
  if (url.hostname === 'on.soundcloud.com') {
    if (!/^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return null
    return cleanPublicUrl(url, 'on.soundcloud.com')
  }
  // A SoundCloud track permalink has an artist and a track slug. User pages,
  // messages and search are not shareable tracks and must never be substituted
  // for one when track metadata is malformed.
  if (!/^\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return null
  return cleanPublicUrl(url, 'soundcloud.com')
}

function vkShareLink(track: Track): string | null {
  if (track.url) {
    const url = parsePublicHttps(track.url)
    if (url && VK_HOSTS.has(url.hostname)
      && (/^\/audio-?\d+_\d+\/?$/.test(url.pathname) || /^\/music\/track\/[A-Za-z0-9_-]+\/?$/.test(url.pathname))) {
      return cleanPublicUrl(url, url.hostname.replace(/^(?:www|m)\./, ''))
    }
  }
  const owner = track.remote?.ownerId === undefined ? '' : String(track.remote.ownerId)
  const audio = track.remote?.audioId === undefined ? '' : String(track.remote.audioId)
  if (!/^-?[1-9]\d{0,18}$/.test(owner) || !/^[1-9]\d{0,18}$/.test(audio)) return null
  return `https://vk.com/audio${owner}_${audio}`
}

/**
 * Returns a public page for a VK/SoundCloud track. The desktop application's
 * window.location.origin is local (tauri.localhost, localhost or 127.0.0.1)
 * and cannot be sent to another computer. Local tracks have no public page.
 */
export function pulseShareLink(track: Track): string | null {
  if (track.source === 'soundcloud') return soundCloudShareLink(track.soundcloud?.permalinkUrl) ?? soundCloudShareLink(track.url)
  if (track.source === 'vk') return vkShareLink(track)
  return null
}

export function pulseShareMessage(track: Track): string {
  const heading = `${track.artist} — ${track.title}`
  const link = pulseShareLink(track)
  if (link) return `Слушай ${track.source === 'vk' ? 'в VK' : 'в SoundCloud'}: ${heading}\n${link}`
  return `Слушай в Pulse: ${heading}\nПубличной ссылки на локальный трек нет.`
}

/** Opens a message composer. The message contains a public track page, never an audio upload. */
export function shareChannelUrl(channel: ShareChannel): string {
  return channel === 'vk'
    ? 'https://vk.com/im'
    : 'https://soundcloud.com/messages'
}

export function sharePlatform(track: Track): string {
  return pulseShareLink(track) ?? ''
}
