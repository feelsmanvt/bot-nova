import type {
  ChatInputCommandInteraction,
  Client,
  ClientEvents,
  MessageComponentInteraction,
  ModalSubmitInteraction,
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
  /** Autre permission qui suffit aussi (ex : +kick ouvert a ceux qui peuvent bannir). */
  orPermission?: bigint;
  execute(interaction: ChatInputCommandInteraction<"cached">, ctx: CommandContext): Promise<unknown>;
}

/**
 * Gestionnaire de boutons, menus et formulaires (modals).
 * Le customId doit commencer par `${prefix}:` ; la suite est libre.
 */
export interface ComponentHandler {
  prefix: string;
  module: string;
  /** Accepte aussi les clics en message prive (l'interaction n'a alors pas de serveur : le gestionnaire le retrouve lui-meme). */
  allowDM?: boolean;
  handle(interaction: MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">, ctx: CommandContext, args: string[]): Promise<unknown>;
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
