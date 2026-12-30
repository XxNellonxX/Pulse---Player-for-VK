import { describe, expect, it } from 'vitest'
import { canonicalSoundCloudTrackId } from './soundcloudTrackId'

describe('canonicalSoundCloudTrackId', () => {
  it('normalizes every supported SoundCloud identifier form', () => {
    expect(canonicalSoundCloudTrackId('sc-41')).toBe('sc-41')
    expect(canonicalSoundCloudTrackId('sc:41')).toBe('sc-41')
    expect(canonicalSoundCloudTrackId('41')).toBe('sc-41')
    expect(canonicalSoundCloudTrackId(41)).toBe('sc-41')
    expect(canonicalSoundCloudTrackId('  sc:410  ')).toBe('sc-410')
  })

  it('rejects malformed and unsafe identifiers before crossing IPC', () => {
    for (const value of ['', '0', 'sc-0', 'sc-042', 'vk-41', 'sc-41/extra', '../41', null, undefined]) {
      expect(canonicalSoundCloudTrackId(value)).toBeNull()
    }
  })
})
