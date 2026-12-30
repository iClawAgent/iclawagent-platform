# Portal Credential Option Selector — Design

> Review timestamp: 2026-06-23
> Review result: Re-verified 2026-06-23: still an unimplemented proposal; current-state diagnosis remains fully accurate. credential-option-selector.tsx absent; AUTH_MODE_OPTIONS still 3-entry (platform first); settings keeps its own 2-card AUTH_MODES with an unconditional handleSave; both surfaces still use xl:grid-cols-3; use-onboarding initial+provider-switch still set "platform". Only drift is shifted line numbers in cited references and the §5.7.2 claim that SettingsContent is the default export (the default export is now the SettingsPage Suspense wrapper).
> Primary code references: apps/portal-web/src/lib/onboarding.ts:53,193; apps/portal-web/src/components/onboarding/step-llm.tsx:135; apps/portal-web/src/app/(dashboard)/settings/page.tsx:32,116,135,370; apps/portal-web/src/hooks/use-onboarding.ts:122,162,604; apps/portal-web/src/components/onboarding/progress-rail.tsx:71


Status: Proposed (Revision 4)
Owner: portal-web
Date: 2026-05-21

## 1. Context

The portal-web app exposes a credential / LLM auth-mode picker on two surfaces:

- **Onboarding setup wizard** — `apps/portal-web/src/components/onboarding/step-llm.tsx`
- **Post-onboarding settings page** — `apps/portal-web/src/app/(dashboard)/settings/page.tsx`

Today each surface holds its own copy of the option list and its own copy of the card JSX. The two copies have drifted: the setup wizard still offers a third option, **"Platform Token"**, while the settings page already presents only `api_key` and `codex_oauth` (via its local `AUTH_MODES` array at `settings/page.tsx:32-43`).

This drift produces three concrete problems:

1. **Inconsistent UX.** Members see different available auth modes depending on which screen they land on.
2. **Double maintenance.** Any future addition (new auth mode, new copy, accessibility fix, analytics hook) must be made in two places.
3. **Layout artifact.** Both current surfaces use `grid gap-4 xl:grid-cols-3`. With two visible options, that leaves a visually empty third column on `xl:` viewports. The shared component fixes the layout for both surfaces; `/setup` also shrinks from 3 → 2 visible cards when `"platform"` is hidden.

### 1.1 Scope is strictly `apps/portal-web`

The previous revision of this design assumed `"platform"` was a deprecated UI-only value. It is not. `"platform"` is a **live, load-bearing value written by the backend right now**:

| Writer | File:line | When it fires |
| --- | --- | --- |
| Auth signup | `packages/portal-api/src/routes/auth.ts:64` | First-time member row creation. |
| Auth signin (upsert fallback) | `packages/portal-api/src/routes/auth.ts:124` | Sign-in that materialises a missing `member_configs` row. |
| Codex disconnect | `packages/portal-api/src/routes/members.ts:211` | When a member disconnects Codex OAuth, the row is forced back to `"platform"`. |
| Onboarding state read-through | `packages/portal-api/src/services/onboarding-state.ts:291` | Backfills a missing `member_configs` row with `"platform"`. |
| Onboarding completion gating | `packages/portal-api/src/services/onboarding-state.ts:362` | Reads `config.llmAuthMode !== "platform"` as part of the "has started" heuristic. |

`"platform"` is also read downstream by the orchestrator and sidecar:

- `packages/orchestrator/src/services/provision.ts:200` defaults `llmAuthMode` to `"platform"` when computing provisioning inputs.
- `packages/iclaw-openclaw-proxy/src/env.ts` consumes the value for sidecar env wiring.

Separately, the schema default itself is a third historical value:

- `iclawagent-app/supabase/migrations/00001_initial_schema.sql:53` — `llm_auth_mode TEXT NOT NULL DEFAULT 'system'`.

We are not coordinating backend changes in this PR. **The design must work around the backend continuing to write `"platform"` (and the schema default `"system"`) as live values.** The Portal-web work here is intentionally surgical: hide `"platform"` from the rendered option list, unify the two pickers behind one component, fix the 2-option layout on both surfaces, and **prevent the existing settings save path from silently rewriting the stored auth mode**.

## 2. Goals

- Hide the `"platform"` option from the rendered option list on both surfaces. **Do not remove** it from the union of values the UI knows how to display.
- Replace both inline pickers with a single shared component used by setup and settings.
- Have the picker layout distribute cards with equal width regardless of how many options are present (today: 2; mobile: stacked).
- Keep one source of truth for the visible option list inside `apps/portal-web/src/lib/onboarding.ts`.
- Preserve the existing settings-page UX for members whose stored `llm_auth_mode` is `"platform"` or `"system"` — they must not be silently rewritten by a save on an unrelated field (timezone, language).
- Make `/setup` deterministic when the stored auth mode is hidden: because the wizard is the mode-selection surface, legacy stored values hydrate to the visible `api_key` default before the user saves.

