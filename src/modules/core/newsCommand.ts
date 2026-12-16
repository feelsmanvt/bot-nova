/**
 * /nouveautes : journal des nouveautes de Nocturne (src/core/changelog.ts), une page par mise a jour.
 * Les boutons ◀ ▶ ne servent qu'a la personne qui a lance la commande.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder, type Client } from "discord.js";
import { CHANGELOG, changelogPage, formatChangelogDate } from "../../core/changelog";
import { embed } from "../../bot/embeds";
import { interpolate } from "../../i18n";
import type { Command, ComponentHandler } from "../../bot/types";

/** IDs des commandes globales, pour des mentions cliquables (</embed:id>). Charges une fois. */
let commandIds: Map<string, string> | null = null;
async function loadCommandIds(client: Client): Promise<Map<string, string>> {
  if (commandIds) return commandIds;
  const fetched = await client.application?.commands.fetch().catch(() => null);
  if (!fetched) return new Map();
  commandIds = new Map([...fetched.values()].map((c) => [c.name, c.id]));
  return commandIds;
}

export function commandMention(name: string, ids: Map<string, string>): string {
  const id = ids.get(name);
  return id ? `</${name}:${id}>` : `\`/${name}\``;
}

export function newsPayload(page: number, userId: string, ids: Map<string, string>) {
  const p = changelogPage(page);
  const entry = CHANGELOG[p];
  const e = embed()
    .setTitle(`🌙 Nouveautés — ${interpolate(entry.title)}`)
    .setDescription(entry.items.map((line) => `• ${interpolate(line)}`).join("\n").slice(0, 4096))
    .setFooter({ text: `${formatChangelogDate(entry.date)} · page ${p + 1}/${CHANGELOG.length}` });
  if (entry.commands?.length) e.addFields({ name: "Nouvelles commandes", value: entry.commands.map((c) => commandMention(c, ids)).join(" ") });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`news:${userId}:${p - 1}`).setEmoji("◀").setLabel("Plus récent").setStyle(ButtonStyle.Secondary).setDisabled(p === 0),
    new ButtonBuilder().setCustomId(`news:${userId}:${p + 1}`).setEmoji("▶").setLabel("Plus ancien").setStyle(ButtonStyle.Secondary).setDisabled(p >= CHANGELOG.length - 1),
  );
  return { embeds: [e], components: CHANGELOG.length > 1 ? [row] : [], allowedMentions: { parse: [] as never[] } };
}

export const newsCommand: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("nouveautes").setDescription("Les nouvelles fonctions et commandes du bot"),
  async execute(interaction) {
    await interaction.reply(newsPayload(0, interaction.user.id, await loadCommandIds(interaction.client)));
  },
};

export const newsButtons: ComponentHandler = {
  prefix: "news",
  module: "core",
  async handle(interaction, _ctx, [ownerId, page]) {
    if (!interaction.isButton()) return;
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: "Lance `+nouveautes` pour parcourir le journal toi-même.", flags: MessageFlags.Ephemeral });
    }
    await interaction.update(newsPayload(Number(page), ownerId, await loadCommandIds(interaction.client)));
  },
};
