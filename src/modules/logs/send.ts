import type { EmbedBuilder, Guild } from "discord.js";
import { getGuildConfig, isModuleEnabled, type LogCategory } from "../../core/guildConfig";
import { logger } from "../../core/logger";

/** Envoie un embed dans le salon de logs configure pour la categorie (silencieux si non configure). */
export async function sendLog(guild: Guild, category: LogCategory, embed: EmbedBuilder): Promise<void> {
  if (!isModuleEnabled(guild.id, "logs")) return;
  const channelId = getGuildConfig(guild.id).logs.channels[category];
  if (!channelId) return;
  const channel = guild.channels.cache.get(channelId);
  if (!channel?.isTextBased()) return;
  try {
    await channel.send({ embeds: [embed.setTimestamp()], allowedMentions: { parse: [] } });
  } catch (err) {
    logger.warn(`Log ${category} impossible sur ${guild.id} :`, (err as Error).message);
  }
}
