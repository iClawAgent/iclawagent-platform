# OpenClaw Native Skills Operation Design

> Review timestamp: 2026-06-23
> Review result: Verified current as of 2026-06-23. All skills-operation flow, endpoint paths, HTTP methods, Redis one-time token stores (TTL 300s), install/uninstall/dep-install behaviors, and provider exec tests match code. One trivial reference-path fix: dev-rules doc lives at docs/ai-agent/, not iclawagent-spec/ai-agent/.
> Primary code references: packages/portal-api/src/routes/skills.ts; packages/portal-api/src/routes/sidecar.ts; packages/orchestrator/src/routes/instances.ts; packages/orchestrator/src/clients/sidecar.ts; packages/orchestrator/src/lib/skills-admin-action-token-store.ts; packages/orchestrator/src/lib/gog-token-store.ts; packages/orchestrator/src/lib/bird-token-store.ts; packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts; packages/iclaw-openclaw-proxy/src/routes/admin.ts; packages/iclaw-openclaw-proxy/src/routes/internal.ts; apps/portal-web/src/lib/clawhub-client.ts


> Date: 2026-04-29
> Last reviewed: 2026-05-05 (V3 source re-check)
> Scope: analyze whether the current Portal Web Skills page call stack can be replaced by `openclaw` commands, and define the supported target design.

## 1. Scope

Target files inspected:

- `iclawagent-app/apps/portal-web/src/app/(dashboard)/skills/page.tsx`
- `iclawagent-app/apps/portal-web/src/lib/api.ts`
- `iclawagent-app/apps/portal-web/src/lib/clawhub-client.ts`
- `iclawagent-app/packages/portal-api/src/routes/skills.ts`
- `iclawagent-app/packages/portal-api/src/services/orchestrator-client.ts`
- `iclawagent-app/packages/orchestrator/src/routes/instances.ts`
- `iclawagent-app/packages/orchestrator/src/clients/sidecar.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/routes/admin.ts`
- `iclawagent-app/packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts`

Architecture references:

- `AGENTS.md`
- `docs/ai-agent/iClawAgent-ai-development-rules.md`
- `iclawagent-spec/system-design/iClawAgent-c4-architecture.md`
- `iclawagent-spec/system-design/network-contract.md`
- `iclawagent-spec/system-design/testing-strategy.md`
- `iclawagent-spec/system-design/archive/openclaw-skills-portal-design.md`

Assumptions:

- "Replace with openclaw command" means using the OpenClaw CLI command surface (`openclaw skills ...` or `openclaw gateway call ...`) as the runtime operation mechanism.
- Browser code in `portal-web` cannot execute local runtime commands. Any `openclaw` command must run inside the target member runtime or a controlled server process.
- The target instance is per-member isolated. Commands must operate on the selected member's runtime state, not on the Portal API server filesystem or an operator terminal workspace.

## 2. Current Call Stack

The current Skills page has two different call paths.

### 2.1 ClawHub Search and Detail

Current path:

```text
Portal Web SkillsPage
  -> portal-web lib/clawhub-client.ts
  -> https://clawhub.ai/api/v1/search
  -> https://clawhub.ai/api/v1/skills/{slug}
```

This path is browser-direct. It does not go through Portal API, Orchestrator, Sidecar, Gateway RPC, or `openclaw`.

Current implementation evidence:

- `page.tsx` calls `searchSkills()` and `enrichSearchResults()`.
- `clawhub-client.ts` calls ClawHub REST endpoints directly.

### 2.2 Installed Skills, Install, Toggle, Remove, Dependencies

Current path:

```text
Portal Web SkillsPage
  -> api.skills.* in portal-web/src/lib/api.ts
  -> Portal API /skills/*
  -> Portal API orchestrator-client
  -> Orchestrator /instances/:id/skills/*
  -> Orchestrator runtime relay / sidecar admin API
  -> iclaw-openclaw-proxy(sidecar) /admin/skills/*
  -> openclaw CLI or openclaw gateway call inside the member runtime
  -> OpenClaw Gateway or runtime filesystem
```

Operation-level mapping:

