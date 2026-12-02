import fr from "./locales/fr.json";
import en from "./locales/en.json";
import es from "./locales/es.json";

type Dict = Record<string, string>;

export const LOCALES: Record<string, Dict> = { fr, en, es };
export const LOCALE_NAMES: Record<string, string> = { fr: "Français", en: "English", es: "Español" };
const FALLBACK = "fr";

/**
 * Traduit une cle. Les variables {nom} sont remplacees par vars.nom.
 * Repli : langue demandee -> francais -> la cle elle-meme.
 */
export function t(locale: string, key: string, vars: Record<string, string | number> = {}): string {
  const text = LOCALES[locale]?.[key] ?? LOCALES[FALLBACK][key] ?? key;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** Convertit une locale Discord ("fr", "en-US", "es-ES") en langue supportee. */
export function normalizeLocale(locale: string | null | undefined): string {
  const base = (locale ?? "").toLowerCase().split("-")[0];
  return base in LOCALES ? base : FALLBACK;
}
