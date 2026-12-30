# RL-030726-openclaw-mobile-app-binding

> **Snapshot notice (2026-12):** This project is paused and no backend environment is currently running. The Zeabur deployment described here has been shut down. Hostnames, IDs and accounts have been replaced with example values.

| Field | Value |
|---|---|
| Release ID | `RL-030726-openclaw-mobile-app-binding` |
| Created At | 2026-07-03 |
| Status | `ready` <!-- ready / dev / prod --> |
| Environment | `dev` <!-- dev / prod --> |
| Feature Branch | `feat/openclaw-mobile-app-binding` |
| PRs | main repo: PR #8 in the private development repository (not public); submodule: [iClawAgent/iclaw-openclaw-proxy#5](https://github.com/iClawAgent/iclaw-openclaw-proxy/pull/5) |
| Commit Range (main repo) | `f44cae8..7a6b9f5` (merge-base with `main` -> branch HEAD) |
| Commit Range (submodule) | `9f91ed7..e89fc22` (`iclawagent-app/packages/iclaw-openclaw-proxy`) |
| Previous Release | N/A — first release note |

## Deployment Modules

| # | Module | Needs Deploy | Deploy Via | Depends On |
|---|---|---|---|---|
| 1 | iclaw-openclaw-proxy (sidecar) | yes | OpenClaw composite image -> GHCR -> Zeabur instance upgrade | submodule PR #5 merged + pushed FIRST (parent pointer references `e89fc22`) |
| 2 | portal-api | yes | GHCR backend image -> Zeabur | shared package rebuild |
| 3 | orchestrator | yes | GHCR backend image -> Zeabur | shared package rebuild |
| 4 | portal-web | yes | Cloudflare Pages | portal-api deployed (new `/workspace/mobile-pairing/*` routes) |
| - | shared | no (library) | none — forces rebuild of every dependent image | - |
| - | gatekeeper / backoffice-api / backoffice-web / provisioner | no | no direct changes (only transitive shared rebuild) | - |

## Changes Summary (git commit titles)

Main repo (`feat/openclaw-mobile-app-binding` vs `main`):

- `7a6b9f5` docs(mobile-pairing): SA artifacts, SA->DEV handoff, and dev plan (MAB-0001)
- `2823eb8` feat(mobile-pairing): member QR pairing for OpenClaw mobile app (MAB-0001)
- `19465fe` agent: update agent system-analytics use acs-sa for handoff doc
- `a609406` docs(mobile-binding): backfill US-6 device-management verification (2026-07-02)
- `ed37ee7` chore: enforce LF for .claude/workflows scripts via .gitattributes
- `b8b7eb7` docs(mobile-binding): add BA requirements + survey for OpenClaw mobile app binding

Submodule `iclaw-openclaw-proxy` (`feat/mobile-pairing` vs `main`):

- `e89fc22` feat(pairing): add /admin/pairing endpoints for mobile app binding

## Notes

- **Merge/deploy order is load-bearing**: merge submodule PR #5 first, then main PR #8; rebuild the OpenClaw composite image before the member-facing flow can work end-to-end (sidecar `/admin/pairing/*` must exist on the instance image).
- Feature: member scans a QR in portal-web to bind the official OpenClaw mobile app to their own instance gateway (MAB-0001, P0 FR-1/2/3 + P1 FR-4/5/6). Reuses the existing 3-hop relay; no new cross-service transport, no DB migration.
- Verification at release time: 78/78 new pairing tests pass; full suite 754 passed / 10 failed — all 10 byte-identical to the pre-existing baseline (zero regressions); typecheck clean. The 10 baseline failures live in gateway-rpc/workspace-files/lifecycle/provision-zeabur-env tests and predate this release.
- Post-deploy smoke check: `pnpm --dir iclawagent-app validate:ws` and `validate:e2e` (public wss 443->18789 WS Upgrade cannot be covered by unit tests); then a real phone scan against a dev instance.
- Known accepted risk (DEC-8): the mobile data plane (phone -> 443 -> gateway 18789) bypasses gatekeeper quota/rate-limit; per-member mobile rate limiting is a tracked follow-up to be designed at the sidecar layer.
- Follow-ups not in this release: `member_mobile_devices` audit table (NFR-7 deferred), `gateway.trustedProxies` hardening (SRS D-2), Redis-backed debounce if portal-api scales to multiple replicas.

## Diff Against Previous Release

First release note — no previous baseline. Future releases: `git diff <previous Commit Range end>..<this Commit Range end>` per repo.