| Portal action | Current endpoint chain | Runtime mechanism |
| --- | --- | --- |
| Load installed skills | `api.skills.status()` -> `/skills/status` -> `/instances/:id/skills/status` -> `/admin/skills/status` | `openclaw gateway call skills.status` |
| Install from ClawHub | `api.skills.install(slug)` -> `/skills/install` -> `/instances/:id/skills/install` -> `/admin/skills/install` | `openclaw skills install -- <slug>` |
| Toggle enable/disable | `api.skills.update({ skillKey, enabled })` -> `/skills/update` -> `/instances/:id/skills/update` -> `/admin/skills/update` | `openclaw gateway call skills.update` |
| Dependency install | `api.skills.depInstall({ name, installId })` -> `/skills/dep-install` -> `/instances/:id/skills/dep-install` -> `/admin/skills/dep-install` | `openclaw gateway call skills.install`, fallback parser if needed |
| Remove skill content | `api.skills.uninstall(slug)` -> `/skills/uninstall` -> `/instances/:id/skills/uninstall` -> `/admin/skills/uninstall` | Current Orchestrator uses `POST` while Sidecar implements `DELETE`; target is `DELETE`, config disable best-effort, then filesystem removal |
| Gog/Bird setup | `api.skills.gog.*`, `api.skills.setupBird()` | Sidecar-specific setup services, not generic OpenClaw skills CLI |

## 3. Key Distinction: CLI vs Gateway RPC

There are two `openclaw` command families with different semantics.

### 3.1 `openclaw skills ...`

Examples:

```powershell
openclaw skills list --json
openclaw skills search "calendar" --limit 20 --json
openclaw skills install calendar
openclaw skills install calendar --version 1.2.3
openclaw skills install calendar --force
openclaw skills update calendar
openclaw skills update --all
```

This command family executes local CLI logic against the config and active workspace resolved by the CLI process environment.

Platform implication:

- It is safe only when executed inside the target member runtime with `OPENCLAW_STATE_DIR` and `OPENCLAW_CONFIG_PATH` pointing at that member's persistent state.
- It is not safe to execute from Portal API or an operator terminal because it may resolve a different active workspace.
- It does not necessarily use the running Gateway process.

### 3.2 `openclaw gateway call ...`

Examples:

```powershell
openclaw gateway call skills.status --params '{}' --json
openclaw gateway call skills.search --params '{"query":"calendar","limit":20}' --json
openclaw gateway call skills.detail --params '{"slug":"calendar"}' --json
openclaw gateway call skills.install --params '{"source":"clawhub","slug":"calendar"}' --json
```

This command family calls the same Gateway RPC surface used by OpenClaw Control UI, provided the URL and token point to the intended Gateway.

Platform implication:

- It should be executed from `iclaw-openclaw-proxy(sidecar)` against `ws://127.0.0.1:<gateway-port>`.
- The sidecar must resolve `gateway.auth.token` from the member runtime config, not expose it to `portal-web`.
- It preserves the architecture rule that Orchestrator does not directly depend on Gateway reachability.

## 4. Replacement Feasibility

### 4.1 Direct Portal Web Replacement

Verdict: not feasible and not allowed.

`portal-web` is browser code deployed on Cloudflare Pages. It cannot run `openclaw` commands, and it must not receive Gateway tokens or sidecar admin tokens. Replacing `api.skills.*` calls with browser-side command execution would break the security boundary.

### 4.2 Portal API Replacement

Verdict: not allowed.

Portal API owns member-facing business logic and auth. It must not execute OpenClaw CLI commands against its own filesystem because the target state is inside each member runtime. Running `openclaw skills install` from Portal API would install into the Portal API container's active workspace, not necessarily the member's OpenClaw workspace.

Portal API should remain a thin authenticated member API that resolves the member and delegates to Orchestrator.

### 4.3 Orchestrator Replacement

Verdict: only as a relay coordinator, not as the command executor.

Orchestrator owns lifecycle and runtime control. It may select the correct member instance and call sidecar admin routes, but it must not call Gateway directly or execute local `openclaw` commands outside the target runtime. This preserves the network contract and the IPv6/IPv4 bridge boundary.

### 4.4 Sidecar Replacement

Verdict: feasible and already partially implemented.

