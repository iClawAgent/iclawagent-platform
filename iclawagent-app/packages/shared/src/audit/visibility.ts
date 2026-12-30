// ============================================================================
// Audit Log Shared Registry — Read-surface metadata visibility (Phase 3)
// ============================================================================
// Pure, no service env. Per-metadata-key allowlist consumed by read APIs when
// rendering audit rows. Fail-closed: a key that is not listed here is hidden
// on BOTH surfaces, mirroring `classifyField`'s default-forbidden posture on
// the write path. See:
//   iclawagent-spec/system-design/future/iClawAgent-audit-log-architecture.md (§8, §9.3, §9.4)
//   iclawagent-spec/adr/ADR-0002-audit-log-architecture.md
//
// Sidecar isolation: packages/iclaw-openclaw-proxy MUST NOT import this file
// (it cannot import @iclawagent/shared at all — see
// .claude/rules/module-responsibilities.md).

/** Read surface a metadata key may be exposed on. */
export type AuditReadSurface = "backoffice" | "portal";

export interface MetadataVisibility {
  /** Visible on the admin-only Backoffice read API / UI. */
  backofficeVisible: boolean;
  /** Visible on the future Portal member-facing read API (no consumer yet). */
  portalVisible: boolean;
}

/**
 * Per-metadata-key visibility allowlist. Unlisted keys are hidden on every
 * surface. `ip_address` / `user_agent` are envelope columns, not metadata
 * keys, but are gated through this same map so a future decision to expose
 * them is a one-line flag flip.
 *
 * D-redis-visibility: relay/runtime-infra keys (`redis_cache`, `redisSync`,
 * `instanceSync`, `upstreamSync`, `syncOps`, batch `results`, ...) are
 * deliberately NOT allowlisted — §9.4 forbids surfacing relay/runtime
 * internals, and batch `results` may embed upstream error text. Revisit
 * per-key only when a concrete investigation need is demonstrated.
 */
export const METADATA_VISIBILITY: Record<string, MetadataVisibility> = {
  // §9.4 telegram-safe stable identifiers (never routes/ports/tokens).
  bot_type: { backofficeVisible: true, portalVisible: true },
  bot_username: { backofficeVisible: true, portalVisible: true },
  expires_at: { backofficeVisible: true, portalVisible: true },
  bot_binding_id: { backofficeVisible: true, portalVisible: false },
  instance_id: { backofficeVisible: true, portalVisible: false },
  member_id: { backofficeVisible: true, portalVisible: false },

  // Plain business values already written by Phase 1+2 writers.
  provider: { backofficeVisible: true, portalVisible: true },
  reason: { backofficeVisible: true, portalVisible: true },
  dailyLimit: { backofficeVisible: true, portalVisible: true },
  sidecarDailyLimit: { backofficeVisible: true, portalVisible: true },

  // Envelope columns gated via the same map — hidden unless flagged.
  ip_address: { backofficeVisible: false, portalVisible: false },
  user_agent: { backofficeVisible: false, portalVisible: false },
};

/** True when `key` may be exposed on `surface`. Unlisted keys ⇒ false (fail closed). */
export function isMetadataKeyVisible(key: string, surface: AuditReadSurface): boolean {
  const entry = METADATA_VISIBILITY[key];
  if (!entry) return false;
  return surface === "backoffice" ? entry.backofficeVisible : entry.portalVisible;
}

/**
 * Return only the metadata keys allowlisted for `surface`. Never mutates the
 * input; a null/undefined metadata object maps to `{}` so read DTOs keep a
 * uniform shape.
 */
export function pickVisibleMetadata(
  metadata: Record<string, unknown> | null | undefined,
  surface: AuditReadSurface,
): Record<string, unknown> {
  if (!metadata) return {};
  const visible: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (isMetadataKeyVisible(key, surface)) visible[key] = value;
  }
  return visible;
}
