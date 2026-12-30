# iclawagent-app Agent Guide

Monorepo of the iClawAgent control plane and web apps (pnpm workspace, Node.js >= 22, TypeScript).

- Global baseline and architecture invariants: root `AGENTS.md`.
- Per-module responsibilities, boundaries, and gotchas: the `AGENTS.md` inside each `apps/<app>/` and `packages/<pkg>/` directory. Read the one for the module you are editing.

# iClawAgent Backend Services Images

## Core Services
The control plane consists of 4 core backend services deployed to Zeabur via GHCR:
1. `ghcr.io/iclawagent/iclaw-portal-api`
2. `ghcr.io/iclawagent/iclaw-gatekeeper`
3. `ghcr.io/iclawagent/iclaw-backoffice-api`
4. `ghcr.io/iclawagent/iclaw-orchestrator`

## GHCR Authentication & Requirements
- These images are hosted on GitHub Container Registry (GHCR) as **Private** packages under the `iClawAgent` organization.
- To push, pull, or sync these images, a GitHub Username and a Personal Access Token (PAT) with `write:packages` and `read:packages` scopes are required.
- Before interacting with these GHCR registries (e.g., using `crane` or `docker`), ask the user for their GitHub Username and PAT; do not assume they are available in the environment.

## Deployment Strategy
- Images are typically built and pushed automatically via GitHub Actions CI/CD pipelines.
- Zeabur pulls these images using the GitHub Username and PAT stored in each service's `來源` (Source) settings in the Zeabur dashboard; the GraphQL API has no field for the pull credential.
- If manual initialization or syncing is required, use `crane` to copy placeholder images (e.g., `alpine:latest`) to establish the package registries initially.
- The full step-by-step workflows were kept as agent skills, which are not part of this public repository; see `docs/deployment/` for the manual steps.

# Code Quality Rules

## File Size
- Single file must not exceed **400 lines**; split by responsibility when exceeded
- Route handlers must stay thin (< 30 lines); extract business logic into `services/`
- React hooks must not exceed **200 lines**; break complex logic into multiple composable hooks

## Error Handling
- External HTTP responses must use a consistent format: `{ error: string, code?: string }`
- Never return raw `Error.message` to the client (may leak internal details)
- Critical operations must not silently swallow errors with `.catch(() => {})`; at minimum use `console.error`
- Webhook handler catch blocks must explicitly distinguish between "retryable" and "permanent" failures

## Env Validation
- All required env variables must be checked in `validateEnv()`
- Fail fast at startup — do not defer validation until first use
- Sensitive env values (tokens / keys) must never appear in logs or error responses

## Type Safety
- Avoid `as unknown as T`; use Supabase auto-generated Database types
- Supabase query results must go through typed helpers — do not cast directly
- When adding an API endpoint, define request/response types in shared

## Code Duplication
- Cross-module shared logic must be extracted to `packages/shared`
- Intra-module shared logic must be extracted to the module's `lib/` or `utils/`
- Error classes, helper functions, and constants must not be defined in multiple places

## Dead Code
- Before adding new functionality, check whether a similar implementation already exists
- Remove unused imports, exports, and dependencies before opening a PR
- APIs marked `@deprecated` must be removed in the next Phase

# Communication Constraints

## Inter-Service Authentication
- orchestrator: `bearerAuth` + `ORCHESTRATOR_INTERNAL_TOKEN`
- portal-api internal routes: `INTERNAL_SERVICE_TOKEN`
- sidecar admin: `X-Admin-Token` + `SIDECAR_ADMIN_TOKEN`
- Authentication must never be omitted on any communication path

## Database Access
- All backends use the Supabase service-role client
- Queries must include `user.id` / `memberId` filters (no RLS safety net)
- For multi-table updates, consider partial consistency on failure

## Redis Usage
- Key prefixes are sourced uniformly from `REDIS_KEYS` (shared)
- When rate limiting fails open, log a warning
- Quota operations must use Redis Lua scripts to ensure atomicity

# Frontend Rules

Apply to both `apps/portal-web` and `apps/backoffice-web`.

## Data Fetching
- Use the unified API client (`lib/api.ts`) — do not `fetch` the backend directly
- Exception: ClawHub search may connect directly from the browser (CORS: *)
- All three states — Loading / Error / Empty — must be handled
- Do not use `eslint-disable react-hooks/exhaustive-deps`

## Route Protection
- Protected routes must be synchronized in both middleware and the sidebar
- When adding a new page, update both route lists simultaneously
- Admin checks must be verified at both the API layer and the frontend

## Component Design
- shadcn/ui components go in `components/ui/`
- Business components go in the `components/` root or feature subdirectories
- Import order: external → shared → local → types (`import type` last)

# pnpm Monorepo + Docker Build

## Package Exports

Shared packages MUST export compiled JS for Docker production builds:

```jsonc
// packages/shared/package.json
{
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"   // ✅ points to dist/
    }
  }
}
```

```jsonc
// ❌ WRONG — TypeScript source won't exist in Docker runtime image
{ "default": "./src/index.ts" }
```

## Dockerfile Pattern (multi-stage)

```dockerfile
FROM node:22-slim AS base
RUN corepack enable && corepack prepare pnpm@latest --activate

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/<service>/package.json packages/<service>/
RUN pnpm install --frozen-lockfile --prod=false

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm -C packages/<service> build

FROM node:22-slim AS runtime
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/packages/<service>/dist ./packages/<service>/dist
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY packages/<service>/package.json ./packages/<service>/
COPY packages/shared/package.json ./packages/shared/
```

## Monorepo Build Context
- Use the repo root (`iclawagent-app/`) as the Docker build context for monorepo services.
- Remember that Docker `COPY . .` reads from the monorepo build context, not just the service folder.

## Build Scripts

Every package needs a `build` script:
```json
{ "scripts": { "build": "tsc", "typecheck": "tsc --noEmit" } }
```

## tsconfig.json

- Use `"composite": true` in shared packages for project references
- Avoid `references` in consumer tsconfigs if they cause build ordering issues — rely on pnpm workspace linking instead
- Use project references only where they materially help; prefer stable workspace linking and compiled shared outputs over clever build-time indirection
