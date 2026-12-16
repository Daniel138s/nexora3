import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";

const IV_BYTES = 12;
const TAG_BYTES = 16;

function keyFromEncoded(encoded: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(encoded)) throw new Error("Encryption key must be a 32-byte base64url value");
  const key = Buffer.from(encoded, "base64url");
  if (key.length !== 32) throw new Error("Encryption key must decode to exactly 32 bytes");
  return key;
}


/** AES-256-GCM payload format: base64url(iv || authTag || ciphertext). */
export function encryptWithEmailOutboxKey(token: string, encodedKey: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFromEncoded(encodedKey), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function decryptWithEmailOutboxKey(payload: string, encodedKey: string): string {
  const encoded = Buffer.from(payload, "base64url");
  if (!payload || encoded.toString("base64url") !== payload || encoded.length <= IV_BYTES + TAG_BYTES) throw new Error("Invalid encrypted email action token");
  const iv = encoded.subarray(0, IV_BYTES);
  const tag = encoded.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = encoded.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", keyFromEncoded(encodedKey), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function encryptEmailActionToken(token: string): string {
  const encoded = env.EMAIL_OUTBOX_ENCRYPTION_KEY;
  if (!encoded) throw new Error("EMAIL_OUTBOX_ENCRYPTION_KEY is not configured");
  return encryptWithEmailOutboxKey(token, encoded);
}

export function decryptEmailActionToken(payload: string): string {
  const encoded = env.EMAIL_OUTBOX_ENCRYPTION_KEY;
  if (!encoded) throw new Error("EMAIL_OUTBOX_ENCRYPTION_KEY is not configured");
  return decryptWithEmailOutboxKey(payload, encoded);
}
