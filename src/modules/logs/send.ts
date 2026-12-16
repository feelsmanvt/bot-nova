import { MessageFlags, type ContainerBuilder, type Guild } from "discord.js";
import { getGuildConfig, isModuleEnabled, type LogCategory } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { logContent, saveWebLog } from "./history";

function logChannel(guild: Guild, category: LogCategory) {
  if (!isModuleEnabled(guild.id, "logs")) return null;
  const channelId = getGuildConfig(guild.id).logs.channels[category];
  const channel = channelId ? guild.channels.cache.get(channelId) : null;
  return channel?.isTextBased() ? channel : null;
}

/**
 * Envoie une carte (Components V2) dans le salon de logs configure pour la categorie
 * (silencieux si non configure). Les mentions ne notifient personne.
 */
export async function sendLogCard(guild: Guild, category: LogCategory, card: ContainerBuilder): Promise<void> {
  if (!isModuleEnabled(guild.id, "logs")) return;
  const content = logContent(card.toJSON());
  if (content) saveWebLog(guild.id, category, content);
  const channel = logChannel(guild, category);
  if (!channel) return;
  try {
    await channel.send({ components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  } catch (err) {
    logger.warn(`Log ${category} impossible sur ${guild.id} :`, (err as Error).message);
  }
}
