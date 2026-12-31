# Android native design and accessibility QA

Date: 2026-12-31 UTC  
Target: `android-native` Pulse 2.0.0, `ru.vkplayer.desktop`  
Device: API 35 emulator `sdk_gphone64_x86_64`, 1080×2400 px at 420 dpi (411×914 dp)

## Build checks

- `gradlew :app:compileDebugKotlin` — passed.
- `gradlew :app:assembleRelease` — passed (signed release).
- `adb install -r app-release.apk` — passed; data and package identity preserved.

## Visual review

Reviewed Home, Search landing/results, Pulse Mix, Vibe, Library, Profile, full player,
lyrics loading/empty result, and queue in dark theme. Typography, spacing, accent color,
mini player, bottom navigation, and card radii are consistent across the main surfaces.

### Fixed

1. **Search landing overflow.** Artist-history chips used two non-scrolling `Row`s.
   On the 411 dp device the fourth chip was clipped past the right edge. Replaced with
   a wrapping `FlowRow`; all chips are now visible (`search-fixed.png`).
2. **Status bar contrast.** The previously installed APK had dark status-bar icons on
   the near-black canvas. The newer `MainActivity` source already contained the edge-to-edge
   light-icon fix; verified after rebuilding and reinstalling (`home-ready.png`).

## Accessibility structure

Checked with `uiautomator dump` on the rebuilt APK.

### Fixed

- When the full player was open, the Home colors and controls remained in the
  accessibility tree behind it (`player.xml`). The underlying app and playlist are now
  removed from semantics while an overlay is open.
- When Lyrics or Queue was open, the full-player controls remained in the accessibility
  tree behind the panel. Those are now hidden while a panel is active.
- Transport and utility controls now have spoken labels: mini-player play/pause and next,
  full-player shuffle/previous/next/repeat, Home refresh/avatar, and active bottom-tab state.
- Player, Profile, and Mix sliders now expose `SeekBar` semantics with a label, range,
  percentage state, and `SetProgress` action instead of being Canvas-only.
- Player and Mix switches now expose a labeled `Role.Switch` with real checked state.
- Accent swatches, playlist cards, and artwork cards have labels even when their captions
  are clipped by the viewport. The final Home dump has zero unlabeled clickable nodes.
- Bottom navigation uses selectable tab semantics and no longer announces each label twice.

Evidence dumps: `home-a11y-final.xml`, `player-a11y.xml`, `queue-a11y.xml`,
`profile-a11y.xml`, `mix-a11y.xml`.

## Remaining observations

- Live VK search for `blue` returned two visually identical rows for
  “Blue (Da Ba Dee)” / “Eiffel 65, Gabry Ponte” (`search-blue.png`). They may be distinct
  VK audio IDs; deduplication was not changed because it can hide alternate sources.
- Accessibility was checked through Android's accessibility dump, which confirms labels,
  roles, checked state and tree containment. Actual TalkBack speech and gestures on a
  physical Android device remain untested.
- 360 dp width, large font scales, and landscape were not exercised on the shared emulator.

## Files changed by this QA pass

- `ui/SearchScreen.kt` — wrapping artist suggestions.
- `ui/App.kt`, `ui/PlayerSheet.kt` — overlay semantics isolation, transport labels, slider label.
- `ui/Chrome.kt` — mini-player labels and selectable navigation tabs.
- `ui/Components.kt` — accessible slider and switch semantics.
- `ui/HomeScreen.kt` — labels for refresh, profile shortcut, playlist and artwork cards.
- `ui/ProfileScreen.kt` — accent swatch and switch labels, volume slider label.
- `ui/MixScreen.kt` — switch labels and diversity slider label.

`PulseAura.kt` was concurrently replaced by another agent during this pass; its visual
render is outside the list of changes above.
