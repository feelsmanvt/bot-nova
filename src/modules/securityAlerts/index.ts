import { getClient } from "../../bot/clientRef";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";
import { getGuildConfig, isModuleEnabled } from "../../core/guildConfig";
import { db } from "../../db";
import { logger } from "../../core/logger";
import { registerStrings } from "../../i18n";

registerStrings({
  fr: { "module.securityalerts": "Alertes de sécurité" },
  en: { "module.securityalerts": "Security alerts" },
  es: { "module.securityalerts": "Alertas de seguridad" },
});

type AlertKind = "recent_accounts" | "repeated_mentions" | "moderation_burst";

function configFor(guildId: string) {
  return getGuildConfig(guildId).securityAlerts;
}

function trusted(guildId: string, roleIds: Iterable<string>): boolean {
  const trustedRoles = new Set(configFor(guildId).trustedRoles);
  for (const roleId of roleIds) if (trustedRoles.has(roleId)) return true;
  return false;
}

async function alert(guildId: string, kind: AlertKind, message: string, now: number): Promise<void> {
  const cfg = configFor(guildId);
  if (!cfg.enabled || !isModuleEnabled(guildId, "securityalerts") || !cfg.channelId) return;
  const state = db().prepare(`
    INSERT INTO security_alert_state (guild_id, kind, last_alert_at) VALUES (?, ?, ?)
    ON CONFLICT(guild_id, kind) DO UPDATE SET last_alert_at = excluded.last_alert_at
    WHERE security_alert_state.last_alert_at <= ?
  `).run(guildId, kind, now, now - Math.max(cfg.windowSeconds * 1000, 60_000));
  if (!Number(state.changes)) return;
  const client = getClient();
  const channel = client?.guilds.cache.get(guildId)?.channels.cache.get(cfg.channelId);
  if (!channel?.isTextBased()) {
    logger.warn(`Canal d'alerte sécurité indisponible sur ${guildId}.`);
    return;
  }
  try {
    await channel.send({ content: `⚠️ **Alerte de sécurité — observation uniquement**\n${message}`, allowedMentions: { parse: [] } });
  } catch (error) {
    logger.warn(`Envoi d'alerte sécurité impossible sur ${guildId}:`, (error as Error).message);
  }
}

function record(guildId: string, kind: AlertKind, actorId: string | null, details: string, now: number): number {
  const database = db();
  database.prepare("INSERT INTO security_alert_events (guild_id, kind, actor_id, details, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(guildId, kind, actorId, details.slice(0, 500), now);
  database.prepare("DELETE FROM security_alert_events WHERE guild_id = ? AND created_at < ?").run(guildId, now - 7 * 86_400_000);
  const count = kind === "recent_accounts"
    ? database.prepare("SELECT COUNT(*) AS count FROM security_alert_events WHERE guild_id = ? AND kind = ? AND created_at >= ?").get(guildId, kind, now - configFor(guildId).windowSeconds * 1000)
    : database.prepare("SELECT COUNT(*) AS count FROM security_alert_events WHERE guild_id = ? AND kind = ? AND actor_id = ? AND created_at >= ?").get(guildId, kind, actorId, now - configFor(guildId).windowSeconds * 1000);
  return Number((count as { count: number }).count);
}

export async function observeModerationCase(guildId: string, moderatorId: string, caseType: string, now = Date.now()): Promise<void> {
  const cfg = configFor(guildId);
  if (!cfg.enabled || !isModuleEnabled(guildId, "securityalerts")) return;
  const client = getClient();
  const member = await client?.guilds.cache.get(guildId)?.members.fetch(moderatorId).catch(() => null);
  if (member && trusted(guildId, member.roles.cache.keys())) return;
  const count = record(guildId, "moderation_burst", moderatorId, caseType, now);
  if (count >= cfg.moderationThreshold) {
    await alert(guildId, "moderation_burst", `${count} actions de modération ont été enregistrées en ${cfg.windowSeconds} s par <@${moderatorId}>. Aucune sanction automatique n'est appliquée.`, now);
  }
}

export const securityAlertsModule: BotModule = {
  id: "securityalerts",
  name: "Alertes de sécurité",
  description: "Observe les arrivées de comptes récents, les mentions répétées et les actions staff inhabituelles, sans sanction automatique.",
  toggleable: true,
  commands: [],
  events: [
    defineEvent({
      event: "guildMemberAdd",
      async run(_client, member) {
        const cfg = configFor(member.guild.id);
        if (!cfg.enabled || !isModuleEnabled(member.guild.id, "securityalerts") || trusted(member.guild.id, member.roles.cache.keys())) return;
        const ageDays = (Date.now() - member.user.createdTimestamp) / 86_400_000;
        if (ageDays >= cfg.recentAccountDays) return;
        const count = record(member.guild.id, "recent_accounts", member.id, `account_age_days=${Math.floor(ageDays)}`, Date.now());
        if (count >= cfg.recentAccountThreshold) {
          await alert(member.guild.id, "recent_accounts", `${count} comptes âgés de moins de ${cfg.recentAccountDays} jours ont rejoint en ${cfg.windowSeconds} s.`, Date.now());
        }
      },
    }),
    defineEvent({
      event: "messageCreate",
      async run(_client, message) {
        if (!message.inGuild() || message.author.bot) return;
        const cfg = configFor(message.guildId);
        if (!cfg.enabled || !isModuleEnabled(message.guildId, "securityalerts")) return;
        if (message.member && trusted(message.guildId, message.member.roles.cache.keys())) return;
        const mentionCount = message.mentions.users.size + message.mentions.roles.size;
        if (!mentionCount) return;
        const count = record(message.guildId, "repeated_mentions", message.author.id, `mentions=${mentionCount}`, Date.now());
        if (count >= cfg.mentionsThreshold) {
          await alert(message.guildId, "repeated_mentions", `${count} messages contenant des mentions ont été envoyés en ${cfg.windowSeconds} s par <@${message.author.id}>. Aucune suppression ni sanction automatique n'est appliquée.`, Date.now());
        }
      },
    }),
  ],
};
