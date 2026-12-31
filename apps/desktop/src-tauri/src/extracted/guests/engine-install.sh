#!/bin/sh
# Instala el motor de Linux de Danil en este huésped, sin conectarlo a la nube.
# Uso: engine-install.sh <url del binario> <sha256> <versión> <install.sh>
set -eu
url=$1 sha=$2 ver=$3 installer=$4
case "$(uname -m)" in
  x86_64|amd64) t=x86_64-unknown-linux-gnu ;;
  aarch64|arm64) t=aarch64-unknown-linux-gnu ;;
  *) echo "✗ Arquitectura $(uname -m) sin motor publicado" >&2; exit 2;;
esac
w=$(mktemp -d); trap 'rm -rf "$w"' EXIT
mkdir -p "$w/pkg/danil-host-$t" "$w/dist"
echo "PASO descargar"
curl -fL --retry 3 --progress-bar -o "$w/pkg/danil-host-$t/danil-engine" "$url"
echo "PASO verificar"
echo "$sha  $w/pkg/danil-host-$t/danil-engine" | sha256sum -c - >/dev/null
chmod 0755 "$w/pkg/danil-host-$t/danil-engine"
printf '%s\n' "$ver" > "$w/pkg/danil-host-$t/VERSION"
tar -C "$w/pkg" -czf "$w/dist/danil-host-$t.tar.gz" "danil-host-$t"
(cd "$w/dist" && sha256sum "danil-host-$t.tar.gz" > "danil-host-$t.tar.gz.sha256")
echo "PASO instalar"
DANIL_HOST_BASE_URL="file://$w/dist" sh "$installer" --no-connect
echo "PASO listo"
