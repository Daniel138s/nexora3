import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPkcePair, decryptIntegrationSecretWithKey, encryptIntegrationSecretWithKey, hashOAuthState } from "../../src/modules/calendar/calendar-crypto.js";

describe("calendar OAuth cryptography", () => {
  it("encrypts and decrypts provider secrets with authenticated encryption", () => {
    const key = randomBytes(32).toString("base64url");
    const encrypted = encryptIntegrationSecretWithKey("refresh-token-value", key);
    expect(encrypted).not.toContain("refresh-token-value");
    expect(decryptIntegrationSecretWithKey(encrypted, key)).toBe("refresh-token-value");
    expect(() => decryptIntegrationSecretWithKey(encrypted, randomBytes(32).toString("base64url"))).toThrow();
  });

  it("generates an S256 PKCE challenge and hashes OAuth state before persistence", () => {
    const pair = createPkcePair();
    expect(pair.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pair.challenge).toBe(createHash("sha256").update(pair.verifier).digest("base64url"));
    expect(hashOAuthState("state-value")).toHaveLength(64);
    expect(hashOAuthState("state-value")).not.toBe("state-value");
  });
});
