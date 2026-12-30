# iClawAgent OpenClaw `gog` Skill Integration Design

> Review timestamp: 2026-06-04
> Review result: Implemented/aligned at a high level for gog setup through Portal API, Orchestrator, and sidecar token exchange.
> Primary code references: packages/portal-api/src/routes/skills-gog.ts; packages/orchestrator/src/routes/instances.ts; packages/iclaw-openclaw-proxy/src/routes/admin.ts


> Document date: 2026-04-29  
> Status: Future design — **Ready for development handoff (see Section 0.0)**  
> Scope: Member self-service setup for the OpenClaw `gog` skill, sidecar runtime dependency installation, Google credential handling, and integration into the existing iClawAgent Skills Portal.
>
> Primary references:
> - `docs/ai-agent/iClawAgent-ai-development-rules.md`
> - `iclawagent-spec/system-design/iClawAgent-c4-architecture.md`
> - `iclawagent-spec/system-design/network-contract.md`
> - `iclawagent-spec/system-design/archive/openclaw-skills-portal-design.md`
> - `iclawagent-app/Dockerfile.openclaw-sidecar`
> - OpenClaw upstream `skills/gog/SKILL.md`
> - `gogcli` upstream README and authentication model

---

## 0.0 Design Review Status

> Review date: 2026-04-28  
> Skill review date: 2026-04-28 (clawhub.ai/steipete/gog + gogcli GitHub)  
> Reviewer verdict: **Ready for development handoff**  
> Handoff readiness: All hard blockers resolved and all six second-revision blocking gaps reconciled against the current codebase on 2026-04-28. See updated Section 0.0 and Section 19.

### Verdict Summary

The design is architecturally sound and respects all iClawAgent invariants (Gatekeeper as sole Telegram ingress, Sidecar-owned runtime credentials, Portal Web -> Portal API -> Orchestrator -> Sidecar boundaries, member isolation). However, two open questions are hard blockers for Phase 1 and ten smaller gaps have been patched into this document during the 2026-04-28 update.

### Hard Blockers (Phase 1 Cannot Start)

