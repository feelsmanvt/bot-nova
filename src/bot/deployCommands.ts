import { REST, Routes } from "discord.js";
import { config } from "../config";
import { logger } from "../core/logger";
import { commands } from "./registry";

/**
 * Enregistre les commandes slash aupres de Discord.
 * Avec DEV_GUILD_ID : deploiement instantane sur ce serveur ; sinon global (jusqu'a 1h).
 */
export async function deployCommands(): Promise<number> {
  if (!config.token || !config.clientId) throw new Error("DISCORD_TOKEN et CLIENT_ID sont requis");
  const body = [...commands.values()].map((c) => c.data.toJSON());
  const rest = new REST().setToken(config.token);
  const route = config.devGuildId ? Routes.applicationGuildCommands(config.clientId, config.devGuildId) : Routes.applicationCommands(config.clientId);
  await rest.put(route, { body });
  return body.length;
}

if (require.main === module) {
  deployCommands()
    .then((n) => logger.info(`${n} commandes deployees ${config.devGuildId ? `sur le serveur ${config.devGuildId}` : "globalement"}`))
    .catch((err) => {
      logger.error("Deploiement des commandes impossible :", (err as Error).message);
      process.exit(1);
    });
}
