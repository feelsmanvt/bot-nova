import { altBanText, banAltsOf } from "../verification/altGuard";
import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandOptionsOnlyBuilder,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Message,
} from "discord.js";
import { formatDuration, MAX_TIMEOUT_MS, parseDuration } from "../../core/duration";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { Command, CommandContext } from "../../bot/types";
import { logCard, targetOf } from "../logs/card";
import { sendLogCard } from "../logs/send";
import { banUser, kickMember, muteMember, unbanUser, unmuteMember, warnMember } from "./actions";
import { checkHierarchy } from "./hierarchy";
import { isBotOwner } from "../../bot/owners";
import { isLockableChannel, lockTextChannel, unlockTextChannel } from "./channelLock";
import { createCase, deactivateCase, getCase, listCases, activeStrikePoints, warnToRemove } from "./service";

type Interaction = ChatInputCommandInteraction<"cached">;

async function fail(interaction: Interaction, message: string): Promise<null> {
  await interaction.reply({ embeds: [errorEmbed(message)], flags: MessageFlags.Ephemeral });
  return null;
}

/** Recupere le membre cible et verifie la hierarchie des roles (moderateur ET bot). */
async function targetMember(interaction: Interaction, ctx: CommandContext, option = "membre"): Promise<GuildMember | null> {
  const member = interaction.options.getMember(option);
  if (!member) return fail(interaction, ctx.t("mod.error.notMember"));
  const me = interaction.guild.members.me;
  if (!me) return fail(interaction, ctx.t("common.error"));
  const result = checkHierarchy({
    // Le createur du bot passe au-dessus de l'ordre des roles (Discord impose toujours celui du bot).
    moderator: { id: interaction.member.id, highestPosition: isBotOwner(interaction.user.id) ? Number.MAX_SAFE_INTEGER : interaction.member.roles.highest.position },
    target: { id: member.id, highestPosition: member.roles.highest.position },
    bot: { id: me.id, highestPosition: me.roles.highest.position },
    ownerId: interaction.guild.ownerId,
  });
  if (result !== "ok") return fail(interaction, ctx.t(`mod.error.hierarchy.${result}`));
  return member;
}

function reasonOf(interaction: Interaction): string | null {
  return interaction.options.getString("raison")?.slice(0, 500) ?? null;
}

const memberOpt = (b: SlashCommandOptionsOnlyBuilder) => b.addUserOption((o) => o.setName("membre").setDescription("Membre visé").setRequired(true));
const reasonOpt = (b: SlashCommandOptionsOnlyBuilder) => b.addStringOption((o) => o.setName("raison").setDescription("Raison").setMaxLength(500));

const ban: Command = {
  module: "moderation",
  data: reasonOpt(
    new SlashCommandBuilder()
      .setName("ban")
      .setDescription("Bannir un utilisateur (définitivement)")
      .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
      .addUserOption((o) => o.setName("membre").setDescription("Utilisateur visé").setRequired(true))
      .addIntegerOption((o) => o.setName("supprimer_messages").setDescription("Supprimer ses messages des X derniers jours").setMinValue(0).setMaxValue(7)),
  ),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre", true);
    if (interaction.options.getMember("membre") && !(await targetMember(interaction, ctx))) return;
    const days = interaction.options.getInteger("supprimer_messages") ?? 0;
    const c = await banUser(interaction.guild, user, interaction.user.id, reasonOf(interaction), ctx, { deleteSeconds: days * 86400 });
    await interaction.reply({ embeds: [successEmbed(ctx.t("mod.done.ban", { user: user.tag, number: c.caseNumber }))] });
    // Doubles comptes (meme IP a la verification) : bannis en meme temps, annonce ici.
    const alts = await banAltsOf(interaction.guild, user, reasonOf(interaction)).catch(() => []);
    for (const alt of alts) await interaction.followUp({ embeds: [errorEmbed(altBanText(alt, user, reasonOf(interaction)))], allowedMentions: { parse: [] } }).catch(() => null);
  },
};

const tempban: Command = {
  module: "moderation",
  data: reasonOpt(
    memberOpt(new SlashCommandBuilder().setName("tempban").setDescription("Bannir temporairement").setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)).addStringOption(
      (o) => o.setName("duree").setDescription("Durée (ex: 1h, 3j, 1w)").setRequired(true),
    ),
  ),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre", true);
    const duration = parseDuration(interaction.options.getString("duree", true));
    if (!duration) return fail(interaction, ctx.t("mod.error.duration"));
    if (interaction.options.getMember("membre") && !(await targetMember(interaction, ctx))) return;
    const c = await banUser(interaction.guild, user, interaction.user.id, reasonOf(interaction), ctx, { durationMs: duration });
    await interaction.reply({ embeds: [successEmbed(ctx.t("mod.done.tempban", { user: user.tag, duration: formatDuration(duration), number: c.caseNumber }))] });
  },
};

