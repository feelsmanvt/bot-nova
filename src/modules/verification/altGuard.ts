/**
 * Anti double compte par IP, pour la verification par lien (mode « web ») :
 * - a chaque verification reussie, l'IP est enregistree sous forme d'empreinte (HMAC, jamais en clair) ;
 * - un compte dont l'IP correspond a un compte banni du serveur est refuse (expulse) au captcha ;
 * - quand un compte est banni definitivement, les autres comptes du serveur avec la meme IP sont bannis aussi.
 */
import crypto from "node:crypto";
import { isIPv6 } from "node:net";
import type { Guild, User } from "discord.js";
import { config } from "../../config";
import { getGuildConfig, isModuleEnabled } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { contextFor } from "../../bot/context";
import { COLORS } from "../../bot/embeds";
import { db } from "../../db";
import { logCard, targetOf } from "../logs/card";
import { sendLogCard } from "../logs/send";
import { banUser } from "../moderation/actions";
import { listCases } from "../moderation/service";

/** Les empreintes plus anciennes sont effacees. */
export const IP_RETENTION_DAYS = 180;

/** IPv4 entiere ; IPv6 reduite a son prefixe /64 (la fin de l'adresse change souvent chez un meme abonne). */
export function normalizeIp(raw: string): string | null {
  let ip = String(raw ?? "").trim();
  if (!ip) return null;
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (!isIPv6(ip)) return ip;
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return full.slice(0, 4).map((h) => (parseInt(h || "0", 16) || 0).toString(16)).join(":") + "::/64";
}

export function hashIp(raw: string, secret = config.web.sessionSecret): string | null {
  const ip = normalizeIp(raw);
  return ip ? crypto.createHmac("sha256", secret).update(`ip:${ip}`).digest("hex") : null;
}

export function recordIp(guildId: string, userId: string, ipHash: string, now = Date.now()): void {
  const d = db();
  d.prepare("DELETE FROM verify_ips WHERE seen_at < ?").run(now - IP_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  d.prepare("INSERT INTO verify_ips (guild_id, user_id, ip_hash, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(guild_id, user_id, ip_hash) DO UPDATE SET seen_at = excluded.seen_at").run(
    guildId,
    userId,
    ipHash,
    now,
  );
}

/** Autres comptes de ce serveur deja vus avec une meme IP que ce compte (ou que cette empreinte). */
export function accountsSharingIp(guildId: string, userId: string, extraHash: string | null = null): string[] {
  const rows = db()
    .prepare(
      `SELECT DISTINCT b.user_id AS id FROM verify_ips b
       WHERE b.guild_id = ? AND b.user_id != ?
       AND (b.ip_hash IN (SELECT ip_hash FROM verify_ips WHERE guild_id = ? AND user_id = ?) OR b.ip_hash = ?)`,
    )
    .all(guildId, userId, guildId, userId, extraHash ?? "") as { id: string }[];
  return rows.map((r) => r.id);
}

function enabled(guildId: string): boolean {
  const cfg = getGuildConfig(guildId).verification;
  return isModuleEnabled(guildId, "verification") && cfg.mode === "web" && cfg.blockAlts !== false;
}

/**
 * Appele au moment de la verification web (captcha reussi), avant de donner l'acces.
 * Renvoie l'ID du compte banni si cette personne est un double compte (elle est alors expulsee).
 */
export async function checkAltAtVerification(guild: Guild, userId: string, ip: string | undefined): Promise<string | null> {
  if (!enabled(guild.id) || !ip) return null;
  const ipHash = hashIp(ip);
  if (!ipHash) return null;
  recordIp(guild.id, userId, ipHash);
  for (const otherId of accountsSharingIp(guild.id, userId, ipHash)) {
    const ban = await guild.bans.fetch(otherId).catch(() => null);
    if (!ban) continue;
    const member = await guild.members.fetch(userId).catch(() => null);
    const reason = `Double compte de ${ban.user.tag} (banni) : tentative de contournement de sanction`;
    if (member) await member.kick(reason).catch((err) => logger.warn(`Anti double compte : expulsion impossible de ${userId} :`, (err as Error).message));
    if (member) {
      await sendLogCard(
        guild,
        "moderation",
        logCard({ target: targetOf(member.user), color: COLORS.danger, headline: `<@${userId}> refusé à la vérification : même IP que <@${otherId}> (banni). Contournement de sanction.`, footer: [] }),
      );
    }
    return otherId;
  }
  return null;
}

/** Le ban est-il definitif ? (un ban temporaire du bot laisse un dossier « tempban » actif avec une fin). */
export function isPermanentBan(guildId: string, userId: string, now = Date.now()): boolean {
  const last = listCases(guildId, userId, 10).find((c) => c.type === "ban" || c.type === "tempban");
  return !(last?.type === "tempban" && last.active && last.expiresAt !== null && last.expiresAt > now);
}

const running = new Map<string, Promise<User[]>>();

/**
 * Ban definitif : bannit aussi les doubles comptes encore presents (meme IP a la verification web).
 * Appele par +ban (pour l'annoncer dans le salon) et par l'evenement de ban (bans faits a la main) :
 * le second appel attend le premier au lieu de bannir deux fois. Renvoie les comptes bannis.
 */
export function banAltsOf(guild: Guild, user: User, mainReason: string | null): Promise<User[]> {
  const key = `${guild.id}:${user.id}`;
  const pending = running.get(key);
  if (pending) return pending;
  const job = banAlts(guild, user, mainReason).finally(() => setTimeout(() => running.delete(key), 30_000).unref());
  running.set(key, job);
  return job;
}

/** Texte annonce pour un double compte banni en meme temps. */
export function altBanText(alt: { id: string }, main: { id: string }, mainReason: string | null): string {
  return `🚫 <@${alt.id}> a été banni en simultané (double compte de <@${main.id}>)${mainReason ? ` pour : ${mainReason}` : "."}`;
}

async function banAlts(guild: Guild, user: User, mainReason: string | null): Promise<User[]> {
  if (!enabled(guild.id) || !isPermanentBan(guild.id, user.id)) return [];
  const ctx = contextFor(guild.id);
  const banned: User[] = [];
  for (const otherId of accountsSharingIp(guild.id, user.id)) {
    const member = await guild.members.fetch(otherId).catch(() => null);
    if (!member || (await guild.bans.fetch(otherId).catch(() => null))) continue;
    try {
      const reason = `Double compte de ${user.tag}, banni en simultané${mainReason ? ` pour : ${mainReason}` : ""}`.slice(0, 500);
      await banUser(guild, member.user, guild.client.user.id, reason, ctx);
      await sendLogCard(
        guild,
        "moderation",
        logCard({
          target: targetOf(member.user),
          color: COLORS.danger,
          headline: altBanText(member, user, mainReason),
          block: reason,
          footer: [],
        }),
      );
      banned.push(member.user);
    } catch (err) {
      logger.warn(`Anti double compte : ban impossible de ${otherId} :`, (err as Error).message);
    }
  }
  return banned;
}
