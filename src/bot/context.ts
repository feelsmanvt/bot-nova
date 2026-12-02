import { getGuildConfig } from "../core/guildConfig";
import { interpolate, normalizeLocale, t } from "../i18n";
import type { CommandContext } from "./types";

/**
 * Configuration et traduction d'un serveur (sans dependance au registre : evite les imports circulaires).
 * Les textes personnalises depuis le dashboard (config.messages) remplacent les traductions.
 */
export function contextFor(guildId: string): CommandContext {
  const config = getGuildConfig(guildId);
  const locale = normalizeLocale(config.locale);
  return {
    locale,
    config,
    t: (key, vars) => {
      const custom = config.messages?.[key];
      return custom ? interpolate(custom, vars) : t(locale, key, vars);
    },
  };
}
