import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encryptWebPushPayload } from "../../src/modules/push/web-push.js";
import { isLocalTimeDue } from "../../src/modules/push/push-time.js";
import { isSupportedPushEndpoint } from "../../src/modules/push/push-endpoint.js";

describe("Web Push encryption", () => {
  it("builds an aes128gcm record with the RFC 8291 header", () => {
    const receiver = createECDH("prime256v1");
    receiver.generateKeys();
    const authSecret = randomBytes(16);
    const payload = JSON.stringify({ title: "NEXORA", body: "Background message" });
    const encrypted = encryptWebPushPayload({
      p256dh: receiver.getPublicKey().toString("base64url"),
      auth: authSecret.toString("base64url"),
    }, payload);

    expect(encrypted.byteLength).toBeGreaterThan(Buffer.byteLength(payload) + 100);
    expect(encrypted.subarray(16, 20).readUInt32BE(0)).toBe(4096);
    expect(encrypted[20]).toBe(65);
    const senderPublic = encrypted.subarray(21, 86);
    expect(senderPublic[0]).toBe(4);

    // Decrypt the produced record as a user agent would, so this test checks
    // the actual RFC 8291 key schedule and ciphertext, not only its header.
    const salt = encrypted.subarray(0, 16);
    const sharedSecret = receiver.computeSecret(senderPublic);
    const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), receiver.getPublicKey(), senderPublic]);
    const inputKeyMaterial = Buffer.from(hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));
    const contentKey = Buffer.from(hkdfSync("sha256", inputKeyMaterial, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", inputKeyMaterial, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const ciphertext = encrypted.subarray(86, -16);
    const decipher = createDecipheriv("aes-128-gcm", contentKey, nonce);
    decipher.setAuthTag(encrypted.subarray(-16));
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    expect(plaintext.subarray(0, -1).toString("utf8")).toBe(payload);
    expect(plaintext.at(-1)).toBe(2);
  });

  it("rejects malformed subscription key material", () => {
    expect(() => encryptWebPushPayload({ p256dh: "bad", auth: "bad" }, "hello")).toThrow(/keys are invalid/i);
  });
});

describe("local-time scheduler", () => {
  it("fires at or after the configured wall-clock minute", () => {
    expect(isLocalTimeDue("07:59", "08:00")).toBe(false);
    expect(isLocalTimeDue("08:00", "08:00")).toBe(true);
    expect(isLocalTimeDue("08:01", "08:00")).toBe(true);
  });
});


describe("push endpoint validation", () => {
  it("accepts common browser push providers", () => {
    expect(isSupportedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isSupportedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isSupportedPushEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(isSupportedPushEndpoint("https://wns.notify.windows.com/wpush/v2/abc")).toBe(true);
  });

  it("rejects arbitrary hosts, credentials, non-HTTPS URLs and non-standard ports", () => {
    expect(isSupportedPushEndpoint("https://127.0.0.1/private")).toBe(false);
    expect(isSupportedPushEndpoint("https://attacker.example/collect")).toBe(false);
    expect(isSupportedPushEndpoint("https://user:pass@fcm.googleapis.com/send")).toBe(false);
    expect(isSupportedPushEndpoint("http://fcm.googleapis.com/send")).toBe(false);
    expect(isSupportedPushEndpoint("https://fcm.googleapis.com:8443/send")).toBe(false);
  });
});
