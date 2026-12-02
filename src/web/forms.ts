import { LOG_CATEGORIES, type EscalationAction, type EscalationStep, type GuildConfig, type LogCategory } from "../core/guildConfig";
import { parseDuration } from "../core/duration";

type Body = Record<string, unknown>;

const SNOWFLAKE = /^\d{17,20}$/;

function int(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return Object.values(value);
  return value === undefined || value === null || value === "" ? [] : [value];
}

/** Interrupteurs de modules : une case cochee = module actif. */
export function parseModules(body: Body, toggleable: string[]): Record<string, boolean> {
  const checked = new Set(asArray(body.modules).map(String));
  return Object.fromEntries(toggleable.map((id) => [id, checked.has(id)]));
}

export function parseModeration(body: Body, current: GuildConfig["moderation"]): GuildConfig["moderation"] {
  const actions: EscalationAction[] = ["mute", "kick", "ban"];
  const escalation: EscalationStep[] = asArray(body.escalation)
    .map((raw) => {
      const step = (raw ?? {}) as Body;
      const threshold = int(step.threshold, 0, 100, 0);
      const action = String(step.action) as EscalationAction;
      if (threshold < 1 || !actions.includes(action)) return null;
      const result: EscalationStep = { threshold, action };
      if (action === "mute") result.durationMs = parseDuration(String(step.duration ?? "")) ?? 60 * 60 * 1000;
      return result;
    })
    .filter((s): s is EscalationStep => s !== null)
    .sort((a, b) => a.threshold - b.threshold)
    .filter((s, i, list) => i === 0 || list[i - 1].threshold !== s.threshold)
    .slice(0, 10);
  return {
    warnPoints: int(body.warnPoints, 0, 20, current.warnPoints),
    strikeExpiryDays: int(body.strikeExpiryDays, 0, 3650, current.strikeExpiryDays),
    dmOnAction: body.dmOnAction === "on",
    escalation,
  };
}

export function parseLogs(body: Body, validChannelIds: Set<string>): GuildConfig["logs"] {
  const channels = {} as Record<LogCategory, string | null>;
  for (const cat of LOG_CATEGORIES) {
    const id = String((body.channels as Body | undefined)?.[cat] ?? "");
    channels[cat] = SNOWFLAKE.test(id) && validChannelIds.has(id) ? id : null;
  }
  const ignoredChannels = asArray(body.ignoredChannels)
    .map(String)
    .filter((id) => SNOWFLAKE.test(id) && validChannelIds.has(id));
  return { channels, ignoredChannels: [...new Set(ignoredChannels)] };
}
