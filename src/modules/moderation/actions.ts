import type { Guild, GuildMember, User } from "discord.js";
import { formatDuration, MAX_TIMEOUT_MS } from "../../core/duration";
import { getGuildConfig } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { cancelTasks, scheduleTask } from "../../core/scheduler";
import { COLORS, embed } from "../../bot/embeds";
import type { CommandContext } from "../../bot/types";
import { sendLog } from "../logs/send";
import { activeStrikePoints, createCase, escalationFor, type CaseType, type ModCase } from "./service";

export const UNBAN_TASK = "moderation.unban";

const CASE_COLORS: Record<CaseType, number> = {
  warn: COLORS.warning,
  mute: COLORS.warning,
  unmute: COLORS.success,
  kick: COLORS.danger,
  ban: COLORS.danger,
  tempban: COLORS.danger,
  unban: COLORS.success,
  purge: COLORS.info,
};

type Ctx = Pick<CommandContext, "t">;

export function caseEmbed(c: ModCase, user: User | { id: string; tag?: string }, ctx: Ctx) {
  const e = embed(CASE_COLORS[c.type])
    .setTitle(ctx.t("mod.case.title", { number: c.caseNumber, type: ctx.t(`mod.type.${c.type}`) }))
    .addFields(
      { name: ctx.t("mod.case.user"), value: `<@${c.userId}> (${"tag" in user && user.tag ? user.tag : c.userId})`, inline: true },
      { name: ctx.t("mod.case.moderator"), value: `<@${c.moderatorId}>`, inline: true },
      { name: ctx.t("mod.case.reason"), value: c.reason || ctx.t("mod.noReason") },
    );
  if (c.durationMs) e.addFields({ name: ctx.t("mod.case.duration"), value: formatDuration(c.durationMs), inline: true });
  if (c.points) e.addFields({ name: ctx.t("mod.case.points"), value: String(c.points), inline: true });
  return e;
}

async function notifyUser(user: User, guild: Guild, c: ModCase, ctx: Ctx): Promise<void> {
  if (!getGuildConfig(guild.id).moderation.dmOnAction || user.bot) return;
  const e = embed(CASE_COLORS[c.type])
    .setTitle(ctx.t("mod.dm.title", { server: guild.name }))
    .setDescription(ctx.t(`mod.dm.${c.type}`, { server: guild.name }))
    .addFields({ name: ctx.t("mod.case.reason"), value: c.reason || ctx.t("mod.noReason") });
  if (c.durationMs) e.addFields({ name: ctx.t("mod.case.duration"), value: formatDuration(c.durationMs) });
  await user.send({ embeds: [e] }).catch(() => null);
}

async function record(guild: Guild, user: User, ctx: Ctx, input: Parameters<typeof createCase>[0], notify = true): Promise<ModCase> {
  const c = createCase(input);
  if (notify) await notifyUser(user, guild, c, ctx);
  await sendLog(guild, "moderation", caseEmbed(c, user, ctx));
  return c;
}

export async function banUser(guild: Guild, user: User, moderatorId: string, reason: string | null, ctx: Ctx, opts: { durationMs?: number; deleteSeconds?: number } = {}): Promise<ModCase> {
  const type: CaseType = opts.durationMs ? "tempban" : "ban";
  // MP envoye avant le ban : apres, le bot ne partage plus de serveur avec le membre.
  const c = await record(guild, user, ctx, { guildId: guild.id, type, userId: user.id, moderatorId, reason, durationMs: opts.durationMs });
  await guild.members.ban(user, { reason: reason ?? undefined, deleteMessageSeconds: opts.deleteSeconds ?? 0 });
  cancelTasks(UNBAN_TASK, guild.id, (p) => p.userId === user.id);
  if (opts.durationMs) scheduleTask(UNBAN_TASK, guild.id, Date.now() + opts.durationMs, { userId: user.id, caseNumber: c.caseNumber });
  return c;
}

export async function unbanUser(guild: Guild, user: User, moderatorId: string, reason: string | null, ctx: Ctx): Promise<ModCase> {
  await guild.members.unban(user, reason ?? undefined);
  cancelTasks(UNBAN_TASK, guild.id, (p) => p.userId === user.id);
  return record(guild, user, ctx, { guildId: guild.id, type: "unban", userId: user.id, moderatorId, reason }, false);
}

export async function kickMember(member: GuildMember, moderatorId: string, reason: string | null, ctx: Ctx): Promise<ModCase> {
  const c = await record(member.guild, member.user, ctx, { guildId: member.guild.id, type: "kick", userId: member.id, moderatorId, reason });
  await member.kick(reason ?? undefined);
  return c;
}

export async function muteMember(member: GuildMember, durationMs: number, moderatorId: string, reason: string | null, ctx: Ctx): Promise<ModCase> {
  const duration = Math.min(durationMs, MAX_TIMEOUT_MS);
  await member.timeout(duration, reason ?? undefined);
  return record(member.guild, member.user, ctx, { guildId: member.guild.id, type: "mute", userId: member.id, moderatorId, reason, durationMs: duration });
}

export async function unmuteMember(member: GuildMember, moderatorId: string, reason: string | null, ctx: Ctx): Promise<ModCase> {
  await member.timeout(null, reason ?? undefined);
  return record(member.guild, member.user, ctx, { guildId: member.guild.id, type: "unmute", userId: member.id, moderatorId, reason });
}

export interface WarnResult {
  warn: ModCase;
  totalPoints: number;
  escalation: ModCase | null;
}

/** Avertit un membre puis applique automatiquement l'escalade si un palier est franchi. */
export async function warnMember(member: GuildMember, moderatorId: string, reason: string | null, ctx: Ctx, points?: number): Promise<WarnResult> {
  const settings = getGuildConfig(member.guild.id).moderation;
  const before = activeStrikePoints(member.guild.id, member.id, settings.strikeExpiryDays);
  const warn = await record(member.guild, member.user, ctx, {
    guildId: member.guild.id,
    type: "warn",
    userId: member.id,
    moderatorId,
    reason,
    points: points ?? settings.warnPoints,
  });
  const after = before + warn.points;
  const step = escalationFor(settings.escalation, before, after);
  let escalation: ModCase | null = null;
  if (step) {
    const autoReason = ctx.t("mod.escalation.reason", { points: after });
    const botId = member.client.user.id;
    try {
      if (step.action === "mute" && member.moderatable) escalation = await muteMember(member, step.durationMs ?? 60 * 60 * 1000, botId, autoReason, ctx);
      else if (step.action === "kick" && member.kickable) escalation = await kickMember(member, botId, autoReason, ctx);
      else if (step.action === "ban" && member.bannable) escalation = await banUser(member.guild, member.user, botId, autoReason, ctx);
    } catch (err) {
      logger.warn("Escalade automatique impossible :", (err as Error).message);
    }
  }
  return { warn, totalPoints: after, escalation };
}
