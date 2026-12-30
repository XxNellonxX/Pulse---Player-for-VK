import { useEffect, useState } from 'react'
import { ArrowDownToLine, Disc3, LogIn, LoaderCircle } from 'lucide-react'
import type { ServiceImportStatus } from './shared/serviceImports'

/** Yandex Music collection transfer: official sign-in window, then collection import. */
export function YandexMusicSource() {
  const [status, setStatus] = useState<ServiceImportStatus['yandex'] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = async () => { const next = await window.desktop?.serviceImportStatus?.(); if (next) setStatus(next.yandex) }
  useEffect(() => { void refresh().catch(() => {}) }, [])
  const run = async (login: boolean) => {
    if (busy) return
    setBusy(true); setError('')
    try {
      if (login) await window.desktop?.connectServiceImport?.({ service: 'yandex' })
      else await window.desktop?.disconnectServiceImport?.('yandex')
      await refresh()
    } catch (cause) {
      setError(typeof cause === 'string' ? cause : 'Вход в Яндекс Музыку не завершён. Проверьте подключение и повторите попытку.')
    } finally { setBusy(false) }
  }
  const openCollection = () => window.dispatchEvent(new CustomEvent('pulse-open-service-import', { detail: 'yandex' }))
  const connected = status?.connected === true
  return <section className="settings-section yandex-source" aria-label="Яндекс Музыка">
    <div className="settings-section-heading"><h2>Яндекс Музыка</h2><p>Войдите, чтобы переносить «Мне нравится» и плейлисты, искать треки и слушать их прямо в Pulse. Полная версия зависит от доступа аккаунта, без него играет 30-секундный фрагмент. Публичный плейлист по ссылке и CSV / JSON работают без входа.</p></div>
    <div className="sc-owner">
      <div>
        <span className="sc-owner-mark"><Disc3 size={18} /></span>
        <div>
          <strong>{connected ? 'Ваша Яндекс Музыка подключена' : 'Личная музыка Яндекс Музыки'}</strong>
          <p>{error || status?.message || 'Войдите в Яндекс Музыку в официальном окне, чтобы получить любимые треки и плейлисты.'}</p>
        </div>
      </div>
      {connected
        ? <><button type="button" className="primary-button" onClick={openCollection}><ArrowDownToLine size={15} /> Получить коллекцию</button><button type="button" className="sc-owner-logout" disabled={busy} onClick={() => void run(false)}>Выйти</button></>
        : <button type="button" className="primary-button" disabled={busy || status?.configured === false} onClick={() => void run(true)}>{busy ? <LoaderCircle className="spin" size={15} /> : <LogIn size={15} />}{busy ? 'Ожидаем вход' : 'Войти в Яндекс Музыку'}</button>}
    </div>
  </section>
}
