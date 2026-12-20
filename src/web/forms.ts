import { filterMode } from "../core/filters";
import crypto from "node:crypto";
import {
  LOG_CATEGORIES,
  type AutomodAction,
  type AutomodCondition,
  type AutomodRule,
  type EscalationAction,
  type EscalationStep,
  type GuildConfig,
  type LogCategory,
  type Punishment,
} from "../core/guildConfig";
import { safeRegex } from "../modules/automod/engine";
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
  const announcementEvents = asArray(body.announcementEvents)
    .map(String)
    .filter((key) => ["name", "description", "slowmode", "type", "category", "visibility", "permissions", "voiceLimit", "nsfw", "threadSettings"].includes(key));
  const rawLocale = String(body.announcementLocale ?? "");
  const announcementLocale = rawLocale === "fr" || rawLocale === "es" ? rawLocale : "en";
  return {
    channels,
    ignoredChannels: [...new Set(ignoredChannels)],
    ignoredChannelsMode: filterMode(body.ignoredChannelsMode),
    announcementEvents: [...new Set(announcementEvents)],
    announcementLocale,
    announcementTemplate: String(body.announcementTemplate ?? "").trim().slice(0, 500),
  };
}

// ---------------------------------------------------------------------------
// Phase 2 : securite
// ---------------------------------------------------------------------------

const PUNISHMENTS: Punishment[] = ["none", "warn", "mute", "kick", "ban"];

function obj(value: unknown): Body {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Body) : {};
}

function checked(value: unknown): boolean {
  return value === "on" || value === "1" || value === "true";
}

function ids(value: unknown, valid?: Set<string>): string[] {
  const list = asArray(value)
    .flatMap((v) => String(v).split(/[\s,]+/))
    .map((v) => v.trim())
    .filter((id) => SNOWFLAKE.test(id) && (!valid || valid.has(id)));
  return [...new Set(list)];
}

function oneId(value: unknown, valid: Set<string>): string | null {
  const id = String(value ?? "");
  return SNOWFLAKE.test(id) && valid.has(id) ? id : null;
}

/** Liste de textes (un par ligne ou separes par des virgules). */
export function textList(value: unknown, max = 200, maxLength = 100): string[] {
  const list = String(value ?? "")
    .split(/[\n,]+/)
    .map((v) => v.trim())
    .filter((v) => v.length > 0 && v.length <= maxLength);
  return [...new Set(list)].slice(0, max);
}

export function parseAction(raw: unknown): AutomodAction {
  const b = obj(raw);
  const punishment = PUNISHMENTS.includes(b.punishment as Punishment) ? (b.punishment as Punishment) : "none";
  return { delete: checked(b.delete), punishment, durationMs: parseDuration(String(b.duration ?? "")) ?? 10 * 60 * 1000 };
}

function parseCondition(raw: unknown, validRoles: Set<string>): AutomodCondition | null {
  const b = obj(raw);
  const value = String(b.value ?? "").trim();
  const n = (min: number, max: number) => int(value, min, max, NaN);
  switch (b.type) {
    case "accountAgeBelow":
    case "memberAgeBelow": {
      const days = n(1, 3650);
      return Number.isNaN(days) ? null : { type: b.type, days };
    }
    case "containsLink":
    case "containsInvite":
    case "hasAttachment":
      return { type: b.type };
    case "regex":
      return safeRegex(value) ? { type: "regex", pattern: value } : null;
    case "containsWord": {
      const words = textList(value, 50);
      return words.length ? { type: "containsWord", words } : null;
    }
    case "mentionsAtLeast": {
      const count = n(1, 100);
      return Number.isNaN(count) ? null : { type: "mentionsAtLeast", count };
    }
    case "lengthAbove": {
      const length = n(1, 4000);
      return Number.isNaN(length) ? null : { type: "lengthAbove", length };
    }
    case "hasRole":
    case "lacksRole":
      return validRoles.has(value) ? { type: b.type, roleId: value } : null;
    default:
      return null;
  }
}

/** Valeur d'une condition telle qu'affichee dans le formulaire. */
export function conditionValue(c: AutomodCondition): string {
  switch (c.type) {
    case "accountAgeBelow":
    case "memberAgeBelow":
      return String(c.days);
    case "regex":
      return c.pattern;
    case "containsWord":
      return c.words.join(", ");
    case "mentionsAtLeast":
      return String(c.count);
    case "lengthAbove":
      return String(c.length);
    case "hasRole":
    case "lacksRole":
      return c.roleId;
    default:
      return "";
  }
}

