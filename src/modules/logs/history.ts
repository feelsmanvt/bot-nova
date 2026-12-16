import { db } from "../../db";
import type { LogCategory } from "../../core/guildConfig";

export interface WebLogEntry {
  id: number;
  category: LogCategory;
  content: string;
  createdAt: number;
}

interface ComponentJson {
  content?: unknown;
  components?: unknown;
}

function collectText(value: unknown, lines: string[]): void {
  if (Array.isArray(value)) {
    for (const child of value) collectText(child, lines);
    return;
  }
  if (!value || typeof value !== "object") return;
  const component = value as ComponentJson;
  if (typeof component.content === "string" && component.content.trim()) lines.push(component.content);
  if (component.components) collectText(component.components, lines);
}

export function logContent(payload: unknown): string {
  const lines: string[] = [];
  collectText(payload, lines);
  return lines.join("\n\n").slice(0, 20_000);
}

export function saveWebLog(guildId: string, category: LogCategory, content: string, createdAt = Date.now()): void {
  db().prepare("INSERT INTO web_logs (guild_id, category, content, created_at) VALUES (?, ?, ?, ?)").run(guildId, category, content.slice(0, 20_000), createdAt);
}

function logFilter(guildId: string, category?: LogCategory, query?: string): { where: string; values: string[] } {
  const clauses = ["guild_id = ?"];
  const values = [guildId];
  if (category) {
    clauses.push("category = ?");
    values.push(category);
  }
  const search = query?.trim().slice(0, 100);
  if (search) {
    clauses.push("instr(lower(content), lower(?)) > 0");
    values.push(search);
  }
  return { where: clauses.join(" AND "), values };
}

export function countWebLogs(guildId: string, category?: LogCategory, query?: string): number {
  const filter = logFilter(guildId, category, query);
  const row = db().prepare(`SELECT COUNT(*) AS count FROM web_logs WHERE ${filter.where}`).get(...filter.values) as { count: number };
  return row.count;
}

export function listWebLogs(guildId: string, limit: number, offset: number, category?: LogCategory, query?: string): WebLogEntry[] {
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const safeOffset = Math.max(0, Math.trunc(offset));
  const filter = logFilter(guildId, category, query);
  const rows = db()
    .prepare(`SELECT id, category, content, created_at FROM web_logs WHERE ${filter.where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...filter.values, safeLimit, safeOffset) as { id: number; category: LogCategory; content: string; created_at: number }[];
  return rows.map((row) => ({ id: row.id, category: row.category, content: row.content, createdAt: row.created_at }));
}
