# Third-party components

The unchanged engine files were copied from the user's existing Flowseal zapret-discord-youtube 1.9.8c installation. Their SHA256 hashes are recorded in `engine-manifest.json`.

- zapret / winws v72.9, by bol-van: MIT license. Source: https://github.com/bol-van/zapret, version tree: https://github.com/bol-van/zapret/tree/v72.9 . Flowseal configuration basis: https://github.com/Flowseal/zapret-discord-youtube . MIT and component attribution are reproduced in `zapret-flowseal.txt`.
- WinDivert.dll and WinDivert64.sys: unchanged upstream binaries. WinDivert is available under LGPL v3 or GPL v2. Source and terms: https://github.com/basil00/WinDivert . The DLL and driver have not been statically linked into a new executable and can be replaced in `engine/` (the local hash manifest then needs an intentional update).
- cygwin1.dll: unchanged Cygwin runtime. Cygwin's licensing information, exception, and source distribution information: https://cygwin.com/licensing.html and https://cygwin.com/install.html . No modifications to the runtime were made.

This personal portable package is not an upstream release, and the launcher does not claim authorship of these engines. Before public redistribution, provide the corresponding source and full license notices for the exact bundled WinDivert/Cygwin builds as required by their licenses.