## 3. Non-Goals

- Any change to `packages/portal-api`, `packages/orchestrator`, `packages/iclaw-openclaw-proxy`, `packages/shared`, or the Supabase schema.
- Any database migration of existing `"platform"` or `"system"` rows.
- Promotion of the new component into `packages/shared`. There is no cross-package consumer.
- Unifying the picker with `TELEGRAM_MODE_OPTIONS` / `step-telegram.tsx`. See §5.6.
- Redesign of card visuals (icons, copy, eyebrow). Visuals are preserved.

## 4. Current State

### 4.1 Where `"platform"` is read or written in `apps/portal-web`

| File | Lines | Role |
| --- | --- | --- |
| `apps/portal-web/src/lib/onboarding.ts` | 53–70 | `AUTH_MODE_OPTIONS` array; contains the `platform` entry with title "Platform token" and eyebrow "Recommended". The other two entries (`api_key`, `codex_oauth`) have no eyebrow. |
| `apps/portal-web/src/lib/onboarding.ts` | 193–202 | `getAuthModeLabel`. Default branch returns `"Platform token"`. Consumed by progress rail (below). |
| `apps/portal-web/src/hooks/use-onboarding.ts` | 604 | When the user switches provider away from `openai` while `authMode === "codex_oauth"`, the hook currently resets `authMode` to `"platform"`. **This is local component state, not a stored-row write.** Revision 4 changes this — see §5.7. |
| `apps/portal-web/src/components/onboarding/progress-rail.tsx` | 71 | Renders `getAuthModeLabel(authMode)` as the AI-Access step summary. |
| `apps/portal-web/src/components/onboarding/step-llm.tsx` | 135–136 | Inline option-card JSX consuming `AUTH_MODE_OPTIONS` (still uses `grid gap-4 xl:grid-cols-3` and maps `AUTH_MODE_OPTIONS` inline). |
| `apps/portal-web/src/app/(dashboard)/settings/page.tsx` | 116 | `setAuthMode(c.llmAuthMode === "codex_oauth" ? "codex_oauth" : "api_key")` — collapses any non-Codex stored value (including `"platform"` / `"system"`) to `api_key` **for local UI state only**. |
| `apps/portal-web/src/app/(dashboard)/settings/page.tsx` | 131–147 | `handleSave` **unconditionally** sends `llmAuthMode: authMode` (line 136). Combined with the line-116 collapse, a legacy `"platform"` user who saves any unrelated field (timezone, language) silently rewrites the stored row to `"api_key"`. Revision 4 fixes this — see §5.7. |
| `apps/portal-web/src/app/(dashboard)/settings/page.tsx` | 32–43, 370–409 | Local `AUTH_MODES` copy (already 2 cards) and inline option-card JSX (`xl:grid-cols-3` wrapper at line 370). |

> Code refs (verified 2026-06-23): `apps/portal-web/src/hooks/use-onboarding.ts:122` initialises `authMode` to `"platform"`; `apps/portal-web/src/hooks/use-onboarding.ts:162` config-load still does `setAuthMode(nextConfig.llmAuthMode)` unchanged. The proposed shared component `apps/portal-web/src/components/onboarding/credential-option-selector.tsx` does **not** exist on disk yet.

### 4.2 Layout

Both `/setup` and `/settings` currently wrap their auth-mode cards in:

```tsx
<div className="grid gap-4 xl:grid-cols-3">
```

With 3 options this was fine; with 2 it leaves a blank column on `xl:` and above. `/settings` already uses a 2-card local list, but still uses the same 3-column wrapper. The shared component normalises the wrapper for both call sites.

## 5. Design

### 5.1 New shared component

Location: `apps/portal-web/src/components/onboarding/credential-option-selector.tsx`.

Kept inside `portal-web`; no cross-package consumer exists. Promoting to `packages/shared` would violate the "real reuse only" rule.

```ts
type AuthModeOption = {
  value: string;          // intentionally `string` — see §5.4
  title: string;
  description: string;
  eyebrow?: string;
};

type CredentialOptionSelectorProps = {
  options: AuthModeOption[];
  value: string;
  onChange: (next: string) => void;
};
```

Behaviour:

- Renders one card per option with title, description, optional eyebrow if `option.eyebrow` is present, and a selected state.
- Selected state derived from `value === option.value`.
- If `value` does not match any option in `options` (e.g. stored value is `"platform"` or `"system"`), **no card is highlighted**. This is the intended "unselected" UI state for legacy stored values. The component does **not** synthesise an `onChange` to fix it.
- Pure presentational: no data fetching, no mutation, no business logic.
- Uses plain `<button type="button">` elements with `aria-pressed={selected}`. **No `role="radiogroup"` / `role="radio"`.** Radio semantics require arrow-key navigation and roving `tabIndex`, which we are deliberately not implementing in this surgical PR; claiming the roles without the keyboard model would mislead assistive tech.