const unban: Command = {
  module: "moderation",
  data: reasonOpt(
    new SlashCommandBuilder()
      .setName("unban")
      .setDescription("Débannir un utilisateur")
      .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
      .addStringOption((o) => o.setName("id").setDescription("ID de l'utilisateur").setRequired(true)),
  ),
  async execute(interaction, ctx) {
    const id = interaction.options.getString("id", true).replace(/\D/g, "");
    const bans = await interaction.guild.bans.fetch(id).catch(() => null);
    if (!bans) return fail(interaction, ctx.t("mod.error.notBanned"));
    const c = await unbanUser(interaction.guild, bans.user, interaction.user.id, reasonOf(interaction), ctx);
    await interaction.reply({ embeds: [successEmbed(ctx.t("mod.done.unban", { user: bans.user.tag, number: c.caseNumber }))] });
  },
};

const kick: Command = {
  module: "moderation",
  data: reasonOpt(memberOpt(new SlashCommandBuilder().setName("kick").setDescription("Expulser un membre").setDefaultMemberPermissions(PermissionFlagsBits.KickMembers))),
  // Les admins qui peuvent bannir peuvent aussi expulser (le bot fait l'expulsion avec sa propre permission).
  orPermission: PermissionFlagsBits.BanMembers,
  async execute(interaction, ctx) {
    const member = await targetMember(interaction, ctx);
    if (!member) return;
    const c = await kickMember(member, interaction.user.id, reasonOf(interaction), ctx);
    await interaction.reply({ embeds: [successEmbed(ctx.t("mod.done.kick", { user: member.user.tag, number: c.caseNumber }))] });
  },
};

function muteCommand(name: "mute" | "tempmute", durationRequired: boolean): Command {
  return {
    module: "moderation",
    data: reasonOpt(
      memberOpt(
        new SlashCommandBuilder()
          .setName(name)
          .setDescription(durationRequired ? "Rendre muet temporairement (timeout)" : "Rendre muet (timeout natif, 28 jours max)")
          .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
      ).addStringOption((o) => o.setName("duree").setDescription("Durée (ex: 10m, 2h, 7j)").setRequired(durationRequired)),
    ),
    async execute(interaction, ctx) {
      let raw = interaction.options.getString("duree");
      let reason = reasonOf(interaction);
      // +mute @membre spam : sans duree, le premier mot fait partie de la raison.
      if (!durationRequired && raw && !parseDuration(raw)) {
        reason = [raw, reason].filter(Boolean).join(" ").slice(0, 500);
        raw = null;
      }
      const duration = raw ? parseDuration(raw) : MAX_TIMEOUT_MS;
      if (!duration) return fail(interaction, ctx.t("mod.error.duration"));
      const member = await targetMember(interaction, ctx);
      if (!member) return;
      const c = await muteMember(member, duration, interaction.user.id, reason, ctx);
      await interaction.reply({
        embeds: [successEmbed(ctx.t("mod.done.mute", { user: member.user.tag, duration: formatDuration(c.durationMs ?? duration), number: c.caseNumber }))],
      });
    },
  };
}

const unmute: Command = {
  module: "moderation",
  data: reasonOpt(memberOpt(new SlashCommandBuilder().setName("unmute").setDescription("Retirer le mute").setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers))),
  async execute(interaction, ctx) {
    const member = await targetMember(interaction, ctx);
    if (!member) return;
    if (!member.isCommunicationDisabled()) return fail(interaction, ctx.t("mod.error.notMuted"));
    const c = await unmuteMember(member, interaction.user.id, reasonOf(interaction), ctx);
    await interaction.reply({ embeds: [successEmbed(ctx.t("mod.done.unmute", { user: member.user.tag, number: c.caseNumber }))] });
  },
};

const warn: Command = {
  module: "moderation",
  data: reasonOpt(
    memberOpt(new SlashCommandBuilder().setName("warn").setDescription("Avertir un membre").setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)),
  ).addIntegerOption((o) => o.setName("points").setDescription("Points de strike (par défaut : barème du serveur)").setMinValue(0).setMaxValue(20)),
  async execute(interaction, ctx) {
    const member = await targetMember(interaction, ctx);
    if (!member) return;
    const points = interaction.options.getInteger("points") ?? undefined;
    const result = await warnMember(member, interaction.user.id, reasonOf(interaction), ctx, points);
    let text = ctx.t("mod.done.warn", { user: member.user.tag, number: result.warn.caseNumber, points: result.totalPoints });
    if (result.escalation) text += `\n${ctx.t("mod.escalation.applied", { type: ctx.t(`mod.type.${result.escalation.type}`) })}`;
    await interaction.reply({ embeds: [successEmbed(text)] });
  },
};

