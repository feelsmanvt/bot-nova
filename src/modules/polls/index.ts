import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder, type Guild } from "discord.js";
import { db } from "../../db";
import { parseDuration } from "../../core/duration";
import { registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { registerStrings } from "../../i18n";
import { getClient } from "../../bot/clientRef";
import { contextFor } from "../../bot/context";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, CommandContext, ComponentHandler } from "../../bot/types";

export const POLL_END_TASK = "poll.end";
const LETTERS = ["🇦", "🇧", "🇨", "🇩", "🇪", "🇫", "🇬", "🇭", "🇮", "🇯"];

registerStrings({
  fr: {
    "module.polls": "Sondages",
    "poll.footer": "{votes} vote(s){anon}{multi}{end}",
    "poll.anon": " · anonyme",
    "poll.multi": " · plusieurs choix possibles",
    "poll.endsAt": " · fin <t:{end}:R>",
    "poll.closed": "🔒 Sondage terminé",
    "poll.voted": "Vote enregistré pour {option}.",
    "poll.unvoted": "Vote retiré pour {option}.",
    "poll.created": "Sondage publié.",
    "poll.error.options": "Indique entre 2 et 10 choix séparés par « | ».",
    "poll.error.closed": "Ce sondage est terminé.",
    "poll.error.duration": "Durée invalide.",
    "poll.results": "Résultats",
    "poll.voters": "Votants",
  },
  en: {
    "module.polls": "Polls",
    "poll.footer": "{votes} vote(s){anon}{multi}{end}",
    "poll.anon": " · anonymous",
    "poll.multi": " · multiple choice",
    "poll.endsAt": " · ends <t:{end}:R>",
    "poll.closed": "🔒 Poll closed",
    "poll.voted": "Vote saved for {option}.",
    "poll.unvoted": "Vote removed for {option}.",
    "poll.created": "Poll posted.",
    "poll.error.options": "Provide 2 to 10 choices separated by \"|\".",
    "poll.error.closed": "This poll is closed.",
    "poll.error.duration": "Invalid duration.",
    "poll.results": "Results",
    "poll.voters": "Voters",
  },
  es: {
    "module.polls": "Encuestas",
    "poll.footer": "{votes} voto(s){anon}{multi}{end}",
    "poll.anon": " · anónima",
    "poll.multi": " · varias opciones posibles",
    "poll.endsAt": " · termina <t:{end}:R>",
    "poll.closed": "🔒 Encuesta cerrada",
    "poll.voted": "Voto registrado para {option}.",
    "poll.unvoted": "Voto retirado para {option}.",
    "poll.created": "Encuesta publicada.",
    "poll.error.options": "Indica entre 2 y 10 opciones separadas por «|».",
    "poll.error.closed": "Esta encuesta está cerrada.",
    "poll.error.duration": "Duración no válida.",
    "poll.results": "Resultados",
    "poll.voters": "Votantes",
  },
});

interface PollRow {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string | null;
  question: string;
  options: string;
  anonymous: number;
  multiple: number;
  ends_at: number | null;
  ended: number;
}

const getPoll = (id: number) => db().prepare("SELECT * FROM polls WHERE id = ?").get(id) as PollRow | undefined;

export function tally(pollId: number, optionCount: number): { counts: number[]; voters: number } {
  const counts = Array(optionCount).fill(0) as number[];
  for (const r of db().prepare("SELECT option, COUNT(*) AS n FROM poll_votes WHERE poll_id = ? GROUP BY option").all(pollId) as { option: number; n: number }[]) {
    if (r.option < optionCount) counts[r.option] = Number(r.n);
  }
  const voters = Number((db().prepare("SELECT COUNT(DISTINCT user_id) AS n FROM poll_votes WHERE poll_id = ?").get(pollId) as { n: number }).n);
  return { counts, voters };
}

/** Barre de resultat texte proportionnelle. */
export function bar(count: number, total: number, size = 12): string {
  const filled = total > 0 ? Math.round((count / total) * size) : 0;
  return "█".repeat(filled) + "░".repeat(size - filled);
}

function render(p: PollRow, ctx: Pick<CommandContext, "t">) {
  const options = JSON.parse(p.options) as string[];
  const { counts, voters } = tally(p.id, options.length);
  const total = counts.reduce((a, b) => a + b, 0);
  const lines = options.map((o, i) => {
    const pct = total ? Math.round((counts[i] / total) * 100) : 0;
    return `${LETTERS[i]} **${o}**\n\`${bar(counts[i], total)}\` ${pct} % (${counts[i]})`;
  });
  const e = embed(p.ended ? COLORS.info : COLORS.accent)
    .setTitle(`📊 ${p.question}`)
    .setDescription((p.ended ? `${ctx.t("poll.closed")}\n\n` : "") + lines.join("\n\n"))
    .setFooter({
      text: ctx.t("poll.footer", {
        votes: voters,
        anon: p.anonymous ? ctx.t("poll.anon") : "",
        multi: p.multiple ? ctx.t("poll.multi") : "",
        end: "",
      }),
    });
  if (p.ends_at && !p.ended) e.setDescription(`${e.data.description}\n\n-# ${ctx.t("poll.endsAt", { end: Math.floor(p.ends_at / 1000) }).replace(/^ · /, "")}`);
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < options.length; i += 5) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        options.slice(i, i + 5).map((_, j) => new ButtonBuilder().setCustomId(`poll:${p.id}:${i + j}`).setEmoji(LETTERS[i + j]).setStyle(ButtonStyle.Secondary).setDisabled(!!p.ended)),
      ),
    );
  }
  return { embeds: [e], components: rows };
}

