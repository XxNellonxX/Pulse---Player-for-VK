# Pulse — значимые решения (журнал)

## 2026-12-28. Устаревший `mix-refresh` пересобирается, `skip-recovery` не трогается

Установщик `release-tauri/VK.Player_0.5.3-mix-refresh_x64-setup.exe` от 20:02:46 побайтно совпадал с `VK Player_0.5.3_x64-setup.exe` и был собран до правок `App.tsx`, `pulseShare.ts`, `ShareTrack.tsx`, `pulseShare.test.ts` (20:23–20:24). Поэтому он признан устаревшим, а не готовым артефактом. Новая сборка `npm run dist` перезаписывает только это рекомендованное имя; `VK.Player_0.5.3-skip-recovery_x64-setup.exe` (27.12) остаётся нетронутым. Пользователь не просил сохранять прежний `mix-refresh` как отдельный артефакт.

## 2026-12-28. QA-скрипт приведён к реальным палитрам продукта

`qa/mix-header-visual-independent.mjs` использовал `moss` и `light`, которых нет в `THEME_PALETTES` (`src/themes.ts`). Приложение молча откатывалось к `graphite`, и QA проверял тёмную тему трижды, включая «светлую». Исправлен QA, не продукт: реальные id `glass`, `midnight`, `porcelain`, `y2k`, `retro`; добавлены assert на применённую палитру, ошибки страницы, горизонтальный overflow и зазоры подписей PulseDial. Это закрывает требование из промпта «не менять продукт ради фиктивного значения».

## 2026-12-28. Внешняя память вместо длинного контекста

По разбору видео (`qa/video-notes-sheet.jpg`) состояние проекта хранится в `docs/WORKING_STATE.md`, приоритеты и статусы — в `docs/ROADMAP.md`. Незакоммиченные и untracked файлы — действующая история продукта: никаких reset/restore/clean и старых генераторов `.finalize-app.mjs` и подобных. `src/App.tsx` — только точечные патчи `apply_patch` и `npx tsc --noEmit` после каждого изменения.

## 2026-12-28. Ограничения проверки

Браузерные QA используют изолированные mock/fixture (`realAccountMutation:false`, `nativeProfiles:false`). Успешная сборка не заменяет проверку входа, воспроизведения и импорта на физическом устройстве. Субагенты в этой сессии недоступны (инструменты делегирования вернули `unsupported call`), поэтому проверки выполнены главным агентом последовательно.

## 2026-12-29. VK webpack-модули ищутся динамически, числовые id — только fast-path/fallback

VK сменил числовые id webpack-модулей (`534171 ensureAudioPageMusicService`, `907939 MusicAudioIdentity`, `975829 audioTupleToAudioObject`, `942698 ensureDIRootWebContainer`, `25815 AudioRepository`, `848973 AudioApi`, `662858 CatalogApi`), из-за чего кнопки добавления треков падали с «Интерфейс изменения музыки VK изменился…». Адаптеры (`vk_library_actions.js`, `vk_playlist_actions.js`, `vk_web_adapter.js`, `vk_artist.js`) теперь находят сервисы по экспортированным именам и только потом используют id как ускорение; старые id оставлены как fallback. Это устойчивее к следующей ротации имён в VK. Проверено node-тестами с фикстурами; живой залогиненный VK в этой сессии недоступен.

## 2026-12-29. Настройки пишутся сразу; откладывается только позиция воспроизведения

В `src/state.ts` условие немедленной записи возвращено к `if (!positionOnly) { void persist(); return }`. Промежуточная правка задерживала запись смены темы/палитры до 15-секундного чекпоинта — `qa/themes-visual.mjs` падал (`'glass' !== 'retro'`). Таймер эквалайзера (250 мс) по-прежнему объединяет частые изменения ползунков. Сохранение незавершённого перетаскивания громкости при закрытии окна идёт через `useLibraryState(getCloseSnapshot)` и `flushVolume`.

## 2026-12-29. Pulse Dial: нативный мост приоритетнее localStorage

При наличии `window.desktop.getDial/saveDial` используется только нативный путь; `localStorage`-ключ `pulse.dial.v1` — запасной вариант для браузера без моста. Записи сериализованы очередью `dialSave`, чтобы быстрые изменения подряд не перезаписывали друг друга.

## 2026-12-29. Подключаем существующие компоненты, а не создаём параллельные

