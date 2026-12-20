import crypto from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { isBotOwner } from "../../bot/owners";
import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { COLORS, embed, errorEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, ComponentHandler } from "../../bot/types";
import { rewardBalance } from "../economy/service";
import bank from "./questions.json";
import { recordCommunityGoalActivity } from "../communityGoals";

export interface TriviaConfig {
  seconds: number;
  reward: number;
  /** Toutes les questions du serveur (banque de depart comprise), modifiables depuis le panel. */
  questions: QuizQuestion[];
  /** Ancien format "question | bonne | mauvaise..." (remplace par `questions`). */
  custom?: string[];
}

/** Question telle qu'elle est rangee dans le panel. */
export interface QuizQuestion {
  /** Numero fixe de la question : +quiz 12 envoie la question 12. */
  id: number;
  category: string;
  q: string;
  good: string;
  bad1: string;
  bad2: string;
  bad3: string;
}

const CATEGORY_NAMES: Record<string, string> = { serveur: "Serveur", culture: "Culture", science: "Sciences", histoire: "Histoire", geographie: "Géographie", jeux: "Jeux vidéo" };

/** Banque de depart (numerotee 1, 2, 3...) : chaque serveur peut ensuite tout modifier ou supprimer. */
export function defaultQuestions(): QuizQuestion[] {
  let id = 0;
  return Object.entries(bank as Record<string, { q: string; a: string[] }[]>).flatMap(([category, list]) =>
    list.map(({ q, a }) => ({ id: ++id, category, q, good: a[0] ?? "", bad1: a[1] ?? "", bad2: a[2] ?? "", bad3: a[3] ?? "" })),
  );
}

registerModuleDefaults("trivia", { seconds: 20, reward: 30, questions: defaultQuestions() } satisfies TriviaConfig);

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
  id: number;
  category: string;
  q: string;
  /** La premiere reponse est la bonne. */
  a: string[];
}

/** Numerote les questions : un numero manquant (0) ou en double recoit le prochain numero libre. */
export function numberQuestions(rows: Partial<QuizQuestion>[]): QuizQuestion[] {
  const used = new Set<number>();
  let next = Math.max(0, ...rows.map((r) => (Number.isInteger(r.id) ? Number(r.id) : 0)));
  return rows.map((r) => {
    let id = Number.isInteger(r.id) && Number(r.id) > 0 && !used.has(Number(r.id)) ? Number(r.id) : ++next;
    while (used.has(id)) id = ++next;
    used.add(id);
    return {
      id,
      category: r.category && CATEGORY_NAMES[r.category] ? r.category : "serveur",
      q: String(r.q ?? "").trim(),
      good: String(r.good ?? "").trim(),
      bad1: String(r.bad1 ?? "").trim(),
      bad2: String(r.bad2 ?? "").trim(),
      bad3: String(r.bad3 ?? "").trim(),
    };
  });
}

