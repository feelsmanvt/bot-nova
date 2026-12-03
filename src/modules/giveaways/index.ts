import crypto from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type Guild, type GuildMember } from "discord.js";
import { db } from "../../db";
import { parseDuration } from "../../core/duration";
import { registerTaskHandler, scheduleTask, cancelTasks } from "../../core/scheduler";
import { registerStrings } from "../../i18n";
import { getClient } from "../../bot/clientRef";
import { contextFor } from "../../bot/context";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, CommandContext, ComponentHandler } from "../../bot/types";
import { inviteStats } from "../invites";
import { getLevel } from "../levels/service";

export const END_TASK = "giveaway.end";

/** Conditions d'entree d'un giveaway (toutes facultatives). */
export interface Requirements {
  roleId?: string | null;
  minLevel?: number;
  minInvites?: number;
  minMessages?: number;
}

registerStrings({
  fr: {
    "module.giveaways": "Giveaways",
    "gw.title": "🎁 {prize}",
    "gw.body": "Clique sur le bouton pour participer !\nFin : <t:{end}:R> (<t:{end}:f>)\nGagnant(s) : **{winners}** · Organisé par <@{host}>",
    "gw.req": "**Conditions :**",
    "gw.req.role": "• Avoir le rôle <@&{role}>",
    "gw.req.level": "• Être niveau {level} ou plus",
    "gw.req.invites": "• Avoir {count} invitation(s) valide(s)",
    "gw.req.messages": "• Avoir envoyé {count} message(s)",
    "gw.join": "Participer",
    "gw.entries": "{count} participant(s)",
    "gw.joined": "Tu participes au giveaway ! Reclique pour te retirer.",
    "gw.left": "Tu ne participes plus à ce giveaway.",
    "gw.ended": "🎉 Terminé ! Gagnant(s) : {winners}",
    "gw.noWinner": "Terminé : aucun participant éligible.",
    "gw.rerollEmpty": "Aucun autre participant éligible pour un nouveau tirage.",
    "gw.announce": "🎉 Félicitations {winners} ! Vous gagnez **{prize}** !",
    "gw.created": "Giveaway #{id} lancé dans {channel}.",
    "gw.rerolled": "Nouveau tirage : {winners}",
    "gw.error.duration": "Durée invalide (ex : 30m, 2h, 3j).",
    "gw.error.notFound": "Giveaway #{id} introuvable.",
    "gw.error.ended": "Ce giveaway est terminé.",
    "gw.error.notEnded": "Ce giveaway n'est pas encore terminé.",
    "gw.error.req": "Tu ne remplis pas les conditions : {reason}",
  },
  en: {
    "module.giveaways": "Giveaways",
    "gw.title": "🎁 {prize}",
    "gw.body": "Click the button to enter!\nEnds: <t:{end}:R> (<t:{end}:f>)\nWinner(s): **{winners}** · Hosted by <@{host}>",
    "gw.req": "**Requirements:**",
    "gw.req.role": "• Have the <@&{role}> role",
    "gw.req.level": "• Be level {level} or higher",
    "gw.req.invites": "• Have {count} valid invite(s)",
    "gw.req.messages": "• Have sent {count} message(s)",
    "gw.join": "Enter",
    "gw.entries": "{count} entr(y/ies)",
    "gw.joined": "You entered the giveaway! Click again to leave.",
    "gw.left": "You left this giveaway.",
    "gw.ended": "🎉 Ended! Winner(s): {winners}",
    "gw.noWinner": "Ended: no eligible entrants.",
    "gw.rerollEmpty": "No other eligible entrant for a new draw.",
    "gw.announce": "🎉 Congratulations {winners}! You won **{prize}**!",
    "gw.created": "Giveaway #{id} started in {channel}.",
    "gw.rerolled": "New draw: {winners}",
    "gw.error.duration": "Invalid duration (e.g. 30m, 2h, 3d).",
    "gw.error.notFound": "Giveaway #{id} not found.",
    "gw.error.ended": "This giveaway has ended.",
    "gw.error.notEnded": "This giveaway has not ended yet.",
    "gw.error.req": "You don't meet the requirements: {reason}",
  },
  es: {
    "module.giveaways": "Sorteos",
    "gw.title": "🎁 {prize}",
    "gw.body": "¡Pulsa el botón para participar!\nFin: <t:{end}:R> (<t:{end}:f>)\nGanador(es): **{winners}** · Organizado por <@{host}>",
    "gw.req": "**Requisitos:**",
    "gw.req.role": "• Tener el rol <@&{role}>",
    "gw.req.level": "• Ser nivel {level} o más",
    "gw.req.invites": "• Tener {count} invitación(es) válida(s)",
    "gw.req.messages": "• Haber enviado {count} mensaje(s)",
    "gw.join": "Participar",
    "gw.entries": "{count} participante(s)",
    "gw.joined": "¡Participas en el sorteo! Pulsa de nuevo para salir.",
    "gw.left": "Ya no participas en este sorteo.",
    "gw.ended": "🎉 ¡Terminado! Ganador(es): {winners}",
    "gw.noWinner": "Terminado: ningún participante válido.",
    "gw.rerollEmpty": "No hay otro participante válido para un nuevo sorteo.",
    "gw.announce": "🎉 ¡Felicidades {winners}! Ganáis **{prize}**.",
    "gw.created": "Sorteo #{id} iniciado en {channel}.",
    "gw.rerolled": "Nuevo sorteo: {winners}",
    "gw.error.duration": "Duración no válida (ej.: 30m, 2h, 3d).",
    "gw.error.notFound": "Sorteo #{id} no encontrado.",
    "gw.error.ended": "Este sorteo ha terminado.",
    "gw.error.notEnded": "Este sorteo aún no ha terminado.",
    "gw.error.req": "No cumples los requisitos: {reason}",
  },
});

