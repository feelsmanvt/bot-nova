import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type Message,
} from "discord.js";
import { config } from "../../config";
import { logger } from "../../core/logger";
import { getGuildConfig, isModuleEnabled } from "../../core/guildConfig";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { getClient } from "../../bot/clientRef";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { contextFor } from "../../bot/context";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command, type CommandContext, type ComponentHandler } from "../../bot/types";
import { logCard, targetOf } from "../logs/card";
import { sendLogCard } from "../logs/send";
import { judgeAnswer, renderCaptcha, uniqueCode, type PendingCaptcha } from "./captcha";
import { createVerifyToken } from "./token";
import { banAltsOf } from "./altGuard";

export const KICK_TASK = "verification.kick";
const MAX_ATTEMPTS = 3;
const CAPTCHA_TTL = 5 * 60 * 1000;

/**
 * Captchas en cours : `${guildId}:${userId}` -> code attendu. `reply` envoie un message ephemere au membre
 * (suivi de l'interaction du bouton, valable 15 min) : le resultat reste prive, le salon reste vide.
 */
const pending = new Map<string, PendingCaptcha & { reply: (text: string, ok: boolean) => Promise<unknown> }>();
const NOTICE_MS = 6000;

export function isVerified(member: GuildMember): boolean {
  const roleId = getGuildConfig(member.guild.id).verification.verifiedRoleId;
  return !!roleId && member.roles.cache.has(roleId);
}

/** Donne le role verifie (et retire le role non verifie). Partage avec la page web. */
export async function grantVerification(guild: Guild, userId: string): Promise<"ok" | "already" | "notMember" | "misconfigured"> {
  const cfg = getGuildConfig(guild.id).verification;
  if (!cfg.verifiedRoleId || !guild.roles.cache.has(cfg.verifiedRoleId)) return "misconfigured";
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return "notMember";
  if (member.roles.cache.has(cfg.verifiedRoleId)) return "already";
  const { t } = contextFor(guild.id);
  await member.roles.add(cfg.verifiedRoleId, t("verify.reason"));
  if (cfg.unverifiedRoleId && member.roles.cache.has(cfg.unverifiedRoleId)) await member.roles.remove(cfg.unverifiedRoleId, t("verify.reason")).catch(() => null);
  cancelTasks(KICK_TASK, guild.id, (p) => p.userId === userId);
  pending.delete(`${guild.id}:${userId}`);
  await sendLogCard(guild, "members", logCard({ target: targetOf(member.user), color: COLORS.success, headline: t("verify.log", { user: `<@${userId}>`, mode: t(`verify.mode.${cfg.mode}`) }), footer: [] }));
  return "ok";
}

/** Salons concernes par le blocage : tout sauf les fils (categories, texte, vocal, annonces, forums, scenes). */
function gateable(channel: GuildBasedChannel): channel is Extract<GuildBasedChannel, { permissionOverwrites: unknown }> {
  return !channel.isThread() && "permissionOverwrites" in channel;
}

/**
 * Cache un salon au role « non verifie » (sauf le salon de verification, ou il doit voir et ecrire).
 * Retourne vrai si une permission a ete ajoutee.
 */
export async function gateChannel(channel: GuildBasedChannel, unverifiedRoleId: string, verifyChannelId: string | null): Promise<boolean> {
  if (!gateable(channel) || !channel.manageable) return false;
  const reason = "Vérification : salons cachés aux membres non vérifiés";
  if (channel.id === verifyChannelId) {
    await channel.permissionOverwrites.edit(unverifiedRoleId, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true }, { reason });
    return true;
  }
  const current = channel.permissionOverwrites.cache.get(unverifiedRoleId);
  if (current?.deny.has(PermissionFlagsBits.ViewChannel)) return false;
  await channel.permissionOverwrites.edit(unverifiedRoleId, { ViewChannel: false }, { reason });
  return true;
}

/** Applique le blocage a tous les salons du serveur. Retourne le nombre de salons modifies. */
export async function gateAllChannels(guild: Guild, unverifiedRoleId: string, verifyChannelId: string | null): Promise<number> {
  let changed = 0;
  for (const channel of guild.channels.cache.values()) {
    try {
      if (await gateChannel(channel, unverifiedRoleId, verifyChannelId)) changed++;
    } catch (err) {
      logger.warn(`Blocage de vérification impossible sur #${channel.name} :`, (err as Error).message);
    }
  }
  return changed;
}