/** Questions jouables du serveur : il faut la question, la bonne reponse et au moins une mauvaise. */
export function playableQuestions(cfg: Pick<TriviaConfig, "questions">): Question[] {
  return (cfg.questions ?? [])
    .filter((r) => r.q?.trim() && r.good?.trim())
    .map((r) => ({ id: r.id, category: r.category, q: r.q.trim(), a: [r.good, r.bad1, r.bad2, r.bad3].map((x) => (x ?? "").trim()).filter(Boolean) }))
    .filter((x) => x.a.length >= 2);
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
    .addIntegerOption((o) => o.setName("id").setDescription("Numéro d'une question précise (staff : Gérer les messages)").setMinValue(1))
    .addStringOption((o) =>
      o
        .setName("categorie")
        .setDescription("Catégorie (au hasard par défaut)")
        .addChoices(...Object.entries(CATEGORY_NAMES).map(([value, name]) => ({ name, value }))),
    ),
  async execute(interaction, ctx) {
    const cfg = moduleConfig<TriviaConfig>(interaction.guildId, "trivia");
    const all = playableQuestions(cfg);
    const wanted = interaction.options.getInteger("id");
    let question: Question | undefined;
    if (wanted !== null) {
      // Choisir la question permet de connaitre la reponse a l'avance : reserve au staff.
      if (!isBotOwner(interaction.user.id) && !interaction.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
        return interaction.reply({ embeds: [errorEmbed("Choisir une question précise est réservé au staff (Gérer les messages). Fais `+quiz` pour une question au hasard.")], flags: MessageFlags.Ephemeral });
      }
      question = all.find((x) => x.id === wanted);
      if (!question) return interaction.reply({ embeds: [errorEmbed(`Aucune question n°${wanted} (ou elle est incomplète : il faut une bonne et au moins une mauvaise réponse). Les numéros sont dans le panel, module Quiz.`)], flags: MessageFlags.Ephemeral });
    } else {
      const wantedCategory = interaction.options.getString("categorie");
      const pool = wantedCategory ? all.filter((x) => x.category === wantedCategory) : all;
      if (!pool.length) return interaction.reply({ embeds: [errorEmbed(ctx.t("trivia.error.empty"))], flags: MessageFlags.Ephemeral });
      question = pool[crypto.randomInt(pool.length)];
    }
    const category = question.category;

    const answers = shuffle(question.a);
    const correct = answers.indexOf(question.a[0]);
    const id = crypto.randomBytes(4).toString("hex");
    sessions.set(id, { correct, answers, responses: new Map(), over: false });

    const letters = ["A", "B", "C", "D"];
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(answers.map((a, i) => new ButtonBuilder().setCustomId(`quiz:${id}:${i}`).setLabel(`${letters[i]}. ${a}`.slice(0, 80)).setStyle(ButtonStyle.Secondary)));
    const e = embed()
      .setTitle(ctx.t("trivia.title", { category: CATEGORY_NAMES[category] ?? category }))
      .setDescription(`**${question.q}**`)
      .setFooter({ text: `${ctx.t("trivia.footer", { seconds: cfg.seconds, reward: cfg.reward })} · n°${question.id}` });
    await interaction.reply({ embeds: [e], components: [row] });

    setTimeout(async () => {
      const session = sessions.get(id);
      if (!session) return;
      session.over = true;
      sessions.delete(id);
      const winners = [...session.responses].filter(([, choice]) => choice === session.correct).map(([user]) => user);
      for (const w of winners) {
        if (cfg.reward > 0) rewardBalance(interaction.guildId, w, cfg.reward);
        if (interaction.guild) await recordCommunityGoalActivity(interaction.guild, w, "quiz", null);
      }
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
      await interaction.editReply({ embeds: [e.setColor(COLORS.success).setDescription(`**${question!.q}**\n\n${result}`)], components: [disabled] }).catch(() => null);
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
    description:
      "Lance une question au hasard avec <code>+quiz</code> (ou <code>+quiz culture</code> pour une catégorie). Le staff peut envoyer une question précise avec son numéro : <code>+quiz 12</code>. Chacun répond une fois ; les bonnes réponses gagnent des pièces. Toutes les questions ci-dessous se modifient ou se suppriment.",
    fields: [
      { key: "seconds", type: "number", label: "Temps pour répondre (secondes)", min: 5, max: 120 },
      { key: "reward", type: "number", label: "Pièces par bonne réponse", min: 0, max: 100000 },
      {
        key: "questions",
        type: "list",
        label: "Questions",
        hint: "Vide la question pour la supprimer. Il faut la bonne réponse et au moins une mauvaise. Le n° sert à envoyer la question avec +quiz n° ; laisse-le vide pour un nouveau numéro.",
        max: 500,
        blank: 3,
        fields: [
          { key: "q", type: "text", label: "Question", max: 250 },
          { key: "good", type: "text", label: "Bonne réponse", max: 75 },
          { key: "bad1", type: "text", label: "Mauvaise réponse", max: 75 },
          { key: "bad2", type: "text", label: "Mauvaise réponse (facultatif)", max: 75 },
          { key: "bad3", type: "text", label: "Mauvaise réponse (facultatif)", max: 75 },
          { key: "category", type: "select", label: "Catégorie", options: Object.entries(CATEGORY_NAMES) },
          { key: "id", type: "number", label: "N°", min: 0, max: 100000 },
        ],
      },
    ],
    beforeSave(values) {
      return { ...values, questions: numberQuestions((values.questions as Partial<QuizQuestion>[]) ?? []) };
    },
  },
};
