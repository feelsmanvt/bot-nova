import { isBotOwner } from "../../bot/owners";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder, TextInputStyle, type Guild } from "discord.js";
import { db } from "../../db";
import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { contextFor } from "../../bot/context";
import { COLORS, errorEmbed, successEmbed } from "../../bot/embeds";
import { disabledComponents } from "../../bot/components";
import type { BotModule } from "../../bot/registry";
import type { Command, ComponentHandler } from "../../bot/types";
import { logCard } from "../logs/card";

export interface AppealsConfig {
  reviewChannelId: string | null;
  intro: string;
  /** Delai minimum entre deux appels d'un meme membre (heures). */
  cooldownHours: number;
}

registerModuleDefaults(
  "appeals",
  { reviewChannelId: null, intro: "Explique pourquoi ta sanction devrait être levée. Reste honnête et respectueux.", cooldownHours: 24 } satisfies AppealsConfig,
  false,
);

registerStrings({
  fr: {
    "module.appeals": "Appels",
    "appeal.card.title": "⚖️ **Appel #{id}** — {sanction}",
    "appeal.accept": "Accepter",
    "appeal.refuse": "Refuser",
    "appeal.accepted": "Appel #{id} accepté par {user} : sanction levée.",
    "appeal.refused": "Appel #{id} refusé par {user}.",
    "appeal.dm.accepted": "✅ Ton appel sur **{server}** a été accepté : ta sanction est levée.{note}",
    "appeal.dm.refused": "❌ Ton appel sur **{server}** a été refusé.{note}",
    "appeal.reason": "Appel #{id} accepté",
    "appeal.note.title": "Réponse au membre",
    "appeal.note.label": "Message (optionnel)",
    "appeal.error.handled": "Cet appel a déjà été traité.",
    "appeal.sanction.ban": "Bannissement",
    "appeal.sanction.mute": "Mute",
    "appeal.list.none": "Aucune contestation en attente.",
    "appeal.list.header": "**{count}** contestation(s) en attente :",
    "appeal.list.more": "… et {count} autre(s), plus anciennes. Traite celles-ci puis relance la commande.",
  },
  en: {
    "module.appeals": "Appeals",
    "appeal.card.title": "⚖️ **Appeal #{id}** — {sanction}",
    "appeal.accept": "Accept",
    "appeal.refuse": "Refuse",
    "appeal.accepted": "Appeal #{id} accepted by {user}: sanction lifted.",
    "appeal.refused": "Appeal #{id} refused by {user}.",
    "appeal.dm.accepted": "✅ Your appeal on **{server}** was accepted: your sanction is lifted.{note}",
    "appeal.dm.refused": "❌ Your appeal on **{server}** was refused.{note}",
    "appeal.reason": "Appeal #{id} accepted",
    "appeal.note.title": "Reply to the member",
    "appeal.note.label": "Message (optional)",
    "appeal.error.handled": "This appeal has already been handled.",
    "appeal.sanction.ban": "Ban",
    "appeal.sanction.mute": "Mute",
    "appeal.list.none": "No pending appeals.",
    "appeal.list.header": "**{count}** pending appeal(s):",
    "appeal.list.more": "… and {count} more. Handle these, then run the command again.",
  },
  es: {
    "module.appeals": "Apelaciones",
    "appeal.card.title": "⚖️ **Apelación #{id}** — {sanction}",
    "appeal.accept": "Aceptar",
    "appeal.refuse": "Rechazar",
    "appeal.accepted": "Apelación #{id} aceptada por {user}: sanción retirada.",
    "appeal.refused": "Apelación #{id} rechazada por {user}.",
    "appeal.dm.accepted": "✅ Tu apelación en **{server}** fue aceptada: tu sanción se ha retirado.{note}",
    "appeal.dm.refused": "❌ Tu apelación en **{server}** fue rechazada.{note}",
    "appeal.reason": "Apelación #{id} aceptada",
    "appeal.note.title": "Respuesta al miembro",
    "appeal.note.label": "Mensaje (opcional)",
    "appeal.error.handled": "Esta apelación ya ha sido gestionada.",
    "appeal.sanction.ban": "Baneo",
    "appeal.sanction.mute": "Silencio",
    "appeal.list.none": "No hay apelaciones pendientes.",
    "appeal.list.header": "**{count}** apelación(es) pendiente(s):",
    "appeal.list.more": "… y {count} más. Gestiona estas y vuelve a lanzar el comando.",
  },
});

