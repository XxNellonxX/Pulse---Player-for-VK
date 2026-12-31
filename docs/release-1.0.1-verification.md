# Pulse 1.0.1 — результаты проверки

Дата: 30 декабря 2026 года. Исходник: `main`, тег `v1.0.1`.

## Артефакты

| Платформа | Файл | Размер | SHA-256 |
| --- | --- | ---: | --- |
| Windows x64 | `VK.Player_1.0.1_x64-setup.exe` | 109 758 956 байт | `9cee72ee10ba9c047c4f4fb75d3381ee0f4fd0c142bce16bcfe1b652cd76b4ff` |
| Android arm64 | `VK.Player_1.0.1_aarch64.apk` | 13 031 723 байта | `67e10c3bf570b20365469057f8d2843f44d3ff540a1bfaaf0c827c8488d16536` |

Windows-пакет собран командой `npm run dist`. Android-пакет собран из той же
ревизии командой
`node scripts\tauri.mjs android build --apk --target aarch64 --config src-tauri/tauri.android.conf.json`.

## Автоматические проверки

| Проверка | Результат |
| --- | --- |
| `npx tsc --noEmit` | 0 ошибок |
| `npx vitest run` | 22 файла, 258 тестов — все прошли |
| `npm run test:rust` | 286 passed, 0 failed, 11 ignored |
| `npm run test:gateway` | 77 passed, 1 skipped, 0 failed |
| `node --test qa/*.node.mjs` | 315 тестов — все прошли |
| `node scripts\tauri.mjs --cargo test --offline soundcloud` | 98 passed, 0 failed, 3 ignored |

Пропущенные Rust-тесты требуют живого доступа к SoundCloud, Яндекс Музыке,
MusicBrainz или упакованных `ffmpeg`/`ffprobe`. Пропущенный gateway-тест
относится к внешнему провайдеру и не является падением.

Новые и изменённые проверки SoundCloud:

- разбор актуальных ответов с `urn` и строковыми идентификаторами;
- адреса `/me/likes/tracks`, `/me/likes/playlists`, `/me/playlists`,
  `/me/tracks`, `/playlists/soundcloud:playlists:{id}` и
  `/me/followings/soundcloud:users:{id}`;
- разбор ссылок `soundcloud.com/{artist}/sets/{name}` и
  `on.soundcloud.com/{code}` с отказом для ссылок на треки, лишних сегментов
  и подменённых хостов.

## Windows

- Сборка `vk-player.exe` и NSIS завершена без ошибок; исходное имя установщика
  Tauri — `VK Player_1.0.1_x64-setup.exe`, копия для GitHub —
  `VK.Player_1.0.1_x64-setup.exe`.
- `npm run build` собрал фронтенд из текущего `src/`; в итоговый бандл вошла
  исправленная подсказка ссылки SoundCloud.
- Установщик не подписан коммерческим сертификатом Authenticode. Это
  ожидаемое ограничение проекта, а не ошибка сборки.

## Android

- `apksigner`: подпись APK Signature Scheme v2 действительна; сертификат
  `CN=Pulse Player`, SHA-256 сертификата
  `cfcba5ac8c1d8e59318bfce753b183e0ebc3baabc1fbc23da27ee05b4b5510ed`
  совпадает с сертификатом 1.0.0, поэтому обновление устанавливается поверх.
- `aapt2`: пакет `ru.vkplayer.desktop`, `versionName=1.0.1`,
  `versionCode=1000001`, `minSdk=24`, `targetSdk=37`, единственная ABI —
  `arm64-v8a`.
- В APK: 0 файлов `.exe`, 0 каталогов `import-tools`; встроена актуальная
  сборка фронтенда `index-CA70CLB2.js`.
- На эмуляторе API 35 (x86_64 с трансляцией arm64) установлен релизный APK.
  Обновление поверх установленной 1.0.0 прошло успешно. Холодный запуск
  занял около 0,35 с; отрисованы «Моя музыка», меню и «Настройки», раздел
  «Источники музыки» открывается. Аварийных завершений в `logcat` нет.
- Опубликованные ассеты GitHub Release `v1.0.1` проверены повторно:
  `VK.Player_1.0.1_x64-setup.exe`, `VK.Player_1.0.1_aarch64.apk` и общий
  `SHA256SUMS.txt` с обеими контрольными суммами. Размеры и SHA-256
  совпадают с локальными файлами.
- Физическое Android-устройство не проверялось. Реальные входы VK, Яндекс
  Музыки и SoundCloud, воспроизведение, MediaSession и фоновое уведомление
  на устройстве остаются непроверенными. Успешная сборка и проверка на
  эмуляторе не заменяют проверку на физическом устройстве.

## Ограничения

- Живой вход SoundCloud и чтение личной коллекции не выполнялись: из сети
  этой машины `api.soundcloud.com` отвечает HTTP 403 CloudFront. Исправления
  сделаны по действующей OpenAPI-схеме SoundCloud и подтверждены юнит-тестами;
  успешный обмен с реальным аккаунтом нужно подтвердить в регионе, где API
  доступен.
- Живые входы VK, Яндекс Музыки и SoundCloud, добавление треков в реальный
  аккаунт и воспроизведение в этой сессии не выполнялись. Соответствующие
  сетевые и аккаунтные проверки остаются ручными.
- macOS DMG не собирался в этой Windows-сессии и не входит в релиз 1.0.1.
  Windows-установщик и Android APK опубликованы в одном релизе.
