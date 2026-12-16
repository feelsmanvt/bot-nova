import fr from "./locales/fr.json";
import en from "./locales/en.json";
import es from "./locales/es.json";
import { botName } from "../bot/brand";

type Dict = Record<string, string>;

export const LOCALES: Record<string, Dict> = { fr: { ...fr }, en: { ...en }, es: { ...es } };
export const LOCALE_NAMES: Record<string, string> = { fr: "Français", en: "English", es: "Español" };
const FALLBACK = "fr";

/** Remplace les variables {nom} par vars.nom (les inconnues restent telles quelles). */
export function interpolate(text: string, vars: Record<string, string | number> = {}): string {
  // {bot} = nom actuel du bot sur Discord, disponible dans tous les textes.
  const all: Record<string, string | number> = text.includes("{bot}") ? { bot: botName(), ...vars } : vars;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in all ? String(all[name]) : whole));
}

/**
 * Traduit une cle. Les variables {nom} sont remplacees par vars.nom.
 * Repli : langue demandee -> francais -> la cle elle-meme.
 */
export function t(locale: string, key: string, vars: Record<string, string | number> = {}): string {
  return interpolate(LOCALES[locale]?.[key] ?? LOCALES[FALLBACK][key] ?? key, vars);
}

/** Les modules ajoutent leurs propres textes (memes cles dans chaque langue). */
export function registerStrings(strings: Record<"fr" | "en" | "es", Dict>): void {
  for (const [locale, dict] of Object.entries(strings)) Object.assign(LOCALES[locale], dict);
}

/** Toutes les cles connues (pour l'editeur de messages du dashboard). */
export function allKeys(): string[] {
  return Object.keys(LOCALES[FALLBACK]).sort();
}

/** Convertit une locale Discord ("fr", "en-US", "es-ES") en langue supportee. */
export function normalizeLocale(locale: string | null | undefined): string {
  const base = (locale ?? "").toLowerCase().split("-")[0];
  return base in LOCALES ? base : FALLBACK;
}
