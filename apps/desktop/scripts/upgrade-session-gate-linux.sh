#!/usr/bin/env bash
# Automated Gate 2 (Linux): verify upgrading Danil Desk from baseline releases
# (0.3.8 -> candidate AND 0.3.7 -> candidate with legacy #1661 keyring
# migration) preserves/migrates the gnome-keyring Secret Service session in the
# exact service/username/JSON format used by `desk_auth`, inside Xvfb +
# dbus-run-session, without real credentials or network calls.
#
# Usage:
#   # Full AppImage upgrade (used by promote-update.yml):
#   bash apps/desktop/scripts/upgrade-session-gate-linux.sh \
#     --baseline ./Danil_0.3.8_amd64.AppImage \
#     --legacy-baseline ./Danil_0.3.7_amd64.AppImage \
#     --candidate-appimage ./Danil_0.3.9_amd64.AppImage
#
#   # PR smoke with freshly compiled candidate binary + real 0.3.8 & 0.3.7 AppImages:
#   bash apps/desktop/scripts/upgrade-session-gate-linux.sh \
#     --baseline ./Danil_0.3.8_amd64.AppImage \
#     --legacy-baseline ./Danil_0.3.7_amd64.AppImage \
#     --candidate-binary ./apps/desktop/src-tauri/target/debug/danil-desktop

set -euo pipefail

BASELINE=""
LEGACY_BASELINE=""
CANDIDATE_APPIMAGE=""
CANDIDATE_BINARY=""
UPDATE_RS="apps/desktop/src-tauri/src/extracted/update.rs"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --baseline) BASELINE="$2"; shift 2 ;;
    --legacy-baseline) LEGACY_BASELINE="$2"; shift 2 ;;
    --candidate-appimage) CANDIDATE_APPIMAGE="$2"; shift 2 ;;
    --candidate-binary) CANDIDATE_BINARY="$2"; shift 2 ;;
    --update-rs) UPDATE_RS="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$BASELINE" ] || { [ -z "$CANDIDATE_APPIMAGE" ] && [ -z "$CANDIDATE_BINARY" ]; }; then
  echo "Usage: $0 --baseline <0.3.8.AppImage> [--legacy-baseline <0.3.7.AppImage>] (--candidate-appimage <cand.AppImage> | --candidate-binary <danil-desktop>)" >&2
  exit 2
fi

BASELINE=$(readlink -f "$BASELINE")
if [ -n "$LEGACY_BASELINE" ]; then
  LEGACY_BASELINE=$(readlink -f "$LEGACY_BASELINE")
fi
if [ -n "$CANDIDATE_APPIMAGE" ]; then
  CANDIDATE_APPIMAGE=$(readlink -f "$CANDIDATE_APPIMAGE")
fi
if [ -n "$CANDIDATE_BINARY" ]; then
  CANDIDATE_BINARY=$(readlink -f "$CANDIDATE_BINARY")
fi

LEGACY_ID=$(python3 - "$UPDATE_RS" << 'PY'
import re, sys
src = open(sys.argv[1], encoding="utf-8").read()
m = re.search(r'LEGACY_IDENTITY:\s*&str\s*=\s*"([^"]+)"', src)
assert m, f"LEGACY_IDENTITY not found in {sys.argv[1]}"
print(m.group(1))
PY
)
LEGACY_SERVICE="${LEGACY_ID}.desk-session"

WORK=$(mktemp -d)
cleanup_work() {
  if [ -d "$WORK/run/doc" ]; then
    fusermount3 -u "$WORK/run/doc" 2>/dev/null || fusermount -u "$WORK/run/doc" 2>/dev/null || true
  fi
  rm -rf "$WORK" 2>/dev/null || true
}
trap cleanup_work EXIT

export HOME="$WORK/home"
export XDG_DATA_HOME="$HOME/.local/share"
export XDG_CONFIG_HOME="$HOME/.config"
export XDG_RUNTIME_DIR="$WORK/run"
mkdir -p "$HOME" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_RUNTIME_DIR" "$WORK/app"
chmod 0700 "$XDG_RUNTIME_DIR"

unset GNOME_KEYRING_CONTROL GNOME_KEYRING_PID DBUS_SESSION_BUS_ADDRESS || true
export BASELINE LEGACY_BASELINE CANDIDATE_APPIMAGE CANDIDATE_BINARY LEGACY_SERVICE WORK

