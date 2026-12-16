import crypto from "node:crypto";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  type Message,
  type TextChannel,
} from "discord.js";
import { config } from "../../config";
import { isBotOwner } from "../../bot/owners";
import { db } from "../../db";
import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { registerStrings } from "../../i18n";
import { contextFor } from "../../bot/context";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, CommandContext, ComponentHandler } from "../../bot/types";
import { logCard, targetOf } from "../logs/card";
import { renderTranscript, resolveMentions, type MentionLookup, type TranscriptMessage } from "./transcript";

export interface TicketCategory {
  id: string;
  name: string;
  emoji: string;
  description: string;
  parentId: string | null;
  staffRoles: string[];
  questions: string[];
  welcome: string;
}

export interface TicketsConfig {
  panelTitle: string;
  panelDescription: string;
  logChannelId: string | null;
  staffRoles: string[];
  maxOpenPerUser: number;
  dmTranscript: boolean;
  rating: boolean;
  categories: TicketCategory[];
}

registerModuleDefaults(
  "tickets",
  {
    panelTitle: "🎫 Support",
    panelDescription: "Choisis une catégorie pour ouvrir un ticket privé avec le staff.",
    logChannelId: null,
    staffRoles: [],
    maxOpenPerUser: 2,
    dmTranscript: true,
    rating: true,
    categories: [
      { id: "support", name: "Support", emoji: "🛠️", description: "Une question, un problème", parentId: null, staffRoles: [], questions: ["Décris ta demande"], welcome: "" },
    ],
  } satisfies TicketsConfig,
  false,
);

export type Priority = "low" | "medium" | "high" | "urgent";
export const PRIORITY_EMOJI: Record<Priority, string> = { low: "🟢", medium: "🟡", high: "🟠", urgent: "🔴" };

