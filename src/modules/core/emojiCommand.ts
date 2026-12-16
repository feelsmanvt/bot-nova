/**
 * +emoji (ou +emoji add) : ajoute au serveur un ou plusieurs emojis d'un autre serveur (colles tels quels),
 * une image par lien, ou une image jointe au message.
 *   +emoji add <:chat:123>            -> emoji « chat »
 *   +emoji add <:chat:123> minou      -> emoji « minou »
 *   +emoji add <:a:1> <:b:2> <:c:3>   -> les trois d'un coup
 *   +emoji add https://.../x.png nom  -> depuis un lien
 *   +emoji nom  (+ image jointe)      -> depuis l'image jointe
 */
import { DiscordAPIError, PermissionFlagsBits, SlashCommandBuilder, type Message } from "discord.js";
import { errorEmbed, successEmbed } from "../../bot/embeds";
import type { Command } from "../../bot/types";

/** Au plus ce nombre d'emojis par commande (Discord limite aussi le rythme). */
export const MAX_EMOJIS_AT_ONCE = 10;

export interface EmojiSource {
  name: string;
  url: string;
}

/** Texte apres « +emoji » ; « add » devant est facultatif (+emoji nom ou +emoji add nom). */
export function emojiArgs(content: string): string {
  return content.replace(/^\s*\+emoji\b/i, "").replace(/^\s*add\b/i, "");
}

const REMOVE_WORDS = /^\s*(remove|delete|del|supprimer|suppr|retirer)\b/i;

/** « +emoji remove ... » ? (retirer des emojis du serveur) */
export function isEmojiRemoval(content: string): boolean {
  return REMOVE_WORDS.test(content.replace(/^\s*\+emoji\b/i, ""));
}

/** Emojis du serveur designes par le texte : <:nom:id>, :nom: ou nom. Renvoie aussi les mots introuvables. */
export function emojisToRemove(text: string, server: { id: string; name: string | null }[]): { found: { id: string; name: string | null }[]; missing: string[] } {
  const words = text.replace(/^\s*\+emoji\b/i, "").replace(REMOVE_WORDS, "").trim().split(/\s+/).filter(Boolean);
  const found = new Map<string, { id: string; name: string | null }>();
  const missing: string[] = [];
  for (const w of words) {
    const id = w.match(/^<a?:\w+:(\d{17,20})>$/)?.[1] ?? (/^\d{17,20}$/.test(w) ? w : null);
    const name = w.replace(/^:|:$/g, "").toLowerCase();
    const e = id ? server.find((x) => x.id === id) : server.find((x) => x.name?.toLowerCase() === name);
    if (e) found.set(e.id, e);
    else missing.push(w);
  }
  return { found: [...found.values()], missing };
}

const RENAME_WORDS = /^\s*(rename|renommer|renomme)\b/i;

/** « +emoji rename :emoji: nouveaunom » : emoji vise (texte brut) et nouveau nom ; null si ce n'est pas un renommage. */
export function emojiRename(content: string): { target: string | null; name: string | null } | null {
  const rest = content.replace(/^\s*\+emoji\b/i, "");
  if (!RENAME_WORDS.test(rest)) return null;
  const [target, ...words] = rest.replace(RENAME_WORDS, "").trim().split(/\s+/).filter(Boolean);
  return { target: target ?? null, name: emojiName(words.join("_")) };
}

