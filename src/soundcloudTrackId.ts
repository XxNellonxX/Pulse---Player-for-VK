const SOUND_CLOUD_RECORDING_ID = /^(?:sc[:-])?([1-9][0-9]{0,19})$/

/**
 * Convert the renderer and legacy preview identifiers to the canonical native
 * form registered by Rust. The native save command accepts both sc-<id> and
 * legacy sc:<id>, so one canonical form keeps duplicate protection predictable.
 */
export function canonicalSoundCloudTrackId(value: string | number | null | undefined): string | null {
  const match = SOUND_CLOUD_RECORDING_ID.exec(String(value ?? '').trim())
  return match ? `sc-${match[1]}` : null
}
