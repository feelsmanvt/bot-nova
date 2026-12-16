/**
 * Auto-reactions : Nocturne ajoute des reactions aux messages qui correspondent a une regle
 * (salons, mots-cles, images, liens, roles). Tout se configure dans le panel web.
 */
import { botName } from "../../bot/brand";
import type { Client, Guild, Message } from "discord.js";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { passesFilter, type FilterMode } from "../../core/filters";
import { registerStrings } from "../../i18n";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";

export type AutoReactTrigger = "all" | "keywords" | "attachments" | "links";

export interface AutoReactRule {
  emojis: string;
  channels: string[];
  channelsMode?: FilterMode;
  trigger: AutoReactTrigger;
  keywords: string;
  roles: string[];
  rolesMode?: FilterMode;
  includeBots: boolean;
}

export interface AutoReactConfig {
  rules: AutoReactRule[];
}

export const MAX_EMOJIS_PER_RULE = 10;
/** Discord refuse plus de 20 reactions differentes sur un message. */
const MAX_REACTIONS = 20;

registerModuleDefaults("autoreact", { rules: [] } satisfies AutoReactConfig);

registerStrings({ fr: { "module.autoreact": "Auto-réactions" }, en: { "module.autoreact": "Auto-reactions" }, es: { "module.autoreact": "Auto-reacciones" } });

/** Emojis perso connus : par nom (pour « :nom: ») et par ID (pour « <:nom:id> »). */
export interface KnownEmojis {
  byName: Map<string, { id: string; animated: boolean }>;
  ids: Set<string>;
}

/**
 * « 🌙 👍 <:joobi:123…> :joobiflush: » -> emojis prets pour message.react(), sans doublon, 10 au plus.
 * Un emoji perso inconnu du bot ou un mot quelconque est ignore.
 */
export function parseEmojiList(input: string, known: KnownEmojis): string[] {
  const out: string[] = [];
  for (const token of String(input ?? "").split(/\s+/).filter(Boolean)) {
    let emoji = "";
    const custom = token.match(/^<(a)?:(\w{2,32}):(\d{17,20})>$/);
    const named = token.match(/^:(\w{2,32}):$/);
    if (custom) {
      if (known.ids.has(custom[3])) emoji = `<${custom[1] ? "a" : ""}:${custom[2]}:${custom[3]}>`;
    } else if (named) {
      const found = known.byName.get(named[1]) ?? known.byName.get(named[1].toLowerCase());
      if (found) emoji = `<${found.animated ? "a" : ""}:${named[1]}:${found.id}>`;
    } else if (/^[^\w\s<>:]{1,8}$/u.test(token) && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(token)) {
      emoji = token;
    }
    if (emoji && !out.includes(emoji)) out.push(emoji);
    if (out.length >= MAX_EMOJIS_PER_RULE) break;
  }
  return out;
}