export function parseRules(raw: unknown, validRoles: Set<string>): AutomodRule[] {
  return asArray(raw)
    .map((r) => {
      const b = obj(r);
      const name = String(b.name ?? "").trim().slice(0, 60);
      const conditions = asArray(b.conditions)
        .map((c) => parseCondition(c, validRoles))
        .filter((c): c is AutomodCondition => c !== null)
        .slice(0, 10);
      if (!name || conditions.length === 0) return null;
      const id = /^[a-f0-9]{8}$/.test(String(b.id)) ? String(b.id) : crypto.randomBytes(4).toString("hex");
      return { id, name, enabled: checked(b.enabled), match: b.match === "any" ? "any" : "all", conditions, action: parseAction(b.action) } satisfies AutomodRule;
    })
    .filter((r): r is AutomodRule => r !== null)
    .slice(0, 20);
}

export function parseAutomod(body: Body, validChannels: Set<string>, validRoles: Set<string>, current: GuildConfig["automod"]): GuildConfig["automod"] {
  const section = (name: string) => obj(body[name]);
  const spam = section("spam");
  const mentions = section("mentions");
  const links = section("links");
  const badWords = section("badWords");
  const caps = section("caps");
  return {
    ignoredChannels: ids(body.ignoredChannels, validChannels),
    ignoredChannelsMode: filterMode(body.ignoredChannelsMode),
    ignoredRoles: ids(body.ignoredRoles, validRoles),
    ignoredRolesMode: filterMode(body.ignoredRolesMode),
    spam: {
      enabled: checked(spam.enabled),
      maxMessages: int(spam.maxMessages, 2, 50, current.spam.maxMessages),
      perSeconds: int(spam.perSeconds, 1, 60, current.spam.perSeconds),
      action: parseAction(spam.action),
    },
    mentions: { enabled: checked(mentions.enabled), max: int(mentions.max, 1, 50, current.mentions.max), action: parseAction(mentions.action) },
    invites: { enabled: checked(section("invites").enabled), action: parseAction(section("invites").action) },
    links: { enabled: checked(links.enabled), allowedDomains: textList(links.allowedDomains).map((d) => d.toLowerCase()), action: parseAction(links.action) },
    badWords: { enabled: checked(badWords.enabled), words: textList(badWords.words, 500, 60), action: parseAction(badWords.action) },
    caps: {
      enabled: checked(caps.enabled),
      minLength: int(caps.minLength, 5, 500, current.caps.minLength),
      percent: int(caps.percent, 50, 100, current.caps.percent),
      action: parseAction(caps.action),
    },
    rules: parseRules(body.rules, validRoles),
  };
}

export function parseAntiraid(body: Body, validChannels: Set<string>, validRoles: Set<string>, current: GuildConfig["antiraid"]): GuildConfig["antiraid"] {
  return {
    joinThreshold: int(body.joinThreshold, 3, 100, current.joinThreshold),
    joinWindowSeconds: int(body.joinWindowSeconds, 3, 300, current.joinWindowSeconds),
    mode: body.mode === "quarantine" ? "quarantine" : "lockdown",
    quarantineRoleId: oneId(body.quarantineRoleId, validRoles),
    alertChannelId: oneId(body.alertChannelId, validChannels),
    autoEndMinutes: int(body.autoEndMinutes, 0, 1440, current.autoEndMinutes),
    kickAccountsYoungerThanDays: int(body.kickAccountsYoungerThanDays, 0, 365, current.kickAccountsYoungerThanDays),
  };
}

export function parseAntinuke(body: Body, current: GuildConfig["antinuke"]): GuildConfig["antinuke"] {
  const punishment = ["strip", "kick", "ban"].includes(String(body.punishment)) ? (body.punishment as GuildConfig["antinuke"]["punishment"]) : "strip";
  return {
    threshold: int(body.threshold, 1, 50, current.threshold),
    windowSeconds: int(body.windowSeconds, 3, 300, current.windowSeconds),
    whitelist: ids(body.whitelist).slice(0, 50),
    punishment,
  };
}

export function parseVerification(body: Body, validChannels: Set<string>, validRoles: Set<string>, current: GuildConfig["verification"]): GuildConfig["verification"] {
  const mode = ["button", "captcha", "web"].includes(String(body.mode)) ? (body.mode as GuildConfig["verification"]["mode"]) : "button";
  return {
    mode,
    channelId: oneId(body.channelId, validChannels),
    verifiedRoleId: oneId(body.verifiedRoleId, validRoles),
    unverifiedRoleId: oneId(body.unverifiedRoleId, validRoles),
    kickAfterMinutes: int(body.kickAfterMinutes, 0, 10080, current.kickAfterMinutes),
    blockAlts: body.blockAlts === "on",
  };
}