/**
 * +afk [raison], +userinfo [membre], +nick @membre [pseudo] et +say message.
 */
import { PermissionFlagsBits, SlashCommandBuilder, type GuildMember, type Message, type User } from "discord.js";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { isBotOwner } from "../../bot/owners";
import type { Command } from "../../bot/types";
import { db } from "../../db";
import { listCases } from "../moderation/service";

// ---------------------------------------------------------------------------------------------
// AFK
// ---------------------------------------------------------------------------------------------

export interface AfkEntry {
  reason: string | null;
  since: number;
  /** Pseudo avant le « [AFK] » ajoute par le bot (null = pas de pseudo) ; undefined si le bot n'a pas touche au pseudo. */
  oldNick: string | null | undefined;
}

const AFK_TAG = "[AFK] ";
/** Un message envoye juste apres +afk ne doit pas l'annuler aussitot. */
const AFK_GRACE_MS = 5_000;
/** Les messages du bot sur l'AFK s'effacent apres ce delai. */
const NOTICE_TTL = 15_000;

export function getAfk(guildId: string, userId: string): AfkEntry | null {
  const row = db().prepare("SELECT reason, since, old_nick, nick_changed FROM afk WHERE guild_id = ? AND user_id = ?").get(guildId, userId) as
    | { reason: string | null; since: number; old_nick: string | null; nick_changed: number }
    | undefined;
  return row ? { reason: row.reason, since: row.since, oldNick: row.nick_changed ? row.old_nick : undefined } : null;
}

export function setAfk(guildId: string, userId: string, entry: AfkEntry): void {
  db()
    .prepare("INSERT INTO afk (guild_id, user_id, reason, since, old_nick, nick_changed) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET reason = excluded.reason, since = excluded.since, old_nick = excluded.old_nick, nick_changed = excluded.nick_changed")
    .run(guildId, userId, entry.reason, entry.since, entry.oldNick ?? null, entry.oldNick === undefined ? 0 : 1);
}

export function clearAfk(guildId: string, userId: string): void {
  db().prepare("DELETE FROM afk WHERE guild_id = ? AND user_id = ?").run(guildId, userId);
}

/** Pseudo avec « [AFK] » devant, coupe a 32 caracteres. */
export function afkNickname(displayName: string): string {
  return (AFK_TAG + displayName).slice(0, 32);
}

const brief = (sent: Message | null) => sent && setTimeout(() => void sent.delete().catch(() => null), NOTICE_TTL).unref();

const afk: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("afk")
    .setDescription("Te mettre AFK : le bot prévient ceux qui te mentionnent")
    .addStringOption((o) => o.setName("raison").setDescription("Pourquoi tu es absent").setMaxLength(200)),
  async execute(interaction) {
    const member = interaction.member;
    const reason = interaction.options.getString("raison")?.trim() || null;
    let oldNick: string | null | undefined;
    // Le « [AFK] » devant le pseudo est un bonus : sans permission (ou pour le proprietaire du serveur), on s'en passe.
    if (member.manageable && !member.displayName.startsWith(AFK_TAG)) {
      const before = member.nickname;
      if (await member.setNickname(afkNickname(member.displayName), "AFK").then(() => true).catch(() => false)) oldNick = before;
    }
    setAfk(interaction.guildId, member.id, { reason, since: Date.now(), oldNick });
    await interaction.reply({ embeds: [successEmbed(`<@${member.id}> est maintenant AFK${reason ? ` : ${reason}` : ""}.`)], allowedMentions: { parse: [] } });
  },
};

async function leaveAfk(member: GuildMember, entry: AfkEntry): Promise<void> {
  clearAfk(member.guild.id, member.id);
  if (entry.oldNick !== undefined && member.manageable && member.displayName.startsWith(AFK_TAG.trim())) await member.setNickname(entry.oldNick, "Retour d'AFK").catch(() => null);
}

