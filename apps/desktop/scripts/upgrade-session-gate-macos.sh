#!/usr/bin/env bash
# Automated Gate 2 (macOS): verify upgrading Danil Desk from v0.3.7 -> candidate
# preserves/migrates the macOS Keychain session in the exact service and record
# format used by `desk_auth`, using an isolated ephemeral keychain (never
# touches the user's real login keychain), without real credentials or network calls.
#
# Usage:
#   # Full app bundle upgrade (used by promote-update.yml):
#   bash apps/desktop/scripts/upgrade-session-gate-macos.sh \
#     --legacy-baseline ./Danil-0.3.7.app.tar.gz \
#     --candidate-tarball ./Danil.app.tar.gz
#
#   # PR smoke with freshly compiled candidate binary + real v0.3.7 bundle:
#   bash apps/desktop/scripts/upgrade-session-gate-macos.sh \
#     --legacy-baseline ./Danil-0.3.7.app.tar.gz \
#     --candidate-binary ./apps/desktop/src-tauri/target/debug/danil-desktop

set -euo pipefail

if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  echo "Refusing to run macOS default-keychain gate outside GitHub Actions (GITHUB_ACTIONS != 'true')." >&2
  exit 1
fi

LEGACY_BASELINE=""
CANDIDATE_TARBALL=""
CANDIDATE_BINARY=""
UPDATE_RS="apps/desktop/src-tauri/src/extracted/update.rs"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --legacy-baseline) LEGACY_BASELINE="$2"; shift 2 ;;
    --candidate-tarball) CANDIDATE_TARBALL="$2"; shift 2 ;;
    --candidate-binary) CANDIDATE_BINARY="$2"; shift 2 ;;
    --update-rs) UPDATE_RS="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$CANDIDATE_TARBALL" ] && [ -z "$CANDIDATE_BINARY" ]; then
  echo "Usage: $0 [--legacy-baseline <0.3.7.app.tar.gz>] (--candidate-tarball <Danil.app.tar.gz> | --candidate-binary <danil-desktop>)" >&2
  exit 2
fi

LEGACY_ID=$(python3 - "$UPDATE_RS" << 'PY'
import re, sys
src = open(sys.argv[1], encoding="utf-8").read()
m = re.search(r'LEGACY_IDENTITY:\s*&str\s*=\s*"([^"]+)"', src)
assert m, f"LEGACY_IDENTITY not found in {sys.argv[1]}"
print(m.group(1))
PY
)
SERVICE="ai.danil.desktop.desk-session"
LEGACY_SERVICE="${LEGACY_ID}.desk-session"

WORK=$(mktemp -d)
KC_PATH="$WORK/danil-upgrade-gate.keychain-db"
KC_PASS="danil-upgrade-gate-ephemeral"
ORIG_DEFAULT_KC=$(security default-keychain -d user 2>/dev/null | tr -d ' "' || true)
ORIG_SEARCH_LIST=$(security list-keychains -d user 2>/dev/null | tr -d '"' | awk '{$1=$1};1' || true)

