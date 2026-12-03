import { AuditLogEvent, type Guild, type GuildMember, type PartialGuildMember } from "discord.js";
import { formatDuration } from "../../core/duration";
import { getGuildConfig, type LogCategory } from "../../core/guildConfig";
import { passesFilter, type FilterMode } from "../../core/filters";
import { COLORS } from "../../bot/embeds";
import { contextFor } from "../../bot/context";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";
import { logCard, targetOf, type CardInput } from "./card";
import { sendLogCard } from "./send";

function ignored(guild: Guild, channelId: string | null): boolean {
  const cfg = getGuildConfig(guild.id).logs;
  return !!channelId && !passesFilter([channelId], cfg.ignoredChannels, cfg.ignoredChannelsMode);
}

/** Retrouve l'auteur d'une action via le journal d'audit (best effort, quelques secondes de marge). */
async function auditExecutor(guild: Guild, type: AuditLogEvent, targetId: string): Promise<string | null> {
  const logs = await guild.fetchAuditLogs({ type, limit: 5 }).catch(() => null);
  const entry = logs?.entries.find((e) => (e.target as { id?: string } | null)?.id === targetId && Date.now() - e.createdTimestamp < 10_000);
  return entry?.executorId ?? null;
}

const send = (guild: Guild, category: LogCategory, input: CardInput) => sendLogCard(guild, category, logCard(input));

/** Carte sans membre cible : nom et icone du serveur en en-tete. */
const serverHeader = (guild: Guild) => ({ title: guild.name, thumbnailUrl: guild.iconURL({ size: 256 }) });

/** Carte des actions serveur : l'auteur (journal d'audit) en en-tete s'il est connu. */
async function executorHeader(guild: Guild, executorId: string | null) {
  const user = executorId ? await guild.client.users.fetch(executorId).catch(() => null) : null;
  return user ? { target: targetOf(user) } : serverHeader(guild);
}

