import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { SoundCloudAccount } from './SoundCloudAccount'
import { Check, ClipboardPaste, Cloud, ExternalLink, FileKey2, KeyRound, Link2, LoaderCircle, Search, ShieldCheck, Unlink } from 'lucide-react'
import type { AppSettings, SoundCloudStatus, Track } from './shared/contracts'
import { rankSoundCloudCandidates, recordingCensorship, type RankedSourceCandidate, type SoundCloudCandidate, type SoundCloudBinding } from './shared/sourceMatching'
import './SoundCloudSources.css'

type SettingsProps = { settings?: Pick<AppSettings, 'preferSoundCloud'>; onChange?: (patch: Partial<AppSettings>) => void };
const failure = (error: unknown) => {
  // Tauri rejects invoke promises with the native command's public string.
  const message = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
  return message.trim().slice(0, 600) || 'Не удалось выполнить запрос. Попробуйте ещё раз.';
};
const time = (seconds: number) => Number.isFinite(seconds) && seconds > 0 ? `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}` : 'Длительность неизвестна';
const openLink = (value?: string) => {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com', 'developers.soundcloud.com'].includes(url.hostname) && !url.username && !url.password) void window.desktop?.openExternal(url.href)?.catch(() => {});
  } catch { /* Optional provider link is not a source identity. */ }
};

const requestSoundCloudSearch = () => {
  window.dispatchEvent(new CustomEvent('pulse-search-source', { detail: 'soundcloud' }));
};

function SoundCloudApiGuide({ showButton = true }: { showButton?: boolean }) {
  return <aside className="sc-api-guide"><strong>Если у вас обычный аккаунт SoundCloud</strong><p>Для регистрации нового API-приложения SoundCloud сейчас требует Artist Pro. После создания приложения скопируйте Client ID и Client Secret из кабинета. Вход в обычный аккаунт сам по себе эти ключи не выдаёт.</p>{showButton && <button type="button" className="sc-text-button" onClick={() => openLink('https://soundcloud.com/you/apps')}>Открыть кабинет приложений <ExternalLink size={12} /></button>}<p>Существующие ключи можно импортировать сразу. При этом платная подписка не гарантирует доступ ко всем трекам: права, регион и возможность полного воспроизведения определяет SoundCloud.</p></aside>;
}