registerStrings({
  fr: {
    "module.tickets": "Tickets",
    "tickets.open": "Ouvrir un ticket",
    "tickets.select": "Choisis une catégorie",
    "tickets.created": "Ton ticket est ouvert : {channel}",
    "tickets.welcome": "Bonjour {user}, merci pour ta demande. Un membre du staff va te répondre.",
    "tickets.claim": "Prendre en charge",
    "tickets.close": "Fermer",
    "tickets.claimed": "🙋 Ticket pris en charge par {user}.",
    "tickets.alreadyClaimed": "Ce ticket est déjà pris en charge par {user}.",
    "tickets.priority": "Priorité",
    "tickets.priority.placeholder": "Changer la priorité",
    "tickets.priority.low": "Basse",
    "tickets.priority.medium": "Moyenne",
    "tickets.priority.high": "Haute",
    "tickets.priority.urgent": "Urgente",
    "tickets.priority.set": "Priorité : {priority}.",
    "tickets.closing": "🔒 Ticket fermé par {user}. Le salon sera supprimé dans 5 secondes.",
    "tickets.added": "{user} a été ajouté au ticket.",
    "tickets.removed": "{user} a été retiré du ticket.",
    "tickets.moved": "Ticket déplacé vers **{category}**.",
    "tickets.panel.sent": "Panneau de tickets publié.",
    "tickets.log.opened": "🎫 **Ticket #{number} ouvert** — {category}",
    "tickets.log.closed": "🔒 **Ticket #{number} fermé** — {category}",
    "tickets.log.rated": "⭐ **Ticket #{number}** noté {stars}",
    "tickets.transcript": "Transcript",
    "tickets.dm.closed": "Ton ticket #{number} sur **{server}** a été fermé.",
    "tickets.dm.rate": "Comment évalues-tu l'aide reçue ?",
    "tickets.rated": "Merci pour ta note : {stars}",
    "tickets.error.notTicket": "Cette commande s'utilise dans un ticket.",
    "tickets.error.staff": "Réservé au staff des tickets.",
    "tickets.error.max": "Tu as déjà {count} ticket(s) ouvert(s).",
    "tickets.error.category": "Catégorie introuvable.",
    "tickets.error.alreadyRated": "Tu as déjà noté ce ticket.",
  },
  en: {
    "module.tickets": "Tickets",
    "tickets.open": "Open a ticket",
    "tickets.select": "Choose a category",
    "tickets.created": "Your ticket is open: {channel}",
    "tickets.welcome": "Hello {user}, thanks for reaching out. A staff member will answer soon.",
    "tickets.claim": "Claim",
    "tickets.close": "Close",
    "tickets.claimed": "🙋 Ticket claimed by {user}.",
    "tickets.alreadyClaimed": "This ticket is already claimed by {user}.",
    "tickets.priority": "Priority",
    "tickets.priority.placeholder": "Change priority",
    "tickets.priority.low": "Low",
    "tickets.priority.medium": "Medium",
    "tickets.priority.high": "High",
    "tickets.priority.urgent": "Urgent",
    "tickets.priority.set": "Priority: {priority}.",
    "tickets.closing": "🔒 Ticket closed by {user}. The channel will be deleted in 5 seconds.",
    "tickets.added": "{user} was added to the ticket.",
    "tickets.removed": "{user} was removed from the ticket.",
    "tickets.moved": "Ticket moved to **{category}**.",
    "tickets.panel.sent": "Ticket panel posted.",
    "tickets.log.opened": "🎫 **Ticket #{number} opened** — {category}",
    "tickets.log.closed": "🔒 **Ticket #{number} closed** — {category}",
    "tickets.log.rated": "⭐ **Ticket #{number}** rated {stars}",
    "tickets.transcript": "Transcript",
    "tickets.dm.closed": "Your ticket #{number} on **{server}** was closed.",
    "tickets.dm.rate": "How would you rate the help you received?",
    "tickets.rated": "Thanks for your rating: {stars}",
    "tickets.error.notTicket": "Use this command inside a ticket.",
    "tickets.error.staff": "Ticket staff only.",
    "tickets.error.max": "You already have {count} open ticket(s).",
    "tickets.error.category": "Category not found.",
    "tickets.error.alreadyRated": "You already rated this ticket.",
  },
  es: {
    "module.tickets": "Tickets",
    "tickets.open": "Abrir un ticket",
    "tickets.select": "Elige una categoría",
    "tickets.created": "Tu ticket está abierto: {channel}",
    "tickets.welcome": "Hola {user}, gracias por tu solicitud. Un miembro del staff te responderá.",
    "tickets.claim": "Atender",
    "tickets.close": "Cerrar",
    "tickets.claimed": "🙋 Ticket atendido por {user}.",
    "tickets.alreadyClaimed": "Este ticket ya lo atiende {user}.",
    "tickets.priority": "Prioridad",
    "tickets.priority.placeholder": "Cambiar la prioridad",
    "tickets.priority.low": "Baja",
    "tickets.priority.medium": "Media",
    "tickets.priority.high": "Alta",
    "tickets.priority.urgent": "Urgente",
    "tickets.priority.set": "Prioridad: {priority}.",
    "tickets.closing": "🔒 Ticket cerrado por {user}. El canal se eliminará en 5 segundos.",
    "tickets.added": "{user} ha sido añadido al ticket.",
    "tickets.removed": "{user} ha sido retirado del ticket.",
    "tickets.moved": "Ticket movido a **{category}**.",
    "tickets.panel.sent": "Panel de tickets publicado.",
    "tickets.log.opened": "🎫 **Ticket #{number} abierto** — {category}",
    "tickets.log.closed": "🔒 **Ticket #{number} cerrado** — {category}",
    "tickets.log.rated": "⭐ **Ticket #{number}** valorado {stars}",
    "tickets.transcript": "Transcripción",
    "tickets.dm.closed": "Tu ticket #{number} en **{server}** ha sido cerrado.",
    "tickets.dm.rate": "¿Cómo valoras la ayuda recibida?",
    "tickets.rated": "Gracias por tu valoración: {stars}",
    "tickets.error.notTicket": "Usa este comando dentro de un ticket.",
    "tickets.error.staff": "Solo para el staff de tickets.",
    "tickets.error.max": "Ya tienes {count} ticket(s) abierto(s).",
    "tickets.error.category": "Categoría no encontrada.",
    "tickets.error.alreadyRated": "Ya has valorado este ticket.",
  },
});

interface TicketRow {
  id: number;
  guild_id: string;
  number: number;
  channel_id: string | null;
  owner_id: string;
  category: string;
  status: string;
  claimed_by: string | null;
  priority: Priority;
  answers: string;
  rating: number | null;
  transcript_id: string | null;
  created_at: number;
}

