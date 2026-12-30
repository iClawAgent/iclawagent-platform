# Portal-Web — Google (gog) Skill Setup Guide

> Review timestamp: 2026-06-23
> Review result: Implemented at UI/API/runtime level. Guide shipped as a full-width collapsible <details> accordion card stacked below the status card (NOT the 2-col grid sidebar the body still describes), with per-step deep-link buttons already added (a Beyond-v1 item). Dialog pointers are in place. Portal API -> Orchestrator -> Sidecar gog flow unchanged. Stale: the cited portal-api test path packages/portal-api/src/routes/__tests__/skills-gog.test.ts does not exist (coverage is in packages/portal-api/src/__tests__/skills.test.ts); package-local portal-web lint command is still N/A.
> Primary code references: apps/portal-web/src/app/(dashboard)/google/page.tsx:141; apps/portal-web/src/components/skills/gog-setup-guide.tsx; apps/portal-web/src/components/skills/gog-setup-dialog.tsx:169; packages/portal-api/src/routes/skills-gog.ts; packages/portal-api/src/__tests__/skills.test.ts; packages/orchestrator/src/__tests__/instances-gog-skill.test.ts; packages/iclaw-openclaw-proxy/src/__tests__/gog-skill.test.ts


## Context

Members can already connect Google services to the gog skill from `/dashboard/google` via `GogSetupDialog`. The dialog asks them to paste an **OAuth client JSON** and later a **redirect URL** captured from the browser, but the only in-app helper text today is one line:

> "Paste the contents of your Google Cloud Desktop OAuth client JSON file."
> — `gog-setup-dialog.tsx:168`

There is no in-product walkthrough for how to actually obtain that JSON from Google Cloud Console, and the existing standalone docs (`docs/agent-handoffs/gog-skill-system-development.md`, `iclawagent-spec/legal/oauth-compliance-plan.md` (not included in this public snapshot)) are engineering/legal-facing, not member-facing. INC-2026-04-30 already showed members hitting setup confusion. This plan adds a member-facing, non-technical, click-by-click guide rendered as a sidebar card on the existing Google page, mirroring the X/Twitter "Find Cookie Values" pattern.

Scope is **Testing-mode only** (member self-builds OAuth app per `oauth-compliance-plan.md` (not included in this public snapshot) Fallback B, with the 7-day refresh-token caveat called out). Production verification is out of scope until central verification ships.

---

## Files To Modify

| File | Change |
|---|---|
| `iclawagent-app/apps/portal-web/src/app/(dashboard)/google/page.tsx` | **As shipped:** the guide is rendered as a standalone full-width `<GogSetupGuide />` card stacked after the status card (`google/page.tsx:141`) — there is **no** 2-col grid wrapper or sidebar. (Original plan called for a 2-col grid mirroring `x-twitter/page.tsx:115`; that layout was not adopted.) |
| `iclawagent-app/apps/portal-web/src/components/skills/gog-setup-guide.tsx` *(new)* | Pure-presentational component holding the numbered `<ol>` content + amber warning box. **As shipped:** the whole card is collapsible via a native `<details>`/`<summary>` disclosure with a "Show setup guide" toggle (`gog-setup-guide.tsx:148-166`). Co-located with the dialog so it stays close to the form it documents. |
| `iclawagent-app/apps/portal-web/src/components/skills/gog-setup-dialog.tsx` | Tiny additive change: append a setup-guide pointer after the existing helper `<p>` for the OAuth JSON textarea (`gog-setup-dialog.tsx:169`), and a similar pointer in the `pending_oauth` section about the redirect URL (`gog-setup-dialog.tsx:192`). No structural change. |

No backend, shared-types, orchestrator, or sidecar changes — credential schemas, validation, and the `Portal API → Orchestrator → Sidecar` flow already exist in `packages/portal-api/src/routes/skills-gog.ts` (still imports the orchestrator-client at `skills-gog.ts:14`) and are correct.

---

## Reuse Existing Code & Patterns

