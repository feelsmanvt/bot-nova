import { AuditLogEvent, type Guild, type GuildMember, type PartialGuildMember } from "discord.js";
import { formatDuration } from "../../core/duration";
import { getGuildConfig } from "../../core/guildConfig";
import { COLORS, embed } from "../../bot/embeds";
import { contextFor } from "../../bot/interactions";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";
import { sendLog } from "./send";

function truncate(text: string, max = 1000): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function ignored(guild: Guild, channelId: string | null): boolean {
  return !!channelId && getGuildConfig(guild.id).logs.ignoredChannels.includes(channelId);
}

/** Retrouve l'auteur d'une action via le journal d'audit (best effort, quelques secondes de marge). */
async function auditExecutor(guild: Guild, type: AuditLogEvent, targetId: string): Promise<string | null> {
  const logs = await guild.fetchAuditLogs({ type, limit: 5 }).catch(() => null);
  const entry = logs?.entries.find((e) => (e.target as { id?: string } | null)?.id === targetId && Date.now() - e.createdTimestamp < 10_000);
  return entry?.executorId ?? null;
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
        const e = embed(COLORS.danger)
          .setTitle(t("logs.message.deleted"))
          .setDescription(truncate(message.content || t("logs.message.unknownContent")))
          .addFields({ name: t("logs.channel"), value: `<#${message.channelId}>`, inline: true });
        if (message.author) e.setAuthor({ name: message.author.tag, iconURL: message.author.displayAvatarURL() }).setFooter({ text: `ID ${message.author.id}` });
        const files = message.attachments?.map((a) => a.url) ?? [];
        if (files.length) e.addFields({ name: t("logs.message.attachments"), value: truncate(files.join("\n")) });
        await sendLog(message.guild, "messages", e);
      },
    }),
    defineEvent({
      event: "messageUpdate",
      async run(_c, before, after) {
        if (!after.guild || after.author?.bot || ignored(after.guild, after.channelId)) return;
        if (before.content === after.content) return; // simple chargement d'embed
        const { t } = contextFor(after.guild.id);
        const e = embed(COLORS.warning)
          .setTitle(t("logs.message.edited"))
          .setURL(after.url)
          .addFields(
            { name: t("logs.before"), value: truncate(before.content || t("logs.message.unknownContent")) },
            { name: t("logs.after"), value: truncate(after.content || "—") },
            { name: t("logs.channel"), value: `<#${after.channelId}>`, inline: true },
          );
        if (after.author) e.setAuthor({ name: after.author.tag, iconURL: after.author.displayAvatarURL() }).setFooter({ text: `ID ${after.author.id}` });
        await sendLog(after.guild, "messages", e);
      },
    }),
    defineEvent({
      event: "messageDeleteBulk",
      async run(_c, messages, channel) {
        if (ignored(channel.guild, channel.id)) return;
        const { t } = contextFor(channel.guild.id);
        await sendLog(channel.guild, "messages", embed(COLORS.danger).setDescription(t("logs.message.bulk", { count: messages.size, channel: `<#${channel.id}>` })));
      },
    }),

    // ---- Membres ----
    defineEvent({
      event: "guildMemberAdd",
      async run(_c, member) {
        const { t } = contextFor(member.guild.id);
        const age = Date.now() - member.user.createdTimestamp;
        const e = embed(COLORS.success)
          .setAuthor({ name: member.user.tag, iconURL: member.user.displayAvatarURL() })
          .setTitle(t("logs.member.joined"))
          .setDescription(`<@${member.id}>`)
          .addFields(
            { name: t("logs.member.accountAge"), value: `${formatDuration(age)} (<t:${Math.floor(member.user.createdTimestamp / 1000)}:D>)`, inline: true },
            { name: t("logs.member.count"), value: String(member.guild.memberCount), inline: true },
          )
          .setFooter({ text: `ID ${member.id}` });
        if (age < 7 * 24 * 60 * 60 * 1000) e.addFields({ name: "⚠️", value: t("logs.member.newAccount") });
        await sendLog(member.guild, "members", e);
      },
    }),
    defineEvent({
      event: "guildMemberRemove",
      async run(_c, member) {
        const { t } = contextFor(member.guild.id);
        const roles = member.roles?.cache.filter((r) => r.id !== member.guild.id).map((r) => `<@&${r.id}>`) ?? [];
        const e = embed(COLORS.danger)
          .setAuthor({ name: member.user.tag, iconURL: member.user.displayAvatarURL() })
          .setTitle(t("logs.member.left"))
          .setDescription(`<@${member.id}>`)
          .setFooter({ text: `ID ${member.id}` });
        if (member.joinedTimestamp) e.addFields({ name: t("logs.member.stayed"), value: formatDuration(Date.now() - member.joinedTimestamp), inline: true });
        if (roles.length) e.addFields({ name: t("logs.member.roles"), value: truncate(roles.join(" ")) });
        await sendLog(member.guild, "members", e);
      },
    }),
    defineEvent({
      event: "guildMemberUpdate",
      async run(_c, before: GuildMember | PartialGuildMember, after: GuildMember) {
        const { t } = contextFor(after.guild.id);
        const base = () => embed(COLORS.info).setAuthor({ name: after.user.tag, iconURL: after.displayAvatarURL() }).setFooter({ text: `ID ${after.id}` });
        if (!before.partial) {
          const added = after.roles.cache.filter((r) => !before.roles.cache.has(r.id));
          const removed = before.roles.cache.filter((r) => !after.roles.cache.has(r.id));
          if (added.size || removed.size) {
            const e = base().setTitle(t("logs.member.rolesChanged"));
            if (added.size) e.addFields({ name: t("logs.added"), value: added.map((r) => `<@&${r.id}>`).join(" ") });
            if (removed.size) e.addFields({ name: t("logs.removed"), value: removed.map((r) => `<@&${r.id}>`).join(" ") });
            const executor = await auditExecutor(after.guild, AuditLogEvent.MemberRoleUpdate, after.id);
            if (executor) e.addFields({ name: t("logs.by"), value: `<@${executor}>` });
            await sendLog(after.guild, "members", e);
          }
          if (before.nickname !== after.nickname) {
            await sendLog(
              after.guild,
              "members",
              base()
                .setTitle(t("logs.member.nickname"))
                .addFields({ name: t("logs.before"), value: before.nickname ?? "—", inline: true }, { name: t("logs.after"), value: after.nickname ?? "—", inline: true }),
            );
          }
          if (before.avatar !== after.avatar) {
            await sendLog(after.guild, "members", base().setTitle(t("logs.member.serverAvatar")).setThumbnail(after.displayAvatarURL()));
          }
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
          const e = embed(COLORS.info).setAuthor({ name: after.tag, iconURL: after.displayAvatarURL() }).setFooter({ text: `ID ${after.id}` });
          if (nameChanged) e.setTitle(t("logs.member.username")).addFields({ name: t("logs.before"), value: before.username ?? "—", inline: true }, { name: t("logs.after"), value: after.username, inline: true });
          else e.setTitle(t("logs.member.avatar")).setThumbnail(after.displayAvatarURL({ size: 256 }));
          await sendLog(guild, "members", e);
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
        await sendLog(after.guild, "voice", embed(COLORS.info).setAuthor({ name: member.user.tag, iconURL: member.displayAvatarURL() }).setDescription(text));
      },
    }),

    // ---- Serveur ----
    defineEvent({
      event: "channelCreate",
      async run(_c, channel) {
        const { t } = contextFor(channel.guild.id);
        const executor = await auditExecutor(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
        await sendLog(channel.guild, "server", embed(COLORS.success).setDescription(t("logs.server.channelCreated", { channel: `<#${channel.id}> (${channel.name})`, by: executor ? `<@${executor}>` : "?" })));
      },
    }),
    defineEvent({
      event: "channelDelete",
      async run(_c, channel) {
        if (channel.isDMBased()) return;
        const { t } = contextFor(channel.guild.id);
        const executor = await auditExecutor(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
        await sendLog(channel.guild, "server", embed(COLORS.danger).setDescription(t("logs.server.channelDeleted", { channel: channel.name, by: executor ? `<@${executor}>` : "?" })));
      },
    }),
    defineEvent({
      event: "roleCreate",
      async run(_c, role) {
        const { t } = contextFor(role.guild.id);
        const executor = await auditExecutor(role.guild, AuditLogEvent.RoleCreate, role.id);
        await sendLog(role.guild, "server", embed(COLORS.success).setDescription(t("logs.server.roleCreated", { role: `<@&${role.id}>`, by: executor ? `<@${executor}>` : "?" })));
      },
    }),
    defineEvent({
      event: "roleDelete",
      async run(_c, role) {
        const { t } = contextFor(role.guild.id);
        const executor = await auditExecutor(role.guild, AuditLogEvent.RoleDelete, role.id);
        await sendLog(role.guild, "server", embed(COLORS.danger).setDescription(t("logs.server.roleDeleted", { role: role.name, by: executor ? `<@${executor}>` : "?" })));
      },
    }),
  ],
};
