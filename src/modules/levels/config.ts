import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import type { LevelFormula } from "./service";

export interface LevelsConfig {
  messageXpMin: number;
  messageXpMax: number;
  cooldownSeconds: number;
  voiceXpPerMinute: number;
  /** Pas d'XP vocale si le membre est muet, sourd ou seul dans le salon (anti-AFK). */
  voiceAntiAfk: boolean;
  /** Liste de salons ; "exclude" : pas d'XP dans ces salons, "include" : XP seulement dans ces salons. */
  excludedChannels: string[];
  channelsMode: "include" | "exclude";
  /** Liste de roles ; "exclude" : ces roles ne gagnent pas d'XP, "include" : seuls ces roles en gagnent. */
  excludedRoles: string[];
  rolesMode: "include" | "exclude";
  multipliers: { roleId: string | null; multiplier: number }[];
  formula: LevelFormula;
  rewards: { level: number; roleId: string | null }[];
  /** true : on garde tous les roles-recompenses ; false : seul le plus haut est garde. */
  stackRewards: boolean;
  announce: { mode: "same" | "channel" | "dm" | "off"; channelId: string | null; message: string };
  prestige: { enabled: boolean; maxLevel: number; roleId: string | null };
  card: { color: number; background: string };
}

registerModuleDefaults("levels", {
  messageXpMin: 15,
  messageXpMax: 25,
  cooldownSeconds: 60,
  voiceXpPerMinute: 8,
  voiceAntiAfk: true,
  excludedChannels: [],
  channelsMode: "exclude",
  excludedRoles: [],
  rolesMode: "exclude",
  multipliers: [],
  formula: { a: 5, b: 50, c: 100 },
  rewards: [],
  stackRewards: true,
  announce: { mode: "same", channelId: null, message: "🌙 {user} passe au niveau **{level}** !" },
  prestige: { enabled: false, maxLevel: 50, roleId: null },
  card: { color: 0xc8ccd4, background: "" },
} satisfies LevelsConfig);

export const levelsConfig = (guildId: string) => moduleConfig<LevelsConfig>(guildId, "levels");
export const levelsFormula = (guildId: string): LevelFormula => levelsConfig(guildId).formula;

/**
 * Le membre gagne-t-il de l'XP ici ? `channelIds` : salon (et salon parent pour un fil).
 * Une liste vide ne restreint rien, quel que soit le mode.
 */
export function xpAllowed(channelIds: (string | null | undefined)[], roleIds: string[], cfg: Pick<LevelsConfig, "excludedChannels" | "channelsMode" | "excludedRoles" | "rolesMode">): boolean {
  const channels = channelIds.filter((id): id is string => !!id);
  if (cfg.excludedChannels.length) {
    const listed = channels.some((id) => cfg.excludedChannels.includes(id));
    if ((cfg.channelsMode ?? "exclude") === "exclude" ? listed : !listed) return false;
  }
  if (cfg.excludedRoles.length) {
    const has = roleIds.some((id) => cfg.excludedRoles.includes(id));
    if ((cfg.rolesMode ?? "exclude") === "exclude" ? has : !has) return false;
  }
  return true;
}