const cfgOf = (guildId: string) => moduleConfig<TicketsConfig>(guildId, "tickets");
const ticketByChannel = (channelId: string) => db().prepare("SELECT * FROM tickets WHERE channel_id = ? AND status = 'open'").get(channelId) as TicketRow | undefined;
const ticketById = (id: number) => db().prepare("SELECT * FROM tickets WHERE id = ?").get(id) as TicketRow | undefined;

/** Nom de salon d'un ticket : emoji de priorite + numero + pseudo nettoye. */
export function ticketChannelName(number: number, username: string, priority: Priority): string {
  const clean = username.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "").slice(0, 20) || "membre";
  return `${PRIORITY_EMOJI[priority]}-ticket-${String(number).padStart(4, "0")}-${clean}`;
}

function staffRoles(cfg: TicketsConfig, category: TicketCategory | undefined): string[] {
  return [...new Set([...cfg.staffRoles, ...(category?.staffRoles ?? [])])];
}

function isStaff(member: GuildMember, cfg: TicketsConfig, category?: TicketCategory): boolean {
  if (isBotOwner(member.id) || member.permissions.has(PermissionFlagsBits.ManageChannels)) return true;
  return staffRoles(cfg, category).some((r) => member.roles.cache.has(r));
}

function controls(ctx: Pick<CommandContext, "t">) {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("tk:claim").setLabel(ctx.t("tickets.claim")).setEmoji("🙋").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId("tk:close").setLabel(ctx.t("tickets.close")).setEmoji("🔒").setStyle(ButtonStyle.Danger),
    ),
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("tk:prio")
        .setPlaceholder(ctx.t("tickets.priority.placeholder"))
        .addOptions((["low", "medium", "high", "urgent"] as Priority[]).map((p) => ({ label: ctx.t(`tickets.priority.${p}`), value: p, emoji: PRIORITY_EMOJI[p] }))),
    ),
  ];
}

async function sendTicketLog(guild: Guild, card: ReturnType<typeof logCard>, files: AttachmentBuilder[] = []): Promise<void> {
  const id = cfgOf(guild.id).logChannelId;
  const channel = id ? guild.channels.cache.get(id) : null;
  if (!channel?.isTextBased()) return;
  await channel.send({ components: [card], files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }).catch(() => null);
}

async function createTicket(member: GuildMember, category: TicketCategory, answers: { question: string; answer: string }[]): Promise<TextChannel | string> {
  const guild = member.guild;
  const cfg = cfgOf(guild.id);
  const ctx = contextFor(guild.id);
  const open = (db().prepare("SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND owner_id = ? AND status = 'open'").get(guild.id, member.id) as { n: number }).n;
  if (cfg.maxOpenPerUser > 0 && open >= cfg.maxOpenPerUser) return ctx.t("tickets.error.max", { count: open });

  const number = (db().prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM tickets WHERE guild_id = ?").get(guild.id) as { n: number }).n;
  const staff = staffRoles(cfg, category).filter((r) => guild.roles.cache.has(r));
  const allowMember = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks];
  const parent = category.parentId && guild.channels.cache.get(category.parentId)?.type === ChannelType.GuildCategory ? category.parentId : null;
  const channel = await guild.channels.create({
    name: ticketChannelName(number, member.user.username, "medium"),
    type: ChannelType.GuildText,
    parent,
    topic: `Ticket #${number} · ${category.name} · ${member.user.username} (${member.id})`,
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel], type: OverwriteType.Role },
      { id: member.id, allow: allowMember, type: OverwriteType.Member },
      { id: guild.client.user.id, allow: [...allowMember, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages], type: OverwriteType.Member },
      ...staff.map((id) => ({ id, allow: [...allowMember, PermissionFlagsBits.ManageMessages], type: OverwriteType.Role })),
    ],
    reason: `Ticket #${number}`,
  });
  db()
    .prepare("INSERT INTO tickets (guild_id, number, channel_id, owner_id, category, answers, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(guild.id, number, channel.id, member.id, category.id, JSON.stringify(answers), Date.now());

  const e = embed()
    .setTitle(`${category.emoji} ${category.name} · #${number}`)
    .setDescription(category.welcome ? category.welcome.replace(/\{user\}/g, `<@${member.id}>`) : ctx.t("tickets.welcome", { user: `<@${member.id}>` }));
  for (const a of answers) e.addFields({ name: a.question.slice(0, 256), value: a.answer.slice(0, 1024) || "—" });
  await channel.send({
    content: [`<@${member.id}>`, ...staff.map((r) => `<@&${r}>`)].join(" "),
    embeds: [e],
    components: controls(ctx),
    allowedMentions: { users: [member.id], roles: staff },
  });
  await sendTicketLog(
    guild,
    logCard({ target: targetOf(member.user), color: COLORS.success, headline: ctx.t("tickets.log.opened", { number, category: category.name }), lines: [`<#${channel.id}>`], footer: [] }),
  );
  return channel;
}

