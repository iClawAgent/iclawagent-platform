import { createDecipheriv, createHmac } from "node:crypto";
import { getEnvOrThrow } from "@iclawagent/shared";

const ALGO = "aes-256-gcm";
const IV_LEN = 12;
const TAG_LEN = 16;

function deriveDek(memberId: string): Buffer {
  const masterHex = getEnvOrThrow("ENCRYPTION_MASTER_KEY");
  const master = Buffer.from(masterHex, "hex");
  return createHmac("sha256", master).update(memberId).digest();
}

/**
 * Decrypts a base64-encoded AES-256-GCM ciphertext using a per-member DEK.
 * Mirror of portal-api's crypto.decrypt — the Orchestrator needs this to
 * serve decrypted BYOB bot tokens via its internal API.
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
