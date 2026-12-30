# iClawAgent Portal Onboarding UI/UX Redesign Implementation Plan

> Review timestamp: 2026-06-23
> Review result: Implemented and verified (re-reviewed 2026-06-23). Delivered beyond Milestone 1: full /setup onboarding shell + step components, GET /onboarding/state aggregation, durable member_onboarding_states persistence, server-side provision-progress model, and orchestrator onboarding cleanup with the Codex-OAuth stop-only caveat. Login and auth callback both default-redirect to /setup. Optional POST /onboarding/instance/ensure (§6.3) intentionally not built; §5.1 diagram still labels runtime 'Fly Machines' (historical residue; Zeabur is current).
> Primary code references: apps/portal-web/src/app/setup/page.tsx; apps/portal-web/src/components/onboarding/setup-experience.tsx; apps/portal-web/src/lib/onboarding.ts; apps/portal-web/src/lib/api.ts:173; packages/portal-api/src/routes/onboarding.ts; packages/portal-api/src/services/onboarding-state.ts; packages/orchestrator/src/services/onboarding-cleanup.ts; packages/orchestrator/src/services/provision-progress.ts; packages/shared/src/types.ts:36; supabase/migrations/00004_member_onboarding_states.sql


> Date: 2026-03-25
> Status: Implemented
> Scope: `iclawagent-app/apps/portal-web`, `packages/portal-api`, `packages/orchestrator`, `packages/shared`
> Primary references:
> - `system-design/archive/iClawAgent-e2e-flow-specification.md`
> - `system-design/telegram-binding-and-plan-migration.md`
> - `system-design/telegram-integration-architecture.md`
> - `system-design/iClawAgent-llm-integration-overview.md`
> - `system-design/iClawAgent-codex-oauth-hybrid-architecture.md`
> - `requirement/user-journey-error-paths.md` (not included in this public snapshot)
> Current portal entry points:
> - `apps/portal-web/src/app/(dashboard)/settings/page.tsx`
> - `apps/portal-web/src/app/(dashboard)/telegram/page.tsx`
> - `apps/portal-web/src/app/(dashboard)/dashboard/page.tsx`

---

## 1. The UI/UX We Will Build

### 1.1 Problem Summary

Current onboarding is fragmented across three separate destinations:

- `Settings`: LLM provider, auth mode, API key, Codex OAuth
- `Telegram`: official bot / BYOB, BYOB token, deep link generation
- `Dashboard`: create instance

This creates four UX problems:

1. New members do not know the correct order.
2. The system asks for technical choices before establishing confidence.
3. "Create Instance" feels like an extra manual step even though it is required for actual use.
4. The portal does not visibly guide the user from "signup" to "first successful Telegram message".

### 1.2 Target Experience

The new experience should feel like a guided setup lane, not a control panel scavenger hunt.

Target outcome:

1. User signs in.
2. User lands on a dedicated `/setup` onboarding page instead of a generic dashboard.
3. User completes three guided steps in one flow:
   - Step 1: choose AI access method
   - Step 2: connect Telegram
   - Step 3: workspace becomes ready
4. The system proactively prepares the instance in the background after Step 1.
5. The UI auto-advances when background conditions become true, especially Telegram binding and instance readiness.
6. When complete, the user gets one clear CTA: open Telegram and start chatting.

### 1.3 Experience Principles

1. One primary action per step.
2. Recommended path is always obvious.
3. Advanced options exist, but stay behind progressive disclosure.
4. Background work must be visible, never silent.
5. The user should always know:
   - what has been completed
   - what is happening now
   - what to do next
6. Existing dashboard/settings pages remain available after onboarding as "advanced management", not as the first-run experience.

### 1.4 Visual Direction

Use the current shadcn-style component system, but shift the onboarding shell to a more intentional "calm operations concierge" look:

- Light-first visual design, not dark-first
- Warm neutral background with one vivid accent color for progress/success
- Larger headline scale than current dashboard
- Strong step hierarchy
- Sticky progress rail on desktop
- Sticky bottom CTA on mobile
- Use a mono accent only for status, ETA, bot username, and deep link

Suggested design tokens:

- Primary accent: teal / cyan family
- Success accent: emerald
- Warning accent: amber
- Font pairing: `Manrope` or `Space Grotesk` for UI, `JetBrains Mono` for status text

### 1.5 Proposed Screens

#### A. Setup Shell

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ iClawAgent Setup                                     About 2 mins to setup │
│ Make 3 decisions. We will prepare the rest in the background.              │
├──────────────────┬──────────────────────────────────────────────────────────┤
│ 01 AI Access     │ Choose how your agent will think                        │
│ ✓ Completed      │                                                          │
│ 02 Telegram      │ [Recommended] Platform token                            │
│ ● Current        │ Fastest way to get started                               │
│ 03 Workspace     │                                                          │
│ ○ Preparing      │ [ Platform token ] [ API Key (BYOK) ] [ OpenAI Codex ] │
│                  │                                                          │
│ Live Summary     │ When you continue, we will start preparing your         │
│ - Official Bot   │ workspace in the background.                            │
│ - Region: iad    │                                         [Save & Continue]│
└──────────────────┴──────────────────────────────────────────────────────────┘
```

#### B. Telegram Step

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Step 2 of 3  Connect Telegram                                              │
│                                                                             │
│ [Recommended] Use official bot                                             │
│ @example_shared_bot                                                   │
│ One tap to start. We generate the deep link automatically.                 │
│                                                                             │
│ [ Official Bot ]    [ Bring Your Own Bot ]                                 │
│                                                                             │
│ Deep Link                                                                   │
│ https://t.me/example_shared_bot?start=xxxxxx [Copy] [Open Telegram]   │
│ Waiting for Telegram confirmation... auto-refreshing                        │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### C. Workspace Progress Step

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Workspace is being prepared                                                │
│                                                                             │
│ [███████░░░░] 68%                                                          │
│ Stage: Starting OpenClaw                                                   │
│ ETA: usually 30-90 seconds, but first cold start may take longer           │
│                                                                             │
│ While you wait                                                             │
│ - Open Telegram                                                            │
│ - We will move you forward automatically once everything is ready          │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### D. Success State

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ Your AI agent is ready                                                     │
│ Telegram connected and workspace prepared                                  │
│                                                                             │
│ Try one of these in Telegram:                                              │
│ - "Summarize my unread messages"                                           │
│ - "Help me draft a reply"                                                  │
│ - "Start a new workspace note"                                             │
│                                                                             │
│ [Open Telegram]  [Go to Dashboard]                                         │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 1.6 Mobile Behavior

On mobile, the left progress rail becomes:

- a 3-step top progress pill row
- a sticky bottom action bar
- condensed live summary hidden behind an accordion

The onboarding page must be usable one-handed:

- large tap targets
- no small inline links as primary actions
- copy button next to deep link
- auto-scroll to next active section after success

### 1.7 Copy Direction

Use plain language instead of internal system nouns:

- "Choose AI access" instead of only "LLM Configuration"
- "Connect Telegram" instead of only "Telegram Settings"
- "Prepare your workspace" instead of only "Create Instance"

Still keep technical sublabels for advanced users:

- Platform token
- API Key (BYOK)
- OpenAI Codex OAuth
- Official Bot
- Bring Your Own Bot (BYOB)

---

## 2. Information Architecture And Navigation

### 2.1 New Route Structure

Recommended routes:

- `/setup` — first-run onboarding
- `/dashboard` — operational home after onboarding
- `/settings` — advanced AI settings after onboarding
- `/telegram` — advanced Telegram management after onboarding

### 2.2 Redirect Rules

1. Login default redirect changes from `/dashboard` to `/setup`.
2. Auth callback default redirect changes from `/dashboard` to `/setup`.
3. If onboarding is complete, `/setup` redirects to `/dashboard`.
4. If onboarding is incomplete, accessing `/dashboard` should show either:
   - hard redirect to `/setup`, or
   - an incomplete setup banner with CTA to resume

Recommendation:

- Hard redirect for first-run members
- Resume banner for partially configured returning members after rollout

### 2.3 Legacy Pages After Rollout

The current pages do not disappear. They become post-onboarding management pages:

- `Settings`: modify AI provider/model/auth later
- `Telegram`: switch official bot/BYOB later
- `Dashboard`: view instance state and operational controls later

This avoids throwing away existing code and keeps onboarding-specific UX separate from long-term account management.

---

## 3. Recommended Setup Flow

### 3.1 Step Completion Rules

| Step | Complete when |
|------|---------------|
| AI Access | `llm_auth_mode` is valid and saved; for `api_key`, a valid key is stored; for `codex_oauth`, OAuth is connected |
| Telegram | bot mode is selected; if BYOB, token is validated and stored; `telegram.status.linked = true` |
| Workspace | instance exists and is no longer in failed provisioning; `running` or `stopped` both count as ready enough for onboarding completion |

### 3.2 Flowchart

```mermaid
flowchart LR
    Login["Login / Auth Callback"] --> Setup["/setup"]
    Setup --> Step1["Step 1: AI Access"]
    Step1 --> Save1["Save AI choice"]
    Save1 --> Ensure["Auto ensure instance"]
    Ensure --> Step2["Step 2: Telegram"]
    Step2 --> Official["Official Bot"]
    Step2 --> BYOB["BYOB"]
    Official --> DeepLink["Generate / show deep link"]
    BYOB --> BotToken["Validate bot token"]
    BotToken --> DeepLink
    DeepLink --> Poll["Poll Telegram binding status"]
    Ensure --> Progress["Poll provisioning progress"]
    Poll --> CompleteCheck{"Telegram linked?"}
    Progress --> CompleteCheck2{"Instance ready?"}
    CompleteCheck --> Done{"Both done?"}
    CompleteCheck2 --> Done
    Done -->|Yes| Success["Success screen"]
    Success --> Dashboard["/dashboard"]