export interface AppealRow {
  id: number;
  guild_id: string;
  user_id: string;
  username: string;
  sanction: "ban" | "mute";
  message: string;
  status: "pending" | "accepted" | "refused";
  response: string | null;
  handled_by: string | null;
  created_at: number;
}

const getAppeal = (id: number) => db().prepare("SELECT * FROM appeals WHERE id = ?").get(id) as AppealRow | undefined;

export function listAppeals(guildId: string, limit = 50): AppealRow[] {
  return db().prepare("SELECT * FROM appeals WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?").all(guildId, limit) as unknown as AppealRow[];
}

/** Sanction active contestable par ce membre (ban, puis mute), ou null. */
export async function activeSanction(guild: Guild, userId: string): Promise<"ban" | "mute" | null> {
  const ban = await guild.bans.fetch(userId).catch(() => null);
  if (ban) return "ban";
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member?.isCommunicationDisabled()) return "mute";
  return null;
}

/** Peut-il deposer un appel maintenant ? (pas d'appel en attente, cooldown respecte). */
export function canAppeal(guildId: string, userId: string, cooldownHours: number, now = Date.now()): boolean {
  const last = db().prepare("SELECT status, created_at FROM appeals WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1").get(guildId, userId) as
    | { status: string; created_at: number }
    | undefined;
  if (!last) return true;
  if (last.status === "pending") return false;
  return now - last.created_at >= cooldownHours * 3_600_000;
}

/** Carte d'un appel avec les boutons Accepter / Refuser du staff. */
export function appealMessage(guildId: string, appeal: Pick<AppealRow, "id" | "user_id" | "username" | "sanction" | "message" | "created_at">, avatarUrl: string) {
  const { t } = contextFor(guildId);
  const card = logCard({
    target: { id: appeal.user_id, username: appeal.username, avatarUrl },
    color: COLORS.warning,
    headline: t("appeal.card.title", { id: appeal.id, sanction: t(`appeal.sanction.${appeal.sanction}`) }),
    block: appeal.message,
    footer: [`<t:${Math.floor(appeal.created_at / 1000)}:f>`],
  });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`apl:accept:${appeal.id}`).setLabel(t("appeal.accept")).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`apl:refuse:${appeal.id}`).setLabel(t("appeal.refuse")).setStyle(ButtonStyle.Danger),
  );
  return { components: [card, row], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } } as const;
}

/** Appels en attente d'une decision, du plus ancien au plus recent. */
export function pendingAppeals(guildId: string): AppealRow[] {
  return db().prepare("SELECT * FROM appeals WHERE guild_id = ? AND status = 'pending' ORDER BY created_at ASC").all(guildId) as unknown as AppealRow[];
}

