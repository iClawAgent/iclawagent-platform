# Portal-Web: Codex OAuth Setup Flow UX Enhancement — Development Plan

> Review timestamp: 2026-06-23
> Review result: Implemented and verified against code as of 2026-06-23. Post-auth syncing/long-wait panels, 2.5-min sync-wait poll, timeout + manual "Check connection status" escape hatch, and the computeCodexUiPhase pure-helper phase tests are all in place. Logic is dispatched through computeCodexUiPhase (lib/onboarding.ts) rather than inline ternaries, and the hook normalises status via normaliseCodexOAuthStatus; unrelated recent changes (auth.me dashboard decoupling, gog refactor, TELEGRAM_API_BASE test-env seam) do not touch this frontend-only flow.
> Primary code references: apps/portal-web/src/hooks/use-onboarding.ts; apps/portal-web/src/components/onboarding/step-llm.tsx; apps/portal-web/src/components/onboarding/setup-experience.tsx; apps/portal-web/src/lib/onboarding.ts; apps/portal-web/src/lib/__tests__/onboarding-codex-phase.test.ts; iclawagent-app/vitest.config.ts


> Date: 2026-05-13
> Status: Implemented
> Owner: `apps/portal-web` (frontend only)
> Trigger: BACKLOG bug [2026-05-08] — "The OpenAI Codex OAuth will take a long time after member completed chatgpt login and auth process and the page will loading then suddenly, loading words missing and nothing happen, after few mins show connected."

## 1. Requirement

After a member completes the OpenAI device-code authorization in another tab:

1. The portal must never show a blank/empty Step 1 card body.
2. A visible syncing indicator must be shown while the backend token-activation chain (Portal-API -> Orchestrator -> Sidecar -> Gateway -> DB status) is still in flight.
3. When `codexOAuthStatus` transitions to `"connected"`, the StepLlm card must reflect this without a page reload.
4. Pre-auth copy must set expectations about post-auth sync latency.
5. Provide a manual escape hatch ("Check connection status") if the auto-sync poll times out.

All changes are confined to `apps/portal-web`. Backend already performs the token-activation chain correctly.

## 2. Current System (verified by reading files)

### 2.1 Files involved

- `iclawagent-app/apps/portal-web/src/hooks/use-onboarding.ts` (832 lines)
- `iclawagent-app/apps/portal-web/src/components/onboarding/step-llm.tsx` (266 lines)
- `iclawagent-app/apps/portal-web/src/components/onboarding/setup-experience.tsx` (177 lines)
- `iclawagent-app/apps/portal-web/src/lib/onboarding.ts` (`STATUS_POLL_MS = 4000`, `SetupMessage` type)

### 2.2 Verified line numbers (pre-change)

- `use-onboarding.ts:133-139` — `deviceCodeData`, `deviceCodeCountdown`, `shouldAutoStartCodex`, `setupWasCompleteOnFirstLoad`, `showSuccessState` declarations.
- `use-onboarding.ts:221-225` — `refreshOperationalState` returns `{ nextConfig, nextTelegram, nextInstances, nextOnboarding }`.
- `use-onboarding.ts:277-325` — `devicePoll` polling effect (blank-gap site).
- `use-onboarding.ts:284-297` — `result.status === "completed"` branch (RC-1 site).
- `use-onboarding.ts:300-308` — `"expired"` branch.
- `use-onboarding.ts:310-317` — `"error"` branch.
- `use-onboarding.ts:327-345` — general operational state poll (4000 ms cadence).
- `use-onboarding.ts:539-554` — `handleAuthModeChange` (reset site for new flags).
- `use-onboarding.ts:760-768` — `copyVerificationCode` (anchor for new `checkCodexStatus` callback).
- `use-onboarding.ts:778-832` — hook return object.
- `step-llm.tsx:22-36` — `StepLlmProps` interface.
- `step-llm.tsx:38-55` — `saveButtonLabel` helper (anchor for new `SyncingCodexPanel`).
- `step-llm.tsx:57-71` — destructuring site.
- `step-llm.tsx:198-245` — `codex_oauth` panel block (render-logic site).
- `step-llm.tsx:207-210` — pre-auth copy (RC-4 target).
- `step-llm.tsx:238-243` — fallback "Save this step first" block (blank-gap symptom).
- `setup-experience.tsx:16-46` — hook destructuring.
- `setup-experience.tsx:92-109` — `StepLlm` instantiation.

