import { useEffect, useState } from 'react'
import { Check, Cloud, Copy, ExternalLink, LogIn, LoaderCircle } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { ServiceImportStatus } from './shared/serviceImports'

/** Address SoundCloud must have registered for the loopback OAuth callback. */
const DEFAULT_REDIRECT = 'http://127.0.0.1:43824/soundcloud/pulse-library'

async function copyText(value: string) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return true }
  } catch { /* fall back to the selection-based copy below */ }
  const field = document.createElement('textarea')
  field.value = value
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.appendChild(field)
  field.select()
  const copied = document.execCommand('copy')
  field.remove()
  return copied
}

/** A single account connection for Search, Sources and Import. */
export function SoundCloudAccount() {
  const [status, setStatus] = useState<ServiceImportStatus['soundcloud'] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const refresh = async () => { const next = await window.desktop?.serviceImportStatus?.(); if (next) setStatus(next.soundcloud) }
  useEffect(() => { void refresh().catch(() => {}) }, [])
  const run = async (login: boolean) => {
    if (busy) return
    setBusy(true); setError('')
    try {
      if (login) await window.desktop?.connectServiceImport?.({ service: 'soundcloud' })
      else await window.desktop?.disconnectServiceImport?.('soundcloud')
      await refresh()
    } catch (e) {
      setError(typeof e === 'string' ? e : 'Вход не завершён. Проверьте доступ к SoundCloud и повторите попытку.')
    } finally { setBusy(false) }
  }
  const redirect = status?.redirectUri || DEFAULT_REDIRECT
  const copyRedirect = async () => { if (await copyText(redirect)) { setCopied(true); window.setTimeout(() => setCopied(false), 2200) } }
  const showSetup = !status?.connected && !busy && status?.configured !== false
  return <div className="sc-owner">
    <div>
      <span className="sc-owner-mark"><Cloud size={18} /></span>
      <div>
        <strong>{status?.connected ? 'Ваш SoundCloud подключён' : 'Личная музыка SoundCloud'}</strong>
        <p>{error || status?.message || 'Войдите, чтобы загрузить лайки, загруженные треки, альбомы и плейлисты.'}</p>
        {showSetup && <div className="sc-owner-setup">
          <span>Redirect URI для входа в настройках приложения SoundCloud</span>
          <div className="sc-owner-uri">
            <code>{redirect}</code>
            <button type="button" className="sc-owner-copy" onClick={() => void copyRedirect()}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Скопировано' : 'Скопировать'}</button>
          </div>
          <button type="button" className="sc-text-button" onClick={() => void window.desktop?.openExternal?.('https://soundcloud.com/you/apps')}><ExternalLink size={12} />Открыть приложения SoundCloud</button>
        </div>}
      </div>
    </div>
    {status?.connected
      ? <><button type="button" className="primary-button" onClick={() => window.dispatchEvent(new CustomEvent('pulse-open-service-import', { detail: 'soundcloud' }))}>Получить коллекцию</button><button type="button" className="sc-owner-logout" disabled={busy} onClick={() => void run(false)}>Выйти</button></>
      : <><button type="button" className="primary-button" disabled={busy || status?.configured === false} onClick={() => void run(true)}>{busy ? <LoaderCircle className="spin" size={15} /> : <LogIn size={15} />}{busy ? 'Ожидаем разрешение' : 'Войти через SoundCloud'}</button>{busy && <button type="button" className="sc-owner-logout" onClick={() => void window.desktop?.cancelServiceImport?.()}>Отменить</button>}</>}
  </div>
}
/** App uses the native window size; the preview gets a portal with same interaction. */
export function SoundCloudAccountShortcut() {
  const [open, setOpen] = useState(false)
  useEffect(() => { const on = () => setOpen(true); window.addEventListener('pulse-connect-soundcloud', on); return () => window.removeEventListener('pulse-connect-soundcloud', on) }, [])
  return open ? createPortal(<div className="sc-owner-overlay" role="dialog" aria-modal="true" aria-label="Вход SoundCloud" onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}><div className="sc-owner-dialog"><h2>Личная музыка SoundCloud</h2><SoundCloudAccount /><button type="button" className="secondary-button" onClick={() => setOpen(false)}>Закрыть</button></div></div>, document.body) : null
}

