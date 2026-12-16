import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder, type Message, type PartialMessage } from "discord.js";
import { db } from "../../db";
import { embed, errorEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command, type ComponentHandler } from "../../bot/types";

const SNIPE_TTL = 24 * 60 * 60 * 1000;

interface SnipedMessage {
  guildId: string;
  author: string;
  content: string;
  attachments: string[];
  deletedAt: number;
}

const snipes = new Map<string, SnipedMessage>();

export function rememberDeletedMessage(message: Message | PartialMessage, now = Date.now()): void {
  if (!message.guildId || message.author?.bot) return;
  snipes.set(message.channelId, {
    guildId: message.guildId,
    author: message.author?.username ?? "Auteur inconnu",
    content: message.content ?? "",
    attachments: [...(message.attachments?.values() ?? [])].map((file) => file.url).slice(0, 5),
    deletedAt: now,
  });
  for (const [channelId, entry] of snipes) if (now - entry.deletedAt > SNIPE_TTL) snipes.delete(channelId);
}

export function getSnipedMessage(channelId: string, guildId: string, now = Date.now()): SnipedMessage | null {
  const entry = snipes.get(channelId);
  if (!entry || entry.guildId !== guildId || now - entry.deletedAt > SNIPE_TTL) {
    snipes.delete(channelId);
    return null;
  }
  return entry;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** On garde les 5 derniers pings de chaque membre. */
export const PINGS_KEPT = 5;

/** Enregistre les membres mentionnes par ce message (ni bots, ni l'auteur lui-meme). */
export function recordPings(message: Pick<Message, "guildId" | "channelId" | "id" | "content" | "createdTimestamp"> & { author: { id: string; bot: boolean }; mentionedIds: string[] }): number {
  if (!message.guildId || message.author.bot) return 0;
  let count = 0;
  for (const userId of new Set(message.mentionedIds)) {
    if (userId === message.author.id) continue;
    db()
      .prepare("INSERT OR REPLACE INTO pings (guild_id, user_id, channel_id, message_id, author_id, content, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(message.guildId, userId, message.channelId, message.id, message.author.id, clip(message.content || "[message sans texte]", 500), message.createdTimestamp);
    db()
      .prepare("DELETE FROM pings WHERE guild_id = ? AND user_id = ? AND message_id NOT IN (SELECT message_id FROM pings WHERE guild_id = ? AND user_id = ? ORDER BY at DESC LIMIT ?)")
      .run(message.guildId, userId, message.guildId, userId, PINGS_KEPT);
    count++;
  }
  return count;
}

export function lastPings(guildId: string, userId: string): { channelId: string; messageId: string; authorId: string; content: string; at: number }[] {
  return (db().prepare("SELECT * FROM pings WHERE guild_id = ? AND user_id = ? ORDER BY at DESC LIMIT ?").all(guildId, userId, PINGS_KEPT) as Record<string, never>[]).map((r) => ({
    channelId: r.channel_id,
    messageId: r.message_id,
    authorId: r.author_id,
    content: r.content,
    at: r.at,
  }));
}

const last: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("last")
    .setDescription("Tes 5 derniers pings, avec un bouton pour aller y répondre")
    .addSubcommand((s) => s.setName("ping").setDescription("Les 5 derniers messages qui t'ont mentionné")),
  async execute(interaction) {
    const pings = lastPings(interaction.guildId, interaction.user.id);
    if (!pings.length) return interaction.reply({ embeds: [errorEmbed("Personne ne t'a mentionné récemment sur ce serveur.")], flags: MessageFlags.Ephemeral });
    const body = pings
      .map((p, i) => `**${i + 1}.** <@${p.authorId}> dans <#${p.channelId}> · <t:${Math.floor(p.at / 1000)}:R>\n${clip(p.content, 300)}`)
      .join("\n\n");
    // Bouton lien : il ouvre le message, et c'est toi qui reponds (le bot n'ecrit rien a ta place).
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      pings.map((p, i) =>
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel(`Répondre ${i + 1}`)
          .setURL(`https://discord.com/channels/${interaction.guildId}/${p.channelId}/${p.messageId}`),
      ),
    );
    return interaction.reply({ embeds: [embed().setTitle("Tes 5 derniers pings").setDescription(body)], components: [row], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  },
};

const snipe: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("snipe").setDescription("Afficher le dernier message supprimé dans ce salon"),
  async execute(interaction) {
    const deleted = getSnipedMessage(interaction.channelId, interaction.guildId);
    if (!deleted) return interaction.reply({ embeds: [errorEmbed("Aucun message supprimé récemment dans ce salon.")], flags: MessageFlags.Ephemeral });
    const description = deleted.content || "[message sans texte]";
    const attachments = deleted.attachments.slice(0, 2).map((url) => clip(url, 250));
    const details = [
      `**Auteur :** ${deleted.author}`,
      `**Supprimé :** <t:${Math.floor(deleted.deletedAt / 1000)}:R>`,
      ...(attachments.length ? [`**Pièces jointes :** ${attachments.join("\n")}`] : []),
    ];
    await interaction.reply({
      embeds: [embed().setTitle("Dernier message supprimé").setDescription(`${clip(description, 1800)}\n\n${details.join("\n")}`)],
      allowedMentions: { parse: [] },
    });
  },
};

export const historyCommands: Command[] = [last, snipe];
export const historyComponents: ComponentHandler[] = [];
export const historyEvents: BotModule["events"] = [
  defineEvent({ event: "messageDelete", run: (_client, message) => rememberDeletedMessage(message) }),
  defineEvent({
    event: "messageCreate",
    run: (_client, message) => {
      if (!message.inGuild() || message.author.bot || !message.mentions.users.size) return;
      recordPings({
        guildId: message.guildId,
        channelId: message.channelId,
        id: message.id,
        content: message.content,
        createdTimestamp: message.createdTimestamp,
        author: message.author,
        mentionedIds: [...message.mentions.users.keys()],
      });
    },
  }),
];
