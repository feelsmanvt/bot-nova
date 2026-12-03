import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  ThreadAutoArchiveDuration,
  type Guild,
} from "discord.js";
import { db } from "../../db";
import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, CommandContext, ComponentHandler } from "../../bot/types";

export interface SuggestionsConfig {
  channelId: string | null;
  thread: boolean;
  anonymous: boolean;
}

registerModuleDefaults("suggestions", { channelId: null, thread: true, anonymous: false } satisfies SuggestionsConfig, false);

export type SuggestionStatus = "pending" | "accepted" | "refused" | "implemented";
const STATUS_COLORS: Record<SuggestionStatus, number> = { pending: COLORS.accent, accepted: COLORS.success, refused: COLORS.danger, implemented: 0x5865f2 };
const STATUS_EMOJI: Record<SuggestionStatus, string> = { pending: "🕓", accepted: "✅", refused: "❌", implemented: "🚀" };

registerStrings({
  fr: {
    "module.suggestions": "Suggestions",
    "suggest.title": "Suggestion #{id}",
    "suggest.status": "Statut",
    "suggest.status.pending": "En attente",
    "suggest.status.accepted": "Acceptée",
    "suggest.status.refused": "Refusée",
    "suggest.status.implemented": "Implémentée",
    "suggest.votes": "👍 {up} · 👎 {down}",
    "suggest.note": "Réponse du staff",
    "suggest.anonymous": "Suggestion anonyme",
    "suggest.thread": "Discussion — suggestion #{id}",
    "suggest.sent": "Suggestion #{id} publiée dans {channel}.",
    "suggest.updated": "Suggestion #{id} : {status}.",
    "suggest.voted": "Vote enregistré.",
    "suggest.unvoted": "Vote retiré.",
    "suggest.error.channel": "Aucun salon de suggestions n'est configuré.",
    "suggest.error.notFound": "Suggestion #{id} introuvable.",
    "suggest.error.closed": "Cette suggestion est clôturée.",
  },
  en: {
    "module.suggestions": "Suggestions",
    "suggest.title": "Suggestion #{id}",
    "suggest.status": "Status",
    "suggest.status.pending": "Pending",
    "suggest.status.accepted": "Accepted",
    "suggest.status.refused": "Refused",
    "suggest.status.implemented": "Implemented",
    "suggest.votes": "👍 {up} · 👎 {down}",
    "suggest.note": "Staff response",
    "suggest.anonymous": "Anonymous suggestion",
    "suggest.thread": "Discussion — suggestion #{id}",
    "suggest.sent": "Suggestion #{id} posted in {channel}.",
    "suggest.updated": "Suggestion #{id}: {status}.",
    "suggest.voted": "Vote saved.",
    "suggest.unvoted": "Vote removed.",
    "suggest.error.channel": "No suggestion channel is configured.",
    "suggest.error.notFound": "Suggestion #{id} not found.",
    "suggest.error.closed": "This suggestion is closed.",
  },
  es: {
    "module.suggestions": "Sugerencias",
    "suggest.title": "Sugerencia #{id}",
    "suggest.status": "Estado",
    "suggest.status.pending": "Pendiente",
    "suggest.status.accepted": "Aceptada",
    "suggest.status.refused": "Rechazada",
    "suggest.status.implemented": "Implementada",
    "suggest.votes": "👍 {up} · 👎 {down}",
    "suggest.note": "Respuesta del staff",
    "suggest.anonymous": "Sugerencia anónima",
    "suggest.thread": "Debate — sugerencia #{id}",
    "suggest.sent": "Sugerencia #{id} publicada en {channel}.",
    "suggest.updated": "Sugerencia #{id}: {status}.",
    "suggest.voted": "Voto registrado.",
    "suggest.unvoted": "Voto retirado.",
    "suggest.error.channel": "No hay ningún canal de sugerencias configurado.",
    "suggest.error.notFound": "Sugerencia #{id} no encontrada.",
    "suggest.error.closed": "Esta sugerencia está cerrada.",
  },
});

