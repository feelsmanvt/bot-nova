import crypto from "node:crypto";
import { REST, Routes, type Client } from "discord.js";
import { config } from "../../config";
import { db } from "../../db";
import { logger } from "../../core/logger";
import { registerStrings } from "../../i18n";
import { createClient } from "../../bot/client";
import { commands } from "../../bot/registry";
import { assignGuild, releaseGuild } from "../../bot/routing";

registerStrings({ fr: { "module.whitelabel": "White-label" }, en: { "module.whitelabel": "White-label" }, es: { "module.whitelabel": "Marca blanca" } });

// ---- Chiffrement du token (AES-256-GCM, cle derivee de SESSION_SECRET) ----

function key(secret = config.web.sessionSecret): Buffer {
  return crypto.createHash("sha256").update(`nocturne-whitelabel:${secret}`).digest();
}

export function encryptToken(token: string, secret?: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(secret), iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function decryptToken(payload: string, secret?: string): string | null {
  try {
    const [iv, tag, data] = payload.split(".").map((p) => Buffer.from(p, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(secret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Forme d'un token de bot Discord (3 segments base64url). */
export function looksLikeToken(token: string): boolean {
  return /^[\w-]{20,}\.[\w-]{5,}\.[\w-]{20,}$/.test(token.trim());
}

// ---- Clients dedies ----

interface WlRow {
  guild_id: string;
  token: string;
  status_text: string;
  enabled: number;
}

const running = new Map<string, Client>();

export interface WhitelabelInfo {
  configured: boolean;
  enabled: boolean;
  statusText: string;
  online: boolean;
  botTag: string | null;
  botAvatar: string | null;
  botId: string | null;
}

export function whitelabelInfo(guildId: string): WhitelabelInfo {
  const row = db().prepare("SELECT * FROM whitelabel WHERE guild_id = ?").get(guildId) as WlRow | undefined;
  const client = running.get(guildId);
  return {
    configured: !!row,
    enabled: row?.enabled === 1,
    statusText: row?.status_text ?? "",
    online: !!client?.isReady(),
    botTag: client?.user?.tag ?? null,
    botAvatar: client?.user?.displayAvatarURL({ size: 128 }) ?? null,
    botId: client?.user?.id ?? null,
  };
}

async function deployFor(client: Client, guildId: string, token: string): Promise<void> {
  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(client.user!.id, guildId), { body: [...commands.values()].map((c) => c.data.toJSON()) });
}

export async function startWhitelabel(guildId: string): Promise<string | null> {
  await stopWhitelabel(guildId);
  const row = db().prepare("SELECT * FROM whitelabel WHERE guild_id = ? AND enabled = 1").get(guildId) as WlRow | undefined;
  if (!row) return null;
  const token = decryptToken(row.token);
  if (!token) return "Token illisible : enregistre-le à nouveau.";
  const client = createClient({ dedicatedGuildId: guildId, status: row.status_text });
  try {
    await client.login(token);
    await new Promise<void>((resolve, reject) => {
      if (client.isReady()) return resolve();
      client.once("clientReady", () => resolve());
      setTimeout(() => reject(new Error("Délai de connexion dépassé")), 20_000);
    });
    if (!client.guilds.cache.has(guildId)) {
      await client.destroy();
      return "Ce bot n'est pas sur le serveur : invite-le d'abord.";
    }
    running.set(guildId, client);
    assignGuild(guildId, client);
    await deployFor(client, guildId, token).catch((e) => logger.warn("White-label : commandes non déployées :", e.message));
    logger.info(`White-label actif sur ${guildId} (${client.user?.tag})`);
    return null;
  } catch (err) {
    await client.destroy().catch(() => null);
    return `Connexion impossible : ${(err as Error).message}`;
  }
}

export async function stopWhitelabel(guildId: string): Promise<void> {
  const client = running.get(guildId);
  running.delete(guildId);
  releaseGuild(guildId, client);
  await client?.destroy().catch(() => null);
}

export async function saveWhitelabel(guildId: string, input: { token?: string; statusText: string; enabled: boolean }): Promise<string | null> {
  const existing = db().prepare("SELECT token FROM whitelabel WHERE guild_id = ?").get(guildId) as { token: string } | undefined;
  const token = input.token?.trim();
  if (token && !looksLikeToken(token)) return "Ce token n'a pas le format d'un token de bot Discord.";
  if (!token && !existing) return "Renseigne le token du bot.";
  db()
    .prepare(
      `INSERT INTO whitelabel (guild_id, token, status_text, enabled, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET token = excluded.token, status_text = excluded.status_text, enabled = excluded.enabled, updated_at = excluded.updated_at`,
    )
    .run(guildId, token ? encryptToken(token) : existing!.token, input.statusText.slice(0, 120), input.enabled ? 1 : 0, Date.now());
  if (!input.enabled) {
    await stopWhitelabel(guildId);
    return null;
  }
  return startWhitelabel(guildId);
}

export async function deleteWhitelabel(guildId: string): Promise<void> {
  await stopWhitelabel(guildId);
  db().prepare("DELETE FROM whitelabel WHERE guild_id = ?").run(guildId);
}

/** Change le nom ou l'avatar du bot dedie (limites Discord : quelques changements par heure). */
export async function updateWhitelabelProfile(guildId: string, profile: { username?: string; avatarUrl?: string }): Promise<string | null> {
  const client = running.get(guildId);
  if (!client?.user) return "Le bot dédié n'est pas connecté.";
  try {
    if (profile.username) await client.user.setUsername(profile.username.slice(0, 32));
    if (profile.avatarUrl) await client.user.setAvatar(profile.avatarUrl);
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/** Relance tous les bots dedies actifs (appele au demarrage, apres la connexion du bot principal). */
export async function startAllWhitelabels(): Promise<void> {
  const rows = db().prepare("SELECT guild_id FROM whitelabel WHERE enabled = 1").all() as { guild_id: string }[];
  for (const r of rows) {
    const error = await startWhitelabel(r.guild_id);
    if (error) logger.warn(`White-label ${r.guild_id} : ${error}`);
  }
}

export async function stopAllWhitelabels(): Promise<void> {
  for (const guildId of [...running.keys()]) await stopWhitelabel(guildId);
}
