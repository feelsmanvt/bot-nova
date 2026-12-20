import { db } from "../../db";
import { recordSeasonScore } from "../economy/seasons";
import { getWallet } from "../economy/service";
import { activeBuff, applyBuff } from "../economy/catalog";

export interface LevelFormula {
  a: number;
  b: number;
  c: number;
}

/** XP necessaire pour passer du niveau `level` au suivant : a*niveau^2 + b*niveau + c. */
export function xpForNext(level: number, f: LevelFormula): number {
  return Math.max(1, Math.round(f.a * level * level + f.b * level + f.c));
}

/** Niveau atteint et XP restante dans ce niveau, a partir de l'XP totale. */
export function levelFromXp(totalXp: number, f: LevelFormula): { level: number; current: number; needed: number } {
  let level = 0;
  let remaining = totalXp;
  while (level < 1000 && remaining >= xpForNext(level, f)) {
    remaining -= xpForNext(level, f);
    level++;
  }
  return { level, current: remaining, needed: xpForNext(level, f) };
}

/** XP totale pour atteindre un niveau. */
export function totalXpForLevel(level: number, f: LevelFormula): number {
  let total = 0;
  for (let l = 0; l < level; l++) total += xpForNext(l, f);
  return total;
}

export interface LevelRow {
  userId: string;
  xp: number;
  level: number;
  prestige: number;
  messages: number;
  voiceMinutes: number;
  lastXpAt: number;
}

function toRow(r: Record<string, unknown>): LevelRow {
  return {
    userId: String(r.user_id),
    xp: Number(r.xp),
    level: Number(r.level),
    prestige: Number(r.prestige),
    messages: Number(r.messages),
    voiceMinutes: Number(r.voice_minutes),
    lastXpAt: Number(r.last_xp_at),
  };
}

export function getLevel(guildId: string, userId: string): LevelRow {
  const row = db().prepare("SELECT * FROM levels WHERE guild_id = ? AND user_id = ?").get(guildId, userId) as Record<string, unknown> | undefined;
  return row ? toRow(row) : { userId, xp: 0, level: 0, prestige: 0, messages: 0, voiceMinutes: 0, lastXpAt: 0 };
}

/** Ajoute de l'XP et renvoie l'ancien et le nouveau niveau. */
export function addXp(guildId: string, userId: string, amount: number, f: LevelFormula, extra: { messages?: number; voiceMinutes?: number; at?: number } = {}, applyBuffs = true) {
  const before = getLevel(guildId, userId);
  const buff = amount > 0 && applyBuffs ? activeBuff(getWallet(guildId, userId)) : null;
  const adjustedAmount = amount > 0 ? applyBuff(amount, buff, "xp", "xp_work", "all_gains") : amount;
  const xp = Math.max(0, before.xp + Math.round(adjustedAmount));
  const level = levelFromXp(xp, f).level;
  db()
    .prepare(
      `INSERT INTO levels (guild_id, user_id, xp, level, messages, voice_minutes, last_xp_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET xp = excluded.xp, level = excluded.level,
         messages = levels.messages + ?, voice_minutes = levels.voice_minutes + ?, last_xp_at = CASE WHEN ? > 0 THEN ? ELSE levels.last_xp_at END`,
    )
    .run(guildId, userId, xp, level, extra.messages ?? 0, extra.voiceMinutes ?? 0, extra.at ?? 0, extra.messages ?? 0, extra.voiceMinutes ?? 0, extra.at ?? 0, extra.at ?? 0);
  if (xp > before.xp) recordSeasonScore(guildId, userId, { xp: xp - before.xp }, extra.at ?? Date.now());
  return { before: before.level, after: level, xp };
}

/** Compte un message sans XP (cooldown actif) pour les statistiques et conditions de giveaway. */
export function countMessage(guildId: string, userId: string): void {
  db()
    .prepare("INSERT INTO levels (guild_id, user_id, messages) VALUES (?, ?, 1) ON CONFLICT(guild_id, user_id) DO UPDATE SET messages = levels.messages + 1")
    .run(guildId, userId);
}

export function prestigeReset(guildId: string, userId: string): number {
  db().prepare("UPDATE levels SET xp = 0, level = 0, prestige = prestige + 1 WHERE guild_id = ? AND user_id = ?").run(guildId, userId);
  return getLevel(guildId, userId).prestige;
}

export function leaderboard(guildId: string, limit = 10, offset = 0): LevelRow[] {
  return (db().prepare("SELECT * FROM levels WHERE guild_id = ? AND xp > 0 OR (guild_id = ? AND prestige > 0) ORDER BY prestige DESC, xp DESC LIMIT ? OFFSET ?").all(guildId, guildId, limit, offset) as Record<
    string,
    unknown
  >[]).map(toRow);
}

export function xpLeaderboard(guildId: string, limit = 10): LevelRow[] {
  const safeLimit = Math.max(0, Math.trunc(limit));
  return (db().prepare("SELECT * FROM levels WHERE guild_id = ? AND xp > 0 ORDER BY xp DESC, level DESC LIMIT ?").all(guildId, safeLimit) as Record<string, unknown>[]).map(toRow);
}

export function rankOf(guildId: string, userId: string): number {
  const me = getLevel(guildId, userId);
  const row = db()
    .prepare("SELECT COUNT(*) AS n FROM levels WHERE guild_id = ? AND (prestige > ? OR (prestige = ? AND xp > ?))")
    .get(guildId, me.prestige, me.prestige, me.xp) as { n: number };
  return row.n + 1;
}