interface SuggestionRow {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string | null;
  author_id: string;
  content: string;
  status: SuggestionStatus;
  staff_note: string | null;
}

function getSuggestion(guildId: string, id: number): SuggestionRow | undefined {
  return db().prepare("SELECT * FROM suggestions WHERE guild_id = ? AND id = ?").get(guildId, id) as SuggestionRow | undefined;
}

export function voteCounts(id: number): { up: number; down: number } {
  const row = db().prepare("SELECT COALESCE(SUM(vote = 1), 0) AS up, COALESCE(SUM(vote = -1), 0) AS down FROM suggestion_votes WHERE suggestion_id = ?").get(id) as { up: number; down: number };
  return { up: Number(row.up), down: Number(row.down) };
}

/** Enregistre un vote ; revoter la meme chose l'annule. Renvoie true si le vote est actif. */
export function castVote(id: number, userId: string, vote: 1 | -1): boolean {
  const existing = db().prepare("SELECT vote FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?").get(id, userId) as { vote: number } | undefined;
  if (existing?.vote === vote) {
    db().prepare("DELETE FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?").run(id, userId);
    return false;
  }
  db().prepare("INSERT OR REPLACE INTO suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, ?)").run(id, userId, vote);
  return true;
}

function render(s: SuggestionRow, ctx: Pick<CommandContext, "t">, guild: Guild, anonymous: boolean) {
  const { up, down } = voteCounts(s.id);
  const author = guild.members.cache.get(s.author_id);
  const e = embed(STATUS_COLORS[s.status])
    .setTitle(ctx.t("suggest.title", { id: s.id }))
    .setDescription(s.content)
    .addFields(
      { name: ctx.t("suggest.status"), value: `${STATUS_EMOJI[s.status]} ${ctx.t(`suggest.status.${s.status}`)}`, inline: true },
      { name: "Votes", value: ctx.t("suggest.votes", { up, down }), inline: true },
    );
  if (anonymous) e.setAuthor({ name: ctx.t("suggest.anonymous") });
  else e.setAuthor({ name: author?.displayName ?? s.author_id, iconURL: author?.displayAvatarURL() });
  if (s.staff_note) e.addFields({ name: ctx.t("suggest.note"), value: s.staff_note });
  const open = s.status === "pending";
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`sg:up:${s.id}`).setEmoji("👍").setLabel(String(up)).setStyle(ButtonStyle.Success).setDisabled(!open),
    new ButtonBuilder().setCustomId(`sg:down:${s.id}`).setEmoji("👎").setLabel(String(down)).setStyle(ButtonStyle.Danger).setDisabled(!open),
  );
  return { embeds: [e], components: [row] };
}

