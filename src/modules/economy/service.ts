import { db } from "../../db";
import { activeBuff, applyBuff } from "./catalog";
import { recordSeasonScore } from "./seasons";

export interface Wallet {
  balance: number;
  bankBalance: number;
  lastDaily: number;
  dailyStreak: number;
  lastWork: number;
  lastWeekly: number;
  workCount: number;
  workEarned: number;
  jobId: number;
  prisonUntil: number;
  shieldUntil: number;
  buffType: string | null;
  buffPercent: number;
  buffUntil: number;
  buffUses: number;
}

export function getWallet(guildId: string, userId: string): Wallet {
  const row = db()
    .prepare(
      "SELECT balance, bank_balance, last_daily, daily_streak, last_work, last_weekly, work_count, work_earned, job_id, prison_until, shield_until, buff_type, buff_percent, buff_until, buff_uses FROM economy WHERE guild_id = ? AND user_id = ?",
    )
    .get(guildId, userId) as
    | {
        balance: number;
        bank_balance: number;
        last_daily: number;
        daily_streak: number;
        last_work: number;
        last_weekly: number;
        work_count: number;
        work_earned: number;
        job_id: number;
        prison_until: number;
        shield_until: number;
        buff_type: string | null;
        buff_percent: number;
        buff_until: number;
        buff_uses: number;
      }
    | undefined;
  return {
    balance: row?.balance ?? 0,
    bankBalance: row?.bank_balance ?? 0,
    lastDaily: row?.last_daily ?? 0,
    dailyStreak: row?.daily_streak ?? 0,
    lastWork: row?.last_work ?? 0,
    lastWeekly: row?.last_weekly ?? 0,
    workCount: row?.work_count ?? 0,
    workEarned: row?.work_earned ?? 0,
    jobId: row?.job_id ?? 1,
    prisonUntil: row?.prison_until ?? 0,
    shieldUntil: row?.shield_until ?? 0,
    buffType: row?.buff_type ?? null,
    buffPercent: row?.buff_percent ?? 0,
    buffUntil: row?.buff_until ?? 0,
    buffUses: row?.buff_uses ?? 0,
  };
}

function ensure(guildId: string, userId: string): void {
  db().prepare("INSERT OR IGNORE INTO economy (guild_id, user_id) VALUES (?, ?)").run(guildId, userId);
}

/** Ajoute (ou retire si negatif) des pieces. Retourne le nouveau solde. */
export function addBalance(guildId: string, userId: string, amount: number): number {
  ensure(guildId, userId);
  if (!Number.isFinite(amount)) throw new RangeError("Le montant doit être un nombre fini.");
  db().prepare("UPDATE economy SET balance = MAX(0, balance + ?) WHERE guild_id = ? AND user_id = ?").run(Math.trunc(amount), guildId, userId);
  return getWallet(guildId, userId).balance;
}

export function rewardBalance(guildId: string, userId: string, amount: number, now = Date.now(), ...buffTypes: string[]): number {
  const buffed = applyBuff(Math.max(0, Math.trunc(amount)), activeBuff(getWallet(guildId, userId), now), "all_gains", ...buffTypes);
  addBalance(guildId, userId, buffed);
  recordSeasonScore(guildId, userId, { coins: buffed }, now);
  return buffed;
}

/** Debite seulement si le solde suffit (operation atomique). */
export function trySpend(guildId: string, userId: string, amount: number): boolean {
  if (!Number.isSafeInteger(amount) || amount <= 0) return false;
  ensure(guildId, userId);
  const result = db().prepare("UPDATE economy SET balance = balance - ? WHERE guild_id = ? AND user_id = ? AND balance >= ?").run(amount, guildId, userId, amount);
  return Number(result.changes) > 0;
}

export function deposit(guildId: string, userId: string, amount: number | "all"): number {
  ensure(guildId, userId);
  const wallet = getWallet(guildId, userId);
  const value = amount === "all" ? wallet.balance : Math.trunc(amount);
  if (!Number.isSafeInteger(value) || value <= 0 || value > wallet.balance) return 0;
  const result = db()
    .prepare("UPDATE economy SET balance = balance - ?, bank_balance = bank_balance + ? WHERE guild_id = ? AND user_id = ? AND balance >= ?")
    .run(value, value, guildId, userId, value);
  return Number(result.changes) ? value : 0;
}

