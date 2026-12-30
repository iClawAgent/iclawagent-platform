import { describe, it, expect } from "vitest";
import {
  AUDIT_SCHEMA_VERSION,
  ACTION_CATEGORY,
  ACTION_SUMMARY,
  PORTAL_ACTIONS,
  BACKOFFICE_ACTIONS,
  classifyField,
  classifySkillEnvKey,
  buildChange,
  buildSecretChange,
  deriveSecretTransition,
  buildAuditSummary,
  normalizeAuditEmail,
  FORBIDDEN_SUBSTRINGS,
  assertAuditPayloadSafe,
  AuditPayloadViolationError,
} from "../audit.js";

describe("audit registry — schema/version", () => {
  it("AUDIT_SCHEMA_VERSION is 1", () => {
    expect(AUDIT_SCHEMA_VERSION).toBe(1);
  });
});

describe("audit registry — action taxonomy", () => {
  it("every PORTAL_ACTIONS value has a category", () => {
    for (const action of Object.values(PORTAL_ACTIONS)) {
      expect(ACTION_CATEGORY[action]).toBeDefined();
    }
  });

  it("every BACKOFFICE_ACTIONS value has a category", () => {
    for (const action of Object.values(BACKOFFICE_ACTIONS)) {
      expect(ACTION_CATEGORY[action]).toBeDefined();
    }
  });

  it("does not define portal.telegram.bind_account (D12 — dropped from Phase 1/2)", () => {
    const values = Object.values(PORTAL_ACTIONS) as string[];
    expect(values).not.toContain("portal.telegram.bind_account");
  });

  it("does not define a backoffice.llm_credential.* write action (ADR-0002 Decision 6)", () => {
    const values = Object.values(BACKOFFICE_ACTIONS) as string[];
    expect(values.some((v) => v.startsWith("backoffice.llm_credential"))).toBe(false);
  });

  it("defines the BYOK credential taxonomy targeting member_llm_credentials", () => {
    expect(PORTAL_ACTIONS.LLM_CREDENTIAL_UPSERT).toBe("portal.llm_credential.upsert");
    expect(PORTAL_ACTIONS.LLM_CREDENTIAL_ROTATE).toBe("portal.llm_credential.rotate");
    expect(PORTAL_ACTIONS.LLM_CREDENTIAL_DELETE).toBe("portal.llm_credential.delete");
  });

  it("defines dedicated Google OAuth actions (D9), not folded into config.update_llm", () => {
    expect(PORTAL_ACTIONS.GOOGLE_CONNECT).toBe("portal.google.connect");
    expect(PORTAL_ACTIONS.GOOGLE_DISCONNECT).toBe("portal.google.disconnect");
  });

  it("defines Telegram BYOB taxonomy (D2 gap fill)", () => {
    expect(PORTAL_ACTIONS.TELEGRAM_BYOB_SETUP).toBe("portal.telegram.byob_setup");
    expect(PORTAL_ACTIONS.TELEGRAM_BYOB_REMOVE).toBe("portal.telegram.byob_remove");
  });

  it("defines the waitlist taxonomy (portal apply + backoffice approve)", () => {
    expect(PORTAL_ACTIONS.WAITLIST_APPLY).toBe("portal.waitlist.apply");
    expect(BACKOFFICE_ACTIONS.WAITLIST_APPROVE).toBe("backoffice.waitlist.approve");
    expect(ACTION_CATEGORY[PORTAL_ACTIONS.WAITLIST_APPLY]).toBe("member");
    expect(ACTION_CATEGORY[BACKOFFICE_ACTIONS.WAITLIST_APPROVE]).toBe("member");
  });

  it("every PORTAL_ACTIONS value has an ACTION_SUMMARY entry", () => {
    for (const action of Object.values(PORTAL_ACTIONS)) {
      expect(ACTION_SUMMARY[action]).toBeDefined();
    }
  });

  it("every BACKOFFICE_ACTIONS value has an ACTION_SUMMARY entry", () => {
    for (const action of Object.values(BACKOFFICE_ACTIONS)) {
      expect(ACTION_SUMMARY[action]).toBeDefined();
    }
  });
});

