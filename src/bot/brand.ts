import { getClient } from "./clientRef";

/** Nom de repli tant que le bot n'est pas connecte a Discord. */
export const FALLBACK_BOT_NAME = "Nova";
const FALLBACK_AVATAR = "/public/img/nocturne-256.png";

/**
 * Nom officiel du bot : celui de son compte Discord, lu en direct.
 * Changer le nom dans le portail developpeur suffit, rien n'est code en dur.
 */
export function botName(): string {
  return getClient()?.user?.username ?? FALLBACK_BOT_NAME;
}

/** Photo de profil actuelle du bot (suit les changements faits sur Discord). */
export function botAvatar(size: 64 | 128 | 256 | 512 | 1024 = 256): string {
  return getClient()?.user?.displayAvatarURL({ extension: "png", size }) ?? FALLBACK_AVATAR;
}