function SoundCloudSettingsPanel({ settings, onChange, showSearchEntry }: SettingsProps & { showSearchEntry?: boolean }) {
  const [status, setStatus] = useState<SoundCloudStatus | null>(null);
  const [clientId, setClientId] = useState(''), [clientSecret, setClientSecret] = useState(''), [proxy, setProxy] = useState('');
  const [operation, setOperation] = useState<'load' | 'save' | 'import' | 'check' | null>('load');
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [verified, setVerified] = useState(false), [editProxy, setEditProxy] = useState(false);
  const [advanced, setAdvanced] = useState(false)
  const alive = useRef(true), generation = useRef(0), activeOperation = useRef<string | null>('load');
  const clientIdRef = useRef<HTMLInputElement>(null), clientSecretRef = useRef<HTMLInputElement>(null);
  const busy = operation !== null;
  useEffect(() => {
    alive.current = true;
    const run = ++generation.current;
    activeOperation.current = 'load'; setOperation('load');
    if (window.desktop?.soundCloudStatus) void window.desktop.soundCloudStatus().then(value => { if (alive.current && run === generation.current) setStatus(value); }, cause => { if (alive.current && run === generation.current) setError(failure(cause)); }).finally(() => { if (alive.current && run === generation.current) { activeOperation.current = null; setOperation(null); } });
    else { setError('Подключение SoundCloud доступно в настольном Pulse.'); activeOperation.current = null; setOperation(null); }
    return () => { alive.current = false; generation.current++; };
  }, []);
  const beginOperation = (next: 'save' | 'import' | 'check') => {
    if (activeOperation.current) return null;
    activeOperation.current = next; setOperation(next); setError(''); setMessage('');
    return ++generation.current;
  };
  const endOperation = (run: number) => { if (alive.current && run === generation.current) { activeOperation.current = null; setOperation(null); } };
  const clearInputs = () => { setClientId(''); setClientSecret(''); setProxy(''); setEditProxy(false); };
  const editConnection = () => {
    setMessage(''); setVerified(false);
    if (verified) setStatus(previous => previous ? { ...previous, message: 'Сохраните изменения и проверьте доступ к API заново.' } : previous);
  };
  const pasteField = async (field: 'id' | 'secret') => {
    if (busy) return;
    const target = field === 'id' ? clientIdRef.current : clientSecretRef.current;
    setError('');
    try {
      if (!navigator.clipboard?.readText) throw new Error('clipboard unavailable');
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) { target?.focus(); setError('Буфер обмена пуст. Скопируйте Client ID или Client Secret в кабинете SoundCloud и повторите.'); return; }
      if (field === 'id') setClientId(text); else setClientSecret(text);
      editConnection(); setMessage('Вставлено из буфера обмена.');
    } catch {
      target?.focus(); target?.select();
      setError('Не удалось прочитать буфер обмена. Поле выделено — нажмите Ctrl+V или выберите «Вставить» в меню поля.');
    }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const desktop = window.desktop;
    if (activeOperation.current || !desktop?.configureSoundCloud) return;
    if (Boolean(clientId.trim()) !== Boolean(clientSecret.trim())) { setError('Введите Client ID и Client Secret вместе.'); return; }
    if ((!status?.configured || status.mode === 'public') && (!clientId.trim() || !clientSecret.trim())) { setError('Для официального подключения нужны Client ID и Client Secret приложения SoundCloud. Публичный резерв уже работает без них.'); return; }
    const run = beginOperation('save');
    if (run === null) return;
    try {
      await desktop.configureSoundCloud({ clientId: clientId.trim(), clientSecret: clientSecret.trim(), ...(editProxy || !status?.configured ? { proxy: proxy.trim() } : {}) });
      if (!alive.current || run !== generation.current) return;
      // Secrets are never read back into the renderer or persisted in browser storage.
      clearInputs(); setVerified(false); setMessage('Ключи сохранены. Проверяем доступ…');
      setStatus({ configured: true, proxy: editProxy || !status?.configured ? Boolean(proxy.trim()) : status.proxy, managed: status?.managed, mode: status?.mode === 'direct' ? 'direct' : 'public', message: 'Ключи сохранены. Проверяем доступ к API…' });
      const next = await desktop.soundCloudStatus?.();
      if (alive.current && run === generation.current && next) setStatus(next);
      if (desktop.checkSoundCloudConnection) {
        try {
          const checked = await desktop.checkSoundCloudConnection();
          if (alive.current && run === generation.current) { setStatus(checked); setVerified(checked.configured); setMessage(checked.message); }
        } catch (cause) {
          if (alive.current && run === generation.current) { setMessage('Ключи сохранены.'); setError(failure(cause)); }
        }
      } else setMessage('Настройки сохранены.');
    } catch (cause) { if (alive.current && run === generation.current) setError(failure(cause)); }
    finally { endOperation(run); }
  };
  const importCredentials = async () => {
    const desktop = window.desktop, api = desktop?.importSoundCloudCredentials;
    if (!api) return;
    const run = beginOperation('import');
    if (run === null) return;
    try {
      // The native dialog reads the file; the renderer receives status only.
      const next = await api();
      if (!alive.current || run !== generation.current || !next) return;
      clearInputs(); setStatus(next); setVerified(false); setMessage('Файл ключей импортирован. Проверяем доступ…');
      if (desktop?.checkSoundCloudConnection) {
        try {
          const checked = await desktop.checkSoundCloudConnection();
          if (alive.current && run === generation.current) { setStatus(checked); setVerified(checked.configured); setMessage(checked.message); }
        } catch (cause) {
          if (alive.current && run === generation.current) { setMessage('Файл ключей импортирован и сохранён.'); setError(failure(cause)); }
        }
      }
    } catch (cause) { if (alive.current && run === generation.current) setError(failure(cause)); }
    finally { endOperation(run); }
  };
  const checkConnection = async () => {
    const api = window.desktop?.checkSoundCloudConnection;
    if (!api) return;
    const run = beginOperation('check');
    if (run === null) return;
    setVerified(false);
    try {
      const next = await api();
      if (!alive.current || run !== generation.current) return;
      setStatus(next); setVerified(next.configured); setMessage(next.message);
    } catch (cause) {
      if (alive.current && run === generation.current) {
        setError(failure(cause));
        setStatus(previous => previous ? { ...previous, message: previous.managed ? 'Сервис SoundCloud сейчас недоступен. Попробуйте позже.' : previous.mode === 'public' ? 'Публичный резерв SoundCloud сейчас не ответил. Проверьте соединение и повторите попытку.' : 'Доступ к API не подтверждён. Проверьте ключи и подключение.' } : previous);
      }
    }
    finally { endOperation(run); }
  };
  const loading = operation === 'load' || (!status && !error && operation !== null)
  const heading = verified ? 'Доступ к SoundCloud проверен' : status?.managed ? 'SoundCloud через Pulse' : status?.mode === 'public' ? 'Публичный резерв SoundCloud' : status?.configured ? 'Ключи сохранены' : loading ? 'Проверяем подключение' : status ? 'Подключение недоступно' : error ? 'SoundCloud недоступен' : 'Подключение SoundCloud'
  const summary = status?.message || (status?.mode === 'public' ? 'Публичный резерв SoundCloud доступен без ключей.' : status?.configured === false ? 'Официальный API не настроен. Добавьте ключи приложения SoundCloud или используйте публичный резерв.' : loading ? 'Проверяем параметры подключения.' : !status && error ? 'Не удалось получить состояние подключения. Подробности ниже.' : 'Pulse использует официальный API SoundCloud.')
  const showApiSetup = Boolean(status && !status.managed && (status.mode === 'public' || status.configured === false))
  const showProxy = !showApiSetup || status?.configured === false
  const apiConfigForm = status && !status.managed ? <form className="sc-config-form" data-native-menu onSubmit={event => void save(event)}>
    {!showApiSetup && <div className="sc-form-intro"><strong>{status?.configured ? 'Обновить ключи SoundCloud' : 'Ключи приложения SoundCloud'}</strong><p>{status?.configured ? 'Чтобы сохранить прежние ключи, оставьте оба поля пустыми.' : 'Client ID и Client Secret выдаёт SoundCloud для зарегистрированного приложения. Пароль от аккаунта сюда не нужен.'}</p><button type="button" className="sc-text-button" onClick={() => openLink('https://developers.soundcloud.com/docs/api/guide')}>Документация SoundCloud <ExternalLink size={12} /></button></div>}
    <div className="sc-credential-fields">
      <label>Client ID<span className="sc-input-row"><input ref={clientIdRef} type="password" autoComplete="off" spellCheck={false} value={clientId} onChange={event => { setClientId(event.target.value); editConnection(); }} placeholder={status?.mode === 'public' ? 'Вставьте Client ID' : status?.configured ? 'Оставить прежний' : 'Client ID приложения'} disabled={busy} /><button type="button" className="sc-paste-button" disabled={busy} onClick={() => void pasteField('id')} aria-label="Вставить Client ID из буфера обмена"><ClipboardPaste size={13} /> Вставить</button></span></label>
      <label>Client Secret<span className="sc-input-row"><input ref={clientSecretRef} type="password" autoComplete="new-password" spellCheck={false} value={clientSecret} onChange={event => { setClientSecret(event.target.value); editConnection(); }} placeholder={status?.mode === 'public' ? 'Вставьте Client Secret' : status?.configured ? 'Оставить прежний' : 'Client Secret приложения'} disabled={busy} /><button type="button" className="sc-paste-button" disabled={busy} onClick={() => void pasteField('secret')} aria-label="Вставить Client Secret из буфера обмена"><ClipboardPaste size={13} /> Вставить</button></span></label>
    </div>
    {showProxy && (status?.configured && !editProxy ? <div className="sc-proxy-summary"><span>{status.proxy ? 'Прокси сохранён. Адрес и пароль скрыты.' : 'SoundCloud подключается напрямую.'}</span><button type="button" className="sc-text-button" onClick={() => { setEditProxy(true); editConnection(); }} disabled={busy}>Изменить маршрут</button></div> : <label className="sc-proxy-field">Прокси для SoundCloud<input type="password" aria-label="Прокси для SoundCloud" autoComplete="off" spellCheck={false} value={proxy} onChange={event => { setProxy(event.target.value); editConnection(); }} placeholder="http://логин:пароль@сервер:порт" disabled={busy} /><small>Пустое поле — прямое соединение. Этот маршрут применяется только к SoundCloud. VK подключается напрямую.</small></label>)}
    <p className="sc-private-note"><ShieldCheck size={14} /> Ключи хранятся в защищённом хранилище системы. Проверка подтверждает доступ к API и поиску; полное воспроизведение зависит от прав автора.</p>
    {error && <p className="sc-message is-error" role="alert">{error}</p>}{message && <p className="sc-message" role="status"><Check size={14} />{message}</p>}
    <div className="sc-form-actions">{!showApiSetup && status?.configured && <button type="button" className="secondary-button" disabled={busy || !!clientId || !!clientSecret || editProxy || !window.desktop?.checkSoundCloudConnection} title={clientId || clientSecret || editProxy ? 'Сначала сохраните изменения подключения' : 'Проверить сохранённые ключи и публичный поиск SoundCloud'} onClick={() => void checkConnection()}>{operation === 'check' ? <LoaderCircle size={15} className="spin" /> : <ShieldCheck size={15} />}{operation === 'check' ? 'Проверяем доступ' : 'Проверить доступ'}</button>}<button type="submit" className="primary-button" disabled={busy || !window.desktop?.configureSoundCloud}>{operation === 'save' ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}{operation === 'save' ? (showApiSetup ? 'Сохраняем и проверяем' : 'Сохраняем') : (showApiSetup ? 'Сохранить и проверить' : 'Сохранить подключение')}</button></div>
    <div className="sc-file-import"><div><strong>Ключи уже в JSON-файле?</strong><p>Файл с полями <code>clientId</code> и <code>clientSecret</code> можно импортировать — Pulse прочитает его и сразу проверит доступ.</p></div><button type="button" className="secondary-button" onClick={() => void importCredentials()} disabled={busy || !window.desktop?.importSoundCloudCredentials}>{operation === 'import' ? <LoaderCircle size={15} className="spin" /> : <FileKey2 size={15} />}{operation === 'import' ? 'Выбираем файл' : 'Импортировать JSON'}</button></div>
  </form> : null
  return <section className="settings-section sc-settings" aria-label="SoundCloud">
    <div className="settings-section-heading"><h2>SoundCloud</h2><p>Поиск и воспроизведение треков SoundCloud.</p></div>
    <div className={`sc-connection ${verified ? 'is-ready' : ''}`} data-native-menu><span className="sc-service-icon"><Cloud size={23} /></span><div><strong>{heading}</strong><p>{summary}</p>{status && <span className="sc-route">{status.managed ? 'Подключение настроено в Pulse. VK работает напрямую.' : status.mode === 'public' ? 'Публичный поиск работает без ключей' : status.proxy ? 'Официальный API через прокси' : 'Официальный API напрямую'}</span>}</div>{verified && <ShieldCheck size={18} />}</div>
    {showSearchEntry && <div className="sc-search-entry"><div><strong>Искать треки SoundCloud</strong><p>Ищите по всей музыке SoundCloud по исполнителю и названию, не только среди своих треков.</p></div><button type="button" className="primary-button" onClick={requestSoundCloudSearch}><Search size={15} /> Искать в SoundCloud</button></div>}
    <SoundCloudAccount/>
    {showApiSetup && <section className="sc-connect-card" aria-label="Подключение по Client ID SoundCloud">
      <div className="sc-connect-head"><span className="sc-service-icon"><KeyRound size={22} /></span><div><strong>Client ID и Client Secret за пару кликов</strong><p>Публичный поиск SoundCloud уже работает. Официальный API с вашими ключами подключается здесь: откройте кабинет, скопируйте ключи, вставьте и проверьте.</p></div></div>
      <ol className="sc-connect-steps">
        <li className="sc-connect-step"><span className="sc-step-number">1</span><div><strong>Откройте приложения SoundCloud</strong><p>Кнопка сразу ведёт на страницу, где создаётся приложение и показываются Client ID и Client Secret.</p><div className="sc-connect-actions"><button type="button" className="primary-button sc-open-apps" onClick={() => openLink('https://soundcloud.com/you/apps')}><ExternalLink size={14} /> Открыть Client ID и Client Secret</button></div></div></li>
        <li className="sc-connect-step"><span className="sc-step-number">2</span><div><strong>Скопируйте оба ключа</strong><p>В кабинете нажмите кнопку копирования рядом с Client ID и Client Secret. Для нового приложения SoundCloud может потребовать Artist Pro. Redirect URI для входа показан в блоке «Личная музыка SoundCloud» выше.</p></div></li>
        <li className="sc-connect-step"><span className="sc-step-number">3</span><div><strong>Вставьте и проверьте</strong><p>Кнопка «Вставить» рядом с полем заполнит его из буфера обмена. Затем одно нажатие «Сохранить и проверить».</p></div></li>
      </ol>
      {apiConfigForm}
      <SoundCloudApiGuide showButton={false} />
    </section>}
    <details className="sc-advanced" open={advanced} onToggle={event => setAdvanced(event.currentTarget.open)}><summary>Резерв и дополнительные настройки SoundCloud</summary>
    <div className="sc-advanced-body">
    <p className="sc-private-note">Для входа и личной коллекции используется SoundCloud. Ключи поискового API хранятся отдельно от разрешения на чтение аккаунта.</p>
    {settings && onChange && <div className="sc-preferences"><label className="sc-preference"><span><strong>Использовать SoundCloud как резерв</strong><small>VK пробуется первым. При недоступности или ошибке трека Pulse переходит к SoundCloud. При неоднозначном совпадении можно выбрать версию вручную.</small></span><input type="checkbox" checked={settings.preferSoundCloud} onChange={event => onChange({ preferSoundCloud: event.target.checked })} /></label></div>}
    {status?.managed && <div className="sc-managed-connection"><p className="sc-private-note">Отдельные ключи и настройка сети не нужны. Доступность полной записи зависит от SoundCloud.</p>{error && <p className="sc-message is-error" role="alert">{error}</p>}{message && <p className="sc-message" role="status">{message}</p>}<button type="button" className="secondary-button" disabled={busy || !window.desktop?.checkSoundCloudConnection} onClick={() => void checkConnection()}>{operation === 'check' ? <LoaderCircle size={15} className="spin" /> : <ShieldCheck size={15} />}{operation === 'check' ? 'Проверяем доступ' : 'Проверить доступ'}</button></div>}
    {!status && error && <p className="sc-message is-error" role="alert">{error}</p>}
    {!showApiSetup && apiConfigForm}
    </div></details>
  </section>;
}

