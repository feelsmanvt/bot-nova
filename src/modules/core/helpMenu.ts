import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type EmbedBuilder,
} from "discord.js";
import { embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { usageOf } from "../../bot/prefix";
import { commands } from "../../bot/registry";
import type { Command, ComponentHandler } from "../../bot/types";

/**
 * +aide : un seul message en MP. Un menu (plusieurs choix possibles) choisit les categories,
 * les boutons tournent les pages. Le message est modifie a chaque clic, jamais renvoye.
 */

export interface HelpCategory {
  id: string;
  label: string;
  emoji: string;
  description: string;
  match: (name: string, module: string) => boolean;
}

const PETS = ["pets-shop", "adopter", "renommer-animal", "pets", "feed", "play", "recolter", "inv"];
const RISK = ["rob", "robbank", "kill"];
const ECO_ADMIN = ["addmoney", "removemoney", "eco-reset"];
const STAFF_TOOLS = ["say", "nick", "roleadd", "delrole", "emoji", "sticker", "stickers", "soundboard", "embed"];
const COMMUNITY = ["bump", "giveaways", "quests", "polls", "suggestions", "invites", "tickets", "applications", "welcome", "roles", "customcommands", "autoreact", "scheduled", "analytics"];
const MODERATION = ["moderation", "antiraid", "antinuke", "appeals", "verification", "backups", "logs", "automod", "ranks"];

export const HELP_CATEGORIES: HelpCategory[] = [
  { id: "general", label: "Général", emoji: "🧭", description: "AFK, profil, mentions, nouveautés…", match: (n, m) => m === "core" && !STAFF_TOOLS.includes(n) },
  { id: "economie", label: "Économie", emoji: "💰", description: "Argent, banque, travail, métiers, boutique", match: (n, m) => m === "economy" && !PETS.includes(n) && !RISK.includes(n) && !ECO_ADMIN.includes(n) && !n.startsWith("ent-") && n !== "xp-top" },
  { id: "animaux", label: "Animaux", emoji: "🐾", description: "Adopter, nourrir, jouer, récolter", match: (n) => PETS.includes(n) },
  { id: "risque", label: "Actions risquées", emoji: "🎲", description: "+rob, +robbank, +kill", match: (n) => RISK.includes(n) },
  { id: "entreprise", label: "Entreprises", emoji: "🏢", description: "Créer, recruter, faire grandir son entreprise", match: (n) => n.startsWith("ent-") },
  { id: "xp", label: "XP & niveaux", emoji: "⭐", description: "Rang, classements, prestige", match: (n, m) => m === "levels" || n === "xp-top" },
  { id: "jeux", label: "Jeux", emoji: "🎮", description: "Casino, quiz et mini-jeux", match: (_n, m) => m === "games" || m === "trivia" },
  { id: "communaute", label: "Communauté", emoji: "🎉", description: "Sondages, giveaways, quêtes, tickets…", match: (_n, m) => COMMUNITY.includes(m) },
  { id: "moderation", label: "Modération", emoji: "🛡️", description: "Sanctions, casier, grades du staff", match: (_n, m) => MODERATION.includes(m) },
  { id: "staff", label: "Outils du staff", emoji: "🛠️", description: "+say, rôles, emojis, admin de l’économie", match: (n) => STAFF_TOOLS.includes(n) || ECO_ADMIN.includes(n) },
];

/** Anciennes valeurs de +aide type:… gardees pour ne rien casser. */
const ALIASES: Record<string, string> = { pets: "animaux", tout: "", niveaux: "xp", niveau: "xp", eco: "economie", economy: "economie" };

export function categoryById(id: string): HelpCategory | undefined {
  const key = ALIASES[id] ?? id;
  return HELP_CATEGORIES.find((c) => c.id === key);
}

export function commandsOf(category: HelpCategory): Command[] {
  return [...commands.values()].filter((c) => c.data.name !== "stickers" && category.match(c.data.name, c.module));
}

const PAGE_LIMIT = 3500;

/** Pages d'aide pour une ou plusieurs categories (chaque page tient dans un embed). */
export async function helpPages(categoryIds: string[]): Promise<{ title: string; body: string }[]> {
  const { COMMAND_DOCS, permissionText } = await import("../../web/commandDocs");
  const pages: { title: string; body: string }[] = [];
  for (const id of categoryIds) {
    const category = categoryById(id);
    if (!category) continue;
    const title = `${category.emoji} ${category.label}`;
    let body = "";
    for (const command of commandsOf(category)) {
      const doc = COMMAND_DOCS[command.data.name];
      const usage = usageOf(command).map((u) => `\`${u}\``).join(" · ");
      const examples = (doc?.ex ?? []).slice(0, 3).map(([example, text]) => `› \`${example}\` — ${text}`).join("\n");
      const perm = doc?.who ?? permissionText(command);
      const block = [`**+${command.data.name}** — ${doc?.use ?? command.data.toJSON().description}`, usage, examples, perm && perm !== "Tout le monde" ? `🔒 ${perm}` : ""].filter(Boolean).join("\n");
      if (body && body.length + block.length + 2 > PAGE_LIMIT) {
        pages.push({ title, body });
        body = "";
      }
      body += (body ? "\n\n" : "") + block.slice(0, PAGE_LIMIT);
    }
    if (body) pages.push({ title, body });
  }
  return pages;
}

function homeEmbed(botName: string): EmbedBuilder {
  return embed()
    .setTitle(`📖 Aide de ${botName}`)
    .setDescription(
      "Choisis une ou plusieurs catégories dans le menu ci-dessous : l’aide s’affiche ici même.\nLes boutons ◀ ▶ tournent les pages.\n\n" +
        HELP_CATEGORIES.map((c) => `${c.emoji} **${c.label}** — ${c.description}`).join("\n") +
        "\n\nToutes les commandes s’écrivent avec `+`. Page complète : /docs sur le site du bot.",
    );
}

function menuRow(selected: string[]): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("aide:menu")
      .setPlaceholder("Choisis les catégories d’aide…")
      .setMinValues(1)
      .setMaxValues(HELP_CATEGORIES.length)
      .addOptions(HELP_CATEGORIES.map((c) => ({ label: c.label, value: c.id, emoji: c.emoji, description: c.description.slice(0, 100), default: selected.includes(c.id) }))),
  );
}

