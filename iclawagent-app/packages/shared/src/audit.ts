// ============================================================================
// Audit Log Shared Registry (Phase 1 + Phase 2) — barrel
// ============================================================================
// Pure, no service env. This file re-exports the audit registry, split into
// cohesive modules to stay under the project's 400-line file limit
// (docs/ai-agent/general-coding-principles.md):
//   - ./audit/actions.js         action taxonomy, categories, outcomes, actor types
//   - ./audit/classification.js  field-classification registry + secret-state/change helpers
//   - ./audit/guard.js           assertAuditPayloadSafe runtime guard
//   - ./audit/visibility.js      read-surface metadata visibility allowlist (Phase 3)
//   - ./audit/read-dto.js        camelCase read DTOs + keyset cursor codec (Phase 3)
//
// The public API surface here is unchanged — all consumers keep importing
// from `@iclawagent/shared` (via `index.ts`'s `export * from "./audit.js"`)
// with no import-path changes required. See:
//   iclawagent-spec/system-design/future/iClawAgent-audit-log-architecture.md
//   iclawagent-spec/adr/ADR-0002-audit-log-architecture.md
//
// Sidecar isolation: packages/iclaw-openclaw-proxy MUST NOT import this file
// (it cannot import @iclawagent/shared at all — see
// .claude/rules/module-responsibilities.md).

export * from "./audit/actions.js";
export * from "./audit/classification.js";
export * from "./audit/guard.js";
export * from "./audit/visibility.js";
export * from "./audit/read-dto.js";