export function SoundCloudSettings(props: SettingsProps) { return <SoundCloudSettingsPanel {...props} showSearchEntry/> }
export function SoundCloudSourceView(props: SettingsProps) {
  return <section className="settings-section sc-sources-view" aria-label="Источники музыки"><div className="settings-section-heading"><h2>Источники музыки</h2><p>VK и SoundCloud подключаются отдельно. Ваша музыка VK продолжает работать, если каталог SoundCloud недоступен.</p></div><SoundCloudAccount/><div className="sc-search-entry"><div><strong>Искать треки SoundCloud</strong><p>Ищите по всей музыке SoundCloud по исполнителю и названию, не только среди своих треков.</p></div><button type="button" className="primary-button" onClick={requestSoundCloudSearch}><Search size={15} /> Искать в SoundCloud</button></div><div className="sc-source-notes"><p><strong>VK</strong> поиск, карточки артистов и музыка профиля зависят от доступа к VK. Изменения выбранных треков не отменяют запуск уже открытого плейлиста.</p><p><strong>SoundCloud</strong> полная версия зависит от разрешения автора и состояния потоков сервиса. Найденный в каталоге трек сначала можно послушать, сохранив его в свою музыку.</p><p>Доступ через сеть использует системные настройки и встроенное подключение Pulse. Сервер Pulse не требуется для поиска и личного импорта.</p></div></section>
}