export function withdraw(guildId: string, userId: string, amount: number | "all"): number {
  ensure(guildId, userId);
  const wallet = getWallet(guildId, userId);
  const value = amount === "all" ? wallet.bankBalance : Math.trunc(amount);
  if (!Number.isSafeInteger(value) || value <= 0 || value > wallet.bankBalance) return 0;
  const result = db()
    .prepare("UPDATE economy SET bank_balance = bank_balance - ?, balance = balance + ? WHERE guild_id = ? AND user_id = ? AND bank_balance >= ?")
    .run(value, value, guildId, userId, value);
  return Number(result.changes) ? value : 0;
}

export function removeMoney(guildId: string, userId: string, amount: number): boolean {
  if (!Number.isSafeInteger(amount) || amount <= 0) return false;
  ensure(guildId, userId);
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const wallet = getWallet(guildId, userId);
    if (wallet.balance + wallet.bankBalance < amount) {
      database.exec("ROLLBACK");
      return false;
    }
    const fromWallet = Math.min(wallet.balance, amount);
    const fromBank = amount - fromWallet;
    database.prepare("UPDATE economy SET balance = balance - ?, bank_balance = bank_balance - ? WHERE guild_id = ? AND user_id = ?").run(fromWallet, fromBank, guildId, userId);
    database.exec("COMMIT");
    return true;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/** Virement entre membres : tout ou rien. */
export function transfer(guildId: string, from: string, to: string, amount: number): boolean {
  if (!Number.isSafeInteger(amount) || amount <= 0 || from === to) return false;
  const database = db();
  database.exec("BEGIN");
  try {
    if (!trySpend(guildId, from, amount)) {
      database.exec("ROLLBACK");
      return false;
    }
    addBalance(guildId, to, amount);
    database.exec("COMMIT");
    return true;
  } catch (err) {
    database.exec("ROLLBACK");
    throw err;
  }
}

export function setDaily(guildId: string, userId: string, at: number, streak: number): void {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET last_daily = ?, daily_streak = ? WHERE guild_id = ? AND user_id = ?").run(at, streak, guildId, userId);
}

export function setWork(guildId: string, userId: string, at: number): void {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET last_work = ? WHERE guild_id = ? AND user_id = ?").run(at, guildId, userId);
}

export function recordWork(guildId: string, userId: string, at: number, earned: number): void {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET last_work = ?, work_count = work_count + 1, work_earned = work_earned + ? WHERE guild_id = ? AND user_id = ?").run(at, Math.max(0, Math.trunc(earned)), guildId, userId);
  recordSeasonScore(guildId, userId, { work: 1 }, at);
}

export function setWeekly(guildId: string, userId: string, at: number): void {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET last_weekly = ? WHERE guild_id = ? AND user_id = ?").run(at, guildId, userId);
}

export function cooldownUntil(guildId: string, userId: string, action: string, subjectId = ""): number {
  const row = db()
    .prepare("SELECT expires_at FROM economy_cooldowns WHERE guild_id = ? AND user_id = ? AND action = ? AND subject_id = ?")
    .get(guildId, userId, action, subjectId) as { expires_at: number } | undefined;
  return row?.expires_at ?? 0;
}

export function clearCooldown(guildId: string, userId: string, action: string, subjectId = ""): void {
  db().prepare("DELETE FROM economy_cooldowns WHERE guild_id = ? AND user_id = ? AND action = ? AND subject_id = ?").run(guildId, userId, action, subjectId);
}

export function updateJob(guildId: string, userId: string, jobId: number): void {
  if (!Number.isSafeInteger(jobId) || jobId < 1 || jobId > 25) throw new RangeError("Métier invalide.");
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET job_id = ? WHERE guild_id = ? AND user_id = ?").run(jobId, guildId, userId);
}

/** Reserve un cooldown atomiquement ; renvoie l'expiration existante si l'action est encore bloquee. */
export function claimCooldown(guildId: string, userId: string, action: string, durationMs: number, now = Date.now(), subjectId = ""): number | null {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new RangeError("La durée du cooldown doit être positive.");
  const expiresAt = now + durationMs;
  const result = db()
    .prepare(
      `INSERT INTO economy_cooldowns (guild_id, user_id, action, subject_id, expires_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, action, subject_id) DO UPDATE SET expires_at = excluded.expires_at
       WHERE economy_cooldowns.expires_at <= ?`,
    )
    .run(guildId, userId, action, subjectId, expiresAt, now);
  return Number(result.changes) ? null : cooldownUntil(guildId, userId, action, subjectId);
}

export function setPrison(guildId: string, userId: string, until: number): void {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET prison_until = ? WHERE guild_id = ? AND user_id = ?").run(until, guildId, userId);
}

export function setShield(guildId: string, userId: string, until: number): void {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET shield_until = MAX(shield_until, ?) WHERE guild_id = ? AND user_id = ?").run(until, guildId, userId);
}

export function setBuff(guildId: string, userId: string, type: string, percent: number, until: number, uses = 0): void {
  ensure(guildId, userId);
  db()
    .prepare("UPDATE economy SET buff_type = ?, buff_percent = ?, buff_until = ?, buff_uses = ? WHERE guild_id = ? AND user_id = ?")
    .run(type, Math.max(0, Math.trunc(percent)), until, Math.max(0, Math.trunc(uses)), guildId, userId);
}

export function clearBuff(guildId: string, userId: string): void {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET buff_type = NULL, buff_percent = 0, buff_until = 0, buff_uses = 0 WHERE guild_id = ? AND user_id = ?").run(guildId, userId);
}

export function consumeBuffUse(guildId: string, userId: string, applicableTypes: readonly string[], now = Date.now()): void {
  const wallet = getWallet(guildId, userId);
  if (wallet.buffUses <= 0 || wallet.buffUntil <= now || !wallet.buffType || !applicableTypes.includes(wallet.buffType)) return;
  const remaining = wallet.buffUses - 1;
  if (remaining === 0) clearBuff(guildId, userId);
  else db().prepare("UPDATE economy SET buff_uses = ? WHERE guild_id = ? AND user_id = ?").run(remaining, guildId, userId);
}

export function richest(guildId: string, limit = 10): { userId: string; balance: number }[] {
  return (db().prepare("SELECT user_id, balance + bank_balance AS balance FROM economy WHERE guild_id = ? AND balance + bank_balance > 0 ORDER BY balance + bank_balance DESC LIMIT ?").all(guildId, limit) as { user_id: string; balance: number }[]).map(
    (r) => ({ userId: r.user_id, balance: r.balance }),
  );
}

export function workTop(guildId: string, limit = 10): { userId: string; workCount: number; workEarned: number }[] {
  return (db()
    .prepare("SELECT user_id, work_count, work_earned FROM economy WHERE guild_id = ? AND work_count > 0 ORDER BY work_count DESC, work_earned DESC LIMIT ?")
    .all(guildId, limit) as { user_id: string; work_count: number; work_earned: number }[]).map((row) => ({ userId: row.user_id, workCount: row.work_count, workEarned: row.work_earned }));
}

export function resetEconomy(guildId: string): void {
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare("DELETE FROM economy_cooldowns WHERE guild_id = ?").run(guildId);
    database.prepare("DELETE FROM pets WHERE guild_id = ?").run(guildId);
    database.prepare("DELETE FROM companies WHERE guild_id = ?").run(guildId);
    database.prepare("DELETE FROM inventory WHERE guild_id = ?").run(guildId);
    database
      .prepare(
        `UPDATE economy SET balance = 0, bank_balance = 0, last_daily = 0, daily_streak = 0, last_work = 0, last_weekly = 0,
          work_count = 0, work_earned = 0, job_id = 1, prison_until = 0, shield_until = 0,
          buff_type = NULL, buff_percent = 0, buff_until = 0, buff_uses = 0 WHERE guild_id = ?`,
      )
      .run(guildId);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Streak du /daily : continue si le dernier daily date de 24 a 48 h, repart a 1 sinon.
 * Renvoie null si le cooldown de 24 h n'est pas ecoule.
 */
export function nextDailyStreak(lastDaily: number, streak: number, now: number, cooldownMs = 24 * 60 * 60 * 1000): number | null {
  const elapsed = now - lastDaily;
  if (lastDaily && elapsed < cooldownMs) return null;
  return lastDaily && elapsed < 2 * cooldownMs ? streak + 1 : 1;
}

export function getInventory(guildId: string, userId: string): { itemId: string; quantity: number }[] {
  return (db().prepare("SELECT item_id, quantity FROM inventory WHERE guild_id = ? AND user_id = ? AND quantity > 0").all(guildId, userId) as { item_id: string; quantity: number }[]).map((r) => ({
    itemId: r.item_id,
    quantity: r.quantity,
  }));
}

export function addItem(guildId: string, userId: string, itemId: string, quantity = 1): void {
  db()
    .prepare("INSERT INTO inventory (guild_id, user_id, item_id, quantity) VALUES (?, ?, ?, ?) ON CONFLICT(guild_id, user_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity")
    .run(guildId, userId, itemId, quantity);
}
