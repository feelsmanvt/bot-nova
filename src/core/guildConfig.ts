import type { FilterMode } from "./filters";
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

export type Punishment = "none" | "warn" | "mute" | "kick" | "ban";

/** Reponse de l'AutoMod a une infraction. */
export interface AutomodAction {
  delete: boolean;
  punishment: Punishment;
  /** Duree du mute (ms). */
  durationMs?: number;
}

export type AutomodCondition =
  | { type: "accountAgeBelow"; days: number }
  | { type: "memberAgeBelow"; days: number }
  | { type: "containsLink" }
  | { type: "containsInvite" }
  | { type: "regex"; pattern: string }
  | { type: "containsWord"; words: string[] }
  | { type: "hasAttachment" }
  | { type: "mentionsAtLeast"; count: number }
  | { type: "lengthAbove"; length: number }
  | { type: "hasRole"; roleId: string }
  | { type: "lacksRole"; roleId: string };

export interface AutomodRule {
  id: string;
  name: string;
  enabled: boolean;
  /** all = toutes les conditions (ET), any = au moins une (OU). */
  match: "all" | "any";
  conditions: AutomodCondition[];
  action: AutomodAction;
}

/** Champs personnalisables d'un embed. Texte vide = garder l'original ; couleur null = garder l'originale. */
export interface EmbedOverride {
  enabled: boolean;
  color: number | null;
  title: string;
  description: string;
  footer: string;
  footerIcon: string;
  author: string;
  authorIcon: string;
  thumbnail: string;
  image: string;
  timestamp: boolean;
}

export interface EmbedsConfig {
  global: {
    accent: number | null;
    success: number | null;
    error: number | null;
    footer: string;
    footerIcon: string;
    author: string;
    authorIcon: string;
    timestamp: boolean;
  };
  /** Nom de commande (ex : "rank") -> personnalisation. */
  commands: Record<string, EmbedOverride>;
}

export interface GuildConfig {
  locale: string;
  /** Textes personnalises depuis le dashboard : cle de traduction -> texte. */
  messages: Record<string, string>;
  /** Apparence des embeds : style global et personnalisation par commande (voir bot/embedStyle). */
  embeds: EmbedsConfig;
  /** Configuration des modules declares via registerModuleDefaults (phases 3+). */
  [moduleId: string]: unknown;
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
    /** "exclude" : ces salons ne sont pas journalises ; "include" : seuls ces salons le sont. */
    ignoredChannelsMode: FilterMode;
    announcementEvents: string[];
    announcementLocale: "fr" | "en" | "es";
    announcementTemplate: string;
  };
  securityAlerts: {
    enabled: boolean;
    channelId: string | null;
    recentAccountDays: number;
    recentAccountThreshold: number;
    mentionsThreshold: number;
    windowSeconds: number;
    moderationThreshold: number;
    trustedRoles: string[];
  };
  automod: {
    ignoredChannels: string[];
    /** "exclude" : AutoMod inactif dans ces salons ; "include" : actif seulement dans ces salons. */
    ignoredChannelsMode: FilterMode;
    /** Roles exemptes (les membres avec Gerer les messages le sont toujours). */
    ignoredRoles: string[];
    /** "exclude" : ces roles sont exemptes ; "include" : seuls ces roles sont moderes. */
    ignoredRolesMode: FilterMode;
    spam: { enabled: boolean; maxMessages: number; perSeconds: number; action: AutomodAction };
    mentions: { enabled: boolean; max: number; action: AutomodAction };
    invites: { enabled: boolean; action: AutomodAction };
    links: { enabled: boolean; allowedDomains: string[]; action: AutomodAction };
    badWords: { enabled: boolean; words: string[]; action: AutomodAction };
    caps: { enabled: boolean; minLength: number; percent: number; action: AutomodAction };
    rules: AutomodRule[];
  };
  antiraid: {
    /** Nombre d'arrivees dans la fenetre qui declenche le mode raid. */
    joinThreshold: number;
    joinWindowSeconds: number;
    mode: "lockdown" | "quarantine";
    quarantineRoleId: string | null;
    alertChannelId: string | null;
    /** Fin automatique du mode raid (0 = manuelle). */
    autoEndMinutes: number;
    /** Pendant un raid, expulse les comptes plus jeunes que N jours (0 = desactive). */
    kickAccountsYoungerThanDays: number;
  };
  antinuke: {
    /** Nombre d'actions destructrices tolerees dans la fenetre. */
    threshold: number;
    windowSeconds: number;
    whitelist: string[];
    punishment: "strip" | "kick" | "ban";
  };
  verification: {
    mode: "button" | "captcha" | "web";
    channelId: string | null;
    verifiedRoleId: string | null;
    /** Role retire apres verification (optionnel). */
    unverifiedRoleId: string | null;
    /** Expulse les membres non verifies apres N minutes (0 = jamais). */
    kickAfterMinutes: number;
    /** Verification web : refuse les doubles comptes (meme IP) des bannis et bannit ceux deja presents. */
    blockAlts: boolean;
  };
}

