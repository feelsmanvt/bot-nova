import { db } from "../db";

export type EscalationAction = "mute" | "kick" | "ban";

export interface EscalationStep {
  /** Nombre de points de strike atteint qui declenche l'action. */
  threshold: number;
  action: EscalationAction;
  /** Duree (ms) pour un mute ; ignoree pour kick/ban. */
  durationMs?: number;
}

export type LogCategory = "messages" | "members" | "voice" | "moderation" | "server";
export const LOG_CATEGORIES: LogCategory[] = ["messages", "members", "voice", "moderation", "server"];

export interface GuildConfig {
  locale: string;
  modules: Record<string, boolean>;
  moderation: {
    /** Points ajoutes a chaque /warn. */
    warnPoints: number;
    /** Duree de vie d'un strike avant d'etre ignore dans l'escalade (0 = jamais). */
    strikeExpiryDays: number;
    escalation: EscalationStep[];
    /** Envoyer un MP au membre sanctionne. */
    dmOnAction: boolean;
  };
  logs: {
    channels: Record<LogCategory, string | null>;
    ignoredChannels: string[];
  };
}

export const DEFAULT_GUILD_CONFIG: GuildConfig = {
  locale: "fr",
  modules: { moderation: true, logs: true },
  moderation: {
    warnPoints: 1,
    strikeExpiryDays: 30,
    escalation: [
      { threshold: 3, action: "mute", durationMs: 60 * 60 * 1000 },
      { threshold: 5, action: "kick" },
      { threshold: 7, action: "ban" },
    ],
    dmOnAction: true,
  },
  logs: {
    channels: { messages: null, members: null, voice: null, moderation: null, server: null },
    ignoredChannels: [],
  },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Fusion profonde : les objets sont fusionnes, les tableaux et valeurs simples remplaces. */
export function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) return (override === undefined ? base : override) as T;
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    result[key] = isPlainObject(result[key]) && isPlainObject(value) ? deepMerge(result[key], value) : value;
  }
  return result as T;
}

const cache = new Map<string, GuildConfig>();

export function getGuildConfig(guildId: string): GuildConfig {
  const cached = cache.get(guildId);
  if (cached) return cached;
  const row = db().prepare("SELECT data FROM guild_config WHERE guild_id = ?").get(guildId) as { data: string } | undefined;
  let stored: unknown = {};
  try {
    stored = row ? JSON.parse(row.data) : {};
  } catch {
    stored = {};
  }
  const merged = deepMerge(structuredClone(DEFAULT_GUILD_CONFIG), stored);
  cache.set(guildId, merged);
  return merged;
}

/** Applique une mise a jour partielle et la persiste. */
export function updateGuildConfig(guildId: string, patch: unknown): GuildConfig {
  const next = deepMerge(structuredClone(getGuildConfig(guildId)), patch);
  db()
    .prepare(
      "INSERT INTO guild_config (guild_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(guild_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
    )
    .run(guildId, JSON.stringify(next), Date.now());
  cache.set(guildId, next);
  return next;
}

export function isModuleEnabled(guildId: string, module: string): boolean {
  return getGuildConfig(guildId).modules[module] !== false;
}

export function clearConfigCache(): void {
  cache.clear();
}
