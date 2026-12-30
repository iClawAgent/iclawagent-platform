// State-root prep snippet — Phase 4: /data fallback removed. The volume is
// mounted directly at the native OpenClaw state root (/root/.openclaw).
// No $HOME/.openclaw symlink is created.
//
// The symlink was removed in Phase 2 because OpenClaw's exec-approvals guard
// refuses to traverse a symlinked parent directory.
// The Phase 3 migration snippet (copying /data -> STATE) was removed in Phase 4
// because /data is no longer a supported state root layout.
// The /data fallback was removed in Phase 4 — all instances must have
// OPENCLAW_STATE_DIR set. The default /root/.openclaw is used only as a
// last-resort safety net for the STATE variable; provisioning always injects
// OPENCLAW_STATE_DIR explicitly.
// See: openclaw-native-state-root-migration-system-development.md
export const OPENCLAW_STATE_ROOT_PREP_SNIPPET = [
  'STATE=${OPENCLAW_STATE_DIR:-/root/.openclaw}',
  'mkdir -p "$STATE" "$STATE/workspace" "$STATE/credentials" || { echo "state dir not writable: $STATE" >&2; exit 1; }',
  'chmod 700 "$STATE/credentials"',
  '[ -x "$STATE/.iclaw/bin/bird" ] && ln -sfn "$STATE/.iclaw/bin/bird" /usr/local/bin/bird || true',
  '[ -x "$STATE/.iclaw/bin/gog" ] && ln -sfn "$STATE/.iclaw/bin/gog" /usr/local/bin/gog || true',
].join("; ");

// The gateway worker runs under the process name (comm) `openclaw` on current
// images (older images used `openclaw-gateway`, truncated by the kernel to
// `openclaw-gatewa`). Detect and clean it up by EXACT process name via `-x`.
// `-f` would match this supervisor shell's own command line — which literally
// contains "openclaw.mjs gateway" — self-matching the guard, and `pkill -f`
// could even kill PID 1 and take down the container. `-x` against the worker
// comm avoids that. Keep this name list in sync with getGatewayStatus() in the
// sidecar (packages/iclaw-openclaw-proxy/src/services/workspace-files.ts).
const OPENCLAW_GATEWAY_SUPERVISOR_LOOP = [
  'while true; do node openclaw.mjs gateway --allow-unconfigured --bind lan --port 18789',
  'EC=$?',
  'if pgrep -x "openclaw|openclaw-gatewa" >/dev/null 2>&1; then echo "[gateway] worker still running; waiting for it to exit..."; while pgrep -x "openclaw|openclaw-gatewa" >/dev/null 2>&1; do sleep 5; done; fi',
  'echo "[gateway] exited with $EC, restarting in 2s..."',
  'node openclaw.mjs gateway stop 2>/dev/null || true',
  'pkill -x "openclaw|openclaw-gatewa" 2>/dev/null || true',
  'sleep 2',
  'done',
].join("; ");

export const OPENCLAW_GATEWAY_BOOTSTRAP_CMD = [
  "sh",
  "-lc",
  [
    OPENCLAW_STATE_ROOT_PREP_SNIPPET,
    'CFG=${OPENCLAW_CONFIG_PATH:-$STATE/openclaw.json}',
    '[ -f "$CFG" ] && [ ! -w "$CFG" ] && rm -f "$CFG"',
    '[ -f "$CFG" ] || printf "{\\"discovery\\":{\\"mdns\\":{\\"mode\\":\\"off\\"}}}\n" > "$CFG"',
    'chmod 666 "$CFG" 2>/dev/null || true',
    'mkdir -p /var/tmp/openclaw-compile-cache',
    'if [ "$(node openclaw.mjs config get gateway.controlUi.dangerouslyAllowHostHeaderOriginFallback 2>/dev/null)" != "true" ]; then node openclaw.mjs config set gateway.controlUi.dangerouslyAllowHostHeaderOriginFallback true --strict-json || exit 1; fi',
    OPENCLAW_GATEWAY_SUPERVISOR_LOOP,
  ].join("; "),
] as const;

// Fly sidecar process command — runs state-root prep before starting the sidecar.
// Fly process startup order is non-deterministic, so the prep is intentionally
// duplicated in both the openclaw and sidecar process commands.
export const FLY_SIDECAR_CMD = [
  "sh",
  "-lc",
  OPENCLAW_STATE_ROOT_PREP_SNIPPET + "; exec /usr/local/bin/bun run /opt/iclaw-sidecar/packages/iclaw-openclaw-proxy/src/index.ts",
] as const;