The sidecar is the correct executor for `openclaw` commands because it runs inside the member runtime and can safely access:

- `OPENCLAW_STATE_DIR`
- `OPENCLAW_CONFIG_PATH`
- local Gateway URL `ws://127.0.0.1:<gateway-port>`
- `gateway.auth.token` from the runtime config
- the member's persistent skills/workspace directories

Current sidecar already uses:

- `openclaw skills install -- <slug>` for ClawHub content install.
- `openclaw gateway call skills.status` for status.
- `openclaw gateway call skills.update` for enable/disable/config updates.
- `openclaw gateway call skills.install` for dependency install.

The design decision is therefore not "replace the call stack with `openclaw` commands"; it is "keep the authenticated platform call stack, and standardize the sidecar's internal runtime operations on the appropriate `openclaw` command family."

## 5. Target Design

### 5.1 Preserved Platform Boundary

Keep this call stack for member runtime-changing actions:

```text
Portal Web
  -> Portal API
  -> Orchestrator
  -> Sidecar Admin API
  -> openclaw command inside target runtime
```

Responsibilities:

| Layer | Responsibility |
| --- | --- |
| Portal Web | UI state, user interactions, direct ClawHub search/detail fetches |
| Portal API | Supabase JWT auth, member context, running instance resolution, audit log writes |
| Orchestrator | Instance lookup, runtime relay, provider-specific execution path |
| Sidecar | Runtime-local command execution, Gateway token lookup, filesystem safety checks |
| OpenClaw Gateway | RPC semantics for status, config, dependency installers |

### 5.2 Operation Mapping

| Operation | Preferred implementation | Reason |
| --- | --- | --- |
| Search ClawHub | Keep browser-direct ClawHub REST (see `apps/portal-web/src/lib/clawhub-client.ts:7`, which hits `https://clawhub.ai/api/v1/search` and `/api/v1/skills/<slug>` with no Portal API hop) | Does not require running instance; avoids Portal API shared egress rate limit; no member runtime mutation |
| Load installed skills | `openclaw gateway call skills.status` inside sidecar | Gateway has authoritative loaded skill state, eligibility, missing dependencies, and install options |
| Content install | `openclaw skills install <slug>` inside sidecar | CLI owns ClawHub content download/install semantics and writes to runtime workspace |
| Content install with version | Add sidecar support for `openclaw skills install <slug> --version <version>` only if UI exposes version selection | Avoid adding unused API surface now |
| Content install with force | Add explicit `force: true` API field only for retry/overwrite UX | Must be user-visible and audited because it overwrites existing content |
| Dependency install | `openclaw gateway call skills.install` inside sidecar | Gateway owns installer definitions from loaded skills |
| Enable/disable/config update | `openclaw gateway call skills.update` inside sidecar | Gateway writes `openclaw.json` with current config semantics |
| Update ClawHub-tracked skill | Future: `openclaw skills update <slug>` inside sidecar | Requires UI and API contract for update operations |
| Update all ClawHub-tracked skills | Future: `openclaw skills update --all` inside sidecar, likely async job | Potentially long-running and broad impact; should not be a synchronous button without progress/cancel behavior |
| Remove skill | Keep sidecar filesystem removal until OpenClaw provides uninstall CLI, but first best-effort disable the skill through `skills.update` (see `packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts:193`, where `removeSkillFromWorkspace` calls `updateSkill({ skillKey: slug, enabled: false })` best-effort before filesystem removal and proceeds even if the disable fails) | There is no confirmed `openclaw skills uninstall` command in the referenced command set; config must not keep an enabled reference to removed content |
| Gog/Bird setup | Keep sidecar-specific services | These include credential handling and verification beyond generic skills CLI |

### 5.3 CLI/Gateway Parameter Policy

Sidecar must build commands with `execFile`, not shell strings (see `packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts:140`, where `installSkillContent` runs `execFile('openclaw', ['skills','install','--', slug])` with a symlink/realpath safety check and post-copy from `$HOME/.openclaw/workspace/skills/<slug>` to `STATE_DIR/skills/<slug>`).

Required environment:

