import { SlashCommandBuilder } from "discord.js";
import { moduleConfig } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { embed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command } from "../../bot/types";
import { periodKey, questProgress, type QuestsConfig } from "./service";

registerStrings({
  fr: {
    "module.quests": "Quêtes",
    "quests.done": "🏅 {user} a terminé la quête **{quest}** ! (+{coins} pièces, +{xp} XP)",
    "quests.title": "🗺️ Tes quêtes",
    "quests.empty": "Aucune quête configurée.",
    "quests.daily": "Quotidiennes",
    "quests.weekly": "Hebdomadaires",
    "quests.type.messages": "messages",
    "quests.type.voice": "minutes en vocal",
    "quests.type.bumps": "bumps",
    "quests.reward": "{coins} pièces · {xp} XP",
  },
  en: {
    "module.quests": "Quests",
    "quests.done": "🏅 {user} completed the quest **{quest}**! (+{coins} coins, +{xp} XP)",
    "quests.title": "🗺️ Your quests",
    "quests.empty": "No quests configured.",
    "quests.daily": "Daily",
    "quests.weekly": "Weekly",
    "quests.type.messages": "messages",
    "quests.type.voice": "minutes in voice",
    "quests.type.bumps": "bumps",
    "quests.reward": "{coins} coins · {xp} XP",
  },
  es: {
    "module.quests": "Misiones",
    "quests.done": "🏅 ¡{user} completó la misión **{quest}**! (+{coins} monedas, +{xp} XP)",
    "quests.title": "🗺️ Tus misiones",
    "quests.empty": "No hay misiones configuradas.",
    "quests.daily": "Diarias",
    "quests.weekly": "Semanales",
    "quests.type.messages": "mensajes",
    "quests.type.voice": "minutos en voz",
    "quests.type.bumps": "bumps",
    "quests.reward": "{coins} monedas · {xp} XP",
  },
});

/** Barre de progression texte : ▰▰▰▱▱▱ */
export function progressBar(current: number, target: number, size = 10): string {
  const filled = Math.round(Math.min(1, target > 0 ? current / target : 0) * size);
  return "▰".repeat(filled) + "▱".repeat(size - filled);
}

const quetes: Command = {
  module: "quests",
  data: new SlashCommandBuilder().setName("quetes").setDescription("Tes quêtes du jour et de la semaine"),
  async execute(interaction, ctx) {
    const quests = moduleConfig<QuestsConfig>(interaction.guildId, "quests").quests;
    const e = embed().setTitle(ctx.t("quests.title"));
    if (!quests.length) e.setDescription(ctx.t("quests.empty"));
    for (const period of ["daily", "weekly"] as const) {
      const list = quests.filter((q) => q.period === period);
      if (!list.length) continue;
      const lines = list.map((q) => {
        const p = questProgress(interaction.guildId, interaction.user.id, q);
        const shown = Math.min(p.progress, q.target);
        return `${p.completed ? "✅" : "▫️"} **${q.name}** — ${shown}/${q.target} ${ctx.t(`quests.type.${q.type}`)}\n${progressBar(shown, q.target)} · ${ctx.t("quests.reward", { coins: q.coins, xp: q.xp })}`;
      });
      e.addFields({ name: `${ctx.t(`quests.${period}`)} (${periodKey(period)})`, value: lines.join("\n\n").slice(0, 1024) });
    }
    await interaction.reply({ embeds: [e] });
  },
};

export const questsModule: BotModule = {
  id: "quests",
  name: "Quêtes",
  description: "Quêtes quotidiennes et hebdomadaires (messages, vocal, bumps) avec récompenses.",
  toggleable: true,
  commands: [quetes],
  events: [],
  settings: {
    title: "Quêtes",
    description: "Les membres suivent leur progression avec <code>+quetes</code>. La progression se fait automatiquement.",
    fields: [
      { key: "announceChannelId", type: "channel", label: "Salon où annoncer les quêtes terminées" },
      {
        key: "quests",
        type: "list",
        label: "Quêtes",
        max: 20,
        fields: [
          { key: "name", type: "text", label: "Nom" },
          { key: "id", type: "id" },
          {
            key: "type",
            type: "select",
            label: "Objectif",
            options: [
              ["messages", "Envoyer des messages"],
              ["voice", "Minutes en vocal"],
              ["bumps", "Bumper le serveur"],
            ],
          },
          { key: "target", type: "number", label: "Quantité à atteindre", min: 1, max: 100000 },
          {
            key: "period",
            type: "select",
            label: "Période",
            options: [
              ["daily", "Quotidienne"],
              ["weekly", "Hebdomadaire"],
            ],
          },
          { key: "coins", type: "number", label: "Pièces gagnées", min: 0, max: 1000000 },
          { key: "xp", type: "number", label: "XP gagnée", min: 0, max: 1000000 },
        ],
      },
    ],
  },
};
