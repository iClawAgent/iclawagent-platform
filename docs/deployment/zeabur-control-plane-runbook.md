# Zeabur Control Plane Deployment Runbook

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

> Date: 2026-04-11
> Target: Control Plane (portal-api, gatekeeper, backoffice-api, orchestrator)

## 1. Prerequisites

- A Dedicated Server on Zeabur (e.g. 2vCPU / 4GB RAM)
- 4 Core Backend Service Images hosted on GHCR as **Private** packages:
  - `ghcr.io/iclawagent/iclaw-portal-api`
  - `ghcr.io/iclawagent/iclaw-gatekeeper`
  - `ghcr.io/iclawagent/iclaw-backoffice-api`
  - `ghcr.io/iclawagent/iclaw-orchestrator`
  > **Note**: Use the `iclaw-backend-services-image` skill/rule to manage, build, and push these images. If the packages don't exist yet, the agent must ask for your GitHub Username and PAT to initialize them via `crane`.

## 2. Create Services in Zeabur

1. Open Zeabur Dashboard and navigate to your `control-plane` project.
2. For each service, click **Add Service** -> **Custom Docker Image**.
3. Enter the image URL (e.g. `ghcr.io/iclawagent/iclaw-portal-api:latest`).
   - **Crucial**: Because these are private GHCR packages, you MUST provide your GitHub Username and PAT (with `read:packages` scope) in the Zeabur service configuration (or via Zeabur GraphQL API `source.username` and `source.password`).
4. Configure the ports:
   - `portal-api`: `8080`
   - `gatekeeper`: `8082`
   - `backoffice-api`: `8083`
   - `orchestrator`: `8081`
5. Configure Health Checks for each service:
   - Liveness: `GET /healthz`
   - Readiness: `GET /readyz`

## 3. Environment Variables (Secrets Migration)

Export secrets from Fly.io and import them into Zeabur using the "Edit as Raw" feature in the Variables tab.

**Critical Variables to verify:**
- `ORCHESTRATOR_INTERNAL_TOKEN` (must match across all services)
- `INTERNAL_SERVICE_TOKEN` (must match across `portal-api` and `gatekeeper`)
- `GATEKEEPER_WEBHOOK_BASE=https://gk.example.com`
- `ORCHESTRATOR_INTERNAL_URL=http://orchestrator.zeabur.internal:8081`
- `PORTAL_API_INTERNAL_URL=http://portal-api.zeabur.internal:8080`

### 3.1 Setting a single env var + restart (e.g. flipping `WAITLIST_ENABLED`)

For a one-off flag flip (not a full secrets migration), use the Zeabur GraphQL
API directly (see `.claude/skills/zeabur-api/SKILL.md` (not included in this public snapshot) for the full request
shape and auth header):

1. `updateEnvironmentVariable(environmentID, serviceID, data)` on `portal-api`
   — set `WAITLIST_ENABLED=true` (or `false` to disable). Only `portal-api`
   reads this flag.
2. `restartService(serviceID, environmentID)` — env var changes on Zeabur
   require an explicit restart to take effect; the restart itself is
   ~3-5 seconds, so this stays a minutes-level toggle end to end.
3. Verify via `GET /readyz` and `GET /auth/me` (see the waitlist
   system-development handoff, §10) that the new value took effect.

> **Ordering guard.** The backfill of existing active members is a hard
> precondition for `WAITLIST_ENABLED=true` — flipping first locks every
> existing member out of instance creation and Telegram binding. `portal-api`
> now detects the wrong order instead of failing silently:
>
> - boot logs emit `[portal-api] WAITLIST MISCONFIGURED: ...`
> - `GET /readyz` returns `{"status":"ready","warnings":["waitlist_backfill_missing"]}`
>
> It stays `ready` on purpose — a gate misconfiguration must not pull the
> service out of rotation. The warning clears on its own within ~30s of the
> backfill running; no restart needed. Trigger condition is "flag on, active
> members exist, zero approved entries", so a fresh environment with no members
> never warns.

## 4. Domain Binding & DNS

1. In Zeabur, go to the Networking tab for each service and add your custom domains:
   - `portal-api`: `api.example.com`
   - `gatekeeper`: `gk.example.com`
   - `backoffice-api`: `bo-api.example.com`
2. In Cloudflare, update the CNAME records to point to the Zeabur targets.
3. Lower the TTL before making the change.

## 5. Telegram Webhook Cutover

Once the domains are active and health checks pass, update the Telegram webhook:

```bash
curl -X POST "https://api.telegram.org/bot<PLATFORM_BOT_TOKEN>/setWebhook" \
  -d "url=https://gk.example.com/wh/<bot-username>" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

## 6. Verification (Smoke Tests)

- [ ] `GET https://api.example.com/healthz` returns 200 OK
- [ ] `GET https://gk.example.com/healthz` returns 200 OK
- [ ] `GET https://bo-api.example.com/healthz` returns 200 OK
- [ ] Portal can create and list instances
- [ ] Backoffice shows correct health reports for both Fly and Zeabur instances
- [ ] Platform bot responds to messages
- [ ] BYOB bots respond to messages

## 7. Rollback Plan

If a P1 issue occurs:
1. Revert Telegram webhook to the old Fly.io Gatekeeper URL.
2. Revert Cloudflare CNAME records to point back to Fly.io.
3. Suspend (do not delete) the Zeabur services for debugging.