/** Recupere jusqu'a 2000 messages, du plus ancien au plus recent. */
async function fetchAll(channel: GuildTextBasedChannel): Promise<Message[]> {
  const all: Message[] = [];
  let before: string | undefined;
  while (all.length < 2000) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || batch.size === 0) break;
    all.push(...batch.values());
    before = batch.last()!.id;
    if (batch.size < 100) break;
  }
  return all.reverse();
}

async function closeTicket(ticket: TicketRow, guild: Guild, closedBy: GuildMember): Promise<void> {
  const ctx = contextFor(guild.id);
  const cfg = cfgOf(guild.id);
  const category = cfg.categories.find((c) => c.id === ticket.category);
  const channel = ticket.channel_id ? guild.channels.cache.get(ticket.channel_id) : null;
  const messages = channel?.isTextBased() ? await fetchAll(channel) : [];
  const owner = await guild.client.users.fetch(ticket.owner_id).catch(() => null);

  const lookup: MentionLookup = {
    user: (id) => guild.members.cache.get(id)?.displayName ?? guild.client.users.cache.get(id)?.username,
    role: (id) => guild.roles.cache.get(id)?.name,
    channel: (id) => guild.channels.cache.get(id)?.name,
  };
  const readable = (text: string | null) => (text ? resolveMentions(text, lookup) : text);
  const transcriptMessages: TranscriptMessage[] = messages.map((m) => ({
    authorName: m.member?.displayName ?? m.author.username,
    authorAvatar: m.author.displayAvatarURL({ size: 64 }),
    bot: m.author.bot,
    createdAt: m.createdTimestamp,
    content: readable(m.content) ?? "",
    attachments: m.attachments.map((a) => ({ name: a.name, url: a.url })),
    embeds: m.embeds.map((e) => ({ title: readable(e.title), description: readable(e.description) })),
  }));
  const html = renderTranscript(
    {
      guildName: guild.name,
      ticketNumber: ticket.number,
      category: category?.name ?? ticket.category,
      ownerName: owner?.username ?? ticket.owner_id,
      openedAt: ticket.created_at,
      closedAt: Date.now(),
      closedBy: closedBy.user.username,
      answers: JSON.parse(ticket.answers),
    },
    transcriptMessages,
  );
  const transcriptId = crypto.randomBytes(12).toString("hex");
  db().prepare("INSERT INTO transcripts (id, guild_id, ticket_id, html, created_at) VALUES (?, ?, ?, ?, ?)").run(transcriptId, guild.id, ticket.id, html, Date.now());
  db().prepare("UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ?, transcript_id = ? WHERE id = ?").run(Date.now(), closedBy.id, transcriptId, ticket.id);
  const url = `${config.web.panelUrl}/transcripts/${transcriptId}`;

  await sendTicketLog(
    guild,
    logCard({
      ...(owner ? { target: targetOf(owner) } : { title: `Ticket #${ticket.number}` }),
      color: COLORS.danger,
      headline: ctx.t("tickets.log.closed", { number: ticket.number, category: category?.name ?? ticket.category }),
      lines: [`📄 [${ctx.t("tickets.transcript")}](${url}) · ${transcriptMessages.length} message(s)`],
      footer: [`${ctx.t("logs.by")} : <@${closedBy.id}>`],
    }),
  );

  if (owner && (cfg.dmTranscript || cfg.rating)) {
    const rows = [];
    const linkRow = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(ctx.t("tickets.transcript")).setEmoji("📄"));
    if (cfg.dmTranscript) rows.push(linkRow);
    if (cfg.rating) {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          [1, 2, 3, 4, 5].map((n) => new ButtonBuilder().setCustomId(`tkr:${ticket.id}:${n}`).setLabel("⭐".repeat(n)).setStyle(ButtonStyle.Secondary)),
        ),
      );
    }
    const text = `${ctx.t("tickets.dm.closed", { number: ticket.number, server: guild.name })}${cfg.rating ? `\n${ctx.t("tickets.dm.rate")}` : ""}`;
    await owner.send({ embeds: [embed().setDescription(text)], components: rows }).catch(() => null);
  }

  if (channel?.isTextBased()) {
    await channel.send({ embeds: [embed(COLORS.danger).setDescription(ctx.t("tickets.closing", { user: `<@${closedBy.id}>` }))] }).catch(() => null);
    setTimeout(() => void channel.delete(`Ticket #${ticket.number} fermé`).catch((e) => logger.warn("Suppression du ticket :", e.message)), 5000);
  }
}