const unwarn: Command = {
  module: "moderation",
  data: new SlashCommandBuilder()
    .setName("unwarn")
    .setDescription("Retirer un avertissement (le dernier, ou un dossier précis)")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true))
    .addIntegerOption((o) => o.setName("dossier").setDescription("Numéro du dossier (par défaut : son dernier avertissement)").setMinValue(1)),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre", true);
    const number = interaction.options.getInteger("dossier");
    const target = warnToRemove(listCases(interaction.guildId, user.id, 200), user.id, number);
    if (!target || !deactivateCase(interaction.guildId, target.caseNumber)) {
      return fail(interaction, number !== null ? ctx.t("mod.error.warnNotFound", { number, user: user.tag }) : ctx.t("mod.error.noWarn", { user: user.tag }));
    }
    const points = activeStrikePoints(interaction.guildId, user.id, ctx.config.moderation.strikeExpiryDays);
    await interaction.reply({ embeds: [successEmbed(ctx.t("mod.done.unwarn", { user: user.tag, number: target.caseNumber, points }))] });
  },
};

const PURGE_FILTERS = ["bots", "liens", "embeds", "fichiers"] as const;
type PurgeFilter = (typeof PURGE_FILTERS)[number];

/** Filtre de /purge (exporte pour les tests). */
export function purgeMatches(message: Pick<Message, "author" | "content" | "embeds" | "attachments">, filter: PurgeFilter | null, userId: string | null): boolean {
  if (userId && message.author.id !== userId) return false;
  switch (filter) {
    case "bots":
      return message.author.bot;
    case "liens":
      return /https?:\/\/|discord\.gg\//i.test(message.content);
    case "embeds":
      return message.embeds.length > 0;
    case "fichiers":
      return message.attachments.size > 0;
    default:
      return true;
  }
}

const purge: Command = {
  module: "moderation",
  data: new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Supprimer des messages en masse")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((o) => o.setName("nombre").setDescription("Nombre de messages à analyser (1-100)").setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption((o) => o.setName("membre").setDescription("Uniquement les messages de ce membre"))
    .addStringOption((o) =>
      o
        .setName("filtre")
        .setDescription("Type de messages")
        .addChoices(
          { name: "Bots", value: "bots" },
          { name: "Liens", value: "liens" },
          { name: "Embeds", value: "embeds" },
          { name: "Pièces jointes", value: "fichiers" },
        ),
    ),
  async execute(interaction, ctx) {
    const channel = interaction.channel;
    if (!channel || channel.type === ChannelType.GuildStageVoice || !("bulkDelete" in channel)) return fail(interaction, ctx.t("mod.error.channel"));
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const amount = interaction.options.getInteger("nombre", true);
    const user = interaction.options.getUser("membre");
    const filter = interaction.options.getString("filtre") as PurgeFilter | null;
    const fetched = await channel.messages.fetch({ limit: amount });
    const twoWeeks = Date.now() - 14 * 24 * 60 * 60 * 1000 + 60_000;
    const toDelete = fetched.filter((m) => m.createdTimestamp > twoWeeks && purgeMatches(m, filter, user?.id ?? null));
    const deleted = await channel.bulkDelete(toDelete, true);
    const c = createCase({ guildId: interaction.guildId, type: "purge", userId: user?.id ?? interaction.user.id, moderatorId: interaction.user.id, reason: `${deleted.size} messages dans #${channel.name}` });
    await sendLogCard(
      interaction.guild,
      "moderation",
      logCard({
        ...(user ? { target: targetOf(user) } : { title: `#${channel.name}`, thumbnailUrl: interaction.guild.iconURL({ size: 256 }) }),
        color: COLORS.info,
        headline: `🧹 **${ctx.t("mod.type.purge")}** — ${ctx.t("mod.done.purge", { count: deleted.size, channel: `<#${channel.id}>` })}`,
        lines: filter ? [`Filtre : \`${filter}\``] : [],
        footer: [ctx.t("logs.card.case", { number: c.caseNumber, mod: `<@${interaction.user.id}>` })],
      }),
    );
    await interaction.editReply({ embeds: [successEmbed(ctx.t("mod.done.purge", { count: deleted.size, channel: `<#${channel.id}>` }))] });
  },
};

