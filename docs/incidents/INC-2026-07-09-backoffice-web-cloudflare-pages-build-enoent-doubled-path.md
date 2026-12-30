# INC-2026-07-09: Cloudflare Pages Build Fails with ENOENT Doubled-Path Copy Error (backoffice-web & portal-web)

**Date:** 2026-07-09
**Severity:** P2 (blocks production deploys of both web apps; no runtime/data impact)
**Status:** Fixed
**Affected components:** `apps/backoffice-web` and `apps/portal-web` — `pages:build` / `deploy:prod` (Cloudflare Pages build via `@cloudflare/next-on-pages` + `vercel build`)
**Related:** `.claude/skills/cloudflare-pages-deploy/SKILL.md`
**Reported symptom:** Running `pnpm --filter @iclawagent/backoffice-web deploy:prod` fails during `pages:build` with an `ENOENT copyfile` error referencing a doubled path segment. (portal-web was later confirmed to fail identically — see Investigation Trail.)

---

## Symptom

```
▲  Build Completed in apps/backoffice-web/.vercel/output [18s]
⚡️ Completed `pnpm dlx vercel build`.
⚡️ Unexpected error: ENOENT: no such file or directory, copyfile
'.../iclawagent-app/apps/backoffice-web/apps/backoffice-web/.next/server/edge-chunks/wasm_ef4866ecae192fd87727067cf2c0c0cf9fb8b020.wasm'
-> '.../iclawagent-app/apps/backoffice-web/.vercel/output/static/_worker.js/__next-on-pages-dist__/wasm/wasm_ef4866ecae192fd87727067cf2c0c0cf9fb8b020.wasm'
 ELIFECYCLE  Command failed with exit code 1.
```

The `next build` / `vercel build` step itself succeeds. The failure happens in the `next-on-pages` copy/bundle step that follows, and the source path contains a duplicated `apps/backoffice-web/apps/backoffice-web` segment that does not exist on disk.

---

## Investigation Trail

- Confirmed `next build` output (`.next/`) and `vercel build` output (`.vercel/output/functions/*.func/.vc-config.json`) are both generated correctly before the error — the failure is specific to `next-on-pages`' post-processing.
- Inspected `.vercel/output/functions/audit.func/.vc-config.json` and found a `filePathMap` entry:
  ```json
  "wasm/wasm_ef4866ecae192fd87727067cf2c0c0cf9fb8b020.wasm":
    "apps/backoffice-web/.next/server/edge-chunks/wasm_ef4866ecae192fd87727067cf2c0c0cf9fb8b020.wasm"
  ```
  This path is relative to the **pnpm workspace root** (`iclawagent-app`), i.e. the Vercel CLI detected the workspace root two directories above the app (via `pnpm-workspace.yaml` / `pnpm-lock.yaml`) and wrote `filePathMap` values relative to it.
- Read `@cloudflare/next-on-pages`'s bundled source (`node_modules/@cloudflare/next-on-pages/dist/index.js`, `processImportIdentifier`): it resolves `filePathMap` entries with `path.resolve(fnConfig.filePathMap?.[...])`, which resolves **relative to `process.cwd()`**. Since `pages:build` runs with `cwd = apps/backoffice-web` (not the workspace root), the workspace-root-relative path gets re-resolved against the app directory, producing the doubled `apps/backoffice-web/apps/backoffice-web/...` path.
- Identified the `.wasm` chunks' origin: **`next/og`** (`ImageResponse` in `apple-icon.tsx`, plus `opengraph-image.tsx` / icon routes in portal-web) — its edge renderer ships resvg/yoga wasm and the bundled Noto Sans font asset. It is **not** from `@supabase/ssr` (middleware); an early hypothesis blaming the middleware chunk was wrong.
- **Disproved the "new code triggered it" hypothesis:** the initial theory was that commit `ce8619e` (audit-log Phase 3, which added `export const runtime = "edge"` to 4 new backoffice pages) pushed the app past some edge-function dedup threshold. However, `apps/portal-web` — **unchanged since its last successful deploy** and already carrying 6 edge-runtime functions (`apple-icon`, `opengraph-image`, `icon-192`, `icon-512`, `auth/google`, `auth/callback`) — was rebuilt as a control test and **failed with the identical doubled-path ENOENT**. The application code is therefore not the trigger.
- Identified the real trigger: the `pages:build` chain is **not version-pinned at the Vercel CLI layer**. `next-on-pages` shells out to `vercel build` via `npx`/`pnpm dlx`, which downloads the **latest** Vercel CLI on every run (v54.21.1 at the time of failure). A recent Vercel CLI release changed build-output generation to write `filePathMap` relative to the detected workspace root, which `next-on-pages` (latest, v1.13.16) does not handle. Previous deploys succeeded because the then-current CLI wrote paths `next-on-pages` could resolve.
- Ruled out `outputFileTracingRoot`: setting it in `next.config.ts` did not change the `filePathMap` value or fix the error — the mismatch is between the Vercel CLI's output and `next-on-pages`' path resolution, not Next.js's own file tracing.
- Verified `@cloudflare/next-on-pages` is already on the latest published version (`1.13.16`); no upstream fix available at time of writing. (`next-on-pages` is in maintenance mode; the successor is `@opennextjs/cloudflare` on Workers.)

