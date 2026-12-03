import { db } from "../../db";

export interface Wallet {
  balance: number;
  lastDaily: number;
  dailyStreak: number;
  lastWork: number;
}

export function getWallet(guildId: string, userId: string): Wallet {
  const row = db().prepare("SELECT balance, last_daily, daily_streak, last_work FROM economy WHERE guild_id = ? AND user_id = ?").get(guildId, userId) as
    | { balance: number; last_daily: number; daily_streak: number; last_work: number }
    | undefined;
  return { balance: row?.balance ?? 0, lastDaily: row?.last_daily ?? 0, dailyStreak: row?.daily_streak ?? 0, lastWork: row?.last_work ?? 0 };
}

function ensure(guildId: string, userId: string): void {
  db().prepare("INSERT OR IGNORE INTO economy (guild_id, user_id) VALUES (?, ?)").run(guildId, userId);
}

/** Ajoute (ou retire si negatif) des pieces. Retourne le nouveau solde. */
export function addBalance(guildId: string, userId: string, amount: number): number {
  ensure(guildId, userId);
  db().prepare("UPDATE economy SET balance = balance + ? WHERE guild_id = ? AND user_id = ?").run(Math.trunc(amount), guildId, userId);
  return getWallet(guildId, userId).balance;
}

/** Debite seulement si le solde suffit (operation atomique). */
export function trySpend(guildId: string, userId: string, amount: number): boolean {
  ensure(guildId, userId);
  const result = db().prepare("UPDATE economy SET balance = balance - ? WHERE guild_id = ? AND user_id = ? AND balance >= ?").run(amount, guildId, userId, amount);
  return Number(result.changes) > 0;
}

/** Virement entre membres : tout ou rien. */
export function transfer(guildId: string, from: string, to: string, amount: number): boolean {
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

export function richest(guildId: string, limit = 10): { userId: string; balance: number }[] {
  return (db().prepare("SELECT user_id, balance FROM economy WHERE guild_id = ? AND balance > 0 ORDER BY balance DESC LIMIT ?").all(guildId, limit) as { user_id: string; balance: number }[]).map(
    (r) => ({ userId: r.user_id, balance: r.balance }),
  );
}

/**
 * Streak du /daily : continue si le dernier daily date de 24 a 48 h, repart a 1 sinon.
 * Renvoie null si le cooldown de 24 h n'est pas ecoule.
 */
export function nextDailyStreak(lastDaily: number, streak: number, now: number): number | null {
  const elapsed = now - lastDaily;
  const day = 24 * 60 * 60 * 1000;
  if (lastDaily && elapsed < day) return null;
  return lastDaily && elapsed < 2 * day ? streak + 1 : 1;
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
