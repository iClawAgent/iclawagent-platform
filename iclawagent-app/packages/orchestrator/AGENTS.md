# orchestrator Agent Guide

Instance lifecycle and internal control plane. Global rules: root `AGENTS.md`; monorepo rules: `../../AGENTS.md`.

## Responsibilities (sole owner)

- The ONLY service that manages OpenClaw instance lifecycle (provision / stop / start / destroy / upgrade).
- The ONLY service allowed to call the `iclaw-openclaw-proxy(sidecar)` Admin API (`/admin/config-patch`, `/admin/rotate-key`), authenticated with `X-Admin-Token` + `SIDECAR_ADMIN_TOKEN`.
- Hosts the Telegram exec relay: `POST /instances/:id/telegram-webhook -> exec -> localhost:8787/telegram-webhook` (called by gatekeeper).
- Config sync orchestration for member instances.

## Boundaries

- `portal-api` and `backoffice-api` must operate instances THROUGH orchestrator — never bypass it, and never let orchestrator absorb member/admin business logic.
- Do not assume direct Orchestrator -> OpenClaw Gateway connectivity; runtime changes go through the sidecar relay endpoints.
- Inbound calls are protected by `bearerAuth` + `ORCHESTRATOR_INTERNAL_TOKEN`; never expose unauthenticated internal routes.

## Required Reading Before Changes

- `iclawagent-spec/system-design/network-contract.md`
- `docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md` (config sync)
- `docs/incidents/INC-2026-03-23-telegram-webhook-gateway-hang.md` and `INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md` (webhook relay)

## Layout & Commands

- `src/routes` (thin handlers), `src/services` (lifecycle/config-sync logic), `src/clients` (sidecar/Zeabur/Supabase calls), `src/providers` (platform providers), `src/lib`, tests in `src/__tests__`.
- `pnpm --filter @iclawagent/orchestrator typecheck` / `build`; run tests with `pnpm vitest run` from `iclawagent-app/`.

## Legacy Residue

- Current deploys ship GHCR images to Zeabur (see the `iclaw-backend-services-image` skill).
- `fly_*` names in code, DB columns, and shared types are historical — do not treat them as the deployment target, and do not rename them casually (DB compatibility).