async function setPriority(ticket: TicketRow, channel: TextChannel, priority: Priority, ctx: CommandContext): Promise<string> {
  db().prepare("UPDATE tickets SET priority = ? WHERE id = ?").run(priority, ticket.id);
  const owner = await channel.guild.client.users.fetch(ticket.owner_id).catch(() => null);
  // Renommage limite par Discord (2 par 10 min) : on ne bloque pas si la limite est atteinte.
  void channel.setName(ticketChannelName(ticket.number, owner?.username ?? "membre", priority)).catch(() => null);
  return ctx.t("tickets.priority.set", { priority: `${PRIORITY_EMOJI[priority]} ${ctx.t(`tickets.priority.${priority}`)}` });
}

export function ticketPanel(cfg: TicketsConfig, ctx: CommandContext) {
  const e = embed().setTitle(cfg.panelTitle).setDescription(cfg.panelDescription);
  const cats = cfg.categories.slice(0, 25);
  if (cats.length <= 5) {
    return {
      embeds: [e],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          cats.map((c) => {
            const b = new ButtonBuilder().setCustomId(`tk:open:${c.id}`).setLabel(c.name.slice(0, 80)).setStyle(ButtonStyle.Secondary);
            if (c.emoji) b.setEmoji(c.emoji);
            return b;
          }),
        ),
      ],
    };
  }
  return {
    embeds: [e],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId("tk:pick")
          .setPlaceholder(ctx.t("tickets.select"))
          .addOptions(cats.map((c) => ({ label: c.name.slice(0, 100), value: c.id, description: c.description?.slice(0, 100) || undefined, emoji: c.emoji || undefined }))),
      ),
    ],
  };
}

