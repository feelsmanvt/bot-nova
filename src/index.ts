import { config, missingConfig } from "./config";
import { logger } from "./core/logger";
import { stopScheduler } from "./core/scheduler";
import { closeDb, db } from "./db";
import { createClient } from "./bot/client";
import { setClient } from "./bot/clientRef";
import { startStatus } from "./core/botStatus";
import { setupModules } from "./bot/registry";
import { startAllWhitelabels, stopAllWhitelabels } from "./modules/whitelabel";
import { startWebServer } from "./web/server";

async function main(): Promise<void> {
  const missing = missingConfig();
  if (missing.length) {
    logger.error(`Configuration incomplete dans .env : ${missing.join(", ")}`);
    process.exit(1);
  }

  db();
  setupModules();
  const client = createClient();
  setClient(client);
  const server = startWebServer(client);

  const shutdown = async (signal: string) => {
    logger.info(`${signal} recu, arret du bot...`);
    stopScheduler();
    server.close();
    await stopAllWhitelabels();
    await client.destroy();
    closeDb();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (err) => logger.error("Promesse rejetee non geree :", err));

  await client.login(config.token);
  // Bots dedies (white-label) : demarres une fois le bot principal connecte.
  client.once("clientReady", () => startStatus(client));
  client.once("clientReady", () => void startAllWhitelabels().catch((err) => logger.error("White-label :", err)));
}

main().catch((err) => {
  logger.error("Demarrage impossible :", err);
  process.exit(1);
});
