import { db } from "../../db";
import { addBalance, claimCooldown, trySpend } from "./service";

const INVITE_TTL = 24 * 60 * 60 * 1000;
const WORK_COOLDOWN = 3 * 60 * 60 * 1000;

export interface Company {
  id: number;
  guildId: string;
  name: string;
  ceoId: string;
  balance: number;
  level: number;
  xp: number;
  workAt: number;
  memberRole: "ceo" | "employee";
}

interface CompanyRow {
  id: number;
  guild_id: string;
  name: string;
  ceo_id: string;
  balance: number;
  level: number;
  xp: number;
  last_work_at: number;
  member_role: "ceo" | "employee";
}

function companyFromRow(row: CompanyRow): Company {
  return {
    id: row.id,
    guildId: row.guild_id,
    name: row.name,
    ceoId: row.ceo_id,
    balance: row.balance,
    level: row.level,
    xp: row.xp,
    workAt: row.last_work_at,
    memberRole: row.member_role,
  };
}

const SELECT_COMPANY = `SELECT c.id, c.guild_id, c.name, c.ceo_id, c.balance, c.level, c.xp, c.last_work_at, m.role AS member_role
  FROM company_members m JOIN companies c ON c.id = m.company_id`;

export function companyOf(guildId: string, userId: string): Company | null {
  const row = db().prepare(`${SELECT_COMPANY} WHERE m.guild_id = ? AND m.user_id = ?`).get(guildId, userId) as CompanyRow | undefined;
  return row ? companyFromRow(row) : null;
}

export function createCompany(guildId: string, userId: string, name: string, now = Date.now()): "ok" | "member" | "funds" | "name" {
  const cleanName = name.trim().replace(/\s+/g, " ");
  if (!cleanName || cleanName.length > 64) return "name";
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    if (companyOf(guildId, userId)) {
      database.exec("ROLLBACK");
      return "member";
    }
    if (!trySpend(guildId, userId, 5000)) {
      database.exec("ROLLBACK");
      return "funds";
    }
    const key = cleanName.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("fr");
    const inserted = database.prepare("INSERT INTO companies (guild_id, name, name_key, ceo_id, balance, level, xp, created_at) VALUES (?, ?, ?, ?, 0, 1, 0, ?)").run(guildId, cleanName, key, userId, now);
    database.prepare("INSERT INTO company_members (guild_id, user_id, company_id, role, joined_at) VALUES (?, ?, ?, 'ceo', ?)").run(guildId, userId, Number(inserted.lastInsertRowid), now);
    database.exec("COMMIT");
    return "ok";
  } catch (error) {
    database.exec("ROLLBACK");
    if (String(error).includes("UNIQUE constraint failed: companies.guild_id, companies.name_key")) return "name";
    throw error;
  }
}

export function companyMemberCount(companyId: number): number {
  const row = db().prepare("SELECT COUNT(*) AS count FROM company_members WHERE company_id = ? AND role = 'employee'").get(companyId) as { count: number };
  return row.count;
}

