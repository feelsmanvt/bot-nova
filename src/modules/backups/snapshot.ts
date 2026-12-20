import crypto from "node:crypto";
import { ChannelType, OverwriteType, PermissionsBitField, type Guild, type NonThreadGuildBasedChannel } from "discord.js";
import { db } from "../../db";
import { logger } from "../../core/logger";

/** Format d'une sauvegarde (references internes = anciens IDs, remappes a la restauration). */
export interface Snapshot {
  version: 1;
  guild: {
    name: string;
    verificationLevel: number;
    explicitContentFilter: number;
    defaultMessageNotifications: number;
    afkTimeout: number;
    afkChannel: string | null;
    systemChannel: string | null;
  };
  /** ID du role @everyone (= ID du serveur) d'origine, pour remapper ses surcharges. */
  everyoneRef: string;
  everyonePermissions: string;
  roles: { ref: string; name: string; color: number; hoist: boolean; mentionable: boolean; permissions: string; position: number }[];
  channels: {
    ref: string;
    name: string;
    type: number;
    parent: string | null;
    position: number;
    topic: string | null;
    nsfw: boolean;
    rateLimitPerUser: number;
    bitrate: number | null;
    userLimit: number | null;
    overwrites: { role: string; allow: string; deny: string }[];
  }[];
}

export interface SnapshotDiff {
  roles: { created: string[]; removed: string[]; changed: string[] };
  channels: { created: string[]; removed: string[]; changed: string[] };
  settingsChanged: string[];
}

export function compareSnapshots(saved: Snapshot, current: Snapshot): SnapshotDiff {
  const compareNamed = <T extends { name: string }>(oldItems: T[], newItems: T[], describe: (item: T) => string, fields: (oldItem: T, newItem: T) => boolean) => {
    const oldByName = new Map(oldItems.map((item) => [item.name, item]));
    const newByName = new Map(newItems.map((item) => [item.name, item]));
    const created = oldItems.filter((item) => !newByName.has(item.name)).map(describe);
    const removed = newItems.filter((item) => !oldByName.has(item.name)).map(describe);
    const changed: string[] = [];
    for (const [name, oldItem] of oldByName) {
      const newItem = newByName.get(name);
      if (newItem && fields(oldItem, newItem)) changed.push(name);
    }
    return { created, removed, changed };
  };
  const roles = compareNamed(
    saved.roles,
    current.roles,
    (role) => role.name,
    (a, b) => a.color !== b.color || a.hoist !== b.hoist || a.mentionable !== b.mentionable || a.permissions !== b.permissions,
  );
  const channels = compareNamed(
    saved.channels,
    current.channels,
    (channel) => `${channel.name} (${channel.type})`,
    (a, b) => a.type !== b.type || a.parent !== b.parent || a.topic !== b.topic || a.nsfw !== b.nsfw || a.rateLimitPerUser !== b.rateLimitPerUser
      || a.bitrate !== b.bitrate || a.userLimit !== b.userLimit || JSON.stringify(a.overwrites) !== JSON.stringify(b.overwrites),
  );
  const settingsChanged = [
    ...(saved.guild.name !== current.guild.name ? ["Server name"] : []),
    ...(saved.guild.verificationLevel !== current.guild.verificationLevel ? ["Verification level"] : []),
    ...(saved.guild.explicitContentFilter !== current.guild.explicitContentFilter ? ["Explicit content filter"] : []),
    ...(saved.guild.defaultMessageNotifications !== current.guild.defaultMessageNotifications ? ["Default notifications"] : []),
    ...(saved.guild.afkTimeout !== current.guild.afkTimeout ? ["AFK timeout"] : []),
    ...(saved.guild.afkChannel !== current.guild.afkChannel ? ["AFK channel"] : []),
    ...(saved.guild.systemChannel !== current.guild.systemChannel ? ["System channel"] : []),
  ];
  return { roles, channels, settingsChanged };
}

