# Descargas del escritorio: qué sirve danil.ai/download/

Las descargas del escritorio viven en `https://danil.ai/download/`. Este
documento describe las rutas públicas que sirve `danil.ai` y los artefactos que
publica `.github/workflows/publish.yml`.

## Lo que publica cada release

`.github/workflows/publish.yml` sube a `github.com/danil-labs/danil/releases/download/v<versión>/`
(siempre en staging como prerelease, uno o los tres SO a la vez):

| Archivo estable | Para quién | Manifiesto por SO |
|---|---|---|
| `Danil-Windows-Setup.exe` | Windows 10/11, 64 bits | `latest-windows.json` |
| `Danil-macOS.dmg` | macOS (Apple Silicon) | `latest-darwin.json` |
| `Danil-Linux-x86_64.AppImage` | Linux x86_64 | `latest-linux.json` |

También sube los artefactos versionados (`Danil_<v>_x64-setup.exe`,
`Danil_<v>_aarch64.dmg`, `Danil_<v>_amd64.AppImage`, `Danil.app.tar.gz` con
sus `.sig`) y, cuando se construyen las tres plataformas juntas, `latest.json`
combinado para copias anteriores a `updater-stable`. Por compatibilidad con
enlaces previos, también sube copias byte a byte con el prefijo heredado.

## Puntero por SO (`updater-stable`)

La promoción y el rollback se hacen por SO con
`.github/workflows/promote-update.yml` hacia la release fija `updater-stable`
(`--latest=false`). Cada SO mantiene en `updater-stable`:

- Su manifiesto (`latest-darwin.json`, `latest-windows.json`, `latest-linux.json`),
  que apunta al binario firmado e inmutable dentro de `releases/download/v<versión>/`.
- Sus alias de descarga sin versión (`Danil-*` y sus copias de compatibilidad).

Promover macOS a una versión nueva actualiza únicamente `latest-darwin.json` y
los alias de macOS en `updater-stable`, sin tocar Windows ni Linux.

## Rutas que sirve danil.ai

| Ruta | Respuesta |
|---|---|
| `https://danil.ai/download/` | Página de descarga con los tres instaladores |
| `https://danil.ai/download/Danil-Windows-Setup.exe` | `302` → `https://github.com/danil-labs/danil/releases/download/updater-stable/Danil-Windows-Setup.exe` |
| `https://danil.ai/download/Danil-macOS.dmg` | `302` → `…/releases/download/updater-stable/Danil-macOS.dmg` |
| `https://danil.ai/download/Danil-Linux-x86_64.AppImage` | `302` → `…/releases/download/updater-stable/Danil-Linux-x86_64.AppImage` |

Usa `302` y no `301` para los archivos: el destino cambia con cada promoción, y
un `301` lo guarda el navegador en caché. Las redirecciones de rutas heredadas
en `danil.ai` apuntan a `https://danil.ai/download/` (`301`) y a los
instaladores `Danil-*` equivalentes (`302`).

## Lo que no pasa por aquí

- **El updater de la app instalada** lee
  `github.com/danil-labs/danil/releases/download/updater-stable/latest-{{target}}.json`,
  fijado dentro de cada binario (`src-tauri/tauri.conf.json`).
- **La web** vive en `app.danil.ai` (producción) y `alfa.danil.ai` (integración `dev`).

## Comprobación tras promover

```sh
for f in Danil-Windows-Setup.exe Danil-macOS.dmg Danil-Linux-x86_64.AppImage; do
  curl -fsSIL -o /dev/null -w "%{http_code} %{url_effective}\n" "https://danil.ai/download/$f"
done
for target in darwin windows linux; do
  curl -fsSL "https://github.com/danil-labs/danil/releases/download/updater-stable/latest-${target}.json" | jq -r '"'"$target"': \(.version)"'
done
```

Cada archivo debe terminar en `200` con una URL de `objects.githubusercontent.com`
(o `release-assets.githubusercontent.com`).