/** Nom valable pour Discord : lettres, chiffres et _, 2 a 32 caracteres ; null si impossible. */
export function emojiName(raw: string | null | undefined): string | null {
  const name = (raw ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return name.length >= 2 ? name : null;
}

/** Emojis perso trouves dans le texte (<:nom:id> ou <a:nom:id>). */
export function customEmojis(text: string): EmojiSource[] {
  const seen = new Set<string>();
  const found: EmojiSource[] = [];
  for (const m of text.matchAll(/<(a?):(\w{2,32}):(\d{17,20})>/g)) {
    if (seen.has(m[3])) continue;
    seen.add(m[3]);
    found.push({ name: m[2], url: `https://cdn.discordapp.com/emojis/${m[3]}.${m[1] ? "gif" : "png"}` });
  }
  return found;
}

/**
 * Ce qu'il faut ajouter, d'apres le texte apres « +emoji add » et les images jointes.
 * Renvoie un message d'erreur si rien d'utilisable.
 */
export function emojiSources(text: string, attachments: { url: string; name: string; contentType?: string | null }[]): EmojiSource[] | string {
  const customs = customEmojis(text);
  const rest = text.replace(/<a?:\w{2,32}:\d{17,20}>/g, " ").trim().split(/\s+/).filter(Boolean);
  if (customs.length) {
    // Un seul emoji suivi d'un mot : ce mot devient son nom.
    if (customs.length === 1 && rest.length) customs[0].name = emojiName(rest[0]) ?? customs[0].name;
    return customs.slice(0, MAX_EMOJIS_AT_ONCE);
  }
  const link = rest.find((w) => /^https?:\/\/\S+$/i.test(w));
  const words = rest.filter((w) => w !== link);
  const image = attachments.find((a) => (a.contentType ?? "").startsWith("image/") || /\.(png|jpe?g|gif|webp)$/i.test(a.name));
  const url = link ?? image?.url;
  if (!url) {
    if (rest.length && !/[a-z0-9]/i.test(rest.join(""))) return "C'est un emoji de base de Discord : il existe déjà sur tous les serveurs.";
    return "Colle un emoji d'un autre serveur, un lien vers une image, ou joins une image à ton message.";
  }
  const fileName = (link ? new URL(link).pathname : (image?.name ?? "")).split("/").pop()?.replace(/\.\w+$/, "");
  const name = emojiName(words[0]) ?? emojiName(fileName);
  if (!name) return "Donne un nom à l'emoji (2 caractères au moins) : `+emoji add lien nom`.";
  return [{ name, url }];
}

function failure(err: unknown): string {
  if (err instanceof DiscordAPIError) {
    if (err.code === 30008) return "le serveur n'a plus de place pour les emojis (boost pour en avoir plus)";
    if (err.code === 50035) return "image refusée (256 Ko au plus, format PNG, JPG, GIF ou WebP)";
    if (err.code === 50013) return "le bot n'a pas la permission « Gérer les expressions »";
  }
  return "image introuvable ou refusée par Discord";
}

export const emojiCommand: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("emoji")
    .setDescription("Ajouter un emoji (image jointe, lien), le renommer (rename) ou le retirer (remove)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuildExpressions)
    .addStringOption((o) => o.setName("emoji").setDescription("Emoji d'un autre serveur, lien vers une image, ou nom (avec une image jointe)"))
    .addStringOption((o) => o.setName("nom").setDescription("Nom du nouvel emoji")),
  async execute(interaction) {
    const source = (interaction as unknown as { message?: Message<true> }).message;
    if (source && isEmojiRemoval(source.content)) return removeEmojis(interaction, source.content);
    const rename = source ? emojiRename(source.content) : null;
    if (rename) return renameEmoji(interaction, rename);
    // En prefixe, on relit tout le message : plusieurs emojis peuvent etre colles d'un coup.
    const text = source
      ? emojiArgs(source.content)
      : [interaction.options.getString("emoji"), interaction.options.getString("nom")].filter(Boolean).join(" ");
    const attachments = source ? [...source.attachments.values()].map((a) => ({ url: a.url, name: a.name, contentType: a.contentType })) : [];
    const sources = emojiSources(text, attachments);
    if (typeof sources === "string") return interaction.reply({ embeds: [errorEmbed(sources)] });

    await interaction.deferReply();
    const added: string[] = [];
    const failed: string[] = [];
    for (const s of sources) {
      try {
        const emoji = await interaction.guild.emojis.create({ attachment: s.url, name: s.name, reason: `Ajouté par ${interaction.user.tag}` });
        added.push(`${emoji} \`:${emoji.name}:\``);
      } catch (err) {
        failed.push(`\`:${s.name}:\` : ${failure(err)}`);
        if (err instanceof DiscordAPIError && err.code === 30008) break;
      }
    }
    const lines = [added.length ? `Ajouté${added.length > 1 ? "s" : ""} : ${added.join(" ")}` : "", failed.length ? `Pas ajouté : ${failed.join(", ")}` : ""].filter(Boolean).join("\n");
    return interaction.editReply({ embeds: [added.length ? successEmbed(lines) : errorEmbed(lines)] });
  },
};

async function removeEmojis(interaction: Parameters<Command["execute"]>[0], content: string) {
  const { found, missing } = emojisToRemove(content, [...interaction.guild.emojis.cache.values()].map((e) => ({ id: e.id, name: e.name })));
  if (!found.length) {
    const why = missing.length ? `Emoji introuvable sur ce serveur : ${missing.map((m) => `\`${m}\``).join(", ")}.` : "Indique l'emoji à retirer : `+emoji remove :emoji:`.";
    return interaction.reply({ embeds: [errorEmbed(why)] });
  }
  await interaction.deferReply();
  const removed: string[] = [];
  const failed: string[] = [];
  for (const e of found.slice(0, MAX_EMOJIS_AT_ONCE)) {
    try {
      await interaction.guild.emojis.delete(e.id, `Retiré par ${interaction.user.tag}`);
      removed.push(`\`:${e.name}:\``);
    } catch (err) {
      failed.push(`\`:${e.name}:\` : ${failure(err)}`);
    }
  }
  const lines = [
    removed.length ? `Retiré${removed.length > 1 ? "s" : ""} : ${removed.join(" ")}` : "",
    failed.length ? `Pas retiré : ${failed.join(", ")}` : "",
    missing.length ? `Introuvable : ${missing.map((m) => `\`${m}\``).join(", ")}` : "",
  ].filter(Boolean).join("\n");
  return interaction.editReply({ embeds: [removed.length ? successEmbed(lines) : errorEmbed(lines)] });
}

async function renameEmoji(interaction: Parameters<Command["execute"]>[0], { target, name }: { target: string | null; name: string | null }) {
  if (!target || !name) return interaction.reply({ embeds: [errorEmbed("Écris l'emoji puis son nouveau nom : `+emoji rename :emoji: nouveaunom` (2 caractères au moins).")] });
  const { found } = emojisToRemove(target, [...interaction.guild.emojis.cache.values()].map((e) => ({ id: e.id, name: e.name })));
  const emoji = found[0] ? interaction.guild.emojis.cache.get(found[0].id) : undefined;
  if (!emoji) return interaction.reply({ embeds: [errorEmbed(`Emoji introuvable sur ce serveur : \`${target}\`.`)] });
  const old = emoji.name;
  try {
    await emoji.edit({ name, reason: `Renommé par ${interaction.user.tag}` });
  } catch (err) {
    return interaction.reply({ embeds: [errorEmbed(`Pas renommé : ${failure(err)}.`)] });
  }
  return interaction.reply({ embeds: [successEmbed(`${emoji} \`:${old}:\` s'appelle maintenant \`:${name}:\`.`)] });
}