function navRow(selected: string[], page: number, total: number): ActionRowBuilder<ButtonBuilder> {
  const key = selected.join(",");
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`aide:page:${key}:${page - 1}`).setLabel("◀ Précédent").setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
    new ButtonBuilder().setCustomId("aide:count").setLabel(`${page + 1} / ${total}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`aide:page:${key}:${page + 1}`).setLabel("Suivant ▶").setStyle(ButtonStyle.Secondary).setDisabled(page >= total - 1),
    new ButtonBuilder().setCustomId("aide:home").setLabel("Accueil").setEmoji("🏠").setStyle(ButtonStyle.Primary),
  );
}

/** Le message complet (embed + menu + boutons) pour une selection et une page. */
export async function helpMessage(botName: string, selected: string[], page = 0) {
  const valid = selected.filter((id) => HELP_CATEGORIES.some((c) => c.id === id));
  if (!valid.length) return { embeds: [homeEmbed(botName)], components: [menuRow([])] };
  const pages = await helpPages(valid);
  if (!pages.length) return { embeds: [homeEmbed(botName)], components: [menuRow([])] };
  const index = Math.max(0, Math.min(page, pages.length - 1));
  const current = pages[index];
  return {
    embeds: [embed().setTitle(current.title).setDescription(current.body).setFooter({ text: `Page ${index + 1}/${pages.length} · ${botName}` })],
    components: [menuRow(valid), navRow(valid, index, pages.length)],
  };
}

export const aideCommand: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("aide")
    .setDescription("Recevoir l’aide en message privé, avec un menu pour choisir les catégories")
    .addStringOption((option) =>
      option
        .setName("type")
        .setDescription("Catégorie à ouvrir directement")
        .addChoices(...HELP_CATEGORIES.map((c) => ({ name: c.label, value: c.id }))),
    ),
  async execute(interaction) {
    const type = interaction.options.getString("type");
    const category = type ? categoryById(type) : undefined;
    const message = await helpMessage(interaction.client.user.username, category ? [category.id] : []);
    try {
      await interaction.user.send({ ...message, allowedMentions: { parse: [] } });
    } catch {
      return interaction.reply({ embeds: [errorEmbed("Je n’ai pas pu t’envoyer l’aide en MP : ouvre tes messages privés (Paramètres du serveur › Confidentialité) puis réessaie.")], flags: MessageFlags.Ephemeral });
    }
    await interaction.reply({ embeds: [successEmbed("📬 Je t’ai envoyé l’aide en message privé.")], flags: MessageFlags.Ephemeral });
  },
};

export const aideComponents: ComponentHandler = {
  prefix: "aide",
  module: "core",
  allowDM: true,
  async handle(interaction, _ctx, [action, key, page]) {
    const botName = interaction.client.user.username;
    if (action === "menu" && interaction.isStringSelectMenu()) return interaction.update(await helpMessage(botName, interaction.values));
    if (action === "page" && interaction.isButton()) return interaction.update(await helpMessage(botName, (key ?? "").split(",").filter(Boolean), Number(page) || 0));
    if (action === "home" && interaction.isButton()) return interaction.update(await helpMessage(botName, []));
  },
};
