#!/usr/bin/env bash
# Automated Gate 2 (Linux): verify upgrading Danil Desk from a baseline release
# (e.g. 0.3.8 AppImage) to the candidate preserves the gnome-keyring Secret
# Service session in the exact service/username/JSON format used by `desk_auth`,
# inside Xvfb + dbus-run-session, without real credentials or network calls.
#
# Usage:
#   # Full AppImage upgrade (used by promote-update.yml):
#   bash apps/desktop/scripts/upgrade-session-gate-linux.sh \
#     --baseline ./Danil_0.3.8_amd64.AppImage \
#     --candidate-appimage ./Danil_0.3.9_amd64.AppImage
#
#   # PR smoke with freshly compiled candidate binary + real 0.3.8 AppImage:
#   bash apps/desktop/scripts/upgrade-session-gate-linux.sh \
#     --baseline ./Danil_0.3.8_amd64.AppImage \
#     --candidate-binary ./apps/desktop/src-tauri/target/debug/danil-desktop

set -euo pipefail

BASELINE=""
CANDIDATE_APPIMAGE=""
CANDIDATE_BINARY=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --baseline) BASELINE="$2"; shift 2 ;;
    --candidate-appimage) CANDIDATE_APPIMAGE="$2"; shift 2 ;;
    --candidate-binary) CANDIDATE_BINARY="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$BASELINE" ] || { [ -z "$CANDIDATE_APPIMAGE" ] && [ -z "$CANDIDATE_BINARY" ]; }; then
  echo "Usage: $0 --baseline <0.3.8.AppImage> (--candidate-appimage <cand.AppImage> | --candidate-binary <danil-desktop>)" >&2
  exit 2
fi

BASELINE=$(readlink -f "$BASELINE")
if [ -n "$CANDIDATE_APPIMAGE" ]; then
  CANDIDATE_APPIMAGE=$(readlink -f "$CANDIDATE_APPIMAGE")
fi
if [ -n "$CANDIDATE_BINARY" ]; then
  CANDIDATE_BINARY=$(readlink -f "$CANDIDATE_BINARY")
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

export HOME="$WORK/home"
export XDG_DATA_HOME="$HOME/.local/share"
export XDG_CONFIG_HOME="$HOME/.config"
export XDG_RUNTIME_DIR="$WORK/run"
mkdir -p "$HOME" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_RUNTIME_DIR" "$WORK/app"
chmod 0700 "$XDG_RUNTIME_DIR"

export BASELINE CANDIDATE_APPIMAGE CANDIDATE_BINARY WORK