`FocusChooser` (был в `FocusPlayer.tsx`), `AccountShortcut`, `SkipFeedback`, `PulseDialControl` для вкладки «Настроение» и SoundCloud-область поиска уже существовали в коде, но не были выведены в интерфейс. Подключены они; новые параллельные компоненты не создавались. `SkipFeedback` использует `usePlayback.replaceFailed`.

## 2026-12-29. Своя полоса прокрутки страницы поверх нативной

Пользователь уточнил, что «глобальный ползунок справа» — это вертикальная полоса прокрутки страницы. `src/PulseScrollbar.tsx/.css`: фиксированная дорожка у правого края `.content-scroll`, тонкий бегунок 4/7/8px, акцентный градиент, подсказка с процентом, колесо/клик по дорожке/перетаскивание (pointer capture)/клавиатура, ARIA `role="scrollbar"` и `aria-controls="pulse-content-scroll"`, высота дорожки без панели плеера. Нативный скроллбар `.content-scroll` скрыт только в `.app-shell`; на ≤900px, в боковом списке и панелях остаются тонкие нативные полосы 7px/6px (`src/styles.css`). Так сохраняется нативная прокрутка колесом/тачем и доступность, а внешний вид страницы контролируется полностью.

## 2026-12-29. Уведомления уступают место ошибке плеера

`.notification-stack` позиционирован от `var(--player)`; при появлении `.player-error` или `.player-info` высота области плеера растёт, и стек перекрывал кнопки «Повторить»/«Выбрать источник». В `src/Notifications.css` добавлено `.app-shell:has(.player-error) .notification-stack, .app-shell:has(.player-info) .notification-stack { bottom: calc(var(--player,104px) + 60px) }` — без JS-состояния, работает в WebView2 и WKWebView macOS 14. Замер: зазор 14px на 1440 и 1024.

## 2026-12-29. Поисковые ключи SoundCloud и OAuth-сессия владельца — разные хранилища

`soundcloud_player.rs::SourceState::oauth_client` ошибочно читал запись OAuth-сессии владельца как `Configuration` и не находил сохранённые ключи поиска — вход был недоступен при «Ключи сохранены». Теперь порядок: `credential_entry`/`stored_configuration` → legacy `PULSE_SOUNDCLOUD_OWNER_PROFILE` → переменные окружения. Подписки и лента новинок идут только через сессию владельца (`send_authorized` с обновлением токена и одним повтором при 401); без неё `load_updates` возвращает `requiresAuth:true`, а кнопка подписки предлагает вход.

## 2026-12-30. Яндекс Музыка: постоянная сессия официального окна и импорт метаданных

Личный вход в Яндекс Музыку идёт через отдельное официальное окно Яндекс ID (label `yandex-collection-import`, профиль `yandex-collection-webview` в `data_dir`). Пароль вводится только у Яндекса, cookies и токены в Pulse не копируются; после входа сессия сохраняется и восстанавливается при следующем запуске (`save_session`/`load_session`/`restore`), выход её удаляет. Страница отдаёт только метаданные «Мне нравится» и плейлистов; аудио из защищённых потоков не извлекается. Навигация ограничена `music.yandex.ru`, `passport.yandex.ru`, `id.yandex.com`; идентификаторы и обложки проверяются (`expected_id`, `sanitize_artwork` — только `*.yandex.net` / `*.yandex.ru` по https).

## 2026-12-30. Импорт Яндекса: сопоставление с VK и резерв SoundCloud

Найденные при импорте записи сопоставляются с VK; при отсутствии подходящей версии ищется SoundCloud-вариант, неоднозначные строки остаются в «Перенесённых коллекциях» с ручным выбором («Выбрать версию», поиск по строке). Исходный порядок и пропуски сохраняются; превью и DRM-потоки не выдаются за оригинал. Если ни один источник не подошёл, строка показывает причину и остаётся доступной для повторного поиска.

## 2026-12-30. Яндекс Музыка как источник поиска: публичный web-ключ подписи, лестница качества и preview

`src-tauri/src/yandex_player.rs` + `yandex_player.js` используют скрытое окно официальной страницы (то же, что у импорта) как мост `window.__PULSE_YANDEX_PLAYER__`: поиск до 50 треков на страницу и resolve трека. Подпись запросов — HMAC публичным web-ключом страницы (не пользовательский секрет). Поток выбирается по лестнице `balanced → efficient → preview`; если аккаунт не даёт полный поток, отдаётся 30-секундный preview с флагом `previewOnly`. Разрешён только host `*.yandex.net`, путь `/music-v2/` (`allowed_stream`), обложки — по белому списку (`allowed_artwork`). Это адаптер страницы, а не гарантия неизменного API.

