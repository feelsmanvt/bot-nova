import { moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import type { LevelFormula } from "./service";

export interface LevelsConfig {
  messageXpMin: number;
  messageXpMax: number;
  cooldownSeconds: number;
  voiceXpPerMinute: number;
  /** Pas d'XP vocale si le membre est muet, sourd ou seul dans le salon (anti-AFK). */
  voiceAntiAfk: boolean;
  excludedChannels: string[];
  excludedRoles: string[];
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
  excludedRoles: [],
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