### 2.3 Test infrastructure (verified)

- `iclawagent-app/vitest.config.ts` `include` is `packages/*/src/__tests__/**/*.test.ts` — does NOT include `apps/`.
- Zero existing test files under `apps/portal-web`.
- `apps/portal-web/package.json` has no `test` script and no `@testing-library/*` / `jsdom` dependencies.
- `Badge` (`apps/portal-web/src/components/ui/badge.tsx`) exposes a `success` variant.

Implication: unit tests use a pure-helper extraction approach (`computeCodexUiPhase` in `lib/onboarding.ts`) to avoid pulling jsdom / RTL. Component DOM tests are out of scope.

## 3. Existing Code to Reuse

- `RefreshCw` icon from `lucide-react` (already imported at `step-llm.tsx:3`).
- `Badge` with `variant="success"` (already used at `step-llm.tsx:155-163`).
- `Button`, `cn()` (`step-llm.tsx:5-16`).
- `refreshOperationalState` (`use-onboarding.ts:221-225`) as the data refresh primitive.
- `SetupMessage` type from `@/lib/onboarding` for `setMessage` payloads.
- `getDeviceCodeErrorMessage` (`use-onboarding.ts:30-44`) for the `error` branch (unchanged).

No new dependencies.

## 4. Proposed Implementation

### 4.1 New state in `useOnboarding`

Insert immediately after `use-onboarding.ts:139`:

```ts
// Codex OAuth post-auth sync UX (BACKLOG bug 2026-05-08)
const [syncingCodex, setSyncingCodex] = useState<boolean>(false);
const [waitingForCodexSync, setWaitingForCodexSync] = useState<boolean>(false);
const [codexSyncTimedOut, setCodexSyncTimedOut] = useState<boolean>(false);
```

Reset rules:

- `syncingCodex` — cleared in `finally` of `completed` branch; defensively cleared in `expired`/`error` branches and `handleAuthModeChange`.
- `waitingForCodexSync` — cleared on connected detection, on timeout, and on auth-mode change.
- `codexSyncTimedOut` — cleared when entering `completed`, on connected detection, on auth-mode change, and on a successful manual `checkCodexStatus`.

### 4.2 Rewrite `devicePoll completed` branch (replace `use-onboarding.ts:284-297`)

```ts
if (result.status === "completed") {
  // E-1: enter syncing state BEFORE clearing the device code so the
  // StepLlm card body never goes blank.
  setSyncingCodex(true);
  setDeviceCodeData(null);
  setShouldAutoStartCodex(false);
  setCodexSyncTimedOut(false);

  let connected = result.codexOAuthStatus === "connected";
  try {
    const { nextOnboarding } = await refreshOperationalState();
    connected = connected || nextOnboarding.llm.codexOAuthStatus === "connected";

    if (connected) {
      setMessage({
        type: "success",
        text: "OpenAI account connected. You can continue to Telegram.",
      });
    } else {
      // E-2: hand off to the dedicated sync-wait effect.
      setWaitingForCodexSync(true);
      setMessage({
        type: "info",
        text: "Verification saved. Your workspace is still syncing — OpenAI will finish connecting shortly.",
      });
    }
  } catch {
    // Refresh failed transiently — still enter sync-wait so the UI keeps trying.
    setWaitingForCodexSync(true);
    setMessage({
      type: "info",
      text: "Verification saved. Reconnecting to check sync status…",
    });
  } finally {
    setSyncingCodex(false);
  }
  return;
}
```

