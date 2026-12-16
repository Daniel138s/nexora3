import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import { env } from "../../config/env.js";
import { isSupportedPushEndpoint } from "./push-endpoint.js";

export type WebPushSubscription = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  kind?: string;
};

export class WebPushError extends Error {
  constructor(message: string, readonly statusCode?: number) {
    super(message);
    this.name = "WebPushError";
  }
}

export function isWebPushConfigured() {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

function base64url(value: Buffer | string) {
  return Buffer.from(value).toString("base64url");
}

function createVapidToken(endpoint: string) {
  const publicKey = env.VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) throw new WebPushError("Web Push is not configured");

  const url = new URL(endpoint);
  const header = base64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = base64url(JSON.stringify({
    aud: url.origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: env.VAPID_SUBJECT!,
  }));
  const unsigned = `${header}.${claims}`;
  const publicBytes = Buffer.from(publicKey, "base64url");
  const privateBytes = Buffer.from(privateKey, "base64url");
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: base64url(publicBytes.subarray(1, 33)),
    y: base64url(publicBytes.subarray(33, 65)),
    d: base64url(privateBytes),
  };
  const key = createPrivateKey({ key: jwk, format: "jwk" });
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${base64url(signature)}`;
}

/** RFC 8291 aes128gcm record encryption for a single Web Push payload. */
export function encryptWebPushPayload(
  subscription: Pick<WebPushSubscription, "p256dh" | "auth">,
  payload: string,
) {
  const uaPublic = Buffer.from(subscription.p256dh, "base64url");
  const authSecret = Buffer.from(subscription.auth, "base64url");
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length < 16) {
    throw new WebPushError("The stored push subscription keys are invalid");
  }

  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const sharedSecret = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const inputKeyMaterial = Buffer.from(hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));

  const salt = randomBytes(16);
  const contentKey = Buffer.from(hkdfSync("sha256", inputKeyMaterial, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", inputKeyMaterial, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  // 0x02 is the final-record delimiter required by aes128gcm.
  const plaintext = Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([2])]);
  const cipher = createCipheriv("aes-128-gcm", contentKey, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096, 0);
  const keyLength = Buffer.from([asPublic.length]);
  return Buffer.concat([salt, recordSize, keyLength, asPublic, ciphertext]);
}

export async function sendWebPush(
  subscription: WebPushSubscription,
  payload: PushPayload,
): Promise<{ statusCode: number }> {
  if (!isWebPushConfigured()) throw new WebPushError("Web Push is not configured");
  if (!isSupportedPushEndpoint(subscription.endpoint)) {
    throw new WebPushError("Unsupported browser push-service endpoint");
  }

  const body = encryptWebPushPayload(subscription, JSON.stringify(payload));
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
    headers: {
      Authorization: `vapid t=${createVapidToken(subscription.endpoint)}, k=${env.VAPID_PUBLIC_KEY}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body,
  });

  if (!response.ok && response.status !== 201 && response.status !== 202) {
    throw new WebPushError(`Push service rejected the notification (${response.status})`, response.status);
  }
  return { statusCode: response.status };
}
