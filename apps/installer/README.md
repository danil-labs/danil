# @danil-labs/desktop

Install **Danil**, the desktop app, with one command:

```bash
npx @danil-labs/desktop
```

It needs Node 18 or newer and works on Windows x64, macOS (Apple Silicon) and
Linux x86_64. You can also download the installers from
[danil.ai/download](https://danil.ai/download/).

## What it does

1. Detects your operating system and architecture.
2. Reads the current stable version for that system, the same one the installed
   app updates to.
3. Downloads it to a temporary folder.
4. **Verifies its signature before running or copying anything.** If it does not
   match, the download is deleted and the command stops.
5. Windows: launches the installer. macOS: puts the app in `/Applications` (or in
   your user's `Applications` folder). Linux: leaves an executable AppImage at
   `~/Applications/Danil.AppImage`.

From then on, Danil updates itself.

On Linux, the AppImage needs `libfuse2` (Ubuntu: `sudo apt install libfuse2`).
Without it, run it with `--appimage-extract-and-run`.

## Options

| Option | Effect |
|---|---|
| `-n`, `--dry-run` | Download and verify, but do not install or run anything. |
| `-h`, `--help` | Show the help. |

---

## En español

Instala **Danil**, la app de escritorio, con `npx @danil-labs/desktop`. Descarga la
versión estable de tu sistema, comprueba su firma antes de ejecutar o copiar nada
y la instala. Después, Danil se actualiza solo. Los mensajes salen en español si
tu sistema está en español.