- **Layout:** `apps/portal-web/src/app/(dashboard)/x-twitter/page.tsx:115` — exact `grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)]` was the intended template. **As shipped this grid was not adopted**; the gog guide renders as a standalone full-width card instead (see `apps/portal-web/src/app/(dashboard)/google/page.tsx:141`). x-twitter still uses the 2-col grid (line 115), ol styling (line 188), and amber box (line 200).
- **Step list styling:** `x-twitter/page.tsx:188` — `<ol className="space-y-3 text-sm leading-6 text-muted-foreground">` with manually numbered `<li>1. …</li>` items.
- **Warning box styling:** `x-twitter/page.tsx:200` — amber bordered `<div>` for the "session-expiry" caveat. Reuse for the 7-day Testing-mode token caveat.
- **UI primitives:** `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` from `@/components/ui/card`; no new libraries needed. **As shipped:** the card is made collapsible with a native `<details>`/`<summary>` disclosure (`gog-setup-guide.tsx:148-166`) — the plan's original "no Accordion" decision was not followed; a native disclosure (not a design-system Accordion component) was used instead.
- **Service list:** `ALL_SERVICES` still exists at `gog-setup-dialog.tsx:19`, but **as shipped** the guide does **not** import it — the Google API list (Gmail, Calendar, Drive, People/Contacts, Docs, Sheets) is hardcoded inline in step 2's prose (`gog-setup-guide.tsx`). This is the duplicate-const fallback the plan allowed; the two lists can drift, so keep them in sync manually.
- **i18n:** None today; hardcode English strings, matching the rest of `apps/portal-web`.

---

## Guide Content (Member-Facing, Non-Technical)

The sidebar card renders this exact structure. Title: **"How to get your Google credentials"**. Description: **"A one-time setup in Google Cloud Console. Takes about 10 minutes."**

### Section A — Before you start

- Plain-text bullet list, 3 items:
  - "You'll need a Google account you own."
  - "Have the email you typed into the form ready — it must match the Google account you'll authorize."
  - "Open Google Cloud Console in a new tab: console.cloud.google.com (link)."

### Section B — Numbered steps (`<ol>`, exactly the X/Twitter pattern)

