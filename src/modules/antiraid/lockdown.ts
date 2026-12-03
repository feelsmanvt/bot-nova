import { ChannelType, GuildVerificationLevel, OverwriteType, PermissionFlagsBits, Routes, type Guild, type GuildBasedChannel, type PermissionOverwrites } from "discord.js";
import { db } from "../../db";
import { logger } from "../../core/logger";

export type OverwriteState = "allow" | "deny" | "neutral";

/** Etat d'une permission dans une surcharge de salon (exporte pour les tests). */
export function overwriteState(overwrite: Pick<PermissionOverwrites, "allow" | "deny"> | undefined, flag: bigint): OverwriteState {
  if (!overwrite) return "neutral";
  if (overwrite.deny.has(flag)) return "deny";
  if (overwrite.allow.has(flag)) return "allow";
  return "neutral";
}

const LOCK_FLAGS = {
  send: PermissionFlagsBits.SendMessages,
  threads: PermissionFlagsBits.SendMessagesInThreads,
  create: PermissionFlagsBits.CreatePublicThreads,
} as const;
const LOCK_MASK = LOCK_FLAGS.send | LOCK_FLAGS.threads | LOCK_FLAGS.create;

/**
 * Permissions @everyone a remettre au deverrouillage : on part de l'etat verrouille, on retire les trois
 * permissions touchees par le lockdown puis on remet leur etat d'avant. Les autres permissions du salon
 * (ajoutees pendant le raid ou deja la) restent intactes. Resultat 0/0 = l'override doit disparaitre.
 */
export function restoredBits(current: { allow: bigint; deny: bigint }, prev: Record<keyof typeof LOCK_FLAGS, OverwriteState>): { allow: bigint; deny: bigint } {
  let allow = current.allow & ~LOCK_MASK;
  let deny = current.deny & ~LOCK_MASK;
  for (const key of Object.keys(LOCK_FLAGS) as (keyof typeof LOCK_FLAGS)[]) {
    if (prev[key] === "allow") allow |= LOCK_FLAGS[key];
    if (prev[key] === "deny") deny |= LOCK_FLAGS[key];
  }
  return { allow, deny };
}

function lockable(channel: GuildBasedChannel): channel is Extract<GuildBasedChannel, { permissionOverwrites: unknown }> & { type: ChannelType } {
  return [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia].includes(channel.type) && "permissionOverwrites" in channel;
}

export interface RaidState {
  active: boolean;
  previousVerificationLevel: number | null;
  startedAt: number | null;
  reason: string | null;
}

export function getRaidState(guildId: string): RaidState {
  const row = db().prepare("SELECT * FROM raid_state WHERE guild_id = ?").get(guildId) as
    | { active: number; previous_verification_level: number | null; started_at: number | null; reason: string | null }
    | undefined;
  return {
    active: row?.active === 1,
    previousVerificationLevel: row?.previous_verification_level ?? null,
    startedAt: row?.started_at ?? null,
    reason: row?.reason ?? null,
  };
}

export function setRaidState(guildId: string, state: RaidState): void {
  db()
    .prepare(
      `INSERT INTO raid_state (guild_id, active, previous_verification_level, started_at, reason) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET active = excluded.active, previous_verification_level = excluded.previous_verification_level, started_at = excluded.started_at, reason = excluded.reason`,
    )
    .run(guildId, state.active ? 1 : 0, state.previousVerificationLevel, state.startedAt, state.reason);
}

/**
 * Verrouille les salons textuels : @everyone ne peut plus ecrire.
 * L'etat precedent de chaque salon est sauvegarde pour une restauration exacte.
 */
export async function lockChannels(guild: Guild, reason: string): Promise<number> {
  const everyone = guild.roles.everyone.id;
  const save = db().prepare("INSERT OR IGNORE INTO lockdown_state (guild_id, channel_id, previous) VALUES (?, ?, ?)");
  let locked = 0;
  for (const channel of guild.channels.cache.values()) {
    if (!lockable(channel) || !channel.manageable) continue;
    const current = channel.permissionOverwrites.cache.get(everyone);
    const previous = {
      send: overwriteState(current, PermissionFlagsBits.SendMessages),
      threads: overwriteState(current, PermissionFlagsBits.SendMessagesInThreads),
      create: overwriteState(current, PermissionFlagsBits.CreatePublicThreads),
    };
    if (previous.send === "deny") continue; // deja en lecture seule : rien a restaurer
    save.run(guild.id, channel.id, JSON.stringify(previous));
    try {
      await channel.permissionOverwrites.edit(everyone, { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false }, { reason });
      locked++;
    } catch (err) {
      logger.warn(`Lockdown impossible sur #${channel.name} :`, (err as Error).message);
    }
  }
  return locked;
}

export async function unlockChannels(guild: Guild, reason: string): Promise<number> {
  const rows = db().prepare("SELECT channel_id, previous FROM lockdown_state WHERE guild_id = ?").all(guild.id) as { channel_id: string; previous: string }[];
  let unlocked = 0;
  for (const row of rows) {
    const channel = guild.channels.cache.get(row.channel_id);
    if (channel && lockable(channel)) {
      const prev = JSON.parse(row.previous) as Record<"send" | "threads" | "create", OverwriteState>;
      const everyone = guild.roles.everyone.id;
      const current = channel.permissionOverwrites.cache.get(everyone);
      const next = restoredBits({ allow: current?.allow.bitfield ?? 0n, deny: current?.deny.bitfield ?? 0n }, prev);
      try {
        // Un seul appel REST, sans relire le cache (mis a jour plus tard par la Gateway) :
        // override vide -> on le supprime pour que le salon se resynchronise avec sa categorie.
        if (next.allow === 0n && next.deny === 0n) {
          if (current) await guild.client.rest.delete(Routes.channelPermission(channel.id, everyone), { reason });
        } else {
          await guild.client.rest.put(Routes.channelPermission(channel.id, everyone), {
            body: { type: OverwriteType.Role, allow: next.allow.toString(), deny: next.deny.toString() },
            reason,
          });
        }
        unlocked++;
      } catch (err) {
        logger.warn(`Deverrouillage impossible sur #${channel.name} :`, (err as Error).message);
      }
    }
    db().prepare("DELETE FROM lockdown_state WHERE guild_id = ? AND channel_id = ?").run(guild.id, row.channel_id);
  }
  return unlocked;
}

export async function raiseVerification(guild: Guild, reason: string): Promise<number | null> {
  const previous = guild.verificationLevel;
  if (previous >= GuildVerificationLevel.VeryHigh) return null;
  const ok = await guild
    .setVerificationLevel(GuildVerificationLevel.VeryHigh, reason)
    .then(() => true)
    .catch(() => false);
  return ok ? previous : null;
}