function resultMessage(result: Awaited<ReturnType<typeof grantVerification>>, t: (k: string) => string) {
  if (result === "ok") return successEmbed(t("verify.success"));
  if (result === "already") return embed().setDescription(t("verify.already"));
  return errorEmbed(t("verify.misconfigured"));
}

const startButton = (label: string) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("verify:start").setLabel(label).setStyle(ButtonStyle.Secondary).setEmoji("🌙"));

/** Message du panneau de verification (commande /verification panneau et configuration automatique). */
export function verificationPanel(guild: Guild, ctx: CommandContext) {
  return {
    embeds: [
      embed()
        .setTitle(ctx.t("verify.panel.title", { server: guild.name }))
        .setDescription(ctx.t(`verify.panel.${ctx.config.verification.mode}`))
        .setThumbnail(guild.iconURL() ?? guild.client.user.displayAvatarURL()),
    ],
    components: [startButton(ctx.t("verify.button"))],
  };
}

const command: Command = {
  module: "verification",
  data: new SlashCommandBuilder()
    .setName("verification")
    .setDescription("Vérification des nouveaux membres")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) =>
      s
        .setName("panneau")
        .setDescription("Publier le panneau de vérification")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon (par défaut : celui configuré)").addChannelTypes(ChannelType.GuildText)),
    ),
  async execute(interaction, ctx) {
    const cfg = ctx.config.verification;
    if (!cfg.verifiedRoleId) return interaction.reply({ embeds: [errorEmbed(ctx.t("verify.misconfigured"))], flags: MessageFlags.Ephemeral });
    const target = interaction.options.getChannel("salon") ?? (cfg.channelId ? interaction.guild.channels.cache.get(cfg.channelId) : interaction.channel);
    if (!target || !target.isTextBased()) return interaction.reply({ embeds: [errorEmbed(ctx.t("verify.error.channel"))], flags: MessageFlags.Ephemeral });
    await target.send(verificationPanel(interaction.guild, ctx));
    await interaction.reply({ embeds: [successEmbed(ctx.t("verify.panel.sent", { channel: `<#${target.id}>` }))], flags: MessageFlags.Ephemeral });
  },
};