```text
OPENCLAW_STATE_DIR=<member runtime state dir>
OPENCLAW_CONFIG_PATH=<member runtime openclaw.json>
```

Gateway calls must use:

```text
--url ws://127.0.0.1:<gateway-port>
--token <gateway.auth.token from runtime config>
--json
--timeout <bounded timeout>
```

Do not expose these values to Portal Web or Portal API responses.

**Orchestrator → Sidecar transport (Zeabur):** The orchestrator reaches the sidecar by issuing a Zeabur `exec` call against the member's service, not via direct HTTP. Zeabur logs `executeCommand` argv, so Skills sidecar calls must not put raw credentials, OAuth tokens, or sidecar admin tokens in the final `executeCommand` argv.

This is resolved for the generic Skills sidecar admin relay. Orchestrator stores the action payload and sidecar admin authorization material in Redis with a short TTL, passes only an opaque action token in Zeabur argv, and Sidecar redeems that token through `/internal/skills/admin-action-by-token` before dispatching the approved runtime-local Skills operation (redeem route `packages/iclaw-openclaw-proxy/src/routes/internal.ts:173`; Portal API exchange route `GET /sidecar/skills/admin-action-token/:token` in `packages/portal-api/src/routes/sidecar.ts:167`).

Allowed target patterns:

- Prefer a route-scoped one-time token exchange where Orchestrator stores the sensitive payload or admin authorization material in Redis with a short TTL, passes only an opaque UUID in Zeabur argv, and Sidecar redeems it through an internal exchange endpoint.
- Alternatively, add a provider-supported secret injection mechanism that keeps the admin token out of logged argv, with provider-level tests proving the final GraphQL `executeCommand` variables contain no raw sidecar admin token or credentials.
- Do not accept the current shell-header pattern for Skills routes unless the design explicitly records the risk and the product/security owner accepts Zeabur argv exposure.

The source-backed token-exchange pattern is implemented for Bird, Gog setup, and generic Skills admin actions:

- Bird: `packages/orchestrator/src/lib/bird-token-store.ts` stores `${REDIS_KEYS.birdSetupToken}${uuid}` with TTL 300s and atomic get+delete, and Sidecar exchanges the UUID through `/internal/skills/bird/setup-by-token`.
- Gog: `packages/orchestrator/src/lib/gog-token-store.ts` stores `${REDIS_KEYS.gogSetupToken}${uuid}` with TTL 300s and atomic get+delete, and Sidecar consumes the UUID through the Gog setup-by-token flow.
- Generic Skills admin actions: `packages/orchestrator/src/lib/skills-admin-action-token-store.ts` stores `${REDIS_KEYS.skillsAdminActionToken}${uuid}` with TTL 300s (see `skills-admin-action-token-store.ts:13`, where `SIDECAR_ADMIN_ACTION_TOKEN_TTL_SEC = 300` and the key uses `REDIS_KEYS.skillsAdminActionToken` = `'skills:admin-action:'` in `packages/shared/src/config.ts:81`), Portal API redeems it through `/sidecar/skills/admin-action-token/:token` (see `packages/portal-api/src/routes/sidecar.ts:167`), and Sidecar consumes it through `/internal/skills/admin-action-by-token` (see `packages/iclaw-openclaw-proxy/src/routes/internal.ts:173`).
- Provider exec tests: `packages/orchestrator/src/__tests__/zeabur-provisioner-bird.test.ts` and `packages/orchestrator/src/__tests__/instances-gog-skill.test.ts` assert that credential setup uses token exchange and does not embed raw credential material in the Zeabur command argv (see `instances-gog-skill.test.ts:261`, which asserts the Zeabur gog setup uses `createGogSetupToken` + exec with no secret material in argv — only `curl --data-binary @-` — while the Fly.io path uses direct `callSidecarApi` with no token exchange).

The generic Zeabur `sidecarExec` helper in `packages/orchestrator/src/services/provision.ts` is acceptable only for non-secret setup payloads. Existing and future secret-bearing routes must either reuse the Redis one-time token pattern above or add an equivalent route-specific exchange with tests that inspect the final provider command.

### 5.4 API Contract Changes

No immediate API contract change is required to answer the replacement question because current install/status/update/dep-install already route to the correct command family in sidecar.

