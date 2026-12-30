// ============================================================================
// Audit Log Shared Registry — Runtime payload guard (P1 fix)
// ============================================================================
// The field classification registry (`./classification.js`) was previously
// advisory-only — `classifyField`/`FORBIDDEN_SUBSTRINGS` existed but no
// writer ever called them at the write path, so a future call site could
// pass an unclassified or forbidden field (`authorization`, `webhook_secret`,
// `sidecar_admin_token`, `machine_id`, a raw API key, ...) and it would be
// silently inserted. `assertAuditPayloadSafe` closes that gap: both
// `writePortalAudit`/`writeBackofficeAudit` MUST call it, inside their
// existing fail-open try/catch, before every insert.
//
// Sidecar isolation: packages/iclaw-openclaw-proxy MUST NOT import this file
// (it cannot import @iclawagent/shared at all — see
// .claude/rules/module-responsibilities.md).

import { classifyField, FORBIDDEN_SUBSTRINGS } from "./classification.js";

export class AuditPayloadViolationError extends Error {
  constructor(public readonly violations: string[]) {
    super(`Audit payload rejected — forbidden field(s) detected: ${violations.join(", ")}`);
    this.name = "AuditPayloadViolationError";
  }
}

export interface AuditPayloadShape {
  target?: Record<string, unknown>;
  changes?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

/**
 * Validate a not-yet-inserted audit row's free-form sections:
 *
 * 1. Every `changes` key MUST classify as something other than `forbidden`
 *    (unknown field names default to `forbidden` — see `classifyField`).
 *    `changes` keys are documented to mirror real DB/API field names, so a
 *    strict classification check is safe here.
 * 2. `target` / `changes` / `metadata` are recursively scanned (both object
 *    keys and string values) for any `FORBIDDEN_SUBSTRINGS` match. `metadata`
 *    is intentionally free-form (op names, sync booleans, provider labels)
 *    so it is NOT run through the strict `classifyField` check — only the
 *    substring scan, which still catches route-drift/secret leakage
 *    regardless of the key name used.
 *
 * Throws `AuditPayloadViolationError` on violation. Never call this outside
 * a fail-open try/catch: a violation must reject the specific insert (log +
 * metric) but MUST NOT propagate to — or roll back — the business operation.
 */
export function assertAuditPayloadSafe(payload: AuditPayloadShape): void {
  const violations: string[] = [];

  for (const key of Object.keys(payload.changes ?? {})) {
    if (classifyField(key) === "forbidden") {
      violations.push(`changes.${key} (forbidden or unclassified field)`);
    }
  }

  scanForForbiddenSubstrings(payload.target, "target", violations);
  scanForForbiddenSubstrings(payload.changes, "changes", violations);
  scanForForbiddenSubstrings(payload.metadata, "metadata", violations);

  if (violations.length > 0) {
    throw new AuditPayloadViolationError(violations);
  }
}

function scanForForbiddenSubstrings(value: unknown, path: string, violations: string[]): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    for (const substr of FORBIDDEN_SUBSTRINGS) {
      if (value.includes(substr)) {
        violations.push(`${path} contains forbidden substring "${substr}"`);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => scanForForbiddenSubstrings(entry, `${path}[${index}]`, violations));
    return;
  }
  if (typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      for (const substr of FORBIDDEN_SUBSTRINGS) {
        if (key.includes(substr)) {
          violations.push(`${path}.${key} (key contains forbidden substring "${substr}")`);
        }
      }
      scanForForbiddenSubstrings(nested, `${path}.${key}`, violations);
    }
  }
}