export const SUPPORTED_CHANNEL_TYPES = [ChannelType.GuildCategory, ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice, ChannelType.GuildForum];

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function generateCode(): string {
  let code = "";
  for (let i = 0; i < 10; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}

/** Verifie la structure d'une sauvegarde lue en base. */
export function isSnapshot(data: unknown): data is Snapshot {
  const s = data as Snapshot;
  return !!s && s.version === 1 && typeof s.guild?.name === "string" && Array.isArray(s.roles) && Array.isArray(s.channels) && typeof s.everyonePermissions === "string" && typeof s.everyoneRef === "string";
}

/** Retire les permissions que le bot ne possede pas (Discord refuserait de les accorder). */
export function maskPermissions(bits: string, allowed: bigint): bigint {
  return BigInt(bits) & allowed;
}

/** Ordre de creation des roles : du plus haut au plus bas (chaque role cree arrive tout en bas). */
export function rolesInCreationOrder(roles: Snapshot["roles"]): Snapshot["roles"] {
  return [...roles].sort((a, b) => b.position - a.position);
}

/** Categories d'abord, puis les autres salons, chacun dans l'ordre de position. */
export function channelsInCreationOrder(channels: Snapshot["channels"]): Snapshot["channels"] {
  const isCat = (c: Snapshot["channels"][number]) => c.type === ChannelType.GuildCategory;
  return [...channels].sort((a, b) => Number(isCat(b)) - Number(isCat(a)) || a.position - b.position);
}

export function createSnapshot(guild: Guild): Snapshot {
  const roles = guild.roles.cache
    .filter((r) => r.id !== guild.id && !r.managed)
    .map((r) => ({ ref: r.id, name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions.bitfield.toString(), position: r.position }));
  const channels = guild.channels.cache
    .filter((c): c is NonThreadGuildBasedChannel => !c.isThread() && SUPPORTED_CHANNEL_TYPES.includes(c.type))
    .map((c) => ({
      ref: c.id,
      name: c.name,
      type: c.type,
      parent: c.parentId,
      position: c.rawPosition,
      topic: "topic" in c ? ((c.topic as string | null) ?? null) : null,
      nsfw: "nsfw" in c ? Boolean(c.nsfw) : false,
      rateLimitPerUser: "rateLimitPerUser" in c ? Number(c.rateLimitPerUser ?? 0) : 0,
      bitrate: "bitrate" in c ? Number(c.bitrate) : null,
      userLimit: "userLimit" in c ? Number(c.userLimit) : null,
      overwrites: c.permissionOverwrites.cache
        .filter((o) => o.type === OverwriteType.Role)
        .map((o) => ({ role: o.id, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() })),
    }));
  return {
    version: 1,
    guild: {
      name: guild.name,
      verificationLevel: guild.verificationLevel,
      explicitContentFilter: guild.explicitContentFilter,
      defaultMessageNotifications: guild.defaultMessageNotifications,
      afkTimeout: guild.afkTimeout,
      afkChannel: guild.afkChannelId,
      systemChannel: guild.systemChannelId,
    },
    everyoneRef: guild.id,
    everyonePermissions: guild.roles.everyone.permissions.bitfield.toString(),
    roles,
    channels,
  };
}

// ---- Stockage ----

export interface BackupInfo {
  code: string;
  guildId: string;
  guildName: string;
  createdBy: string;
  createdAt: number;
  roles: number;
  channels: number;
}

export function saveBackup(guild: Guild, createdBy: string): BackupInfo {
  const snapshot = createSnapshot(guild);
  let code = generateCode();
  while (db().prepare("SELECT 1 FROM backups WHERE code = ?").get(code)) code = generateCode();
  const now = Date.now();
  db().prepare("INSERT INTO backups (code, guild_id, guild_name, created_by, created_at, data) VALUES (?, ?, ?, ?, ?, ?)").run(code, guild.id, guild.name, createdBy, now, JSON.stringify(snapshot));
  return { code, guildId: guild.id, guildName: guild.name, createdBy, createdAt: now, roles: snapshot.roles.length, channels: snapshot.channels.length };
}

export function getBackup(code: string): { info: BackupInfo; snapshot: Snapshot } | null {
  const row = db().prepare("SELECT * FROM backups WHERE code = ?").get(code.toUpperCase()) as
    | { code: string; guild_id: string; guild_name: string; created_by: string; created_at: number; data: string }
    | undefined;
  if (!row) return null;
  const snapshot = JSON.parse(row.data);
  if (!isSnapshot(snapshot)) return null;
  return {
    info: { code: row.code, guildId: row.guild_id, guildName: row.guild_name, createdBy: row.created_by, createdAt: row.created_at, roles: snapshot.roles.length, channels: snapshot.channels.length },
    snapshot,
  };
}

export function listBackups(guildId: string): BackupInfo[] {
  const rows = db().prepare("SELECT code FROM backups WHERE guild_id = ? ORDER BY created_at DESC LIMIT 25").all(guildId) as { code: string }[];
  return rows.map((r) => getBackup(r.code)?.info).filter((b): b is BackupInfo => !!b);
}

export function deleteBackup(code: string): boolean {
  return Number(db().prepare("DELETE FROM backups WHERE code = ?").run(code.toUpperCase()).changes) > 0;
}

// ---- Restauration ----

export interface RestoreOptions {
  roles: boolean;
  channels: boolean;
  settings: boolean;
  /** Supprime d'abord les roles et salons existants (restauration complete). */
  wipe: boolean;
}

export interface RestoreReport {
  rolesCreated: number;
  channelsCreated: number;
  deleted: number;
  errors: number;
}

export async function restoreSnapshot(guild: Guild, snapshot: Snapshot, options: RestoreOptions, reason: string): Promise<RestoreReport> {
  const me = guild.members.me!;
  const allowed = me.permissions.bitfield;
  const report: RestoreReport = { rolesCreated: 0, channelsCreated: 0, deleted: 0, errors: 0 };
  const fail = (what: string, err: unknown) => {
    report.errors++;
    logger.warn(`Restauration ${what} :`, (err as Error).message);
  };

  if (options.wipe) {
    if (options.channels) {
      for (const channel of guild.channels.cache.values()) {
        if (channel.isThread() || !channel.deletable) continue;
        await channel.delete(reason).then(() => report.deleted++, (e) => fail(`suppression #${channel.name}`, e));
      }
    }
    if (options.roles) {
      for (const role of guild.roles.cache.values()) {
        if (role.id === guild.id || role.managed || !role.editable) continue;
        await role.delete(reason).then(() => report.deleted++, (e) => fail(`suppression @${role.name}`, e));
      }
    }
  }

  // Ancien ID -> nouvel ID ; le @everyone d'origine devient celui de ce serveur.
  const roleMap = new Map<string, string>([[snapshot.everyoneRef, guild.id]]);

  if (options.roles) {
    await guild.roles.everyone.setPermissions(maskPermissions(snapshot.everyonePermissions, allowed), reason).catch((e) => fail("@everyone", e));
    for (const r of rolesInCreationOrder(snapshot.roles)) {
      const existing = !options.wipe ? guild.roles.cache.find((x) => x.name === r.name && !x.managed) : undefined;
      if (existing) {
        roleMap.set(r.ref, existing.id);
        continue;
      }
      try {
        const created = await guild.roles.create({
          name: r.name,
          colors: { primaryColor: r.color },
          hoist: r.hoist,
          mentionable: r.mentionable,
          permissions: new PermissionsBitField(maskPermissions(r.permissions, allowed)),
          reason,
        });
        roleMap.set(r.ref, created.id);
        report.rolesCreated++;
      } catch (e) {
        fail(`role @${r.name}`, e);
      }
    }
  } else {
    for (const r of snapshot.roles) {
      const existing = guild.roles.cache.find((x) => x.name === r.name);
      if (existing) roleMap.set(r.ref, existing.id);
    }
  }

  const channelMap = new Map<string, string>();
  if (options.channels) {
    for (const c of channelsInCreationOrder(snapshot.channels)) {
      const overwrites = c.overwrites
        .map((o) => {
          const id = roleMap.get(o.role);
          return id ? { id, allow: maskPermissions(o.allow, allowed), deny: maskPermissions(o.deny, allowed), type: OverwriteType.Role } : null;
        })
        .filter((o): o is NonNullable<typeof o> => o !== null);
      try {
        const created = await guild.channels.create({
          name: c.name,
          type: c.type as ChannelType.GuildText,
          parent: c.parent ? (channelMap.get(c.parent) ?? null) : null,
          topic: c.topic ?? undefined,
          nsfw: c.nsfw,
          rateLimitPerUser: c.rateLimitPerUser || undefined,
          bitrate: c.bitrate ? Math.min(c.bitrate, guild.maximumBitrate) : undefined,
          userLimit: c.userLimit ?? undefined,
          permissionOverwrites: overwrites,
          reason,
        } as Parameters<Guild["channels"]["create"]>[0]);
        channelMap.set(c.ref, created.id);
        report.channelsCreated++;
      } catch (e) {
        fail(`salon #${c.name}`, e);
      }
    }
  }

  if (options.settings) {
    await guild
      .edit({
        verificationLevel: snapshot.guild.verificationLevel,
        explicitContentFilter: snapshot.guild.explicitContentFilter,
        defaultMessageNotifications: snapshot.guild.defaultMessageNotifications,
        afkTimeout: snapshot.guild.afkTimeout,
        afkChannel: snapshot.guild.afkChannel ? (channelMap.get(snapshot.guild.afkChannel) ?? null) : null,
        systemChannel: snapshot.guild.systemChannel ? (channelMap.get(snapshot.guild.systemChannel) ?? null) : null,
        reason,
      })
      .catch((e) => fail("parametres", e));
  }
  return report;
}

