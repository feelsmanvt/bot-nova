import { installEmbedStyle } from "./embedStyle";
import { ActivityType, Client, GatewayIntentBits, Partials } from "discord.js";
import { logger } from "../core/logger";
import { commands, events } from "./registry";
import { shouldHandle } from "./routing";

/**
 * Cree un client Discord avec tous les gestionnaires des modules.
 * dedicatedGuildId : client white-label qui ne sert que ce serveur.
 */
export function createClient(options: { dedicatedGuildId?: string; status?: string } = {}): Client {
  installEmbedStyle();
  const dedicated = options.dedicatedGuildId ?? null;
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildInvites,
      GatewayIntentBits.GuildPresences,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.GuildMember, Partials.User],
    allowedMentions: { parse: ["users", "roles"], repliedUser: false },
    presence: { activities: [{ name: options.status || "la nuit tomber", type: ActivityType.Watching }] },
  });

  for (const handler of events) {
    const listener = (...args: unknown[]) => {
      // Evenements de demarrage (clientReady) : toujours traites ; sinon routage white-label.
      if (handler.event !== "clientReady" && !shouldHandle(client, dedicated, args)) return;
      Promise.resolve((handler.run as (...a: unknown[]) => unknown)(client, ...args)).catch((err) => logger.error(`Evenement ${String(handler.event)} :`, err));
    };
    if (handler.once) client.once(handler.event, listener);
    else client.on(handler.event, listener);
  }

  if (!dedicated) logger.info(`${commands.size} commandes et ${events.length} gestionnaires d'evenements charges`);
  return client;
}
