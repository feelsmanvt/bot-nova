/**
 * +soundboard : gerer les sons du soundboard du serveur.
 *   +soundboard add nom [emoji]      + fichier audio joint (MP3 ou OGG, 512 Ko et 5,2 s au plus)
 *   +soundboard add lien nom [emoji]
 *   +soundboard add ID nom           -> copie un son d'un autre serveur par son ID
 *   +soundboard rename ancien nom -> nouveau nom
 *   +soundboard remove nom
 * « add » est facultatif : +soundboard nom + fichier joint marche aussi.
 */
import { DiscordAPIError, PermissionFlagsBits, SlashCommandBuilder, type Message } from "discord.js";
import { errorEmbed, successEmbed } from "../../bot/embeds";
import type { Command } from "../../bot/types";
import { findSticker as findByName, renameParts } from "./stickerCommand";

export const MAX_SOUND_BYTES = 512 * 1024;
type Action = "add" | "rename" | "remove";

/** Action et texte apres « +soundboard [action] ». */
export function soundArgs(content: string): { action: Action; text: string } {
  const rest = content.replace(/^\s*\+soundboard\b/i, "").trim();
  const m = rest.match(/^(add|ajouter|rename|renommer|renomme|remove|delete|del|supprimer|suppr|retirer)\b\s*/i);
  const word = m?.[1].toLowerCase() ?? "add";
  const action: Action = /^(rename|renomm)/.test(word) ? "rename" : /^(add|ajout)/.test(word) ? "add" : "remove";
  return { action, text: m ? rest.slice(m[0].length).trim() : rest };
}

/** Nom de son : 2 a 32 caracteres, espaces permis ; null si impossible. */
export function soundName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, 32);
  return name.length >= 2 ? name : null;
}

/**
 * Ce que dit le texte d'un ajout : lien (ou ID d'un son a copier), emoji associe, nom.
 * Un mot fait seulement de symboles (😀) ou un emoji perso devient l'emoji du son.
 */
export function parseSoundAdd(text: string): { url: string | null; emojiId: string | null; emojiName: string | null; name: string | null } {
  let url: string | null = null;
  let emojiId: string | null = null;
  let emojiName: string | null = null;
  const words: string[] = [];
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const custom = w.match(/^<a?:\w+:(\d{17,20})>$/);
    if (!url && /^https?:\/\/\S+$/i.test(w)) url = w;
    else if (!url && /^\d{17,20}$/.test(w)) url = `https://cdn.discordapp.com/soundboard-sounds/${w}`;
    else if (custom && !emojiId && !emojiName) emojiId = custom[1];
    else if (!/[\p{L}\p{N}]/u.test(w) && /\p{Extended_Pictographic}/u.test(w) && !emojiId && !emojiName) emojiName = w;
    else words.push(w);
  }
  return { url, emojiId, emojiName, name: soundName(words.join(" ")) };
}

function failure(err: unknown): string {
  if (err instanceof DiscordAPIError) {
    if (err.code === 30045) return "le serveur n'a plus de place pour les sons (boost pour en avoir plus)";
    if (err.code === 50035 || err.code === 50045) return "son refusé (MP3 ou OGG, 512 Ko et 5,2 secondes au plus)";
    if (err.code === 50013) return "le bot n'a pas les permissions « Créer des expressions » / « Gérer les expressions »";
  }
  return "son introuvable ou refusé par Discord";
}

type Ctx = Parameters<Command["execute"]>[0];

async function download(url: string): Promise<{ data: Buffer; type: string } | string> {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) return "Je n'arrive pas à télécharger ce son (lien ou ID invalide ?).";
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_SOUND_BYTES) return `Ce son fait ${Math.round(data.length / 1024)} Ko : Discord accepte 512 Ko au plus.`;
  const type = (res.headers.get("content-type") ?? "").split(";")[0];
  return { data, type: type.startsWith("audio/") ? type : /\.ogg(\?|$)/i.test(url) ? "audio/ogg" : "audio/mpeg" };
}

