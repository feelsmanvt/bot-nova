import { PermissionFlagsBits, SlashCommandBuilder, type Message } from "discord.js";
import { botName } from "../../bot/brand";
import { db } from "../../db";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { registerStrings } from "../../i18n";
import { getClient } from "../../bot/clientRef";
import { contextFor } from "../../bot/context";
import { COLORS, embed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";
import { rewardBalance } from "../economy/service";
import { addXp } from "../levels/service";
import { levelsFormula } from "../levels/formula";
import { progressQuest } from "../quests/service";

export const DISBOARD_ID = "302050872383242240";
export const DISCORDPLACE_ID = "1283493009887068282";

/** Services de bump reconnus : texte de confirmation, et texte d'attente a ignorer. */
export const BUMP_SERVICES: Record<string, { name: string; ok: RegExp; wait: RegExp }> = {
  [DISBOARD_ID]: { name: "DISBOARD", ok: /bump (done|effectu[ée])|:thumbsup:|👍|bumped/, wait: /please wait|attend|cooldown|veuillez patienter/ },
  [DISCORDPLACE_ID]: { name: "DiscordPlace", ok: /bump[ée] par|bumped by/, wait: /tu pourras|you can bump|patiente|please wait|cooldown/ },
};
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
  fr: { "module.bump": "Bump", "bump.top.title": "🏆 Classement des bumpeurs", "bump.top.empty": "Personne n'a encore bumpé.", "bump.top.line": "{medal} <@{user}> — **{count}** bump(s)", "bump.reward": "+{coins} pièces · +{xp} XP", "bump.blind": "{bot} ne voit pas ce salon : il ne peut pas y détecter les bumps. Donne-lui « Voir le salon » et « Voir les anciens messages » ici." },
  en: { "module.bump": "Bump", "bump.top.title": "🏆 Top bumpers", "bump.top.empty": "Nobody has bumped yet.", "bump.top.line": "{medal} <@{user}> — **{count}** bump(s)", "bump.reward": "+{coins} coins · +{xp} XP", "bump.blind": "{bot} cannot see this channel, so it cannot detect bumps here. Give it \"View Channel\" and \"Read Message History\" here." },
  es: { "module.bump": "Bump", "bump.top.title": "🏆 Clasificación de bumpers", "bump.top.empty": "Nadie ha hecho bump todavía.", "bump.top.line": "{medal} <@{user}> — **{count}** bump(s)", "bump.reward": "+{coins} monedas · +{xp} XP", "bump.blind": "{bot} no ve este canal, así que no puede detectar los bumps aquí. Dale «Ver canal» y «Ver historial de mensajes» aquí." },
});

/** Service (DISBOARD, DiscordPlace) dont ce message confirme un bump, sinon null. */
export function bumpService(message: Pick<Message, "author" | "embeds">): string | null {
  const service = BUMP_SERVICES[message.author?.id ?? ""];
  if (!service) return null;
  const text = message.embeds.map((e) => `${e.title ?? ""} ${e.description ?? ""}`).join(" ").normalize("NFC").toLowerCase();
  return service.ok.test(text) && !service.wait.test(text) ? service.name : null;
}

/** Un message confirme-t-il un bump (DISBOARD ou DiscordPlace) ? */
export function isBumpConfirmation(message: Pick<Message, "author" | "embeds">): boolean {
  return bumpService(message) !== null;
}

/** Auteur du bump : membre qui a lance /bump, sinon mention « Bumpe par <@id> » de l'embed. */
export function bumperOf(message: Pick<Message, "embeds"> & { interactionMetadata?: { user: { id: string } } | null }): string | null {
  if (message.interactionMetadata?.user.id) return message.interactionMetadata.user.id;
  const text = message.embeds.map((e) => e.description ?? "").join(" ");
  return text.match(/bump(?:é|e|ed) (?:par|by) <@!?(\d{17,20})>/i)?.[1] ?? null;
}

/** Messages deja comptes : DISBOARD envoie souvent sa reponse puis la modifie (pas de double comptage). */
const counted = new Set<string>();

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
  if (!message.inGuild()) return;
  const service = bumpService(message);
  if (!service || counted.has(message.id) || !isModuleEnabled(message.guildId, "bump")) return;
  const userId = bumperOf(message);
  if (!userId) return;
  counted.add(message.id);
  if (counted.size > 500) counted.delete(counted.values().next().value as string);
  const cfg = moduleConfig<BumpConfig>(message.guildId, "bump");
  const { t } = contextFor(message.guildId);
  const count = recordBump(message.guildId, userId);
  if (cfg.rewardCoins) rewardBalance(message.guildId, userId, cfg.rewardCoins, Date.now(), "tips");
  if (cfg.rewardXp) addXp(message.guildId, userId, cfg.rewardXp, levelsFormula(message.guildId));
  progressQuest(message.guild, userId, "bumps", 1);

  const text = cfg.thanks.replace(/\{user\}/g, `<@${userId}>`).replace(/\{count\}/g, String(count));
  const reward = cfg.rewardCoins || cfg.rewardXp ? `\n-# ${t("bump.reward", { coins: cfg.rewardCoins, xp: cfg.rewardXp })}` : "";
  await message.channel.send({ embeds: [embed(COLORS.success).setDescription(text + reward)], allowedMentions: { parse: [] } }).catch(() => null);

  // Rappel persistant (un par service) : survit a un redemarrage du bot.
  cancelTasks(REMINDER_TASK, message.guildId, (p) => !p.service || p.service === service);
  scheduleTask(REMINDER_TASK, message.guildId, Date.now() + TWO_HOURS, { channelId: cfg.reminderChannelId ?? message.channelId, service });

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
    const e = embed().setTitle(ctx.t("bump.top.title")).setDescription(lines.join("\n") || ctx.t("bump.top.empty"));
    // Une commande slash marche meme dans un salon invisible pour le bot, mais les bumps n'y sont pas detectes.
    const perms = interaction.appPermissions;
    if (!perms.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.ReadMessageHistory)) e.addFields({ name: "⚠️", value: ctx.t("bump.blind") });
    await interaction.reply({ embeds: [e], allowedMentions: { parse: [] } });
  },
};

export const bumpModule: BotModule = {
  id: "bump",
  name: "Bump",
  description: "Détection des bumps DISBOARD et DiscordPlace, remerciement, rappel 2 h, classement et récompenses.",
  toggleable: true,
  commands: [ranking],
  events: [
    defineEvent({ event: "messageCreate", run: (_c, message) => onMessage(message) }),
    // DISBOARD repond d'abord « reflechit... » puis modifie le message avec « Bump effectue ! ».
    defineEvent({
      event: "messageUpdate",
      run: async (_c, _old, updated) => {
        const message = updated.partial ? await updated.fetch().catch(() => null) : updated;
        if (message) await onMessage(message as Message);
      },
    }),
  ],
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
        embeds: [embed().setDescription(task.payload.service ? `${cfg.reminder}\n-# ${task.payload.service}` : cfg.reminder)],
        allowedMentions: { roles: cfg.reminderRoleId ? [cfg.reminderRoleId] : [] },
      });
    });
  },
  settings: {
    title: "Bump Disboard",
    get description() {
      return `${botName()} repère la confirmation de DISBOARD et de DiscordPlace après <code>/bump</code>, remercie le membre et rappelle 2 h plus tard (un rappel par service). Classement : <code>+bump-classement</code>.`;
    },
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
