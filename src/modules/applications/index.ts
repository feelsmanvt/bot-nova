import { isBotOwner } from "../../bot/owners";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type GuildMember,
} from "discord.js";
import { db } from "../../db";
import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { contextFor } from "../../bot/context";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { disabledComponents } from "../../bot/components";
import type { BotModule } from "../../bot/registry";
import type { Command, CommandContext, ComponentHandler } from "../../bot/types";
import { logCard, targetOf } from "../logs/card";

export interface ApplicationForm {
  id: string;
  name: string;
  description: string;
  questions: string[];
  reviewChannelId: string | null;
  reviewerRoles: string[];
  acceptRoleId: string | null;
  open: boolean;
}

export interface ApplicationsConfig {
  forms: ApplicationForm[];
}

registerModuleDefaults(
  "applications",
  {
    forms: [
      {
        id: "staff",
        name: "Recrutement staff",
        description: "Rejoins l'équipe de modération.",
        questions: ["Quel âge as-tu ?", "Pourquoi veux-tu rejoindre le staff ?", "Quelle expérience de modération as-tu ?", "Combien de temps peux-tu consacrer au serveur ?"],
        reviewChannelId: null,
        reviewerRoles: [],
        acceptRoleId: null,
        open: true,
      },
    ],
  } satisfies ApplicationsConfig,
  false,
);

registerStrings({
  fr: {
    "module.applications": "Candidatures",
    "apps.panel.title": "📝 Candidatures",
    "apps.panel.sent": "Panneau de candidatures publié.",
    "apps.sent": "Ta candidature « {form} » a été envoyée. Tu recevras la réponse en MP.",
    "apps.card": "📝 **Candidature #{id}** — {form}",
    "apps.accept": "Accepter",
    "apps.refuse": "Refuser",
    "apps.accepted": "Candidature #{id} acceptée par {user}.",
    "apps.refused": "Candidature #{id} refusée par {user}.",
    "apps.dm.accepted": "🎉 Ta candidature « {form} » sur **{server}** a été acceptée !",
    "apps.dm.refused": "Ta candidature « {form} » sur **{server}** n'a pas été retenue.",
    "apps.error.closed": "Ce formulaire est fermé.",
    "apps.error.pending": "Tu as déjà une candidature en attente pour ce formulaire.",
    "apps.error.handled": "Cette candidature a déjà été traitée.",
    "apps.error.reviewer": "Réservé aux recruteurs.",
    "apps.error.none": "Aucun formulaire ouvert.",
  },
  en: {
    "module.applications": "Applications",
    "apps.panel.title": "📝 Applications",
    "apps.panel.sent": "Application panel posted.",
    "apps.sent": "Your \"{form}\" application was sent. You'll get the answer by DM.",
    "apps.card": "📝 **Application #{id}** — {form}",
    "apps.accept": "Accept",
    "apps.refuse": "Refuse",
    "apps.accepted": "Application #{id} accepted by {user}.",
    "apps.refused": "Application #{id} refused by {user}.",
    "apps.dm.accepted": "🎉 Your \"{form}\" application on **{server}** was accepted!",
    "apps.dm.refused": "Your \"{form}\" application on **{server}** was not accepted.",
    "apps.error.closed": "This form is closed.",
    "apps.error.pending": "You already have a pending application for this form.",
    "apps.error.handled": "This application was already handled.",
    "apps.error.reviewer": "Reviewers only.",
    "apps.error.none": "No open forms.",
  },
  es: {
    "module.applications": "Candidaturas",
    "apps.panel.title": "📝 Candidaturas",
    "apps.panel.sent": "Panel de candidaturas publicado.",
    "apps.sent": "Tu candidatura «{form}» se ha enviado. Recibirás la respuesta por MD.",
    "apps.card": "📝 **Candidatura #{id}** — {form}",
    "apps.accept": "Aceptar",
    "apps.refuse": "Rechazar",
    "apps.accepted": "Candidatura #{id} aceptada por {user}.",
    "apps.refused": "Candidatura #{id} rechazada por {user}.",
    "apps.dm.accepted": "🎉 ¡Tu candidatura «{form}» en **{server}** ha sido aceptada!",
    "apps.dm.refused": "Tu candidatura «{form}» en **{server}** no ha sido aceptada.",
    "apps.error.closed": "Este formulario está cerrado.",
    "apps.error.pending": "Ya tienes una candidatura pendiente para este formulario.",
    "apps.error.handled": "Esta candidatura ya ha sido gestionada.",
    "apps.error.reviewer": "Solo para reclutadores.",
    "apps.error.none": "No hay formularios abiertos.",
  },
});

