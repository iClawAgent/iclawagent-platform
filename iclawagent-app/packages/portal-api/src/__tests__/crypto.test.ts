import { describe, it, expect, vi, beforeEach } from "vitest";

vi.stubEnv(
  "ENCRYPTION_MASTER_KEY",
  "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
);

const { encrypt, decrypt } = await import("../services/crypto.js");

describe("crypto - AES-256-GCM per-member DEK", () => {
  const memberId = "member-abc-123";

  it("encrypt returns a base64 string", () => {
    const ciphertext = encrypt("hello world", memberId);
    expect(ciphertext).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });

  it("decrypt roundtrips correctly", () => {
    const plaintext = "my-secret-api-key-sk-12345";
    const encrypted = encrypt(plaintext, memberId);
    const decrypted = decrypt(encrypted, memberId);
    expect(decrypted).toBe(plaintext);
  });

  it("different members produce different ciphertexts", () => {
    const text = "same-plaintext";
    const enc1 = encrypt(text, "member-1");
    const enc2 = encrypt(text, "member-2");
    expect(enc1).not.toBe(enc2);
  });

  it("same member produces different ciphertexts (random IV)", () => {
    const text = "same-plaintext";
    const enc1 = encrypt(text, memberId);
    const enc2 = encrypt(text, memberId);
    expect(enc1).not.toBe(enc2);
  });

  it("decrypting with wrong memberId throws", () => {
    const encrypted = encrypt("secret", "member-A");
    expect(() => decrypt(encrypted, "member-B")).toThrow();
  });

  it("decrypting tampered ciphertext throws", () => {
    const encrypted = encrypt("secret", memberId);
    const buf = Buffer.from(encrypted, "base64");
    buf[buf.length - 1] ^= 0xff;
    const tampered = buf.toString("base64");
    expect(() => decrypt(tampered, memberId)).toThrow();
  });

  it("handles empty string encryption", () => {
    const encrypted = encrypt("", memberId);
    const decrypted = decrypt(encrypted, memberId);
    expect(decrypted).toBe("");
  });

  it("handles unicode text", () => {
    const text = "你好世界 🌍 héllo";
    const encrypted = encrypt(text, memberId);
    const decrypted = decrypt(encrypted, memberId);
    expect(decrypted).toBe(text);
  });
});