### 4.3 Update `expired` / `error` branches (`use-onboarding.ts:300-317`)

Add `setSyncingCodex(false)` and `setWaitingForCodexSync(false)` before the existing `setMessage` call in both branches. Behavior otherwise unchanged.

### 4.4 New `waitingForCodexSync` polling effect

Insert after the existing operational-state poll effect (after `use-onboarding.ts:345`):

```ts
// E-2: dedicated short-lived high-frequency poll for the
// disconnected -> connected transition after device-poll completes.
useEffect(() => {
  if (!waitingForCodexSync) return;

  const POLL_MS = 5_000;
  const MAX_ATTEMPTS = 30; // 30 x 5s = 2.5 min ceiling
  let attempts = 0;
  let cancelled = false;

  const interval = window.setInterval(() => {
    void (async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const { nextOnboarding } = await refreshOperationalState();
        if (cancelled) return;
        if (nextOnboarding.llm.codexOAuthStatus === "connected") {
          setWaitingForCodexSync(false);
          setCodexSyncTimedOut(false);
          setMessage({
            type: "success",
            text: "OpenAI account connected. You can continue to Telegram.",
          });
          return;
        }
      } catch {
        // transient — keep polling until MAX_ATTEMPTS
      }

      if (attempts >= MAX_ATTEMPTS && !cancelled) {
        setWaitingForCodexSync(false);
        setCodexSyncTimedOut(true);
        setMessage({
          type: "info",
          text: "OpenAI verification is taking longer than expected. Use the Check connection status button below to retry.",
        });
      }
    })();
  }, POLL_MS);

  return () => {
    cancelled = true;
    window.clearInterval(interval);
  };
}, [waitingForCodexSync, refreshOperationalState]);
```

### 4.5 Reset on `authMode` change (`use-onboarding.ts:539-554`)

In `handleAuthModeChange`, append to the non-codex branch (after the existing `setDeviceCodeData(null)`):

```ts
setSyncingCodex(false);
setWaitingForCodexSync(false);
setCodexSyncTimedOut(false);
```

### 4.6 New `checkCodexStatus` action (E-5)

Add a `useCallback` near `copyVerificationCode` (~line 760):

```ts
const checkCodexStatus = useCallback(async () => {
  setBusyAction("check-codex-status");
  setMessage(null);
  try {
    const { nextOnboarding } = await refreshOperationalState();
    if (nextOnboarding.llm.codexOAuthStatus === "connected") {
      setCodexSyncTimedOut(false);
      setMessage({
        type: "success",
        text: "OpenAI account connected. You can continue to Telegram.",
      });
    } else {
      setCodexSyncTimedOut(false);
      setWaitingForCodexSync(true);
      setMessage({
        type: "info",
        text: "Still syncing — we will keep checking.",
      });
    }
  } catch {
    setMessage({
      type: "error",
      text: "We could not check the connection status. Please try again.",
    });
  } finally {
    setBusyAction(null);
  }
}, [refreshOperationalState]);
```

### 4.7 Hook return additions (`use-onboarding.ts:778-832`)

Inside `actions`, add `checkCodexStatus`. At the top level of the returned object add:

```ts
codexOAuthStatus: normaliseCodexOAuthStatus(config?.codexOAuthStatus),
codexSyncTimedOut,
syncingCodex,
waitingForCodexSync,
```

> As shipped, the hook normalises the raw status through the dedicated
> `normaliseCodexOAuthStatus(config?.codexOAuthStatus)` helper
> (`use-onboarding.ts:913`) rather than a raw nullish-coalescing default. The
> helper (`lib/onboarding.ts:238`) collapses `"pending"`/`null`/`undefined` to
> `"disconnected"`, so `"pending"` no longer leaks through to the UI.

## 5. `StepLlm` Prop Interface Diff (`step-llm.tsx:22-36`)