/** Minuscules et sans accents, pour comparer « Été » et « ete ». */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** « bonjour, salut, bonne nuit » -> liste de mots-cles normalises. */
export function parseKeywords(input: string): string[] {
  return [...new Set(String(input ?? "").split(/[,\n]/).map((k) => foldText(k.trim())).filter(Boolean))];
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Vrai si le texte contient un des mots-cles en mot entier (« salut » ne colle pas dans « salutation »). */
export function matchesKeywords(content: string, keywords: string[]): boolean {
  const text = foldText(content);
  return keywords.some((k) => new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegex(k)}($|[^\\p{L}\\p{N}_])`, "u").test(text));
}

const LINK = /https?:\/\/\S+/i;

export interface MessageFacts {
  content: string;
  channelIds: string[];
  roleIds: string[];
  isBot: boolean;
  hasAttachment: boolean;
}

/** La regle s'applique-t-elle a ce message ? */
export function ruleMatches(rule: AutoReactRule, m: MessageFacts): boolean {
  if (m.isBot && !rule.includeBots) return false;
  if (!passesFilter(m.channelIds, rule.channels ?? [], rule.channelsMode, "include")) return false;
  if (!passesFilter(m.roleIds, rule.roles ?? [], rule.rolesMode, "include")) return false;
  switch (rule.trigger) {
    case "keywords": {
      const keywords = parseKeywords(rule.keywords);
      return keywords.length > 0 && matchesKeywords(m.content, keywords);
    }
    case "attachments":
      return m.hasAttachment;
    case "links":
      return LINK.test(m.content);
    default:
      return true;
  }
}

/** Emojis a poser sur un message, toutes regles confondues, dans l'ordre et sans doublon. */
export function reactionsFor(rules: AutoReactRule[], m: MessageFacts, known: KnownEmojis): string[] {
  const out: string[] = [];
  for (const rule of rules) {
    if (!ruleMatches(rule, m)) continue;
    for (const emoji of parseEmojiList(rule.emojis, known)) if (!out.includes(emoji)) out.push(emoji);
  }
  return out.slice(0, MAX_REACTIONS);
}

/**
 * Remplace chaque « :nom: » connu par « <:nom:id> », pour qu'une regle survive au renommage de l'emoji.
 * Le reste (emojis normaux, emojis deja par ID, mots inconnus) est garde tel quel.
 */
export function pinEmojiIds(input: string, known: KnownEmojis): string {
  return String(input ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const named = token.match(/^:(\w{2,32}):$/);
      const found = named && (known.byName.get(named[1]) ?? known.byName.get(named[1].toLowerCase()));
      return found ? `<${found.animated ? "a" : ""}:${named![1]}:${found.id}>` : token;
    })
    .join(" ");
}

function knownEmojis(client: Client, guildId: string): KnownEmojis {
  const byName = new Map<string, { id: string; animated: boolean }>();
  // Les emojis du serveur passent avant ceux des autres serveurs du bot en cas de nom identique.
  for (const e of [...client.emojis.cache.values()].sort((a, b) => Number(a.guild.id === guildId) - Number(b.guild.id === guildId))) {
    if (e.name) {
      byName.set(e.name, { id: e.id, animated: !!e.animated });
      byName.set(e.name.toLowerCase(), { id: e.id, animated: !!e.animated });
    }
  }
  return { byName, ids: new Set(client.emojis.cache.keys()) };
}

async function onMessage(message: Message): Promise<void> {
  if (!message.inGuild() || message.system || message.author.id === message.client.user.id || !isModuleEnabled(message.guildId, "autoreact")) return;
  const { rules } = moduleConfig<AutoReactConfig>(message.guildId, "autoreact");
  if (!rules?.length) return;
  const facts: MessageFacts = {
    content: message.content ?? "",
    channelIds: [message.channelId, message.channel.isThread() ? message.channel.parentId : null].filter((id): id is string => !!id),
    roleIds: message.member ? [...message.member.roles.cache.keys()] : [],
    isBot: message.author.bot,
    hasAttachment: message.attachments.size > 0 || message.embeds.some((e) => !!e.image || !!e.video),
  };
  // Les reactions sont posees l'une apres l'autre pour garder l'ordre choisi.
  for (const emoji of reactionsFor(rules, facts, knownEmojis(message.client, message.guildId))) await message.react(emoji).catch(() => null);
}

export const autoReactModule: BotModule = {
  id: "autoreact",
  name: "Auto-réactions",
  description: "Réactions automatiques sur les messages : par salon, mot-clé, image, lien ou rôle.",
  toggleable: true,
  commands: [],
  events: [defineEvent({ event: "messageCreate", run: (_c, message) => onMessage(message) })],
  settings: {
    title: "Auto-réactions",
    beforeSave(values, guild: Guild) {
      const known = knownEmojis(guild.client, guild.id);
      const rules = Array.isArray(values.rules) ? (values.rules as AutoReactRule[]) : [];
      return { ...values, rules: rules.map((r) => ({ ...r, emojis: pinEmojiIds(r.emojis, known) })) };
    },
    get description() {
      return `${botName()} réagit tout seul aux messages qui correspondent à une règle. Exemple : 🔥 ❤️ sur chaque image de #galerie, ou 👋 quand quelqu'un écrit « bonjour ». ${botName()} doit avoir « Ajouter des réactions » et « Voir les anciens messages » dans les salons concernés.`;
    },
    fields: [
      {
        key: "rules",
        type: "list",
        label: "Règles",
        max: 50,
        fields: [
          { key: "emojis", type: "text", label: "Emojis (séparés par des espaces)", max: 500, placeholder: "🔥 ❤️ :nom_emoji:", get hint() { return `10 au plus. Emojis normaux, ou emojis perso d'un serveur où se trouve ${botName()} (:nom: ou <:nom:id>).`; } },
          {
            key: "trigger",
            type: "select",
            label: "Messages concernés",
            options: [
              ["all", "Tous les messages"],
              ["keywords", "Messages contenant un mot-clé"],
              ["attachments", "Messages avec une image ou un fichier"],
              ["links", "Messages avec un lien"],
            ],
          },
          { key: "keywords", type: "text", label: "Mots-clés (séparés par des virgules)", max: 500, placeholder: "bonjour, salut, bonne nuit", hint: "Seulement pour « Messages contenant un mot-clé ». Mot entier, majuscules et accents ignorés." },
          { key: "channels", type: "channels", label: "Salons {mode}", modeKey: "channelsMode", modeDefault: "include", hint: "⇄ avec : seulement ces salons · sans : partout sauf ces salons. Vide = tous les salons (les fils suivent leur salon)." },
          { key: "roles", type: "roles", label: "Rôles {mode}", modeKey: "rolesMode", modeDefault: "include", hint: "⇄ avec : seulement les membres ayant un de ces rôles · sans : tout le monde sauf eux. Vide = tout le monde." },
          { key: "includeBots", type: "bool", label: "Réagir aussi aux messages des bots" },
        ],
      },
    ],
  },
};
