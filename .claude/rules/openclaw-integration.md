---
paths:
  - "iclawagent-app/Dockerfile.openclaw-sidecar"
  - "iclawagent-app/packages/iclaw-openclaw-proxy/**/*.ts"
---

# OpenClaw Integration Guidance

## Runtime Basics

- The main config path is `/root/.openclaw/openclaw.json` (native state root since Phase 2).
- `OPENCLAW_STATE_DIR=/root/.openclaw` is the current state directory. The legacy `/data` path is historical.
- Keep real LLM credentials in `iclaw-openclaw-proxy(sidecar)`, not in the OpenClaw main container config.
- Legacy Fly-specific helpers and names may still exist in the source, but they should not drive current documentation by default.

## Gateway And Telegram Gotchas

- On Zeabur, Gatekeeper currently uses the Orchestrator exec relay endpoint for Telegram webhook forwarding.
- When a setting changes OpenClaw behavior, prefer the `iclaw-openclaw-proxy(sidecar)` relay path instead of assuming Orchestrator can reach Gateway directly.
- Be careful with helper names or comments that still encode pre-incident webhook assumptions.

## Config Defaults To Preserve

- Keep gateway auth explicit.
- Preserve the control UI host-header fallback requirement when binding beyond loopback if the current image still depends on it.
- Verify model identifiers against the running OpenClaw version before hard-coding defaults.

## Image And Extension Notes

- The Telegram extension must remain included when the runtime depends on Telegram channel support.
- If the image still relies on source files for extension resolution, make sure the Docker image layout preserves that requirement.

## RPC And Auth

- Token-only auth is not enough for privileged operator flows that need device identity.
- If a workflow depends on `config.patch`, verify the `iclaw-openclaw-proxy(sidecar)` relay path, current token source, and `baseHash` handling before changing the implementation.