const suggest: Command = {
  module: "suggestions",
  data: new SlashCommandBuilder()
    .setName("suggest")
    .setDescription("Proposer une suggestion")
    .addStringOption((o) => o.setName("idee").setDescription("Ta suggestion").setRequired(true).setMaxLength(2000)),
  async execute(interaction, ctx) {
    const cfg = moduleConfig<SuggestionsConfig>(interaction.guildId, "suggestions");
    const channel = cfg.channelId ? interaction.guild.channels.cache.get(cfg.channelId) : null;
    if (!channel?.isTextBased() || channel.isThread()) return interaction.reply({ embeds: [errorEmbed(ctx.t("suggest.error.channel"))], flags: MessageFlags.Ephemeral });
    const result = db()
      .prepare("INSERT INTO suggestions (guild_id, channel_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(interaction.guildId, channel.id, interaction.user.id, interaction.options.getString("idee", true), Date.now());
    const s = getSuggestion(interaction.guildId, Number(result.lastInsertRowid))!;
    const message = await channel.send(render(s, ctx, interaction.guild, cfg.anonymous));
    db().prepare("UPDATE suggestions SET message_id = ? WHERE id = ?").run(message.id, s.id);
    if (cfg.thread && "startThread" in message) {
      await message.startThread({ name: ctx.t("suggest.thread", { id: s.id }).slice(0, 100), autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek }).catch(() => null);
    }
    await interaction.reply({ embeds: [successEmbed(ctx.t("suggest.sent", { id: s.id, channel: `<#${channel.id}>` }))], flags: MessageFlags.Ephemeral });
  },
};

const suggestion: Command = {
  module: "suggestions",
  data: new SlashCommandBuilder()
    .setName("suggestion")
    .setDescription("Changer le statut d'une suggestion (staff)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((o) => o.setName("id").setDescription("Numéro de la suggestion").setRequired(true).setMinValue(1))
    .addStringOption((o) =>
      o
        .setName("statut")
        .setDescription("Nouveau statut")
        .setRequired(true)
        .addChoices(
          { name: "Acceptée", value: "accepted" },
          { name: "Refusée", value: "refused" },
          { name: "Implémentée", value: "implemented" },
          { name: "En attente", value: "pending" },
        ),
    )
    .addStringOption((o) => o.setName("reponse").setDescription("Réponse du staff").setMaxLength(1000)),
  async execute(interaction, ctx) {
    const id = interaction.options.getInteger("id", true);
    const s = getSuggestion(interaction.guildId, id);
    if (!s) return interaction.reply({ embeds: [errorEmbed(ctx.t("suggest.error.notFound", { id }))], flags: MessageFlags.Ephemeral });
    const status = interaction.options.getString("statut", true) as SuggestionStatus;
    const note = interaction.options.getString("reponse");
    db().prepare("UPDATE suggestions SET status = ?, staff_note = COALESCE(?, staff_note) WHERE id = ?").run(status, note, id);
    const updated = getSuggestion(interaction.guildId, id)!;
    const channel = interaction.guild.channels.cache.get(s.channel_id);
    if (channel?.isTextBased() && s.message_id) {
      const message = await channel.messages.fetch(s.message_id).catch(() => null);
      await message?.edit(render(updated, ctx, interaction.guild, moduleConfig<SuggestionsConfig>(interaction.guildId, "suggestions").anonymous)).catch(() => null);
    }
    await interaction.reply({ embeds: [successEmbed(ctx.t("suggest.updated", { id, status: ctx.t(`suggest.status.${status}`) }))], flags: MessageFlags.Ephemeral });
  },
};

const component: ComponentHandler = {
  prefix: "sg",
  module: "suggestions",
  async handle(interaction, ctx, [direction, rawId]) {
    if (!interaction.isButton()) return;
    const s = getSuggestion(interaction.guildId, Number(rawId));
    if (!s) return interaction.reply({ embeds: [errorEmbed(ctx.t("suggest.error.notFound", { id: rawId }))], flags: MessageFlags.Ephemeral });
    if (s.status !== "pending") return interaction.reply({ embeds: [errorEmbed(ctx.t("suggest.error.closed"))], flags: MessageFlags.Ephemeral });
    castVote(s.id, interaction.user.id, direction === "up" ? 1 : -1);
    await interaction.update(render(s, ctx, interaction.guild, moduleConfig<SuggestionsConfig>(interaction.guildId, "suggestions").anonymous));
  },
};

export const suggestionsModule: BotModule = {
  id: "suggestions",
  name: "Suggestions",
  description: "/suggest avec votes et fil de discussion, statuts staff colorés.",
  toggleable: true,
  commands: [suggest, suggestion],
  components: [component],
  events: [],
  settings: {
    title: "Suggestions",
    description: "Les membres proposent avec <code>/suggest</code>, le staff répond avec <code>/suggestion</code>.",
    fields: [
      { key: "channelId", type: "channel", label: "Salon des suggestions" },
      { key: "thread", type: "bool", label: "Créer un fil de discussion pour chaque suggestion" },
      { key: "anonymous", type: "bool", label: "Masquer l'auteur des suggestions" },
    ],
  },
};