```diff
 interface StepLlmProps {
   apiKey: string;
   authMode: string;
   busyAction: string | null;
+  codexOAuthStatus: "connected" | "disconnected";
+  codexSyncTimedOut: boolean;
   config: PortalMemberConfigResponse | null;
   copiedCode: boolean;
   deviceCodeCountdown: number;
   deviceCodeData: DeviceCodeStartResponse | null;
   onApiKeyChange: (value: string) => void;
   onAuthModeChange: (value: string) => void;
+  onCheckCodexStatus: () => void;
   onCopyVerificationCode: () => void;
   onSave: () => void;
   onToggleApiKey: () => void;
   showApiKey: boolean;
+  syncingCodex: boolean;
+  waitingForCodexSync: boolean;
 }
```

Destructure new props at `step-llm.tsx:57-71`.

## 6. `SyncingCodexPanel` Component (inline)

Insert in `step-llm.tsx` immediately above `saveButtonLabel` (around line 37):

```tsx
function SyncingCodexPanel({ variant }: { variant: "post-auth" | "long-wait" }) {
  const label =
    variant === "post-auth"
      ? "Syncing your OpenAI account with the workspace…"
      : "Still syncing your OpenAI account — this can take up to a minute.";
  return (
    <div
      className="mt-4 flex items-center gap-3 rounded-2xl border border-cyan-200 bg-white px-4 py-3 text-sm text-slate-700 dark:border-cyan-800 dark:bg-zinc-900 dark:text-zinc-300"
      role="status"
      aria-live="polite"
    >
      <RefreshCw className="h-4 w-4 animate-spin text-cyan-600 dark:text-cyan-300" />
      <span>{label}</span>
    </div>
  );
}
```

### 6.1 Rewrite `codex_oauth` panel (`step-llm.tsx:198-245`)

> As shipped, `StepLlm` computes a single phase up front —
> `const codexPhase = computeCodexUiPhase({...})` (`step-llm.tsx:99`) — and the
> `codex_oauth` panel branches on `codexPhase === "connected" | "device-code" |
> "syncing-post-auth" | "syncing-long-wait" | "timed-out"` (`step-llm.tsx:237-304`)
> instead of the literal inline ternaries over individual flags shown below. The
> priority ordering and resulting markup are identical; only the dispatch is
> centralised through the helper (`lib/onboarding.ts:244`). The inline ternary
> form below is kept for readability of the intent.

Render priority (highest first):

1. `codexOAuthStatus === "connected"` -> green Connected badge + confirmation copy.
2. `deviceCodeData` truthy -> original device-code card with updated copy (E-4).
3. `syncingCodex` -> `<SyncingCodexPanel variant="post-auth" />`.
4. `waitingForCodexSync` -> `<SyncingCodexPanel variant="long-wait" />`.
5. `codexSyncTimedOut` -> Check connection status button + explanation.
6. Otherwise -> existing Save this step first fallback.

```tsx
{authMode === "codex_oauth" && (
  <div className="rounded-[28px] border border-cyan-200 bg-cyan-50/70 p-5 dark:border-cyan-800 dark:bg-cyan-950/70">
    <div className="flex items-center gap-2 text-cyan-800 dark:text-cyan-300">
      <Link2 className="h-4 w-4" />
      <span className="text-sm font-semibold">OpenAI verification</span>
      {codexOAuthStatus === "connected" && (
        <Badge variant="success" className="ml-auto">Connected</Badge>
      )}
    </div>

    {codexOAuthStatus === "connected" ? (
      <p className="mt-3 text-sm leading-6 text-slate-700 dark:text-zinc-300">
        Your OpenAI account is connected to this workspace. Continue to Telegram when ready.
      </p>
    ) : deviceCodeData ? (
      <div className="mt-4 space-y-4">
        <p className="text-sm leading-6 text-slate-700 dark:text-zinc-300">
          Open the verification page and enter this code. Once you authorize,
          it may take up to a minute for the connection to sync — stay on this
          page and we will update automatically.
        </p>
        {/* existing code card, copy button, Open OpenAI Verification link,
            and countdown row from step-llm.tsx:211-237 preserved verbatim */}
      </div>
    ) : syncingCodex ? (
      <SyncingCodexPanel variant="post-auth" />
    ) : waitingForCodexSync ? (
      <SyncingCodexPanel variant="long-wait" />
    ) : codexSyncTimedOut ? (
      <div className="mt-4 space-y-3">
        <p className="text-sm leading-6 text-slate-700 dark:text-zinc-300">
          We have not seen the workspace finish syncing yet. Check the status manually:
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={onCheckCodexStatus}
          disabled={busyAction !== null}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", busyAction === "check-codex-status" && "animate-spin")} />
          {busyAction === "check-codex-status" ? "Checking…" : "Check connection status"}
        </Button>
      </div>
    ) : (
      <p className="mt-3 text-sm leading-6 text-slate-700 dark:text-zinc-300">
        Save this step first. Once the workspace is ready enough, we will start
        the OpenAI device-code flow here automatically.
      </p>
    )}
  </div>
)}
```

