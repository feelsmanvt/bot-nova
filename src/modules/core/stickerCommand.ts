/**
 * +sticker (ou +stickers) : gerer les stickers du serveur.
 *   +sticker add nom        + image jointe          -> ajoute l'image comme sticker
 *   +sticker add [nom]      en reponse a un message qui a un sticker (ou avec un sticker) -> le copie
 *   +sticker add lien nom                            -> depuis un lien
 *   +sticker rename ancien nom -> nouveau nom        (ou en reponse a un message avec le sticker)
 *   +sticker remove nom                              (ou en reponse a un message avec le sticker)
 * « add » est facultatif : +sticker nom + image jointe marche aussi.
 */
import { DiscordAPIError, PermissionFlagsBits, SlashCommandBuilder, StickerFormatType, type Message, type Sticker } from "discord.js";
import { errorEmbed, successEmbed } from "../../bot/embeds";
import type { Command } from "../../bot/types";

export type StickerAction = "add" | "rename" | "remove";

/** Action et texte apres « +sticker[s] [action] ». */
export function stickerArgs(content: string): { action: StickerAction; text: string } {
  const rest = content.replace(/^\s*\+stickers?\b/i, "").trim();
  const m = rest.match(/^(add|ajouter|rename|renommer|renomme|remove|delete|del|supprimer|suppr|retirer)\b\s*/i);
  const word = m?.[1].toLowerCase() ?? "add";
  const action: StickerAction = /^(rename|renomm)/.test(word) ? "rename" : /^(add|ajout)/.test(word) ? "add" : "remove";
  return { action, text: m ? rest.slice(m[0].length).trim() : rest };
}

/** Nom de sticker : 2 a 30 caracteres, espaces permis ; null si impossible. */
export function stickerName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, 30);
  return name.length >= 2 ? name : null;
}

/** « ancien -> nouveau » (ou « ancien | nouveau ») ; sans separateur : seulement le nouveau nom. */
export function renameParts(text: string): { from: string | null; to: string | null } {
  const parts = text.split(/\s*(?:->|=>|→|\|)\s*/);
  if (parts.length >= 2) return { from: parts[0].trim() || null, to: stickerName(parts.slice(1).join(" ")) };
  return { from: null, to: stickerName(text) };
}

/** Sticker du serveur par nom (sans tenir compte des majuscules) ou par ID. */
export function findSticker<T extends { id: string; name: string }>(text: string, list: T[]): T | undefined {
  const wanted = text.trim().toLowerCase();
  return list.find((s) => s.id === wanted) ?? list.find((s) => s.name.toLowerCase() === wanted);
}

function failure(err: unknown): string {
  if (err instanceof DiscordAPIError) {
    if (err.code === 30039) return "le serveur n'a plus de place pour les stickers (boost pour en avoir plus)";
    if (err.code === 50045 || err.code === 50035) return "image refusée (512 Ko au plus, PNG, APNG ou GIF, idéalement 320 × 320)";
    if (err.code === 50013) return "le bot n'a pas la permission « Gérer les expressions »";
  }
  return "image introuvable ou refusée par Discord";
}

type Ctx = Parameters<Command["execute"]>[0];

/** Sticker joint a la commande, sinon au message auquel elle repond. */
async function stickerInMessage(source: Message<true>): Promise<Sticker | null> {
  const own = source.stickers.first();
  if (own) return own;
  const replied = source.reference ? await source.fetchReference().catch(() => null) : null;
  return replied?.stickers.first() ?? null;
}