/** Retour automatique quand le membre ecrit, et rappel quand on mentionne quelqu'un d'AFK. */
export async function onAfkMessage(message: Message): Promise<void> {
  if (!message.inGuild() || message.author.bot || message.system) return;
  const guildId = message.guildId;
  const own = getAfk(guildId, message.author.id);
  if (own && !/^\+afk\b/i.test(message.content) && Date.now() - own.since > AFK_GRACE_MS && message.member) {
    await leaveAfk(message.member, own);
    brief(await message.reply({ content: `Bon retour <@${message.author.id}>, tu n'es plus AFK (absent <t:${Math.floor(own.since / 1000)}:R>).`, allowedMentions: { parse: [] } }).catch(() => null));
  }
  const notices: string[] = [];
  for (const user of message.mentions.users.values()) {
    if (user.id === message.author.id || user.bot) continue;
    const entry = getAfk(guildId, user.id);
    if (entry) notices.push(`**${user.displayName}** est AFK <t:${Math.floor(entry.since / 1000)}:R>${entry.reason ? ` : ${entry.reason}` : "."}`);
    if (notices.length >= 5) break;
  }
  if (notices.length) brief(await message.reply({ content: notices.join("\n"), allowedMentions: { parse: [] } }).catch(() => null));
}

// ---------------------------------------------------------------------------------------------
// Userinfo
// ---------------------------------------------------------------------------------------------

const ts = (ms: number) => `<t:${Math.floor(ms / 1000)}:D> (<t:${Math.floor(ms / 1000)}:R>)`;

export function userInfoFields(user: User, member: GuildMember | null, extra: { afk: AfkEntry | null; cases: number | null }): { name: string; value: string; inline?: boolean }[] {
  const fields: { name: string; value: string; inline?: boolean }[] = [
    { name: "Identité", value: `<@${user.id}>\n\`${user.username}\`${user.globalName ? ` (${user.globalName})` : ""}\nID : \`${user.id}\``, inline: true },
    { name: "Compte créé", value: ts(user.createdTimestamp), inline: true },
  ];
  if (member) {
    fields.push({ name: "A rejoint le serveur", value: member.joinedTimestamp ? ts(member.joinedTimestamp) : "Inconnu", inline: true });
    if (member.nickname) fields.push({ name: "Pseudo sur le serveur", value: member.nickname, inline: true });
    if (member.premiumSinceTimestamp) fields.push({ name: "Booste depuis", value: ts(member.premiumSinceTimestamp), inline: true });
    const roles = member.roles.cache.filter((r) => r.id !== member.guild.id).sort((a, b) => b.position - a.position);
    const shown = [...roles.values()].slice(0, 15).map((r) => `<@&${r.id}>`);
    fields.push({ name: `Rôles (${roles.size})`, value: shown.length ? shown.join(" ") + (roles.size > 15 ? ` … +${roles.size - 15}` : "") : "Aucun" });
  } else {
    fields.push({ name: "Serveur", value: "N'est pas sur ce serveur.", inline: true });
  }
  if (extra.afk) fields.push({ name: "AFK", value: `Depuis <t:${Math.floor(extra.afk.since / 1000)}:R>${extra.afk.reason ? ` : ${extra.afk.reason}` : ""}` });
  if (extra.cases !== null) fields.push({ name: "Sanctions", value: extra.cases ? `${extra.cases} dossier(s), voir \`+casier\`` : "Aucune", inline: true });
  if (user.bot) fields.push({ name: "Type", value: "Bot", inline: true });
  return fields;
}

const userinfo: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("userinfo")
    .setDescription("Infos sur un membre (mention, ID ou nom ; toi par défaut)")
    .addUserOption((o) => o.setName("membre").setDescription("Membre ou ID")),
  async execute(interaction) {
    const user = interaction.options.getUser("membre") ?? interaction.user;
    const full = await interaction.client.users.fetch(user.id, { force: true }).catch(() => user);
    const member = interaction.options.getMember("membre") ?? (user.id === interaction.user.id ? interaction.member : await interaction.guild.members.fetch(user.id).catch(() => null));
    // Le nombre de sanctions n'est montre qu'au staff.
    const staff = isBotOwner(interaction.user.id) || interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers);
    const e = embed(member?.displayColor || COLORS.accent)
      .setAuthor({ name: member?.displayName ?? full.displayName, iconURL: full.displayAvatarURL({ size: 128 }) })
      .setThumbnail((member ?? full).displayAvatarURL({ size: 256 }))
      .addFields(userInfoFields(full, member, { afk: getAfk(interaction.guildId, full.id), cases: staff ? listCases(interaction.guildId, full.id, 500).length : null }));
    const banner = full.bannerURL({ size: 1024 });
    if (banner) e.setImage(banner);
    await interaction.reply({ embeds: [e], allowedMentions: { parse: [] } });
  },
};