### 5.2 Layout strategy

The actual case is two options today, with a possible third in the future. We use a simple, statically-classed CSS grid:

```tsx
<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
  {options.map((opt) => {
    const selected = value === opt.value;
    return (
      <button
        key={opt.value}
        type="button"
        aria-pressed={selected}
        onClick={() => onChange(opt.value)}
        className={/* card classes; selected variant when `selected` */}
      >
        {opt.eyebrow ? <span>{opt.eyebrow}</span> : null}
        <span>{opt.title}</span>
        <span>{opt.description}</span>
      </button>
    );
  })}
</div>
```

Notes:

- `grid-cols-1 sm:grid-cols-2` exactly matches the current 2-option case, stacks on mobile, and uses only static class names that Tailwind's JIT can detect.
- If a third option is reintroduced later, we change to `lg:grid-cols-3` at that time. This design intentionally does not pre-bake N-option flex math we don't need.

### 5.3 Helpers and source of truth in `apps/portal-web/src/lib/onboarding.ts`

Changes:

1. **Hide, don't remove, `"platform"` from the rendered list.** Keep the `platform` entry definition out of the new `AUTH_MODE_OPTIONS_VISIBLE` array. Define:

   ```ts
   // All values the UI knows how to label. `"platform"` stays known to
   // `getAuthModeLabel` so labels render for legacy stored rows even
   // though we no longer offer it as a selectable option. `"system"`
   // (schema default) intentionally falls through to the default branch.
   export const AUTH_MODE_OPTIONS_VISIBLE = [
     {
       value: "api_key",
       title: "API Key (BYOK)",
       description: "Use your own provider key and keep the rest of the flow guided.",
     },
     {
       value: "codex_oauth",
       title: "OpenAI Codex OAuth",
       description: "Connect your OpenAI account after the workspace is ready enough.",
     },
   ] as const;
   ```

   The old `AUTH_MODE_OPTIONS` export is renamed `AUTH_MODE_OPTIONS_VISIBLE` to make the "selectable subset" intent obvious at call sites. If renaming the export causes too much churn, an acceptable alternative is to keep the name `AUTH_MODE_OPTIONS` and simply drop the `platform` entry — the doc treats the rename as nice-to-have, not required.

   **No local `AuthMode` discriminated-union alias.** Earlier revisions defined `type AuthMode = "platform" | "api_key" | "codex_oauth"` in this file. Revision 3 drops the alias entirely: it has no consumer, `packages/shared` keeps `llmAuthMode` as `string`, and our helpers (`pickerValueForStoredAuthMode`, `getAuthModeLabel`) take `string` parameters. Keeping a parallel local union would be dead weight and a drift hazard against the canonical `string` boundary.

2. **`getAuthModeLabel` default branch stays as `"Platform token"`.** Do **not** change it to `"Not configured"`. Reasoning: the progress rail (`components/onboarding/progress-rail.tsx:71`) reads this label for every healthy new member while their stored value is still `"platform"`. Flipping the default to "Not configured" would regress the steady-state label for the bulk of currently-onboarded users, even though the backend considers them fine. Conservative choice: leave the legacy label intact.

   Concretely the function stays:

   ```ts
   export function getAuthModeLabel(authMode: string): string {
     switch (authMode) {
       case "api_key":      return "API Key (BYOK)";
       case "codex_oauth":  return "OpenAI Codex OAuth";
       default:             return "Platform token";   // covers "platform", "system", and any unknown legacy value
     }
   }
   ```

   The function intentionally uses a `switch` with a default branch, **not** an `AUTH_MODE_OPTIONS_VISIBLE.find(...)` lookup, so removing `"platform"` from the visible array does not break the legacy label. This is a load-bearing contract — pinned by a regression test in §6.

3. **No broad `normaliseAuthMode` helper.** The previous revision proposed one that would always coerce `"platform"`/`"system"`/unknown to `"api_key"`. We reject that because settings must preserve legacy stored values until the user actively picks a visible mode. Instead, factor out the visible-value check into a named helper so each call site can choose the correct fallback:

   ```ts
   // Maps a stored llm_auth_mode to a UI-selectable value for the picker.
   // Returns `null` when the stored value is not currently offered (e.g. "platform", "system"),
   // signalling "no card highlighted" for settings. Callers choose the fallback:
   // setup uses "api_key"; settings preserves the stored value until user interaction.
   export function pickerValueForStoredAuthMode(stored: string | null | undefined): "api_key" | "codex_oauth" | null {
     if (stored === "codex_oauth") return "codex_oauth";
     if (stored === "api_key")     return "api_key";
     return null;
   }
   ```

   `/setup` uses this helper as `pickerValueForStoredAuthMode(stored) ?? "api_key"` because the wizard is asking the user to choose a currently supported mode. `/settings` uses it as `pickerValueForStoredAuthMode(stored) ?? stored` so legacy rows render as an unselected picker and are not written back accidentally.