export function createCompanyInvite(guildId: string, creatorId: string, targetId: string, now = Date.now()): { id: number; expiresAt: number } | null {
  const company = companyOf(guildId, creatorId);
  if (!company || company.memberRole !== "ceo" || targetId === creatorId || companyOf(guildId, targetId) || companyMemberCount(company.id) >= company.level + 2) return null;
  const expiresAt = now + INVITE_TTL;
  const result = db()
    .prepare("INSERT INTO company_invites (company_id, guild_id, target_user_id, created_by, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(company.id, guildId, targetId, creatorId, expiresAt);
  return { id: Number(result.lastInsertRowid), expiresAt };
}

export function answerCompanyInvite(id: number, guildId: string, userId: string, accept: boolean, now = Date.now()): "accepted" | "declined" | "expired" | "full" | "invalid" | "member" {
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const invite = database
      .prepare("SELECT id, company_id, expires_at, status FROM company_invites WHERE id = ? AND guild_id = ? AND target_user_id = ?")
      .get(id, guildId, userId) as { id: number; company_id: number; expires_at: number; status: string } | undefined;
    if (!invite || invite.status !== "pending") {
      database.exec("ROLLBACK");
      return "invalid";
    }
    if (invite.expires_at <= now) {
      database.prepare("UPDATE company_invites SET status = 'expired' WHERE id = ?").run(id);
      database.exec("COMMIT");
      return "expired";
    }
    if (!accept) {
      database.prepare("UPDATE company_invites SET status = 'declined' WHERE id = ?").run(id);
      database.exec("COMMIT");
      return "declined";
    }
    const company = database.prepare("SELECT level FROM companies WHERE id = ?").get(invite.company_id) as { level: number } | undefined;
    if (!company) {
      database.exec("ROLLBACK");
      return "invalid";
    }
    if (companyOf(guildId, userId)) {
      database.exec("ROLLBACK");
      return "member";
    }
    if (companyMemberCount(invite.company_id) >= company.level + 2) {
      database.exec("ROLLBACK");
      return "full";
    }
    database.prepare("INSERT INTO company_members (guild_id, user_id, company_id, role, joined_at) VALUES (?, ?, ?, 'employee', ?)").run(guildId, userId, invite.company_id, now);
    database.prepare("UPDATE company_invites SET status = 'accepted' WHERE id = ?").run(id);
    database.exec("COMMIT");
    return "accepted";
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function companyWork(guildId: string, userId: string, baseAmount: number, now = Date.now(), cooldownMultiplier = 1): { company: Company | null; earned: number; cooldownUntil: number | null } {
  const company = companyOf(guildId, userId);
  if (!company) return { company: null, earned: 0, cooldownUntil: null };
  const cooldownUntil = claimCooldown(guildId, userId, "company-work", Math.floor(WORK_COOLDOWN * cooldownMultiplier), now);
  if (cooldownUntil) return { company, earned: 0, cooldownUntil };
  const earned = Math.max(0, Math.floor(baseAmount * (1 + (company.level - 1) * 0.15)));
  db().prepare("UPDATE companies SET balance = balance + ?, xp = xp + ?, last_work_at = ? WHERE id = ?").run(earned, earned, now, company.id);
  return { company: companyOf(guildId, userId), earned, cooldownUntil: null };
}

export function upgradeCompany(guildId: string, userId: string): { status: "ok" | "not_ceo" | "max" | "funds"; cost?: number; level?: number } {
  const company = companyOf(guildId, userId);
  if (!company || company.memberRole !== "ceo") return { status: "not_ceo" };
  if (company.level >= 10) return { status: "max" };
  const cost = company.level * 5000;
  const result = db().prepare("UPDATE companies SET balance = balance - ?, level = level + 1 WHERE id = ? AND balance >= ?").run(cost, company.id, cost);
  if (!Number(result.changes)) return { status: "funds" };
  return { status: "ok", cost, level: company.level + 1 };
}

export function payCompanyEmployee(guildId: string, ceoId: string, employeeId: string, amount: number): "ok" | "not_ceo" | "not_employee" | "limit" | "funds" {
  if (!Number.isSafeInteger(amount) || amount <= 0) return "limit";
  const company = companyOf(guildId, ceoId);
  if (!company || company.memberRole !== "ceo") return "not_ceo";
  const employee = companyOf(guildId, employeeId);
  if (!employee || employee.id !== company.id || employee.memberRole !== "employee") return "not_employee";
  const maxPayment = Math.floor(company.balance * 0.1);
  if (amount > maxPayment) return "limit";
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = database.prepare("UPDATE companies SET balance = balance - ? WHERE id = ? AND balance >= ?").run(amount, company.id, amount);
    if (!Number(result.changes)) {
      database.exec("ROLLBACK");
      return "funds";
    }
    addBalance(guildId, employeeId, amount);
    database.exec("COMMIT");
    return "ok";
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function removeCompanyMember(guildId: string, actorId: string, targetId?: string): "ok" | "not_ceo" | "not_employee" | "cannot_leave" {
  if (!targetId) {
    const own = companyOf(guildId, actorId);
    if (!own) return "not_employee";
    if (own.memberRole === "ceo") return "cannot_leave";
    db().prepare("DELETE FROM company_members WHERE guild_id = ? AND user_id = ?").run(guildId, actorId);
    return "ok";
  }
  const own = companyOf(guildId, actorId);
  if (!own || own.memberRole !== "ceo") return "not_ceo";
  const target = companyOf(guildId, targetId);
  if (!target || target.id !== own.id || target.memberRole !== "employee") return "not_employee";
  db().prepare("DELETE FROM company_members WHERE guild_id = ? AND user_id = ?").run(guildId, targetId);
  return "ok";
}

export function companyMembers(companyId: number): { userId: string; role: "ceo" | "employee" }[] {
  return (db().prepare("SELECT user_id, role FROM company_members WHERE company_id = ? ORDER BY role DESC, joined_at").all(companyId) as { user_id: string; role: "ceo" | "employee" }[]).map((row) => ({ userId: row.user_id, role: row.role }));
}

export function companyTop(guildId: string, limit = 10): { id: number; name: string; balance: number; level: number; xp: number }[] {
  return (db()
    .prepare("SELECT id, name, balance, level, xp FROM companies WHERE guild_id = ? ORDER BY balance DESC, level DESC LIMIT ?")
    .all(guildId, limit) as { id: number; name: string; balance: number; level: number; xp: number }[]);
}

export function getCompany(companyId: number, guildId: string): (Company & { memberRole: "ceo" | "employee" }) | null {
  const row = db()
    .prepare("SELECT id, guild_id, name, ceo_id, balance, level, xp, last_work_at, 'ceo' AS member_role FROM companies WHERE id = ? AND guild_id = ?")
    .get(companyId, guildId) as CompanyRow | undefined;
  return row ? companyFromRow(row) : null;
}

export function companyByName(guildId: string, name: string): Company | null {
  const key = name.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("fr");
  const row = db()
    .prepare("SELECT id, guild_id, name, ceo_id, balance, level, xp, last_work_at, 'ceo' AS member_role FROM companies WHERE guild_id = ? AND name_key = ?")
    .get(guildId, key) as CompanyRow | undefined;
  return row ? companyFromRow(row) : null;
}
