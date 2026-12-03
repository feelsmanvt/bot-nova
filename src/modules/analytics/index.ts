import { db } from "../../db";
import { isModuleEnabled } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";

registerStrings({
  fr: { "module.analytics": "Analytique" },
  en: { "module.analytics": "Analytics" },
  es: { "module.analytics": "Analítica" },
});

/** Jour local "AAAA-MM-JJ" et heure 0-23 (heure de Paris). */
export function dayHour(date = new Date()): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

export function recordMessage(guildId: string, channelId: string, date = new Date()): void {
  const { day, hour } = dayHour(date);
  db()
    .prepare("INSERT INTO activity (guild_id, day, hour, channel_id, messages) VALUES (?, ?, ?, ?, 1) ON CONFLICT(guild_id, day, hour, channel_id) DO UPDATE SET messages = messages + 1")
    .run(guildId, day, hour, channelId);
}

export function recordMember(guildId: string, kind: "joins" | "leaves", date = new Date()): void {
  const { day } = dayHour(date);
  db()
    .prepare(`INSERT INTO daily_members (guild_id, day, ${kind}) VALUES (?, ?, 1) ON CONFLICT(guild_id, day) DO UPDATE SET ${kind} = ${kind} + 1`)
    .run(guildId, day);
}

function lastDays(n: number, now = new Date()): string[] {
  const days: string[] = [];
  for (let i = n - 1; i >= 0; i--) days.push(dayHour(new Date(now.getTime() - i * 86_400_000)).day);
  return days;
}

export interface AnalyticsSummary {
  days: string[];
  messagesPerDay: number[];
  joinsPerDay: number[];
  leavesPerDay: number[];
  /** heatmap[jourDeSemaine 0=lundi][heure] = messages */
  heatmap: number[][];
  topChannels: { channelId: string; messages: number }[];
  retention: { joined: number; stayed: number; rate: number };
}

export function summary(guildId: string, nDays = 30, now = new Date()): AnalyticsSummary {
  const days = lastDays(nDays, now);
  const from = days[0];
  const perDay = new Map((db().prepare("SELECT day, SUM(messages) AS n FROM activity WHERE guild_id = ? AND day >= ? GROUP BY day").all(guildId, from) as { day: string; n: number }[]).map((r) => [r.day, Number(r.n)]));
  const members = new Map(
    (db().prepare("SELECT day, joins, leaves FROM daily_members WHERE guild_id = ? AND day >= ?").all(guildId, from) as { day: string; joins: number; leaves: number }[]).map((r) => [r.day, r]),
  );
  const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  for (const r of db().prepare("SELECT day, hour, SUM(messages) AS n FROM activity WHERE guild_id = ? AND day >= ? GROUP BY day, hour").all(guildId, from) as { day: string; hour: number; n: number }[]) {
    const weekday = (new Date(`${r.day}T12:00:00Z`).getUTCDay() + 6) % 7;
    heatmap[weekday][r.hour] += Number(r.n);
  }
  const topChannels = (
    db().prepare("SELECT channel_id, SUM(messages) AS n FROM activity WHERE guild_id = ? AND day >= ? GROUP BY channel_id ORDER BY n DESC LIMIT 10").all(guildId, from) as { channel_id: string; n: number }[]
  ).map((r) => ({ channelId: r.channel_id, messages: Number(r.n) }));
  const since = now.getTime() - nDays * 86_400_000;
  const ret = db()
    .prepare("SELECT COUNT(*) AS joined, COALESCE(SUM(left_at IS NULL), 0) AS stayed FROM invite_joins WHERE guild_id = ? AND joined_at >= ?")
    .get(guildId, since) as { joined: number; stayed: number };
  const joined = Number(ret.joined);
  const stayed = Number(ret.stayed);
  return {
    days,
    messagesPerDay: days.map((d) => perDay.get(d) ?? 0),
    joinsPerDay: days.map((d) => members.get(d)?.joins ?? 0),
    leavesPerDay: days.map((d) => members.get(d)?.leaves ?? 0),
    heatmap,
    topChannels,
    retention: { joined, stayed, rate: joined ? Math.round((stayed / joined) * 100) : 0 },
  };
}

export const analyticsModule: BotModule = {
  id: "analytics",
  name: "Analytique",
  description: "Messages par jour et par salon, carte de chaleur horaire, arrivées/départs et rétention.",
  toggleable: true,
  commands: [],
  events: [
    defineEvent({
      event: "messageCreate",
      run(_c, message) {
        if (message.inGuild() && !message.author.bot && isModuleEnabled(message.guildId, "analytics")) recordMessage(message.guildId, message.channelId);
      },
    }),
    defineEvent({ event: "guildMemberAdd", run: (_c, member) => (isModuleEnabled(member.guild.id, "analytics") ? recordMember(member.guild.id, "joins") : undefined) }),
    defineEvent({ event: "guildMemberRemove", run: (_c, member) => (isModuleEnabled(member.guild.id, "analytics") ? recordMember(member.guild.id, "leaves") : undefined) }),
  ],
};