## 2026-12-30. source:'yandex' и объект yandex в Track

Трек из поиска Яндекса получает id `ya-<id>`, `source:'yandex'`, `remote:{ownerId:0,audioId:0,inLibrary:false,searchResult:true}` и `yandex:{id, albumId, webUrl, inLibrary, previewOnly, previewDuration}`. `normalizeTrack` (`src/state.ts`) сохраняет их при загрузке библиотеки; `musicSearchResults` понимает scope `'yandex'` и чередует VK/SoundCloud/Яндекс в `'all'`; `usePlayback` при `source === 'yandex'` вызывает `resolveYandexTrack` и показывает подпись «Яндекс Музыка · фрагмент» для preview.

## 2026-12-30. Повтор поиска и воспроизведения Яндекса, пока страница догружается

В живом окне Tauri первый поиск падал с «Официальная страница Яндекс Музыки ещё не готова…» / «не ответило вовремя», а редирект `music.yandex.ru/collection → music.yandex.ru/` временно убирал мост `window.__PULSE_YANDEX_PLAYER__` («Страница Яндекса изменилась.»). Добавлены `pending_ready(error)` и `run_ready(app, input, seconds)`: общий дедлайн 45 с, повтор каждые 700 мс только для этих «ещё не готово»-ошибок; `run` получает 28 с для поиска и 30 с для resolve. Тест `retries_only_while_the_page_is_still_loading`.

## 2026-12-30. Единый CSS-слой ControlsPolish.css вместо точечных перекрасок

`src/ControlsPolish.css` импортируется последним в `src/main.tsx` (после `Atelier.css`) и переопределяет вид кнопок через `:root[data-palette]` (одинаково во всех 17 палитрах): активные вкладки и сегменты — акцентная пилюля с `--accent-ink`; `.secondary-button`, `.user-chip`, чипы артистов — стекло; `.text-button` (ранее без стилей → системная серая кнопка) — акцентная ссылка-пилюля; `.service-collection-selection` — сетка с карточками. В `src/serviceImports.css` восстановлены потерянные базовые layout-правила страницы импорта (шапка, две колонки, действия, статусы, превью). Новые параллельные компоненты не создавались.

## 2026-12-30. Очередь остаётся виртуализированной, меняется только её представление

`src/QueuePanel.tsx` по-прежнему держит в DOM только окно вокруг видимой области (строка 52 px, overscan 5, `aria-posinset`/`aria-setsize`): 20 000 треков дают bounded DOM (< 35 строк). Переработка — представление: стеклянная панель, обложка `TrackArtwork`, иконка и счётчик в шапке; действия строки показываются на hover, `:focus-within` и у активной строки, на ≤700 px и `@media (hover: none)` — всегда (чтобы они были доступны с touch и клавиатуры). При открытии список встаёт на текущий трек; правки очереди не сбрасывают пользовательскую прокрутку в open-состоянии. Нижняя кромка панели измеряется через `ResizeObserver` на `.player-wrap` и выставляется как `--queue-panel-bottom` (12px, 8px на ≤700px), поэтому панель не перекрывает плеер при его фактической высоте 161px на узких экранах.

## 2026-12-30. Живой звук — только измеренный спектр; тишина и ошибка дают покой

`src/shared/audioEqualizer.js` добавляет `AnalyserNode` после лимитера (`fftSize 2048`, `smoothing .55`) и `spectrum(count)`: 8–48 лог-полос 38 Гц–15 кГц, пик на полосу, нормализация `(peak+88)/70` и наклон до +16% к высоким. Граф создаётся и при выключенном эквалайзере, если включён визуализатор (`visualizerEnabled`); `prepare()` повторяет `resume()`, пока `AudioContext` не `running` (autoplay-политика), а не кэширует отклонённый вызов. `PulseVisualizer` (rAF 60 fps, замер ~30 Гц, attack/release τ 0.026/0.16 с, пики 0.6/с, бит по низким: `low > .1` и `low > среднее·1.23`, flux > .035, ≥180 мс) рисует только по `getSpectrum()`. Нет данных (выключено, тишина, reduced motion, ошибка) → переменные обнуляются, `data-live=false`, ложной анимации нет. Для VK спектр приходит отдельным быстрым каналом `vk:web-spectrum` (~15 Гц, `start_spectrum_poll` в `vk_web.rs`): `validate_spectrum` требует совпадающий `runId`, id `vk-…`, 8–48 конечных чисел 0..1; `vk_web_control(..., visualizer)` включает/выключает опрос только после успешной команды `equalizer`; без CORS-доступа к потоку визуализатор отдаёт `visualizerError`, трек продолжает играть.

