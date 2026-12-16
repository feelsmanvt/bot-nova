import type { Guild } from "discord.js";
import { db } from "../../db";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { contextFor } from "../../bot/context";
import { rewardBalance } from "../economy/service";
import { addXp } from "../levels/service";
import { levelsFormula } from "../levels/config";

export type QuestType = "messages" | "voice" | "bumps";

export interface Quest {
  id: string;
  name: string;
  type: QuestType;
  target: number;
  period: "daily" | "weekly";
  coins: number;
  xp: number;
}

export interface QuestsConfig {
  announceChannelId: string | null;
  quests: Quest[];
}

registerModuleDefaults("quests", {
  announceChannelId: null,
  quests: [
    { id: "msg20", name: "Bavard du jour", type: "messages", target: 20, period: "daily", coins: 100, xp: 50 },
    { id: "voc30", name: "Veilleur de nuit", type: "voice", target: 30, period: "daily", coins: 150, xp: 75 },
    { id: "msg200", name: "Pilier de la semaine", type: "messages", target: 200, period: "weekly", coins: 800, xp: 400 },
  ],
} satisfies QuestsConfig);

/** Cle de periode : "2026-12-02" (jour) ou "2026-W49" (semaine ISO). */
export function periodKey(period: Quest["period"], date = new Date()): string {
  if (period === "daily") return date.toISOString().slice(0, 10);
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function questProgress(guildId: string, userId: string, quest: Quest, now = new Date()): { progress: number; completed: boolean } {
  const row = db()
    .prepare("SELECT progress, completed FROM quest_progress WHERE guild_id = ? AND user_id = ? AND quest_id = ? AND period = ?")
    .get(guildId, userId, quest.id, periodKey(quest.period, now)) as { progress: number; completed: number } | undefined;
  return { progress: row?.progress ?? 0, completed: row?.completed === 1 };
}

/**
 * Fait avancer les quetes d'un type. Renvoie les quetes terminees a cet instant
 * (recompenses deja versees).
 */
export function advanceQuests(guildId: string, userId: string, type: QuestType, amount: number, now = new Date()): Quest[] {
  if (!isModuleEnabled(guildId, "quests")) return [];
  const done: Quest[] = [];
  for (const quest of moduleConfig<QuestsConfig>(guildId, "quests").quests.filter((q) => q.type === type && q.target > 0)) {
    const key = periodKey(quest.period, now);
    db()
      .prepare(
        "INSERT INTO quest_progress (guild_id, user_id, quest_id, period, progress) VALUES (?, ?, ?, ?, ?) ON CONFLICT(guild_id, user_id, quest_id, period) DO UPDATE SET progress = progress + excluded.progress",
      )
      .run(guildId, userId, quest.id, key, amount);
    const state = questProgress(guildId, userId, quest, now);
    if (!state.completed && state.progress >= quest.target) {
      const claimed = db()
        .prepare("UPDATE quest_progress SET completed = 1 WHERE guild_id = ? AND user_id = ? AND quest_id = ? AND period = ? AND completed = 0")
        .run(guildId, userId, quest.id, key);
      if (Number(claimed.changes) === 0) continue;
      if (quest.coins) rewardBalance(guildId, userId, quest.coins);
      if (quest.xp) addXp(guildId, userId, quest.xp, levelsFormula(guildId));
      done.push(quest);
    }
  }
  return done;
}

/** Version avec annonce dans le salon configure. */
export function progressQuest(guild: Guild, userId: string, type: QuestType, amount: number): void {
  const done = advanceQuests(guild.id, userId, type, amount);
  if (!done.length) return;
  const channelId = moduleConfig<QuestsConfig>(guild.id, "quests").announceChannelId;
  const channel = channelId ? guild.channels.cache.get(channelId) : null;
  if (!channel?.isTextBased()) return;
  const { t } = contextFor(guild.id);
  for (const q of done) {
    void channel.send({ content: t("quests.done", { user: `<@${userId}>`, quest: q.name, coins: q.coins, xp: q.xp }), allowedMentions: { users: [userId] } }).catch(() => null);
  }
}