async function closePoll(guild: Guild, id: number): Promise<void> {
  db().prepare("UPDATE polls SET ended = 1 WHERE id = ?").run(id);
  const p = getPoll(id);
  if (!p?.message_id) return;
  const channel = guild.channels.cache.get(p.channel_id);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(p.message_id).catch(() => null);
  await message?.edit(render(p, contextFor(guild.id))).catch(() => null);
}

const command: Command = {
  module: "polls",
  data: new SlashCommandBuilder()
    .setName("sondage")
    .setDescription("Créer un sondage")
    .addStringOption((o) => o.setName("question").setDescription("La question").setRequired(true).setMaxLength(250))
    .addStringOption((o) => o.setName("choix").setDescription("Choix séparés par | (2 à 10)").setRequired(true).setMaxLength(1000))
    .addBooleanOption((o) => o.setName("anonyme").setDescription("Masquer qui a voté quoi (enquête anonyme)"))
    .addBooleanOption((o) => o.setName("multiple").setDescription("Autoriser plusieurs choix"))
    .addStringOption((o) => o.setName("duree").setDescription("Clôture automatique (ex : 1h, 2j)")),
  async execute(interaction, ctx) {
    const options = interaction.options
      .getString("choix", true)
      .split("|")
      .map((o) => o.trim().slice(0, 80))
      .filter(Boolean);
    if (options.length < 2 || options.length > 10) return interaction.reply({ embeds: [errorEmbed(ctx.t("poll.error.options"))], flags: MessageFlags.Ephemeral });
    const rawDuration = interaction.options.getString("duree");
    const duration = rawDuration ? parseDuration(rawDuration) : null;
    if (rawDuration && !duration) return interaction.reply({ embeds: [errorEmbed(ctx.t("poll.error.duration"))], flags: MessageFlags.Ephemeral });
    const endsAt = duration ? Date.now() + duration : null;
    const result = db()
      .prepare("INSERT INTO polls (guild_id, channel_id, author_id, question, options, anonymous, multiple, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(
        interaction.guildId,
        interaction.channelId,
        interaction.user.id,
        interaction.options.getString("question", true),
        JSON.stringify(options),
        interaction.options.getBoolean("anonyme") ? 1 : 0,
        interaction.options.getBoolean("multiple") ? 1 : 0,
        endsAt,
      );
    const id = Number(result.lastInsertRowid);
    const response = await interaction.reply({ ...render(getPoll(id)!, ctx), withResponse: true });
    db().prepare("UPDATE polls SET message_id = ? WHERE id = ?").run(response.resource?.message?.id ?? null, id);
    if (endsAt) scheduleTask(POLL_END_TASK, interaction.guildId, endsAt, { id });
  },
};

const component: ComponentHandler = {
  prefix: "poll",
  module: "polls",
  async handle(interaction, ctx, [rawId, rawOption]) {
    if (!interaction.isButton()) return;
    const p = getPoll(Number(rawId));
    if (!p || p.ended) return interaction.reply({ embeds: [errorEmbed(ctx.t("poll.error.closed"))], flags: MessageFlags.Ephemeral });
    const option = Number(rawOption);
    const options = JSON.parse(p.options) as string[];
    const has = db().prepare("SELECT 1 FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option = ?").get(p.id, interaction.user.id, option);
    if (has) db().prepare("DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option = ?").run(p.id, interaction.user.id, option);
    else {
      if (!p.multiple) db().prepare("DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?").run(p.id, interaction.user.id);
      db().prepare("INSERT OR IGNORE INTO poll_votes (poll_id, user_id, option) VALUES (?, ?, ?)").run(p.id, interaction.user.id, option);
    }
    await interaction.update(render(p, ctx));
    await interaction.followUp({ embeds: [successEmbed(ctx.t(has ? "poll.unvoted" : "poll.voted", { option: `${LETTERS[option]} ${options[option]}` }))], flags: MessageFlags.Ephemeral });
  },
};

export const pollsModule: BotModule = {
  id: "polls",
  name: "Sondages",
  description: "Sondages à boutons (10 choix), anonymes ou non, choix multiples, clôture automatique.",
  toggleable: true,
  commands: [command],
  components: [component],
  events: [],
  setup() {
    registerTaskHandler(POLL_END_TASK, async (task) => {
      const guild = getClient()?.guilds.cache.get(task.guildId);
      if (!guild) throw new Error("Serveur indisponible");
      await closePoll(guild, Number(task.payload.id));
    });
  },
};
