/**
 * E2E skeleton: Cold-start scenario.
 *
 * When a user's Machine is stopped (auto_stop), the first message should:
 *   1. Trigger Gatekeeper to detect stopped state
 *   2. Send "Starting up, please wait..." hint to user
 *   3. Start the Machine via Orchestrator
 *   4. Forward the message once Machine is ready
 *
 * Run: pnpm test:e2e
 */
import { describe, it, expect } from "vitest";

const GATEKEEPER_URL = process.env.E2E_GATEKEEPER_URL ?? "";

describe.skipIf(!GATEKEEPER_URL)("Cold-start scenario (E2E)", () => {
  it.todo("detects stopped Machine and sends cold-start hint");

  it.todo("starts Machine and forwards the original message");

  it.todo("subsequent messages are handled without cold-start delay");
});
