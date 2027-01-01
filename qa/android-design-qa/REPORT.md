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

## Follow-up polish pass — 2027-01-01 UTC

The same `android-native` 2.0.0 app was reviewed again after the broader screen
catalogue, settings pages, upload flow, and home shortcut grid were added.

### Fixed

1. **Artist releases could not be reached.** The releases row clipped the third
   card at the right edge without allowing horizontal movement. It is now a
   horizontal scroll container; a swipe from the final build revealed the later
   releases at full width (`android-ui-polish-artist-fixed.png` and
   `android-ui-polish-artist-scrolled.png`).
2. **The home Settings shortcut opened Profile.** It now opens the System settings
   page directly. `android-ui-polish-settings-route.xml` confirms the resulting
   page title and content.
3. **Equalizer bands were not adjustable by accessibility services.** Each
   vertical band now exposes a range, current value, spoken decibel state, and
   `SetProgress` action. The final `android-ui-polish-eq-a11y.xml` reports all ten
   bands as labeled `android.widget.SeekBar` nodes.
4. **Large text broke the home layout.** At 130% font scale, shortcut captions
   left too little room in four columns and “Настроить” split mid-word. The grid
   switches to three columns when space or text scale requires it, and the two
   mix actions wrap onto separate rows as whole buttons. Primary button labels
   may use two centered lines. The 130% result is recorded in
   `android-ui-polish-font130-fixed.png`; the normal scale keeps the compact
   four-column grid and a single action row (`android-ui-polish-final-normal2.png`).
5. **Snackbars remained unnecessarily high over full-screen pages.** Their bottom
   inset now follows the visible app chrome: above the mini player and navigation
   normally, and close to the navigation gesture inset when a page or player
   covers those bars.

### Checks

- `:app:compileDebugKotlin` — passed.
- `:app:assembleDebug` and signed `:app:assembleRelease` — passed.
- Signed release APK installed over the existing 2.0.0 data with `adb install -r`;
  no uninstall or data reset was used. The APK is preserved as
  `qa/android-ui-polish-release.apk` and verifies with the release certificate
  SHA-256 `cfcba5ac8c1d8e59318bfce753b183e0ebc3baabc1fbc23da27ee05b4b5510ed`.
- Emulator: API 35 x86_64, 1080×2400 at 420 dpi (411×914 dp). System font scale was
  toggled to 1.3 for the large-text check and restored to 1.0 afterward.
- Physical-device behavior, 360 dp width, landscape, and TalkBack speech remain
  untested. The accessibility result above confirms roles and actions exposed in
  Android's accessibility tree, not real spoken feedback.

### Files changed in this follow-up

- `ui/CatalogScreens.kt` — horizontally scrollable artist releases.
- `ui/HomeScreen.kt` — adaptive shortcut grid, direct Settings route, wrapping mix
  actions, responsive primary-button labels.
- `ui/SettingsScreens.kt` — adjustable equalizer band semantics.
- `ui/App.kt` — snackbar inset follows visible chrome.