### 5.4 No `AuthMode` type in shared

`packages/shared/src/types.ts` defines `llmAuthMode` as `string` end-to-end (`packages/shared/src/types.ts:701` optional, `:715` required). We do **not** add a discriminated union to `packages/shared` (scope rule). The portal-web side also keeps `string` boundaries throughout — see §5.3 item 1 for the removal of the previously-proposed local `AuthMode` alias.

Note: `"codex_oauth"` is the canonical value in code (`apps/portal-web/src/app/(dashboard)/settings/page.tsx:116`, `apps/portal-web/src/hooks/use-onboarding.ts:604`, `packages/orchestrator/src/services/provision.ts:200`). Earlier internal notes that said `"oauth"` were wrong.

### 5.5 Eyebrow ("Recommended") handling

Today only the `platform` entry carries `eyebrow: "Recommended"`. Once `platform` is hidden, no remaining visible option has an eyebrow. Therefore:

- **Drop the previously-proposed `showEyebrow` prop.** With no remaining option carrying an eyebrow, the prop has nothing to toggle and would be dead weight.
- The component still renders `option.eyebrow` if present, so a future "Recommended" can be reintroduced by editing one array entry.

**Product question for the user to confirm before merge:** Do we want to label `api_key` or `codex_oauth` as "Recommended" now? Default assumption in this design: **no** — neither carries an eyebrow until product explicitly decides. This is called out as an Open Question (§9) rather than silently chosen.

### 5.6 `TELEGRAM_MODE_OPTIONS` twin (acknowledged, out of scope)

`apps/portal-web/src/lib/onboarding.ts` also defines `TELEGRAM_MODE_OPTIONS`, rendered as a near-identical option-card picker by `apps/portal-web/src/components/onboarding/step-telegram.tsx`. The shapes are similar enough that a single `CredentialOptionSelector` could in principle serve both.

We deliberately do **not** unify them in this PR — the goal is surgical, and the Telegram picker has its own coupling (bot type, deep link side effects) that would balloon the diff. The new `CredentialOptionSelector` is a natural home if a future PR unifies them; nothing in this design blocks that.

### 5.7 Call-site changes

#### 5.7.1 `apps/portal-web/src/components/onboarding/step-llm.tsx`

- Replace inline option-card JSX with `<CredentialOptionSelector options={AUTH_MODE_OPTIONS_VISIBLE} value={authMode} onChange={handleAuthModeChange} />`.
- Wrapper class drops `xl:grid-cols-3` (now lives inside the component).

#### 5.7.2 `apps/portal-web/src/app/(dashboard)/settings/page.tsx` — save-path dirty guard (P0 fix)

This is the load-bearing behavioural change in Revision 4. The current `handleSave` (lines 131–147) unconditionally sends `llmAuthMode: authMode`, and the line-116 initialiser collapses any stored `"platform"` / `"system"` to local `"api_key"`. The net effect today: a legacy member saving any unrelated field (timezone, language) silently rewrites the backend mode to `"api_key"`. Revision 4 designs this away rather than treating it as a residual risk.

Required changes:

1. **Add an `authModeDirty` boolean state** in the settings page component (the function is `SettingsContent`, which is rendered inside the default-exported `SettingsPage` Suspense wrapper in `settings/page.tsx`). Initial value: `false`. Declared alongside the existing `authMode` state.

2. **Set `authModeDirty` to `true` from the `CredentialOptionSelector.onChange` handler, and nowhere else.** Wrap `setAuthMode` in a small inline handler:

   ```tsx
   <CredentialOptionSelector
     options={AUTH_MODE_OPTIONS_VISIBLE}
     value={authMode}
     onChange={(next) => {
       setAuthMode(next);
       setAuthModeDirty(true);
     }}
   />
   ```

   The line-116 initial load must **not** flip the dirty flag — it is hydration, not user interaction. For settings specifically, preserve legacy stored values so the selector can render with no highlighted card:

   ```ts
   setAuthMode(pickerValueForStoredAuthMode(c.llmAuthMode) ?? c.llmAuthMode);
   ```