1. **Create a project.** In Google Cloud Console, click the project dropdown at the top of the page → **New Project** → name it anything (e.g., "iClawAgent personal") → **Create**. Wait for the notification, then make sure the new project is selected in the dropdown.
2. **Turn on the Google services you picked.** Go to **APIs & Services → Library**. Search and click **Enable** for each service you selected in the form: Gmail API, Google Calendar API, Google Drive API, Google People API (Contacts), Google Docs API, Google Sheets API. Skip the ones you didn't pick.
3. **Configure the OAuth app branding.** Go to **Google Auth platform → Branding**. (If you see "Google Auth platform not configured yet", click **Get Started**.) Fill in App name (anything), User support email (your email), Developer contact email (your email). Click through the remaining steps — no changes needed for Scopes. Click **Create**.
4. **Add yourself as a Test user.** Go to **Google Auth platform → Audience → Test users → Add users**. Enter the same email you put in the form. Click **Save**.
5. **Create a Desktop OAuth client.** Go to **Google Auth platform → Clients → Create Client**. Application type: **Desktop app**. Name: anything. Click **Create**.
6. **Download the JSON.** A dialog appears with your client ID. Click **Download JSON** (or the download icon next to the credential in the list). The file is named like `client_secret_XXXX.json`.
7. **Paste it into the form.** Open the downloaded file in any text editor → select all → copy → paste into the **OAuth client JSON** textarea in this page's dialog. It should start with `{"installed": {`. Click **Set up**.
8. **Authorize in your browser.** A Google sign-in link appears. Open it, choose your Google account, click **Continue** past the "Google hasn't verified this app" warning (this is expected because it's your own private app), and grant the permissions.
9. **Copy the redirect URL back.** After consent, your browser will redirect to a local address — it may say "This site can't be reached" or show a blank page depending on your OS. Copy the **entire URL from your browser's address bar** (it starts with `http://127.0.0.1:…/?state=…&code=…`) and paste it into **Redirect URL** in the dialog. Click **Complete authorization**.

### Section C — Amber warning box

> **Heads up:** while your OAuth app is in **Testing** mode, Google expires the connection every 7 days, so you may need to redo step 8 once a week. This is a Google policy for unverified apps.

### Section D — Tiny troubleshooting list (3 items, plain bullets)

- *"Access blocked: …app has not completed the Google verification process"* → re-check step 4; the email under **Test users** must match the email you put in the form.
- *"redirect_uri_mismatch"* → you created a **Web** application instead of a **Desktop** one. Go back to step 5.
- *"This app isn't verified"* → expected for your private app. Click **Advanced → Go to \<app name\> (unsafe)**. It's safe because it's your own app.

---

## Dialog Touch-Ups (Surgical)

In `gog-setup-dialog.tsx`:

- **As shipped** (`gog-setup-dialog.tsx:169`): the OAuth JSON helper pointer reads *"Don't have this file yet? Follow the setup guide on this page."* — same `text-xs text-slate-500` styling, no link (the guide is on the same page).
- **As shipped** (`gog-setup-dialog.tsx:192`): the `pending_oauth` redirect-URL pointer reads *"Expand the setup guide on this page and follow Step 9 to find the redirect URL."* (slightly reworded vs the plan's draft).

No new state, no new props. Three lines of JSX total.

---

## Verification

End-to-end, run from `iclawagent-app/`:

```bash
pnpm --filter @iclawagent/portal-web dev   # http://localhost:3000/dashboard/google
pnpm --filter @iclawagent/portal-web typecheck
# No package-local lint script exists for portal-web in the current workspace.
```

Manual checks on the running page:

1. `/dashboard/google` renders the **status card, then a standalone full-width guide card** below it (no 2-col grid, as shipped). The guide card title reads "How to get your Google credentials" and is collapsed by default behind a "Show setup guide" toggle.
2. Expand the guide; numbered steps 1–9 render in order (each with its per-step deep-link button where applicable), with the amber warning box below.
3. Click **Connect Google** → dialog opens. Below the OAuth JSON textarea label, the new "Don't have this file yet? …" pointer is visible.
4. With the dev server still running, paste a real Desktop OAuth JSON and an account email, click **Set up** → state moves to `pending_oauth` → the new "Expand the setup guide on this page and follow Step 9…" pointer is visible above the redirect URL field.
5. Walk a non-technical teammate through steps 1–9 cold; they should reach `connected` without external help. (This is the actual success criterion — the rest is mechanical.)

No new tests required: the changes are presentational. The existing route logic (`use-gog-setup.ts`, `skills-gog.ts`) is untouched, and its current unit tests continue to cover the contract. **Note:** the previously cited path `packages/portal-api/src/routes/__tests__/skills-gog.test.ts` does **not** exist. The portal-api gog route contract is covered in `packages/portal-api/src/__tests__/skills.test.ts` (41 gog references), with further coverage in `packages/orchestrator/src/__tests__/instances-gog-skill.test.ts` and `packages/iclaw-openclaw-proxy/src/__tests__/gog-skill.test.ts`. The `Portal API → Orchestrator → Sidecar` flow is intact — `packages/portal-api/src/routes/skills-gog.ts:14` still imports the orchestrator-client.

---

## Recommendations Beyond v1

These are **deferred**, listed so we don't lose them:

1. ~~**Add an "Open Google Cloud Console" button** that deep-links to `https://console.cloud.google.com/apis/credentials?project=…`~~ — **partially delivered, not deferred.** The shipped guide already includes per-step external deep-link buttons (Open project creation, Open API Library, Open Branding page, Open Audience page, Open Clients page) via `STEPS[].link`, rendered at `gog-setup-guide.tsx:217-227`. Remaining idea: a project-scoped deep-link once we know the member's project id.
2. **Centrally-verified iClawAgent OAuth app** (per `oauth-compliance-plan.md` (not included in this public snapshot)) — eliminates the entire member-side guide. When that ships, this sidebar card becomes a fallback shown only to power users who opt for "Bring your own Google project". Track as a follow-up.
3. **Screenshots** — only worth adding once the guide stops changing. Hold for at least one release of member feedback.
4. **i18n** — not introduced by this plan. If/when `next-intl` is adopted, this guide is a clean candidate for the first translation pass because all strings are in one component.
5. **Telemetry** — no event tracking added. If we want to measure drop-off per step in the future, instrument the dialog state transitions in `use-gog-setup.ts`, not this guide.
