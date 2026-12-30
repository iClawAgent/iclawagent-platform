import { describe, it, expect } from "vitest";
import {
  AUDIT_LIST_DEFAULT_LIMIT,
  AUDIT_LIST_MAX_LIMIT,
  METADATA_VISIBILITY,
  clampAuditLimit,
  decodeAuditCursor,
  decodeMergedAuditCursor,
  encodeAuditCursor,
  isAuditDomain,
  isMetadataKeyVisible,
  pickVisibleMetadata,
} from "../audit.js";

const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
// Microsecond-precision raw DB string — must survive the codec byte-for-byte.
const OCCURRED_AT = "2026-07-09T12:34:56.123456+00:00";

describe("audit read — cursor codec (T11)", () => {
  it("round-trips a single-domain cursor and preserves the raw occurredAt string", () => {
    const encoded = encodeAuditCursor({ occurredAt: OCCURRED_AT, id: UUID });
    const decoded = decodeAuditCursor(encoded);
    expect(decoded).toEqual({ ok: true, cursor: { occurredAt: OCCURRED_AT, id: UUID } });
  });

  it("round-trips a merged cursor including domain", () => {
    const cursor = { occurredAt: OCCURRED_AT, domain: "backoffice" as const, id: UUID };
    const decoded = decodeMergedAuditCursor(encodeAuditCursor(cursor));
    expect(decoded).toEqual({ ok: true, cursor });
  });

  it("rejects malformed input with a typed error, never a throw", () => {
    const malformed = [
      "not-base64url-!!!!",
      btoa("not json"),
      btoa(JSON.stringify(["array"])),
      btoa(JSON.stringify({ occurredAt: OCCURRED_AT })), // missing id
      btoa(JSON.stringify({ occurredAt: OCCURRED_AT, id: "not-a-uuid" })),
      btoa(JSON.stringify({ occurredAt: 12345, id: UUID })),
      // injection guard: quotes/commas can never reach PostgREST or() strings
      btoa(JSON.stringify({ occurredAt: `x",id.gt."0`, id: UUID })),
      "",
    ];
    for (const raw of malformed) {
      expect(decodeAuditCursor(raw)).toEqual({ ok: false, error: "malformed_cursor" });
    }
  });

  it("merged decode additionally rejects unknown domains (single-domain shape too)", () => {
    const noDomain = encodeAuditCursor({ occurredAt: OCCURRED_AT, id: UUID });
    expect(decodeMergedAuditCursor(noDomain)).toEqual({ ok: false, error: "malformed_cursor" });
    const badDomain = btoa(JSON.stringify({ occurredAt: OCCURRED_AT, id: UUID, domain: "members" }));
    expect(decodeMergedAuditCursor(badDomain)).toEqual({ ok: false, error: "malformed_cursor" });
  });
});

describe("audit read — limit clamp", () => {
  it("defaults to 50 and caps at 200", () => {
    expect(clampAuditLimit(undefined)).toBe(AUDIT_LIST_DEFAULT_LIMIT);
    expect(clampAuditLimit("")).toBe(AUDIT_LIST_DEFAULT_LIMIT);
    expect(clampAuditLimit("abc")).toBe(AUDIT_LIST_DEFAULT_LIMIT);
    expect(clampAuditLimit(0)).toBe(AUDIT_LIST_DEFAULT_LIMIT);
    expect(clampAuditLimit(-5)).toBe(AUDIT_LIST_DEFAULT_LIMIT);
    expect(clampAuditLimit("25")).toBe(25);
    expect(clampAuditLimit(200)).toBe(AUDIT_LIST_MAX_LIMIT);
    expect(clampAuditLimit(999)).toBe(AUDIT_LIST_MAX_LIMIT);
    expect(clampAuditLimit(10.9)).toBe(10);
  });
});

describe("audit read — metadata visibility (T12)", () => {
  it("hides unlisted keys on both surfaces (fail closed)", () => {
    expect(isMetadataKeyVisible("redis_cache", "backoffice")).toBe(false);
    expect(isMetadataKeyVisible("redisSync", "backoffice")).toBe(false);
    expect(isMetadataKeyVisible("upstreamSync", "portal")).toBe(false);
    expect(isMetadataKeyVisible("results", "backoffice")).toBe(false);
    expect(isMetadataKeyVisible("totally_new_key", "backoffice")).toBe(false);
  });

  it("hides ip_address and user_agent unless flagged", () => {
    expect(isMetadataKeyVisible("ip_address", "backoffice")).toBe(false);
    expect(isMetadataKeyVisible("user_agent", "backoffice")).toBe(false);
    expect(isMetadataKeyVisible("ip_address", "portal")).toBe(false);
    expect(isMetadataKeyVisible("user_agent", "portal")).toBe(false);
  });

  it("exposes §9.4 telegram-safe stable ids per surface", () => {
    expect(isMetadataKeyVisible("bot_username", "backoffice")).toBe(true);
    expect(isMetadataKeyVisible("bot_username", "portal")).toBe(true);
    expect(isMetadataKeyVisible("bot_binding_id", "backoffice")).toBe(true);
    expect(isMetadataKeyVisible("bot_binding_id", "portal")).toBe(false);
    expect(isMetadataKeyVisible("member_id", "backoffice")).toBe(true);
    expect(isMetadataKeyVisible("member_id", "portal")).toBe(false);
  });

  it("pickVisibleMetadata filters to the allowlist and never mutates input", () => {
    const metadata = {
      bot_username: "my_bot",
      redis_cache: "failed",
      bot_token: "SECRET-NEVER-SHOWN",
      dailyLimit: 50,
    };
    expect(pickVisibleMetadata(metadata, "backoffice")).toEqual({
      bot_username: "my_bot",
      dailyLimit: 50,
    });
    expect(metadata.redis_cache).toBe("failed");
    expect(pickVisibleMetadata(null, "backoffice")).toEqual({});
    expect(pickVisibleMetadata(undefined, "portal")).toEqual({});
  });

  it("never allowlists secret/route keys (§9.4 boundary)", () => {
    for (const key of ["bot_token", "webhook_secret", "webhook_url", "sidecar_admin_token"]) {
      expect(METADATA_VISIBILITY[key]).toBeUndefined();
    }
  });
});

describe("audit read — domain guard", () => {
  it("accepts only portal|backoffice", () => {
    expect(isAuditDomain("portal")).toBe(true);
    expect(isAuditDomain("backoffice")).toBe(true);
    expect(isAuditDomain("members")).toBe(false);
    expect(isAuditDomain("")).toBe(false);
  });
});