dbus-run-session -- bash -euo pipefail -c '
  unset GNOME_KEYRING_CONTROL GNOME_KEYRING_PID || true
  SERVICE="ai.danil.desktop.desk-session"
  FAMILY_ID="fam_upgrade_gate_linux"
  SYNTH_REFRESH="synthetic-upgrade-gate-linux-refresh-0001"
  SYNTH_SID="sid-upgrade-gate-linux-0001"
  SINGLE_REFRESH="synthetic-upgrade-gate-linux-single-0002"
  SINGLE_SID="sid-upgrade-gate-linux-0002"
  LEGACY_FAM_ID="fam_legacy_037_linux"
  LEGACY_REFRESH="synthetic-upgrade-gate-linux-legacy-0003"
  LEGACY_SID="sid-upgrade-gate-linux-legacy-0003"

  # Start & unlock an ephemeral gnome-keyring secrets daemon inside this dbus session.
  eval "$(printf "danil-upgrade-gate-ephemeral\n" | gnome-keyring-daemon --replace --unlock --components=secrets --daemonize)"
  export GNOME_KEYRING_CONTROL

  run_probe() {
    local out_file="$1"
    rm -f "$out_file"
    if [ -n "$CANDIDATE_APPIMAGE" ]; then
      timeout 60s xvfb-run -a "$APP_PATH" --appimage-extract-and-run --check-desk-session "$out_file"
    else
      timeout 60s xvfb-run -a "$CANDIDATE_BINARY" --check-desk-session "$out_file"
    fi
  }

  # ── Case A: 0.3.8 -> candidate (current service preserved) ───────────────
  APP_PATH="$WORK/app/Danil.AppImage"
  cp "$BASELINE" "$APP_PATH"
  chmod +x "$APP_PATH"
  out=$(timeout 60s xvfb-run -a "$APP_PATH" --appimage-extract-and-run --external-host 2>&1 || true)
  echo "$out" | grep -q invalid_request || {
    echo "::error::Baseline 0.3.8 AppImage did not boot cleanly under Xvfb: $out"
    exit 1
  }
  echo "Baseline 0.3.8 AppImage verified under Xvfb."

  INDEX_JSON="{\"version\":1,\"items\":[{\"family\":\"${FAMILY_ID}\",\"email\":\"prueba@acme.example\",\"contexts\":[]}],\"default_family\":\"${FAMILY_ID}\"}"
  STORED_JSON="{\"version\":1,\"refresh_token\":\"${SYNTH_REFRESH}\",\"sid\":\"${SYNTH_SID}\"}"

  printf "%s" "$INDEX_JSON" | secret-tool store --label="danil-upgrade-index" service "$SERVICE" username "sessions-index"
  printf "%s" "$STORED_JSON" | secret-tool store --label="danil-upgrade-family" service "$SERVICE" username "session:${FAMILY_ID}"

  got=$(secret-tool lookup service "$SERVICE" username "session:${FAMILY_ID}")
  [ "$got" = "$STORED_JSON" ] || { echo "::error::gnome-keyring readback mismatch before upgrade"; exit 1; }

  if [ -n "$CANDIDATE_APPIMAGE" ]; then
    cp "$CANDIDATE_APPIMAGE" "$APP_PATH.new"
    chmod +x "$APP_PATH.new"
    mv -f "$APP_PATH.new" "$APP_PATH"
    echo "Upgraded AppImage in place (0.3.8 -> candidate)."
  fi

  OUT1="$WORK/probe1.json"
  run_probe "$OUT1"
  cat "$OUT1"
  python3 - "$OUT1" "$SERVICE" "$FAMILY_ID" "$SYNTH_REFRESH" "$SYNTH_SID" << "PY"
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, fam_id, secret, sid = sys.argv[2:6]
assert secret not in raw and sid not in raw, "SECURITY VIOLATION: secret/sid leaked"
data = json.loads(raw)
assert data["identifier"] == "ai.danil.desktop", data
assert data["service"] == service, data
assert data["default_family"] == fam_id, data
assert data["has_stored_session"] is True, data
assert any(f["family"] == fam_id and f["has_stored_session"] is True for f in data["families"]), data
print("PASS Case A (0.3.8 -> candidate): Linux upgrade preserved multi-family session.")
PY

  # ── Case B: single-slot `danil` credential migration ─────────────────────
  secret-tool clear service "$SERVICE" username "sessions-index" || true
  secret-tool clear service "$SERVICE" username "session:${FAMILY_ID}" || true
  SINGLE_JSON="{\"version\":1,\"refresh_token\":\"${SINGLE_REFRESH}\",\"sid\":\"${SINGLE_SID}\"}"
  printf "%s" "$SINGLE_JSON" | secret-tool store --label="danil-upgrade-single" service "$SERVICE" username "danil"

  OUT2="$WORK/probe2.json"
  run_probe "$OUT2"
  cat "$OUT2"
  SINGLE_FAM=$(python3 - "$OUT2" "$SERVICE" "$SINGLE_REFRESH" "$SINGLE_SID" << "PY"
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, secret, sid = sys.argv[2:5]
assert secret not in raw and sid not in raw, "SECURITY VIOLATION: single-slot secret/sid leaked"
data = json.loads(raw)
assert data["service"] == service, data
assert data["has_stored_session"] is True, data
assert len(data["families"]) >= 1 and data["families"][0]["has_stored_session"] is True, data
print(data["families"][0]["family"])
PY
)
  echo "PASS Case B (single-slot): Candidate migrated and read single-slot danil session."

  # ── Case C: 0.3.7 -> candidate (legacy keychain service migration #1661) ─
  secret-tool clear service "$SERVICE" username "sessions-index" || true
  secret-tool clear service "$SERVICE" username "session:${SINGLE_FAM}" || true
  secret-tool clear service "$SERVICE" username "danil" || true

  if [ -n "$LEGACY_BASELINE" ]; then
    cp "$LEGACY_BASELINE" "$APP_PATH"
    chmod +x "$APP_PATH"
    out37=$(timeout 60s xvfb-run -a "$APP_PATH" --appimage-extract-and-run --external-host 2>&1 || true)
    echo "$out37" | grep -q invalid_request || {
      echo "::error::Baseline 0.3.7 AppImage did not boot cleanly under Xvfb: $out37"
      exit 1
    }
    echo "Baseline 0.3.7 AppImage verified under Xvfb."
  fi

  LEG_INDEX="{\"version\":1,\"items\":[{\"family\":\"${LEGACY_FAM_ID}\",\"email\":\"legado@acme.example\",\"contexts\":[]}],\"default_family\":\"${LEGACY_FAM_ID}\"}"
  LEG_STORED="{\"version\":1,\"refresh_token\":\"${LEGACY_REFRESH}\",\"sid\":\"${LEGACY_SID}\"}"
  printf "%s" "$LEG_INDEX" | secret-tool store --label="danil-legacy-index" service "$LEGACY_SERVICE" username "sessions-index"
  printf "%s" "$LEG_STORED" | secret-tool store --label="danil-legacy-family" service "$LEGACY_SERVICE" username "session:${LEGACY_FAM_ID}"

  if [ -n "$CANDIDATE_APPIMAGE" ]; then
    cp "$CANDIDATE_APPIMAGE" "$APP_PATH.new"
    chmod +x "$APP_PATH.new"
    mv -f "$APP_PATH.new" "$APP_PATH"
    echo "Upgraded AppImage in place (0.3.7 -> candidate)."
  fi

  OUT3="$WORK/probe3.json"
  run_probe "$OUT3"
  cat "$OUT3"
  python3 - "$OUT3" "$SERVICE" "$LEGACY_FAM_ID" "$LEGACY_REFRESH" "$LEGACY_SID" << "PY"
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, fam_id, secret, sid = sys.argv[2:6]
assert secret not in raw and sid not in raw, "SECURITY VIOLATION: legacy secret/sid leaked"
data = json.loads(raw)
assert data["service"] == service, data
assert data["default_family"] == fam_id, data
assert data["has_stored_session"] is True, data
assert any(f["family"] == fam_id and f["has_stored_session"] is True for f in data["families"]), data
PY
  migrated=$(secret-tool lookup service "$SERVICE" username "session:${LEGACY_FAM_ID}")
  [ "$migrated" = "$LEG_STORED" ] || { echo "::error::Migrated credential missing from target service $SERVICE"; exit 1; }
  if secret-tool lookup service "$LEGACY_SERVICE" username "session:${LEGACY_FAM_ID}" >/dev/null 2>&1; then
    echo "::error::Legacy credential was not deleted after migration from $LEGACY_SERVICE"
    exit 1
  fi
  echo "PASS Case C (0.3.7 -> candidate): Legacy keychain migrated byte-for-byte and cleaned up."
'
