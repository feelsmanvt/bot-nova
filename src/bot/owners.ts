import { config } from "../config";

/** Createur / proprietaire du bot (OWNER_IDS) : peut utiliser toutes les commandes partout, permissions ou non. */
export function isBotOwner(userId: string): boolean {
  return config.ownerIds.includes(userId);
}