## 2026-12-30. Текст песни: вау-режим следует за часами воспроизведения, свечение — за звуком

`src/shared/lyrics.ts` — отдельный парсер LRC: повторные метки `[00:02.5][00:10.025]`, дроби секунд, enhanced word-tags, метатеги; `activeLyricGroup` (бинарный поиск, допуск +0.12 с) выделяет группу строк с одинаковым временем (оригинал + перевод) и считает прогресс до следующей метки. `PulseScene` в вау-режиме (включён по умолчанию, `localStorage['pulse-lyrics-wow']`, кнопка с `aria-pressed`) двигает активную строку по часам воспроизведения (якорь позиции + `playing`), автоматически скроллит к ней и выставляет `--line-progress`; `--beat/--level/--low/--mid/--high` берутся только из `getSpectrum()`, при паузе/тишине/выключенном `visualizerEnabled`/reduced-motion затухают в ноль. Без тайм-кодов показывается подсказка, активной строки нет.

## 2026-12-30. Тексты: LRCLIB → NetEase с точной привязкой к записи и ограниченным кэшем

`track_language.rs`: провайдеры — сначала LRCLIB (`/api/get`, затем `/api/search` до трёх запросов), затем NetEase (`cloudsearch` → `/api/song/lyric`, до 3 песен); ответ ограничен 512 КБ, поисковый — 4 МБ, не более 24 кандидатов; таймауты 9 с и 8 с. Кандидат принимается только при совпадении нормализованных исполнителя/названия и длительности ±2 с; варианты `remix/live/acoustic/…` нельзя заимствовать у оригинала, `feat/ft`-алиасы допускаются, инструментал отклоняется. `LyricsResult` получил `synced`; embedded LRC и LRCLIB `syncedLyrics` отдают и plain-текст, короткий `plainLyrics`-плейсхолдер заменяется из `syncedLyrics`. Кэш — `data_dir/track-lyrics-cache.json`: 12 МБ, ≤512 записей, ≤64 КБ на запись, TTL 7 дней, запись действительна только для той же записи (title/artist/duration/source/version) и провайдера `lrclib|netease`. В QA `qa/lyrics-wow-ui.mjs` текст синтетический (мок `getTrackLyrics`); live smoke LRCLIB+NetEase на одном треке PASS (1 passed, 2.48 s), массовая выборка не проверялась.

## 2026-12-30. Ошибки живой обработки показываются только для включённой функции

`vk_direct_audio.js` выставляет `equalizerError` только при включённом эквалайзере, `visualizerError` — только при включённом живом звуке; поток VK без CORS получает «Живой визуализатор недоступен для этого потока.» и продолжает звучать без обработки. Ошибка доходит до интерфейса: `vkWebControl` возвращает `visualizerError`, `usePlayback` хранит и очищает его (выключение визуализатора, смена трека, успешная перенастройка), `PlayerBar` показывает `.player-info.visualizer-info` только при включённом визуализаторе и отсутствии ошибки воспроизведения. Заглушка текста песни в `TrackInfo` говорит о локальном кэше до 7 дней (также обновлён `docs/releases/0.5.3.md`), потому что этап 13 добавил `track-lyrics-cache.json`.

## 2026-12-30. Android: общее ядро, отдельные Activity для входа, desktop-UA и JNI-мост

Android-порт использует тот же `src/` и `src-tauri/src/`, что и настольные версии. Нативная часть — в `src-tauri/gen/android/app/src/main/java/ru/vkplayer/desktop`: `MainActivity` (`singleTop`, `PulseBridge.updatePlayback/shareText`, `__pulseAndroidBack`), `PulseWebActivity` — общий предок `WebviewActivity` (окно VK и внешний OAuth SoundCloud) и `YandexWebviewActivity` (вход Яндекс Музыки). `PulsePlaybackService` — foreground-сервис `mediaPlayback` с Media Session.