Optional future additions:

```ts
type SkillContentInstallRequest = {
  slug: string;
  version?: string;
  force?: boolean;
};

type SkillUpdateRequest = {
  slug?: string;
  all?: boolean;
};
```

Constraints:

- `version` and `force` should be accepted only after UI supports explicit user choice.
- `all: true` should be asynchronous and audited.
- Requests must continue to resolve the member's running instance in Portal API before reaching Orchestrator.

**Submodule isolation:** `packages/iclaw-openclaw-proxy` is a separate git submodule and cannot import from `@iclawagent/shared`. If `SkillContentInstallRequest` or any other contract type is added to `packages/shared` for Portal API or Orchestrator consumers, a parallel local type must be defined inside `packages/iclaw-openclaw-proxy/src/contracts.ts` and kept in sync manually. Never add `@iclawagent/*` to the sidecar's `package.json`.

## 6. Findings

### P1: Full call-stack replacement would violate service boundaries

Replacing Portal Web or Portal API calls directly with `openclaw` command execution would bypass Portal API auth, Orchestrator instance routing, and sidecar runtime isolation. It would also risk installing into the wrong active workspace.

Required decision: only the sidecar may execute `openclaw` commands for member runtime state.

### P1: `openclaw skills ...` and `openclaw gateway call ...` are not interchangeable

`openclaw skills install` targets the CLI-resolved active workspace. `openclaw gateway call skills.status` targets a running Gateway. Using the wrong family changes semantics.

Required decision: use `skills ...` for content operations and `gateway call skills.*` for Gateway-owned state/config/dependency operations.

### P2: Search should not be moved behind `openclaw skills search` by default

Search currently works without a running instance and avoids centralized egress rate limits by calling ClawHub from the browser. Moving search into sidecar CLI would require the instance to be running and would make discovery slower and less reliable.

Required decision: keep browser-direct ClawHub search/detail unless ClawHub CORS or auth requirements change.

### P2: Long-running update commands need async job design

`openclaw skills update --all` can affect many skills and may download code or dependencies. It should not be added as a synchronous Portal Web request without progress, timeout, retry, and audit behavior.

Required decision: defer update-all to a future async operation design.

## 7. Readiness Verdict

Ready for the implemented generic Skills operation scope.

The high-level architecture remains aligned with the safe version of the command replacement: Portal Web keeps using authenticated APIs for runtime mutations, and sidecar executes `openclaw` commands inside the correct member runtime. The five blockers identified in the V3 source re-check were closed in the 2026-05-05 implementation pass.

Current source state (2026-05-05): generic Zeabur Skills sidecar-admin actions use a Redis one-time action token instead of embedding raw sidecar admin auth in Zeabur exec argv; dependency fallback is gated to `not_found` / `no_install_options`-class Gateway errors; uninstall best-effort disables config before removing skill files; `augmentSkillsStatus` has unit coverage for the required metadata and fallback cases; and Orchestrator relays uninstall as `DELETE /admin/skills/uninstall`, matching Sidecar.

## 8. Required Changes Before Additional Development

The current Skills page preserves the required service boundary, and the source gaps blocking the generic operation scope are resolved:

- Generic Zeabur Skills sidecar-admin calls use Redis one-time action tokens.
- Dependency fallback is limited to `not_found` / `no_install_options`-class Gateway errors; timeout, auth, token, and connection failures surface directly.
- Skill uninstall calls `skills.update({ skillKey, enabled:false })` best-effort before content removal.
- `augmentSkillsStatus` has unit coverage for multi-namespace metadata parsing, `which <bin>` checks, fallback install action injection, and skip-if-Gateway-already-reported behavior.
- Orchestrator and Sidecar agree on `DELETE /admin/skills/uninstall`.

Before adding more CLI-backed features, make these design decisions explicit:

- Keep browser-direct ClawHub search/detail as the default discovery path.
- Keep Portal API and Orchestrator in the call stack for all member runtime mutations.
- Add `version` and `force` install options only with explicit UI and audit logging.
- Treat `openclaw skills update --all` as a future async job, not a synchronous button.
- Keep Gog/Bird setup outside the generic command replacement because they handle service-specific credentials.

