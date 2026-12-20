import { ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, type Guild } from "discord.js";
import { embed } from "../../bot/embeds";
import type { Command, ComponentHandler } from "../../bot/types";

const LIST_PAGE_LIMIT = 3500;

export interface ServerInfoData {
  name: string;
  id: string;
  ownerId: string;
  createdTimestamp: number;
  memberCount: number;
  channelCount: number;
  boostCount: number;
  boostLevel: number;
  roles: { id: string }[];
  emojis: { name: string; display: string }[];
}

export interface ServerInfoPage {
  title: string;
  description: string;
}

function splitEntries(entries: string[]): string[] {
  if (!entries.length) return ["Aucun."];
  const pages: string[] = [];
  let current = "";
  for (const entry of entries) {
    if (current && current.length + entry.length + 1 > LIST_PAGE_LIMIT) {
      pages.push(current);
      current = "";
    }
    current += `${current ? "\n" : ""}${entry}`;
  }
  if (current) pages.push(current);
  return pages;
}

export function serverInfoPages(data: ServerInfoData): ServerInfoPage[] {
  const roles = splitEntries(data.roles.map((role, index) => `${index + 1}. <@&${role.id}>`));
  const emojis = splitEntries(data.emojis.map((emoji, index) => `${index + 1}. ${emoji.display} \`:${emoji.name}:\``));
  const pages: ServerInfoPage[] = [
    {
      title: `Informations sur ${data.name}`,
      description: [
        `**Propriétaire :** <@${data.ownerId}>`,
        `**Membres :** ${data.memberCount}`,
        `**Salons :** ${data.channelCount}`,
        `**Boosts :** ${data.boostCount} · niveau ${data.boostLevel}`,
        `**Rôles :** ${data.roles.length}`,
        `**Émojis :** ${data.emojis.length}`,
        `**Création :** <t:${Math.floor(data.createdTimestamp / 1000)}:D>`,
        `**ID :** \`${data.id}\``,
      ].join("\n"),
    },
    ...roles.map((description, index) => ({
      title: `Rôles (${data.roles.length}) · ${index + 1}/${roles.length}`,
      description,
    })),
    ...emojis.map((description, index) => ({
      title: `Émojis (${data.emojis.length}) · ${index + 1}/${emojis.length}`,
      description,
    })),
  ];
  return pages;
}

function dataFor(guild: Guild): ServerInfoData {
  return {
    name: guild.name,
    id: guild.id,
    ownerId: guild.ownerId,
    createdTimestamp: guild.createdTimestamp,
    memberCount: guild.memberCount,
    channelCount: guild.channels.cache.size,
    boostCount: guild.premiumSubscriptionCount ?? 0,
    boostLevel: guild.premiumTier,
    roles: [...guild.roles.cache.values()]
      .filter((role) => role.id !== guild.id)
      .sort((a, b) => b.position - a.position)
      .map((role) => ({ id: role.id })),
    emojis: [...guild.emojis.cache.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((emoji) => ({ name: emoji.name, display: emoji.toString() })),
  };
}

export function serverInfoPayload(guild: Guild, page: number, userId: string) {
  const pages = serverInfoPages(dataFor(guild));
  const index = Number.isFinite(page) ? Math.max(0, Math.min(Math.floor(page), pages.length - 1)) : 0;
  const current = pages[index];
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`isrv:${userId}:${index - 1}`).setLabel("◀ Précédent").setStyle(ButtonStyle.Secondary).setDisabled(index === 0),
    new ButtonBuilder().setCustomId(`isrv:${userId}:count`).setLabel(`${index + 1}/${pages.length}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`isrv:${userId}:${index + 1}`).setLabel("Suivant ▶").setStyle(ButtonStyle.Secondary).setDisabled(index === pages.length - 1),
  );
  return {
    embeds: [embed().setTitle(current.title).setDescription(current.description).setFooter({ text: `Page ${index + 1}/${pages.length}` })],
    components: [row],
    allowedMentions: { parse: [] as never[] },
  };
}

export const serverInfoCommand: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("info-serveur").setDescription("Afficher les informations, rôles et émojis du serveur"),
  async execute(interaction) {
    await interaction.reply(serverInfoPayload(interaction.guild, 0, interaction.user.id));
  },
};

export const serverInfoButtons: ComponentHandler = {
  prefix: "isrv",
  module: "core",
  async handle(interaction, _ctx, [ownerId, page]) {
    if (!interaction.isButton()) return;
    if (interaction.user.id !== ownerId) {
      return interaction.reply({ content: "Lance `+info-serveur` pour consulter les informations du serveur.", ephemeral: true });
    }
    await interaction.update(serverInfoPayload(interaction.guild, Number(page), ownerId));
  },
};
