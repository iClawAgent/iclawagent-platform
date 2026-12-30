# INC-2026-04-11: Zeabur Telegram Webhook Port Limitation

## Summary
When migrating OpenClaw instances to Zeabur Dedicated Servers, the Telegram bot became unresponsive to commands (like `/status`) and did not show typing indicators. The root cause was a port exposure limitation on Zeabur combined with OpenClaw's security model for the `/hooks/agent` endpoint.

## Impact
- Users with Zeabur-hosted instances could not use Telegram commands (e.g., `/status`, `/reset`).
- Telegram typing indicators were not working for Zeabur-hosted instances.
- Standard message replies worked, but were treated as untrusted inputs via the generic hooks API.

## Root Cause
1. **Zeabur Port Limitation**: Zeabur currently only exposes one HTTP port publicly per service. We chose to expose the main Gateway port (`18789`), leaving the native Telegram webhook listener port (`8787`) inaccessible from the public internet.
2. **Initial Workaround (Flawed)**: To bypass the port limitation, Gatekeeper was modified to forward Telegram webhooks directly to the Gateway's `/hooks/agent` endpoint (`18789`).
3. **OpenClaw Security Model**: The `/hooks/agent` endpoint is designed for generic, untrusted external triggers. By design, it ignores chat commands (like `/status`) and disables native channel features (like typing indicators) to prevent unauthorized command execution from unverified sources.

## Resolution
To restore full Telegram functionality without altering OpenClaw's security model or requiring Zeabur to support multiple public ports:
1. **Orchestrator Proxy Route**: Added a new internal API route to the Orchestrator (`POST /instances/:id/telegram-webhook`).
2. **Exec Workaround**: When this route is called, the Orchestrator uses the Zeabur GraphQL API (`executeCommand`) to run a `curl` command *inside* the Zeabur container. This `curl` command forwards the Telegram payload to the internal `localhost:8787/telegram-webhook` endpoint.
3. **Gatekeeper Routing**: Gatekeeper was updated to forward Telegram updates for Zeabur instances to this new Orchestrator route, rather than directly to the Zeabur instance's public endpoint.

## Temporary Status
This resolution is marked as a **temporary workaround** (`TODO(Zeabur Migration)`).
Once the entire control plane (Gatekeeper and Orchestrator) is migrated to Zeabur and placed within the same private network as the OpenClaw instances, Gatekeeper will be able to reach the internal `8787` port directly via Zeabur's internal DNS (`{service}.zeabur.internal:8787`). At that point, the `exec` workaround in the Orchestrator should be removed.

## Timeline (2026-04-11)
- User reported Telegram bot was unresponsive after recreating an instance on Zeabur.
- Initial investigation revealed `404 Not Found` when Gatekeeper tried to hit the public endpoint on `/telegram-webhook`.
- Applied flawed workaround: Gatekeeper forwarded to `/hooks/agent`.
- User reported commands like `/status` were ignored and typing indicators were missing.
- Investigated OpenClaw docs and logs: `/hooks/agent` treats input as untrusted.
- Implemented Orchestrator `exec` workaround to hit internal `8787` port.
- Verified fix: Commands and typing indicators restored.