dbus-run-session -- bash -euo pipefail -c '
  SERVICE="ai.danil.desktop.desk-session"
  FAMILY_ID="fam_upgrade_gate_linux"
  SYNTH_REFRESH="synthetic-upgrade-gate-linux-refresh-0001"
  SYNTH_SID="sid-upgrade-gate-linux-0001"
  SINGLE_REFRESH="synthetic-upgrade-gate-linux-single-0002"
  SINGLE_SID="sid-upgrade-gate-linux-0002"

  # Start & unlock an ephemeral gnome-keyring secrets daemon inside this dbus session.
  eval "$(printf "danil-upgrade-gate-ephemeral\n" | gnome-keyring-daemon --replace --unlock --components=secrets --daemonize)"
  export GNOME_KEYRING_CONTROL

  # 1. Install real baseline AppImage (0.3.8) and verify it boots cleanly under Xvfb.
  APP_PATH="$WORK/app/Danil.AppImage"
  cp "$BASELINE" "$APP_PATH"
  chmod +x "$APP_PATH"
  out=$(timeout 60s xvfb-run -a "$APP_PATH" --appimage-extract-and-run --external-host 2>&1 || true)
  echo "$out" | grep -q invalid_request || {
    echo "::error::Baseline AppImage did not boot cleanly under Xvfb: $out"
    exit 1
  }
  echo "Baseline AppImage verified under Xvfb."

  # 2. Seed synthetic Desk session into gnome-keyring (exact keyring 3.6 attributes: service + username).
  INDEX_JSON="{\"version\":1,\"items\":[{\"family\":\"${FAMILY_ID}\",\"email\":\"prueba@acme.example\",\"contexts\":[]}],\"default_family\":\"${FAMILY_ID}\"}"
  STORED_JSON="{\"version\":1,\"refresh_token\":\"${SYNTH_REFRESH}\",\"sid\":\"${SYNTH_SID}\"}"

  printf "%s" "$INDEX_JSON" | secret-tool store --label="danil-upgrade-index" service "$SERVICE" username "sessions-index"
  printf "%s" "$STORED_JSON" | secret-tool store --label="danil-upgrade-family" service "$SERVICE" username "session:${FAMILY_ID}"

  # Sanity check readback from gnome-keyring before upgrade
  got=$(secret-tool lookup service "$SERVICE" username "session:${FAMILY_ID}")
  [ "$got" = "$STORED_JSON" ] || { echo "::error::gnome-keyring readback mismatch before upgrade"; exit 1; }
  echo "Seeded synthetic Desk session in gnome-keyring ($SERVICE)."

  run_probe() {
    local out_file="$1"
    rm -f "$out_file"
    if [ -n "$CANDIDATE_APPIMAGE" ]; then
      timeout 60s xvfb-run -a "$APP_PATH" --appimage-extract-and-run --check-desk-session "$out_file"
    else
      timeout 60s xvfb-run -a "$CANDIDATE_BINARY" --check-desk-session "$out_file"
    fi
  }

  # 3. Upgrade AppImage in place (when testing real packaged candidate)
  if [ -n "$CANDIDATE_APPIMAGE" ]; then
    cp "$CANDIDATE_APPIMAGE" "$APP_PATH.new"
    chmod +x "$APP_PATH.new"
    mv -f "$APP_PATH.new" "$APP_PATH"
    echo "Upgraded AppImage in place: $APP_PATH"
  fi

  # 4. Case A: Verify candidate reads seeded multi-family session from gnome-keyring
  OUT1="$WORK/probe1.json"
  run_probe "$OUT1"
  cat "$OUT1"
  python3 - "$OUT1" "$SERVICE" "$FAMILY_ID" "$SYNTH_REFRESH" "$SYNTH_SID" << "PY"
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, fam_id, secret, sid = sys.argv[2:6]
assert secret not in raw and sid not in raw, "SECURITY VIOLATION: secret/sid leaked in output"
data = json.loads(raw)
assert data["identifier"] == "ai.danil.desktop", data
assert data["service"] == service, data
assert data["default_family"] == fam_id, data
assert data["has_stored_session"] is True, data
assert any(f["family"] == fam_id and f["has_stored_session"] is True for f in data["families"]), data
print("PASS Case A: Linux upgrade preserved multi-family session and candidate read it cleanly.")
PY

  # 5. Case B: Verify single-slot `danil` credential migrates cleanly on candidate
  secret-tool clear service "$SERVICE" username "sessions-index" || true
  secret-tool clear service "$SERVICE" username "session:${FAMILY_ID}" || true
  SINGLE_JSON="{\"version\":1,\"refresh_token\":\"${SINGLE_REFRESH}\",\"sid\":\"${SINGLE_SID}\"}"
  printf "%s" "$SINGLE_JSON" | secret-tool store --label="danil-upgrade-single" service "$SERVICE" username "danil"

  OUT2="$WORK/probe2.json"
  run_probe "$OUT2"
  cat "$OUT2"
  python3 - "$OUT2" "$SERVICE" "$SINGLE_REFRESH" "$SINGLE_SID" << "PY"
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, secret, sid = sys.argv[2:5]
assert secret not in raw and sid not in raw, "SECURITY VIOLATION: single-slot secret/sid leaked"
data = json.loads(raw)
assert data["service"] == service, data
assert data["has_stored_session"] is True, data
assert len(data["families"]) >= 1 and data["families"][0]["has_stored_session"] is True, data
print("PASS Case B: Candidate migrated and read single-slot danil session from gnome-keyring.")
PY
'
