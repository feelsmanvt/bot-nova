import { SlashCommandBuilder, type Message } from "discord.js";
import { db } from "../../db";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { registerStrings } from "../../i18n";
import { getClient } from "../../bot/clientRef";
import { contextFor } from "../../bot/context";
import { COLORS, embed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";
import { addBalance } from "../economy/service";
import { addXp } from "../levels/service";
import { levelsFormula } from "../levels/formula";
import { progressQuest } from "../quests/service";

export const DISBOARD_ID = "302050872383242240";
export const REMINDER_TASK = "bump.reminder";
const TWO_HOURS = 2 * 60 * 60 * 1000;

export interface BumpConfig {
  thanks: string;
  reminder: string;
  reminderRoleId: string | null;
  reminderChannelId: string | null;
  rewardCoins: number;
  rewardXp: number;
  topRoleId: string | null;
}

registerModuleDefaults("bump", {
  thanks: "✅ Merci pour le bump {user} ! ({count} bumps au total)",
  reminder: "⏰ Le serveur peut de nouveau être bumpé ! Utilisez `/bump`.",
  reminderRoleId: null,
  reminderChannelId: null,
  rewardCoins: 50,
  rewardXp: 25,
  topRoleId: null,
} satisfies BumpConfig);

registerStrings({
  fr: { "module.bump": "Bump", "bump.top.title": "🏆 Classement des bumpeurs", "bump.top.empty": "Personne n'a encore bumpé.", "bump.top.line": "{medal} <@{user}> — **{count}** bump(s)", "bump.reward": "+{coins} pièces · +{xp} XP" },
  en: { "module.bump": "Bump", "bump.top.title": "🏆 Top bumpers", "bump.top.empty": "Nobody has bumped yet.", "bump.top.line": "{medal} <@{user}> — **{count}** bump(s)", "bump.reward": "+{coins} coins · +{xp} XP" },
  es: { "module.bump": "Bump", "bump.top.title": "🏆 Clasificación de bumpers", "bump.top.empty": "Nadie ha hecho bump todavía.", "bump.top.line": "{medal} <@{user}> — **{count}** bump(s)", "bump.reward": "+{coins} monedas · +{xp} XP" },
});

/** Un message de Disboard confirme un bump s'il contient l'embed de succes. */
export function isBumpConfirmation(message: Pick<Message, "author" | "embeds">): boolean {
  if (message.author.id !== DISBOARD_ID) return false;
  const e = message.embeds[0];
  const text = `${e?.description ?? ""} ${e?.title ?? ""}`.toLowerCase();
  return /bump (done|effectué|effectue)|:thumbsup:|👍|bumped/.test(text) && !/please wait|attend|cooldown|veuillez patienter/.test(text);
}

export function recordBump(guildId: string, userId: string, at = Date.now()): number {
  db()
    .prepare("INSERT INTO bumps (guild_id, user_id, count, last_at) VALUES (?, ?, 1, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET count = count + 1, last_at = excluded.last_at")
    .run(guildId, userId, at);
  return (db().prepare("SELECT count FROM bumps WHERE guild_id = ? AND user_id = ?").get(guildId, userId) as { count: number }).count;
}

export function topBumpers(guildId: string, limit = 10): { userId: string; count: number }[] {
  return (db().prepare("SELECT user_id, count FROM bumps WHERE guild_id = ? ORDER BY count DESC, last_at ASC LIMIT ?").all(guildId, limit) as { user_id: string; count: number }[]).map((r) => ({
    userId: r.user_id,
    count: r.count,
  }));
}

async function onMessage(message: Message): Promise<void> {
  if (!message.inGuild() || !isBumpConfirmation(message) || !isModuleEnabled(message.guildId, "bump")) return;
  const userId = message.interactionMetadata?.user.id;
  if (!userId) return;
  const cfg = moduleConfig<BumpConfig>(message.guildId, "bump");
  const { t } = contextFor(message.guildId);
  const count = recordBump(message.guildId, userId);
  if (cfg.rewardCoins) addBalance(message.guildId, userId, cfg.rewardCoins);
  if (cfg.rewardXp) addXp(message.guildId, userId, cfg.rewardXp, levelsFormula(message.guildId));
  progressQuest(message.guild, userId, "bumps", 1);

  const text = cfg.thanks.replace(/\{user\}/g, `<@${userId}>`).replace(/\{count\}/g, String(count));
  const reward = cfg.rewardCoins || cfg.rewardXp ? `\n-# ${t("bump.reward", { coins: cfg.rewardCoins, xp: cfg.rewardXp })}` : "";
  await message.channel.send({ embeds: [embed(COLORS.success).setDescription(text + reward)], allowedMentions: { parse: [] } }).catch(() => null);

  // Rappel persistant : survit a un redemarrage du bot.
  cancelTasks(REMINDER_TASK, message.guildId, () => true);
  scheduleTask(REMINDER_TASK, message.guildId, Date.now() + TWO_HOURS, { channelId: cfg.reminderChannelId ?? message.channelId });

  // Role "Top bumpeur" : donne au premier du classement.
  if (cfg.topRoleId) {
    const role = message.guild.roles.cache.get(cfg.topRoleId);
    const top = topBumpers(message.guildId, 1)[0];
    if (role?.editable && top) {
      for (const member of role.members.values()) if (member.id !== top.userId) await member.roles.remove(role).catch(() => null);
      const leader = await message.guild.members.fetch(top.userId).catch(() => null);
      if (leader && !leader.roles.cache.has(role.id)) await leader.roles.add(role).catch(() => null);
    }
  }
}

const ranking: Command = {
  module: "bump",
  data: new SlashCommandBuilder().setName("bump-classement").setDescription("Classement des meilleurs bumpeurs"),
  async execute(interaction, ctx) {
    const medals = ["🥇", "🥈", "🥉"];
    const lines = topBumpers(interaction.guildId).map((r, i) => ctx.t("bump.top.line", { medal: medals[i] ?? `**${i + 1}.**`, user: r.userId, count: r.count }));
    await interaction.reply({ embeds: [embed().setTitle(ctx.t("bump.top.title")).setDescription(lines.join("\n") || ctx.t("bump.top.empty"))], allowedMentions: { parse: [] } });
  },
};

export const bumpModule: BotModule = {
  id: "bump",
  name: "Bump",
  description: "Détection des bumps Disboard, remerciement, rappel 2 h, classement et récompenses.",
  toggleable: true,
  commands: [ranking],
  events: [defineEvent({ event: "messageCreate", run: (_c, message) => onMessage(message) })],
  setup() {
    registerTaskHandler(REMINDER_TASK, async (task) => {
      const guild = getClient()?.guilds.cache.get(task.guildId);
      if (!guild) throw new Error("Serveur indisponible");
      if (!isModuleEnabled(guild.id, "bump")) return;
      const cfg = moduleConfig<BumpConfig>(guild.id, "bump");
      const channel = guild.channels.cache.get(String(task.payload.channelId));
      if (!channel?.isTextBased()) return;
      await channel.send({
        content: cfg.reminderRoleId ? `<@&${cfg.reminderRoleId}>` : undefined,
        embeds: [embed().setDescription(cfg.reminder)],
        allowedMentions: { roles: cfg.reminderRoleId ? [cfg.reminderRoleId] : [] },
      });
    });
  },
  settings: {
    title: "Bump Disboard",
    description: "Nocturne repère la confirmation de Disboard après <code>/bump</code>, remercie le membre et rappelle 2 h plus tard. Classement : <code>/bump-classement</code>.",
    fields: [
      { key: "thanks", type: "textarea", label: "Message de remerciement", hint: "{user} = membre, {count} = ses bumps au total" },
      { key: "reminder", type: "textarea", label: "Message de rappel (2 h après le dernier bump)" },
      { key: "reminderRoleId", type: "role", label: "Rôle mentionné dans le rappel" },
      { key: "reminderChannelId", type: "channel", label: "Salon du rappel (par défaut : salon du bump)" },
      { key: "rewardCoins", type: "number", label: "Pièces gagnées par bump", min: 0, max: 100000 },
      { key: "rewardXp", type: "number", label: "XP gagnée par bump", min: 0, max: 100000 },
      { key: "topRoleId", type: "role", label: "Rôle « Top bumpeur » (donné au premier du classement)" },
    ],
  },
};
