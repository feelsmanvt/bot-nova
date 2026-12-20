import { db } from "../../db";

export interface ShopPurchase {
  id: number;
  userId: string;
  itemId: string;
  itemName: string;
  price: number;
  currency: string;
  roleId: string | null;
  status: "completed" | "refunded";
  createdAt: number;
  refundedBy: string | null;
  refundedAt: number | null;
}

interface PurchaseRow {
  id: number;
  user_id: string;
  item_id: string;
  item_name: string;
  price: number;
  currency: string;
  role_id: string | null;
  status: "completed" | "refunded";
  created_at: number;
  refunded_by: string | null;
  refunded_at: number | null;
}

const convert = (row: PurchaseRow): ShopPurchase => ({
  id: row.id,
  userId: row.user_id,
  itemId: row.item_id,
  itemName: row.item_name,
  price: row.price,
  currency: row.currency,
  roleId: row.role_id,
  status: row.status,
  createdAt: row.created_at,
  refundedBy: row.refunded_by,
  refundedAt: row.refunded_at,
});

export function listShopPurchases(guildId: string, userId?: string, limit = 100): ShopPurchase[] {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const rows = (userId
    ? db().prepare("SELECT * FROM shop_purchases WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ?").all(guildId, userId, safeLimit)
    : db().prepare("SELECT * FROM shop_purchases WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?").all(guildId, safeLimit)) as unknown as PurchaseRow[];
  return rows.map(convert);
}

export function refundShopPurchase(guildId: string, purchaseId: number, staffId: string, now = Date.now()): ShopPurchase | null {
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const row = database.prepare("SELECT * FROM shop_purchases WHERE guild_id = ? AND id = ? AND status = 'completed'").get(guildId, purchaseId) as PurchaseRow | undefined;
    if (!row) {
      database.exec("COMMIT");
      return null;
    }
    const updated = database.prepare("UPDATE shop_purchases SET status = 'refunded', refunded_by = ?, refunded_at = ? WHERE guild_id = ? AND id = ? AND status = 'completed'")
      .run(staffId, now, guildId, purchaseId);
    if (!Number(updated.changes)) {
      database.exec("COMMIT");
      return null;
    }
    database.prepare("INSERT OR IGNORE INTO economy (guild_id, user_id) VALUES (?, ?)").run(guildId, row.user_id);
    database.prepare("UPDATE economy SET balance = balance + ? WHERE guild_id = ? AND user_id = ?").run(row.price, guildId, row.user_id);
    database.prepare("INSERT INTO staff_actions (guild_id, actor_id, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(guildId, staffId, "shop.refund", row.user_id, `Purchase #${purchaseId}: ${row.item_name} (${row.price} ${row.currency})`, now);
    database.exec("COMMIT");
    return convert({ ...row, status: "refunded", refunded_by: staffId, refunded_at: now });
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
