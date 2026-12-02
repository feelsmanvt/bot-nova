import crypto from "node:crypto";
import { config } from "../../config";

/**
 * Jeton signe (HMAC) pour la verification web : identifie le membre sans connexion OAuth2.
 * Format : base64url(guildId.userId.expiresAt).signature
 */
function sign(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createVerifyToken(guildId: string, userId: string, ttlMs = 15 * 60 * 1000, now = Date.now(), secret = config.web.sessionSecret): string {
  const payload = Buffer.from(`${guildId}.${userId}.${now + ttlMs}`).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export function readVerifyToken(token: string, now = Date.now(), secret = config.web.sessionSecret): { guildId: string; userId: string } | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !secret) return null;
  const expected = sign(payload, secret);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const [guildId, userId, expires] = Buffer.from(payload, "base64url").toString().split(".");
  if (!guildId || !userId || !(Number(expires) > now)) return null;
  return { guildId, userId };
}