- Tao на Android не умеет показывать/скрывать окна, поэтому видимостью управляет Rust через JNI (`src-tauri/src/window_present.rs`): `present` → `bringToFront`, `return_to_player` → `returnToPlayer` (reorder `MainActivity` наверх), `close` → `closeWindow`, `clear_login_cookies` → очистка cookie VK/ID. На Windows/macOS те же функции работают через `show/set_focus/hide/destroy`.
- Окно входа создаётся видимым только на Android (`login_window_starts_visible`), на десктопе остаётся скрытым до `Show`. После перезапуска Android не открывает окно VK само: статус `disconnected` с подсказкой «Нажмите «Подключить» — сохранённая сессия VK откроется без повторного входа».
- Страницы VK и Яндекса в окнах Android грузятся с desktop User-Agent (`DESKTOP_WEB_USER_AGENT`): мобильный `m.vk.ru` не имеет каталога, к которому применим адаптер; зум страницы включён (обзор всей страницы, `builtInZoomControls` скрыты).
- `vk_web::on_page_load` на Android уходит в `tauri::async_runtime::spawn`: синхронное чтение `window.url()` на UI-потоке приводило к ANR/SIGABRT. `desktop_security::allow_invoke` на Android проверяет только стабильные метки `main`, без блокирующего чтения URL (см. запись от 30.12 ниже/ранее).
- `WebviewActivity.onDestroy` отсоединяет и уничтожает WebView (иначе renderer оставался висеть в `/json` после отключения VK). Кнопка «Назад» внутри окна входа идёт по истории страницы, затем возвращает в `MainActivity`; «Назад» в корне плеера сворачивает задачу (`moveTaskToBack`).
- Подпись release-сборки: `build.gradle.kts` читает `PULSE_ANDROID_KEYSTORE`, `PULSE_ANDROID_KEYSTORE_PASSWORD`, `PULSE_ANDROID_KEY_ALIAS`, `PULSE_ANDROID_KEY_PASSWORD` из окружения. Секреты и keystore лежат вне репозитория (`%USERPROFILE%\.pulse-toolchains\android\pulse-release.jks`, `keystore.env`). Без переменных release-сборка остаётся неподписанной. `src-tauri/gen/android` разыгнорен в `.gitignore` (только исходники; `build/`, `.gradle/`, `.cxx/`, `.tauri/`, `jniLibs/*.so`, `assets/import-tools`, сгенерированный Kotlin и локальные файлы исключены вложенными `.gitignore`).

## 2026-12-30. Проверка обновлений предлагает Android APK только arm64

`updates.rs`: `info(..., "android", "aarch64")` выбирает asset `VK.Player_<версия>_aarch64.apk` из стабильного `/releases/latest`; остальные архитектуры Android и Linux получают `download_url = None`. На Android кнопка «Скачать обновление» открывает ссылку в браузере — установка APK выполняется вручную. Тест `stable_100_offers_the_arm64_apk_only_to_android`.

## 2026-12-30. Релиз 1.0.0: одна ревизия исходников, версия во всех метаданных, пакеты в одном GitHub Release

Версия 1.0.0 выставлена в `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` и `gen/android/app/tauri.properties` (`versionName=1.0.0`, `versionCode=1000000` > прежнего 5003). User-Agent текстов в `track_language.rs` берёт версию из `CARGO_PKG_VERSION`. Пакеты: Windows `VK.Player_1.0.0_x64-setup.exe` (NSIS, `npm run dist`), macOS `VK.Player_1.0.0_aarch64.dmg` и `_x64.dmg` (CI `.github/workflows/release-macos.yml` на тег `v1.0.0`, затем `publish-macos-preview.yml` прикладывает их к черновику), Android `VK.Player_1.0.0_aarch64.apk` (release, подписан release-ключом). Публикация — `release-tauri/github-release-1.0.0.mjs`: `draft → upload → attach → manifest → publish → verify`, манифест `SHA256SUMS.txt` и доказательство `release-tauri/v1.0.0-release-proof.json`. История: ветка `codex/lyrics-language-0.5.3` содержала четыре непушнутых коммита эксперимента «без цензуры» с ревертом; они сняты мягким сбросом до `d6574c0` (рабочее дерево сохранено), поэтому 1.0.0 выходит от чистого `main` 0.5.3.

## 2026-12-30. Android: общее ядро, отдельные Activity для входа, desktop-UA и JNI-мост

Android-порт использует тот же `src/` и `src-tauri/src/`, что и настольные версии. Нативная часть — в `src-tauri/gen/android/app/src/main/java/ru/vkplayer/desktop`: `MainActivity` (`singleTop`, `PulseBridge.updatePlayback/shareText`, `__pulseAndroidBack`), `PulseWebActivity` — общий предок `WebviewActivity` (окно VK и внешний OAuth SoundCloud) и `YandexWebviewActivity` (вход Яндекс Музыки). `PulsePlaybackService` — foreground-сервис `mediaPlayback` с Media Session.

