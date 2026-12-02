import { db } from "../db";
import { logger } from "./logger";

export interface ScheduledTask<P = Record<string, unknown>> {
  id: number;
  type: string;
  guildId: string;
  payload: P;
  runAt: number;
  attempts: number;
}

type Handler = (task: ScheduledTask<any>) => Promise<void>;

const handlers = new Map<string, Handler>();
const MAX_ATTEMPTS = 5;
let timer: NodeJS.Timeout | null = null;
let running = false;

/**
 * Taches planifiees persistantes en base : elles survivent aux redemarrages du bot
 * (fin de tempban, rappels de bump, messages programmes, fin de giveaway...).
 */
export function registerTaskHandler(type: string, handler: Handler): void {
  handlers.set(type, handler);
}

export function scheduleTask(type: string, guildId: string, runAt: number, payload: Record<string, unknown> = {}): number {
  const result = db()
    .prepare("INSERT INTO scheduled_tasks (type, guild_id, payload, run_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(type, guildId, JSON.stringify(payload), runAt, Date.now());
  return Number(result.lastInsertRowid);
}

/** Supprime les taches d'un type correspondant a un filtre sur le payload (ex: annuler un tempban). */
export function cancelTasks(type: string, guildId: string, match: (payload: Record<string, unknown>) => boolean): number {
  const rows = db().prepare("SELECT id, payload FROM scheduled_tasks WHERE type = ? AND guild_id = ?").all(type, guildId) as {
    id: number;
    payload: string;
  }[];
  let removed = 0;
  for (const row of rows) {
    if (match(JSON.parse(row.payload))) {
      db().prepare("DELETE FROM scheduled_tasks WHERE id = ?").run(row.id);
      removed++;
    }
  }
  return removed;
}

export function dueTasks(now = Date.now()): ScheduledTask[] {
  const rows = db().prepare("SELECT * FROM scheduled_tasks WHERE run_at <= ? ORDER BY run_at LIMIT 50").all(now) as {
    id: number;
    type: string;
    guild_id: string;
    payload: string;
    run_at: number;
    attempts: number;
  }[];
  return rows.map((r) => ({ id: r.id, type: r.type, guildId: r.guild_id, payload: JSON.parse(r.payload), runAt: r.run_at, attempts: r.attempts }));
}

/** Execute les taches echues. Une tache en echec est retentee avec un delai croissant, puis abandonnee. */
export async function runDueTasks(now = Date.now()): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const task of dueTasks(now)) {
      const handler = handlers.get(task.type);
      try {
        if (!handler) throw new Error(`Aucun gestionnaire pour la tache "${task.type}"`);
        await handler(task);
        db().prepare("DELETE FROM scheduled_tasks WHERE id = ?").run(task.id);
      } catch (err) {
        const attempts = task.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
          logger.error(`Tache ${task.type}#${task.id} abandonnee apres ${attempts} essais`, err);
          db().prepare("DELETE FROM scheduled_tasks WHERE id = ?").run(task.id);
        } else {
          const retryAt = now + attempts * 60_000;
          db().prepare("UPDATE scheduled_tasks SET attempts = ?, run_at = ? WHERE id = ?").run(attempts, retryAt, task.id);
        }
      }
    }
  } finally {
    running = false;
  }
}

export function startScheduler(intervalMs = 10_000): void {
  if (timer) return;
  timer = setInterval(() => void runDueTasks(), intervalMs);
  void runDueTasks();
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
