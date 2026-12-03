import type { AutomodAction, AutomodCondition, AutomodRule, GuildConfig } from "../../core/guildConfig";

/** Ce que l'AutoMod sait d'un message, independamment de discord.js (testable). */
export interface MessageFacts {
  content: string;
  attachments: number;
  /** Mentions d'utilisateurs + de roles (+ @everyone). */
  mentionCount: number;
  accountCreatedAt: number;
  joinedAt: number | null;
  roleIds: string[];
  now: number;
}

export interface Violation {
  /** "spam", "invites"... ou "rule:<id>" pour une regle personnalisee. */
  key: string;
  /** Cle de traduction de la raison + variables. */
  reasonKey: string;
  reasonVars: Record<string, string | number>;
  action: AutomodAction;
}

export const INVITE_RE = /(?:discord\.gg|discord(?:app)?\.com\/invite|dsc\.gg)\/[\w-]+/i;
const LINK_RE = /\bhttps?:\/\/([^\s/<>?#]+)/gi;
const DAY = 24 * 60 * 60 * 1000;

/** Domaines des liens d'un message, en minuscules, sans "www.". */
export function extractDomains(content: string): string[] {
  const domains: string[] = [];
  for (const match of content.matchAll(LINK_RE)) domains.push(match[1].toLowerCase().replace(/^www\./, "").replace(/:\d+$/, ""));
  return domains;
}

/** Un domaine est autorise s'il est dans la liste ou en est un sous-domaine. */
export function isDomainAllowed(domain: string, allowed: string[]): boolean {
  return allowed.some((a) => {
    const base = a.toLowerCase().replace(/^www\./, "").trim();
    return base !== "" && (domain === base || domain.endsWith(`.${base}`));
  });
}

/** Proportion de majuscules parmi les lettres (0-100). */
export function capsPercent(content: string): number {
  const letters = content.replace(/<a?:\w+:\d+>|<[@#&!]+\d+>|https?:\/\/\S+/g, "").match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 0;
  const upper = letters.filter((l) => l !== l.toLowerCase() && l === l.toUpperCase()).length;
  return Math.round((upper / letters.length) * 100);
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Cherche un mot interdit (insensible a la casse et aux accents, mot entier).
 * Un * dans le mot sert de joker : "con*" bloque "connard" mais pas "facon".
 */
export function findBadWord(content: string, words: string[]): string | null {
  const text = normalize(content);
  for (const raw of words) {
    const word = normalize(raw.trim());
    if (!word) continue;
    const pattern = escapeRegex(word).replace(/\\\*/g, "\\p{L}*");
    if (new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "u").test(text)) return raw.trim();
  }
  return null;
}

/** Compile une regex utilisateur ; null si invalide ou trop longue. */
export function safeRegex(pattern: string): RegExp | null {
  if (!pattern || pattern.length > 200) return null;
  try {
    return new RegExp(pattern, "iu");
  } catch {
    return null;
  }
}

export function evaluateCondition(condition: AutomodCondition, facts: MessageFacts): boolean {
  switch (condition.type) {
    case "accountAgeBelow":
      return facts.now - facts.accountCreatedAt < condition.days * DAY;
    case "memberAgeBelow":
      return facts.joinedAt !== null && facts.now - facts.joinedAt < condition.days * DAY;
    case "containsLink":
      return extractDomains(facts.content).length > 0;
    case "containsInvite":
      return INVITE_RE.test(facts.content);
    case "regex": {
      const re = safeRegex(condition.pattern);
      return !!re && re.test(facts.content.slice(0, 4000));
    }
    case "containsWord":
      return findBadWord(facts.content, condition.words) !== null;
    case "hasAttachment":
      return facts.attachments > 0;
    case "mentionsAtLeast":
      return facts.mentionCount >= condition.count;
    case "lengthAbove":
      return facts.content.length > condition.length;
    case "hasRole":
      return facts.roleIds.includes(condition.roleId);
    case "lacksRole":
      return !facts.roleIds.includes(condition.roleId);
    default:
      return false;
  }
}

export function evaluateRule(rule: AutomodRule, facts: MessageFacts): boolean {
  if (!rule.enabled || rule.conditions.length === 0) return false;
  return rule.match === "all" ? rule.conditions.every((c) => evaluateCondition(c, facts)) : rule.conditions.some((c) => evaluateCondition(c, facts));
}

/**
 * Renvoie la premiere infraction trouvee (filtres classiques puis regles personnalisees).
 * `recentMessages` = nombre de messages du membre dans la fenetre anti-spam, celui-ci compris.
 */
export function findViolation(cfg: GuildConfig["automod"], facts: MessageFacts, recentMessages: number): Violation | null {
  const v = (key: string, reasonKey: string, action: AutomodAction, reasonVars: Record<string, string | number> = {}): Violation => ({ key, reasonKey, reasonVars, action });

  if (cfg.spam.enabled && recentMessages > cfg.spam.maxMessages) {
    return v("spam", "automod.reason.spam", cfg.spam.action, { count: recentMessages, seconds: cfg.spam.perSeconds });
  }
  if (cfg.mentions.enabled && facts.mentionCount > cfg.mentions.max) {
    return v("mentions", "automod.reason.mentions", cfg.mentions.action, { count: facts.mentionCount });
  }
  if (cfg.invites.enabled && INVITE_RE.test(facts.content)) {
    return v("invites", "automod.reason.invites", cfg.invites.action);
  }
  if (cfg.links.enabled) {
    const blocked = extractDomains(facts.content).find((d) => !isDomainAllowed(d, cfg.links.allowedDomains));
    if (blocked) return v("links", "automod.reason.links", cfg.links.action, { domain: blocked });
  }
  if (cfg.badWords.enabled) {
    const word = findBadWord(facts.content, cfg.badWords.words);
    if (word) return v("badWords", "automod.reason.badWords", cfg.badWords.action);
  }
  if (cfg.caps.enabled && facts.content.length >= cfg.caps.minLength && capsPercent(facts.content) >= cfg.caps.percent) {
    return v("caps", "automod.reason.caps", cfg.caps.action, { percent: capsPercent(facts.content) });
  }
  for (const rule of cfg.rules) {
    if (evaluateRule(rule, facts)) return v(`rule:${rule.id}`, "automod.reason.rule", rule.action, { rule: rule.name });
  }
  return null;
}

/** Fenetre glissante de messages par membre pour l'anti-spam. */
export class SpamTracker {
  private readonly hits = new Map<string, number[]>();

  /** Enregistre un message et renvoie le nombre de messages dans la fenetre. */
  hit(key: string, now: number, windowMs: number): number {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 5000) this.prune(now, windowMs);
    return list.length;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(now: number, windowMs: number): void {
    for (const [key, list] of this.hits) if (list.every((t) => now - t >= windowMs)) this.hits.delete(key);
  }
}