```

### 3.3 Step 1: AI Access

Present 3 cards:

1. Platform token
2. API Key (BYOK)
3. OpenAI Codex OAuth

Behavior:

- `Platform token`
  - show provider + model selector
  - mark as recommended
  - after save, immediately trigger background `ensure instance`
- `API Key (BYOK)`
  - show provider selector + key input
  - validate before step completion
  - after save, immediately trigger background `ensure instance`
- `OpenAI Codex OAuth`
  - if no instance exists yet, setup flow should first auto-create/ensure one
  - once instance is sufficiently ready, start device code flow
  - do not expose raw `no_running_instance` error to the user

### 3.4 Step 2: Telegram

Present 2 cards:

1. Official Bot (`@example_shared_bot`) — recommended
2. Bring Your Own Bot (BYOB)

Behavior:

- Official bot
  - show why it is easiest
  - generate deep link automatically when step opens
  - show open/copy buttons
  - poll `/telegram/status` every few seconds
- BYOB
  - reveal a 3-part guided panel:
    1. Create bot with BotFather
    2. Paste bot token
    3. Generate deep link and open bot
  - only show deep link section after token validation succeeds

### 3.5 Step 3: Workspace

This step is mostly status-driven, not form-driven.

It should show:

- provisioning progress
- current stage label
- expected wait band
- retry button on failure
- background explanation if provisioning exceeds normal time

Important UX rule:

- If instance is already ready while the user is still on Telegram step, do not force a separate blocking page.
- Instead, show step 3 as "already ready" in the progress rail and let the final success state unlock immediately after Telegram binding.

---

## 4. Create Instance Strategy Recommendation

### 4.1 Options

| Option | Description | UX | Cost risk | Verdict |
|--------|-------------|----|-----------|---------|
| A | Keep manual "Create Instance" as a separate final action | Slowest | Lowest | Not recommended |
| B | Auto-create/ensure instance immediately after Step 1 is saved | Best balance | Medium | Recommended |
| C | Auto-create immediately after signup before any setup | Fastest on paper | Highest | Not recommended |

### 4.2 Recommendation

Choose **Option B**.

Reasoning:

1. Instance config depends on Step 1 LLM choice.
2. Most users who finish Step 1 will continue to use Telegram.
3. Provisioning time can overlap with Telegram binding, reducing perceived wait.
4. It avoids making "Create Instance" feel like a confusing extra admin task.

### 4.3 Cleanup Strategy For Auto-Created Incomplete Accounts

Recommended cleanup policy:

1. `provisioning` older than 20 minutes
   - mark failed
   - destroy machine + volume
   - expose retry CTA in UI
2. `platform` or `api_key` onboarding, instance ready, no Telegram link, no first message, age > 24 hours
   - destroy machine + volume
   - keep member config and onboarding state
3. Telegram linked but no first message, age > 72 hours
   - stop machine only
   - keep volume
4. Onboarding completed
   - do not auto-destroy
   - rely on normal auto-stop/auto-start lifecycle

### 4.4 Important Codex OAuth Caveat

Current architecture stores active Codex OAuth runtime state in the instance/sidecar filesystem, with only temporary pending tokens in Redis during activation.

Therefore:

- **Do not auto-destroy the volume for incomplete users who have already completed Codex OAuth**, unless token persistence is redesigned first.
- For this subgroup, cleanup should be `stop only` until a durable central token vault exists.

This is an important implementation constraint and must be reflected in the cleanup job.

> Code refs: `packages/orchestrator/src/services/onboarding-cleanup.ts` implements this stop-only caveat (action `stopped` when `codexProtected`).

---

## 5. Architecture Changes

### 5.1 High-Level Architecture

```mermaid
flowchart TB
    subgraph Web["Portal Web"]
        SetupPage["/setup page"]
        SetupShell["Setup shell"]
        StepLLM["LLM step"]
        StepTelegram["Telegram step"]
        StepWorkspace["Workspace status step"]
        useOnboarding["useOnboarding()"]
    end

    subgraph API["Portal API"]
        OnboardingRoute["/onboarding/state"]
        ExistingRoutes["existing member / telegram / instance routes"]
    end

    subgraph Runtime["Provisioning Runtime"]
        Orchestrator["Orchestrator"]
        Redis["Redis"]
        DB["Supabase"]
        Fly["Fly Machines"]
        Gatekeeper["Gatekeeper"]
    end

    SetupPage --> SetupShell
    SetupShell --> StepLLM
    SetupShell --> StepTelegram
    SetupShell --> StepWorkspace
    SetupPage --> useOnboarding
    useOnboarding --> OnboardingRoute
    OnboardingRoute --> ExistingRoutes
    ExistingRoutes --> DB
    ExistingRoutes --> Redis
    ExistingRoutes --> Orchestrator
    Orchestrator --> Fly
    Gatekeeper --> DB
    Gatekeeper --> Redis
