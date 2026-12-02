import type {
  ChatInputCommandInteraction,
  Client,
  ClientEvents,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";
import type { GuildConfig } from "../core/guildConfig";

export interface CommandContext {
  locale: string;
  config: GuildConfig;
  /** Traduction dans la langue du serveur. */
  t: (key: string, vars?: Record<string, string | number>) => string;
}

export interface Command {
  /** Module auquel appartient la commande (desactivable depuis le dashboard). */
  module: string;
  data: { name: string; toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody };
  execute(interaction: ChatInputCommandInteraction<"cached">, ctx: CommandContext): Promise<unknown>;
}

export interface EventHandler<K extends keyof ClientEvents = keyof ClientEvents> {
  event: K;
  once?: boolean;
  run(client: Client, ...args: ClientEvents[K]): Promise<unknown> | unknown;
}

/** Aide au typage : conserve le lien entre le nom d'evenement et ses arguments. */
export function defineEvent<const K extends keyof ClientEvents>(handler: {
  event: K;
  once?: boolean;
  run(client: Client, ...args: ClientEvents[K]): Promise<unknown> | unknown;
}): EventHandler<any> {
  return handler as unknown as EventHandler<any>;
}
