import { MessageFlags, type ContainerBuilder, type EmbedBuilder, type Guild } from "discord.js";
import { getGuildConfig, isModuleEnabled, type LogCategory } from "../../core/guildConfig";
import { logger } from "../../core/logger";

function logChannel(guild: Guild, category: LogCategory) {
  if (!isModuleEnabled(guild.id, "logs")) return null;
  const channelId = getGuildConfig(guild.id).logs.channels[category];
  const channel = channelId ? guild.channels.cache.get(channelId) : null;
  return channel?.isTextBased() ? channel : null;
}

/** Envoie un embed dans le salon de logs configure pour la categorie (silencieux si non configure). */
export async function sendLog(guild: Guild, category: LogCategory, embed: EmbedBuilder): Promise<void> {
  const channel = logChannel(guild, category);
  if (!channel) return;
  try {
    await channel.send({ embeds: [embed.setTimestamp()], allowedMentions: { parse: [] } });
  } catch (err) {
    logger.warn(`Log ${category} impossible sur ${guild.id} :`, (err as Error).message);
  }
}

/** Envoie une carte (Components V2) dans le salon de logs. Les mentions ne notifient personne. */
export async function sendLogCard(guild: Guild, category: LogCategory, card: ContainerBuilder): Promise<void> {
  const channel = logChannel(guild, category);
  if (!channel) return;
  try {
    await channel.send({ components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  } catch (err) {
    logger.warn(`Log ${category} impossible sur ${guild.id} :`, (err as Error).message);
  }
}
