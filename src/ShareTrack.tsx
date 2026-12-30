import { useEffect, useRef, useState } from 'react'
import { Check, Copy, MessageCircle, Music2, Send, Share2, X } from 'lucide-react'
import type { Track } from './shared/contracts'
import { pulseShareLink, pulseShareMessage, shareChannelUrl, sharePlatform, type ShareChannel } from './pulseShare'
import { TrackArtwork } from './TrackArtwork'
import { isPulseAndroid, shareTextAndroid } from './androidNative'

const copyText = async (text: string) => {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true } } catch { /* try the legacy clipboard path */ }
  const field = document.createElement('textarea'); field.value = text; field.style.position = 'fixed'; field.style.opacity = '0'; document.body.appendChild(field)
  try { field.select(); return document.execCommand('copy') } catch { return false } finally { field.remove() }
}

const openInComposer = async (url: string) => {
  if (window.desktop?.openExternal) { await window.desktop.openExternal(url); return }
  const popup = window.open(url, '_blank', 'noopener,noreferrer')
  if (!popup) throw Error('blocked')
}

/** A message is prepared and opened on explicit action. Nothing is sent automatically. */
export function ShareTrack({ track, onClose }: { track: Track; onClose: () => void }) {
  const dialog = useRef<HTMLElement>(null), close = useRef<HTMLButtonElement>(null)
  const [copied, setCopied] = useState<'link' | 'message' | ''>(''), [notice, setNotice] = useState('')
  const link = pulseShareLink(track), message = pulseShareMessage(track), external = sharePlatform(track)
  const androidShare = isPulseAndroid() && Boolean(window.PulseAndroid)
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey); close.current?.focus()
    return () => { window.removeEventListener('keydown', onKey); previous?.focus({ preventScroll: true }) }
  }, [onClose])
  const share = async (channel: ShareChannel) => {
    setNotice('')
    const prepared = await copyText(message)
    if (!prepared) { setNotice('Не удалось скопировать сообщение. Выделите текст и скопируйте вручную.'); return }
    try { await openInComposer(shareChannelUrl(channel)); setCopied('message'); setNotice(`Сообщение скопировано. Вставьте его в чат${androidShare ? '' : ' Ctrl+V'} и отправьте.`) }
    catch { setNotice('Не удалось открыть мессенджер. Сообщение можно скопировать.') }
  }
  const note = link
    ? 'Pulse подготовит текст и скопирует его в буфер. Публичная ссылка открывает страницу трека в VK или SoundCloud.'
    : 'У локального трека нет публичной ссылки. Pulse скопирует название и исполнителя без адреса этого компьютера.'
  return <div className="modal-backdrop share-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section ref={dialog} className="modal-card share-card" role="dialog" aria-modal="true" aria-labelledby="share-title">
    <header><div><p className="eyebrow">ПОДЕЛИТЬСЯ</p><h2 id="share-title">Отправьте трек</h2></div><button ref={close} className="icon-button" onClick={onClose} aria-label="Закрыть окно отправки"><X size={18} /></button></header>
    <div className="share-track"><TrackArtwork track={track} className="share-art" /><div><strong>{track.title}</strong><span>{track.artist}</span></div></div>
    <label className="share-message-label" htmlFor="share-message">{link ? 'Сообщение с публичной ссылкой на трек' : 'Сообщение о локальном треке'}</label><textarea id="share-message" readOnly value={message} rows={3} />
    <div className="share-actions">{androidShare && <button type="button" className="share-system" onClick={() => { if (shareTextAndroid(message, `${track.title} — ${track.artist}`)) setNotice('Открыта системная панель отправки. Выберите приложение и получателя.') }}><Share2 size={17} /><span><strong>Поделиться через…</strong><small>VK, мессенджеры, почта и другие приложения</small></span><Send size={15} /></button>}<button type="button" onClick={() => void share('vk')}><MessageCircle size={17} /><span><strong>В VK</strong><small>Подготовить сообщение и открыть диалоги</small></span><Send size={15} /></button><button type="button" onClick={() => void share('soundcloud')}><Music2 size={17} /><span><strong>В SoundCloud</strong><small>Подготовить сообщение и открыть переписку</small></span><Send size={15} /></button></div>
    <div className="share-copy">{link && <button type="button" onClick={async () => { const ok = await copyText(link); setCopied(ok ? 'link' : ''); setNotice('') }}><Copy size={15} />{copied === 'link' ? 'Ссылка скопирована' : 'Скопировать ссылку'}{copied === 'link' && <Check size={15} />}</button>}<button type="button" onClick={async () => { setCopied(await copyText(message) ? 'message' : ''); setNotice('') }}><Copy size={15} />{copied === 'message' ? 'Сообщение скопировано' : 'Скопировать сообщение'}{copied === 'message' && <Check size={15} />}</button>{external && <button type="button" onClick={() => void openInComposer(external).catch(() => setNotice('Не удалось открыть страницу трека.'))}><Music2 size={15} />Открыть оригинал</button>}</div>
    <p className="share-note" role="status">{notice || note}</p>
    <p className="share-privacy">Pulse открывает мессенджер, вставку и отправку выполняете вы. Аккаунт и переписка остаются в сервисе.</p>
  </section></div>
}