Only the descriptive paragraph at `step-llm.tsx:207-210` text changes. The `<code>` block, copy button, link, and countdown row at `step-llm.tsx:211-237` are preserved verbatim.

## 7. setup-experience.tsx Wiring

Destructure additions (setup-experience.tsx:16-46):

- Add `codexOAuthStatus`, `codexSyncTimedOut`, `syncingCodex`, `waitingForCodexSync` to the destructured fields from `useOnboarding()`.

Pass to StepLlm (setup-experience.tsx:92-109):

- Add four new props to the StepLlm element: `codexOAuthStatus`, `codexSyncTimedOut`, `syncingCodex`, `waitingForCodexSync`, plus the new callback `onCheckCodexStatus={actions.checkCodexStatus}`.

> Code refs: shipped wiring is at `setup-experience.tsx:102`
> (`onCheckCodexStatus={actions.checkCodexStatus}` plus the four new props from
> `useOnboarding()`), feeding the `SyncingCodexPanel` + `computeCodexUiPhase`
> dispatch in `step-llm.tsx:99`.

## 8. Expected File Changes Summary

| File | Change | Approx LOC |
|------|--------|-----------|
| iclawagent-app/apps/portal-web/src/hooks/use-onboarding.ts | +3 state vars (`:142-144`); rewrite devicePoll completed branch; harden expired/error; add sync-wait useEffect (`:375`, 5s x 30 attempts); add checkCodexStatus action (`:849`); reset flags in handleAuthModeChange; expose new fields | ~70 net new lines |
| iclawagent-app/apps/portal-web/src/components/onboarding/step-llm.tsx | +6 props; add SyncingCodexPanel; rewrite codex_oauth panel branch ordering; update pre-auth copy | ~50 net new lines |
| iclawagent-app/apps/portal-web/src/components/onboarding/setup-experience.tsx | Destructure +5 hook fields; pass +5 props to StepLlm | ~10 lines |
| iclawagent-app/apps/portal-web/src/lib/onboarding.ts | Add CodexUiPhase type + computeCodexUiPhase pure helper | ~20 lines |
| iclawagent-app/vitest.config.ts | Extend test.include to match apps/*/src/**/__tests__/**/*.test.ts | 1 line |
| iclawagent-app/apps/portal-web/src/lib/__tests__/onboarding-codex-phase.test.ts (NEW) | Logic tests for computeCodexUiPhase | ~50 lines |

No backend changes. No packages/shared changes (codexOAuthStatus is already on PortalMemberConfigResponse).

## 9. Data Flow