/** Enregistre un appel depuis la page web et le publie pour le staff. */
export async function submitAppeal(guild: Guild, user: { id: string; username: string; avatarUrl: string }, sanction: "ban" | "mute", message: string): Promise<number> {
  const result = db()
    .prepare("INSERT INTO appeals (guild_id, user_id, username, sanction, message, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(guild.id, user.id, user.username, sanction, message.slice(0, 2000), Date.now());
  const id = Number(result.lastInsertRowid);
  const cfg = moduleConfig<AppealsConfig>(guild.id, "appeals");
  const channel = cfg.reviewChannelId ? guild.channels.cache.get(cfg.reviewChannelId) : null;
  if (channel?.isTextBased()) {
    const now = Date.now();
    await channel.send(appealMessage(guild.id, { id, user_id: user.id, username: user.username, sanction, message: message.slice(0, 2000), created_at: now }, user.avatarUrl)).catch(() => null);
  }
  return id;
}

/** Decision du staff (bouton Discord ou dashboard). */
export async function decideAppeal(guild: Guild, id: number, accept: boolean, staffId: string, note: string | null): Promise<boolean> {
  const appeal = getAppeal(id);
  if (!appeal || appeal.guild_id !== guild.id || appeal.status !== "pending") return false;
  const { t } = contextFor(guild.id);
  db().prepare("UPDATE appeals SET status = ?, handled_by = ?, response = ?, handled_at = ? WHERE id = ?").run(accept ? "accepted" : "refused", staffId, note, Date.now(), id);
  if (accept) {
    if (appeal.sanction === "ban") await guild.members.unban(appeal.user_id, t("appeal.reason", { id })).catch(() => null);
    else {
      const member = await guild.members.fetch(appeal.user_id).catch(() => null);
      await member?.timeout(null, t("appeal.reason", { id })).catch(() => null);
    }
  }
  const user = await guild.client.users.fetch(appeal.user_id).catch(() => null);
  const noteText = note ? `\n\n> ${note}` : "";
  await user?.send(t(accept ? "appeal.dm.accepted" : "appeal.dm.refused", { server: guild.name, note: noteText })).catch(() => null);
  return true;
}

const component: ComponentHandler = {
  prefix: "apl",
  module: "appeals",
  async handle(interaction, ctx, [action, rawId, decision]) {
    if (!isBotOwner(interaction.user.id) && !interaction.member.permissions.has(PermissionFlagsBits.BanMembers)) {
      return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.staff"))], flags: MessageFlags.Ephemeral });
    }
    const id = Number(rawId);
    if ((action === "accept" || action === "refuse") && interaction.isButton()) {
      const modal = new ModalBuilder()
        .setCustomId(`apl:note:${id}:${action}`)
        .setTitle(ctx.t("appeal.note.title"))
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder().setCustomId("note").setLabel(ctx.t("appeal.note.label")).setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000),
          ),
        );
      return interaction.showModal(modal);
    }
    if (action === "note" && interaction.isModalSubmit()) {
      const accept = decision === "accept";
      const ok = await decideAppeal(interaction.guild, id, accept, interaction.user.id, interaction.fields.getTextInputValue("note") || null);
      if (!ok) return interaction.reply({ embeds: [errorEmbed(ctx.t("appeal.error.handled"))], flags: MessageFlags.Ephemeral });
      await interaction.reply({ embeds: [(accept ? successEmbed : errorEmbed)(ctx.t(accept ? "appeal.accepted" : "appeal.refused", { id, user: `<@${interaction.user.id}>` }))] });
      // L'appel est traite : on fige les boutons de la carte d'origine.
      if (interaction.message) await interaction.message.edit({ components: disabledComponents(interaction.message.components) as never }).catch(() => null);
    }
  },
};

/** Au plus ce nombre de cartes par commande, pour ne pas inonder le salon. */
const MAX_LISTED = 20;

const appels: Command = {
  module: "appeals",
  data: new SlashCommandBuilder()
    .setName("appels")
    .setDescription("Envoyer ici toutes les contestations de sanction en attente")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  async execute(interaction, ctx) {
    const pending = pendingAppeals(interaction.guildId);
    if (!pending.length) return interaction.reply({ embeds: [successEmbed(ctx.t("appeal.list.none"))] });
    const channel = interaction.channel;
    if (!channel || !("send" in channel)) return interaction.reply({ embeds: [errorEmbed(ctx.t("common.error"))] });
    await interaction.reply({ content: ctx.t("appeal.list.header", { count: pending.length }) });
    for (const appeal of pending.slice(0, MAX_LISTED)) {
      const user = await interaction.client.users.fetch(appeal.user_id).catch(() => null);
      const avatar = user?.displayAvatarURL({ size: 128 }) ?? interaction.client.user.displayAvatarURL({ size: 128 });
      await channel.send(appealMessage(interaction.guildId, appeal, avatar)).catch(() => null);
    }
    if (pending.length > MAX_LISTED) await channel.send({ content: ctx.t("appeal.list.more", { count: pending.length - MAX_LISTED }) }).catch(() => null);
  },
};

export const appealsModule: BotModule = {
  id: "appeals",
  name: "Appels",
  description: "Formulaire web pour contester un ban ou un mute, décision du staff par boutons.",
  toggleable: true,
  commands: [appels],
  components: [component],
  events: [],
  settings: {
    title: "Appels de sanction",
    description: "Lien à partager aux membres sanctionnés : <code>/appeal/{id du serveur}</code> (connexion Discord requise). Le lien est aussi ajouté aux MP de ban et de mute.",
    fields: [
      { key: "reviewChannelId", type: "channel", label: "Salon où le staff reçoit les appels" },
      { key: "intro", type: "textarea", label: "Texte affiché au-dessus du formulaire" },
      { key: "cooldownHours", type: "number", label: "Délai entre deux appels d'un membre (heures)", min: 0, max: 8760 },
    ],
  },
};
