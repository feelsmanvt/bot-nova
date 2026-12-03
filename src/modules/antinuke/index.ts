import { AuditLogEvent, type Guild, type GuildAuditLogsEntry } from "discord.js";
import { config } from "../../config";
import { getGuildConfig, isModuleEnabled } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { RateWindow } from "../../core/rateWindow";
import { COLORS, embed } from "../../bot/embeds";
import { contextFor } from "../../bot/context";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";
import { logCard, targetOf } from "../logs/card";
import { sendLogCard } from "../logs/send";

/** Actions du journal d'audit surveillees, avec leur cle de traduction. */
export const WATCHED_ACTIONS: Partial<Record<AuditLogEvent, string>> = {
  [AuditLogEvent.ChannelDelete]: "channelDelete",
  [AuditLogEvent.ChannelCreate]: "channelCreate",
  [AuditLogEvent.RoleDelete]: "roleDelete",
  [AuditLogEvent.RoleCreate]: "roleCreate",
  [AuditLogEvent.MemberBanAdd]: "ban",
  [AuditLogEvent.MemberKick]: "kick",
  [AuditLogEvent.MemberPrune]: "prune",
  [AuditLogEvent.WebhookCreate]: "webhookCreate",
  [AuditLogEvent.EmojiDelete]: "emojiDelete",
};

const actions = new RateWindow<string>();
/** Evite de sanctionner plusieurs fois le meme auteur pendant une meme vague. */
const handled = new Set<string>();

/** L'auteur est-il exempte (proprietaire, bot lui-meme, liste blanche) ? Exporte pour les tests. */
export function isExempt(executorId: string, ctx: { ownerId: string; botId: string; whitelist: string[]; botOwners: string[] }): boolean {
  return executorId === ctx.ownerId || executorId === ctx.botId || ctx.whitelist.includes(executorId) || ctx.botOwners.includes(executorId);
}

async function neutralize(guild: Guild, executorId: string, actionKeys: string[]): Promise<void> {
  const cfg = getGuildConfig(guild.id).antinuke;
  const { t } = contextFor(guild.id);
  const reason = t("antinuke.reason", { count: actionKeys.length, seconds: cfg.windowSeconds });
  const member = await guild.members.fetch(executorId).catch(() => null);
  let result = t("antinuke.result.failed");

  if (member) {
    try {
      if (cfg.punishment === "ban" && member.bannable) {
        await guild.members.ban(member, { reason });
        result = t("antinuke.result.ban");
      } else if (cfg.punishment === "kick" && member.kickable) {
        await member.kick(reason);
        result = t("antinuke.result.kick");
      } else {
        // Retire tous les roles que le bot peut gerer : l'auteur perd ses permissions immediatement.
        const keep = member.roles.cache.filter((r) => !r.editable || r.id === guild.id);
        await member.roles.set(keep, reason);
        result = t("antinuke.result.strip");
      }
    } catch (err) {
      logger.warn("Anti-nuke : neutralisation impossible :", (err as Error).message);
    }
  }

  // Webhooks crees par l'auteur pendant l'attaque : supprimes.
  if (actionKeys.includes("webhookCreate")) {
    const hooks = await guild.fetchWebhooks().catch(() => null);
    for (const hook of hooks?.values() ?? []) if (hook.owner?.id === executorId) await hook.delete(reason).catch(() => null);
  }

  const summary = [...new Set(actionKeys)].map((k) => t(`antinuke.action.${k}`)).join(", ");
  const executor = await guild.client.users.fetch(executorId).catch(() => null);
  await sendLogCard(
    guild,
    "moderation",
    logCard({
      ...(executor ? { target: targetOf(executor) } : { title: `<@${executorId}>` }),
      color: COLORS.danger,
      headline: `🛡️ **${t("antinuke.title")}** — ${t("antinuke.description", { user: `<@${executorId}>`, count: actionKeys.length, seconds: cfg.windowSeconds })}`,
      block: summary || "—",
      lines: [`**${t("antinuke.response")}** : ${result}`],
      footer: [],
    }),
  );
  // MP au proprietaire : embed classique (les cartes ne s'affichent pas partout en MP).
  const e = embed(COLORS.danger)
    .setTitle(t("antinuke.title"))
    .setDescription(t("antinuke.description", { user: `<@${executorId}>`, count: actionKeys.length, seconds: cfg.windowSeconds }))
    .addFields({ name: t("antinuke.actions"), value: summary || "—" }, { name: t("antinuke.response"), value: result })
    .setFooter({ text: guild.name })
    .setTimestamp();
  const owner = await guild.fetchOwner().catch(() => null);
  await owner?.send({ embeds: [e] }).catch(() => null);
}

async function onAuditEntry(entry: GuildAuditLogsEntry, guild: Guild): Promise<void> {
  if (!isModuleEnabled(guild.id, "antinuke")) return;
  const key = WATCHED_ACTIONS[entry.action];
  const executorId = entry.executorId;
  if (!key || !executorId) return;
  const cfg = getGuildConfig(guild.id).antinuke;
  if (isExempt(executorId, { ownerId: guild.ownerId, botId: guild.client.user.id, whitelist: cfg.whitelist, botOwners: config.ownerIds })) return;

  const windowKey = `${guild.id}:${executorId}`;
  const recent = actions.hit(windowKey, key, Date.now(), cfg.windowSeconds * 1000);
  if (recent.length <= cfg.threshold || handled.has(windowKey)) return;
  handled.add(windowKey);
  setTimeout(() => handled.delete(windowKey), cfg.windowSeconds * 1000 * 3);
  await neutralize(guild, executorId, recent);
}

export const antinukeModule: BotModule = {
  id: "antinuke",
  toggleable: true,
  commands: [],
  events: [defineEvent({ event: "guildAuditLogEntryCreate", run: (_c, entry, guild) => onAuditEntry(entry, guild) })],
};