interface GiveawayRow {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string | null;
  prize: string;
  winners: number;
  host_id: string;
  requirements: string;
  ends_at: number;
  ended: number;
  winner_ids: string;
}

const getGiveaway = (guildId: string, id: number) => db().prepare("SELECT * FROM giveaways WHERE guild_id = ? AND id = ?").get(guildId, id) as GiveawayRow | undefined;
const entries = (id: number) => (db().prepare("SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?").all(id) as { user_id: string }[]).map((r) => r.user_id);

/** Raison (texte) pour laquelle un membre ne peut pas participer, ou null s'il est eligible. */
export function failedRequirement(member: GuildMember, req: Requirements, ctx: Pick<CommandContext, "t">): string | null {
  if (req.roleId && !member.roles.cache.has(req.roleId)) return ctx.t("gw.req.role", { role: req.roleId });
  const lvl = getLevel(member.guild.id, member.id);
  if (req.minLevel && lvl.level < req.minLevel) return ctx.t("gw.req.level", { level: req.minLevel });
  if (req.minMessages && lvl.messages < req.minMessages) return ctx.t("gw.req.messages", { count: req.minMessages });
  if (req.minInvites && inviteStats(member.guild.id, member.id).valid < req.minInvites) return ctx.t("gw.req.invites", { count: req.minInvites });
  return null;
}

/** Tirage sans remise, aleatoire cryptographique. */
export function drawWinners(pool: string[], count: number, exclude: string[] = []): string[] {
  const candidates = pool.filter((id) => !exclude.includes(id));
  const winners: string[] = [];
  while (winners.length < count && candidates.length) winners.push(candidates.splice(crypto.randomInt(candidates.length), 1)[0]);
  return winners;
}

function render(g: GiveawayRow, ctx: Pick<CommandContext, "t">) {
  const req = JSON.parse(g.requirements) as Requirements;
  const reqLines = [
    req.roleId && ctx.t("gw.req.role", { role: req.roleId }),
    req.minLevel && ctx.t("gw.req.level", { level: req.minLevel }),
    req.minInvites && ctx.t("gw.req.invites", { count: req.minInvites }),
    req.minMessages && ctx.t("gw.req.messages", { count: req.minMessages }),
  ].filter(Boolean);
  const count = entries(g.id).length;
  const winners = JSON.parse(g.winner_ids) as string[];
  let description = ctx.t("gw.body", { end: Math.floor(g.ends_at / 1000), winners: g.winners, host: g.host_id });
  if (reqLines.length) description += `\n\n${ctx.t("gw.req")}\n${reqLines.join("\n")}`;
  if (g.ended) description = winners.length ? ctx.t("gw.ended", { winners: winners.map((w) => `<@${w}>`).join(", ") }) : ctx.t("gw.noWinner");
  const e = embed(g.ended ? COLORS.info : COLORS.accent)
    .setTitle(ctx.t("gw.title", { prize: g.prize }))
    .setDescription(description)
    .setFooter({ text: `#${g.id} · ${ctx.t("gw.entries", { count })}` });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`gw:join:${g.id}`).setLabel(ctx.t("gw.join")).setEmoji("🎉").setStyle(ButtonStyle.Primary).setDisabled(!!g.ended),
  );
  return { embeds: [e], components: [row] };
}