```

### 5.2 Recommended New Data Model

Add a dedicated onboarding state table:

`member_onboarding_states`

> Code refs: `supabase/migrations/00004_member_onboarding_states.sql` (actual columns add `cleanup_action`/`cleanup_reason`/`cleaned_up_at` and omit `first_message_at`/`last_seen_at`).

Suggested fields:

- `member_id` PK
- `status` (`not_started`, `in_progress`, `completed`, `abandoned`)
- `current_step` (`llm`, `telegram`, `workspace`, `done`)
- `llm_completed_at`
- `instance_requested_at`
- `instance_ready_at`
- `telegram_mode`
- `telegram_linked_at`
- `first_message_at`
- `completed_at`
- `last_seen_at`
- `created_at`
- `updated_at`

Why a separate table is worth it:

1. simpler redirect logic
2. easier analytics funneling
3. reliable cleanup targeting
4. better resumable onboarding UX

### 5.3 Recommended Instance Progress Model

> Code refs: server-side progress model implemented in `packages/orchestrator/src/services/provision-progress.ts`; stage enum in `packages/shared/src/types.ts:36` (`ProvisioningStage`, adds `creating_service` for Zeabur).

Current instance API only exposes coarse status.

For a real progress bar, extend instance progress with either:

- new columns on `instances`, or
- a dedicated `instance_provision_jobs` table

Minimum fields needed:

- `stage`
- `progress_percent`
- `status_message`
- `started_at`
- `finished_at`
- `error_code`
- `updated_at`

Suggested stage enum:

- `queued`
- `creating_volume`
- `creating_machine`
- `waiting_for_machine`
- `onboarding_openclaw`
- `patching_config`
- `syncing_auth`
- `ready`
- `failed`

---

## 6. API Design

### 6.1 Minimum Recommended New Endpoint

Add:

`GET /onboarding/state`

> Code refs: route handler `packages/portal-api/src/routes/onboarding.ts` delegates to `buildPortalOnboardingState` in `packages/portal-api/src/services/onboarding-state.ts`.

Response example:

```json
{
  "status": "in_progress",
  "currentStep": "telegram",
  "llm": {
    "complete": true,
    "authMode": "platform",
    "provider": "google",
    "model": "gemini-2.0-flash"
  },
  "telegram": {
    "complete": false,
    "botType": "platform",
    "botUsername": "example_shared_bot",
    "linked": false,
    "deepLinkUrl": "https://t.me/example_shared_bot?start=..."
  },
  "instance": {
    "exists": true,
    "id": "inst_xxx",
    "status": "provisioning",
    "stage": "patching_config",
    "progressPercent": 68,
    "etaSec": 35,
    "errorCode": null
  }
}
```

This endpoint should aggregate existing sources instead of forcing the frontend to choreograph 4-6 requests.

### 6.2 Existing Endpoints To Reuse

Reuse current endpoints wherever possible:

- `PATCH /members/me/config`
- `POST /members/me/codex-oauth/device-start`
- `GET /members/me/codex-oauth/device-poll`
- `GET /telegram/status`
- `POST /telegram/link`
- `POST /telegram/byob`
- `DELETE /telegram/byob`
- `POST /instances`
- `GET /instances`
- `GET /instances/:id`

### 6.3 Optional Convenience Endpoint

Add:

`POST /onboarding/instance/ensure`

Behavior:

- if member already has an instance, return it
- if not, create one
- never force the frontend to interpret `409 instance_already_exists` as normal flow

This makes the onboarding UI much cleaner.

---

## 7. Frontend Implementation Plan

### 7.1 New Files

Recommended additions:

- `apps/portal-web/src/app/setup/page.tsx`
- `apps/portal-web/src/components/onboarding/setup-shell.tsx`
- `apps/portal-web/src/components/onboarding/step-llm.tsx`
- `apps/portal-web/src/components/onboarding/step-telegram.tsx`
- `apps/portal-web/src/components/onboarding/step-workspace.tsx`
- `apps/portal-web/src/components/onboarding/step-complete.tsx`
- `apps/portal-web/src/components/onboarding/progress-rail.tsx`
- `apps/portal-web/src/hooks/use-onboarding.ts`
- `apps/portal-web/src/lib/onboarding.ts`

> Code refs: shipped as `apps/portal-web/src/app/setup/page.tsx` (renders `SetupExperience` from `components/onboarding/setup-experience.tsx`), with `setup-shell.tsx`, `step-llm/telegram/workspace/complete.tsx`, `progress-rail.tsx`, the `use-onboarding.ts` hook, and `lib/onboarding.ts`.

### 7.2 Existing Files To Modify

- `apps/portal-web/src/app/login/page.tsx`
  - default redirect becomes `/setup` (confirmed: default `/setup` at line 26)
- `apps/portal-web/src/app/auth/callback/route.ts`
  - fallback redirect becomes `/setup` (confirmed: fallback `/setup` at line 21)
- `apps/portal-web/src/lib/api.ts`
  - add onboarding endpoint client (confirmed: `api.onboarding.state()` at `apps/portal-web/src/lib/api.ts:173`)
- `apps/portal-web/src/app/(dashboard)/dashboard/page.tsx`
  - add resume setup banner or redirect logic
- `apps/portal-web/src/app/globals.css`
  - add onboarding-specific tokens/layout polish

### 7.3 Frontend State Rules

The setup page should be state-driven, not route-driven per step.

Recommended client behavior:

1. load `onboarding/state`
2. infer active step from server state
3. save step actions optimistically
4. poll while:
   - Codex OAuth is pending
   - Telegram binding is pending
   - instance provisioning is pending
5. auto-advance when step completion changes to true

### 7.4 Error Mapping

| Error | UI handling |
|------|-------------|
| invalid API key | inline field error, keep user on Step 1 |
| `no_running_instance` during Codex OAuth | never expose raw error; ensure instance first, then retry flow |
| invalid BYOB token | inline destructive message on Step 2 |
| deep link expired | regenerate link CTA |
| provisioning failed | keep Step 3 visible with retry CTA |
| Telegram not yet linked | keep waiting state, do not show as error |

### 7.5 Accessibility Requirements

1. keyboard reachable cards and buttons
2. `aria-live` for provisioning updates
3. progress text not color-only
4. explicit labels for current/completed/pending steps
5. copyable deep link and verification code without requiring new windows

---

## 8. Cleanup And Background Jobs

### 8.1 Cleanup Job

Add an hourly cleanup job inside Orchestrator with a Redis lock to avoid duplicate execution.

> Code refs: implemented in `packages/orchestrator/src/services/onboarding-cleanup.ts` (references INC-2026-05-19 / INC-2026-05-28).

Suggested responsibilities:

1. find stale provisioning jobs
2. find incomplete onboarding instances beyond TTL
3. destroy machine/volume when safe
4. mark onboarding state for resume
5. log audit events

### 8.2 Cleanup Safety Rules

Never auto-destroy if:

- `first_message_at` exists
- onboarding is completed
- Codex OAuth is connected and no durable off-instance persistence exists yet

### 8.3 Resume UX After Cleanup

If cleanup happened, the user should see:

- their previous LLM choice preserved
- their Telegram mode preserved
- a friendly message: "We cleaned up an unused workspace and will prepare it again now."

The user should not need to re-enter everything.

---

## 9. Analytics And Success Metrics

Track at minimum:

- `onboarding_started`
- `onboarding_step_viewed`
- `onboarding_step_completed`
- `llm_auth_mode_selected`
- `telegram_mode_selected`
- `deep_link_opened`
- `telegram_linked`
- `instance_provision_started`
- `instance_ready`
- `onboarding_completed`
- `onboarding_cleanup_triggered`

Primary business metrics:

1. signup -> onboarding complete conversion
2. signup -> first Telegram linked conversion
3. signup -> first message sent time
4. Step 1 -> Step 2 dropoff
5. Official bot vs BYOB selection ratio

---

## 10. Delivery Plan

### Milestone 1: UX Consolidation

Goal:

- ship `/setup`
- redirect new users into it
- reuse current APIs
- auto-create instance after Step 1 save

This milestone already removes the biggest UX issue.

### Milestone 2: Real Provision Progress

Goal:

- add `onboarding/state`
- add server-side progress stage/progress/ETA
- replace fake loading with real progress

### Milestone 3: Cleanup Automation

Goal:

- add onboarding state persistence
- add stale instance cleanup job
- add resume-after-cleanup UX

### Milestone 4: Final Polish

Goal:

- stronger visual system
- success screen
- inline BotFather help
- analytics instrumentation

---

## 11. Acceptance Criteria

The redesign is considered complete when:

1. A brand new member can finish setup from login to Telegram-ready without visiting `Settings`, `Telegram`, or `Dashboard`.
2. Step order is obvious without external explanation.
3. Instance creation no longer feels like a separate admin action.
4. The portal can show meaningful provisioning state instead of a generic spinner.
5. Telegram binding can auto-complete the step without manual page refresh.
6. Returning incomplete users resume exactly where they left off.
7. Stale auto-created instances are cleaned up safely.
8. Existing advanced pages still work after onboarding is done.

---

## 12. Implementation Notes For The Next AI Agent

Recommended order of implementation:

1. Build `/setup` as a standalone page first.
2. Reuse existing `settings`, `telegram`, and `instance` logic by extracting step-specific UI into onboarding components.
3. Change login/callback redirect defaults.
4. Add `ensure instance` behavior after Step 1 save.
5. Only after the UX shell works, add backend aggregation/progress.
6. Add cleanup automation last, because it has the most lifecycle risk.

If implementation time is limited, the best first shipping slice is:

- `/setup`
- Step 1/2 in one guided shell
- auto-provision after Step 1
- polling-based status using existing endpoints
- resume setup banner on dashboard

That slice already delivers a much smoother onboarding experience, even before the full progress model and cleanup job are added.

