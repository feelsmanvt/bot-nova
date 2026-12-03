import { MessageFlags, type Interaction } from "discord.js";
import { isModuleEnabled } from "../core/guildConfig";
import { logger } from "../core/logger";
import { t } from "../i18n";
import { errorEmbed } from "./embeds";
import { trackInteraction } from "./embedStyle";
import { commands, components } from "./registry";
import { contextFor } from "./context";

export { contextFor };


type Repliable = Extract<Interaction, { reply: unknown }>;

async function replyError(interaction: Repliable, message: string): Promise<void> {
  const payload = { embeds: [errorEmbed(message)], flags: MessageFlags.Ephemeral } as const;
  if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => null);
  else await interaction.reply(payload).catch(() => null);
}

/** Distribue commandes slash, boutons, menus et formulaires vers leur module. */
export async function handleInteraction(interaction: Interaction): Promise<void> {
  trackInteraction(interaction);
  if (!interaction.isChatInputCommand() && !interaction.isMessageComponent() && !interaction.isModalSubmit()) return;
  if (!interaction.inGuild() && !interaction.isChatInputCommand()) {
    // Composants cliques en MP (ex : note d'un ticket) : seuls les gestionnaires allowDM les recoivent.
    const [prefix, ...args] = interaction.customId.split(":");
    const handler = components.get(prefix);
    if (!handler?.allowDM) return;
    try {
      await handler.handle(interaction as never, contextFor(""), args);
    } catch (err) {
      logger.error(`Composant MP ${interaction.customId} :`, err);
    }
    return;
  }
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: t("fr", "common.guildOnly"), flags: MessageFlags.Ephemeral }).catch(() => null);
    return;
  }
  const ctx = contextFor(interaction.guildId);

  if (interaction.isChatInputCommand()) {
    const command = commands.get(interaction.commandName);
    if (!command) return;
    if (command.module !== "core" && !isModuleEnabled(interaction.guildId, command.module)) {
      await replyError(interaction, ctx.t("common.moduleDisabled", { module: ctx.t(`module.${command.module}`) }));
      return;
    }
    try {
      await command.execute(interaction, ctx);
    } catch (err) {
      logger.error(`Commande /${interaction.commandName} :`, err);
      await replyError(interaction, ctx.t("common.error"));
    }
    return;
  }

  const [prefix, ...args] = interaction.customId.split(":");
  const handler = components.get(prefix);
  if (!handler) return;
  if (!isModuleEnabled(interaction.guildId, handler.module)) {
    await replyError(interaction, ctx.t("common.moduleDisabled", { module: ctx.t(`module.${handler.module}`) }));
    return;
  }
  try {
    await handler.handle(interaction, ctx, args);
  } catch (err) {
    logger.error(`Composant ${interaction.customId} :`, err);
    await replyError(interaction, ctx.t("common.error"));
  }
}
