import crypto from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder } from "discord.js";
import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { COLORS, embed, errorEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, ComponentHandler } from "../../bot/types";
import { addBalance } from "../economy/service";
import bank from "./questions.json";

export interface TriviaConfig {
  seconds: number;
  reward: number;
  /** Questions ajoutees depuis le dashboard : "question | bonne reponse | mauvaise | mauvaise | mauvaise". */
  custom: string[];
}

registerModuleDefaults("trivia", { seconds: 20, reward: 30, custom: [] } satisfies TriviaConfig);

registerStrings({
  fr: {
    "module.trivia": "Quiz",
    "trivia.title": "🧠 Quiz — {category}",
    "trivia.footer": "{seconds} secondes pour répondre · {reward} pièces par bonne réponse",
    "trivia.answered": "Réponse enregistrée : {answer}",
    "trivia.already": "Tu as déjà répondu.",
    "trivia.over": "Ce quiz est terminé.",
    "trivia.result": "✅ Bonne réponse : **{answer}**\n{winners}",
    "trivia.winners": "Gagnants : {list}",
    "trivia.nobody": "Personne n'a trouvé.",
    "trivia.custom": "Questions du serveur",
    "trivia.error.empty": "Aucune question dans cette catégorie.",
  },
  en: {
    "module.trivia": "Trivia",
    "trivia.title": "🧠 Trivia — {category}",
    "trivia.footer": "{seconds} seconds to answer · {reward} coins per correct answer",
    "trivia.answered": "Answer saved: {answer}",
    "trivia.already": "You already answered.",
    "trivia.over": "This quiz is over.",
    "trivia.result": "✅ Correct answer: **{answer}**\n{winners}",
    "trivia.winners": "Winners: {list}",
    "trivia.nobody": "Nobody got it.",
    "trivia.custom": "Server questions",
    "trivia.error.empty": "No questions in this category.",
  },
  es: {
    "module.trivia": "Trivial",
    "trivia.title": "🧠 Trivial — {category}",
    "trivia.footer": "{seconds} segundos para responder · {reward} monedas por acierto",
    "trivia.answered": "Respuesta registrada: {answer}",
    "trivia.already": "Ya has respondido.",
    "trivia.over": "Este trivial ha terminado.",
    "trivia.result": "✅ Respuesta correcta: **{answer}**\n{winners}",
    "trivia.winners": "Ganadores: {list}",
    "trivia.nobody": "Nadie acertó.",
    "trivia.custom": "Preguntas del servidor",
    "trivia.error.empty": "No hay preguntas en esta categoría.",
  },
});

interface Question {
  q: string;
  /** La premiere reponse est la bonne. */
  a: string[];
}

const BANK = bank as Record<string, Question[]>;
const CATEGORY_NAMES: Record<string, string> = { culture: "Culture", science: "Sciences", histoire: "Histoire", geographie: "Géographie", jeux: "Jeux vidéo", serveur: "Serveur" };

/** Questions perso au format "question | bonne | mauvaise | ...". */
export function parseCustom(lines: string[]): Question[] {
  return lines
    .map((l) => l.split("|").map((s) => s.trim()))
    .filter((parts) => parts.length >= 3 && parts.every(Boolean))
    .map(([q, ...a]) => ({ q, a: a.slice(0, 4) }));
}

export function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

interface Session {
  correct: number;
  answers: string[];
  responses: Map<string, number>;
  over: boolean;
}

const sessions = new Map<string, Session>();