describe("audit registry — field classification", () => {
  it("classifies plain fields", () => {
    expect(classifyField("plan")).toBe("plain");
    expect(classifyField("llm_provider")).toBe("plain");
  });

  it("classifies identifier fields", () => {
    expect(classifyField("member_id")).toBe("identifier");
    expect(classifyField("instance_id")).toBe("identifier");
  });

  it("classifies all key material as secret_state", () => {
    expect(classifyField("api_key_enc")).toBe("secret_state");
    expect(classifyField("bot_token_enc")).toBe("secret_state");
    expect(classifyField("webhook_secret")).toBe("secret_state");
    expect(classifyField("google_oauth_token_enc")).toBe("secret_state");
  });

  it("repoints the legacy dropped column to secret_state (ADR-0002 Decision 6)", () => {
    expect(classifyField("llm_api_key_enc")).toBe("secret_state");
  });

  it("classifies runtime/network fields as forbidden (design §9.1/§9.4)", () => {
    expect(classifyField("orchestrator_internal_token")).toBe("forbidden");
    expect(classifyField("sidecar_admin_token")).toBe("forbidden");
    expect(classifyField("hooks_token")).toBe("forbidden");
    expect(classifyField("gateway_token")).toBe("forbidden");
    expect(classifyField("webhook_url")).toBe("forbidden");
    expect(classifyField("gatekeeper_webhook_base")).toBe("forbidden");
    expect(classifyField("machine_id")).toBe("forbidden");
    expect(classifyField("deep_link_token")).toBe("forbidden");
  });

  it("defaults unknown fields to forbidden (fail closed)", () => {
    expect(classifyField("some_never_registered_field")).toBe("forbidden");
  });

  it("classifies skill env keys as secret_state by default", () => {
    expect(classifySkillEnvKey("SOME_API_KEY")).toBe("secret_state");
    expect(classifyField("skill_env.SOME_API_KEY")).toBe("secret_state");
  });

  it("allows explicitly allowlisted skill env keys as plain", () => {
    expect(classifySkillEnvKey("enabled")).toBe("plain");
    expect(classifyField("skill_env.enabled")).toBe("plain");
  });

  it("classifies skill_secret.* fields as secret_state", () => {
    expect(classifyField("skill_secret.apiKey")).toBe("secret_state");
  });

  it("classifies waitlist audit fields (E-A insurance, even though changes is constrained to status)", () => {
    expect(classifyField("applied_at")).not.toBe("forbidden");
    expect(classifyField("approved_at")).not.toBe("forbidden");
    expect(classifyField("approved_by")).not.toBe("forbidden");
    expect(classifyField("applied_at")).toBe("plain");
    expect(classifyField("approved_at")).toBe("plain");
    expect(classifyField("approved_by")).toBe("identifier");
  });
});

describe("audit registry — change/secret-state helpers", () => {
  it("buildChange returns a plain before/after entry", () => {
    expect(buildChange("anthropic", "openai")).toEqual({ before: "anthropic", after: "openai" });
  });

  it("buildChange normalizes an undefined `before` to null (P1 fix)", () => {
    // Common "no prior state" create-type call, e.g. buildChange(undefined, server.code).
    const change = buildChange(undefined, "abc123");
    expect(change).toEqual({ before: null, after: "abc123" });
    expect(change).toHaveProperty("before");
    // Guard the exact regression: JSON.stringify silently drops undefined-valued
    // keys (what Supabase-js does when serializing the insert payload), so a
    // raw `{ before: undefined, after: "abc123" }` object would lose the
    // `before` key entirely on round-trip. Assert that no longer happens.
    expect(JSON.parse(JSON.stringify(change))).toEqual({ before: null, after: "abc123" });
    expect(Object.keys(JSON.parse(JSON.stringify(change)))).toContain("before");
  });

  it("buildChange normalizes an undefined `after` to null (P1 fix)", () => {
    // Common "no resulting state" delete-type call, e.g. buildChange(slug, undefined).
    const change = buildChange("some-skill", undefined);
    expect(change).toEqual({ before: "some-skill", after: null });
    expect(JSON.parse(JSON.stringify(change))).toEqual({ before: "some-skill", after: null });
    expect(Object.keys(JSON.parse(JSON.stringify(change)))).toContain("after");
  });

  it("buildChange leaves explicit null unchanged (matches manual `{ before: null, after: X }` call sites)", () => {
    expect(buildChange(null, "x")).toEqual({ before: null, after: "x" });
  });

  it("buildSecretChange marks the entry redacted", () => {
    expect(buildSecretChange("present", "rotated")).toEqual({
      before: "present",
      after: "rotated",
      redacted: true,
    });
  });

  it("derives absent->present as 'present'", () => {
    expect(deriveSecretTransition(false, true)).toBe("present");
  });

  it("derives present->present as 'rotated'", () => {
    expect(deriveSecretTransition(true, true)).toBe("rotated");
  });

  it("derives present->absent as 'cleared'", () => {
    expect(deriveSecretTransition(true, false)).toBe("cleared");
  });

  it("derives absent->absent as 'unchanged'", () => {
    expect(deriveSecretTransition(false, false)).toBe("unchanged");
  });
});

