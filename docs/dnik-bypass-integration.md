# Dnik-Bypass in Pulse

Pulse 0.5.3 bundles the Windows-only Dnik-Bypass profile as an optional
adapter. On first use, an elevated helper verifies every bundled file against
SHA-256 values compiled into the application, then stages that verified copy
under ProgramData in the PulseBypass folder. The protected tree is owned by
Administrators and grants write access only to SYSTEM and Administrators.
Other local users can read and execute it, while Pulse's ordinary process can
run status checks without elevation. A modified installer resource or an
existing user-controlled copy cannot authorize execution.

Session state and engine logs live in ProgramData/PulseBypass/runtime. The
small stop request lives in Pulse's normal roaming data folder, so stopping a
running adapter does not need another UAC prompt. Pulse never executes
PowerShell, winws.exe, or configuration files from the user-writable folder.

The switch is in Settings -> System -> Network bypass for Pulse and is off by
default. After enabling it once, Pulse starts the adapter on later launches.
Enabling it starts the auto-tls profile and may show the normal Windows
administrator prompt. Pulse passes its own process id and start time to the
worker, and the elevated helper verifies that both still identify the running
Pulse executable before staging files. If Pulse closes or is terminated, the
worker stops and restores the previous zapret service. A second winws process
or a changed service configuration causes startup to abort instead of taking
over the connection.

The adapter is system-wide for the domains listed by Dnik-Bypass; Windows does
not provide a way for this WinDivert profile to affect only the Pulse process.
It therefore stays opt-in. It is a network route helper, not a VPN, SoundCloud
credential provider, or audio cache. Pulse no longer embeds a default gateway:
the normal path uses personal SoundCloud keys when present and a keyless public
web fallback otherwise. The bundled domain list includes the SoundCloud API,
authentication, CDN and media-streaming hosts needed by those routes. A
self-hosted Pulse Gateway can still be selected explicitly at build time, but
it is no longer required for local SoundCloud playback.

The same shared frontend and Rust backend remain used on Windows and macOS.
The Windows bundle contains dnik-bypass/; macOS builds do not include or call
the adapter and continue to build without WinDivert.

The bundled engine and third-party license/source notices are kept under
src-tauri/resources/Dnik-Bypass/licenses and engine-manifest.json. Public
redistribution still requires the corresponding source and complete notices
for the exact bundled WinDivert and Cygwin builds, as recorded in
licenses/THIRD-PARTY.md.
