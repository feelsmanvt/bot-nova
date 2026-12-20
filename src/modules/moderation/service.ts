import { db } from "../../db";
import type { EscalationStep } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { observeModerationCase } from "../securityAlerts";

export type CaseType = "warn" | "mute" | "unmute" | "kick" | "ban" | "tempban" | "unban" | "purge";

export interface ModCase {
  id: number;
  guildId: string;
  caseNumber: number;
  type: CaseType;
  userId: string;
  moderatorId: string;
  reason: string | null;
  points: number;
  durationMs: number | null;
  expiresAt: number | null;
  active: boolean;
  createdAt: number;
}

interface CaseRow {
  id: number;
  guild_id: string;
  case_number: number;
  type: CaseType;
  user_id: string;
  moderator_id: string;
  reason: string | null;
  points: number;
  duration_ms: number | null;
  expires_at: number | null;
  active: number;
  created_at: number;
}

function toCase(r: CaseRow): ModCase {
  return {
    id: r.id,
    guildId: r.guild_id,
    caseNumber: r.case_number,
    type: r.type,
    userId: r.user_id,
    moderatorId: r.moderator_id,
    reason: r.reason,
    points: r.points,
    durationMs: r.duration_ms,
    expiresAt: r.expires_at,
    active: r.active === 1,
    createdAt: r.created_at,
  };
}

export interface NewCase {
  guildId: string;
  type: CaseType;
  userId: string;
  moderatorId: string;
  reason?: string | null;
  points?: number;
  durationMs?: number | null;
  now?: number;
}

/** Enregistre une sanction avec un numero de dossier incremental par serveur. */
export function createCase(input: NewCase): ModCase {
  const now = input.now ?? Date.now();
  const database = db();
  const next = database.prepare("SELECT COALESCE(MAX(case_number), 0) + 1 AS n FROM mod_cases WHERE guild_id = ?").get(input.guildId) as { n: number };
  const durationMs = input.durationMs ?? null;
  const result = database
    .prepare(
      `INSERT INTO mod_cases (guild_id, case_number, type, user_id, moderator_id, reason, points, duration_ms, expires_at, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(
      input.guildId,
      next.n,
      input.type,
      input.userId,
      input.moderatorId,
      input.reason ?? null,
      input.points ?? 0,
      durationMs,
      durationMs ? now + durationMs : null,
      now,
    );
  const created = getCaseById(Number(result.lastInsertRowid))!;
  void observeModerationCase(created.guildId, created.moderatorId, created.type, now).catch((error) => logger.error("Observation des actions de modération échouée :", error));
  return created;
}

export function getCaseById(id: number): ModCase | null {
  const row = db().prepare("SELECT * FROM mod_cases WHERE id = ?").get(id) as CaseRow | undefined;
  return row ? toCase(row) : null;
}

export function getCase(guildId: string, caseNumber: number): ModCase | null {
  const row = db().prepare("SELECT * FROM mod_cases WHERE guild_id = ? AND case_number = ?").get(guildId, caseNumber) as CaseRow | undefined;
  return row ? toCase(row) : null;
}

export function listCases(guildId: string, userId?: string, limit = 25): ModCase[] {
  const rows = (
    userId
      ? db().prepare("SELECT * FROM mod_cases WHERE guild_id = ? AND user_id = ? ORDER BY case_number DESC LIMIT ?").all(guildId, userId, limit)
      : db().prepare("SELECT * FROM mod_cases WHERE guild_id = ? ORDER BY case_number DESC LIMIT ?").all(guildId, limit)
  ) as unknown as CaseRow[];
  return rows.map(toCase);
}

/** Retire un dossier du calcul des strikes (pardon), sans l'effacer de l'historique. */
export function deactivateCase(guildId: string, caseNumber: number): boolean {
  const result = db().prepare("UPDATE mod_cases SET active = 0 WHERE guild_id = ? AND case_number = ? AND active = 1").run(guildId, caseNumber);
  return Number(result.changes) > 0;
}

/**
 * Avertissement a retirer pour +unwarn : le dossier demande s'il s'agit bien d'un avertissement actif
 * de ce membre, sinon son avertissement actif le plus recent.
 */
export function warnToRemove(cases: ModCase[], userId: string, caseNumber: number | null): ModCase | null {
  const warns = cases.filter((c) => c.type === "warn" && c.userId === userId && c.active);
  if (caseNumber !== null) return warns.find((c) => c.caseNumber === caseNumber) ?? null;
  return warns.sort((a, b) => b.caseNumber - a.caseNumber)[0] ?? null;
}

/** Total des points de strike encore valides pour un membre. */
export function activeStrikePoints(guildId: string, userId: string, expiryDays: number, now = Date.now()): number {
  const since = expiryDays > 0 ? now - expiryDays * 24 * 60 * 60 * 1000 : 0;
  const row = db()
    .prepare("SELECT COALESCE(SUM(points), 0) AS total FROM mod_cases WHERE guild_id = ? AND user_id = ? AND active = 1 AND created_at >= ?")
    .get(guildId, userId, since) as { total: number };
  return row.total;
}

/**
 * Determine l'etape d'escalade franchie en passant de `before` a `after` points.
 * Si plusieurs paliers sont franchis d'un coup, la sanction la plus haute s'applique.
 */
export function escalationFor(steps: EscalationStep[], before: number, after: number): EscalationStep | null {
  const crossed = steps.filter((s) => s.threshold > before && s.threshold <= after);
  if (crossed.length === 0) return null;
  return crossed.reduce((a, b) => (b.threshold > a.threshold ? b : a));
}