export const logsModule: BotModule = {
  id: "logs",
  toggleable: true,
  commands: [],
  events: [
    // ---- Messages ----
    defineEvent({
      event: "messageDelete",
      async run(_c, message) {
        if (!message.guild || message.author?.bot || ignored(message.guild, message.channelId)) return;
        const { t } = contextFor(message.guild.id);
        const files = message.attachments?.map((a) => a.url) ?? [];
        await send(message.guild, "messages", {
          ...(message.author ? { target: targetOf(message.author) } : serverHeader(message.guild)),
          color: COLORS.danger,
          headline: `🗑️ **${t("logs.message.deleted")}** ${t("logs.in", { channel: `<#${message.channelId}>` })} :`,
          block: message.content || t("logs.message.unknownContent"),
          lines: files.length ? [`**${t("logs.message.attachments")}**`, ...files.slice(0, 5)] : [],
          footer: [`🆔 \`${message.id}\``],
        });
      },
    }),
    defineEvent({
      event: "messageUpdate",
      async run(_c, before, after) {
        if (!after.guild || after.author?.bot || ignored(after.guild, after.channelId)) return;
        if (before.content === after.content) return; // simple chargement d'embed
        const { t } = contextFor(after.guild.id);
        await send(after.guild, "messages", {
          ...(after.author ? { target: targetOf(after.author) } : serverHeader(after.guild)),
          color: COLORS.warning,
          headline: `✏️ **${t("logs.message.edited")}** ${t("logs.in", { channel: `<#${after.channelId}>` })} ([${t("logs.jump")}](${after.url})) :`,
          blocks: [
            { label: t("logs.before"), text: before.content || t("logs.message.unknownContent") },
            { label: t("logs.after"), text: after.content || "—" },
          ],
          footer: [`🆔 \`${after.id}\``],
        });
      },
    }),
    defineEvent({
      event: "messageDeleteBulk",
      async run(_c, messages, channel) {
        if (ignored(channel.guild, channel.id)) return;
        const { t } = contextFor(channel.guild.id);
        await send(channel.guild, "messages", {
          ...serverHeader(channel.guild),
          color: COLORS.danger,
          headline: t("logs.message.bulk", { count: messages.size, channel: `<#${channel.id}>` }),
          footer: [],
        });
      },
    }),

    // ---- Membres ----
    defineEvent({
      event: "guildMemberAdd",
      async run(_c, member) {
        const { t } = contextFor(member.guild.id);
        const age = Date.now() - member.user.createdTimestamp;
        const lines = [
          `**${t("logs.member.accountAge")}** : ${formatDuration(age)} (<t:${Math.floor(member.user.createdTimestamp / 1000)}:D>)`,
          `**${t("logs.member.count")}** : ${member.guild.memberCount}`,
        ];
        if (age < 7 * 24 * 60 * 60 * 1000) lines.push(`⚠️ ${t("logs.member.newAccount")}`);
        await send(member.guild, "members", { target: targetOf(member.user), color: COLORS.success, headline: `📥 **${t("logs.member.joined")}**`, lines, footer: [] });
      },
    }),
    defineEvent({
      event: "guildMemberRemove",
      async run(_c, member) {
        const { t } = contextFor(member.guild.id);
        const roles = member.roles?.cache.filter((r) => r.id !== member.guild.id).map((r) => `<@&${r.id}>`) ?? [];
        const lines: string[] = [];
        if (member.joinedTimestamp) lines.push(`**${t("logs.member.stayed")}** : ${formatDuration(Date.now() - member.joinedTimestamp)}`);
        if (roles.length) lines.push(`**${t("logs.member.roles")}** : ${roles.slice(0, 30).join(" ")}`);
        await send(member.guild, "members", { target: targetOf(member.user), color: COLORS.danger, headline: `📤 **${t("logs.member.left")}**`, lines, footer: [] });
      },
    }),
    defineEvent({
      event: "guildMemberUpdate",
      async run(_c, before: GuildMember | PartialGuildMember, after: GuildMember) {
        if (before.partial) return;
        const { t } = contextFor(after.guild.id);
        const target = { ...targetOf(after.user), avatarUrl: after.displayAvatarURL({ size: 256 }) };
        const added = after.roles.cache.filter((r) => !before.roles.cache.has(r.id));
        const removed = before.roles.cache.filter((r) => !after.roles.cache.has(r.id));
        if (added.size || removed.size) {
          const lines: string[] = [];
          if (added.size) lines.push(`➕ **${t("logs.added")}** : ${added.map((r) => `<@&${r.id}>`).join(" ")}`);
          if (removed.size) lines.push(`➖ **${t("logs.removed")}** : ${removed.map((r) => `<@&${r.id}>`).join(" ")}`);
          const executor = await auditExecutor(after.guild, AuditLogEvent.MemberRoleUpdate, after.id);
          await send(after.guild, "members", {
            target,
            color: COLORS.info,
            headline: `🎭 **${t("logs.member.rolesChanged")}**`,
            lines,
            footer: executor ? [`${t("logs.by")} : <@${executor}>`] : [],
          });
        }
        if (before.nickname !== after.nickname) {
          await send(after.guild, "members", {
            target,
            color: COLORS.info,
            headline: `🏷️ **${t("logs.member.nickname")}**`,
            blocks: [
              { label: t("logs.before"), text: before.nickname ?? "—" },
              { label: t("logs.after"), text: after.nickname ?? "—" },
            ],
            footer: [],
          });
        }
        if (before.avatar !== after.avatar) {
          await send(after.guild, "members", { target, color: COLORS.info, headline: `🖼️ **${t("logs.member.serverAvatar")}**`, footer: [] });
        }
      },
    }),
    defineEvent({
      event: "userUpdate",
      async run(client, before, after) {
        const avatarChanged = !before.partial && before.avatar !== after.avatar;
        const nameChanged = !before.partial && before.username !== after.username;
        if (!avatarChanged && !nameChanged) return;
        for (const guild of client.guilds.cache.values()) {
          if (!guild.members.cache.has(after.id)) continue;
          const { t } = contextFor(guild.id);
          await send(guild, "members", {
            target: targetOf(after),
            color: COLORS.info,
            headline: nameChanged ? `🏷️ **${t("logs.member.username")}**` : `🖼️ **${t("logs.member.avatar")}**`,
            blocks: nameChanged
              ? [
                  { label: t("logs.before"), text: before.username ?? "—" },
                  { label: t("logs.after"), text: after.username },
                ]
              : [],
            footer: [],
          });
        }
      },
    }),

    // ---- Vocal ----
    defineEvent({
      event: "voiceStateUpdate",
      async run(_c, before, after) {
        const member = after.member ?? before.member;
        if (!member || member.user.bot || before.channelId === after.channelId) return;
        const { t } = contextFor(after.guild.id);
        let text: string;
        if (!before.channelId) text = t("logs.voice.joined", { user: `<@${member.id}>`, channel: `<#${after.channelId}>` });
        else if (!after.channelId) text = t("logs.voice.left", { user: `<@${member.id}>`, channel: `<#${before.channelId}>` });
        else text = t("logs.voice.moved", { user: `<@${member.id}>`, from: `<#${before.channelId}>`, to: `<#${after.channelId}>` });
        await send(after.guild, "voice", { target: { ...targetOf(member.user), avatarUrl: member.displayAvatarURL({ size: 256 }) }, color: COLORS.info, headline: text, footer: [] });
      },
    }),

    // ---- Serveur ----
    defineEvent({
      event: "channelCreate",
      async run(_c, channel) {
        const { t } = contextFor(channel.guild.id);
        const executor = await auditExecutor(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
        await send(channel.guild, "server", {
          ...(await executorHeader(channel.guild, executor)),
          color: COLORS.success,
          headline: `📁 ${t("logs.server.channelCreated", { channel: `<#${channel.id}> (${channel.name})`, by: executor ? `<@${executor}>` : "?" })}`,
          footer: [`🆔 \`${channel.id}\``],
        });
      },
    }),
    defineEvent({
      event: "channelDelete",
      async run(_c, channel) {
        if (channel.isDMBased()) return;
        const { t } = contextFor(channel.guild.id);
        const executor = await auditExecutor(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
        await send(channel.guild, "server", {
          ...(await executorHeader(channel.guild, executor)),
          color: COLORS.danger,
          headline: `🗑️ ${t("logs.server.channelDeleted", { channel: channel.name, by: executor ? `<@${executor}>` : "?" })}`,
          footer: [`🆔 \`${channel.id}\``],
        });
      },
    }),
    defineEvent({
      event: "roleCreate",
      async run(_c, role) {
        const { t } = contextFor(role.guild.id);
        const executor = await auditExecutor(role.guild, AuditLogEvent.RoleCreate, role.id);
        await send(role.guild, "server", {
          ...(await executorHeader(role.guild, executor)),
          color: COLORS.success,
          headline: `🎭 ${t("logs.server.roleCreated", { role: `<@&${role.id}>`, by: executor ? `<@${executor}>` : "?" })}`,
          footer: [`🆔 \`${role.id}\``],
        });
      },
    }),
    defineEvent({
      event: "roleDelete",
      async run(_c, role) {
        const { t } = contextFor(role.guild.id);
        const executor = await auditExecutor(role.guild, AuditLogEvent.RoleDelete, role.id);
        await send(role.guild, "server", {
          ...(await executorHeader(role.guild, executor)),
          color: COLORS.danger,
          headline: `🗑️ ${t("logs.server.roleDeleted", { role: role.name, by: executor ? `<@${executor}>` : "?" })}`,
          footer: [`🆔 \`${role.id}\``],
        });
      },
    }),
  ],
};
