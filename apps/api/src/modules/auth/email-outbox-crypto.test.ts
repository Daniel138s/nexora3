import { describe, expect, it } from "vitest";
import { decryptWithEmailOutboxKey, encryptWithEmailOutboxKey } from "./email-outbox-crypto.js";

const key = Buffer.from("nexora-test-email-outbox-key-32b".padEnd(32, "x")).toString("base64url");

describe("transactional email outbox encryption", () => {
  it("encrypts tokens at rest and decrypts them only with the same key", () => {
    const token = "one-time-verification-token-never-store-in-plaintext";
    const encrypted = encryptWithEmailOutboxKey(token, key);
    expect(encrypted).not.toContain(token);
    expect(decryptWithEmailOutboxKey(encrypted, key)).toBe(token);
  });

  it("rejects tampered payloads and a different encryption key", () => {
    const encrypted = encryptWithEmailOutboxKey("secret-token", key);
    const otherKey = Buffer.alloc(32, 0x42).toString("base64url");
    expect(() => decryptWithEmailOutboxKey(encrypted, otherKey)).toThrow();
    const tampered = `${encrypted.slice(0, -1)}${encrypted.endsWith("A") ? "B" : "A"}`;
    expect(() => decryptWithEmailOutboxKey(tampered, key)).toThrow();
  });
});