const formsOf = (guildId: string) => moduleConfig<ApplicationsConfig>(guildId, "applications").forms;

interface AppRow {
  id: number;
  guild_id: string;
  form_id: string;
  user_id: string;
  answers: string;
  status: string;
}

function isReviewer(member: GuildMember, form: ApplicationForm | undefined): boolean {
  if (isBotOwner(member.id) || member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return !!form?.reviewerRoles.some((r) => member.roles.cache.has(r));
}

/** Panneau des formulaires ouverts (5 boutons max) ; null si aucun formulaire n'est ouvert. */
export function applicationsPanel(guildId: string, ctx: CommandContext) {
  const forms = formsOf(guildId).filter((f) => f.open).slice(0, 5);
  if (!forms.length) return null;
  return {
    embeds: [embed().setTitle(ctx.t("apps.panel.title")).setDescription(forms.map((f) => `**${f.name}**\n${f.description}`).join("\n\n"))],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(forms.map((f) => new ButtonBuilder().setCustomId(`app:open:${f.id}`).setLabel(f.name.slice(0, 80)).setStyle(ButtonStyle.Secondary)))],
  };
}

async function postForReview(guild: Guild, member: GuildMember, form: ApplicationForm, answers: { question: string; answer: string }[]): Promise<number> {
  const result = db()
    .prepare("INSERT INTO applications (guild_id, form_id, user_id, answers, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(guild.id, form.id, member.id, JSON.stringify(answers), Date.now());
  const id = Number(result.lastInsertRowid);
  const channel = form.reviewChannelId ? guild.channels.cache.get(form.reviewChannelId) : null;
  if (channel?.isTextBased()) {
    const { t } = contextFor(guild.id);
    const card = logCard({
      target: targetOf(member.user),
      color: COLORS.accent,
      headline: t("apps.card", { id, form: form.name }),
      blocks: answers.map((a) => ({ label: a.question, text: a.answer })),
      footer: [`<t:${Math.floor(Date.now() / 1000)}:f>`],
    });
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`app:accept:${id}`).setLabel(t("apps.accept")).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`app:refuse:${id}`).setLabel(t("apps.refuse")).setStyle(ButtonStyle.Danger),
    );
    const message = await channel.send({ components: [card, row], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }).catch(() => null);
    if (message) db().prepare("UPDATE applications SET channel_id = ?, message_id = ? WHERE id = ?").run(channel.id, message.id, id);
  }
  return id;
}

const command: Command = {
  module: "applications",
  data: new SlashCommandBuilder()
    .setName("candidature")
    .setDescription("Candidatures")
    .addSubcommand((s) => s.setName("panneau").setDescription("Publier le panneau de candidatures (staff)")),
  async execute(interaction, ctx) {
    if (!isBotOwner(interaction.user.id) && !interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ embeds: [errorEmbed(ctx.t("apps.error.reviewer"))], flags: MessageFlags.Ephemeral });
    const panel = applicationsPanel(interaction.guildId, ctx);
    if (!panel) return interaction.reply({ embeds: [errorEmbed(ctx.t("apps.error.none"))], flags: MessageFlags.Ephemeral });
    const channel = interaction.channel;
    if (!channel || !("send" in channel)) return;
    await channel.send(panel);
    await interaction.reply({ embeds: [successEmbed(ctx.t("apps.panel.sent"))], flags: MessageFlags.Ephemeral });
  },
};