const noAction = (punishment: Punishment = "none"): AutomodAction => ({ delete: true, punishment, durationMs: 10 * 60 * 1000 });

export const DEFAULT_GUILD_CONFIG: GuildConfig = {
  locale: "fr",
  messages: {},
  embeds: {
    global: { accent: null, success: null, error: null, footer: "", footerIcon: "", author: "", authorIcon: "", timestamp: false },
    commands: {},
  },
  modules: { moderation: true, logs: true, automod: true, antiraid: false, antinuke: false, verification: false, backups: true },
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
    ignoredChannelsMode: "exclude",
    announcementEvents: ["name", "description", "slowmode", "type", "category", "visibility", "permissions", "voiceLimit", "nsfw", "threadSettings"],
    announcementLocale: "en",
    announcementTemplate: "",
  },
  securityAlerts: {
    enabled: false,
    channelId: null,
    recentAccountDays: 7,
    recentAccountThreshold: 5,
    mentionsThreshold: 6,
    windowSeconds: 120,
    moderationThreshold: 5,
    trustedRoles: [],
  },
  automod: {
    ignoredChannels: [],
    ignoredChannelsMode: "exclude",
    ignoredRoles: [],
    ignoredRolesMode: "exclude",
    spam: { enabled: false, maxMessages: 6, perSeconds: 5, action: noAction("mute") },
    mentions: { enabled: false, max: 6, action: noAction("warn") },
    invites: { enabled: false, action: noAction() },
    links: { enabled: false, allowedDomains: ["youtube.com", "youtu.be", "tenor.com", "giphy.com"], action: noAction() },
    badWords: { enabled: false, words: [], action: noAction() },
    caps: { enabled: false, minLength: 12, percent: 75, action: noAction() },
    rules: [],
  },
  antiraid: {
    joinThreshold: 10,
    joinWindowSeconds: 10,
    mode: "lockdown",
    quarantineRoleId: null,
    alertChannelId: null,
    autoEndMinutes: 15,
    kickAccountsYoungerThanDays: 0,
  },
  antinuke: {
    threshold: 3,
    windowSeconds: 10,
    whitelist: [],
    punishment: "strip",
  },
  verification: {
    mode: "button",
    channelId: null,
    verifiedRoleId: null,
    unverifiedRoleId: null,
    kickAfterMinutes: 0,
    blockAlts: true,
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

const moduleDefaults: Record<string, unknown> = {};
const moduleStates: Record<string, boolean> = {};

/**
 * Chaque module declare sa configuration par defaut (stockee sous config[id])
 * et s'il est actif par defaut. A appeler au chargement du module.
 */
export function registerModuleDefaults(id: string, defaults: unknown, enabledByDefault = true): void {
  moduleDefaults[id] = defaults;
  moduleStates[id] = enabledByDefault;
  cache.clear();
}

/** Configuration par defaut complete (socle + modules enregistres). */
export function defaultGuildConfig(): GuildConfig {
  const base = structuredClone(DEFAULT_GUILD_CONFIG);
  return deepMerge(base, structuredClone({ ...moduleDefaults, modules: { ...moduleStates, ...base.modules } }));
}

/** Configuration typee d'un module enregistre. */
export function moduleConfig<T>(guildId: string, id: string): T {
  return getGuildConfig(guildId)[id] as T;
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
  const merged = deepMerge(defaultGuildConfig(), stored);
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

/** Remplace l'ensemble de la configuration, tout en complétant les nouveaux champs par leurs valeurs par défaut. */
export function replaceGuildConfig(guildId: string, value: unknown): GuildConfig {
  const next = deepMerge(defaultGuildConfig(), value);
  db()
    .prepare("INSERT INTO guild_config (guild_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(guild_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
    .run(guildId, JSON.stringify(next), Date.now());
  cache.set(guildId, next);
  return next;
}

/** Remplace entierement une section (sans fusion), ex : les textes personnalises. */
export function replaceGuildConfigSection(guildId: string, key: string, value: unknown): GuildConfig {
  const next = { ...structuredClone(getGuildConfig(guildId)), [key]: value } as GuildConfig;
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
