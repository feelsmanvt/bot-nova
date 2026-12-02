import { MessageFlags, type Interaction } from "discord.js";
import { getGuildConfig, isModuleEnabled } from "../core/guildConfig";
import { logger } from "../core/logger";
import { normalizeLocale, t } from "../i18n";
import { errorEmbed } from "./embeds";
import { commands } from "./registry";
import type { CommandContext } from "./types";

export function contextFor(guildId: string): CommandContext {
  const config = getGuildConfig(guildId);
  const locale = normalizeLocale(config.locale);
  return { locale, config, t: (key, vars) => t(locale, key, vars) };
}

/** Distribue les commandes slash vers leur module, avec gestion d'erreur centralisee. */
export async function handleInteraction(interaction: Interaction): Promise<void> {
  if (!interaction.isChatInputCommand()) return;
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: t("fr", "common.guildOnly"), flags: MessageFlags.Ephemeral }).catch(() => null);
    return;
  }
  const command = commands.get(interaction.commandName);
  if (!command) return;
  const ctx = contextFor(interaction.guildId);

  if (command.module !== "core" && !isModuleEnabled(interaction.guildId, command.module)) {
    await interaction.reply({ embeds: [errorEmbed(ctx.t("common.moduleDisabled", { module: command.module }))], flags: MessageFlags.Ephemeral });
    return;
  }

  try {
    await command.execute(interaction, ctx);
  } catch (err) {
    logger.error(`Commande /${interaction.commandName} :`, err);
    const payload = { embeds: [errorEmbed(ctx.t("common.error"))], flags: MessageFlags.Ephemeral } as const;
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => null);
    else await interaction.reply(payload).catch(() => null);
  }
}