const casier: Command = {
  module: "moderation",
  data: new SlashCommandBuilder()
    .setName("casier")
    .setDescription("Historique des sanctions d'un membre")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true)),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre", true);
    const cases = listCases(interaction.guildId, user.id, 15);
    const points = activeStrikePoints(interaction.guildId, user.id, ctx.config.moderation.strikeExpiryDays);
    const lines = cases.map(
      (c) =>
        `${c.active ? "" : "~~"}\`#${c.caseNumber}\` **${ctx.t(`mod.type.${c.type}`)}** <t:${Math.floor(c.createdAt / 1000)}:d> — ${c.reason ?? ctx.t("mod.noReason")}${c.active ? "" : `~~ *(${ctx.t("mod.case.revoked")})*`}`,
    );
    await interaction.reply({
      embeds: [
        embed()
          .setTitle(ctx.t("mod.history.title", { user: user.tag }))
          .setThumbnail(user.displayAvatarURL())
          .setDescription(lines.join("\n") || ctx.t("mod.history.empty"))
          .setFooter({ text: ctx.t("mod.history.points", { points }) }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};

const pardon: Command = {
  module: "moderation",
  data: new SlashCommandBuilder()
    .setName("pardon")
    .setDescription("Annuler une sanction (retirée du calcul des strikes)")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((o) => o.setName("membre").setDescription("Membre concerné (facultatif, vérifie que le dossier est bien le sien)"))
    .addIntegerOption((o) => o.setName("dossier").setDescription("Numéro du dossier").setRequired(true).setMinValue(1)),
  async execute(interaction, ctx) {
    const number = interaction.options.getInteger("dossier", true);
    const who = interaction.options.getUser("membre");
    const c = getCase(interaction.guildId, number);
    if (c && who && c.userId !== who.id) return fail(interaction, `Le dossier #${number} ne concerne pas ${who.tag}.`);
    if (!c || !deactivateCase(interaction.guildId, number)) return fail(interaction, ctx.t("mod.error.caseNotFound", { number }));
    await interaction.reply({ embeds: [successEmbed(ctx.t("mod.done.pardon", { number }))], flags: MessageFlags.Ephemeral });
  },
};

const lock: Command = {
  module: "moderation",
  data: new SlashCommandBuilder()
    .setName("lock")
    .setDescription("Empêcher les membres d’écrire dans ce salon")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption((option) => option.setName("duree").setDescription("Durée facultative (ex. 1h, 1d, 1w)").setMaxLength(100)),
  async execute(interaction) {
    const channel = interaction.channel;
    if (!isLockableChannel(channel)) return fail(interaction, "Cette commande fonctionne dans un salon textuel ou d’annonces, pas dans un fil.");
    const botMember = interaction.guild.members.me;
    if (!botMember?.permissionsIn(channel).has(PermissionFlagsBits.ManageChannels)) return fail(interaction, "Le bot doit avoir la permission « Gérer les salons » ici.");
    const rawDuration = interaction.options.getString("duree");
    const durationMs = rawDuration ? parseDuration(rawDuration) : null;
    if (rawDuration && (!durationMs || !Number.isSafeInteger(Date.now() + durationMs))) {
      return fail(interaction, "Durée invalide ou trop longue. Exemples : 1h, 1d, 1w.");
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await lockTextChannel(interaction.guild, channel, durationMs);
    const expiration = result.expiresAt ? ` jusqu’à <t:${Math.floor(result.expiresAt / 1000)}:F> (<t:${Math.floor(result.expiresAt / 1000)}:R>)` : "";
    const prefix = result.status === "already_locked" ? "Le salon était déjà verrouillé; l’échéance a été mise à jour" : "Salon verrouillé";
    await interaction.editReply({ embeds: [successEmbed(`${prefix}${expiration}.`)] });
  },
};

const unlock: Command = {
  module: "moderation",
  data: new SlashCommandBuilder().setName("unlock").setDescription("Rétablir les permissions d’écriture de ce salon").setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  async execute(interaction) {
    const channel = interaction.channel;
    if (!isLockableChannel(channel)) return fail(interaction, "Cette commande fonctionne dans un salon textuel ou d’annonces, pas dans un fil.");
    const botMember = interaction.guild.members.me;
    if (!botMember?.permissionsIn(channel).has(PermissionFlagsBits.ManageChannels)) return fail(interaction, "Le bot doit avoir la permission « Gérer les salons » ici.");

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await unlockTextChannel(interaction.guild, channel.id);
    const response = result === "unlocked" ? "Le salon est déverrouillé; ses permissions précédentes ont été restaurées." : "Ce salon n’était pas verrouillé par cette commande.";
    await interaction.editReply({ embeds: [successEmbed(response)] });
  },
};

export const moderationCommands: Command[] = [ban, tempban, unban, kick, muteCommand("mute", false), muteCommand("tempmute", true), unmute, warn, unwarn, purge, casier, pardon, lock, unlock];
