/**
 * E2E skeleton: Quota exhaustion scenario.
 *
 * Sends N+1 messages to exhaust daily quota, verifies:
 *   - First N requests succeed
 *   - (N+1)th request gets quota_exceeded response
 *   - Inline keyboard with upgrade link is shown
 *
 * Run: pnpm test:e2e
 */
import { describe, it, expect } from "vitest";

const GATEKEEPER_URL = process.env.E2E_GATEKEEPER_URL ?? "";

describe.skipIf(!GATEKEEPER_URL)("Quota exhaustion (E2E)", () => {
  it.todo(
    "allows requests up to daily limit then returns quota_exceeded",
  );

  it.todo("sends inline keyboard with upgrade link on quota exhaustion");

  it.todo("quota resets after daily boundary");
});