const ticketCommand: Command = {
  module: "tickets",
  data: new SlashCommandBuilder()
    .setName("ticket")
    .setDescription("Gestion des tickets")
    .addSubcommand((s) => s.setName("panneau").setDescription("Publier le panneau de tickets (staff)"))
    .addSubcommand((s) =>
      s
        .setName("ajouter")
        .setDescription("Ajouter un membre au ticket")
        .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("retirer")
        .setDescription("Retirer un membre du ticket")
        .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("deplacer")
        .setDescription("Déplacer le ticket vers une autre catégorie")
        .addStringOption((o) => o.setName("categorie").setDescription("Nom ou identifiant de la catégorie").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("priorite")
        .setDescription("Changer la priorité")
        .addStringOption((o) =>
          o
            .setName("niveau")
            .setDescription("Priorité")
            .setRequired(true)
            .addChoices({ name: "Basse", value: "low" }, { name: "Moyenne", value: "medium" }, { name: "Haute", value: "high" }, { name: "Urgente", value: "urgent" }),
        ),
    )
    .addSubcommand((s) => s.setName("fermer").setDescription("Fermer le ticket")),
  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand();
    const cfg = cfgOf(interaction.guildId);
    const ephemeral = { flags: MessageFlags.Ephemeral } as const;

    if (sub === "panneau") {
      if (!isBotOwner(interaction.user.id) && !interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.staff"))], ...ephemeral });
      const channel = interaction.channel;
      if (!channel || !("send" in channel)) return;
      await channel.send(ticketPanel(cfg, ctx));
      return interaction.reply({ embeds: [successEmbed(ctx.t("tickets.panel.sent"))], ...ephemeral });
    }

    const ticket = ticketByChannel(interaction.channelId);
    if (!ticket || interaction.channel?.type !== ChannelType.GuildText) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.notTicket"))], ...ephemeral });
    const channel = interaction.channel as TextChannel;
    const category = cfg.categories.find((c) => c.id === ticket.category);
    const staff = isStaff(interaction.member, cfg, category);

    if (sub === "fermer") {
      if (!staff && interaction.user.id !== ticket.owner_id) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.staff"))], ...ephemeral });
      await interaction.reply({ embeds: [embed().setDescription("⏳")] });
      return closeTicket(ticket, interaction.guild, interaction.member);
    }
    if (!staff) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.staff"))], ...ephemeral });

    if (sub === "ajouter" || sub === "retirer") {
      const user = interaction.options.getUser("membre", true);
      if (sub === "ajouter") await channel.permissionOverwrites.edit(user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
      else await channel.permissionOverwrites.delete(user.id);
      return interaction.reply({ embeds: [successEmbed(ctx.t(sub === "ajouter" ? "tickets.added" : "tickets.removed", { user: `<@${user.id}>` }))] });
    }
    if (sub === "priorite") {
      return interaction.reply({ embeds: [successEmbed(await setPriority(ticket, channel, interaction.options.getString("niveau", true) as Priority, ctx))] });
    }
    // deplacer
    const query = interaction.options.getString("categorie", true).toLowerCase();
    const target = cfg.categories.find((c) => c.id === query || c.name.toLowerCase() === query);
    if (!target) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.category"))], ...ephemeral });
    db().prepare("UPDATE tickets SET category = ? WHERE id = ?").run(target.id, ticket.id);
    if (target.parentId && interaction.guild.channels.cache.get(target.parentId)?.type === ChannelType.GuildCategory) await channel.setParent(target.parentId, { lockPermissions: false });
    for (const role of target.staffRoles) await channel.permissionOverwrites.edit(role, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }).catch(() => null);
    return interaction.reply({ embeds: [successEmbed(ctx.t("tickets.moved", { category: target.name }))] });
  },
};

async function openFlow(interaction: Parameters<ComponentHandler["handle"]>[0], ctx: CommandContext, categoryId: string) {
  const cfg = cfgOf(interaction.guildId);
  const category = cfg.categories.find((c) => c.id === categoryId);
  if (!category) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.category"))], flags: MessageFlags.Ephemeral });
  const questions = category.questions.filter(Boolean).slice(0, 5);
  if (questions.length && !interaction.isModalSubmit()) {
    const modal = new ModalBuilder().setCustomId(`tk:form:${category.id}`).setTitle(`${category.name}`.slice(0, 45));
    questions.forEach((q, i) =>
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder().setCustomId(`q${i}`).setLabel(q.slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000),
        ),
      ),
    );
    return interaction.showModal(modal);
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const answers = interaction.isModalSubmit() ? questions.map((q, i) => ({ question: q, answer: interaction.fields.getTextInputValue(`q${i}`) })) : [];
  const result = await createTicket(interaction.member, category, answers);
  if (typeof result === "string") return interaction.editReply({ embeds: [errorEmbed(result)] });
  return interaction.editReply({ embeds: [successEmbed(ctx.t("tickets.created", { channel: `<#${result.id}>` }))] });
}

const component: ComponentHandler = {
  prefix: "tk",
  module: "tickets",
  async handle(interaction, ctx, [action, arg]) {
    if (action === "open" && interaction.isButton()) return openFlow(interaction, ctx, arg);
    if (action === "pick" && interaction.isStringSelectMenu()) return openFlow(interaction, ctx, interaction.values[0]);
    if (action === "form" && interaction.isModalSubmit()) return openFlow(interaction, ctx, arg);

    const ticket = ticketByChannel(interaction.channelId!);
    if (!ticket) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.notTicket"))], flags: MessageFlags.Ephemeral });
    const cfg = cfgOf(interaction.guildId);
    const category = cfg.categories.find((c) => c.id === ticket.category);
    const staff = isStaff(interaction.member, cfg, category);

    if (action === "close") {
      if (!staff && interaction.user.id !== ticket.owner_id) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.staff"))], flags: MessageFlags.Ephemeral });
      await interaction.deferUpdate();
      return closeTicket(ticket, interaction.guild, interaction.member);
    }
    if (!staff) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.staff"))], flags: MessageFlags.Ephemeral });
    if (action === "claim") {
      if (ticket.claimed_by) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.alreadyClaimed", { user: `<@${ticket.claimed_by}>` }))], flags: MessageFlags.Ephemeral });
      db().prepare("UPDATE tickets SET claimed_by = ? WHERE id = ?").run(interaction.user.id, ticket.id);
      return interaction.reply({ embeds: [successEmbed(ctx.t("tickets.claimed", { user: `<@${interaction.user.id}>` }))] });
    }
    if (action === "prio" && interaction.isStringSelectMenu()) {
      return interaction.reply({ embeds: [successEmbed(await setPriority(ticket, interaction.channel as TextChannel, interaction.values[0] as Priority, ctx))] });
    }
  },
};