async function addSound(interaction: Ctx, source: Message<true>, text: string) {
  const parsed = parseSoundAdd(text);
  const file = source.attachments.find((a) => (a.contentType ?? "").startsWith("audio/") || /\.(mp3|ogg)$/i.test(a.name));
  const url = parsed.url ?? file?.url ?? null;
  if (!url) return interaction.reply({ embeds: [errorEmbed("Joins un fichier MP3 ou OGG (`+soundboard add nom`), donne un lien, ou l'ID d'un son à copier.")] });
  const name = parsed.name ?? soundName((file?.name ?? "").replace(/\.\w+$/, "").replace(/[_-]+/g, " "));
  if (!name) return interaction.reply({ embeds: [errorEmbed("Donne un nom au son (2 à 32 caractères) : `+soundboard add nom`.")] });

  await interaction.deferReply();
  const got = await download(url);
  if (typeof got === "string") return interaction.editReply({ embeds: [errorEmbed(got)] });
  try {
    const sound = await interaction.guild.soundboardSounds.create({
      file: got.data,
      contentType: got.type,
      name,
      emojiId: parsed.emojiId ?? undefined,
      emojiName: parsed.emojiName ?? undefined,
      reason: `Ajouté par ${interaction.user.tag}`,
    });
    return interaction.editReply({ embeds: [successEmbed(`Son **${sound.name}** ajouté au soundboard.`)] });
  } catch (err) {
    return interaction.editReply({ embeds: [errorEmbed(`Son pas ajouté : ${failure(err)}.`)] });
  }
}

async function serverSounds(interaction: Ctx) {
  const list = await interaction.guild.soundboardSounds.fetch().catch(() => interaction.guild.soundboardSounds.cache);
  return [...list.values()].map((s) => ({ id: s.soundId, name: s.name, sound: s }));
}

async function renameSound(interaction: Ctx, text: string) {
  const { from, to } = renameParts(text);
  if (!from || !to || to.length > 32) return interaction.reply({ embeds: [errorEmbed("Écris `+soundboard rename ancien nom -> nouveau nom` (2 à 32 caractères).")] });
  const found = findByName(from, await serverSounds(interaction));
  if (!found) return interaction.reply({ embeds: [errorEmbed(`Son introuvable sur ce serveur : **${from}**.`)] });
  try {
    await interaction.guild.soundboardSounds.edit(found.id, { name: to, reason: `Renommé par ${interaction.user.tag}` });
  } catch (err) {
    return interaction.reply({ embeds: [errorEmbed(`Pas renommé : ${failure(err)}.`)] });
  }
  return interaction.reply({ embeds: [successEmbed(`Le son **${found.name}** s'appelle maintenant **${to}**.`)] });
}

async function removeSound(interaction: Ctx, text: string) {
  if (!text) return interaction.reply({ embeds: [errorEmbed("Indique le son : `+soundboard remove nom`.")] });
  const found = findByName(text, await serverSounds(interaction));
  if (!found) return interaction.reply({ embeds: [errorEmbed(`Son introuvable sur ce serveur : **${text}**.`)] });
  try {
    await interaction.guild.soundboardSounds.delete(found.id);
  } catch (err) {
    return interaction.reply({ embeds: [errorEmbed(`Pas retiré : ${failure(err)}.`)] });
  }
  return interaction.reply({ embeds: [successEmbed(`Son **${found.name}** retiré du soundboard.`)] });
}

export const soundboardCommand: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("soundboard")
    .setDescription("Ajouter un son (fichier joint, lien, ID), le renommer (rename) ou le retirer (remove)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuildExpressions)
    .addStringOption((o) => o.setName("texte").setDescription("add nom / rename ancien -> nouveau / remove nom")),
  async execute(interaction) {
    const source = (interaction as unknown as { message?: Message<true> }).message;
    if (!source) return interaction.reply({ embeds: [errorEmbed("Utilise `+soundboard` dans un salon, avec le fichier audio joint.")] });
    const { action, text } = soundArgs(source.content);
    if (action === "rename") return renameSound(interaction, text);
    if (action === "remove") return removeSound(interaction, text);
    return addSound(interaction, source, text);
  },
};
