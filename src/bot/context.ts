import { getGuildConfig } from "../core/guildConfig";
import { normalizeLocale, t } from "../i18n";
import type { CommandContext } from "./types";

/** Configuration et traduction d'un serveur (sans dependance au registre : evite les imports circulaires). */
export function contextFor(guildId: string): CommandContext {
  const config = getGuildConfig(guildId);
  const locale = normalizeLocale(config.locale);
  return { locale, config, t: (key, vars) => t(locale, key, vars) };
}
