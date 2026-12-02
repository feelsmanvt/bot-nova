import type { Client } from "discord.js";

/**
 * Routage white-label : un serveur peut etre servi par un client Discord dedie (le bot
 * de son administrateur). Le bot principal ignore alors les evenements de ce serveur.
 * guildId -> client qui le sert.
 */
const owners = new Map<string, Client>();

export function assignGuild(guildId: string, client: Client): void {
  owners.set(guildId, client);
}

export function releaseGuild(guildId: string, client?: Client): void {
  if (!client || owners.get(guildId) === client) owners.delete(guildId);
}

export function servedBy(guildId: string): Client | undefined {
  return owners.get(guildId);
}

/** Retrouve l'ID de serveur concerne par les arguments d'un evenement discord.js. */
export function guildIdOf(args: unknown[]): string | null {
  for (const arg of args) {
    if (!arg || typeof arg !== "object") continue;
    const a = arg as { guildId?: unknown; guild?: { id?: unknown }; message?: { guildId?: unknown }; members?: unknown; id?: unknown; ownerId?: unknown };
    if (typeof a.guildId === "string") return a.guildId;
    if (a.guild && typeof a.guild.id === "string") return a.guild.id;
    if (a.message && typeof a.message.guildId === "string") return a.message.guildId;
    // Un objet Guild lui-meme (guildCreate, guildAuditLogEntryCreate...).
    if (typeof a.id === "string" && typeof a.ownerId === "string" && a.members) return a.id;
  }
  return null;
}

/**
 * Ce client doit-il traiter cet evenement ?
 * - client dedie : uniquement son serveur ;
 * - client principal : tout sauf les serveurs servis par un client dedie.
 */
export function shouldHandle(client: Client, dedicatedGuildId: string | null, args: unknown[]): boolean {
  const guildId = guildIdOf(args);
  if (dedicatedGuildId) return guildId === dedicatedGuildId;
  if (!guildId) return true;
  const owner = owners.get(guildId);
  return !owner || owner === client;
}