3. **Gate the `llmAuthMode` field in the save body on `authModeDirty`:**

   ```ts
   const updated = await api.members.updateConfig({
     ...(authModeDirty ? { llmAuthMode: authMode } : {}),
     ...(authMode === "api_key" && apiKey ? { llmApiKey: apiKey } : {}),
     timezone,
     preferredLanguage: language,
   });
   ```

4. **Confirm the API client / PATCH shape accepts a partial body without `llmAuthMode`.** The existing `api.members.updateConfig` is a partial-update endpoint (it already accepts the conditional `llmApiKey` field the same way), so omitting `llmAuthMode` is the natural shape and requires no wrapper. If implementation discovers the backend rejects a body without `llmAuthMode`, the trivial workaround is to send the original stored value back unchanged (read from `config.llmAuthMode`), with a code comment marking it as a temporary measure until the backend default flips:

   ```ts
   // TEMP: backend requires llmAuthMode in body; pass through the
   // currently-stored value when the user hasn't touched the picker.
   // Remove once backend defaults migrate off "platform".
   llmAuthMode: authModeDirty ? authMode : (config?.llmAuthMode ?? authMode),
   ```

   Note this fallback still avoids the silent rewrite because it sends the original stored value back, not the local UI-collapsed `"api_key"`.

5. **Lifecycle: clear `authModeDirty` after a successful save.** This mirrors the existing implicit dirty-tracking for `apiKey` (the page calls `setApiKey("")` after success). Add `setAuthModeDirty(false)` in the success branch of `handleSave`.

6. **Other settings-page edits:**
   - Delete the local `AUTH_MODES` array (lines 32–43).
   - Import `AUTH_MODE_OPTIONS_VISIBLE` and `pickerValueForStoredAuthMode` from `lib/onboarding.ts`.
   - Replace the line-116 ternary with `setAuthMode(pickerValueForStoredAuthMode(c.llmAuthMode) ?? c.llmAuthMode)`.
   - Replace inline card JSX (lines 370–409) with `<CredentialOptionSelector ... />`.

7. **Inline note for legacy stored values (P1 fix).** When the stored value is not currently offered, the picker shows no highlighted card. Render a single-line inline note above the picker:

   ```tsx
   {config && pickerValueForStoredAuthMode(config.llmAuthMode) === null ? (
     <p className="text-sm text-muted-foreground">
       Currently using the platform-managed token. Pick a card to switch modes.
     </p>
   ) : null}
   ```

   Wording is committed to here; mark for i18n review if the settings page is i18n-wired. The Save button stays enabled regardless (timezone / language are independently editable); the `authModeDirty` guard ensures the stored mode is not disturbed.

8. **Codex OAuth disconnect must refresh or reconcile config state.** The backend disconnect endpoint currently resets the stored row to `"platform"`. After `api.codexOAuth.disconnect()` succeeds, the settings page must not leave the UI showing `api_key` while `config.llmAuthMode` is effectively `"platform"`. Use one of these two equivalent approaches:

   ```ts
   const fresh = await api.members.config();
   setConfig(fresh);
   setAuthMode(pickerValueForStoredAuthMode(fresh.llmAuthMode) ?? fresh.llmAuthMode);
   setAuthModeDirty(false);
   ```

   or, if avoiding an extra request, update local config consistently:

   ```ts
   setConfig((prev) =>
     prev
       ? { ...prev, llmAuthMode: "platform", codexOAuthStatus: "disconnected" }
       : prev,
   );
   setAuthMode("platform");
   setAuthModeDirty(false);
   ```

   The refresh approach is preferred because it also reflects any backend-side token/status changes.

#### 5.7.3 Onboarding save path (`use-onboarding.ts`)

The onboarding wizard is the legitimate "user picks their mode" surface — the entire LLM step exists to capture this choice. Therefore the wizard's save / completion path **always writes `llmAuthMode`**; this is by design and is not subject to the dirty-guard pattern.

Because `"platform"` is now hidden, setup must never hydrate the picker to a hidden legacy value. Required changes in `use-onboarding.ts`:

1. Initialise `authMode` to `"api_key"` instead of `"platform"`.
2. When config loads, replace `setAuthMode(nextConfig.llmAuthMode)` with:

   ```ts
   setAuthMode(pickerValueForStoredAuthMode(nextConfig.llmAuthMode) ?? "api_key");
   ```

3. Keep the existing save path writing `llmAuthMode: authMode`.

Result: a new or legacy member whose backend row is still `"platform"` / `"system"` sees the `api_key` card selected on `/setup`, must satisfy the existing BYOK validation before continuing, and saves a visible supported mode only after interacting with the wizard flow. This is intentionally different from `/settings`, where legacy stored values are preserved until the user explicitly picks a card.

Implementation note for testability: put the setup fallback in a tiny pure helper in `apps/portal-web/src/lib/onboarding.ts`, for example:

