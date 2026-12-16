/**
 * /embed creer et /embed modifier : publier un embed personnalise dans un salon.
 * Une option de commande slash ne peut pas contenir de retour a la ligne : sans option « texte »,
 * une fenetre de saisie (champ multi-lignes) s'ouvre ; dans l'option « texte », « \n » fait un retour a la ligne.
 */
import { botName } from "../../bot/brand";
import {
  ActionRowBuilder,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
} from "discord.js";
import crypto from "node:crypto";
import { errorEmbed, successEmbed } from "../../bot/embeds";
import type { Command, ComponentHandler } from "../../bot/types";

export interface EmbedDraft {
  mode: "create" | "edit";
  channelId: string;
  messageId: string | null;
  color: number | null;
  title: string;
  description: string;
  image: string;
  thumbnail: string;
  footer: string;
  mention: string;
}

/** « 8B1A4A », « #8b1a4a » -> nombre ; autre chose -> null. */
export function parseHexColor(input: string | null | undefined): number | null {
  const hex = String(input ?? "").trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(hex) ? Number.parseInt(hex, 16) : null;
}

/** Texte saisi en option : « \n » devient un retour a la ligne. */
export function optionText(input: string | null | undefined): string {
  return String(input ?? "").replace(/\\n/g, "\n").trim();
}

/** Lien ou ID de message -> { channelId?, messageId }. */
export function parseMessageRef(input: string): { channelId: string | null; messageId: string } | null {
  const link = input.match(/channels\/\d+\/(\d{17,20})\/(\d{17,20})/);
  if (link) return { channelId: link[1], messageId: link[2] };
  const id = input.trim().match(/^\d{17,20}$/);
  return id ? { channelId: null, messageId: id[0] } : null;
}

const https = (url: string) => (/^https:\/\/\S+$/.test(url.trim()) ? url.trim() : "");

export function buildCustomEmbed(d: Pick<EmbedDraft, "color" | "title" | "description" | "image" | "thumbnail" | "footer">): EmbedBuilder {
  const e = new EmbedBuilder().setColor(d.color ?? 0xc8ccd4);
  if (d.title) e.setTitle(d.title.slice(0, 256));
  if (d.description) e.setDescription(d.description.slice(0, 4096));
  if (https(d.image)) e.setImage(https(d.image));
  if (https(d.thumbnail)) e.setThumbnail(https(d.thumbnail));
  if (d.footer) e.setFooter({ text: d.footer.slice(0, 2048) });
  return e;
}

/** Mentions autorisees : @everyone / @here seulement pour qui en a le droit ; roles mentionnes explicitement. */
function allowedMentions(member: GuildMember, text: string) {
  const everyone = /@(everyone|here)/.test(text) && member.permissions.has(PermissionFlagsBits.MentionEveryone);
  const roles = [...text.matchAll(/<@&(\d{17,20})>/g)].map((m) => m[1]);
  const users = [...text.matchAll(/<@!?(\d{17,20})>/g)].map((m) => m[1]);
  return { parse: everyone ? (["everyone"] as const) : ([] as const), roles, users } as never;
}

async function publish(guild: Guild, member: GuildMember, d: EmbedDraft): Promise<string> {
  const channel = guild.channels.cache.get(d.channelId) as GuildTextBasedChannel | undefined;
  if (!channel?.isTextBased()) throw new Error("Salon introuvable.");
  if (!d.description && !d.title && !https(d.image)) throw new Error("L'embed est vide : ajoute au moins un texte, un titre ou une image.");
  const payload = { content: d.mention || undefined, embeds: [buildCustomEmbed(d)], allowedMentions: allowedMentions(member, d.mention) };
  if (d.mode === "edit" && d.messageId) {
    const message = await channel.messages.fetch(d.messageId).catch(() => null);
    if (!message) throw new Error("Message introuvable dans ce salon.");
    if (message.author.id !== guild.client.user.id) throw new Error(`Seuls les messages envoyés par ${botName()} peuvent être modifiés.`);
    await message.edit({ content: d.mention || null, embeds: [buildCustomEmbed(d)], allowedMentions: payload.allowedMentions });
    return message.url;
  }
  return (await channel.send(payload)).url;
}

/** Brouillons en attente de la fenetre de saisie (cle aleatoire, 15 min). */
const drafts = new Map<string, { draft: EmbedDraft; expires: number }>();

function modalFor(key: string, d: EmbedDraft): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`emb:${key}`)
    .setTitle(d.mode === "edit" ? "Modifier l'embed" : "Nouvel embed")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("title").setLabel("Titre (facultatif)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(256).setValue(d.title),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("description")
          .setLabel("Texte (retours à la ligne acceptés)")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(4000)
          .setValue(d.description.slice(0, 4000)),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("mention").setLabel("Mention au-dessus (ex : @everyone)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(500).setValue(d.mention),
      ),
    );
}