## 9. Implementation Delta — Current vs. Target Design

> Reviewed: 2026-05-04. V2 source re-check: 2026-05-05. V3 source re-check: 2026-05-05. Implementation update: 2026-05-05.

| Operation | Current Implementation | Target Design | Delta |
| --- | --- | --- | --- |
| **Status** | `openclaw gateway call skills.status` + `augmentSkillsStatus` post-processing in `packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts`; `gateway-rpc.test.ts` covers multi-namespace metadata parsing, `which <bin>` checks, fallback install injection, and skip-if-already-reported behavior | `openclaw gateway call skills.status` inside sidecar with covered augmentation behavior | **Aligned** |
| **Content install** | `execFile('openclaw', ['skills','install','--', slug])` with symlink/realpath safety check + post-copy from `$HOME/.openclaw/workspace/skills/<slug>` to `STATE_DIR/skills/<slug>` | `openclaw skills install <slug>` inside sidecar | **Aligned** — no `--version`/`--force` yet, matching the "defer" decision |
| **Toggle / config update** | `openclaw gateway call skills.update` via sidecar PATCH endpoint | `openclaw gateway call skills.update` inside sidecar | **Aligned** |
| **Dep install** | Sidecar routes through `installSkillDependencyWithFallback`, which first calls `openclaw gateway call skills.install` and falls back to the SKILL.md parser only for `not_found` / `no_install_options`-class errors | `gateway call skills.install`; fallback only through the approved parser path for `not_found` / `no_install_options`-class errors (see `packages/iclaw-openclaw-proxy/src/services/gateway-rpc.ts:433`, where `shouldFallbackSkillDependencyInstall` gates the SKILL.md parser fallback and `installSkillDependencyWithFallback` rethrows all other errors) | **Aligned** |
| **Remove** | Orchestrator calls `DELETE /admin/skills/uninstall`; Sidecar best-effort disables via `skills.update({ skillKey, enabled:false })`, then removes `STATE_DIR/skills/<slug>` and the legacy `$HOME/.openclaw/...` location only when it resolves to a different real path | Orchestrator calls `DELETE /admin/skills/uninstall`; Sidecar best-effort disables via `skills.update({ skillKey, enabled:false })` before filesystem removal | **Aligned** |
| **Gog / Bird setup** | Full token-exchange flows with Zeabur exec relay | Keep as sidecar-specific services | **Aligned** |
| **Search / detail** | Browser-direct ClawHub REST (`clawhub-client.ts`) | Keep browser-direct | **Aligned** |

### Resolved items

Five items identified in the 2026-05-04 review were re-verified in V2 on 2026-05-05 and again in V3 on 2026-05-05. They are resolved by the 2026-05-05 implementation:

- **Resolved P1 — Zeabur sidecar admin token transport:** Generic Skills sidecar-admin calls use Redis one-time action token exchange. Zeabur exec argv receives only the opaque token payload for `/internal/skills/admin-action-by-token`, not the raw sidecar admin token or action payload.
- **Resolved P1 — Dep-install fallback policy:** `installSkillDependencyWithFallback` falls back only for `not_found` / `no_install_options`-class Gateway errors. Timeout, auth, token, and connection failures surface directly.
- **Resolved P1 — Remove / config-entry leak:** `removeSkillFromWorkspace` calls `updateSkill({ skillKey, enabled:false })` best-effort before filesystem removal and still proceeds when the disable call fails.
- **Resolved P1 — `augmentSkillsStatus` coverage:** Unit tests cover multi-namespace metadata parsing, `which <bin>` checks, fallback install action injection, and skip-if-Gateway-already-reported behavior.
- **Resolved P2 — Uninstall HTTP method mismatch:** Orchestrator now relays generic uninstall as `DELETE /admin/skills/uninstall`, matching Sidecar (see `packages/orchestrator/src/clients/sidecar.ts:405`, which issues `fetch('/admin/skills/uninstall', { method: 'DELETE' })`, matching `adminRouter.delete('/admin/skills/uninstall')` in `packages/iclaw-openclaw-proxy/src/routes/admin.ts:222`).
- **Resolved P3 — Submodule isolation for §5.4 types:** Documented in §5.4 — sidecar cannot import `@iclawagent/shared`; types must be mirrored locally in `contracts.ts`.