const matchLabel = (item: RankedSourceCandidate) => item.quality === 'exact' ? 'Совпадают данные' : item.quality === 'review' ? 'Нужно проверить версию' : 'Другая запись';
const editionLabel = (candidate: SoundCloudCandidate) => {
  const edition = recordingCensorship(candidate);
  return edition === 'explicit' ? 'Explicit' : edition === 'clean' ? 'Clean' : 'Версия без пометки';
};
const matchWarnings = (item: RankedSourceCandidate) => {
  const labels: Partial<Record<RankedSourceCandidate['reasons'][number], string>> = {
    artist: 'Исполнитель отличается от данных VK.', title: 'Название отличается от данных VK.',
    version: 'Обозначение версии отличается: это может быть другой ремикс, live или edit.',
    duration: 'Длительность отличается от записи VK.', 'duration-unknown': 'Не хватает данных о длительности.',
    censorship: 'Пометки Explicit и Clean не совпадают.', 'censorship-unknown': 'Пометка Explicit или Clean не подтверждена.',
    isrc: 'Идентификатор записи ISRC отличается.', 'metadata-conflict': 'В данных источника есть противоречие.',
  };
  return item.reasons.flatMap(reason => labels[reason] ? [labels[reason]!] : []).join(' ');
};
type TrackSourceProps = { track: Track; onChanged?: () => void };

