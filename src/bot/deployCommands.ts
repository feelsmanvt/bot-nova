import { REST, Routes } from "discord.js";
import { config } from "../config";
import { logger } from "../core/logger";
import { commands } from "./registry";

/**
 * Enregistre les commandes slash aupres de Discord, globalement : elles sont disponibles sur tous les
 * serveurs ou se trouve Nocturne (et sur ceux ou il sera ajoute plus tard).
 * Les anciennes copies propres a un serveur (ancien mode DEV_GUILD_ID) sont ensuite supprimees sur
 * chaque serveur du bot : sans cela, chaque commande y apparaitrait en double (globale + serveur).
 */
export async function deployCommands(): Promise<number> {
  if (!config.token || !config.clientId) throw new Error("DISCORD_TOKEN et CLIENT_ID sont requis");
  const body = [...commands.values()].map((c) => c.data.toJSON());
  const rest = new REST().setToken(config.token);
  await rest.put(Routes.applicationCommands(config.clientId), { body });
  const guilds = (await rest.get(Routes.userGuilds()).catch(() => [])) as { id: string; name: string }[];
  for (const guild of guilds) {
    const local = (await rest.get(Routes.applicationGuildCommands(config.clientId, guild.id)).catch(() => [])) as unknown[];
    if (!local.length) continue;
    await rest
      .put(Routes.applicationGuildCommands(config.clientId, guild.id), { body: [] })
      .then(() => logger.info(`${local.length} commande(s) en double retiree(s) de « ${guild.name} »`))
      .catch((err) => logger.warn(`Nettoyage des commandes de « ${guild.name} » :`, (err as Error).message));
  }
  return body.length;
}

if (require.main === module) {
  deployCommands()
    .then((n) => logger.info(`${n} commandes deployees globalement (tous les serveurs)`))
    .catch((err) => {
      logger.error("Deploiement des commandes impossible :", (err as Error).message);
      process.exit(1);
    });
}
