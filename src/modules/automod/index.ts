import { PermissionFlagsBits, type Message } from "discord.js";
import type { AutomodAction } from "../../core/guildConfig";
import { getGuildConfig, isModuleEnabled } from "../../core/guildConfig";
import { passesFilter, type FilterMode } from "../../core/filters";
import { logger } from "../../core/logger";
import { COLORS } from "../../bot/embeds";
import { contextFor } from "../../bot/context";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";
import { logCard } from "../logs/card";
import { sendLogCard } from "../logs/send";
import { banUser, kickMember, muteMember, warnMember } from "../moderation/actions";
import { findViolation, SpamTracker, type MessageFacts } from "./engine";

const spam = new SpamTracker();

export function factsOf(message: Message<true>): MessageFacts {
  const member = message.member;
  return {
    content: message.content,
    attachments: message.attachments.size,
    mentionCount: message.mentions.users.size + message.mentions.roles.size + (message.mentions.everyone ? 1 : 0),
    accountCreatedAt: message.author.createdTimestamp,
    joinedAt: member?.joinedTimestamp ?? null,
    roleIds: member ? [...member.roles.cache.keys()] : [],
    now: Date.now(),
  };
}

async function punish(message: Message<true>, action: AutomodAction, reason: string): Promise<void> {
  const member = message.member;
  if (!member) return;
  const ctx = contextFor(message.guildId);
  const botId = message.client.user.id;
  switch (action.punishment) {
    case "warn":
      await warnMember(member, botId, reason, ctx);
      break;
    case "mute":
      if (member.moderatable) await muteMember(member, action.durationMs ?? 10 * 60 * 1000, botId, reason, ctx);
      break;
    case "kick":
      if (member.kickable) await kickMember(member, botId, reason, ctx);
      break;
    case "ban":
      if (member.bannable) await banUser(message.guild, member.user, botId, reason, ctx, { deleteSeconds: 3600 });
      break;
    default:
      break;
  }
}

async function inspect(message: Message, countSpam = true): Promise<void> {
  if (!message.inGuild() || message.author.bot || message.webhookId || !message.member) return;
  if (!isModuleEnabled(message.guildId, "automod")) return;
  const cfg = getGuildConfig(message.guildId).automod;
  if (!passesFilter([message.channelId, message.channel.isThread() ? message.channel.parentId : null], cfg.ignoredChannels, cfg.ignoredChannelsMode)) return;
  if (message.member.permissions.has(PermissionFlagsBits.ManageMessages)) return;
  if (!passesFilter([...message.member.roles.cache.keys()], cfg.ignoredRoles, cfg.ignoredRolesMode)) return;

  const recent = cfg.spam.enabled && countSpam ? spam.hit(`${message.guildId}:${message.author.id}`, Date.now(), cfg.spam.perSeconds * 1000) : 0;
  const violation = findViolation(cfg, factsOf(message), recent);
  if (!violation) return;
  if (violation.key === "spam") spam.reset(`${message.guildId}:${message.author.id}`);

  const { t } = contextFor(message.guildId);
  const reason = `[AutoMod] ${t(violation.reasonKey, violation.reasonVars)}`;
  if (violation.action.delete) await message.delete().catch(() => null);
  try {
    await punish(message, violation.action, reason);
  } catch (err) {
    logger.warn("AutoMod : sanction impossible :", (err as Error).message);
  }

  const notice = await message.channel
    .send({ content: t("automod.notice", { user: `<@${message.author.id}>`, reason: t(violation.reasonKey, violation.reasonVars) }), allowedMentions: { users: [message.author.id] } })
    .catch(() => null);
  if (notice) setTimeout(() => void notice.delete().catch(() => null), 6000);

  await sendLogCard(
    message.guild,
    "moderation",
    logCard({
      target: { id: message.author.id, username: message.author.username, avatarUrl: message.author.displayAvatarURL({ size: 256 }) },
      color: COLORS.warning,
      headline: `🛡️ **AutoMod** — ${t(violation.reasonKey, violation.reasonVars)} :`,
      block: message.content,
      footer: [
        `${t("automod.log.action")} : ${t(`automod.punishment.${violation.action.punishment}`)} • ${t("logs.channel")} : <#${message.channelId}>`,
      ],
    }),
  );}

export const automodModule: BotModule = {
  id: "automod",
  toggleable: true,
  commands: [],
  events: [
    defineEvent({ event: "messageCreate", run: (_c, message) => inspect(message) }),
    defineEvent({
      event: "messageUpdate",
      async run(_c, before, after) {
        if (before.content === after.content) return;
        const message = after.partial ? await after.fetch().catch(() => null) : after;
        if (message) await inspect(message, false);
      },
    }),
  ],
};