describe("audit registry — email normalization (Edge Case 7)", () => {
  it("normalizes empty string to null", () => {
    expect(normalizeAuditEmail("")).toBeNull();
  });

  it("normalizes whitespace-only string to null", () => {
    expect(normalizeAuditEmail("   ")).toBeNull();
  });

  it("passes through a real email", () => {
    expect(normalizeAuditEmail("member@example.com")).toBe("member@example.com");
  });

  it("passes through null/undefined as null", () => {
    expect(normalizeAuditEmail(null)).toBeNull();
    expect(normalizeAuditEmail(undefined)).toBeNull();
  });
});

describe("audit registry — summary builder", () => {
  it("builds a known-action summary for success", () => {
    expect(buildAuditSummary(PORTAL_ACTIONS.CONFIG_UPDATE_LLM, "member_config", "success")).toBe(
      "Updated LLM settings",
    );
  });

  it("appends the outcome for non-success known actions", () => {
    expect(
      buildAuditSummary(PORTAL_ACTIONS.LLM_CREDENTIAL_DELETE, "member_llm_credential", "failure"),
    ).toContain("(failure)");
  });

  it("falls back to a generic summary for unknown actions", () => {
    expect(buildAuditSummary("portal.unknown.action", "member", "denied")).toBe(
      "portal.unknown.action on member (denied)",
    );
  });
});

describe("audit registry — forbidden substrings (defense-in-depth for route tests)", () => {
  it("lists the route-drift-sensitive substrings from design §9.4", () => {
    expect(FORBIDDEN_SUBSTRINGS).toContain("GATEKEEPER_WEBHOOK_BASE");
    expect(FORBIDDEN_SUBSTRINGS).toContain("/wh/");
    expect(FORBIDDEN_SUBSTRINGS).toContain("ORCHESTRATOR_INTERNAL_TOKEN");
    expect(FORBIDDEN_SUBSTRINGS).toContain("machineId");
    expect(FORBIDDEN_SUBSTRINGS).toContain("deepLinkToken");
  });
});

describe("assertAuditPayloadSafe — runtime enforcement (P1 fix)", () => {
  it("passes a well-formed, fully-classified payload", () => {
    expect(() =>
      assertAuditPayloadSafe({
        target: { instanceId: "inst-1" },
        changes: {
          llm_provider: buildChange("anthropic", "openai"),
          api_key_enc: buildSecretChange("absent", "present"),
        },
        metadata: { upstreamSync: "async", reason: "manual_override" },
      }),
    ).not.toThrow();
  });

  it("passes when target/changes/metadata are all omitted", () => {
    expect(() => assertAuditPayloadSafe({})).not.toThrow();
  });

  it("throws AuditPayloadViolationError for an unclassified changes key", () => {
    expect(() =>
      assertAuditPayloadSafe({ changes: { some_never_registered_field: buildChange(1, 2) } }),
    ).toThrow(AuditPayloadViolationError);
  });

  it("throws for a known-forbidden changes key (e.g. webhook_url, machine_id)", () => {
    expect(() =>
      assertAuditPayloadSafe({ changes: { webhook_url: buildChange(undefined, "https://x") } }),
    ).toThrow(AuditPayloadViolationError);
    expect(() =>
      assertAuditPayloadSafe({ changes: { machine_id: buildChange(undefined, "abc") } }),
    ).toThrow(AuditPayloadViolationError);
  });

  it("throws when a metadata value contains a forbidden substring (e.g. an embedded webhook URL)", () => {
    expect(() =>
      assertAuditPayloadSafe({
        metadata: { note: "posted to GATEKEEPER_WEBHOOK_BASE for setup" },
      }),
    ).toThrow(AuditPayloadViolationError);
  });

  it("throws when a target value contains a forbidden substring", () => {
    expect(() =>
      assertAuditPayloadSafe({ target: { path: "/wh/some_bot_username" } }),
    ).toThrow(AuditPayloadViolationError);
  });

  it("throws when a nested metadata object key contains a forbidden substring", () => {
    expect(() =>
      assertAuditPayloadSafe({
        metadata: { sync: { sidecar_admin_token: "present" } },
      }),
    ).toThrow(AuditPayloadViolationError);
  });

  it("never throws for arbitrary free-form metadata keys not in the field registry", () => {
    // metadata is intentionally NOT run through the strict classifyField
    // check (only changes is) — op names / sync summaries are legitimate.
    expect(() =>
      assertAuditPayloadSafe({
        metadata: { redisSync: true, instanceSync: false, syncOps: [{ op: "authMode", ok: true }] },
      }),
    ).not.toThrow();
  });
});
