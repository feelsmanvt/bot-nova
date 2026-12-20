import crypto from "node:crypto";
import { ChannelType, OverwriteType, PermissionFlagsBits, Routes, type Guild, type GuildBasedChannel } from "discord.js";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { db } from "../../db";
import { getClient } from "../../bot/clientRef";
import type { ScheduledTask } from "../../core/scheduler";

export const CHANNEL_UNLOCK_TASK = "moderation.channel-unlock";

type LockableChannel = Extract<GuildBasedChannel, { type: ChannelType.GuildText | ChannelType.GuildAnnouncement }>;
type OverwriteState = "allow" | "deny" | "neutral";

interface SavedOverwrite {
  id: string;
  type: OverwriteType;
  state: OverwriteState;
}

interface LockRow {
  lock_token: string;
  previous: string;
}

export function isLockableChannel(channel: GuildBasedChannel | null): channel is LockableChannel {
  return !!channel && (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement);
}

export function setPermissionBit(
  current: { allow: bigint; deny: bigint },
  flag: bigint,
  state: OverwriteState,
): { allow: bigint; deny: bigint } {
  let allow = current.allow & ~flag;
  let deny = current.deny & ~flag;
  if (state === "allow") allow |= flag;
  if (state === "deny") deny |= flag;
  return { allow, deny };
}

function overwriteState(overwrite: { allow: { has: (flag: bigint) => boolean }; deny: { has: (flag: bigint) => boolean } } | undefined): OverwriteState {
  if (overwrite?.deny.has(PermissionFlagsBits.SendMessages)) return "deny";
  if (overwrite?.allow.has(PermissionFlagsBits.SendMessages)) return "allow";
  return "neutral";
}

function saveRow(guildId: string, channelId: string, token: string, previous: SavedOverwrite[]): void {
  db()
    .prepare("INSERT INTO channel_locks (guild_id, channel_id, lock_token, previous) VALUES (?, ?, ?, ?) ON CONFLICT(guild_id, channel_id) DO UPDATE SET lock_token = excluded.lock_token")
    .run(guildId, channelId, token, JSON.stringify(previous));
}

function currentBits(channel: LockableChannel, id: string): { allow: bigint; deny: bigint } {
  const overwrite = channel.permissionOverwrites.cache.get(id);
  return { allow: overwrite?.allow.bitfield ?? 0n, deny: overwrite?.deny.bitfield ?? 0n };
}

async function writeState(
  channel: LockableChannel,
  entry: SavedOverwrite,
  state: OverwriteState,
  bits: Map<string, { allow: bigint; deny: bigint }>,
  existing: Set<string>,
): Promise<void> {
  const current = bits.get(entry.id) ?? currentBits(channel, entry.id);
  const next = setPermissionBit(current, PermissionFlagsBits.SendMessages, state);
  if (next.allow === 0n && next.deny === 0n) {
    if (existing.has(entry.id)) {
      await channel.client.rest.delete(Routes.channelPermission(channel.id, entry.id));
      existing.delete(entry.id);
    }
  } else {
    await channel.client.rest.put(Routes.channelPermission(channel.id, entry.id), {
      body: { type: entry.type, allow: next.allow.toString(), deny: next.deny.toString() },
    });
    existing.add(entry.id);
  }
  bits.set(entry.id, next);
}

function cancelUnlock(guildId: string, channelId: string): void {
  cancelTasks(CHANNEL_UNLOCK_TASK, guildId, (payload) => payload.channelId === channelId);
}

