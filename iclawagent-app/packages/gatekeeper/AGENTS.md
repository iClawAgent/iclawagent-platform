# gatekeeper Agent Guide

The ONLY public Telegram ingress of the platform. Owns webhook validation, user allowlisting, route resolution, quota/rate-limit enforcement, and the reply proxy. No member or admin business logic here (that belongs in `portal-api` / `backoffice-api`).

Global rules: root `AGENTS.md`. Monorepo-wide rules: `../../AGENTS.md`.

## Request Flow (current, Zeabur)

```
Telegram API → POST /wh/{botId} → Gatekeeper
  → webhook secret check (x-telegram-bot-api-secret-token)
  → route resolution (botId + telegramUserId)
  → quota check (daily limit per user)
  → Orchestrator /instances/:id/telegram-webhook → exec → localhost:8787/telegram-webhook
```

- Do NOT reintroduce the Fly-era flow (direct 6PN forward to OpenClaw + wake-machine retry). That path is historical residue.
- Before changing forwarding behavior, read `docs/incidents/INC-2026-03-23-telegram-webhook-gateway-hang.md` and `docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md`.

## Route Resolution

- **Dedicated bot** (1 route per `botId`): any Telegram user maps to the single OpenClaw instance.
- **Shared bot** (multiple routes per `botId`): match by `telegramUserId`.
- `addRoute()` upserts by `userId` / `telegramUserId` to prevent duplicate records for the same logical target.

## Security Layers

1. `TELEGRAM_WEBHOOK_SECRET` — validates Telegram's `x-telegram-bot-api-secret-token` header.
2. `GATEKEEPER_ADMIN_TOKEN` — Bearer auth for `/routes` admin endpoints.
3. Keep secrets in env vars or secret stores, never in checked-in config.

## Persistence

- Routing is Supabase + Redis-backed (Phase 1+). Do not reintroduce env-only or in-memory-only routing assumptions from Phase 0.
- Redis key prefixes come from `REDIS_KEYS` in `packages/shared`; quota operations use Redis Lua scripts for atomicity.
- When rate limiting fails open, log a warning.

## Layout & Commands

- `src/routes` (thin handlers), `src/services` (business logic), `src/clients` (external calls), `src/middleware`, tests in `src/__tests__`.
- `pnpm --filter @iclawagent/gatekeeper typecheck` / `build`; run tests with `pnpm vitest run` from `iclawagent-app/`.