async function addSticker(interaction: Ctx, source: Message<true>, text: string) {
  const words = text.split(/\s+/).filter(Boolean);
  const link = words.find((w) => /^https?:\/\/\S+$/i.test(w));
  const rest = words.filter((w) => w !== link).join(" ");
  const image = source.attachments.find((a) => (a.contentType ?? "").startsWith("image/") || /\.(png|apng|gif)$/i.test(a.name));
  let url = link ?? image?.url ?? null;
  let name = stickerName(rest);
  if (!url) {
    const copied = await stickerInMessage(source);
    if (copied) {
      if (copied.format === StickerFormatType.Lottie) return interaction.reply({ embeds: [errorEmbed("Ce sticker est un sticker officiel de Discord (format animé spécial) : il ne peut pas être copié.")] });
      url = copied.url;
      name ??= copied.name;
    }
  }
  if (!url) return interaction.reply({ embeds: [errorEmbed("Joins une image à ton message (`+sticker add nom`), donne un lien, ou réponds à un message qui contient un sticker.")] });
  name ??= stickerName((image?.name ?? "").replace(/\.\w+$/, ""));
  if (!name) return interaction.reply({ embeds: [errorEmbed("Donne un nom au sticker (2 à 30 caractères) : `+sticker add nom`.")] });

  await interaction.deferReply();
  try {
    const sticker = await interaction.guild.stickers.create({ file: url, name, tags: "⭐", reason: `Ajouté par ${interaction.user.tag}` });
    return interaction.editReply({ embeds: [successEmbed(`Sticker **${sticker.name}** ajouté.`).setThumbnail(sticker.url)] });
  } catch (err) {
    return interaction.editReply({ embeds: [errorEmbed(`Sticker pas ajouté : ${failure(err)}.`)] });
  }
}

async function targetSticker(interaction: Ctx, source: Message<true>, text: string): Promise<Sticker | undefined> {
  const list = [...(await interaction.guild.stickers.fetch().catch(() => interaction.guild.stickers.cache)).values()];
  if (text) return findSticker(text, list);
  const inMessage = await stickerInMessage(source);
  return inMessage ? list.find((s) => s.id === inMessage.id) : undefined;
}

async function renameSticker(interaction: Ctx, source: Message<true>, text: string) {
  const { from, to } = renameParts(text);
  if (!to) return interaction.reply({ embeds: [errorEmbed("Écris `+sticker rename ancien nom -> nouveau nom`, ou réponds à un message avec le sticker : `+sticker rename nouveau nom`.")] });
  const sticker = await targetSticker(interaction, source, from ?? "");
  if (!sticker) return interaction.reply({ embeds: [errorEmbed(from ? `Sticker introuvable sur ce serveur : **${from}**.` : "Indique le sticker : `+sticker rename ancien nom -> nouveau nom`, ou réponds à un message qui le contient.")] });
  const old = sticker.name;
  try {
    await sticker.edit({ name: to, reason: `Renommé par ${interaction.user.tag}` });
  } catch (err) {
    return interaction.reply({ embeds: [errorEmbed(`Pas renommé : ${failure(err)}.`)] });
  }
  return interaction.reply({ embeds: [successEmbed(`Le sticker **${old}** s'appelle maintenant **${to}**.`)] });
}

async function removeSticker(interaction: Ctx, source: Message<true>, text: string) {
  const sticker = await targetSticker(interaction, source, text);
  if (!sticker) return interaction.reply({ embeds: [errorEmbed(text ? `Sticker introuvable sur ce serveur : **${text}**.` : "Indique le sticker : `+sticker remove nom`, ou réponds à un message qui le contient.")] });
  try {
    await sticker.delete(`Retiré par ${interaction.user.tag}`);
  } catch (err) {
    return interaction.reply({ embeds: [errorEmbed(`Pas retiré : ${failure(err)}.`)] });
  }
  return interaction.reply({ embeds: [successEmbed(`Sticker **${sticker.name}** retiré.`)] });
}

function stickerCommand(name: "sticker" | "stickers"): Command {
  return {
    module: "core",
    data: new SlashCommandBuilder()
      .setName(name)
      .setDescription("Ajouter un sticker (image jointe, lien, copie), le renommer (rename) ou le retirer (remove)")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuildExpressions)
      .addStringOption((o) => o.setName("texte").setDescription("add nom / rename ancien -> nouveau / remove nom")),
    async execute(interaction) {
      const source = (interaction as unknown as { message?: Message<true> }).message;
      if (!source) return interaction.reply({ embeds: [errorEmbed("Utilise `+sticker` dans un salon, avec l'image jointe.")] });
      const { action, text } = stickerArgs(source.content);
      if (action === "rename") return renameSticker(interaction, source, text);
      if (action === "remove") return removeSticker(interaction, source, text);
      return addSticker(interaction, source, text);
    },
  };
}

export const stickerCommands: Command[] = [stickerCommand("sticker"), stickerCommand("stickers")];