```ts
export function setupAuthModeForStoredAuthMode(stored: string | null | undefined): "api_key" | "codex_oauth" {
  return pickerValueForStoredAuthMode(stored) ?? "api_key";
}
```

Use that helper from `use-onboarding.ts` instead of repeating the fallback inline.

#### 5.7.4 `use-onboarding.ts:604` neutral fallback (P1 fix)

Current line 604:

```ts
if (nextProvider !== "openai" && authMode === "codex_oauth") {
  setAuthMode("platform");
  ...
}
```

This sets local React state inside `handleProviderChange`; it does not write to the server until the user later submits the step. Two consequences in scope:

1. With Revision 2's hidden `"platform"` option, a new member who flips provider away from `openai` in the wizard would see the picker go blank (no card selected) mid-flow. That is a worse UX than the unselected-on-/settings case because the wizard is explicitly asking the user to choose now.
2. The rationale Revision 2 used to leave the line alone ("flipping it would silently rewrite member state") does not apply here: this is **local component state**, not a stored-row write.

**Change line 604 from `setAuthMode("platform")` to `setAuthMode("api_key")`.** Rationale:
- `"api_key"` is a valid visible option, so the picker shows a sensible default card highlighted.
- The wizard always writes `llmAuthMode` on completion (§5.7.3), so the user still has a chance to change it.
- Matches the setup hydration fallback (`pickerValueForStoredAuthMode(...) ?? "api_key"`), keeping the wizard on a visible neutral default.

Implementation note for testability: if this provider-switch rule is not directly covered by a hook test, extract it to a pure helper in `apps/portal-web/src/lib/onboarding.ts`, for example:

```ts
export function authModeForProviderChange(args: {
  currentAuthMode: string;
  nextProvider: string;
}): string {
  return args.nextProvider !== "openai" && args.currentAuthMode === "codex_oauth"
    ? "api_key"
    : args.currentAuthMode;
}
```

`handleProviderChange` can then call the helper and apply the existing side effects only when the helper changes the mode.

This resolves Revision 2's Open Question Q3, which is removed from §9 below.

### 5.8 Legacy data handling (`"platform"` and `"system"`)

Resulting behaviour for the three relevant stored values:

| Stored `llm_auth_mode` | Picker UI on `/settings` | Inline note above picker | Picker UI on `/setup` | Settings save behaviour |
| --- | --- | --- | --- | --- |
| `"api_key"` | `api_key` card highlighted | Not rendered | `api_key` card highlighted | Sends `llmAuthMode` only if user re-picks. |
| `"codex_oauth"` | `codex_oauth` card highlighted | Not rendered | `codex_oauth` card highlighted | Sends `llmAuthMode` only if user re-picks. |
| `"platform"` (live backend default) | No card highlighted | Rendered: "Currently using the platform-managed token. Pick a card to switch modes." | `api_key` card highlighted by setup hydration fallback | Does not send `llmAuthMode` unless user picks; stored row untouched on timezone/language save. |
| `"system"` (schema default; rare) | No card highlighted | Rendered (same string) | `api_key` card highlighted by setup hydration fallback | Same as above. |

No DB migration. No backend read-time rewrite. No save-time silent rewrite in settings. `/settings` shows a neutral "no card selected" state with an explanatory note for legacy values, but their stored row, label, and downstream provisioning behaviour are untouched until they actively choose. `/setup` is intentionally stricter: hidden legacy values are mapped to `api_key` before save because setup is the supported-mode selection flow.

## 6. Test Plan

The current workspace Vitest config discovers `.test.ts` files, not `.test.tsx`, and `portal-web` does not currently declare a package-local `test` script or React DOM test dependencies. Therefore Revision 4 uses runnable unit tests by default and treats DOM component/page tests as optional if the test harness is added in the same PR.

Optional DOM test harness, only if component/page tests are implemented in this PR:

- Add the required React test dependencies (`@testing-library/react`, `@testing-library/user-event`, and a DOM environment such as `jsdom`) to the workspace dev dependencies.
- Update root Vitest discovery to include `.test.tsx`, or name DOM tests in a way the config discovers.
- Add a file-level DOM environment annotation (for example `// @vitest-environment jsdom`) to React DOM tests so backend tests do not inherit a browser environment.

If that harness is added, create `apps/portal-web/src/components/onboarding/__tests__/credential-option-selector.test.tsx`:

| Case | Expected |
| --- | --- |
| Renders one card per option | DOM contains N buttons |
| Card with `value === props.value` carries `aria-pressed="true"` | Pass |
| Card with `value !== props.value` carries `aria-pressed="false"` | Pass |
| Click on an option calls `onChange(option.value)` exactly once | Pass |
| `props.value === "platform"` with `AUTH_MODE_OPTIONS_VISIBLE` | No card has `aria-pressed="true"` |
| Option with no `eyebrow` does not render the eyebrow node | Pass |

