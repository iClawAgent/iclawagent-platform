# Shared helpers for oracle/*.sh. Sourced, not executed.
# Loads ../poc.env (operator values) and ../poc.state (OCIDs created by earlier steps).

POC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
POC_ENV="${POC_ENV:-$POC_DIR/poc.env}"
POC_STATE="${POC_STATE:-$POC_DIR/poc.state}"

[ -f "$POC_ENV" ] || { echo "找不到 $POC_ENV，請先 cp poc.env.example poc.env 並填值" >&2; exit 1; }
# shellcheck disable=SC1090
. "$POC_ENV"
# shellcheck disable=SC1090
[ -f "$POC_STATE" ] && . "$POC_STATE"

# Cloud Shell exports $OCI_TENANCY; fall back to it when poc.env leaves the OCID empty.
OCI_TENANCY_OCID="${OCI_TENANCY_OCID:-${OCI_TENANCY:-}}"
SSH_PUBLIC_KEY_FILE="${SSH_PUBLIC_KEY_FILE:-}"
SSH_PUBLIC_KEY_FILE="${SSH_PUBLIC_KEY_FILE/#\~/$HOME}"

command -v oci >/dev/null || { echo "需要 OCI CLI（Cloud Shell 已內建）" >&2; exit 1; }
command -v jq  >/dev/null || { echo "需要 jq（Cloud Shell 已內建）" >&2; exit 1; }

require() {
  local missing=()
  for v in "$@"; do [ -n "${!v:-}" ] || missing+=("$v"); done
  [ ${#missing[@]} -eq 0 ] || { echo "poc.env 缺少：${missing[*]}" >&2; exit 1; }
}

# Run an oci query and print its value, or nothing when the result is empty/null.
q() {
  local out
  out="$("$@" 2>/dev/null || true)"
  [ "$out" = "null" ] && out=""
  printf '%s' "$out"
}

# Persist KEY=VALUE into poc.state so later steps can reuse it.
save_state() {
  local key="$1" value="$2"
  touch "$POC_STATE"
  grep -v "^${key}=" "$POC_STATE" > "$POC_STATE.tmp" || true
  printf '%s=%s\n' "$key" "$value" >> "$POC_STATE.tmp"
  mv "$POC_STATE.tmp" "$POC_STATE"
  printf -v "$key" '%s' "$value"
  echo "  $key=$value"
}

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
