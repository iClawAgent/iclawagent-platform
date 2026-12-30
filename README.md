# iClawAgent

> **Project paused · snapshot of December 2026.** No backend is running. The code, design documents and incident reports are published as a reference.

[繁體中文](README.zh-TW.md)

A platform for hosting many [OpenClaw](https://github.com/openclaw/openclaw) AI agents inside an organisation. Each member gets their own isolated agent instance. IT provisions, manages and audits all of them from one console. Model API keys are held by a sidecar process next to each agent and are not written to the agent's configuration.

**Try the demo (sample data, no login, changes disabled):**

- Member portal: <https://iclawagent-demo.pages.dev>
- Admin console: <https://iclawagent-admin-demo.pages.dev>

| Admin console: all instances | Member portal: dashboard |
|---|---|
| ![Admin console instance list](docs/screenshots/admin/instances.png) | ![Member portal dashboard](docs/screenshots/portal/dashboard.png) |

## What it does

- **One isolated instance per member.** The orchestrator provisions an OpenClaw container for each member and handles start, stop, restart and destroy.
- **Key isolation.** Members bring their own model keys (OpenAI, Anthropic and OpenRouter; Google Gemini and DeepSeek are defined but not enabled). Keys are stored encrypted. They are used in plaintext only by the control plane when it delivers them and by the per-instance sidecar process, which proxies model calls. OpenClaw's own configuration holds only a placeholder. In the last deployment the sidecar and OpenClaw ran as separate processes in one container, so this is process-level separation, not a container boundary.
- **Admin console.** Lists members and instances, shows health, and lets an admin stop, destroy or upgrade an instance.
- **Audit log.** Most write actions from the member portal and the admin console are recorded and searchable.
- **Access requests** (optional, off by default). A member requests access; an admin approves before an instance is provisioned.
- **Per-instance message quota**, enforced at the Telegram gateway.
- **Backup and restore** of an instance's state to object storage.
- **Telegram access.** A shared bot routed per member, or a bot the member brings.
- **Mobile app pairing** with the OpenClaw mobile app.
- **Skills.** Members install OpenClaw skills from the portal, including Google Workspace and X skills.
- **Workspace editor** for the agent's instruction files and configuration.

## Architecture

```mermaid
flowchart LR
  member([Member]) --> pw[portal-web<br/>Next.js]
  admin([IT admin]) --> bw[backoffice-web<br/>Next.js]
  tg([Telegram]) --> gk[gatekeeper<br/>webhook, quota, routing]

  pw --> pa[portal-api<br/>auth, keys, instances]
  bw --> ba[backoffice-api<br/>members, instances, audit]

  pa --> orch[orchestrator<br/>provisioning, lifecycle, config sync]
  ba --> orch
  gk --> orch

  subgraph inst [One per member, isolated]
    oc[OpenClaw instance]
    sc[sidecar<br/>model keys live here]
    oc <--> sc
  end

  orch --> inst
  sc --> llm([Model providers])

  pa -.-> db[(Supabase<br/>Postgres + Auth)]
  ba -.-> db
  orch -.-> db
  gk -.-> redis[(Redis)]
  orch -.-> r2[(Object storage<br/>backups)]
```

| Package | Role |
|---|---|
| `apps/portal-web` | Member portal |
| `apps/backoffice-web` | Admin console |
| `packages/portal-api` | Member API: login, keys, instance requests |
| `packages/backoffice-api` | Admin API: members, instances, audit log |
| `packages/orchestrator` | Instance lifecycle, provisioning, configuration sync, hosting-provider adapters (Fly.io, Zeabur) |
| `packages/gatekeeper` | Telegram ingress, webhook validation, quota, reply proxy |
| `packages/shared` | Shared types, contracts and helpers |
| `packages/iclaw-openclaw-proxy` | The per-instance sidecar ([separate repository](https://github.com/iClawAgent/iclaw-openclaw-proxy), MIT) |

More detail: [C4 architecture](iclawagent-spec/system-design/iClawAgent-c4-architecture.md), [network contract](iclawagent-spec/system-design/network-contract.md), [testing strategy](iclawagent-spec/system-design/testing-strategy.md).

## In numbers

This repository starts from a single snapshot commit, so the history is summarised here. Figures were counted on 2026-12-30.

| | |
|---|---|
| Development period | 2026-02-28 to 2026-12-29, by one person in spare time |
| Commits in the original repository | 509 |
| TypeScript source | about 43,000 lines, plus about 19,000 lines of tests (sidecar not counted) |
| Test files | 93 |
| Database migrations | 16 |
| Backend packages and web apps | 5 + 2, plus the sidecar |
| Incident reports | 12 |

## What went wrong while running it

Building and running the platform produced twelve incidents. Each report records what was found, the root cause, and the fix or proposed fix at the time of writing.

| Date | Incident |
|---|---|
| 2026-03-22 | [Configuration sync failed over the private IPv6 network](docs/incidents/INC-2026-03-22-config-sync-6pn-ipv6.md) |
| 2026-03-23 | [Telegram webhook listener failed to start and the gateway hung](docs/incidents/INC-2026-03-23-telegram-webhook-gateway-hang.md) |
| 2026-04-11 | [The hosting platform exposed one port, so the Telegram webhook could not be reached](docs/incidents/INC-2026-04-11-zeabur-telegram-webhook-port-limitation.md) |
| 2026-04-14 | [Model calls failed after signing in with a ChatGPT account](docs/incidents/INC-2026-04-14-codex-oauth-llm-api-issue/README.md) |
| 2026-04-30 | [A Google skill was installed but the bot could not use it](docs/incidents/INC-2026-04-30-gog-skill-not-visible-invalid-client.md) |
| 2026-05-19 | [A cleanup job destroyed a healthy long-running instance](docs/incidents/INC-2026-05-19-onboarding-cleanup-destroyed-healthy-instance.md) |
| 2026-05-20 | [Sign-in polling reported "code expired" after a successful token exchange](docs/incidents/INC-2026-05-20-codex-oauth-poll-throws-after-redis-del.md) |
| 2026-05-28 | [The same cleanup failure happened again: a swallowed delete error left the database and the host out of step](docs/incidents/INC-2026-05-28-onboarding-cleanup-recurrence.md) |
| 2026-06-13 | [An OpenClaw upgrade removed a model namespace and broke ChatGPT-account sign-in](docs/incidents/INC-2026-06-13-openclaw-2026.6.6-codex-oauth-namespace-removed.md) |
| 2026-06-23 | [The dashboard rendered empty when the login check failed](docs/incidents/INC-2026-06-23-portal-dashboard-blank-on-auth-me-failure.md) |
| 2026-06-28 | [ChatGPT-account sign-in still failed after the upgrade: credentials had moved to a SQLite store](docs/incidents/INC-2026-06-28-codex-oauth-sqlite-auth-store.md) |
| 2026-07-09 | [Cloudflare Pages builds failed with a doubled path](docs/incidents/INC-2026-07-09-backoffice-web-cloudflare-pages-build-enoent-doubled-path.md) |

## Run it locally

Requirements: Node.js 22 or later and pnpm 10.

```bash
git clone --recurse-submodules https://github.com/iClawAgent/iclawagent-platform.git
cd iclawagent-platform/iclawagent-app
pnpm install
pnpm --filter @iclawagent/shared build
pnpm typecheck
pnpm test
```

To open the web apps without any backend, use demo mode:

```bash
# member portal on http://localhost:3000
NEXT_PUBLIC_DEMO_MODE=1 pnpm --filter @iclawagent/portal-web dev

# admin console on http://localhost:3001
NEXT_PUBLIC_DEMO_MODE=1 pnpm --filter @iclawagent/backoffice-web dev
```

Demo mode serves fixture data, skips login and rejects every write. Without the variable the apps expect the real APIs, Supabase and the other services listed in `iclawagent-app/.env.example`.

### Test status

`pnpm typecheck` passes. `pnpm test` was last run on Windows on 2026-12-30: 1,094 of 1,108 tests pass, 4 are skipped and 10 fail. Seven of the failures are in the sidecar submodule's path-handling tests. Three are orchestrator tests whose expectations no longer match the code (`lifecycle.test.ts` and `provision-zeabur-env.test.ts`). The same ten fail in the original repository; they were left as they are.

## Things to know before reusing this

- **It is a snapshot.** The code was last deployed with OpenClaw 2026.6.6. It is not maintained and may not run against newer OpenClaw releases.
- **No backend is deployed.** The last deployment ran on Zeabur and was shut down in December 2026. Documents that describe Zeabur or Fly.io as the current platform describe the state at the time they were written. In the operations documents and incident reports, hostnames, IDs and accounts were replaced with example values.
- **Signing in with a ChatGPT account.** The repository contains code that lets a member connect an instance with their ChatGPT account (Codex OAuth) instead of an API key. It is kept as a record of the work. OpenAI's documentation tells users not to share these tokens, and hosting them on behalf of other people is not clearly permitted. Do not offer it as a service without checking the terms yourself. The demo sites do not show this feature.
- **The X skill.** It uses the member's browser session cookies, not the official API. Check X's terms before using it.
- **Some referenced documents are not here.** Internal planning notes and the task-specific agent skills were left out. Where a document linked to one of them, the link was replaced with a note.
- **Four of the workflows under `.github/workflows` are for reference.** They built and deployed the project to environments that are shut down or no longer maintained; their automatic triggers were removed and they should not be run. `build-demo-sites.yml` is the only one meant to run: it builds the two demo sites and needs no secrets.

## Repository layout

| Path | Contents |
|---|---|
| `iclawagent-app/` | The pnpm monorepo: web apps, backend packages, migrations, tests |
| `iclawagent-spec/` | System design, surveys, security designs, reviews and ADRs |
| `docs/incidents/` | Incident reports |
| `docs/environment/`, `docs/deployment/` | How the environment was laid out and deployed |
| `scripts/poc-0/` | Proof-of-concept scripts for a self-managed host |
| `design/` | UI design kit and previews |
| `AGENTS.md`, `CLAUDE.md`, `.claude/`, `docs/ai-agent/` | Rules and role definitions used for AI-assisted development |

## License

[GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, the AGPL requires you to offer its source to the users of that service.

A commercial license is available on request: open an issue in this repository.

The sidecar, [`iclaw-openclaw-proxy`](https://github.com/iClawAgent/iclaw-openclaw-proxy), is a separate repository under the MIT license.