New file: `apps/portal-web/src/lib/__tests__/onboarding-auth-mode.test.ts`

| Case | Expected |
| --- | --- |
| `pickerValueForStoredAuthMode("api_key")` | `"api_key"` |
| `pickerValueForStoredAuthMode("codex_oauth")` | `"codex_oauth"` |
| `pickerValueForStoredAuthMode("platform")` | `null` |
| `pickerValueForStoredAuthMode("system")` | `null` |
| `pickerValueForStoredAuthMode(undefined)` | `null` |
| `getAuthModeLabel("platform")` | `"Platform token"` (regression guard pinning §5.3 item 2 contract) |
| `getAuthModeLabel("system")` | `"Platform token"` |
| `getAuthModeLabel("codex_oauth")` | `"OpenAI Codex OAuth"` |
| `AUTH_MODE_OPTIONS_VISIBLE.length` | `2` |
| `AUTH_MODE_OPTIONS_VISIBLE.find(o => o.value === "platform")` | `undefined` |
| `setupAuthModeForStoredAuthMode("platform")` | `"api_key"` |
| `setupAuthModeForStoredAuthMode("system")` | `"api_key"` |
| `setupAuthModeForStoredAuthMode("codex_oauth")` | `"codex_oauth"` |
| Settings hydration helper usage for `"platform"` | Fallback preserves `"platform"` |
| `authModeForProviderChange({ currentAuthMode: "codex_oauth", nextProvider: "anthropic" })` | `"api_key"` |
| `authModeForProviderChange({ currentAuthMode: "api_key", nextProvider: "anthropic" })` | `"api_key"` |
| `authModeForProviderChange({ currentAuthMode: "codex_oauth", nextProvider: "openai" })` | `"codex_oauth"` |

New file: `apps/portal-web/src/lib/__tests__/settings-config-update.test.ts`

To avoid adding DOM test infrastructure solely for the settings page, factor the settings payload construction into a tiny portal-web helper, for example `apps/portal-web/src/lib/settings-config-update.ts`. Keep it pure and package-local.

| Case | Expected |
| --- | --- |
| `authModeDirty: false`, stored UI state `"platform"`, timezone/language changed | Payload does **not** include `llmAuthMode` |
| `authModeDirty: true`, user selected `"api_key"` | Payload includes `llmAuthMode: "api_key"` |
| `authMode === "api_key"` and `apiKey` is non-empty | Payload includes `llmApiKey` |
| `authMode === "platform"` and `apiKey` is non-empty | Payload does not include `llmApiKey` |

Default runnable path: cover setup/provider auth-mode fallbacks through pure helpers in `apps/portal-web/src/lib/__tests__/onboarding-auth-mode.test.ts`. Do **not** add `apps/portal-web/src/hooks/__tests__/use-onboarding.test.ts` unless the implementation also adds the hook/DOM test harness needed to run it.

| Case | Expected |
| --- | --- |
| Initial `authMode === "codex_oauth"`, then `handleProviderChange("anthropic")` | Resulting local `authMode` is `"api_key"` (regression guard pinning §5.7.4) |
| Config loads with `llmAuthMode: "platform"` in setup | Local setup `authMode` becomes `"api_key"` |
| Config loads with `llmAuthMode: "system"` in setup | Local setup `authMode` becomes `"api_key"` |

Settings save round-trip regression. If DOM test infrastructure is added, also add or extend `apps/portal-web/src/app/(dashboard)/settings/__tests__/settings.test.tsx`:

| Case | Expected |
| --- | --- |
| `api.members.config()` returns `llmAuthMode: "platform"`, user changes only timezone, hits Save | Outbound `updateConfig` payload does **not** include `llmAuthMode` (P0 guard works) |
| `api.members.config()` returns `llmAuthMode: "platform"`, user clicks the `api_key` card then Save | Outbound payload includes `llmAuthMode: "api_key"` |
| `api.members.config()` returns `llmAuthMode: "platform"` | Inline note "Currently using the platform-managed token. Pick a card to switch modes." renders above the picker |
| `api.members.config()` returns `llmAuthMode: "api_key"` | Inline note is **not** rendered |
| After successful save with picker change, then a second Save with no further interaction | Second payload does **not** include `llmAuthMode` (dirty flag cleared on success) |
| User disconnects Codex OAuth | UI refreshes/reconciles to stored `"platform"` with no highlighted card and dirty flag cleared |

Existing tests expected to remain green:

- `apps/portal-web/src/lib/__tests__/onboarding-codex-phase.test.ts`
- Any backend `portal-api` test fixtures that store `llmAuthMode: "platform"` (unchanged here; backend is out of scope).