```
Member completes OpenAI auth in another tab
   |
   v
devicePoll() returns { status: completed, codexOAuthStatus? }
   |
   v
syncingCodex = true                <- UI: SyncingCodexPanel (post-auth)
deviceCodeData = null
codexSyncTimedOut = false
   |
   v
await refreshOperationalState()
   |
   +-- connected:    syncingCodex=false, message=success
   |
   +-- disconnected: syncingCodex=false, waitingForCodexSync=true, message=info
                       |
                       v  (5s x up to 30 attempts = 2.5 min)
                       refreshOperationalState()
                       |
                       +-- connected: waitingForCodexSync=false, message=success
                       |
                       +-- timeout:   waitingForCodexSync=false, codexSyncTimedOut=true, message=info
                                        |
                                        v  (member clicks)
                                        checkCodexStatus()
                                          +-- connected:    success
                                          +-- disconnected: re-enter sync-wait
```

## 10. Edge Cases

1. Navigate away and back. useOnboarding re-mounts; new state initializes to false. loadInitialState runs and codexOAuthStatus reflects backend truth. If already connected, green badge shows immediately. If disconnected, no auto sync-wait is started (we only enter it from the completed branch); the existing shouldAutoStartCodex logic at use-onboarding.ts:354-396 handles re-entry. No new logic needed.
2. devicePoll returns expired while syncingCodex is true. Cannot happen in normal flow because setDeviceCodeData(null) runs synchronously alongside setSyncingCodex(true), and the polling effect is gated by an early return on null deviceCodeData at use-onboarding.ts:278, so it tears down before any further poll tick. Defensive setSyncingCodex(false) is still added to expired and error branches for resilience.
3. devicePoll returns error while waitingForCodexSync is true. Same reasoning as case 2; the original device-poll effect has already torn down. Defensive resets cover unforeseen paths.
4. refreshOperationalState throws inside completed branch. Caught by the inner try/catch. We still enter waitingForCodexSync = true and surface a soft info message; the sync-wait effect keeps retrying. syncingCodex is cleared in finally.
5. refreshOperationalState throws inside sync-wait effect. Caught per-tick; attempts still increments; eventually hits MAX_ATTEMPTS and surfaces the manual button.
6. Auth mode changed mid-sync. handleAuthModeChange resets all three flags. The sync-wait useEffect cleanup runs when waitingForCodexSync flips false; the cancelled flag prevents stragglers from writing state.
7. Setup completes (Telegram linked) while sync-wait running. derivedState.setupComplete effect (lines 236-252) shows the success card. Next sync-wait tick observes connected and tears down. Both paths are idempotent.
8. Concurrent 4s general poll and 5s sync-wait poll. Both call refreshOperationalState, which is an idempotent GET. React batches state updates. Extra network traffic for at most 2.5 min is acceptable.
9. Timeout-vs-success race. setCodexSyncTimedOut(true) runs only if attempts is greater than or equal to MAX_ATTEMPTS and not cancelled. A late refreshOperationalState resolution after timeout is suppressed by cancelled. If the backend connects right after timeout, the member manual Check connection status click resolves it.
10. Multiple browser tabs. Independent React state per tab. Both converge via the operational poll. Not a regression.
11. config is null on first render. config?.codexOAuthStatus ?? "disconnected" keeps the prop strongly typed and defaults to disconnected, which is the safe display.

## 11. Test Plan

### 11.1 Vitest config prerequisite

Extend iclawagent-app/vitest.config.ts test.include to also match apps/*/src/**/__tests__/**/*.test.ts. Coverage include glob remains packages/*/src/**/*.ts, so the new logic tests do not affect coverage gates.

> Code ref: `iclawagent-app/vitest.config.ts:18` — `test.include` now contains
> `'apps/*/src/**/__tests__/**/*.test.ts'` as planned; coverage `include` stays
> packages-only.

### 11.2 Pure-helper extraction

Add to iclawagent-app/apps/portal-web/src/lib/onboarding.ts (`computeCodexUiPhase` at `lib/onboarding.ts:244`; the companion `normaliseCodexOAuthStatus` at `lib/onboarding.ts:238`):