const component: ComponentHandler = {
  prefix: "app",
  module: "applications",
  async handle(interaction, ctx, [action, arg]) {
    const ephemeral = { flags: MessageFlags.Ephemeral } as const;
    if (action === "open" && interaction.isButton()) {
      const form = formsOf(interaction.guildId).find((f) => f.id === arg);
      if (!form?.open) return interaction.reply({ embeds: [errorEmbed(ctx.t("apps.error.closed"))], ...ephemeral });
      const pending = db().prepare("SELECT 1 FROM applications WHERE guild_id = ? AND form_id = ? AND user_id = ? AND status = 'pending'").get(interaction.guildId, form.id, interaction.user.id);
      if (pending) return interaction.reply({ embeds: [errorEmbed(ctx.t("apps.error.pending"))], ...ephemeral });
      const modal = new ModalBuilder().setCustomId(`app:submit:${form.id}`).setTitle(form.name.slice(0, 45));
      form.questions.slice(0, 5).forEach((q, i) =>
        modal.addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId(`q${i}`).setLabel(q.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)),
        ),
      );
      return interaction.showModal(modal);
    }
    if (action === "submit" && interaction.isModalSubmit()) {
      const form = formsOf(interaction.guildId).find((f) => f.id === arg);
      if (!form?.open) return interaction.reply({ embeds: [errorEmbed(ctx.t("apps.error.closed"))], ...ephemeral });
      const answers = form.questions.slice(0, 5).map((q, i) => ({ question: q, answer: interaction.fields.getTextInputValue(`q${i}`) }));
      await postForReview(interaction.guild, interaction.member, form, answers);
      return interaction.reply({ embeds: [successEmbed(ctx.t("apps.sent", { form: form.name }))], ...ephemeral });
    }
    if ((action === "accept" || action === "refuse") && interaction.isButton()) {
      const app = db().prepare("SELECT * FROM applications WHERE id = ? AND guild_id = ?").get(Number(arg), interaction.guildId) as AppRow | undefined;
      const form = formsOf(interaction.guildId).find((f) => f.id === app?.form_id);
      if (!isReviewer(interaction.member, form)) return interaction.reply({ embeds: [errorEmbed(ctx.t("apps.error.reviewer"))], ...ephemeral });
      if (!app || app.status !== "pending") return interaction.reply({ embeds: [errorEmbed(ctx.t("apps.error.handled"))], ...ephemeral });
      const accept = action === "accept";
      db().prepare("UPDATE applications SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?").run(accept ? "accepted" : "refused", interaction.user.id, Date.now(), app.id);
      const member = await interaction.guild.members.fetch(app.user_id).catch(() => null);
      if (accept && form?.acceptRoleId && member && interaction.guild.roles.cache.get(form.acceptRoleId)?.editable) await member.roles.add(form.acceptRoleId, `Candidature #${app.id} acceptée`).catch(() => null);
      await member?.send(ctx.t(accept ? "apps.dm.accepted" : "apps.dm.refused", { form: form?.name ?? app.form_id, server: interaction.guild.name })).catch(() => null);
      await interaction.reply({ embeds: [(accept ? successEmbed : errorEmbed)(ctx.t(accept ? "apps.accepted" : "apps.refused", { id: app.id, user: `<@${interaction.user.id}>` }))] });
      // La candidature est traitee : on fige ses boutons pour eviter les doubles clics.
      await interaction.message.edit({ components: disabledComponents(interaction.message.components) as never }).catch(() => null);
    }
  },
};

export const applicationsModule: BotModule = {
  id: "applications",
  name: "Candidatures",
  description: "Formulaires de recrutement (staff, whitelist), vote Accepter/Refuser, rôle donné automatiquement.",
  toggleable: true,
  commands: [command],
  components: [component],
  events: [],
  settings: {
    title: "Candidatures",
    description: "Publie les formulaires avec <code>+candidature panneau</code>. Les réponses arrivent dans le salon de revue avec des boutons Accepter / Refuser.",
    fields: [
      {
        key: "forms",
        type: "list",
        label: "Formulaires (5 boutons max sur le panneau)",
        max: 10,
        fields: [
          { key: "name", type: "text", label: "Nom" },
          { key: "id", type: "id" },
          { key: "description", type: "text", label: "Description" },
          { key: "questions", type: "strings", label: "Questions (une par ligne, 5 max)", max: 5 },
          { key: "reviewChannelId", type: "channel", label: "Salon de revue" },
          { key: "reviewerRoles", type: "roles", label: "Rôles autorisés à accepter / refuser" },
          { key: "acceptRoleId", type: "role", label: "Rôle donné si accepté" },
          { key: "open", type: "bool", label: "Formulaire ouvert" },
        ],
      },
    ],
  },
};
