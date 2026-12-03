import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type Guild, type GuildMember } from "discord.js";
import { getGuildConfig, isModuleEnabled } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { RateWindow } from "../../core/rateWindow";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { getClient } from "../../bot/clientRef";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { contextFor } from "../../bot/context";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";
import { logCard } from "../logs/card";
import { sendLogCard } from "../logs/send";
import { getRaidState, lockChannels, raiseVerification, setRaidState, unlockChannels } from "./lockdown";

export const END_RAID_TASK = "antiraid.end";
const joins = new RateWindow<string>();
const DAY = 24 * 60 * 60 * 1000;

async function alert(guild: Guild, text: string, color: number): Promise<void> {
  const cfg = getGuildConfig(guild.id).antiraid;
  const card = logCard({ title: `🛡️ Anti-raid — ${guild.name}`, thumbnailUrl: guild.iconURL({ size: 256 }), color, headline: text, footer: [`<t:${Math.floor(Date.now() / 1000)}:F>`] });
  const channel = cfg.alertChannelId ? guild.channels.cache.get(cfg.alertChannelId) : null;
  if (channel?.isTextBased()) await channel.send({ components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }).catch(() => null);
  else await sendLogCard(guild, "moderation", card);
}

/** Mesures appliquees a un membre arrive pendant un raid. */
async function handleRaidJoiner(member: GuildMember): Promise<void> {
  const cfg = getGuildConfig(member.guild.id).antiraid;
  const { t } = contextFor(member.guild.id);
  if (cfg.kickAccountsYoungerThanDays > 0 && Date.now() - member.user.createdTimestamp < cfg.kickAccountsYoungerThanDays * DAY && member.kickable) {
    await member.kick(t("antiraid.reason.youngAccount")).catch(() => null);
    return;
  }
  if (cfg.mode === "quarantine" && cfg.quarantineRoleId) {
    await member.roles.add(cfg.quarantineRoleId, t("antiraid.reason.quarantine")).catch(() => null);
  }
}

export async function startRaid(guild: Guild, reason: string): Promise<boolean> {
  if (getRaidState(guild.id).active) return false;
  const cfg = getGuildConfig(guild.id).antiraid;
  const { t } = contextFor(guild.id);
  setRaidState(guild.id, { active: true, previousVerificationLevel: null, startedAt: Date.now(), reason });
  const previousLevel = await raiseVerification(guild, reason);
  setRaidState(guild.id, { active: true, previousVerificationLevel: previousLevel, startedAt: Date.now(), reason });
  const locked = cfg.mode === "lockdown" ? await lockChannels(guild, reason) : 0;
  cancelTasks(END_RAID_TASK, guild.id, () => true);
  if (cfg.autoEndMinutes > 0) scheduleTask(END_RAID_TASK, guild.id, Date.now() + cfg.autoEndMinutes * 60_000);
  await alert(
    guild,
    t("antiraid.started", {
      reason,
      mode: t(`antiraid.mode.${cfg.mode}`),
      channels: locked,
      end: cfg.autoEndMinutes > 0 ? t("antiraid.autoEnd", { minutes: cfg.autoEndMinutes }) : t("antiraid.manualEnd"),
    }),
    COLORS.danger,
  );
  logger.warn(`Mode raid active sur ${guild.name} : ${reason}`);
  return true;
}

export async function endRaid(guild: Guild, reason: string): Promise<boolean> {
  const state = getRaidState(guild.id);
  if (!state.active) return false;
  const { t } = contextFor(guild.id);
  const unlocked = await unlockChannels(guild, reason);
  if (state.previousVerificationLevel !== null) await guild.setVerificationLevel(state.previousVerificationLevel, reason).catch(() => null);
  setRaidState(guild.id, { active: false, previousVerificationLevel: null, startedAt: null, reason: null });
  cancelTasks(END_RAID_TASK, guild.id, () => true);
  await alert(guild, t("antiraid.ended", { reason, channels: unlocked }), COLORS.success);
  return true;
}

const lockdown: Command = {
  module: "antiraid",
  data: new SlashCommandBuilder()
    .setName("lockdown")
    .setDescription("Mode raid : verrouiller ou déverrouiller le serveur")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) =>
      s
        .setName("activer")
        .setDescription("Activer le mode raid maintenant")
        .addStringOption((o) => o.setName("raison").setDescription("Raison").setMaxLength(200)),
    )
    .addSubcommand((s) => s.setName("desactiver").setDescription("Terminer le mode raid et tout restaurer"))
    .addSubcommand((s) => s.setName("statut").setDescription("État du mode raid")),
  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand();
    if (sub === "statut") {
      const state = getRaidState(interaction.guildId);
      const text = state.active ? ctx.t("antiraid.status.on", { since: `<t:${Math.floor((state.startedAt ?? 0) / 1000)}:R>`, reason: state.reason ?? "—" }) : ctx.t("antiraid.status.off");
      return interaction.reply({ embeds: [embed(state.active ? COLORS.danger : COLORS.success).setDescription(text)], flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (sub === "activer") {
      const reason = interaction.options.getString("raison") ?? ctx.t("antiraid.reason.manual", { user: interaction.user.tag });
      const ok = await startRaid(interaction.guild, reason);
      return interaction.editReply({ embeds: [ok ? successEmbed(ctx.t("antiraid.done.on")) : errorEmbed(ctx.t("antiraid.error.alreadyOn"))] });
    }
    const ok = await endRaid(interaction.guild, ctx.t("antiraid.reason.manualEnd", { user: interaction.user.tag }));
    return interaction.editReply({ embeds: [ok ? successEmbed(ctx.t("antiraid.done.off")) : errorEmbed(ctx.t("antiraid.error.alreadyOff"))] });
  },
};

export const antiraidModule: BotModule = {
  id: "antiraid",
  toggleable: true,
  commands: [lockdown],
  events: [
    defineEvent({
      event: "guildMemberAdd",
      async run(_c, member) {
        if (!isModuleEnabled(member.guild.id, "antiraid")) return;
        const cfg = getGuildConfig(member.guild.id).antiraid;
        const recent = joins.hit(member.guild.id, member.id, Date.now(), cfg.joinWindowSeconds * 1000);
        if (getRaidState(member.guild.id).active) return handleRaidJoiner(member);
        if (recent.length >= cfg.joinThreshold) {
          const { t } = contextFor(member.guild.id);
          await startRaid(member.guild, t("antiraid.reason.auto", { count: recent.length, seconds: cfg.joinWindowSeconds }));
          joins.reset(member.guild.id);
          // Les membres de la vague qui a declenche l'alerte sont traites aussi.
          for (const id of recent) {
            const joiner = member.guild.members.cache.get(id);
            if (joiner) await handleRaidJoiner(joiner);
          }
        }
      },
    }),
  ],
  setup() {
    registerTaskHandler(END_RAID_TASK, async (task) => {
      const guild = getClient()?.guilds.cache.get(task.guildId);
      if (!guild) throw new Error("Serveur indisponible");
      await endRaid(guild, contextFor(guild.id).t("antiraid.reason.timeout"));
    });
  },
};