```ts
export type CodexUiPhase =
  | "connected"
  | "device-code"
  | "syncing-post-auth"
  | "syncing-long-wait"
  | "timed-out"
  | "idle";

export function computeCodexUiPhase(args: {
  codexOAuthStatus: "connected" | "disconnected";
  deviceCodeData: unknown | null;
  syncingCodex: boolean;
  waitingForCodexSync: boolean;
  codexSyncTimedOut: boolean;
}): CodexUiPhase {
  if (args.codexOAuthStatus === "connected") return "connected";
  if (args.deviceCodeData) return "device-code";
  if (args.syncingCodex) return "syncing-post-auth";
  if (args.waitingForCodexSync) return "syncing-long-wait";
  if (args.codexSyncTimedOut) return "timed-out";
  return "idle";
}
```

step-llm.tsx dispatches on the result of computeCodexUiPhase(...) instead of inline ternaries.

### 11.3 New test file

iclawagent-app/apps/portal-web/src/lib/__tests__/onboarding-codex-phase.test.ts

Required test cases:

1. Returns "connected" when codexOAuthStatus === "connected" regardless of other flags.
2. Returns "device-code" when deviceCodeData is set and not connected.
3. Returns "syncing-post-auth" when only syncingCodex is true.
4. syncingCodex wins over waitingForCodexSync when both are true.
5. Returns "syncing-long-wait" when only waitingForCodexSync is true.
6. Returns "timed-out" when only codexSyncTimedOut is true.
7. Returns "idle" for all-false default.
8. connected overrides truthy deviceCodeData.

### 11.4 Manual UAT checklist

- After member completes OpenAI auth, the device-code card never disappears leaving a blank body. A syncing spinner replaces it within one render frame.
- If codexOAuthStatus is not yet connected after the first refreshOperationalState, the long-wait syncing spinner continues inside the card body and the info banner shows.
- When codexOAuthStatus becomes connected (within 2.5 min), the green Connected badge appears in the StepLlm header row without a page reload.
- If the sync poll exceeds 2.5 min, a Check connection status button appears. Clicking runs an immediate refresh, shows Checking while in flight, and either resolves to connected or re-enters the wait phase.
- The copy in the device-code card mentions the post-auth wait.
- Existing api_key and platform happy paths are visually unchanged.
- Switching authMode away from codex_oauth mid-sync clears all syncing UI immediately.

## 12. Verification Commands

```bash
pnpm --dir iclawagent-app install
pnpm --dir iclawagent-app --filter @iclawagent/shared build
pnpm --dir iclawagent-app/apps/portal-web typecheck
pnpm --dir iclawagent-app typecheck
pnpm --dir iclawagent-app test
pnpm --dir iclawagent-app vitest run apps/portal-web/src/lib/__tests__/onboarding-codex-phase.test.ts
pnpm --dir iclawagent-app/apps/portal-web build
```

Notes:

- pnpm lint is unavailable in this repo (ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT). Rely on typecheck and build.
- Integration and e2e suites (test:integration, test:e2e, validate:ws, validate:e2e) do not cover portal-web React components and are not required for this change.

## 13. Non-Goals

- No backend changes (portal-api, orchestrator, iclaw-openclaw-proxy, gatekeeper).
- No packages/shared type changes.
- No new dependencies (no @testing-library/react, no jsdom).
- No DOM-rendering tests for StepLlm. Covered only by manual UAT and pure-logic phase tests.
- No change to the existing 4s general operational state poll cadence.
- No change to the OpenAI device-code start/abort flow.

## 14. Open Questions

1. Persist codexSyncTimedOut across reloads? Recommend no. It is transient session state. On reload, loadInitialState already reflects the true backend codexOAuthStatus.
2. Green Connected badge in header row vs above body text? Spec places it in the header row (ml-auto) for visual stability.
3. Sync-wait cadence 5s vs 3s? Chose 5s to align with the existing 4s general poll. 3s would double request volume during the 2.5-min window.
4. Badge variant=success verified to exist in apps/portal-web/src/components/ui/badge.tsx. No fallback needed.
