import type { Client } from "discord.js";

let current: Client | null = null;

/** Reference globale au client Discord, pour les taches planifiees et le dashboard web. */
export function setClient(client: Client): void {
  current = client;
}

export function getClient(): Client | null {
  return current;
}