export function SoundCloudTrackSource({ track, onChanged }: TrackSourceProps) {
  const [binding, setBinding] = useState<SoundCloudBinding | null>(null), [configured, setConfigured] = useState<boolean | null>(null);
  const [artist, setArtist] = useState(track.artist), [title, setTitle] = useState(track.title), [version, setVersion] = useState(track.version || '');
  const [candidates, setCandidates] = useState<SoundCloudCandidate[]>([]), [searched, setSearched] = useState(false), [busy, setBusy] = useState<'load' | 'search' | 'resolve' | 'bind' | null>('load');
  const [mode, setMode] = useState<'search' | 'url'>('search'), [sourceUrl, setSourceUrl] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null), [error, setError] = useState(''), [message, setMessage] = useState('');
  const generation = useRef(0), alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const run = ++generation.current;
    setBinding(null); setConfigured(null); setCandidates([]); setSearched(false); setPendingId(null); setError(''); setMessage(''); setBusy('load');
    setArtist(track.artist); setTitle(track.title); setVersion(track.version || '');
    setMode('search'); setSourceUrl('');
    Promise.all([window.desktop?.soundCloudBinding?.(track.id) ?? null, window.desktop?.soundCloudStatus?.() ?? null]).then(([source, status]) => {
      if (alive.current && run === generation.current) { setBinding(source); setConfigured(status?.configured ?? false); }
    }, cause => { if (alive.current && run === generation.current) setError(failure(cause)); }).finally(() => { if (alive.current && run === generation.current) setBusy(null); });
    return () => { alive.current = false; generation.current++; };
  }, [track.id, track.artist, track.title, track.version]);
  const ranking = useMemo(() => rankSoundCloudCandidates(track, candidates, { preferExplicit: false, ...(binding && binding.selection !== 'metadata' ? { confirmed: { trackId: track.id, sourceId: binding.id } } : {}) }), [track, candidates, binding]);
  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !window.desktop?.searchSoundCloud) return;
    const query = [artist.trim(), title.trim(), version.trim()].filter(Boolean).join(' ');
    if (!artist.trim() || !title.trim()) { setError('Укажите исполнителя и название, чтобы искать нужную запись.'); return; }
    const run = ++generation.current;
    setBusy('search'); setError(''); setMessage(''); setPendingId(null); setCandidates([]); setSearched(false);
    try {
      const response = await window.desktop.searchSoundCloud(query);
      if (alive.current && run === generation.current) { setCandidates(response.collection); setSearched(true); }
    } catch (cause) { if (alive.current && run === generation.current) setError(failure(cause)); }
    finally { if (alive.current && run === generation.current) setBusy(null); }
  };
  const resolveLink = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !window.desktop?.resolveSoundCloudCandidate) return;
    let url: URL;
    try {
      url = new URL(sourceUrl.trim());
      if (url.protocol !== 'https:' || !['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com'].includes(url.hostname) || url.username || url.password) throw new Error('invalid');
    } catch { setError('Вставьте HTTPS-ссылку на трек SoundCloud.'); return; }
    const run = ++generation.current;
    setBusy('resolve'); setError(''); setMessage(''); setPendingId(null); setCandidates([]); setSearched(false);
    try {
      // The native API resolves the actual provider entity. Never derive its
      // recording title, artist or identity from the URL slug.
      const candidate = await window.desktop.resolveSoundCloudCandidate(url.href);
      if (alive.current && run === generation.current) { setCandidates([candidate]); setSearched(true); }
    } catch (cause) { if (alive.current && run === generation.current) setError(failure(cause)); }
    finally { if (alive.current && run === generation.current) setBusy(null); }
  };
  const clearResults = () => { setPendingId(null); setCandidates([]); setSearched(false); setError(''); setMessage(''); };
  const bind = async (candidate: SoundCloudCandidate | null) => {
    if (busy || !window.desktop?.bindSoundCloud) return;
    const run = generation.current;
    setBusy('bind'); setError(''); setMessage('');
    try {
      await window.desktop.bindSoundCloud(track.id, candidate?.id ?? null);
      if (!alive.current || run !== generation.current) return;
      setBinding(candidate); setPendingId(null); setMessage(candidate ? 'Источник сохранён для этого трека.' : 'Привязка удалена.'); onChanged?.();
    } catch (cause) { if (alive.current && run === generation.current) setError(failure(cause)); }
    finally { if (alive.current && run === generation.current) setBusy(null); }
  };
  const pending = candidates.find(item => item.id === pendingId);
  const pendingMatch = ranking.candidates.find(item => item.candidate.id === pendingId);
  return <section className="sc-track-source" aria-label="Источник SoundCloud">
    <div className="sc-source-heading"><span className="sc-service-icon"><Cloud size={20} /></span><div><h3>Источник звука</h3><p>Выберите запись из SoundCloud для этого трека.</p></div></div>
    {binding && <div className="sc-bound-source"><Link2 size={16} /><div><strong>{binding.title}</strong><span>{binding.artist}{binding.version ? ` (${binding.version})` : ''}</span><small>SoundCloud, {time(binding.duration)}, {editionLabel(binding)}</small><small>{binding.selection === 'metadata' ? 'Подобрано автоматически по данным записи' : 'Выбрано вами'}</small></div><button type="button" className="icon-button" disabled={!!busy} onClick={() => void bind(null)} aria-label="Убрать источник SoundCloud" title="Убрать источник SoundCloud"><Unlink size={16} /></button></div>}
    {configured === false && <><p className="sc-message">Сначала настройте SoundCloud: «Настройки» → «Источники музыки».</p><SoundCloudApiGuide /></>}
    <div className="sc-source-modes" role="group" aria-label="Способ поиска источника"><button type="button" className={mode === 'search' ? 'is-selected' : ''} aria-pressed={mode === 'search'} disabled={!!busy} onClick={() => { setMode('search'); clearResults(); }}><Search size={14} /> Поиск</button><button type="button" className={mode === 'url' ? 'is-selected' : ''} aria-pressed={mode === 'url'} disabled={!!busy} onClick={() => { setMode('url'); clearResults(); }}><Link2 size={14} /> По ссылке</button></div>
    {mode === 'search' ? <form className="sc-search-form" onSubmit={event => void search(event)}><div className="sc-search-fields"><label>Исполнитель<input value={artist} onChange={event => { setArtist(event.target.value); clearResults(); }} disabled={!!busy} maxLength={200} /></label><label>Название<input value={title} onChange={event => { setTitle(event.target.value); clearResults(); }} disabled={!!busy} maxLength={300} /></label><label>Версия<input value={version} onChange={event => { setVersion(event.target.value); clearResults(); }} placeholder="Например, remix или live" disabled={!!busy} maxLength={200} /></label></div><button type="submit" className="secondary-button" disabled={!!busy || !configured || !window.desktop?.searchSoundCloud}>{busy === 'search' || busy === 'load' ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />}{busy === 'search' ? 'Ищем записи' : 'Найти в SoundCloud'}</button></form> : <form className="sc-search-form" onSubmit={event => void resolveLink(event)}><label>Ссылка на трек SoundCloud<input type="url" inputMode="url" value={sourceUrl} onChange={event => { setSourceUrl(event.target.value); clearResults(); }} placeholder="https://soundcloud.com/artist/track" disabled={!!busy} maxLength={8192} spellCheck={false} autoComplete="off" /></label><p className="sc-results-note">Pulse получит название, исполнителя и длительность из SoundCloud. Затем вы сможете проверить запись и подтвердить выбор.</p><button type="submit" className="secondary-button" disabled={!!busy || !configured || !sourceUrl.trim() || !window.desktop?.resolveSoundCloudCandidate}>{busy === 'resolve' ? <LoaderCircle size={15} className="spin" /> : <Link2 size={15} />}{busy === 'resolve' ? 'Проверяем ссылку' : 'Проверить ссылку'}</button></form>}
    {error && <p className="sc-message is-error" role="alert">{error}</p>}{message && <p className="sc-message" role="status">{message}</p>}
    {searched && !candidates.length && <p className="sc-search-empty">Записей не найдено. Проверьте исполнителя, название и обозначение версии.</p>}
    {!!candidates.length && <div className="sc-search-results"><p className="sc-results-note">{ranking.status === 'ambiguous' ? 'Есть несколько похожих записей. Сравните версию и длительность.' : 'Совпадение данных помогает с поиском. Выбор другой записи нужно подтвердить.'}</p><ul>{ranking.candidates.map(item => <li key={item.candidate.id} className={`sc-result ${binding?.id === item.candidate.id ? 'is-bound' : ''}`}><span className="sc-result-icon"><Cloud size={19} /></span><div className="sc-result-copy"><strong>{item.candidate.title}</strong><span>{item.candidate.artist}{item.candidate.version ? ` (${item.candidate.version})` : ''}</span><small>{time(item.candidate.duration)}{item.durationDifference !== undefined && item.durationDifference > 2 ? ` — разница ${Math.round(item.durationDifference)} сек` : ''}</small><div className="sc-result-badges"><span className={`sc-match-${item.quality}`}>{matchLabel(item)}</span><span>{editionLabel(item.candidate)}</span>{item.candidate.streamable === false && <span>Нет полного воспроизведения</span>}</div></div><div className="sc-result-actions">{item.candidate.permalinkUrl && <button type="button" className="icon-button" onClick={() => openLink(item.candidate.permalinkUrl)} aria-label={`Открыть ${item.candidate.title} в SoundCloud`} title="Открыть в SoundCloud"><ExternalLink size={14} /></button>}<button type="button" className="secondary-button" disabled={!!busy || item.candidate.streamable === false || binding?.id === item.candidate.id} onClick={() => setPendingId(item.candidate.id)}>{binding?.id === item.candidate.id ? <><Check size={14} /> Выбран</> : 'Выбрать'}</button></div></li>)}</ul></div>}
    {pending && <div className="sc-selection-confirm" role="group" aria-label="Подтвердить источник"><div><strong>Использовать эту запись?</strong><p>{pending.artist} — {pending.title}{pending.version ? ` (${pending.version})` : ''}<br />{time(pending.duration)}. Библиотека и плейлисты VK сохранят свои треки.</p>{pendingMatch && pendingMatch.quality !== 'exact' && <p className="sc-selection-warning">{matchWarnings(pendingMatch)} Проверьте запись перед подтверждением.</p>}</div><div><button type="button" className="secondary-button" disabled={!!busy} onClick={() => setPendingId(null)}>Отмена</button><button type="button" className="primary-button" disabled={!!busy} onClick={() => void bind(pending)}>{busy === 'bind' ? <LoaderCircle size={14} className="spin" /> : <Link2 size={14} />} Использовать запись</button></div></div>}
  </section>;
}
