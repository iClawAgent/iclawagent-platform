import { describe, expect, it } from "vitest";
import { extractErrorCode } from "../api-error";

describe("extractErrorCode", () => {
  it("extracts a flat string error code (most portal-api routes)", () => {
    expect(extractErrorCode({ error: "no_running_instance" })).toBe(
      "no_running_instance",
    );
  });

  it("extracts a nested { code } error object (mobile-pairing domain errors)", () => {
    expect(
      extractErrorCode({ error: { code: "instance_not_running" } }),
    ).toBe("instance_not_running");
  });

  it("extracts nested codes for every mobile-pairing distinct UX error state", () => {
    for (const code of [
      "instance_not_running",
      "public_endpoint_missing",
      "setup_code_unsupported",
    ]) {
      expect(extractErrorCode({ error: { code } })).toBe(code);
    }
  });

  it("falls back to unknown_error when the body has no error field", () => {
    expect(extractErrorCode({})).toBe("unknown_error");
  });

  it("falls back to unknown_error when the body is null/undefined", () => {
    expect(extractErrorCode(null)).toBe("unknown_error");
    expect(extractErrorCode(undefined)).toBe("unknown_error");
  });

  it("falls back to unknown_error when error is an object without a string code", () => {
    expect(extractErrorCode({ error: { message: "oops" } })).toBe(
      "unknown_error",
    );
    expect(extractErrorCode({ error: { code: 500 } })).toBe("unknown_error");
  });
});