export async function lockTextChannel(guild: Guild, channel: LockableChannel, durationMs: number | null): Promise<{ status: "locked" | "already_locked"; expiresAt: number | null }> {
  const row = db().prepare("SELECT lock_token, previous FROM channel_locks WHERE guild_id = ? AND channel_id = ?").get(guild.id, channel.id) as LockRow | undefined;
  const token = crypto.randomUUID();
  const expiresAt = durationMs === null ? null : Date.now() + durationMs;

  if (row) {
    saveRow(guild.id, channel.id, token, JSON.parse(row.previous) as SavedOverwrite[]);
    cancelUnlock(guild.id, channel.id);
    if (expiresAt !== null) scheduleTask(CHANNEL_UNLOCK_TASK, guild.id, expiresAt, { channelId: channel.id, token });
    return { status: "already_locked", expiresAt };
  }

  const everyoneId = guild.roles.everyone.id;
  const botId = guild.client.user.id;
  const targets = new Map<string, SavedOverwrite>();
  const everyone = channel.permissionOverwrites.cache.get(everyoneId);
  targets.set(everyoneId, { id: everyoneId, type: OverwriteType.Role, state: overwriteState(everyone) });
  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    if (overwrite.id !== botId && overwrite.allow.has(PermissionFlagsBits.SendMessages)) {
      targets.set(overwrite.id, { id: overwrite.id, type: overwrite.type, state: "allow" });
    }
  }
  const botOverwrite = channel.permissionOverwrites.cache.get(botId);
  targets.set(botId, { id: botId, type: OverwriteType.Member, state: overwriteState(botOverwrite) });
  const previous = [...targets.values()];
  saveRow(guild.id, channel.id, token, previous);

  const bits = new Map<string, { allow: bigint; deny: bigint }>();
  const existing = new Set(channel.permissionOverwrites.cache.keys());
  try {
    for (const entry of previous) {
      await writeState(channel, entry, entry.id === botId ? "allow" : "deny", bits, existing);
    }
  } catch (error) {
    try {
      for (const entry of previous) await writeState(channel, entry, entry.state, bits, existing);
      db().prepare("DELETE FROM channel_locks WHERE guild_id = ? AND channel_id = ?").run(guild.id, channel.id);
    } catch (restoreError) {
      throw new AggregateError([error, restoreError], `Échec du verrouillage et de la restauration de #${channel.name}.`);
    }
    throw error;
  }

  if (expiresAt !== null) scheduleTask(CHANNEL_UNLOCK_TASK, guild.id, expiresAt, { channelId: channel.id, token });
  return { status: "locked", expiresAt };
}

export async function unlockTextChannel(guild: Guild, channelId: string, expectedToken?: string): Promise<"unlocked" | "already_unlocked" | "stale" | "missing"> {
  const row = db().prepare("SELECT lock_token, previous FROM channel_locks WHERE guild_id = ? AND channel_id = ?").get(guild.id, channelId) as LockRow | undefined;
  if (!row) return "already_unlocked";
  if (expectedToken && row.lock_token !== expectedToken) return "stale";

  const channel = await guild.channels.fetch(channelId, { force: true });
  if (!isLockableChannel(channel)) {
    db().prepare("DELETE FROM channel_locks WHERE guild_id = ? AND channel_id = ?").run(guild.id, channelId);
    cancelUnlock(guild.id, channelId);
    return "missing";
  }

  const saved = JSON.parse(row.previous) as SavedOverwrite[];
  const bits = new Map<string, { allow: bigint; deny: bigint }>();
  const existing = new Set(channel.permissionOverwrites.cache.keys());
  for (const entry of saved) await writeState(channel, entry, entry.state, bits, existing);
  db().prepare("DELETE FROM channel_locks WHERE guild_id = ? AND channel_id = ? AND lock_token = ?").run(guild.id, channelId, row.lock_token);
  cancelUnlock(guild.id, channelId);
  return "unlocked";
}

export function setupChannelLocks(): void {
  registerTaskHandler(CHANNEL_UNLOCK_TASK, async (task: ScheduledTask) => {
    const guild = getClient()?.guilds.cache.get(task.guildId);
    if (!guild) throw new Error("Serveur indisponible pour le déverrouillage programmé.");
    await unlockTextChannel(guild, String(task.payload.channelId), String(task.payload.token));
  });
}