Both blockers were resolved by reviewing [clawhub.ai/steipete/gog](https://clawhub.ai/steipete/gog) and the gogcli GitHub repo on 2026-04-28. Details are patched into Sections 6.1, 7.3, and 19.

| Open Question | Status | Resolution Summary |
|---|---|---|
| **OQ #6** — gogcli version, Linux artifact URL pattern, SHA256 | **RESOLVED** | v0.14.0. URL pattern and SHA256 for linux_amd64 and linux_arm64 are in Section 6.1. |
| **OQ #7** — Keyring backend decision (direct vs `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` -> `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` wrapper) | **RESOLVED** | `GOG_KEYRING_BACKEND=file` + `GOG_KEYRING_PASSWORD` confirmed by README. Wrapper is required because `GOG_KEYRING_PASSWORD` is a secret that cannot go into `skills.update` env. Section 7.3 updated with concrete implementation. |

### Gaps Patched In This Revision (2026-04-28)

#### From the design review (10 non-blocking items):
1. `skills.update` JSON payload shape — see Section 6.1.1.
2. Skill content vs. binary install ordering — see Section 6.1.2.
3. Disconnect semantics — see Section 11.2.
4. OAuth `expiresAt` source — see Section 5.4.1.
5. File permission mode bits for credential files — see Section 7.1.1.
6. Required OAuth JSON keys — see Section 10.2.
7. Audit log action enum values — see Section 15.1.1.
8. `gog-setup-dialog.tsx` extraction — committed upfront in Section 15.1.
9. Concurrency for overlapping setup/oauth/start requests — see Section 11.6.
10. Dep-install regression test name — see Section 14.1.

#### From the skill/README review (new gaps found 2026-04-28):
11. OQ #6 resolved: v0.14.0 pinned, Linux artifact URLs and SHA256s recorded in Section 6.1.
12. OQ #7 resolved: Wrapper confirmed; `GOG_KEYRING_BACKEND=file` + `GOG_KEYRING_PASSWORD` concrete setup in Section 7.3.
13. `XDG_CONFIG_HOME` override required: `gog` default config path is `~/.config/gogcli/` (not under `/data`); sidecar must set `XDG_CONFIG_HOME=$OPENCLAW_STATE_DIR/.iclaw/gog/config` — see Section 7.1 and 7.3.
14. `GOG_JSON` value corrected: `"true"` not `"1"` — see Section 6.1.1.
15. `GOG_KEYRING_PASSWORD` file added to permission table — see Section 7.1.1.
16. Upstream service-account support noted as out of scope for this personal/member-owned design — see Sections 4.2 and 18.
17. Scope flags for least-privilege OAuth: `--gmail-scope readonly`, `--drive-scope readonly` — see Section 10.1.
18. Additional non-secret env vars available: `GOG_COLOR`, `GOG_TIMEZONE`, `GOG_GMAIL_NO_SEND`, `GOG_DISABLE_COMMANDS` — see Section 6.1.1.
19. `gog auth doctor` added to diagnostic commands — see Section 11.1.



### Second Revision (2026-04-28) — Codebase Reconciliation

A second design review against the current codebase identified six blocking gaps. All were verified against source files and patched into this document on 2026-04-28:

| # | Gap | Resolution |
|---|---|---|
| 1 | `/data` hardcoded paths vs `OPENCLAW_STATE_DIR` | All `/data/...` references replaced with `$OPENCLAW_STATE_DIR/.iclaw/...` paths derived at runtime (matches `bird-skill.ts` pattern). Sections 6.1, 6.1.1, 7.1, 7.1.1, 7.3, 11.1, 11.2 updated. |
| 2 | `skills.update` payload used `name` but contract uses `skillKey` | All `skills.update` JSON examples now use `"skillKey": "gog"`. Sections 6.1.1 and 11.2 updated. |
| 3 | Audit log ownership (sidecar has no Supabase client) | The sidecar is a separate git submodule with no `@iclawagent/shared` import and no Supabase client. Sidecar now returns structured event info in its admin response; **Portal API** writes the `skill_install_logs` row. Section 15.1.1 updated. |
| 4 | DB enum/check migration not needed | `skill_install_logs.action` is plain `TEXT` with no enum or `CHECK` constraint (`00005_skill_install_logs.sql`). The migration prerequisite is removed; only TS union types in `packages/shared/src/types.ts` need extension. Section 15.1.1 updated. |
| 5 | Dep-install bug already fixed | Current `orchestrator/src/routes/instances.ts` (around line 711) forwards `{ name, installId, timeoutMs }` unchanged to sidecar. The blocker is removed; only the regression test from Section 14.1 remains. Section 14 updated. |
| 6 | OAuth flow: `oauth/start` separate vs folded into `setup` | Reconciled: `setup` is the single entry point and folds step 1. `oauth/start` is retained as an **optional re-trigger** for an expired/abandoned pending state. `oauth/complete` is required to finish. Sections 5.4, 6.1.2, 8.1–8.3 updated. |

### Third Revision (2026-04-29) — Env Resolution And Final Cleanup

Three remaining issues from review v3 patched:

| # | Issue | Resolution |
|---|---|---|
| P1 | `skills.update` payload showed literal `$OPENCLAW_STATE_DIR` / `${PATH}` shell variable strings | Section 6.1.1 updated: added runtime resolution note requiring `getStateDir()` + `path.join()` in TypeScript before calling `updateSkill()`; JSON example now uses `<resolved-…>` placeholders. |
| P2 | Section 11.2 step 6 said sidecar writes `skill_install_logs` row directly | Changed to: sidecar returns `gog_disconnected` event; Portal API writes the row. Aligns with Section 15.1.1. |
| P3 | Stale `/data` wording in Section 0.3, 0.4, 3.3, 7.3, and 16 | Replaced implementation-specific `/data` references with `$OPENCLAW_STATE_DIR`. Mermaid diagram label and generic platform-mount prose left unchanged. |

### Seventh Revision (2026-04-29) — Smoke Test Variable Name Fix

One P3 fix:

| # | Issue | Resolution |
|---|---|---|
| P3 | Section 13.5.2 commands used `$STATE_DIR` which is not defined in the smoke-test setup | Replaced both occurrences with `$OPENCLAW_STATE_DIR`, the env var already named throughout the design. Section 13.5.2 updated. |

### Sixth Revision (2026-04-29) — CI-Safe Wrapper Content Assertion

One P3 fix:

| # | Issue | Resolution |
|---|---|---|
| P3 | Section 13.5.2 used `grep -c` which exits non-zero on zero matches, causing the passing case to fail in CI | Replaced with `! grep -q` which exits 0 when no matches are found. Section 13.5.2 updated. |

### Fifth Revision (2026-04-29) — Wrapper Path Resolution And Smoke Test Fix

Two remaining issues from the Phase 3 design review patched:

| # | Issue | Resolution |
|---|---|---|
| P2 | Wrapper script used `$OPENCLAW_STATE_DIR` shell variable at execution time | Section 7.3 updated: sidecar **renders** the wrapper with concrete absolute paths from `getStateDir()` at setup time. Shell variable references to `$OPENCLAW_STATE_DIR` never appear in the written-out script. Wrapper script example updated with `<resolved-state-dir>` placeholder notation. |
| P3 | Section 13.5.2 smoke test used `env \| grep` which checks container shell env, not wrapper-injected child-process env | Section 13.5.2 updated: replaced with (a) a wrapper script content assertion that the file contains no literal `$OPENCLAW_STATE_DIR` references, and (b) `gog auth doctor --check` invoked through the wrapper to verify the full credential stack end-to-end. |

### Fourth Revision (2026-04-29) — Phase 3 Hardening

A fourth design review focused on Section 6.2 (Phase 3: Docker Image Support) identified four gaps. All were patched into Sections 6.2 and 13/13.4 on 2026-04-29:

| # | Gap | Resolution |
|---|---|---|
| P1 | Baked-binary contract with the Section 7.3 wrapper/secret model was undefined | Section 6.2 now specifies that the image-baked binary lives at `/usr/local/bin/gog-real`, that sidecar `setup` detects the baked binary, skips download, copies (or symlinks) it to `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real`, and creates the same wrapper at `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`. OpenClaw skill execution always goes through the wrapper regardless of phase, and the baked binary path is never placed directly into `skills.update` env or exposed to OpenClaw skill runs. |
| P1 | No supply-chain rules for build-time installation | Section 6.2 now requires `Dockerfile.openclaw-sidecar` to pin the same `gogcli` version as Section 6.1 (`v0.14.0`), to verify the SHA256 checksums from Section 6.1 before `chmod`/use, to use the direct GitHub release artifact (Homebrew formula installs are not acceptable for Phase 3), and to keep the Dockerfile pin in sync with the sidecar runtime constant (a PR that updates one must update both). |
| P2 | No rollout/rollback path for existing member runtimes | Section 6.2 now defines: Orchestrator admin action triggered by ops upgrades existing instances after the new sidecar image is pushed to GHCR; rollout follows the existing `iclaw-openclaw-image-ghcr` skill / GHCR tag-based pattern with canary before fleet-wide; `$OPENCLAW_STATE_DIR/.iclaw/gog` credentials survive image upgrade because they live on durable persistent storage; rollback to the prior image tag restores Phase 1 runtime-install behavior because `setup` falls back to download when the baked binary is missing; Portal surfaces `needs_image_upgrade` with a clear member-visible message and suppresses retry loops. |
| P2 | Missing Phase 3 verification steps | Section 13 and Section 13.4 gained Phase 3-specific additions covering Docker build smoke test, container smoke test for the wrapper and env vars, sidecar baked-binary detection test, and Orchestrator `needs_image_upgrade` mapping test. |

### Recommended Next Step

1. Convert into `docs/agent-handoffs/gog-skill-system-development.md` and hand to the Developer Agent.


## 0. System Analytics Review Summary

This review treats `gog` as a **member-facing skill setup feature** with runtime work owned by `iclaw-openclaw-proxy(sidecar)`. It is not a generic command execution feature.

### 0.1 Requirement Restatement

Members should be able to select the OpenClaw `gog` skill in Portal, provide the inputs required for the skill to work, and submit a setup request. iClawAgent should then install/verify the `gog` CLI dependency and configure the member's isolated runtime through the sidecar. Existing containers should be supported first without requiring a new `Dockerfile.openclaw-sidecar` image, unless validation proves that a new image is required.

### 0.2 SA Review Findings

| Finding | Update Applied In This Document |
|---|---|
| The original design was directionally correct but not specific enough for a Developer Agent handoff. | Added exact reusable files, expected file changes, edge cases, test plan, and verification commands. |
| "Personal access token" can be misunderstood as durable credential setup. | Renamed backend concept to `temporary_access_token` and marked it explicitly non-durable. |
| OAuth setup is interactive and cannot be treated as a single synchronous setup call. | Added required `oauth/start` and `oauth/complete` flow with `gog --remote --step 1/2`. |
| Token/keyring storage needs sharper boundaries. | Added sidecar-owned filesystem paths, wrapper/env guidance, and a rule that secrets do not go to Supabase or `openclaw.json` unless explicitly required and reviewed. |
| Runtime install without Dockerfile renewal needs a clear failure mode. | Added a `needs_image_upgrade` outcome and Phase 0 validation gate for release artifacts/checksums. |
| Current dep-install route has a known payload bug. | Kept it as a prerequisite fix and documented exact behavior. |

### 0.3 Current Decisions

| Decision | Rationale |
|---|---|
| Phase 1 uses dedicated `gog` setup endpoints, not generic `/skills/dep-install`. | `gog` needs binary install, auth state, and secret handling beyond normal dependency install. |
| Phase 1 uses member-provided Google OAuth Desktop client JSON for durable OAuth. | A platform OAuth client would require product/security/legal review and Google verification work. |
| Phase 1 may accept temporary access tokens only as a non-durable test path. | Upstream `gog` direct access token mode expires and has no auto-refresh. |
| Workspace/service-account support is out of scope for this personal/member-owned `gog` design. | Domain-wide delegation and organization-wide Google access require a separate product decision, threat model, and design review. |
| `gog` binary installation goes under `$OPENCLAW_STATE_DIR`, not rootfs-only locations. | Existing containers need durability across restarts. |

### 0.4 Assumptions

- Zeabur is the current platform direction; legacy `fly_*` names are historical residue.
- Each member has an isolated OpenClaw runtime with `$OPENCLAW_STATE_DIR` as the persistent state root.
- The sidecar can perform outbound HTTPS downloads from the runtime. If not, Phase 1 must either bake `gog` into the image or proxy the artifact through an approved platform path.
- OpenClaw skill execution can see binaries in the configured `PATH`.
- `gogcli` release artifacts and checksums must be validated during Phase 0 before implementation. If no suitable Linux artifact exists, Docker image renewal or source build becomes required.

---

## 1. Executive Summary

The `gog` OpenClaw skill lets an agent use Google services through the `gog` CLI. In iClawAgent, this design supports **personal/member-owned Google accounts only** through a member-facing skill setup flow that reuses the existing Skills Portal architecture:

`Portal Web -> Portal API -> Orchestrator -> iclaw-openclaw-proxy(sidecar) -> local OpenClaw Gateway / filesystem`

For the first implementation, it is feasible to support existing running containers without rebuilding `Dockerfile.openclaw-sidecar`, as long as the sidecar installs a pinned Linux `gog` binary into persistent instance storage, such as `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`, and exposes that path to OpenClaw skill runs.

However, the production baseline should not depend on Homebrew being installed at runtime. The upstream `gog` skill declares a Homebrew installer (`steipete/tap/gogcli`), but the current sidecar image does not install Homebrew. If we later want faster, more deterministic setup, the recommended production image change is to bake `gog` or the supported installer prerequisites into the sidecar image.

The member-provided "personal access token" path must be treated as temporary only. Upstream `gogcli` supports direct access-token mode, but access tokens expire and do not refresh automatically. Durable `gog` usage for this design uses:

- OAuth refresh-token setup for a member Google account.

Implementation should prefer the smallest safe scope:

1. Install skill content and `gog` binary.
2. Support OAuth remote setup for one account.
3. Enable conservative command/service allowlists.
4. Keep organization-wide Workspace, service-account, and admin-style commands out of this design unless a future recharter explicitly approves them.

---

## 2. Goals And Non-Goals

### 2.1 Goals

| Goal | Description |
|---|---|
| Member self-service | Member can select `gog`, provide required setup data, and submit setup from Portal. |
| Existing container support | First phase can install/configure `gog` through the sidecar without requiring a new Docker image. |
| Preserve service boundaries | Portal Web never calls sidecar or Orchestrator directly; Portal API owns member-facing business API; sidecar owns runtime operations. |
| Durable per-member isolation | Google credentials and `gog` state stay inside the member's isolated runtime storage. |
| Structured sidecar commands | Portal sends structured setup requests, not arbitrary shell commands. |
| Auditable setup | Install/setup results are logged without exposing secrets. |

### 2.2 Non-Goals

| Non-goal | Reason |
|---|---|
| Generic command execution from Portal | Too broad and violates sidecar security boundary. |
| Direct browser access to sidecar admin API | Would expose internal control-plane capability. |
| Storing Google secrets in Portal DB by default | The existing invariant is that OAuth access tokens and sensitive runtime credentials stay in sidecar/runtime storage. |
| Google Workspace service accounts, domain-wide delegation, and organization-wide admin automation | This design is limited to personal/member-owned Google accounts. Organization-wide access requires a separate product decision, threat model, and design review. |
| Platform-owned Google OAuth client in Phase 1 | Requires Google OAuth verification and operational ownership; member-provided Desktop OAuth client JSON is the lower-risk first path. |
| Replacing the existing Skills Portal | `gog` should extend the current skills install/status/update path. |

---

## 3. Current Baseline

### 3.1 Existing Skills Flow

iClawAgent already has a skills management path:

```mermaid
sequenceDiagram
  participant Member as Member Browser
  participant PortalWeb as Portal Web
  participant PortalAPI as Portal API
  participant Orch as Orchestrator
  participant Sidecar as iclaw-openclaw-proxy(sidecar)
  participant Gateway as OpenClaw Gateway

  Member->>PortalWeb: Install/manage skill
  PortalWeb->>PortalAPI: /skills/*
  PortalAPI->>PortalAPI: Supabase auth + member ownership
  PortalAPI->>Orch: /instances/:id/skills/*
  Orch->>Sidecar: /admin/skills/*
  Sidecar->>Gateway: openclaw gateway call skills.*
```

The sidecar currently provides:

- `/admin/skills/install`
- `/admin/skills/status`
- `/admin/skills/update`
- `/admin/skills/dep-install`
- `/admin/skills/uninstall`

These are protected by `X-Admin-Token` and are only reached through Orchestrator.

### 3.2 Existing Code To Reuse

| Existing File | Reuse |
|---|---|
| `iclawagent-app/packages/portal-api/src/routes/skills.ts` | Reuse `resolveRunningInstance`, auth/rate-limit route style, and `skill_install_logs` pattern. |
| `iclawagent-app/packages/portal-api/src/services/orchestrator-client.ts` | Add typed `gog` methods next to existing `skillsInstall`, `skillsStatus`, and `skillsUpdate`. |
| `iclawagent-app/packages/orchestrator/src/routes/instances.ts` | Reuse instance lookup, `status === "running"` check, and `callSidecarApi`. Extract helper only if route duplication grows. |
| `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts` | Add thin `/admin/skills/gog/*` handlers that delegate to a sidecar service. |
| `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts` | Reuse `updateSkill()` for non-secret OpenClaw skill config. Do not put `gog` setup logic in this generic gateway file. |
| `iclawagent-app/packages/shared/src/types.ts` | Add cross-package `Gog*` request/response contracts. |
| `iclawagent-app/apps/portal-web/src/app/(dashboard)/skills/page.tsx` | Add `gog` setup UI affordance inside the existing Skills page rather than creating a separate first screen. |
| `iclawagent-app/apps/portal-web/src/lib/api.ts` | Add `api.skills.gog.*` client methods. |
| `iclawagent-app/supabase/migrations/00005_skill_install_logs.sql` | Reuse for setup/install audit logs; add new table only if live sidecar status is not enough. |

### 3.3 Current Sidecar Image

`Dockerfile.openclaw-sidecar` currently:

- Uses `ghcr.io/openclaw/openclaw:2026.4.14` as the base image.
- Runs as `root`.
- Installs Debian packages needed by OpenClaw browser runtime.
- Installs Bun and sidecar dependencies.
- Does not install Homebrew.
- Does not install `gog`.

Because it runs as `root`, the sidecar can install binaries or packages at runtime if the provider allows outbound network access and the filesystem target is writable. For durability across restarts, runtime-installed assets must go under `$OPENCLAW_STATE_DIR` or another mounted persistent path, not rootfs-only paths.

### 3.4 Network And Control Boundary

Per the network contract, OpenClaw Gateway ports are not assumed directly reachable from Orchestrator. Orchestrator should call the sidecar admin surface, and the sidecar bridges local runtime access:

`Orchestrator -> sidecar :8080 -> local Gateway :18789 / filesystem / CLI`

This design must preserve that boundary.

---

## 4. Upstream `gog` Skill Findings

### 4.1 Skill Requirements

The upstream OpenClaw `gog` skill requires:

- `gog` binary in `PATH`.
- A configured Google account/profile.
- Google OAuth credentials or a direct access token depending on setup mode.

The skill's install metadata uses:

```text
brew install steipete/tap/gogcli
```

This is not a reliable assumption for iClawAgent Linux containers unless Homebrew is preinstalled.

### 4.2 Authentication Modes

| Mode | Durable | Suitable For | Notes |
|---|---:|---|---|
| OAuth refresh-token flow | Yes | Normal member Google account | Recommended default for Gmail/Calendar/Drive personal use. |
| Direct access token / personal access token | No | Short-lived testing | Expires and does not auto-refresh. Should be marked temporary. |

The Portal UI may call the short-lived field "Personal access token" if desired, but the backend and docs should label it as temporary and not represent it as a durable connection.

Upstream `gogcli` can support service-account style Google Workspace flows, but iClawAgent's current `gog` product scope is personal/member-owned accounts only. Service-account JSON, domain-wide delegation, and organization-wide Workspace admin commands are not accepted by this design.

### 4.3 Relevant `gogcli` Capabilities

| Capability | Design Impact |
|---|---|
| `gog auth credentials <client_secret.json>` | Sidecar must write uploaded OAuth client JSON to a sidecar-owned path before account authorization. |
| `gog auth add <account> --services ... --remote --step 1` | Portal can start OAuth without a browser in the runtime. |
| `gog auth add <account> --services ... --remote --step 2 --auth-url <redirect-url>` | Portal can complete OAuth by submitting the redirect URL copied from the member's browser. |
| Remote OAuth state expires after a short time | Sidecar status should expose `pending_oauth` with expiry, and Portal should guide the member to restart if expired. |
| `GOG_ACCESS_TOKEN` / `--access-token` | Temporary only; no auto-refresh. Avoid defaulting to this for production. |
| `--enable-commands`, `--disable-commands`, `--gmail-no-send`, `--readonly`, `--no-input`, `--json` | Use these to constrain agent-facing `gog` runs. |
| File keyring backend | Phase 0 must confirm exact env/config needed for encrypted on-disk keyring in a Linux container. |

---

## 5. Proposed Architecture

### 5.1 Service Ownership

| Component | Ownership |
|---|---|
| `apps/portal-web` | Member UI: select `gog`, choose auth mode, submit setup, show setup state. |
| `packages/portal-api` | Member-authenticated API, input validation, running-instance resolution, audit log. |
| `packages/orchestrator` | Internal instance lookup and provider-aware relay to sidecar admin API. |
| `packages/iclaw-openclaw-proxy` | Runtime install, credential file writes, fixed `gog` commands, Gateway `skills.update`. |
| `packages/shared` | Request/response types and setup status contracts. |
| Supabase | Audit/status metadata only; no Google access/refresh tokens by default. |

### 5.2 Required Package Boundaries

- Portal Web only renders UI and calls Portal API.
- Portal API owns member auth, rate limit, input validation, and member-to-instance resolution.
- Orchestrator owns provider-aware relay and should not become a public business API.
- Sidecar owns binary installation, credential file writes, and local `gog` command execution.
- Gateway receives only non-secret skill enablement/env config needed for normal skill discovery.
- Gatekeeper is not part of this feature unless later Google actions need Telegram confirmation UX.

### 5.3 Control Flow

```mermaid
sequenceDiagram
  participant Web as Portal Web
  participant API as Portal API
  participant Orch as Orchestrator
  participant Sidecar as Sidecar
  participant FS as /data
  participant Gateway as OpenClaw Gateway

  Web->>API: POST /skills/gog/setup
  API->>API: validate member + input + resolve running instance
  API->>Orch: POST /instances/:id/skills/gog/setup
  Orch->>Sidecar: POST /admin/skills/gog/setup
  Sidecar->>FS: install/verify $OPENCLAW_STATE_DIR/.iclaw/bin/gog
  Sidecar->>FS: write gog config/credentials under $OPENCLAW_STATE_DIR/.iclaw/gog
  Sidecar->>Gateway: skills.update gog env/enabled
  Sidecar-->>Orch: setup status
  Orch-->>API: setup status
  API-->>Web: setup status
```

### 5.4 Two-Step OAuth Flow

OAuth setup is interactive. The sidecar exposes structured endpoints instead of blocking a single HTTP request indefinitely.

**Single happy-path entry point:** `POST /skills/gog/setup` is the **only** endpoint required for the initial OAuth flow. For OAuth mode, `setup` performs steps 1–2 (installs binary + writes credential files + runs `--remote --step 1`) and returns `pending_oauth` with `authorizationUrl` and `expiresAt`. Portal then calls `POST /skills/gog/oauth/complete` to finish.

**Optional re-trigger:** `POST /skills/gog/oauth/start` exists only as a convenience endpoint to restart `--remote --step 1` if the previous `pendingOauth` expired or was abandoned. It is **not** required for the initial happy path. Calling `oauth/start` while a non-expired pending state exists returns the existing URL idempotently (per Section 11.6).

```mermaid
sequenceDiagram
  participant Web as Portal Web
  participant API as Portal API
  participant Orch as Orchestrator
  participant Sidecar as Sidecar
  participant Google as Google OAuth

  Web->>API: POST /skills/gog/setup (authMode=oauth)
  API->>Orch: POST /instances/:id/skills/gog/setup
  Orch->>Sidecar: POST /admin/skills/gog/setup
  Sidecar->>Sidecar: install binary + write credentials + start remote flow
  Sidecar-->>Web: pending_oauth { authorizationUrl, expiresAt }
  Web->>Google: Member completes Google consent
  Google-->>Web: redirect URL / code
  Web->>API: POST /skills/gog/oauth/complete
  API->>Orch: POST /instances/:id/skills/gog/oauth/complete
  Orch->>Sidecar: POST /admin/skills/gog/oauth/complete
  Sidecar->>Sidecar: gog auth add / verify
  Sidecar-->>Web: connected
```

Expected CLI shape (sidecar invokes real binary with `getGogEnv()`):

```bash
gog auth credentials $OPENCLAW_STATE_DIR/.iclaw/gog/credentials/<client>/client_secret.json
gog auth add <account> --services gmail,calendar,drive,contacts,docs,sheets \
  --gmail-scope readonly --drive-scope readonly --gmail-no-send \
  --remote --step 1
gog auth add <account> --services gmail,calendar,drive,contacts,docs,sheets \
  --remote --step 2 --auth-url '<redirect-url>'
gog auth list --check --no-input
```

Sidecar must capture and redact command output. It may return an authorization URL, an expiry timestamp, and non-secret instructions to Portal. It must not return refresh tokens or OAuth client secrets.

### 5.4.1 `expiresAt` Source

`expiresAt` returned in `GogSetupResponse` / OAuth start response is **computed by the sidecar**, not parsed from `gog auth add --step 1` output. The reasons:

- `gogcli`'s `--remote --step 1` output is not a stable machine-readable schema across versions.
- Remote OAuth pending state is sidecar-tracked anyway (the sidecar must know which `account` is mid-flow to accept `--step 2`).

Sidecar behavior:

- On `oauth/start`, record `pendingOauth.startedAt = now()` and `pendingOauth.expiresAt = now() + OAUTH_REMOTE_TTL`.
- Default `OAUTH_REMOTE_TTL = 10 minutes` (conservative; upstream remote-flow window is short). Configurable via sidecar env `GOG_OAUTH_REMOTE_TTL_SECONDS`.
- On `oauth/complete`, reject with `oauth_state_expired` if `now() > pendingOauth.expiresAt`.
- The authorization URL itself is parsed from the `--step 1` stdout using a strict regex for `https://accounts.google.com/...` lines. If parsing fails, return `gog_binary_install_failed` with a redacted message — never echo raw stdout to Portal.

---

## 6. Runtime Install Strategy

### 6.1 Phase 1: No Dockerfile Renewal

For existing containers, sidecar installs a pinned `gog` release into persistent storage:

| Item | Value |
|---|---|
| Binary path | `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` |
| Config root | `$OPENCLAW_STATE_DIR/.iclaw/gog/config` (via `XDG_CONFIG_HOME=$OPENCLAW_STATE_DIR/.iclaw/gog/config` — see note below) |
| PATH injection | Sidecar adds `$OPENCLAW_STATE_DIR/.iclaw/bin` to `skills.entries.gog.env.PATH` or global skill runtime env. |
| Version pin | `v0.14.0` (hard-coded in sidecar; update by PR when a new version is validated). |
| Linux amd64 artifact | `gogcli_0.14.0_linux_amd64.tar.gz` — `https://github.com/steipete/gogcli/releases/download/v0.14.0/gogcli_0.14.0_linux_amd64.tar.gz` |
| Linux arm64 artifact | `gogcli_0.14.0_linux_arm64.tar.gz` — `https://github.com/steipete/gogcli/releases/download/v0.14.0/gogcli_0.14.0_linux_arm64.tar.gz` |
| URL pattern | `https://github.com/steipete/gogcli/releases/download/v{version}/gogcli_{version}_linux_{arch}.tar.gz` |
| SHA256 (linux_amd64) | `b2adaa503627aa56d9186cf1047a790aa15f8dd18522480dd4ff14060c9dd21b` |
| SHA256 (linux_arm64) | `28eab80326328d4bcbead32ae16b4e66ed9661376d251d60e38b85989b7ca07b` |
| Checksums source | `https://github.com/steipete/gogcli/releases/download/v0.14.0/checksums.txt` |
| Integrity | SHA256 checksum verification against the values above before chmod/use. Delete temp file on mismatch. |
| Reinstall behavior | Idempotent: if `$OPENCLAW_STATE_DIR/.iclaw/bin/gog --version` matches pinned version, skip download. |

> **XDG_CONFIG_HOME note:** `gog` defaults its config path to `~/.config/gogcli/` on Linux (or `$XDG_CONFIG_HOME/gogcli/`). In the container, `~` is the root home dir which is not under `/data` and will be lost on restart. Sidecar **must** set `XDG_CONFIG_HOME=$OPENCLAW_STATE_DIR/.iclaw/gog/config` whenever it executes `gog` directly, and the wrapper script (Section 7.3) must export this variable so OpenClaw skill runs also use the durable path.

Runtime install should use `execFile` and structured downloader logic, not a shell pipeline.

Recommended sidecar behavior:

1. Check `gog --version` using `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`.
2. If missing or wrong version, download the pinned Linux archive/binary to a temp file.
3. Verify SHA256.
4. Install atomically to `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`.
5. Run `$OPENCLAW_STATE_DIR/.iclaw/bin/gog --version`.
6. Update OpenClaw skill config to include `$OPENCLAW_STATE_DIR/.iclaw/bin` in `PATH`.

If any of these steps cannot be done safely on an existing container, sidecar should return:

```json
{
  "ok": false,
  "status": "needs_image_upgrade",
  "message": "gog cannot be installed safely in this runtime image"
}
```

This gives Portal a clear state and avoids pretending setup succeeded.

### 6.1.1 `skills.update` Payload Shape

After successful binary install (and after any per-account credential file write), sidecar calls `gateway-rpc.updateSkill()` with a structured payload. The exact JSON sent to OpenClaw Gateway:

> **Runtime path resolution required.** `updateSkill()` serializes the env object directly into Gateway RPC params — shell variables such as `$OPENCLAW_STATE_DIR` and `${PATH}` are **not** expanded by OpenClaw. Sidecar must compute concrete absolute strings in TypeScript before calling `updateSkill()`:
> ```ts
> const stateDir = getStateDir(); // reads OPENCLAW_STATE_DIR env var
> const gogBinDir = path.join(stateDir, '.iclaw/bin');
> const gogConfigHome = path.join(stateDir, '.iclaw/gog/config');
> const basePath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
> ```
> The JSON below uses `<resolved-…>` placeholders to indicate where these concrete values go.

```json
{
  "skillKey": "gog",
  "enabled": true,
  "env": {
    "PATH": "<resolved-gogBinDir>:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "XDG_CONFIG_HOME": "<resolved-gogConfigHome>",
    "GOG_ACCOUNT": "<account-email>",
    "GOG_CLIENT": "<client-slug>",
    "GOG_JSON": "true",
    "GOG_COLOR": "never",
    "GOG_TIMEZONE": "UTC",
    "GOG_GMAIL_NO_SEND": "true",
    "GOG_DISABLE_COMMANDS": ""
  }
}
```

Rules:

- `PATH` must be prepended (not replaced) so existing skill binaries remain reachable. Sidecar builds from a known-safe baseline (`/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`) and prepends the resolved `gogBinDir` absolute string. Do **not** use shell variable syntax.
- `XDG_CONFIG_HOME` must be `$OPENCLAW_STATE_DIR/.iclaw/gog/config` so OpenClaw skill runs find durable `gog` config (see Section 6.1 XDG note).
- `env` carries **only non-secret values**. No tokens, no refresh material, no keyring passwords. (Re-states Section 7.2.)
- The wrapper at `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` (Section 7.3) injects the secret `GOG_KEYRING_BACKEND` and `GOG_KEYRING_PASSWORD` values at exec time from sidecar-owned files; those values never appear in `skills.update`.
- `GOG_JSON=true` (not `"1"`) is the correct value per the gogcli README; it enables machine-readable output by default.
- `GOG_COLOR=never` prevents ANSI escape codes from leaking into JSON output.
- `GOG_TIMEZONE=UTC` ensures consistent timestamp output regardless of container locale.
- `GOG_GMAIL_NO_SEND=true` enforces the Section 10.1 no-send default at the env layer, not just the skill-prompt layer.
- `GOG_DISABLE_COMMANDS` starts empty; populate with a comma-separated denylist if specific commands must be blocked (e.g., `"gmail.send,drive.delete"`).
- Optional later additions follow the same non-secret rule.

On disconnect (Section 11.2), sidecar calls `updateSkill()` again with `enabled: false` and `env: {}`.

### 6.1.2 Install Ordering: Skill Content vs Binary

`POST /admin/skills/gog/setup` is the **single sidecar entry point**; Portal does not need to sequence multiple admin calls. Sidecar performs the following ordered steps internally and short-circuits on the first failure:

1. Verify or install OpenClaw skill content for `gog` via the existing `skills.install` flow (sidecar service call, not a re-entry through Portal/Orchestrator). If skill content is already at the expected version, this is a no-op.
2. Verify or install the `gog` binary at `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` (Section 6.1).
3. Write/refresh credential files under `$OPENCLAW_STATE_DIR/.iclaw/gog` (Section 7.1) according to `authMode`.
4. For OAuth mode, do **not** complete OAuth here — return `pending_oauth` with `authorizationUrl` and `expiresAt`. Portal is responsible for calling `oauth/complete` next.
5. Call Gateway `skills.update` per Section 6.1.1.
6. For non-OAuth modes, run `gog auth list --check --no-input` and return `connected` or `gog_auth_check_failed`.

Portal sequencing is therefore: `setup` -> `oauth/complete` -> `status`. The OAuth `--remote --step 1` invocation is folded **into** `setup` for `authMode=oauth`; Portal does not call `/skills/gog/oauth/start` for the initial happy path. `oauth/start` is reserved as an optional re-trigger when the prior `pendingOauth` expired (per Section 5.4 and Section 11.6). There is no requirement for Portal to call `/skills/install` separately for `gog`; setup owns the full chain.

### 6.2 Phase 3: Docker Image Support

If runtime install proves slow or fragile, add a new image layer that bakes the `gog` binary into `Dockerfile.openclaw-sidecar`. Phase 3 must integrate cleanly with the wrapper/secret model from Section 7.3 and the supply-chain rules from Section 6.1.

#### 6.2.1 Baked-Binary Contract (Wrapper Integration)

The image-baked binary must coexist with the Section 7.3 wrapper. There is **one** OpenClaw-visible `gog` entry point regardless of phase: the wrapper at `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`.

| Item | Value |
|---|---|
| Image-baked binary path | `/usr/local/bin/gog-real` (rootfs, baked at build time) |
| Runtime real-binary path | `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` (durable storage, populated by sidecar `setup`) |
| OpenClaw-visible entry | `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` (wrapper from Section 7.3) |

Sidecar `setup` behavior in Phase 3:

1. Detect the baked binary at `/usr/local/bin/gog-real`.
2. If present and version matches the pinned version, **skip download** entirely.
3. Copy (or symlink) `/usr/local/bin/gog-real` to `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` with mode `0755`. A copy is preferred so the durable path remains usable even if the rootfs binary is later removed by an image change; a symlink is acceptable if disk usage is a concern. Sidecar must record which strategy it used so disconnect/cleanup logic does not delete a baked rootfs file.
4. Create the wrapper script at `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` exactly as specified in Section 7.3, with mode `0755`.
5. Continue with credential file writes and `skills.update` per Sections 6.1.1-6.1.2.

Hard rules:

- **OpenClaw skill execution always goes through the wrapper** regardless of phase. Phase 3 does not put `/usr/local/bin/gog-real` (or any baked binary path) directly on the OpenClaw `PATH` and does not place it in `skills.update` env. The reason: only the wrapper injects `GOG_KEYRING_BACKEND`, `GOG_KEYRING_PASSWORD`, and `XDG_CONFIG_HOME` from sidecar-owned files. Bypassing the wrapper would either leak the keyring password or break credential reads.
- **The baked binary path must never appear in `skills.update` env or any OpenClaw-visible config.** Sidecar's `getGogEnv()` helper (Section 7.3) and the `skills.update` payload (Section 6.1.1) remain unchanged from Phase 1 - both reference the wrapper path or the durable real-binary path under `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real`, never `/usr/local/bin/gog-real`.
- The wrapper script content from Section 7.3 (which execs `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real`) is identical in Phase 1 and Phase 3. Only the population strategy of the durable real-binary path differs.

#### 6.2.2 Supply-Chain Rules For Build-Time Installation

`Dockerfile.openclaw-sidecar` must follow the same supply-chain discipline as the Section 6.1 runtime install:

- **Pinned version parity.** The Dockerfile must pin the **same** `gogcli` version as Section 6.1 (currently `v0.14.0`). The pinned version exists in two places: the Dockerfile build arg / RUN command, and the sidecar runtime constant used for download fallback. **A PR that updates one must update both** - CI should fail or a code review should reject any change that drifts these two values.
- **SHA256 verification before use.** The Dockerfile `ADD` or `RUN` step that installs `gog` must verify the SHA256 checksums from Section 6.1 (`b2adaa50...` for linux_amd64, `28eab803...` for linux_arm64) **before** any `chmod` or use. A typical pattern: download the artifact and `checksums.txt` to a temp path, run `sha256sum -c` against the pinned values, then extract and `install -m 0755` to `/usr/local/bin/gog-real`. Build must fail on mismatch.
- **No Homebrew.** Homebrew formula installs (`brew install steipete/tap/gogcli`) are **not acceptable** for Phase 3 because Homebrew is not present in the base image, adds significant image size, and shifts trust to the tap maintainer's release cadence. Use the direct GitHub release artifact from Section 6.1 (`https://github.com/steipete/gogcli/releases/download/v{version}/gogcli_{version}_linux_{arch}.tar.gz`) instead.
- **Multi-arch.** If the sidecar image is built for both linux/amd64 and linux/arm64, the Dockerfile must select the correct artifact and SHA256 per architecture (typically via `TARGETARCH`).

#### 6.2.3 Rollout And Rollback

When sidecar returns `needs_image_upgrade` (Section 6.1), members are temporarily blocked from `gog` setup until their runtime is upgraded to the new image. Phase 3 rollout sequencing:

- **Who upgrades existing instances.** Orchestrator admin action, **triggered by ops** after the new sidecar image is pushed to GHCR. Members do not self-trigger image upgrades; this preserves the existing operational ownership of base-image rollouts.
- **How upgrade is sequenced.** Follow the existing `iclaw-openclaw-image-ghcr` skill / GHCR tag-based upgrade pattern: push the tagged image to GHCR, **canary a small subset** of instances (typically internal / opt-in members), verify successful `setup` and `gog --version` against the wrapper, then proceed with fleet-wide rollout. Do not skip canary - Phase 3 introduces a new failure mode (build-time supply-chain) that runtime-install does not exercise.
- **Credential preservation.** Member credentials under `$OPENCLAW_STATE_DIR/.iclaw/gog/` (OAuth client JSON, profiles, keyring password, env files) **survive** the image upgrade because they live on durable persistent storage, not on rootfs. Only `/usr/local/bin/gog-real` and the rest of the rootfs are replaced. The sidecar `setup` step that runs after upgrade detects existing credential state and is idempotent (Section 6.1.2).
- **Rollback.** If the new image breaks `setup` (e.g., baked binary corrupt, wrapper creation fails, or a regression in sidecar code shipped alongside the image), **rollback to the prior image tag restores Phase 1 runtime-install behavior** automatically. Rationale: the sidecar `setup` service detects missing `/usr/local/bin/gog-real` and falls back to the Section 6.1 download path. No code-level rollback toggle is required - the binary detection check is the rollback mechanism.
- **Member notification.** Portal surfaces `needs_image_upgrade` with a clear member-visible message ("Setup will be available after your runtime is updated") and **suppresses retry loops**: the UI must not auto-retry `setup` while the runtime image is at a version that returns `needs_image_upgrade`. Section 9.3 already marks `needs_image_upgrade` as a terminal state for the current runtime image; Phase 3 reinforces that contract.

---

## 7. Credential And State Storage

### 7.1 Storage Locations

| Data | Suggested Location | Secret | Notes |
|---|---|---:|---|
| `gog` binary | `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` (wrapper script) | No | Persistent across restarts. Wrapper `exec`s `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real`. |
| `gog` real binary | `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` | No | Actual gogcli binary extracted from tarball. |
| gog config (XDG) | `$OPENCLAW_STATE_DIR/.iclaw/gog/config/gogcli/config.json` | No | Sidecar sets `XDG_CONFIG_HOME=$OPENCLAW_STATE_DIR/.iclaw/gog/config` so gog writes here instead of `~/.config/gogcli/`. |
| Keyring password | `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password` | Yes | Random password generated by sidecar on first setup; used with `GOG_KEYRING_BACKEND=file`. Never logged or sent to Portal. |
| OAuth client JSON | `$OPENCLAW_STATE_DIR/.iclaw/gog/credentials/<account>/client.json` | Yes | Member-provided Google OAuth Desktop client. |
| OAuth refresh token/profile | `$OPENCLAW_STATE_DIR/.iclaw/gog/profiles/<account>/...` | Yes | Written by `gog` CLI via the file keyring backend. |
| Temporary access token | Sidecar-owned file under `$OPENCLAW_STATE_DIR/.iclaw/gog/temp/...` | Yes | Short-lived only; avoid `openclaw.json`. |
| Setup status metadata | Supabase optional | No secrets | Connected mode, account email, scopes, last verified time. |

### 7.1.1 File Permission Mode Bits

All credential files written by the sidecar must use restrictive Unix permissions. Sidecar runs as `root` in the OpenClaw container, so file mode is the primary defense against in-container readers.

| Path | Mode | Owner |
|---|---|---|
| `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` | `0755` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/` (dir) | `0700` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/config/` (dir, XDG_CONFIG_HOME) | `0700` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/config/gogcli/` (dir) | `0700` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/config/gogcli/config.json` | `0600` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/credentials/<account>/client.json` | `0600` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/profiles/<account>/` (dir) | `0700` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/profiles/<account>/*` | `0600` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/temp/<token-file>` | `0600` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password` (wrapper) | `0600` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/env/<account>.env` (wrapper) | `0600` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` (wrapper) | `0755` | `root:root` |
| `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` (wrapper script) | `0755` | `root:root` |

Sidecar must `fs.chmod` (or open with explicit mode) immediately after creating each file. Directory creation must use `fs.mkdir({ recursive: true, mode: 0o700 })` for any path under `$OPENCLAW_STATE_DIR/.iclaw/gog`.

### 7.2 Secret Handling Rules

- Do not log account tokens, OAuth client secrets, refresh tokens, or access tokens.
- Do not return secret values from status endpoints.
- Do not write Google tokens into `openclaw.json` unless OpenClaw requires it and values are protected by the runtime secret model.
- Prefer sidecar-owned files under `$OPENCLAW_STATE_DIR/.iclaw/gog` with restrictive permissions.
- Only non-secret skill config should be sent through `skills.update` or `config.patch`.
- If `gog` requires keyring env vars for OpenClaw tool execution, prefer a sidecar-managed wrapper that reads secret material from `$OPENCLAW_STATE_DIR/.iclaw/gog` rather than writing secret env values into `openclaw.json`.
- `skills.entries.gog.env` should be limited to non-secret values such as `PATH`, `GOG_ACCOUNT`, `GOG_CLIENT`, `GOG_JSON`, and command constraints unless a later security review explicitly approves a secret env.

### 7.3 Runtime Wrapper (Required)

The gogcli README confirms that Linux containers have no OS keyring. `gog` natively supports `GOG_KEYRING_BACKEND=file` with a password in `GOG_KEYRING_PASSWORD`. Since the password is a secret it **cannot** go into `skills.update` env (non-secret only per Section 7.2). The wrapper is therefore required — not optional.

**Confirmed env vars from gogcli README:**

| Variable | Value | Secret |
|---|---|---:|
| `GOG_KEYRING_BACKEND` | `file` | No |
| `GOG_KEYRING_PASSWORD` | Random password stored at `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password` | Yes |
| `XDG_CONFIG_HOME` | `$OPENCLAW_STATE_DIR/.iclaw/gog/config` | No |

**Wrapper layout:**

| Path | Purpose |
|---|---|
| `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` | Actual gogcli binary extracted from the release tarball. |
| `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` | Shell wrapper (mode `0755`) that reads secret env from sidecar-owned files and `exec`s `gog-real "$@"`. |
| `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password` | File containing the keyring password (mode `0600`, `root:root`). |

**Wrapper script (`$OPENCLAW_STATE_DIR/.iclaw/bin/gog`):**

> **Path rendering at setup time (required).** The sidecar writes this script at setup time using `getStateDir()` to produce concrete absolute strings — **not** shell variable references. `$OPENCLAW_STATE_DIR` must never appear as a literal string inside the written-out wrapper because the variable may not be set in the OpenClaw skill execution environment. The example below uses `<resolved-state-dir>` to represent the absolute path returned by `getStateDir()` (e.g., `/data`).

```sh
#!/bin/sh
export GOG_KEYRING_BACKEND=file
export GOG_KEYRING_PASSWORD="$(cat <resolved-state-dir>/.iclaw/gog/secrets/keyring.password)"
export XDG_CONFIG_HOME=<resolved-state-dir>/.iclaw/gog/config
exec <resolved-state-dir>/.iclaw/gog/bin/gog-real "$@"
```

The sidecar generates this script body in TypeScript (e.g., with a template literal over `getStateDir()`), writes it to `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`, and sets mode `0755`. A unit test asserting that the written script contains no literal `$OPENCLAW_STATE_DIR` string is required (see Section 13.5.3).

**Keyring password initialization:** On first `gog` binary install (Section 6.1.2 step 2), sidecar generates a 32-byte cryptographically random hex password, writes it to `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password` with mode `0600`, and uses it for subsequent `gog auth` calls. The same password persists across sidecar restarts because the file is under `$OPENCLAW_STATE_DIR` (durable storage). If the file is lost, all stored `gog` tokens become unreadable and the member must reconnect.

**Sidecar direct calls:** When sidecar itself executes `gog` commands (Section 11.1 allowlist), it must also set `GOG_KEYRING_BACKEND`, `GOG_KEYRING_PASSWORD`, and `XDG_CONFIG_HOME` in the `execFile` environment — not rely on the wrapper, since the wrapper path is for OpenClaw skill execution. Use a shared helper `getGogEnv(): Record<string, string>` in `services/gog-skill.ts` to build this env object consistently.

**Error recovery:** If `gog auth doctor` returns `aes.KeyUnwrap(): integrity check failed`, it means the keyring password file was regenerated while old tokens exist. Sidecar should return `gog_auth_check_failed` and prompt the member to reconnect.

---

## 8. API Design

### 8.1 Portal API

```http
POST /skills/gog/setup              # required entry; folds OAuth step 1 for authMode=oauth
GET  /skills/gog/status
DELETE /skills/gog/disconnect

POST /skills/gog/oauth/start        # optional: restart step 1 if pendingOauth expired/abandoned
POST /skills/gog/oauth/complete     # required to finish OAuth flow
```

Portal API responsibilities:

- Authenticate Supabase member session.
- Resolve member's running instance.
- Validate payloads.
- Write audit/status rows without secrets.
- Call Orchestrator.

### 8.2 Orchestrator

```http
POST /instances/:id/skills/gog/setup              # required entry; folds OAuth step 1 for authMode=oauth
GET  /instances/:id/skills/gog/status
DELETE /instances/:id/skills/gog/disconnect

POST /instances/:id/skills/gog/oauth/start        # optional: restart step 1
POST /instances/:id/skills/gog/oauth/complete     # required to finish OAuth flow
```

Orchestrator responsibilities:

- Load instance row.
- Require `status === "running"`.
- Use existing provider-aware `callSidecarApi`.
- Avoid direct Gateway calls.

### 8.3 Sidecar Admin API

```http
POST /admin/skills/gog/setup              # required entry; folds OAuth step 1 for authMode=oauth
GET  /admin/skills/gog/status
DELETE /admin/skills/gog/disconnect

POST /admin/skills/gog/oauth/start        # optional: restart step 1
POST /admin/skills/gog/oauth/complete     # required to finish OAuth flow
```

Sidecar responsibilities:

- Install/verify `gog`.
- Write credential/config files.
- Run allowlisted `gog` commands through `execFile`.
- Enable/update the OpenClaw `gog` skill through `skills.update`.
- Verify setup with `gog auth list --check --no-input` or an equivalent non-interactive command.

### 8.4 Request Types

```ts
type GogAuthMode = "oauth" | "temporary_access_token";

interface GogSetupRequest {
  accountEmail: string;
  authMode: GogAuthMode;
  services: Array<"gmail" | "calendar" | "drive" | "contacts" | "docs" | "sheets">;
  oauthClientJson?: unknown;
  temporaryAccessToken?: string;
}

interface GogSetupResponse {
  ok: boolean;
  status: "pending_oauth" | "connected" | "failed" | "needs_image_upgrade";
  accountEmail?: string;
  authMode: GogAuthMode;
  message?: string;
  authorizationUrl?: string;
  expiresAt?: string;
}

interface GogStatusResponse {
  installed: boolean;
  connected: boolean;
  accountEmail?: string;
  authMode?: GogAuthMode;
  temporary?: boolean;
  lastVerifiedAt?: string;
  missing?: {
    bins?: string[];
    credentials?: string[];
  };
}
```

### 8.5 Error Codes

Use stable machine-readable errors so Portal can show the correct next action:

| Error Code | Meaning | User Action |
|---|---|---|
| `no_running_instance` | Member has no running instance. | Start instance first. |
| `gog_binary_install_failed` | Runtime install failed. | Retry; if persistent, image upgrade required. |
| `needs_image_upgrade` | Existing container cannot support safe install. | Wait for upgraded runtime image. |
| `oauth_state_expired` | Remote OAuth step 1 state expired. | Restart OAuth setup. |
| `oauth_invalid_redirect` | Submitted redirect URL missing code/state or does not match pending state. | Submit full redirect URL. |
| `gog_auth_check_failed` | `gog auth list --check` failed. | Reconnect account. |
| `temporary_token_expired` | Direct access token no longer works. | Reconnect with OAuth or provide new token. |
| `unsupported_service` | Requested service is not in the allowlist. | Select supported services. |

---

## 9. Portal UI Design

The existing Skills page should add a special setup affordance for installed skills whose `name` or slug is `gog`.

### 9.1 Installed Skill Row

For `gog`, show:

- Enable/disable toggle.
- Dependency status (`gog` binary present or missing).
- Connection status (`Connected`, `Needs setup`, `Temporary token`, `Error`).
- `Setup` or `Reconnect` action.

### 9.2 Setup Dialog

Fields:

| Field | Required | Notes |
|---|---:|---|
| Account email | Yes | Validate email shape. |
| Auth mode | Yes | OAuth default; temporary access token only if testing mode is enabled. |
| Services | Yes | Multi-select. |
| OAuth client JSON | OAuth mode | Client ID/secret file from Google Cloud. |
| Temporary access token | Temporary mode | Warn that it expires and will stop working. |

The UI should not describe command-line internals. It should focus on account, connection status, and setup errors.

### 9.3 UI State Machine

```text
not_installed
  -> installing_binary
  -> needs_setup
  -> pending_oauth
  -> connected
  -> verification_failed
  -> disconnected
```

`needs_image_upgrade` is a terminal state for the current runtime image and should not loop retries automatically.

---

## 10. Validation Rules

| Field | Rule | Layer |
|---|---|---|
| `accountEmail` | Valid email shape, max 320 chars | Portal Web, Portal API, Sidecar |
| `authMode` | Enum only | Portal API, Sidecar |
| `services` | Non-empty allowlist | Portal API, Sidecar |
| `oauthClientJson` | JSON object with required Google OAuth Desktop client keys (see 10.2) | Portal API, Sidecar |
| `temporaryAccessToken` | Non-empty string, max length, secret redaction | Portal API, Sidecar |

Sidecar should treat all inputs as untrusted and should never concatenate these values into shell commands.

### 10.1 Recommended Allowlist Defaults

First release should default to least privilege:

| Setting | Default |
|---|---|
| Services | `gmail`, `calendar`, `drive`, `contacts`, `docs`, `sheets` only. |
| OAuth scope flags | Use `--gmail-scope readonly` and `--drive-scope readonly` during `gog auth add` unless the member explicitly enables write access. |
| Command output | `GOG_JSON=true` and `--no-input` via env (Section 6.1.1). |
| Gmail sending | Disabled via `GOG_GMAIL_NO_SEND=true` env and `--gmail-no-send` during auth; member must explicitly enable. |
| Destructive commands | `GOG_DISABLE_COMMANDS` starts empty; populate as needed. Skill prompt guidance provides additional guardrail. |
| Organization-wide Workspace/admin commands | Not supported by this personal/member-owned design. |
| Keep, Chat, Admin, Groups, Classroom | Not supported by this design; require a separate future recharter. |

---

### 10.2 Required JSON Keys

#### OAuth Client JSON (Desktop client from Google Cloud Console)

The uploaded JSON must match Google's Desktop OAuth client schema. Sidecar and Portal API must reject the payload unless **all** of the following keys are present and non-empty strings under the `installed` envelope:

```json
{
  "installed": {
    "client_id": "<string>",
    "client_secret": "<string>",
    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
    "token_uri": "https://oauth2.googleapis.com/token",
    "redirect_uris": ["http://localhost", "urn:ietf:wg:oauth:2.0:oob"]
  }
}
```

Required keys: `installed.client_id`, `installed.client_secret`, `installed.auth_uri`, `installed.token_uri`, `installed.redirect_uris` (non-empty array).

Validation must reject `web` or `service_account` shaped JSON in this field with error `unsupported_oauth_client_type`. Service-account JSON is not accepted by this design.

#### Validation Layer

- Portal API performs **shape-only** validation (key presence, type, length caps) and never logs values.
- Sidecar repeats the same validation before writing to disk and additionally verifies that `client_secret` length falls within sane bounds.

## 11. Security Considerations

### 11.1 Command Execution

Allowed sidecar commands should be fixed in code. Sidecar must invoke the real binary directly (not the wrapper) and supply env via `getGogEnv()`:

- `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real --version`
- `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real auth credentials <path>`
- `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real auth add <account> --services ... --remote --step 1`
- `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real auth add <account> --services ... --remote --step 2 --auth-url <url>`
- `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real auth list --check --no-input`
- `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real auth doctor --check` (diagnostic: keyring integrity)
- `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real auth remove <account>` (disconnect path)
- `openclaw gateway call skills.update ...`

Do not expose an API that accepts arbitrary commands or command fragments.

### 11.2 OAuth And Token Safety

- Temporary access-token mode should be marked as non-durable.
- Refresh tokens must not be logged.
- Status endpoints must redact credential material.
- Disconnect semantics (`DELETE /admin/skills/gog/disconnect` for the selected `accountEmail`) are fully specified:
  1. Sidecar removes the per-account credential tree: `$OPENCLAW_STATE_DIR/.iclaw/gog/credentials/<account>/`, `$OPENCLAW_STATE_DIR/.iclaw/gog/profiles/<account>/`, `$OPENCLAW_STATE_DIR/.iclaw/gog/temp/<account>.*` (if present), and `$OPENCLAW_STATE_DIR/.iclaw/gog/env/<account>.env` (wrapper option).
  2. Sidecar does **not** remove `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` or the OpenClaw skill content; reconnect should not require re-downloading the binary.
  3. If the disconnected account was the only configured account, sidecar calls Gateway `skills.update` with `{ "skillKey": "gog", "enabled": false, "env": {} }` per Section 6.1.1.
  4. If other personal accounts remain configured in a future multi-account enhancement, sidecar calls `skills.update` with the next default account's `GOG_ACCOUNT` / `GOG_CLIENT`. Phase 1 and Phase 2A support a single account, so this branch is dormant.
  5. Supabase row in `member_skill_connections` (if the optional table is enabled per Section 12) is **deleted**, not soft-deleted, so reconnect is a clean slate. If the table is not yet implemented (Phase 1 default), no DB write is required.
  6. Sidecar returns a `gog_disconnected` event in its response; Portal API receives this event and writes the `skill_install_logs` row with action `gog_disconnected` (Section 15.1.1). No secret material is logged.
  7. Sidecar returns `{ ok: true, status: "disconnected" }`. Idempotent: a second disconnect against an already-disconnected account returns the same response without error.

### 11.3 Skill Prompt Risk

The `gog` skill grants the agent ability to perform Google actions for the member-owned account. The first phase should consider conservative command/scopes defaults:

- Prefer read-only scopes where possible.
- Require explicit user confirmation in the agent workflow for destructive operations.
- Consider service allowlist and command allowlist in skill env/config.

### 11.4 Instance Isolation

All `gog` config and credentials remain in the member's own instance storage. No shared cross-member Google credential cache should be introduced.

### 11.5 Agent Runtime Risk

Once a member connects Google credentials to a runtime, any enabled agent/tool path that can invoke `gog` may act with those Google permissions. This is expected for the skill, but the blast radius must be constrained:

- Keep first-release scopes narrow.
- Prefer read-only setup until write/send flows have confirmation UX.
- Do not enable organization-wide Workspace/admin commands.
- Log setup and disconnect events, but not individual Google data payloads.
- Treat `gog` credentials as member runtime secrets, not platform credentials.

---

### 11.6 Concurrency

Overlapping setup/oauth/start/oauth/complete/disconnect requests for the same instance must not corrupt sidecar state.

- Sidecar maintains a per-instance in-memory mutex (single Bun process per sidecar) keyed by `gog:<accountEmail>` for setup-class operations and `gog:*` for disconnect.
- Setup-class operations (`setup`, `oauth/start`, `oauth/complete`) acquire the per-account mutex; if held, the new request returns HTTP `409` with error code `gog_setup_in_progress`. Portal API surfaces this as a non-retryable user-facing message ("Another setup step is in progress; please wait").
- Disconnect acquires both the per-account mutex and a global `gog:*` mutex; concurrent setup attempts during disconnect return `409 gog_setup_in_progress`.
- A pending OAuth flow is single-slot per account: a second `oauth/start` for the same account while a prior `pendingOauth` exists and has not expired returns the **existing** `authorizationUrl` and `expiresAt` (idempotent restart-safe). To explicitly abandon a pending flow, Portal calls `disconnect` first.
- Mutex hold timeout: `30 seconds`. If exceeded (e.g., a stuck `gog auth add`), sidecar releases the mutex, kills the child process, and returns `gog_binary_install_failed`.

Portal API does not need its own mutex — the sidecar 409 is the source of truth — but should debounce the setup button on the client to avoid trivial double-submits.

## 12. Data Model

The existing `skill_install_logs` table can log install/setup operations but is not enough for setup status. Add a future table only if Portal needs status without waking the instance.

Proposed optional table:

```sql
CREATE TABLE member_skill_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id),
  instance_id TEXT NOT NULL,
  skill_key TEXT NOT NULL,
  auth_mode TEXT NOT NULL,
  account_email TEXT NOT NULL,
  status TEXT NOT NULL,
  temporary BOOLEAN NOT NULL DEFAULT false,
  last_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(member_id, instance_id, skill_key, account_email)
);
```

Do not store tokens, OAuth client secrets, or refresh tokens in this table.

### 12.1 Migration And Type Updates

Required only if cached status is implemented:

| Source Of Truth | Change |
|---|---|
| `iclawagent-app/supabase/migrations/` | Add migration for `member_skill_connections`. |
| `iclawagent-app/packages/shared/src/types.ts` | Add row/contract types for `Gog*` payloads and optional cached connection row. |
| Portal API routes/tests | Ensure members can only read/write their own connection metadata. |

Phase 1 may skip this table and query live sidecar status to keep the first implementation smaller.

### 12.2 Phase 2A Cached Status Requirements

If Phase 2A includes `member_skill_connections`, the handoff must make the table a non-secret personal connection cache only:

- Store only `member_id`, `instance_id`, `skill_key`, `auth_mode`, `account_email`, `status`, `temporary`, and verification timestamps.
- Restrict `auth_mode` to `oauth` and `temporary_access_token`; do not include `service_account`.
- Add RLS so members can read only their own rows; writes should stay server-side through Portal API.
- Add Portal API tests for member isolation, no-secret persistence, disconnect deletion, and stale/stopped-instance status rendering.
- Add shared row/contract types in `packages/shared/src/types.ts` only if the table is implemented.

---

## 13. Testing Strategy

### 13.1 Unit Tests

| Package | Tests |
|---|---|
| `packages/shared` | Contract types compile and enum validation helpers if added. |
| `packages/portal-api` | Reject invalid payloads, require running instance, call correct orchestrator client method, redact errors. |
| `packages/orchestrator` | Relay correct sidecar path, reject non-running instance, preserve provider-aware `callSidecarApi`. |
| `packages/iclaw-openclaw-proxy` | Install idempotency, checksum mismatch, `needs_image_upgrade`, OAuth start/complete parsing, secret redaction, command allowlist. |
| `apps/portal-web` | Setup dialog validation and state rendering if component tests exist; otherwise cover through typecheck and manual verification. |

### 13.2 Integration Tests

- Mock sidecar download of `gog` binary.
- Mock `gog auth list --check --no-input`.
- Verify sidecar writes files under `$OPENCLAW_STATE_DIR/.iclaw/gog` only.
- Verify `skills.update` receives non-secret env only.
- Verify temporary access-token mode is marked temporary and never logged.
- Verify OAuth step 2 rejects expired/mismatched state.

### 13.3 Manual Verification

For a running test instance:

1. Install `gog` skill content.
2. Trigger `gog` setup from Portal.
3. Verify `$OPENCLAW_STATE_DIR/.iclaw/bin/gog --version`.
4. Complete OAuth setup.
5. Verify `gog auth list --check --no-input`.
6. Ask OpenClaw through Telegram to perform a read-only Google action.
7. Disconnect and verify the skill cannot use Google APIs afterward.

### 13.4 Verification Commands

Run from the repository root:

```bash
pnpm --dir iclawagent-app typecheck
pnpm --dir iclawagent-app test
pnpm --dir iclawagent-app vitest run packages/portal-api/src/__tests__/skills.test.ts
pnpm --dir iclawagent-app vitest run packages/orchestrator/src/__tests__/instances-gog-skill.test.ts
pnpm --dir iclawagent-app vitest run packages/iclaw-openclaw-proxy/src/__tests__/gog-skill.test.ts
pnpm --dir iclawagent-app build
```

If the Developer Agent names different test files, use the closest package-specific Vitest command. Do not use `pnpm lint`; this workspace does not currently define a reliable lint script.

### 13.5 Phase 3 Verification (Docker Image Support)

When Phase 3 is implemented, the following additional checks are required on top of the Phase 1 unit/integration test suite. They cover the four Phase 3 contracts introduced in Section 6.2: baked-binary path, wrapper integration, supply-chain pin, and `needs_image_upgrade` mapping.

#### 13.5.1 Docker Build Smoke Test

```bash
docker build -f iclawagent-app/Dockerfile.openclaw-sidecar -t iclaw-sidecar-test .
docker run --rm iclaw-sidecar-test test -x /usr/local/bin/gog-real
docker run --rm iclaw-sidecar-test /usr/local/bin/gog-real --version
```

Pass criteria:

- `docker build` succeeds with the pinned `gogcli` version (Section 6.2.2) and the SHA256 verification step does not fail.
- The image contains an executable `/usr/local/bin/gog-real`.
- `/usr/local/bin/gog-real --version` reports the same version that is pinned in the sidecar runtime constant. Drift between the Dockerfile pin and the runtime constant must fail the test.

#### 13.5.2 Container Smoke Test (Wrapper And Env)

Run the image with a writable mount for `$OPENCLAW_STATE_DIR`, trigger sidecar `setup`, then verify the wrapper using two assertions:

**Step 1 — Wrapper content assertion (static; no container-shell env dependency):**

```bash
# Verify the wrapper contains no literal $OPENCLAW_STATE_DIR references:
docker exec <container> sh -c '! grep -q "\$OPENCLAW_STATE_DIR" "$OPENCLAW_STATE_DIR/.iclaw/bin/gog"'
# Pass: exits 0 (no matches found). Fail: exits non-zero (variable reference present).
```

This asserts that the sidecar rendered the wrapper with concrete absolute paths per Section 7.3, not shell variable references that would break if `OPENCLAW_STATE_DIR` is unset in the OpenClaw skill execution env.

**Step 2 — Full credential stack exercise via `gog auth doctor`:**

```bash
# Invoke through the wrapper (not directly via gog-real) to exercise the full injection path:
docker exec <container> "$OPENCLAW_STATE_DIR/.iclaw/bin/gog" auth doctor --check
```

Pass criteria:

- Step 1 grep returns `0` (wrapper has no literal `$OPENCLAW_STATE_DIR` references).
- Step 2 `gog auth doctor --check` exits without `aes.KeyUnwrap(): integrity check failed` (proves wrapper injected `GOG_KEYRING_BACKEND=file`, `GOG_KEYRING_PASSWORD`, and `XDG_CONFIG_HOME` into the child process successfully).
- A `skills.update` payload trace from sidecar logs shows **no `GOG_KEYRING_PASSWORD` key** in the env object passed to OpenClaw Gateway. (Re-asserts Section 6.1.1 and Section 7.2.)

#### 13.5.3 Sidecar Baked-Binary Detection Test

Unit/integration test in `packages/iclaw-openclaw-proxy/src/__tests__/gog-skill.test.ts`:

- Test name: `setup detects baked /usr/local/bin/gog-real and skips download`.
- Setup: mock fs so `/usr/local/bin/gog-real` exists with the pinned version output. Mock the downloader as a spy.
- Assertions:
  - The downloader is **not called**.
  - `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` is created (copy or symlink) with mode `0755`.
  - `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` wrapper is created with mode `0755` and the script body matches Section 7.3.
  - `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password` is created with mode `0600` (or preserved if already present from a prior setup).
  - The complementary fallback test (baked binary missing) confirms the downloader **is** called and the rest of the chain still runs - this is the rollback path from Section 6.2.3.

#### 13.5.4 Orchestrator `needs_image_upgrade` Mapping Test

Unit/integration test in `packages/orchestrator/src/__tests__/instances-gog-skill.test.ts` and `packages/portal-api/src/__tests__/skills.test.ts`:

- Test name: `needs_image_upgrade response maps to terminal member-visible state and does not trigger automatic retry`.
- Assertions:
  - When sidecar returns `{ ok: false, status: "needs_image_upgrade", ... }`, Orchestrator forwards the status unchanged (no retry, no remap to a generic `gog_binary_install_failed`).
  - Portal API surfaces the status with the user-facing message "Setup will be available after your runtime is updated" (or equivalent copy from Section 6.2.3) and does not enqueue a retry.
  - The Portal Web UI state machine (Section 9.3) treats `needs_image_upgrade` as terminal for the current image.

---

## 14. Prerequisite Fixes

**Status (2026-04-28): No prerequisite blocker.** The Orchestrator dep-install route in `iclawagent-app/packages/orchestrator/src/routes/instances.ts` (around line 711) was previously reported to mis-forward the request body as `{ slug }` instead of `{ name, installId, timeoutMs }`. Verification of the current code shows the body is parsed as `{ name, installId, timeoutMs }` and forwarded **unchanged** to `callSidecarApi(..., "POST", "/admin/skills/dep-install", body)`. The bug is already fixed.

The `gog` setup endpoint uses dedicated `/admin/skills/gog/*` endpoints and does not depend on this path, but the regression test in Section 14.1 should still be added so the payload contract cannot silently regress.

### 14.1 Regression Test

Add an explicit regression test so the payload bug cannot reappear:

- File: `iclawagent-app/packages/orchestrator/src/__tests__/instances-skills-dep-install.test.ts`
- Test name: `forwards { name, installId, timeoutMs } to sidecar without rewriting body to { slug }`
- Assertions:
  - The body received by the mocked sidecar `callSidecarApi` matches `{ name, installId, timeoutMs }` exactly (no `slug` key, no extra keys).
  - A non-running instance returns `409` and does **not** call sidecar.
  - Member ownership/auth is enforced upstream in Portal API (covered in `packages/portal-api/src/__tests__/skills.test.ts`).

---

## 15. Expected File Changes

### 15.1 Required Files

| File | Expected Change |
|---|---|
| `iclawagent-app/packages/shared/src/types.ts` | Add `GogAuthMode`, `GogSetupRequest`, `GogSetupResponse`, `GogStatusResponse`, OAuth start/complete request/response types, and setup log action/method extensions if needed. |
| `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gog-skill.ts` | New sidecar service for binary install, checksum verification, OAuth start/complete, status, disconnect, and skill config update. |
| `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts` | Thin `/admin/skills/gog/*` routes delegating to `services/gog-skill.ts`. |
| `iclawagent-app/packages/iclaw-openclaw-proxy/src/__tests__/gog-skill.test.ts` | Unit tests for sidecar service. |
| `iclawagent-app/packages/orchestrator/src/routes/instances.ts` | Add `/instances/:id/skills/gog/*` routes and fix existing dep-install payload bug. |
| `iclawagent-app/packages/orchestrator/src/__tests__/instances-gog-skill.test.ts` | Route relay and non-running-instance tests. |
| `iclawagent-app/packages/portal-api/src/services/orchestrator-client.ts` | Add typed `gog` client functions. |
| `iclawagent-app/packages/portal-api/src/routes/skills.ts` | Add `/skills/gog/*` routes or split to `routes/skills-gog.ts` if route file would exceed maintainability limits. |
| `iclawagent-app/packages/portal-api/src/__tests__/skills.test.ts` | Add validation, ownership, and error mapping tests. |
| `iclawagent-app/apps/portal-web/src/lib/api.ts` | Add `api.skills.gog.*` methods. |
| `iclawagent-app/apps/portal-web/src/app/(dashboard)/skills/page.tsx` | Add `gog` setup UI entry point that mounts the dialog component (kept under the 400-line file limit). |
| `iclawagent-app/apps/portal-web/src/components/skills/gog-setup-dialog.tsx` | **New (committed upfront).** 6-field setup dialog plus the UI state machine from Section 9.3. Extracted from `skills/page.tsx` from day one to respect the 400-line file limit and 200-line hook limit. |
| `iclawagent-app/apps/portal-web/src/components/skills/use-gog-setup.ts` | **New (committed upfront).** Custom hook owning the setup/oauth/complete state transitions and Portal API calls (kept under 200 lines). |

### 15.1.1 `skill_install_logs` Action Enum Extensions

The existing `skill_install_logs.action` column gains the following new enum values for `gog` setup operations. All are non-secret events; no payload columns store credential material.

**Audit log ownership.** The sidecar is a separate git submodule with no `@iclawagent/shared` import and no Supabase client (per `.claude/rules/module-responsibilities.md` "Sidecar Submodule Isolation" rule). The sidecar therefore **does not write to `skill_install_logs` directly**. Instead:

1. Sidecar returns structured event metadata in its admin API responses (e.g., `events: [{ action: "gog_binary_installed", status: "success", message?: string, errorCode?: string }, ...]`).
2. **Portal API** (`packages/portal-api/src/routes/skills.ts`) consumes the `events[]` array from the orchestrator-relayed sidecar response and writes one `skill_install_logs` row per event using its existing `writeInstallLog()` helper.
3. If the orchestrator call fails before reaching the sidecar (e.g., `no_running_instance`), Portal API writes a single failure-status row with the appropriate action.

The "Action" / "When" mapping:

| Action | Emitted By | When |
|---|---|---|
| `gog_setup_started` | Portal API (from sidecar event) | On entry to `POST /admin/skills/gog/setup`. |
| `gog_binary_installed` | Portal API (from sidecar event) | After successful download + checksum + atomic install of `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`. |
| `gog_binary_install_skipped` | Portal API (from sidecar event) | When pinned version already present at `$OPENCLAW_STATE_DIR/.iclaw/bin/gog`. |
| `gog_binary_install_failed` | Portal API (from sidecar event) | On any install/checksum failure. `error_code` column set. |
| `gog_oauth_started` | Portal API (from sidecar event) | After `--remote --step 1` returns an authorization URL. |
| `gog_oauth_completed` | Portal API (from sidecar event) | After `--remote --step 2` succeeds and `auth list --check` passes. |
| `gog_oauth_expired` | Portal API (from sidecar event) | When `oauth/complete` is rejected for expired pending state. |
| `gog_auth_check_failed` | Portal API (from sidecar event) | When `gog auth list --check --no-input` fails post-setup. |
| `gog_skill_enabled` | Portal API (from sidecar event) | After `skills.update` enables `gog`. |
| `gog_skill_disabled` | Portal API (from sidecar event) | After `skills.update` disables `gog` (disconnect path). |
| `gog_disconnected` | Portal API (from sidecar event) | After full disconnect cleanup completes (Section 11.2 step 6). |
| `gog_needs_image_upgrade` | Portal API (from sidecar event) | When sidecar returns the terminal `needs_image_upgrade` status. |

**No DB migration required.** The current `skill_install_logs.action` column is plain `TEXT` with no enum or `CHECK` constraint (verified in `iclawagent-app/supabase/migrations/00005_skill_install_logs.sql`). New action values are added by extending the shared TypeScript union types `SkillInstallAction` and `SkillInstallMethod` in `iclawagent-app/packages/shared/src/types.ts`. This is a code change only.

### 15.2 Optional Files

| File | When Needed |
|---|---|
| `iclawagent-app/supabase/migrations/<next>_member_skill_connections.sql` | Only if cached connection status is required. |
| `iclawagent-app/Dockerfile.openclaw-sidecar` | Only if runtime install cannot safely provide `gog` for existing containers. |
| `docs/agent-handoffs/gog-skill-system-development.md` | If this design is converted into an implementation handoff. |

---

## 16. Edge Cases And Failure Modes

| Case | Expected Behavior |
|---|---|
| Instance is stopped | Portal API returns `no_running_instance`; UI asks member to start instance. |
| Runtime cannot download GitHub release | Sidecar returns retryable install failure; after repeated unsupported conditions, return `needs_image_upgrade`. |
| Checksum mismatch | Sidecar deletes temp artifact, logs redacted failure, returns `gog_binary_install_failed`. |
| `$OPENCLAW_STATE_DIR` not writable or inaccessible | Sidecar returns setup failure; do not fall back to rootfs-only install. |
| OAuth state expires | Sidecar returns `oauth_state_expired`; Portal restarts OAuth step 1. |
| Member submits partial redirect URL | Sidecar returns `oauth_invalid_redirect`. |
| Member revokes Google access | Status returns disconnected or failed verification after `gog auth list --check --no-input`. |
| Temporary token expires | Status returns `temporary_token_expired`; UI suggests durable OAuth. |
| Member changes services/scopes | Require re-auth if scopes expand; no silent privilege increase. |
| Multiple accounts | Phase 1 supports one default account unless explicitly implemented; later accounts must use distinct `GOG_CLIENT`/account paths. |
| Skill content installed but binary missing | Status shows missing binary and setup action. |
| Binary installed but skill content missing | Setup installs skill content first or returns clear `skill_not_installed`. |

---

## 17. Rollout Plan

### Phase 0: Design And Validation

- Confirm `gogcli` release artifact naming and Linux support.
- Confirm exact non-interactive commands needed for OAuth start/complete.
- Decide supported Google services/scopes for first release.
- Confirm Linux keyring/file backend behavior in a container.
- Confirm whether wrapper-based secret injection is required.
- Confirm whether runtime outbound download is allowed on Zeabur member services.

### Phase 1: Existing Container Runtime Setup

- Add shared contracts.
- Add sidecar `gog` setup service and admin routes.
- Add Orchestrator routes.
- Add Portal API routes.
- Add Portal Web setup dialog.
- Log setup operations without secrets.
- Fix Orchestrator dep-install payload bug.
- Support member-provided Desktop OAuth client JSON and remote OAuth start/complete.
- Treat temporary access token as optional, non-durable, and clearly marked.

### Phase 2A: Personal Account Production Hardening

- Add a documented update process for pinned `gogcli` versions and checksums.
- Add optional `member_skill_connections` only if Portal needs cached personal connection status while the instance is stopped.
- Add retry/status polling for long setup.
- Improve audit logs and failure diagnostics for OAuth, binary install, disconnect, and temporary-token paths.
- Keep the implementation limited to personal/member-owned Google accounts.

### Phase 2B: Deferred / Not In Current Product Scope

- Workspace service accounts, domain-wide delegation, Workspace admin commands, and Keep/Chat/Admin/Groups/Classroom commands are not implemented under this design.
- If organization-wide Google Workspace support is ever required, create a separate product decision, threat model, Google Workspace admin setup design, and Developer Agent handoff.

### Phase 3: Image Optimization

- Bake `gog` into a new OpenClaw sidecar image if runtime installation is slow or unreliable.
- Keep runtime verification and credential setup endpoints.

---

## 18. Non-Goals

- Do not make Gatekeeper part of `gog` setup.
- Do not expose sidecar admin APIs to Portal Web.
- Do not add generic runtime command execution.
- Do not store Google refresh tokens or temporary access tokens in Supabase.
- Do not change Telegram ingress or reply proxy behavior for this feature.
- Do not require Dockerfile renewal for Phase 1 unless Phase 0 proves runtime install is not safe.
- Do not implement service-account JSON, domain-wide delegation, organization-wide Workspace access, or Workspace admin-style commands under this personal/member-owned `gog` design.

---

## 19. Open Questions

| # | Question | Status (2026-04-28) | Resolution Path |
|---:|---|---|---|
| 1 | Which Google services should be enabled in Phase 1: Gmail, Calendar, Drive, Contacts, Docs, Sheets, or a smaller read-only subset? | **Deferrable** — Section 10.1 defaults (`gmail, calendar, drive, contacts, docs, sheets` with send disabled, destructive disabled) are sufficient for Phase 1. | Confirm with product before GA. |
| 2 | Should temporary access token mode be included in Phase 1, or hidden behind internal/testing UI only? | **Deferrable** — hide behind UI flag (`NEXT_PUBLIC_GOG_ALLOW_TEMP_TOKEN`) defaulting to off. Backend path remains. | Product decision before public release. |
| 3 | Should Workspace service-account setup be Phase 1 or Phase 2? | **CLOSED / NOT PLANNED** — product scope is personal/member-owned Google accounts only. | Do not implement in this design. If organization-wide Workspace support is ever required, create a separate design and security review. |
| 4 | Should destructive Google actions require additional Telegram confirmation at the iClawAgent layer, or rely on the `gog` skill prompt plus `gog` command allowlists? | **Deferrable** — Phase 1 relies on `gog` command allowlist + skill prompt; no Gatekeeper involvement. | Revisit if member feedback shows confirmation gaps. |
| 5 | Should `gog` setup status be cached in Supabase, or always queried live from sidecar? | **Deferrable** — Section 12 already says skip cached table in Phase 1 and query live. | Add `member_skill_connections` in Phase 2A only if Portal needs personal connection status when instance is stopped. |
| 6 | What is the approved `gogcli` version, Linux artifact URL pattern, and SHA256 checksum for runtime install? | **RESOLVED (2026-04-28)** — v0.14.0. Section 6.1 updated with URLs and SHA256s for linux_amd64 and linux_arm64. | No further action needed for Phase 1; update pinned version by PR when a new release is validated. |
| 7 | Does the container need a `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` -> `$OPENCLAW_STATE_DIR/.iclaw/gog/bin/gog-real` wrapper for `GOG_KEYRING_BACKEND=file` / keyring password handling, or can `gog` use a safe default in the runtime? | **RESOLVED (2026-04-28)** — Wrapper is required. `GOG_KEYRING_BACKEND=file` + `GOG_KEYRING_PASSWORD` confirmed by gogcli README. Secret password cannot go in `skills.update`, so wrapper at `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` reads it from `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password` and injects at exec time. Sections 6.1.1, 7.1, 7.3, and 11.1 updated. | No further action needed. |

### Blocker Exit Criteria

Both blockers are resolved as of the 2026-04-28 skill review:

- ✅ OQ #6 resolved: `v0.14.0` pinned, Linux artifact URLs and SHA256s recorded in Section 6.1.
- ✅ OQ #7 resolved: Wrapper required; `GOG_KEYRING_BACKEND=file` + `GOG_KEYRING_PASSWORD` from `$OPENCLAW_STATE_DIR/.iclaw/gog/secrets/keyring.password`; Sections 6.1.1, 7.1, 7.3, and 11.1 updated.

Phase 1 implementation may begin after a final pre-handoff re-review of this document.

---

## 20. Final Recommendation

Implement `gog` as a special first-party skill setup flow that extends the existing Skills Portal rather than a generic command execution feature.

Use sidecar runtime installation into `$OPENCLAW_STATE_DIR/.iclaw/bin/gog` for existing containers. Store all durable Google credential material under `$OPENCLAW_STATE_DIR/.iclaw/gog` in the member's isolated runtime. Use OAuth refresh-token setup as the default durable path for personal/member-owned Google accounts, and mark personal access tokens as temporary only.

If adoption is high or runtime install is unreliable, bake `gog` into the next `Dockerfile.openclaw-sidecar` image version while preserving the same Portal/Orchestrator/Sidecar setup APIs.