async function refreshMessage(guild: Guild, g: GiveawayRow): Promise<void> {
  const channel = guild.channels.cache.get(g.channel_id);
  if (!channel?.isTextBased() || !g.message_id) return;
  const message = await channel.messages.fetch(g.message_id).catch(() => null);
  await message?.edit(render(g, contextFor(guild.id))).catch(() => null);
}

/** Termine un giveaway : tirage parmi les participants encore eligibles. */
export async function endGiveaway(guild: Guild, id: number, reroll = false): Promise<string[]> {
  const g = getGiveaway(guild.id, id);
  if (!g) return [];
  const ctx = contextFor(guild.id);
  const req = JSON.parse(g.requirements) as Requirements;
  const eligible: string[] = [];
  for (const userId of entries(id)) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member && !failedRequirement(member, req, ctx)) eligible.push(userId);
  }
  const previous = JSON.parse(g.winner_ids) as string[];
  const winners = drawWinners(eligible, reroll ? Math.max(1, Math.min(g.winners, eligible.length - 0)) : g.winners, reroll ? previous : []);
  // Reroll sans nouveau gagnant : on garde les gagnants actuels, sinon ils redeviendraient eligibles au reroll suivant.
  if (reroll && !winners.length) return [];
  db().prepare("UPDATE giveaways SET ended = 1, winner_ids = ? WHERE id = ?").run(JSON.stringify(winners), id);
  cancelTasks(END_TASK, guild.id, (p) => p.id === id);
  const updated = getGiveaway(guild.id, id)!;
  await refreshMessage(guild, updated);
  const channel = guild.channels.cache.get(g.channel_id);
  if (channel?.isTextBased() && winners.length) {
    const mentions = winners.map((w) => `<@${w}>`).join(", ");
    await channel.send({ content: reroll ? ctx.t("gw.rerolled", { winners: mentions }) : ctx.t("gw.announce", { winners: mentions, prize: g.prize }), allowedMentions: { users: winners } }).catch(() => null);
  }
  return winners;
}