Manual verification:

- `/setup` LLM step renders exactly two cards (50/50 on `sm:` and above, stacked on mobile); `/settings` renders the same component.
- A member whose stored `llm_auth_mode` is `"platform"` lands on `/settings`: no card is highlighted, the inline note is shown, and clicking Save after changing only timezone does **not** rewrite the stored value.
- A member whose stored `llm_auth_mode` is `"platform"` lands on `/setup`: the `api_key` card is selected and the existing API-key validation applies before save.
- A member with stored `"codex_oauth"` lands on `/settings`: the Codex card is highlighted, the inline note is not shown.
- After disconnecting Codex OAuth from `/settings`, the UI reflects the backend's `"platform"` state instead of showing `api_key` as selected.

## 7. Verification Commands

```bash
cd iclawagent-app
pnpm typecheck
pnpm test
```

Or, to target only the new/extended test files directly:

```bash
cd iclawagent-app
pnpm vitest run apps/portal-web/src/lib/__tests__/onboarding-auth-mode.test.ts
pnpm vitest run apps/portal-web/src/lib/__tests__/settings-config-update.test.ts
```

If the optional DOM harness is added, also run the `.test.tsx` component/page tests directly:

```bash
cd iclawagent-app
pnpm vitest run apps/portal-web/src/components/onboarding/__tests__/credential-option-selector.test.tsx
pnpm vitest run apps/portal-web/src/app/\(dashboard\)/settings/__tests__/settings.test.tsx
```

`pnpm lint` is intentionally omitted: the workspace-level `lint` script is unavailable in this repo (`ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT`). `typecheck` covers static checks.

## 8. Risks

| Risk | Mitigation |
| --- | --- |
| Members in `"platform"` confused by "no card selected" on `/settings`. | Inline note ("Currently using the platform-managed token. Pick a card to switch modes.") explains the state. The legacy label helper still maps raw `"platform"` / `"system"` values to "Platform token" anywhere those raw values are displayed. |
| `/setup` maps hidden legacy values to `api_key`, which may require a member to enter an API key before continuing. | This is intentional because setup is the supported-mode selection flow after hiding `platform`; the existing BYOK validation prevents saving an unusable `api_key` choice without a key. |
| A future refactor removes the legacy `"Platform token"` default in `getAuthModeLabel`, regressing the progress rail. | Regression test in §6 pins this branch; §5.3 item 2 documents the intentional switch-with-default contract. |
| Setup and settings drift again. | Single shared component plus a single `AUTH_MODE_OPTIONS_VISIBLE` array make drift mechanically unlikely. |
| Accessibility expectations on the new component. | `aria-pressed` on plain buttons is honest about the current keyboard model. If product later wants true radio semantics, follow up with arrow-key navigation and roving `tabIndex`. |

(Revision 2's "Silent rewrite on save" risk row is removed — that scenario is now designed against in §5.7.2, not a residual risk.)

## 9. Open Questions

1. **Eyebrow / "Recommended" placement.** After hiding `"platform"`, no visible option carries an eyebrow. Should `api_key` or `codex_oauth` be marked "Recommended"? Default assumption in this design: **no**. Needs product confirmation before merge.
2. **Export rename.** `AUTH_MODE_OPTIONS` → `AUTH_MODE_OPTIONS_VISIBLE` is recommended for clarity but optional. Acceptable to keep the original name if the rename causes excessive call-site churn outside the two known consumers.
3. **Inline-note copy & i18n.** Committed wording is "Currently using the platform-managed token. Pick a card to switch modes." If the settings page is wired into the project's i18n system, route this string through the appropriate dictionary key before merge. Product / copywriting may tune wording.

(Revision 2's Q3 — `use-onboarding.ts:604` fallback — is resolved in §5.7.4 and removed from this list.)

## 10. Out-of-Scope Follow-ups

- Flip backend defaults from `"platform"` to `"api_key"` in `packages/portal-api/src/routes/auth.ts:64,124`, `packages/portal-api/src/routes/members.ts:211`, `packages/portal-api/src/services/onboarding-state.ts:291`. Once that lands, the temporary "send stored value back unchanged" workaround described in §5.7.2 step 4 can be removed, and the inline note in §5.7.2 step 7 can be retired.
- Reconcile the schema default in `iclawagent-app/supabase/migrations/00001_initial_schema.sql:53` (`'system'`) with the runtime default.
- Update `packages/orchestrator/src/services/provision.ts:200` fallback and `packages/iclaw-openclaw-proxy/src/env.ts` once the backend default flips.
- Unify `TELEGRAM_MODE_OPTIONS` rendering on top of `CredentialOptionSelector` (§5.6).

## 11. Rollout

Standard PR. No feature flag, no migration. UI-only change inside `apps/portal-web`.