export const embedCommand: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("embed")
    .setDescription("Publier ou modifier un embed personnalisé")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addSubcommand((s) =>
      s
        .setName("creer")
        .setDescription("Publier un embed (sans « texte », une fenêtre multi-lignes s'ouvre)")
        .addStringOption((o) => o.setName("couleur").setDescription("Couleur hexadécimale, ex : 8B1A4A").setMaxLength(7))
        .addStringOption((o) => o.setName("texte").setDescription("Texte de l'embed (\\n = retour à la ligne)").setMaxLength(4000))
        .addChannelOption((o) => o.setName("salon").setDescription("Salon (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addStringOption((o) => o.setName("titre").setDescription("Titre").setMaxLength(256))
        .addStringOption((o) => o.setName("image").setDescription("Grande image (lien https)"))
        .addStringOption((o) => o.setName("miniature").setDescription("Miniature (lien https)"))
        .addStringOption((o) => o.setName("pied").setDescription("Pied de page").setMaxLength(2048))
        .addStringOption((o) => o.setName("mention").setDescription("Mention au-dessus de l'embed, ex : @everyone").setMaxLength(500)),
    )
    .addSubcommand((s) =>
      s
        .setName("modifier")
        .setDescription("Modifier un embed envoyé par le bot (fenêtre pré-remplie)")
        .addStringOption((o) => o.setName("message").setDescription("Lien ou ID du message").setRequired(true))
        .addStringOption((o) => o.setName("couleur").setDescription("Nouvelle couleur hexadécimale").setMaxLength(7)),
    ),
  async execute(interaction) {
    const ephemeral = { flags: MessageFlags.Ephemeral } as const;
    const sub = interaction.options.getSubcommand();

    if (sub === "modifier") {
      const ref = parseMessageRef(interaction.options.getString("message", true));
      if (!ref) return interaction.reply({ embeds: [errorEmbed("Donne le lien du message (clic droit > Copier le lien du message).")], ...ephemeral });
      const channel = (ref.channelId ? interaction.guild.channels.cache.get(ref.channelId) : interaction.channel) as GuildTextBasedChannel | null;
      const message = channel?.isTextBased() ? await channel.messages.fetch(ref.messageId).catch(() => null) : null;
      if (!message || message.author.id !== interaction.client.user.id || !message.embeds[0]) {
        return interaction.reply({ embeds: [errorEmbed(`Message introuvable, ou ce n'est pas un embed envoyé par ${botName()}.`)], ...ephemeral });
      }
      const e = message.embeds[0];
      const draft: EmbedDraft = {
        mode: "edit",
        channelId: message.channelId,
        messageId: message.id,
        color: parseHexColor(interaction.options.getString("couleur")) ?? e.color ?? null,
        title: e.title ?? "",
        description: e.description ?? "",
        image: e.image?.url ?? "",
        thumbnail: e.thumbnail?.url ?? "",
        footer: e.footer?.text ?? "",
        mention: message.content ?? "",
      };
      const key = crypto.randomBytes(6).toString("hex");
      drafts.set(key, { draft, expires: Date.now() + 15 * 60_000 });
      return interaction.showModal(modalFor(key, draft));
    }

    const rawColor = interaction.options.getString("couleur");
    const color = parseHexColor(rawColor);
    if (rawColor && color === null) return interaction.reply({ embeds: [errorEmbed("Couleur invalide : utilise 6 caractères hexadécimaux, ex : 8B1A4A.")], ...ephemeral });
    const draft: EmbedDraft = {
      mode: "create",
      channelId: interaction.options.getChannel("salon")?.id ?? interaction.channelId,
      messageId: null,
      color,
      title: interaction.options.getString("titre") ?? "",
      description: optionText(interaction.options.getString("texte")),
      image: interaction.options.getString("image") ?? "",
      thumbnail: interaction.options.getString("miniature") ?? "",
      footer: interaction.options.getString("pied") ?? "",
      mention: interaction.options.getString("mention") ?? "",
    };
    if (!draft.description) {
      const key = crypto.randomBytes(6).toString("hex");
      drafts.set(key, { draft, expires: Date.now() + 15 * 60_000 });
      return interaction.showModal(modalFor(key, draft));
    }
    try {
      const url = await publish(interaction.guild, interaction.member, draft);
      return interaction.reply({ embeds: [successEmbed(`Embed publié : ${url}`)], ...ephemeral });
    } catch (err) {
      return interaction.reply({ embeds: [errorEmbed((err as Error).message)], ...ephemeral });
    }
  },
};

export const embedModal: ComponentHandler = {
  prefix: "emb",
  module: "core",
  async handle(interaction, _ctx, [key]) {
    if (!interaction.isModalSubmit()) return;
    const ephemeral = { flags: MessageFlags.Ephemeral } as const;
    const entry = drafts.get(key);
    drafts.delete(key);
    for (const [k, v] of drafts) if (v.expires < Date.now()) drafts.delete(k);
    if (!entry || entry.expires < Date.now()) return interaction.reply({ embeds: [errorEmbed("Ce brouillon a expiré : relance la commande.")], ...ephemeral });
    const d: EmbedDraft = {
      ...entry.draft,
      title: interaction.fields.getTextInputValue("title").trim(),
      description: interaction.fields.getTextInputValue("description").trim(),
      mention: interaction.fields.getTextInputValue("mention").trim(),
    };
    try {
      const url = await publish(interaction.guild, interaction.member, d);
      return interaction.reply({ embeds: [successEmbed(`${d.mode === "edit" ? "Embed modifié" : "Embed publié"} : ${url}`)], ...ephemeral });
    } catch (err) {
      return interaction.reply({ embeds: [errorEmbed((err as Error).message)], ...ephemeral });
    }
  },
};
