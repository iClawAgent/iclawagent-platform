// Shared Cloudflare Pages build wrapper for apps/portal-web and
// apps/backoffice-web. Cross-platform (macOS/Linux/Windows) — run from the
// app directory:
//   "pages:build": "node ../../scripts/pages-build.mjs"
//
// Works around a path-resolution mismatch between `vercel build` and
// `@cloudflare/next-on-pages` in this pnpm workspace (see
// docs/incidents/INC-2026-07-09-backoffice-web-cloudflare-pages-build-enoent-doubled-path.md):
//
// Recent Vercel CLI versions detect the pnpm workspace root (iclawagent-app,
// two levels up) and write function filePathMap entries relative to that
// root (e.g. "apps/<app>/.next/server/edge-chunks/<hash>.wasm").
// next-on-pages resolves those entries against `process.cwd()` — the app
// directory — which doubles the "apps/<app>" segment and fails the
// wasm-chunk copy step with ENOENT. The wasm chunks come from `next/og`
// (ImageResponse in apple-icon.tsx etc.).
//
// Fix: run the actual build (`vercel build`) with no symlink present, then
// add a temporary `apps -> ../../apps` symlink so the workspace-root-relative
// filePathMap paths resolve correctly for the skip-build (`-s`) copy/bundle
// step only. The symlink must NOT exist during `vercel build`/`next build`,
// or TypeScript walks through it into sibling apps and fails on their errors.
import { execSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const appDir = process.cwd();
const workspaceApps = resolve(appDir, "../../apps");
const linkPath = resolve(appDir, "apps");

const run = (cmd) => execSync(cmd, { cwd: appDir, stdio: "inherit" });

function removeLink() {
  // Only ever remove a symlink/junction — refuse to touch a real directory.
  if (existsSync(linkPath) || lstatSync(linkPath, { throwIfNoEntry: false })) {
    if (!lstatSync(linkPath).isSymbolicLink()) {
      throw new Error(`${linkPath} exists and is not a symlink — refusing to remove it`);
    }
    unlinkSync(linkPath);
  }
}

// Clean up a stale symlink left by a previously interrupted run.
removeLink();
rmSync(resolve(appDir, ".vercel/output"), { recursive: true, force: true });

// `vercel build` refuses to run without linked project settings (and would
// demand VERCEL_TOKEN in CI). next-on-pages normally writes this stub before
// invoking vercel; since we invoke vercel ourselves, do the same.
const projectJson = resolve(appDir, ".vercel/project.json");
if (!existsSync(projectJson)) {
  mkdirSync(resolve(appDir, ".vercel"), { recursive: true });
  writeFileSync(
    projectJson,
    JSON.stringify({ projectId: "_", orgId: "_", settings: { framework: "nextjs" } }),
  );
}

// Pin the Vercel CLI: `npx vercel` floats to latest, and a CLI behavior
// change is what originally broke this build. Bump deliberately, then verify
// `pages:build` still succeeds for BOTH web apps.
run("npx --yes vercel@54.21.1 build");

// "junction" makes directory links work on Windows without admin rights;
// the type is ignored on macOS/Linux.
symlinkSync(workspaceApps, linkPath, "junction");
try {
  run("npx @cloudflare/next-on-pages -s");
} finally {
  removeLink();
}