---

## Root Cause

`@cloudflare/next-on-pages` (v1.13.16) resolves Vercel build-output `filePathMap` paths against `process.cwd()` (the app directory), but recent Vercel CLI versions (v54.x) write those paths relative to the detected **pnpm workspace root**. In this monorepo the two differ, so every `filePathMap` entry — emitted when multiple edge-runtime functions share a compiled asset, here the `next/og` wasm chunks — resolves to a doubled, nonexistent path, and the copy step fails with `ENOENT`.

**Trigger:** unpinned toolchain drift, not an application-code change. The deploy script downloads the latest Vercel CLI on every run (`npx`/`pnpm dlx`), so a CLI behavior change landed silently between the last successful deploy and this one. Both web apps were affected simultaneously; backoffice-web merely happened to be deployed first. (Commit `ce8619e` was initially suspected because it added new edge-runtime pages, but the portal-web control test disproved that.)

---

## Fix

Added a shared build wrapper that runs `vercel build` and `next-on-pages`'s copy step as two separate passes, giving each the working directory it expects:

**File added:** `iclawagent-app/scripts/pages-build.mjs` (shared by both web apps; invoked from the app directory; a Node script rather than shell so it also runs on Windows, where directory symlinks are created as junctions needing no admin rights)

1. Remove any stale `apps` symlink left by a previously interrupted run (refusing to touch a real directory), and the old `.vercel/output`.
2. Run `vercel build` **pinned to v54.21.1** (`npx --yes vercel@54.21.1 build`) with no symlink present — so `next build`/TypeScript stay inside the app and don't walk into sibling apps.
3. Create a temporary symlink `apps/<app>/apps -> ../../apps` (junction on Windows), making the workspace-root-relative `filePathMap` paths resolve correctly from the app directory.
4. Run `npx @cloudflare/next-on-pages -s` (skip-build: only the copy/bundle step, against the already-built `.vercel/output`).
5. Remove the symlink in a `finally` block.

**Files changed:**

- `iclawagent-app/apps/backoffice-web/package.json` and `iclawagent-app/apps/portal-web/package.json` — `pages:build` now calls `node ../../scripts/pages-build.mjs` instead of `npx @cloudflare/next-on-pages` directly. `deploy:prod` is unchanged (it already calls `pnpm pages:build`).
- `iclawagent-app/apps/backoffice-web/next.config.ts` and `iclawagent-app/apps/portal-web/next.config.ts` — added `outputFileTracingRoot: path.join(__dirname, "../..")`. Defense in depth for Next's own tracing in a monorepo, **not** the root-cause fix.

**Important constraints encoded in the script:**

- The symlink must be created **after** `vercel build` completes, never before — creating it earlier makes `next build`'s TypeScript program walk through it into sibling apps (e.g. portal-web) and fail on unrelated type errors.
- The Vercel CLI is now version-pinned. When bumping it, re-run `pnpm pages:build` for **both** web apps before merging.

**Verified:** `pnpm pages:build` completes cleanly for both `backoffice-web` and `portal-web` from a clean state; both wasm chunks copy into `_worker.js/__next-on-pages-dist__/wasm/`; no symlink or artifact residue in `git status`.

---

## Prevention

- **Pin build-toolchain versions.** The root trigger was `npx vercel` floating to latest inside a deploy script. The wrapper now pins `vercel@54.21.1`; treat any bump as a change that needs a full `pages:build` verification on both apps.
- Documented the doubled-path error signature and fix in `.claude/skills/cloudflare-pages-deploy/SKILL.md` under "Known Issues & Fixes" so it is recognized immediately instead of re-diagnosed.
- When a build breaks with no code change, test a **sibling app that shares the same toolchain** early — the portal-web control test is what disproved the wrong root-cause theory here and pointed at environment drift.
- Longer term: `@cloudflare/next-on-pages` is in maintenance mode. Consider migrating both web apps to `@opennextjs/cloudflare` (Cloudflare Workers), which removes this build chain entirely.