const component: ComponentHandler = {
  prefix: "verify",
  module: "verification",
  async handle(interaction, ctx, [step]) {
    const cfg = ctx.config.verification;
    const key = `${interaction.guildId}:${interaction.user.id}`;

    if (step === "start" && interaction.isButton()) {
      if (isVerified(interaction.member)) return interaction.reply({ embeds: [embed().setDescription(ctx.t("verify.already"))], flags: MessageFlags.Ephemeral });
      if (cfg.mode === "button") {
        const result = await grantVerification(interaction.guild, interaction.user.id);
        return interaction.reply({ embeds: [resultMessage(result, ctx.t)], flags: MessageFlags.Ephemeral });
      }
      if (cfg.mode === "web") {
        const url = `${config.web.panelUrl}/verify/${interaction.guildId}?t=${createVerifyToken(interaction.guildId, interaction.user.id)}`;
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(ctx.t("verify.web.open")));
        return interaction.reply({ embeds: [embed().setDescription(ctx.t("verify.web.prompt"))], components: [row], flags: MessageFlags.Ephemeral });
      }
      // Un code propre a ce membre (jamais identique a un captcha en attente sur le serveur).
      const taken = [...pending.entries()].filter(([k]) => k.startsWith(`${interaction.guildId}:`)).map(([, v]) => v.code);
      const code = uniqueCode(taken);
      pending.set(key, {
        code,
        expires: Date.now() + CAPTCHA_TTL,
        attempts: 0,
        reply: (text, ok) => interaction.followUp({ embeds: [ok ? successEmbed(text) : errorEmbed(text)], flags: MessageFlags.Ephemeral }),
      });
      const file = new AttachmentBuilder(renderCaptcha(code), { name: "captcha.png" });
      const channel = cfg.channelId ? `<#${cfg.channelId}>` : ctx.t("verify.captcha.thisChannel");
      return interaction.reply({
        embeds: [embed().setDescription(ctx.t("verify.captcha.prompt", { channel })).setImage("attachment://captcha.png")],
        files: [file],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

/** Rappel public bref, supprime apres quelques secondes (le salon de verification reste propre). */
async function briefNotice(message: Message<true>, text: string): Promise<void> {
  const notice = await message.channel.send({ content: text, allowedMentions: { users: [message.author.id] } }).catch(() => null);
  if (notice) setTimeout(() => void notice.delete().catch(() => null), NOTICE_MS);
}

/** Code ecrit dans le salon de verification : le message est supprime, la reponse arrive en prive. */
async function onChatAnswer(message: Message<true>): Promise<void> {
  const cfg = getGuildConfig(message.guildId).verification;
  if (cfg.mode !== "captcha" || message.channelId !== cfg.channelId || !isModuleEnabled(message.guildId, "verification")) return;
  const key = `${message.guildId}:${message.author.id}`;
  const entry = pending.get(key);
  // Sans captcha en cours, le staff peut ecrire normalement dans le salon.
  if (!entry && message.member?.permissions.has(PermissionFlagsBits.ManageMessages)) return;
  await message.delete().catch(() => null);
  const { t } = contextFor(message.guildId);
  const { verdict, left } = judgeAnswer(entry, message.content, MAX_ATTEMPTS);
  if (verdict === "none") return briefNotice(message, t("verify.captcha.first", { user: `<@${message.author.id}>` }));
  if (verdict !== "ok" && verdict !== "wrong") pending.delete(key);
  if (verdict === "expired") return void (await entry!.reply(t("verify.captcha.expired"), false).catch(() => null));
  if (verdict === "wrong") return void (await entry!.reply(t("verify.captcha.wrong", { left }), false).catch(() => null));
  if (verdict === "tooMany") return void (await entry!.reply(t("verify.captcha.tooMany"), false).catch(() => null));
  const result = await grantVerification(message.guild, message.author.id);
  const text = result === "ok" ? t("verify.success") : result === "already" ? t("verify.already") : t("verify.misconfigured");
  await entry!.reply(text, result === "ok" || result === "already").catch(() => briefNotice(message, `<@${message.author.id}> ${text}`));
}

export const verificationModule: BotModule = {
  id: "verification",
  toggleable: true,
  commands: [command],
  components: [component],
  events: [
    defineEvent({
      event: "messageCreate",
      async run(_c, message) {
        if (!message.inGuild() || message.author.bot) return;
        await onChatAnswer(message);
      },
    }),
    defineEvent({
      // Ban definitif : les doubles comptes (meme IP a la verification web) presents sont bannis aussi.
      event: "guildBanAdd",
      run: (_c, ban) => banAltsOf(ban.guild, ban.user, ban.reason ?? null).catch((err) => logger.warn("Anti double compte :", (err as Error).message)),
    }),
    defineEvent({
      event: "channelCreate",
      async run(_c, channel) {
        // Un salon cree apres coup doit aussi rester cache aux membres non verifies.
        if (!isModuleEnabled(channel.guild.id, "verification")) return;
        const cfg = getGuildConfig(channel.guild.id).verification;
        if (!cfg.unverifiedRoleId || !channel.guild.roles.cache.has(cfg.unverifiedRoleId)) return;
        await gateChannel(channel, cfg.unverifiedRoleId, cfg.channelId).catch((err) => logger.warn(`Blocage de vérification sur #${channel.name} :`, (err as Error).message));
      },
    }),
    defineEvent({
      event: "guildMemberAdd",
      async run(_c, member) {
        if (member.user.bot || !isModuleEnabled(member.guild.id, "verification")) return;
        const cfg = getGuildConfig(member.guild.id).verification;
        const { t } = contextFor(member.guild.id);
        if (cfg.unverifiedRoleId) await member.roles.add(cfg.unverifiedRoleId, t("verify.reasonUnverified")).catch(() => null);
        if (cfg.kickAfterMinutes > 0) scheduleTask(KICK_TASK, member.guild.id, Date.now() + cfg.kickAfterMinutes * 60_000, { userId: member.id });
      },
    }),
  ],
  setup() {
    registerTaskHandler(KICK_TASK, async (task) => {
      const guild = getClient()?.guilds.cache.get(task.guildId);
      if (!guild) throw new Error("Serveur indisponible");
      if (!isModuleEnabled(guild.id, "verification")) return;
      const member = await guild.members.fetch(String(task.payload.userId)).catch(() => null);
      if (!member || isVerified(member) || !member.kickable) return;
      const { t } = contextFor(guild.id);
      await member.send({ embeds: [embed(COLORS.warning).setDescription(t("verify.kick.dm", { server: guild.name }))] }).catch(() => null);
      await member.kick(t("verify.kick.reason"));
    });
  },
};
