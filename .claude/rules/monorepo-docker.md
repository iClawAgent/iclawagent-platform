---
paths:
  - "iclawagent-app/**/package.json"
  - "iclawagent-app/**/tsconfig.json"
  - "iclawagent-app/**/Dockerfile*"
  - "iclawagent-app/pnpm-workspace.yaml"
---

# pnpm Monorepo And Docker Build Conventions

Canonical source: `iclawagent-app/AGENTS.md` § "pnpm Monorepo + Docker Build" — read it before editing package manifests, tsconfig files, or Dockerfiles (compiled `dist/` exports, multi-stage pattern, build context, TypeScript defaults).