// ---------------------------------------------------------------------------------------------
// Nick
// ---------------------------------------------------------------------------------------------

/** Pseudo : 1 a 32 caracteres ; vide ou « reset » = nom d'origine (null) ; undefined si trop long. */
export function cleanNickname(raw: string | null): string | null | undefined {
  const name = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!name || ["reset", "aucun", "defaut", "défaut"].includes(name.toLowerCase())) return null;
  return name.length <= 32 ? name : undefined;
}

const nick: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("nick")
    .setDescription("Changer le pseudo d'un membre (ou du bot) sur ce serveur")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .addUserOption((o) => o.setName("membre").setDescription("Membre à renommer (mentionne le bot pour le renommer)").setRequired(true))
    .addStringOption((o) => o.setName("pseudo").setDescription("Nouveau pseudo (vide ou « reset » : nom d'origine)").setMaxLength(32)),
  async execute(interaction) {
    const target = interaction.options.getMember("membre");
    if (!target) return interaction.reply({ embeds: [errorEmbed("Ce membre n'est pas sur le serveur.")] });
    const name = cleanNickname(interaction.options.getString("pseudo"));
    if (name === undefined) return interaction.reply({ embeds: [errorEmbed("Le pseudo doit faire 32 caractères au plus.")] });
    const isBot = target.id === interaction.client.user.id;
    if (!isBot) {
      if (target.id === interaction.guild.ownerId) return interaction.reply({ embeds: [errorEmbed("Discord ne permet pas de changer le pseudo du propriétaire du serveur.")] });
      const above = target.id !== interaction.user.id && !isBotOwner(interaction.user.id) && interaction.user.id !== interaction.guild.ownerId && target.roles.highest.position >= interaction.member.roles.highest.position;
      if (above) return interaction.reply({ embeds: [errorEmbed("Ce membre a un rôle égal ou supérieur au tien.")] });
      if (!target.manageable) return interaction.reply({ embeds: [errorEmbed("Ce membre a un rôle égal ou supérieur à celui du bot.")] });
    }
    try {
      await target.setNickname(name, `Demandé par ${interaction.user.tag}`);
    } catch {
      return interaction.reply({ embeds: [errorEmbed("Discord a refusé : le bot a besoin de la permission « Gérer les pseudos ».")] });
    }
    const who = isBot ? "Je m'appelle" : `<@${target.id}> s'appelle`;
    return interaction.reply({
      embeds: [successEmbed(name ? `${who} maintenant **${name}** sur ce serveur.` : `${isBot ? "J'ai" : `<@${target.id}> a`} repris ${isBot ? "mon" : "son"} nom d'origine.`)],
      allowedMentions: { parse: [] },
    });
  },
};

// ---------------------------------------------------------------------------------------------
// Say
// ---------------------------------------------------------------------------------------------

/** Texte a repeter : tout ce qui suit « +say », retours a la ligne et mise en forme compris. */
export function sayText(content: string): string {
  return content.replace(/^\s*\+say\b[ \t]*\n?/i, "").trim();
}

const say: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("say")
    .setDescription("Faire écrire un message au bot (la commande est supprimée)")
    // Staff seulement : « Exclure temporairement des membres » (les modérateurs), pas « Gérer les messages ».
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addStringOption((o) => o.setName("message").setDescription("Texte à écrire").setRequired(true).setMaxLength(2000)),
  async execute(interaction) {
    const source = (interaction as unknown as { message?: Message<true> }).message;
    const text = source ? sayText(source.content) : interaction.options.getString("message", true).trim();
    if (!text) return interaction.reply({ embeds: [errorEmbed("Écris le message après la commande : `+say bonjour`.")] });
    if (text.length > 2000) return interaction.reply({ embeds: [errorEmbed("Le message doit faire 2000 caractères au plus.")] });
    if (!source) return interaction.reply({ content: text, allowedMentions: { parse: ["users"] } });
    await source.delete().catch(() => null);
    // Pas de @everyone, @here ni de mention de role : seulement les membres.
    return source.channel.send({ content: text, allowedMentions: { parse: ["users"] } });
  },
};

export const utilityCommands: Command[] = [afk, userinfo, nick, say];