cleanup() {
  if [ -n "$ORIG_SEARCH_LIST" ]; then
    # shellcheck disable=SC2086
    security list-keychains -d user -s $ORIG_SEARCH_LIST >/dev/null 2>&1 || true
  fi
  if [ -n "$ORIG_DEFAULT_KC" ]; then
    security default-keychain -d user -s "$ORIG_DEFAULT_KC" >/dev/null 2>&1 || true
  fi
  security delete-keychain "$KC_PATH" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

run_timed() {
  local secs="$1"
  shift
  python3 - "$secs" "$@" << 'PY'
import subprocess, sys
secs = float(sys.argv[1])
cmd = sys.argv[2:]
try:
    p = subprocess.run(cmd, timeout=secs)
    sys.exit(p.returncode)
except subprocess.TimeoutExpired:
    print(f"::error::Command timed out after {secs}s: {' '.join(cmd)}", file=sys.stderr)
    sys.exit(124)
PY
}

# Create and activate an isolated ephemeral macOS keychain so real keychains are never touched.
run_timed 30 security create-keychain -p "$KC_PASS" "$KC_PATH"
run_timed 30 security set-keychain-settings -t 3600 -u "$KC_PATH"
run_timed 30 security unlock-keychain -p "$KC_PASS" "$KC_PATH"
run_timed 30 security list-keychains -d user -s "$KC_PATH"
run_timed 30 security default-keychain -d user -s "$KC_PATH"

if [ -n "$LEGACY_BASELINE" ]; then
  mkdir -p "$WORK/baseline"
  tar xzf "$LEGACY_BASELINE" -C "$WORK/baseline"
  out37=$("$WORK/baseline/Danil.app/Contents/MacOS/danil-desktop" --external-host 2>&1 || true)
  echo "$out37" | grep -q invalid_request || {
    echo "::error::Baseline 0.3.7 Danil.app did not boot cleanly on macOS: $out37"
    exit 1
  }
  echo "Baseline 0.3.7 Danil.app verified on macOS."
fi

if [ -n "$CANDIDATE_TARBALL" ]; then
  mkdir -p "$WORK/candidate"
  tar xzf "$CANDIDATE_TARBALL" -C "$WORK/candidate"
  PROBE_BIN="$WORK/candidate/Danil.app/Contents/MacOS/danil-desktop"
else
  PROBE_BIN="$CANDIDATE_BINARY"
fi
[ -x "$PROBE_BIN" ] || { echo "::error::Candidate binary not executable: $PROBE_BIN"; exit 1; }

kc_clear_all() {
  for svc in "$SERVICE" "$LEGACY_SERVICE"; do
    for acc in "sessions-index" "danil" "session:fam_upgrade_gate_macos" "session:fam_legacy_037_macos"; do
      security delete-generic-password -s "$svc" -a "$acc" "$KC_PATH" >/dev/null 2>&1 || true
    done
  done
}

# ── Case A: current service preserved ────────────────────────────────────────
FAMILY_ID="fam_upgrade_gate_macos"
SYNTH_REFRESH="synthetic-upgrade-gate-macos-refresh-0001"
SYNTH_SID="sid-upgrade-gate-macos-0001"
INDEX_JSON="{\"version\":1,\"items\":[{\"family\":\"${FAMILY_ID}\",\"email\":\"prueba@acme.example\",\"contexts\":[]}],\"default_family\":\"${FAMILY_ID}\"}"
STORED_JSON="{\"version\":1,\"refresh_token\":\"${SYNTH_REFRESH}\",\"sid\":\"${SYNTH_SID}\"}"

security add-generic-password -U -A -s "$SERVICE" -a "sessions-index" -w "$INDEX_JSON" "$KC_PATH"
security add-generic-password -U -A -s "$SERVICE" -a "session:${FAMILY_ID}" -w "$STORED_JSON" "$KC_PATH"

OUT1="$WORK/probe1.json"
run_timed 45 "$PROBE_BIN" --check-desk-session "$OUT1"
cat "$OUT1"
python3 - "$OUT1" "$SERVICE" "$FAMILY_ID" "$SYNTH_REFRESH" "$SYNTH_SID" << 'PY'
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, fam_id, secret, sid = sys.argv[2:6]
assert secret not in raw and sid not in raw and "prueba@acme.example" not in raw, "SECURITY VIOLATION"
data = json.loads(raw)
assert data["identifier"] == "ai.danil.desktop", data
assert data["service"] == service, data
assert data["default_family"] == fam_id, data
assert data["has_stored_session"] is True, data
assert any(f["family"] == fam_id and f["has_stored_session"] is True for f in data["families"]), data
print("PASS Case A (current service -> candidate): macOS preserved multi-family session.")
PY

# ── Case B: single-slot `danil` credential migration ─────────────────────────
kc_clear_all
SINGLE_REFRESH="synthetic-upgrade-gate-macos-single-0002"
SINGLE_SID="sid-upgrade-gate-macos-0002"
SINGLE_JSON="{\"version\":1,\"refresh_token\":\"${SINGLE_REFRESH}\",\"sid\":\"${SINGLE_SID}\"}"
security add-generic-password -U -A -s "$SERVICE" -a "danil" -w "$SINGLE_JSON" "$KC_PATH"

OUT2="$WORK/probe2.json"
run_timed 45 "$PROBE_BIN" --check-desk-session "$OUT2"
cat "$OUT2"
SINGLE_FAM=$(python3 - "$OUT2" "$SERVICE" "$SINGLE_REFRESH" "$SINGLE_SID" << 'PY'
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, secret, sid = sys.argv[2:5]
assert secret not in raw and sid not in raw, "SECURITY VIOLATION"
data = json.loads(raw)
assert data["service"] == service, data
assert data["has_stored_session"] is True, data
assert len(data["families"]) >= 1 and data["families"][0]["has_stored_session"] is True, data
print(data["families"][0]["family"])
PY
)
security delete-generic-password -s "$SERVICE" -a "session:${SINGLE_FAM}" "$KC_PATH" >/dev/null 2>&1 || true
echo "PASS Case B (single-slot): macOS candidate migrated and read single-slot danil session."

# ── Case C: 0.3.7 -> candidate (legacy keychain service migration #1661) ─────
kc_clear_all
LEGACY_FAM_ID="fam_legacy_037_macos"
LEGACY_REFRESH="synthetic-upgrade-gate-macos-legacy-0003"
LEGACY_SID="sid-upgrade-gate-macos-legacy-0003"
LEG_INDEX="{\"version\":1,\"items\":[{\"family\":\"${LEGACY_FAM_ID}\",\"email\":\"legado@acme.example\",\"contexts\":[]}],\"default_family\":\"${LEGACY_FAM_ID}\"}"
LEG_STORED="{\"version\":1,\"refresh_token\":\"${LEGACY_REFRESH}\",\"sid\":\"${LEGACY_SID}\"}"

security add-generic-password -U -A -s "$LEGACY_SERVICE" -a "sessions-index" -w "$LEG_INDEX" "$KC_PATH"
security add-generic-password -U -A -s "$LEGACY_SERVICE" -a "session:${LEGACY_FAM_ID}" -w "$LEG_STORED" "$KC_PATH"

OUT3="$WORK/probe3.json"
run_timed 45 "$PROBE_BIN" --check-desk-session "$OUT3"
cat "$OUT3"
python3 - "$OUT3" "$SERVICE" "$LEGACY_FAM_ID" "$LEGACY_REFRESH" "$LEGACY_SID" << 'PY'
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, fam_id, secret, sid = sys.argv[2:6]
assert secret not in raw and sid not in raw and "legado@acme.example" not in raw, "SECURITY VIOLATION"
data = json.loads(raw)
assert data["service"] == service, data
assert data["default_family"] == fam_id, data
assert data["has_stored_session"] is True, data
assert any(f["family"] == fam_id and f["has_stored_session"] is True for f in data["families"]), data
PY
# Metadata-only checks (never pass `-w` to `security` for items written by `danil-desktop`,
# which would trigger a headless macOS Keychain ACL prompt).
run_timed 30 security find-generic-password -s "$SERVICE" -a "session:${LEGACY_FAM_ID}" "$KC_PATH" >/dev/null
if run_timed 30 security find-generic-password -s "$LEGACY_SERVICE" -a "session:${LEGACY_FAM_ID}" "$KC_PATH" >/dev/null 2>&1; then
  echo "::error::Legacy credential was not deleted after migration from $LEGACY_SERVICE"
  exit 1
fi
# Re-run the candidate probe now that the legacy service is empty to prove target readback works.
OUT4="$WORK/probe4.json"
run_timed 45 "$PROBE_BIN" --check-desk-session "$OUT4"
cat "$OUT4"
python3 - "$OUT4" "$SERVICE" "$LEGACY_FAM_ID" "$LEGACY_REFRESH" "$LEGACY_SID" << 'PY'
import json, sys
raw = open(sys.argv[1], encoding="utf-8").read()
service, fam_id, secret, sid = sys.argv[2:6]
assert secret not in raw and sid not in raw, "SECURITY VIOLATION"
data = json.loads(raw)
assert data["service"] == service and data["default_family"] == fam_id and data["has_stored_session"] is True, data
assert any(f["family"] == fam_id and f["has_stored_session"] is True for f in data["families"]), data
PY
echo "PASS Case C (0.3.7 -> candidate): macOS legacy keychain migrated, legacy deleted, and target readback verified."
