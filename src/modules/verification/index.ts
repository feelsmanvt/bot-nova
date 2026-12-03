import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type GuildMember,
} from "discord.js";
import { config } from "../../config";
import { getGuildConfig, isModuleEnabled } from "../../core/guildConfig";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { getClient } from "../../bot/clientRef";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { contextFor } from "../../bot/context";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command, type CommandContext, type ComponentHandler } from "../../bot/types";
import { logCard, targetOf } from "../logs/card";
import { sendLogCard } from "../logs/send";
import { codeMatches, randomCode, renderCaptcha } from "./captcha";
import { createVerifyToken } from "./token";

export const KICK_TASK = "verification.kick";
const MAX_ATTEMPTS = 3;
const CAPTCHA_TTL = 5 * 60 * 1000;

/** Captchas en cours : `${guildId}:${userId}` -> code attendu. */
const pending = new Map<string, { code: string; expires: number; attempts: number }>();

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
      const code = randomCode();
      pending.set(key, { code, expires: Date.now() + CAPTCHA_TTL, attempts: 0 });
      const file = new AttachmentBuilder(renderCaptcha(code), { name: "captcha.png" });
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("verify:answer").setLabel(ctx.t("verify.captcha.enter")).setStyle(ButtonStyle.Primary));
      return interaction.reply({
        embeds: [embed().setDescription(ctx.t("verify.captcha.prompt")).setImage("attachment://captcha.png")],
        files: [file],
        components: [row],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (step === "answer" && interaction.isButton()) {
      const modal = new ModalBuilder()
        .setCustomId("verify:submit")
        .setTitle(ctx.t("verify.captcha.modalTitle"))
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder().setCustomId("code").setLabel(ctx.t("verify.captcha.label")).setStyle(TextInputStyle.Short).setMinLength(4).setMaxLength(10).setRequired(true),
          ),
        );
      return interaction.showModal(modal);
    }

    if (step === "submit" && interaction.isModalSubmit()) {
      const entry = pending.get(key);
      if (!entry || entry.expires < Date.now()) {
        pending.delete(key);
        return interaction.reply({ embeds: [errorEmbed(ctx.t("verify.captcha.expired"))], flags: MessageFlags.Ephemeral });
      }
      if (!codeMatches(entry.code, interaction.fields.getTextInputValue("code"))) {
        entry.attempts++;
        if (entry.attempts >= MAX_ATTEMPTS) pending.delete(key);
        const left = MAX_ATTEMPTS - entry.attempts;
        return interaction.reply({ embeds: [errorEmbed(left > 0 ? ctx.t("verify.captcha.wrong", { left }) : ctx.t("verify.captcha.tooMany"))], flags: MessageFlags.Ephemeral });
      }
      const result = await grantVerification(interaction.guild, interaction.user.id);
      return interaction.reply({ embeds: [resultMessage(result, ctx.t)], flags: MessageFlags.Ephemeral });
    }
  },
};

export const verificationModule: BotModule = {
  id: "verification",
  toggleable: true,
  commands: [command],
  components: [component],
  events: [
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
