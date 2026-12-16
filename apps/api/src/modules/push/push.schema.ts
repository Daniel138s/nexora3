import { createECDH } from "node:crypto";
import { z } from "zod";
import { isSupportedPushEndpoint } from "./push-endpoint.js";

const encodedKey = z.string().min(16).max(256).regex(/^[A-Za-z0-9_-]+$/);

export const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048).refine(isSupportedPushEndpoint, "Unsupported browser push-service endpoint"),
  keys: z.object({ p256dh: encodedKey, auth: encodedKey }).superRefine((keys, ctx) => {
    const publicKey = Buffer.from(keys.p256dh, "base64url");
    const authSecret = Buffer.from(keys.auth, "base64url");
    if (publicKey.length !== 65 || publicKey[0] !== 4) {
      ctx.addIssue({ code: "custom", path: ["p256dh"], message: "Push public key must be an uncompressed P-256 key" });
    } else {
      try {
        const verifier = createECDH("prime256v1");
        verifier.generateKeys();
        verifier.computeSecret(publicKey);
      } catch {
        ctx.addIssue({ code: "custom", path: ["p256dh"], message: "Push public key is not a valid P-256 point" });
      }
    }
    if (authSecret.length < 16) {
      ctx.addIssue({ code: "custom", path: ["auth"], message: "Push authentication secret must be at least 16 bytes" });
    }
  }).strict(),
  expirationTime: z.number().int().positive().max(8_640_000_000_000_000).nullable().optional(),
}).strict();

export const unsubscribeSchema = z.object({ endpoint: z.string().url().max(2048) }).strict();
export type SubscribeInput = z.infer<typeof subscribeSchema>;