- Tao на Android не умеет показывать/скрывать окна, поэтому видимостью управляет Rust через JNI (`src-tauri/src/window_present.rs`): `present` → `bringToFront`, `return_to_player` → `returnToPlayer` (reorder `MainActivity` наверх), `close` → `closeWindow`, `clear_login_cookies` → очистка cookie VK/ID. На Windows/macOS те же функции работают через `show/set_focus/hide/destroy`.
- Окно входа создаётся видимым только на Android (`login_window_starts_visible`), на десктопе остаётся скрытым до `Show`. После перезапуска Android не открывает окно VK само: статус `disconnected` с подсказкой «Нажмите «Подключить» — сохранённая сессия VK откроется без повторного входа».
- Страницы VK и Яндекса в окнах Android грузятся с desktop User-Agent (`DESKTOP_WEB_USER_AGENT`): мобильный сайт VK не имеет каталога, к которому применим адаптер; масштабирование страницы включено.
- `vk_web::on_page_load` на Android уходит в `tauri::async_runtime::spawn`: синхронное чтение `window.url()` на UI-потоке приводило к ANR/SIGABRT. `desktop_security::allow_invoke` на Android проверяет только стабильные метки `main`, без блокирующего чтения URL.
- `WebviewActivity.onDestroy` отсоединяет и уничтожает WebView (иначе renderer оставался висеть в `/json` после отключения VK). Кнопка «Назад» внутри окна входа идёт по истории страницы, затем возвращает в `MainActivity`; «Назад» в корне плеера сворачивает задачу (`moveTaskToBack`).
- Подпись release-сборки: `build.gradle.kts` читает `PULSE_ANDROID_KEYSTORE`, `PULSE_ANDROID_KEYSTORE_PASSWORD`, `PULSE_ANDROID_KEY_ALIAS`, `PULSE_ANDROID_KEY_PASSWORD` из окружения. Секреты и keystore лежат вне репозитория (`%USERPROFILE%\.pulse-toolchains\android\pulse-release.jks`, `keystore.env`). Без переменных release-сборка остаётся неподписанной. `src-tauri/gen/android` разыгнорен в `.gitignore` (только исходники; `build/`, `.gradle/`, `.cxx/`, `.tauri/`, `jniLibs/*.so`, `assets/import-tools`, сгенерированный Kotlin и локальные файлы исключены вложенными `.gitignore`).

## 2026-12-30. Проверка обновлений предлагает Android APK только arm64

`updates.rs`: `info(..., "android", "aarch64")` выбирает asset `VK.Player_<версия>_aarch64.apk` из стабильного `/releases/latest`; остальные архитектуры Android и Linux получают `download_url = None`. На Android кнопка «Скачать обновление» открывает ссылку в браузере — установка APK выполняется вручную. Тест `stable_100_offers_the_arm64_apk_only_to_android`.

## 2026-12-30. Релиз 1.0.0: одна ревизия исходников, версия во всех метаданных, пакеты в одном GitHub Release

Версия 1.0.0 выставлена в `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` и `gen/android/app/tauri.properties` (`versionName=1.0.0`, `versionCode=1000000` > прежнего 5003). User-Agent текстов в `track_language.rs` берёт версию из `CARGO_PKG_VERSION`. Пакеты: Windows `VK.Player_1.0.0_x64-setup.exe` (NSIS, `npm run dist`), macOS `VK.Player_1.0.0_aarch64.dmg` и `_x64.dmg` (CI `.github/workflows/release-macos.yml` на тег `v1.0.0`, затем `publish-macos-preview.yml` прикладывает их к черновику), Android `VK.Player_1.0.0_aarch64.apk` (release, подписан release-ключом). Публикация — `release-tauri/github-release-1.0.0.mjs`: `draft → upload → attach → manifest → publish → verify`, манифест `SHA256SUMS.txt` и доказательство `release-tauri/v1.0.0-release-proof.json`. Ветка `codex/lyrics-language-0.5.3` содержала четыре непушнутых коммита эксперимента «без цензуры» с ревертом; они сняты мягким сбросом до `d6574c0` (рабочее дерево сохранено), поэтому 1.0.0 выходит от чистого `main` 0.5.3.