## 10. Suggested Verification

Unit tests:

- Portal API `/skills/install` rejects invalid slugs and returns `no_running_instance` when no running instance exists.
- Portal API resolves only the authenticated member's running instance before delegating.
- Sidecar command builder passes `OPENCLAW_STATE_DIR` and `OPENCLAW_CONFIG_PATH`.
- Sidecar Gateway RPC command builder reads the Gateway token from runtime config and never from request input unless explicitly allowed.
- Sidecar install uses `execFile` argument arrays and preserves `--` before slug.
- Sidecar dependency install uses `installSkillDependencyWithFallback`: falls back only for `not_found`/`no_install_options`; timeouts, auth failures, and connection failures do not run the parser fallback.
- Sidecar removal calls `skills.update` with `{ skillKey, enabled:false }` before filesystem `rm`, and still removes files if that best-effort disable fails.
- Sidecar status augmentation parses non-`openclaw` metadata namespaces, checks required bins with `which <bin>`, injects fallback install actions when SKILL.md has an install section, and skips parsing when Gateway already reported bins/install options.
- Orchestrator Skills uninstall uses the same HTTP method Sidecar implements (`DELETE /admin/skills/uninstall`), or compatibility coverage proves both temporary methods behave identically.
- Provider-level Zeabur exec tests prove generic Skills sidecar-admin calls do not put raw credentials or the sidecar admin token in final `executeCommand` argv.
- After adding fallback/uninstall/status coverage, run the sidecar unit test suite that owns `gateway-rpc.test.ts`.

Integration tests:

- `api.skills.install(slug)` reaches `/admin/skills/install` and executes `openclaw skills install` in the target runtime.
- `api.skills.status()` reaches `/admin/skills/status` and executes `openclaw gateway call skills.status`.
- `api.skills.update()` reaches `openclaw gateway call skills.update`.
- `api.skills.depInstall()` first tries `openclaw gateway call skills.install` and falls back only through the approved parser path.
- `api.skills.uninstall()` reaches `DELETE /admin/skills/uninstall`, disables config best-effort, then removes content.
- Zeabur Bird/Gog secret setup routes use Redis one-time token exchange (`birdSetupToken:*`, `gogSetupToken:*`) and the final provider `executeCommand` argv does not contain raw credentials or sidecar admin tokens.
- Generic Zeabur Skills sidecar-admin routes have provider-level tests equivalent to `zeabur-provisioner-bird.test.ts` that inspect the final GraphQL `executeCommand` variables.
- Orchestrator route coverage proves uninstall relays `DELETE /admin/skills/uninstall` to Sidecar, not `POST`.

Operational smoke checks:

```powershell
openclaw skills list --json
openclaw skills install calendar
openclaw gateway call skills.status --params '{}' --json
openclaw gateway call skills.install --params '{"name":"calendar","installId":"<id>"}' --json
```

Run these inside the member runtime or through sidecar-controlled execution, not from the Portal API container or an operator workstation, unless the goal is explicitly to inspect that local environment.

## 11. Implementation Status — 2026-05-05

Implementation has closed the five blockers identified in the V3 source re-check:

- Generic Zeabur Skills sidecar-admin calls now use a Redis one-time token exchange. Orchestrator stores the action payload and sidecar admin authorization in Redis, passes only an opaque action token to `/internal/skills/admin-action-by-token`, and Sidecar redeems the action through Portal API with its own `SIDECAR_ADMIN_TOKEN`.
- Dependency install now falls back to the SKILL.md parser only for `not_found` / `no_install_options`-class Gateway errors. Auth, token, timeout, and connection failures are surfaced directly.
- Skill uninstall now best-effort disables the skill through `skills.update({ skillKey, enabled:false })` before removing runtime skill directories.
- `augmentSkillsStatus` has unit coverage for non-`openclaw` metadata namespaces, required-binary checks, fallback install action injection, and skip-if-Gateway-already-reported behavior.
- Orchestrator now relays generic uninstall as `DELETE /admin/skills/uninstall`, matching Sidecar.
