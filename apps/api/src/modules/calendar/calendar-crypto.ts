import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";

const IV_BYTES = 12;
const TAG_BYTES = 16;

function keyFromEncoded(encoded: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(encoded)) {
    throw new Error("Integration token encryption key must be a 32-byte base64url value");
  }
  const key = Buffer.from(encoded, "base64url");
  if (key.length !== 32) throw new Error("INTEGRATION_TOKEN_ENCRYPTION_KEY must decode to 32 bytes");
  return key;
}

/** AES-256-GCM: base64url(iv || authTag || ciphertext). */
export function encryptIntegrationSecretWithKey(value: string, encodedKey: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFromEncoded(encodedKey), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function decryptIntegrationSecretWithKey(payload: string, encodedKey: string): string {
  const encoded = Buffer.from(payload, "base64url");
  if (encoded.length <= IV_BYTES + TAG_BYTES) throw new Error("Invalid encrypted integration secret");
  const iv = encoded.subarray(0, IV_BYTES);
  const tag = encoded.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = encoded.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", keyFromEncoded(encodedKey), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function encryptIntegrationSecret(value: string): string {
  const key = env.INTEGRATION_TOKEN_ENCRYPTION_KEY;
  if (!key) throw new Error("INTEGRATION_TOKEN_ENCRYPTION_KEY is not configured");
  return encryptIntegrationSecretWithKey(value, key);
}

export function decryptIntegrationSecret(payload: string): string {
  const key = env.INTEGRATION_TOKEN_ENCRYPTION_KEY;
  if (!key) throw new Error("INTEGRATION_TOKEN_ENCRYPTION_KEY is not configured");
  return decryptIntegrationSecretWithKey(payload, key);
}

export function hashOAuthState(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

export function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}