const command: Command = {
  module: "giveaways",
  data: new SlashCommandBuilder()
    .setName("giveaway")
    .setDescription("Giveaways")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) =>
      s
        .setName("creer")
        .setDescription("Lancer un giveaway")
        .addStringOption((o) => o.setName("prix").setDescription("Ce qui est à gagner").setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName("duree").setDescription("Durée (ex : 1h, 3j)").setRequired(true))
        .addIntegerOption((o) => o.setName("gagnants").setDescription("Nombre de gagnants").setMinValue(1).setMaxValue(50))
        .addChannelOption((o) => o.setName("salon").setDescription("Salon (par défaut : ici)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addRoleOption((o) => o.setName("role_requis").setDescription("Rôle requis pour participer"))
        .addIntegerOption((o) => o.setName("niveau_min").setDescription("Niveau minimum").setMinValue(1))
        .addIntegerOption((o) => o.setName("invitations_min").setDescription("Invitations valides minimum").setMinValue(1))
        .addIntegerOption((o) => o.setName("messages_min").setDescription("Messages minimum sur le serveur").setMinValue(1)),
    )
    .addSubcommand((s) =>
      s
        .setName("fin")
        .setDescription("Terminer un giveaway maintenant")
        .addIntegerOption((o) => o.setName("id").setDescription("Numéro du giveaway").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("reroll")
        .setDescription("Nouveau tirage")
        .addIntegerOption((o) => o.setName("id").setDescription("Numéro du giveaway").setRequired(true)),
    ),
  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand();
    const ephemeral = { flags: MessageFlags.Ephemeral } as const;
    if (sub === "creer") {
      const duration = parseDuration(interaction.options.getString("duree", true));
      if (!duration) return interaction.reply({ embeds: [errorEmbed(ctx.t("gw.error.duration"))], ...ephemeral });
      const channel = interaction.options.getChannel("salon") ?? interaction.channel;
      if (!channel || !("send" in channel) || typeof channel.send !== "function") return;
      const req: Requirements = {
        roleId: interaction.options.getRole("role_requis")?.id ?? null,
        minLevel: interaction.options.getInteger("niveau_min") ?? undefined,
        minInvites: interaction.options.getInteger("invitations_min") ?? undefined,
        minMessages: interaction.options.getInteger("messages_min") ?? undefined,
      };
      const endsAt = Date.now() + duration;
      const result = db()
        .prepare("INSERT INTO giveaways (guild_id, channel_id, prize, winners, host_id, requirements, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(interaction.guildId, channel.id, interaction.options.getString("prix", true), interaction.options.getInteger("gagnants") ?? 1, interaction.user.id, JSON.stringify(req), endsAt);
      const id = Number(result.lastInsertRowid);
      const message = await (channel as { send: (p: unknown) => Promise<{ id: string }> }).send(render(getGiveaway(interaction.guildId, id)!, ctx));
      db().prepare("UPDATE giveaways SET message_id = ? WHERE id = ?").run(message.id, id);
      scheduleTask(END_TASK, interaction.guildId, endsAt, { id });
      return interaction.reply({ embeds: [successEmbed(ctx.t("gw.created", { id, channel: `<#${channel.id}>` }))], ...ephemeral });
    }
    const id = interaction.options.getInteger("id", true);
    const g = getGiveaway(interaction.guildId, id);
    if (!g) return interaction.reply({ embeds: [errorEmbed(ctx.t("gw.error.notFound", { id }))], ...ephemeral });
    if (sub === "fin" && g.ended) return interaction.reply({ embeds: [errorEmbed(ctx.t("gw.error.ended"))], ...ephemeral });
    if (sub === "reroll" && !g.ended) return interaction.reply({ embeds: [errorEmbed(ctx.t("gw.error.notEnded"))], ...ephemeral });
    await interaction.deferReply(ephemeral);
    const reroll = sub === "reroll";
    const winners = await endGiveaway(interaction.guild, id, reroll);
    const list = winners.map((w) => `<@${w}>`).join(", ");
    if (!winners.length) return interaction.editReply({ embeds: [errorEmbed(ctx.t(reroll ? "gw.rerollEmpty" : "gw.noWinner"))] });
    return interaction.editReply({ embeds: [successEmbed(ctx.t(reroll ? "gw.rerolled" : "gw.ended", { winners: list }))] });
  },
};

const component: ComponentHandler = {
  prefix: "gw",
  module: "giveaways",
  async handle(interaction, ctx, [, rawId]) {
    if (!interaction.isButton()) return;
    const g = getGiveaway(interaction.guildId, Number(rawId));
    if (!g || g.ended) return interaction.reply({ embeds: [errorEmbed(ctx.t("gw.error.ended"))], flags: MessageFlags.Ephemeral });
    const already = db().prepare("SELECT 1 FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?").get(g.id, interaction.user.id);
    if (already) {
      db().prepare("DELETE FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?").run(g.id, interaction.user.id);
    } else {
      const reason = failedRequirement(interaction.member, JSON.parse(g.requirements), ctx);
      if (reason) return interaction.reply({ embeds: [errorEmbed(ctx.t("gw.error.req", { reason: reason.replace(/^• /, "") }))], flags: MessageFlags.Ephemeral });
      db().prepare("INSERT OR IGNORE INTO giveaway_entries (giveaway_id, user_id) VALUES (?, ?)").run(g.id, interaction.user.id);
    }
    await interaction.reply({ embeds: [successEmbed(ctx.t(already ? "gw.left" : "gw.joined"))], flags: MessageFlags.Ephemeral });
    await interaction.message.edit(render(g, ctx)).catch(() => null);
  },
};

export const giveawaysModule: BotModule = {
  id: "giveaways",
  name: "Giveaways",
  description: "Giveaways avec bouton, conditions (rôle, niveau, invitations, messages), reroll et fin anticipée.",
  toggleable: true,
  commands: [command],
  components: [component],
  events: [],
  setup() {
    registerTaskHandler(END_TASK, async (task) => {
      const guild = getClient()?.guilds.cache.get(task.guildId);
      if (!guild) throw new Error("Serveur indisponible");
      await endGiveaway(guild, Number(task.payload.id));
    });
  },
};
