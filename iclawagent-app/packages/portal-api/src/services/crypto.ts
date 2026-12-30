import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import { getEnvOrThrow } from "@iclawagent/shared";

const ALGO = "aes-256-gcm";
const IV_LEN = 12;
const TAG_LEN = 16;

/**
 * Derives a per-member DEK from the master key + memberId.
 * HMAC-SHA256(masterKey, memberId) produces a 32-byte key.
 */
function deriveDek(memberId: string): Buffer {
  const masterHex = getEnvOrThrow("ENCRYPTION_MASTER_KEY");
  const master = Buffer.from(masterHex, "hex");
  return createHmac("sha256", master).update(memberId).digest();
}

/**
 * Encrypts plaintext with AES-256-GCM using a per-member DEK.
 * Returns base64-encoded string: iv || ciphertext || authTag
 */
export function encrypt(plaintext: string, memberId: string): string {
  const dek = deriveDek(memberId);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, dek, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, encrypted, tag]).toString("base64");
}

/**
 * Decrypts a base64-encoded AES-256-GCM ciphertext using a per-member DEK.
 */
export function decrypt(cipherB64: string, memberId: string): string {
  const dek = deriveDek(memberId);
  const buf = Buffer.from(cipherB64, "base64");
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(buf.length - TAG_LEN);
  const ciphertext = buf.subarray(IV_LEN, buf.length - TAG_LEN);
  const decipher = createDecipheriv(ALGO, dek, iv);
  decipher.setAuthTag(tag);
  return decipher.update(ciphertext).toString("utf8") + decipher.final("utf8");
}
