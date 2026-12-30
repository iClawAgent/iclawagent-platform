# Deployment Release Notes

One markdown file per release, used to track what ships, where it is, and how to diff against the previous release.

**Generate, don't hand-write**: run `node .claude/skills/release-notes/generate-release-notes.mjs` (not included in this public snapshot) (see the `release-notes` skill) — it fills every field below automatically from git/`gh` and leaves only three `TODO(...)` markers to complete.

## File Naming

```
RL-{DDMMYY}-{SummaryNotes}.md
```

- `DDMMYY`: creation date (e.g. `030726` = 2026-07-03)
- `SummaryNotes`: short kebab-case summary — the feature branch name (without the `feat/` prefix) is a good default

Example: `RL-030726-openclaw-mobile-app-binding.md`

## Required Fields

| Field | Meaning |
|---|---|
| Created At | ISO date the note was created |
| Status | `ready` (approved, not deployed) -> `dev` (deployed to dev) -> `prod` (deployed to prod). Update this field in place as the release progresses. |
| Environment | Which environment the release currently targets/sits in (`dev` / `prod`) |
| Feature Branch / PRs | Branch name + PR links (main repo and any submodule) |
| Commit Range | `merge-base..HEAD` per repo — this is what the NEXT release diffs against |
| Previous Release | Filename of the prior `RL-*.md`; use its Commit Range end as the diff base |
| Deployment Modules | Which modules need deploy, via what channel, in what order (submodules FIRST) |
| Changes Summary | Git commit titles included in the release |
| Notes | Verification results, known/accepted risks, deferred follow-ups, smoke checks |

## Reviewing a Release Diff

```bash
# main repo: end of previous release's Commit Range -> end of this one
git diff <prev-end>..<this-end> --stat

# submodule (when bumped)
git -C iclawagent-app/packages/iclaw-openclaw-proxy diff <prev-end>..<this-end> --stat
```