const command: Command = {
  module: "trivia",
  data: new SlashCommandBuilder()
    .setName("quiz")
    .setDescription("Question de culture générale")
    .addStringOption((o) =>
      o
        .setName("categorie")
        .setDescription("Catégorie (au hasard par défaut)")
        .addChoices(...Object.entries(CATEGORY_NAMES).map(([value, name]) => ({ name, value }))),
    ),
  async execute(interaction, ctx) {
    const cfg = moduleConfig<TriviaConfig>(interaction.guildId, "trivia");
    const pool: Record<string, Question[]> = { ...BANK, serveur: parseCustom(cfg.custom) };
    const categories = Object.keys(pool).filter((k) => pool[k].length);
    const category = interaction.options.getString("categorie") ?? categories[crypto.randomInt(categories.length)];
    const questions = pool[category] ?? [];
    if (!questions.length) return interaction.reply({ embeds: [errorEmbed(ctx.t("trivia.error.empty"))], flags: MessageFlags.Ephemeral });

    const question = questions[crypto.randomInt(questions.length)];
    const answers = shuffle(question.a);
    const correct = answers.indexOf(question.a[0]);
    const id = crypto.randomBytes(4).toString("hex");
    sessions.set(id, { correct, answers, responses: new Map(), over: false });

    const letters = ["A", "B", "C", "D"];
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(answers.map((a, i) => new ButtonBuilder().setCustomId(`quiz:${id}:${i}`).setLabel(`${letters[i]}. ${a}`.slice(0, 80)).setStyle(ButtonStyle.Secondary)));
    const e = embed()
      .setTitle(ctx.t("trivia.title", { category: CATEGORY_NAMES[category] ?? category }))
      .setDescription(`**${question.q}**`)
      .setFooter({ text: ctx.t("trivia.footer", { seconds: cfg.seconds, reward: cfg.reward }) });
    await interaction.reply({ embeds: [e], components: [row] });

    setTimeout(async () => {
      const session = sessions.get(id);
      if (!session) return;
      session.over = true;
      sessions.delete(id);
      const winners = [...session.responses].filter(([, choice]) => choice === session.correct).map(([user]) => user);
      for (const w of winners) if (cfg.reward > 0) addBalance(interaction.guildId, w, cfg.reward);
      const disabled = new ActionRowBuilder<ButtonBuilder>().addComponents(
        answers.map((a, i) =>
          new ButtonBuilder()
            .setCustomId(`quiz:${id}:${i}`)
            .setLabel(`${letters[i]}. ${a}`.slice(0, 80))
            .setStyle(i === correct ? ButtonStyle.Success : ButtonStyle.Secondary)
            .setDisabled(true),
        ),
      );
      const result = ctx.t("trivia.result", {
        answer: answers[correct],
        winners: winners.length ? ctx.t("trivia.winners", { list: winners.map((w) => `<@${w}>`).join(", ") }) : ctx.t("trivia.nobody"),
      });
      await interaction.editReply({ embeds: [e.setColor(COLORS.success).setDescription(`**${question.q}**\n\n${result}`)], components: [disabled] }).catch(() => null);
    }, cfg.seconds * 1000);
  },
};

const component: ComponentHandler = {
  prefix: "quiz",
  module: "trivia",
  async handle(interaction, ctx, [id, rawChoice]) {
    if (!interaction.isButton()) return;
    const session = sessions.get(id);
    if (!session || session.over) return interaction.reply({ embeds: [errorEmbed(ctx.t("trivia.over"))], flags: MessageFlags.Ephemeral });
    if (session.responses.has(interaction.user.id)) return interaction.reply({ embeds: [errorEmbed(ctx.t("trivia.already"))], flags: MessageFlags.Ephemeral });
    const choice = Number(rawChoice);
    session.responses.set(interaction.user.id, choice);
    await interaction.reply({ embeds: [embed().setDescription(ctx.t("trivia.answered", { answer: session.answers[choice] }))], flags: MessageFlags.Ephemeral });
  },
};

export const triviaModule: BotModule = {
  id: "trivia",
  name: "Quiz",
  description: "Quiz à choix multiples (banque locale par catégories + questions du serveur), pièces à la clé.",
  toggleable: true,
  commands: [command],
  components: [component],
  events: [],
  settings: {
    title: "Quiz",
    description: "Lance une question avec <code>/quiz</code>. Chacun répond une fois ; les bonnes réponses gagnent des pièces.",
    fields: [
      { key: "seconds", type: "number", label: "Temps pour répondre (secondes)", min: 5, max: 120 },
      { key: "reward", type: "number", label: "Pièces par bonne réponse", min: 0, max: 100000 },
      { key: "custom", type: "strings", label: "Questions du serveur", hint: "Une par ligne : question | bonne réponse | mauvaise | mauvaise | mauvaise", max: 200 },
    ],
  },
};