/** Note de satisfaction envoyee en MP : fonctionne hors serveur (allowDM). */
const ratingComponent: ComponentHandler = {
  prefix: "tkr",
  module: "tickets",
  allowDM: true,
  async handle(interaction, _ctx, [rawId, rawStars]) {
    if (!interaction.isButton()) return;
    const ticket = ticketById(Number(rawId));
    if (!ticket || ticket.owner_id !== interaction.user.id) return;
    const ctx = contextFor(ticket.guild_id);
    if (ticket.rating) return interaction.reply({ embeds: [errorEmbed(ctx.t("tickets.error.alreadyRated"))] });
    const stars = Math.min(5, Math.max(1, Number(rawStars)));
    db().prepare("UPDATE tickets SET rating = ? WHERE id = ?").run(stars, ticket.id);
    // On retire seulement la ligne d'etoiles : le bouton lien du transcript reste dans le MP.
    const kept = interaction.message.components
      .filter((row) => !("components" in row) || !row.components.some((c) => "customId" in c && c.customId?.startsWith("tkr:")))
      .map((row) => row.toJSON());
    await interaction.update({ components: kept as never }).catch(() => null);
    await interaction.followUp({ embeds: [successEmbed(ctx.t("tickets.rated", { stars: "⭐".repeat(stars) }))] }).catch(() => null);
    const guild = interaction.client.guilds.cache.get(ticket.guild_id);
    if (guild) {
      await sendTicketLog(
        guild,
        logCard({ target: targetOf(interaction.user), color: COLORS.warning, headline: ctx.t("tickets.log.rated", { number: ticket.number, stars: "⭐".repeat(stars) }), footer: [] }),
      );
    }
  },
};

export function getTranscript(id: string): string | null {
  if (!/^[a-f0-9]{24}$/.test(id)) return null;
  const row = db().prepare("SELECT html FROM transcripts WHERE id = ?").get(id) as { html: string } | undefined;
  return row?.html ?? null;
}

export const ticketsModule: BotModule = {
  id: "tickets",
  name: "Tickets",
  description: "Panneau multi-catégories, formulaires, claim, priorités, transcripts web et note de satisfaction.",
  toggleable: true,
  commands: [ticketCommand],
  components: [component, ratingComponent],
  events: [],
  settings: {
    title: "Tickets",
    description: "Publie le panneau avec <code>+ticket panneau</code>. Dans un ticket : <code>+ticket ajouter</code>, <code>retirer</code>, <code>deplacer</code>, <code>priorite</code>, <code>fermer</code>.",
    fields: [
      { key: "panelTitle", type: "text", label: "Titre du panneau" },
      { key: "panelDescription", type: "textarea", label: "Texte du panneau" },
      { key: "logChannelId", type: "channel", label: "Salon des logs de tickets (ouverture, fermeture + transcript, notes)" },
      { key: "staffRoles", type: "roles", label: "Rôles staff (toutes catégories)" },
      { key: "maxOpenPerUser", type: "number", label: "Tickets ouverts max par membre (0 = illimité)", min: 0, max: 20 },
      { key: "dmTranscript", type: "bool", label: "Envoyer le transcript en MP à la fermeture" },
      { key: "rating", type: "bool", label: "Demander une note de 1 à 5 étoiles après fermeture" },
      {
        key: "categories",
        type: "list",
        label: "Catégories (5 max en boutons, au-delà menu déroulant)",
        max: 25,
        fields: [
          { key: "name", type: "text", label: "Nom" },
          { key: "id", type: "id" },
          { key: "emoji", type: "text", label: "Emoji" },
          { key: "description", type: "text", label: "Description courte" },
          { key: "parentId", type: "category", label: "Catégorie Discord où créer les tickets" },
          { key: "staffRoles", type: "roles", label: "Rôles staff de cette catégorie" },
          { key: "questions", type: "strings", label: "Questions du formulaire (une par ligne, 5 max)", max: 5 },
          { key: "welcome", type: "textarea", label: "Message d'accueil ({user} = membre)" },
        ],
      },
    ],
  },
};
