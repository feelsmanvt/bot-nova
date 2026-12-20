import { isModuleEnabled } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { db } from "../../db";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";
import { addXp } from "../levels/service";
import { levelsConfig } from "../levels/config";
import { rewardBalance } from "../economy/service";
import type { Guild } from "discord.js";
import { registerStrings } from "../../i18n";

registerStrings({
  fr: { "module.communitygoals": "Événements collectifs" },
  en: { "module.communitygoals": "Community goals" },
  es: { "module.communitygoals": "Objetivos comunitarios" },
});

export type CommunityGoalKind = "messages" | "quiz";

export interface CommunityGoal {
  id: number;
  guildId: string;
  kind: CommunityGoalKind;
  title: string;
  target: number;
  progress: number;
  channelId: string | null;
  excludedChannels: string[];
  rewardCoins: number;
  rewardXp: number;
  startsAt: number;
  endsAt: number;
  status: "active" | "completed" | "expired";
}

interface GoalRow {
  id: number;
  guild_id: string;
  kind: CommunityGoalKind;
  title: string;
  target: number;
  progress: number;
  channel_id: string | null;
  excluded_channels: string;
  reward_coins: number;
  reward_xp: number;
  starts_at: number;
  ends_at: number;
  status: "active" | "completed" | "expired";
  last_notice: number;
}

function convert(row: GoalRow): CommunityGoal {
  return {
    id: row.id,
    guildId: row.guild_id,
    kind: row.kind,
    title: row.title,
    target: row.target,
    progress: row.progress,
    channelId: row.channel_id,
    excludedChannels: JSON.parse(row.excluded_channels) as string[],
    rewardCoins: row.reward_coins,
    rewardXp: row.reward_xp,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: row.status,
  };
}

export function createCommunityGoal(input: {
  guildId: string;
  kind: CommunityGoalKind;
  title: string;
  target: number;
  channelId: string;
  excludedChannels: string[];
  rewardCoins: number;
  rewardXp: number;
  durationHours: number;
  now?: number;
}): CommunityGoal {
  if (!input.title.trim() || !Number.isSafeInteger(input.target) || input.target < 10 || input.target > 100_000
    || !Number.isSafeInteger(input.durationHours) || input.durationHours < 1 || input.durationHours > 720
    || !Number.isSafeInteger(input.rewardCoins) || input.rewardCoins < 0 || input.rewardCoins > 1_000_000
    || !Number.isSafeInteger(input.rewardXp) || input.rewardXp < 0 || input.rewardXp > 100_000) {
    throw new RangeError("Invalid community goal settings.");
  }
  const now = input.now ?? Date.now();
  const activeCount = (db().prepare("SELECT COUNT(*) AS count FROM community_goals WHERE guild_id = ? AND status = 'active' AND ends_at > ?").get(input.guildId, now) as { count: number }).count;
  if (activeCount >= 5) throw new RangeError("At most five community goals may be active.");
  const result = db().prepare(`
    INSERT INTO community_goals
      (guild_id, kind, title, target, channel_id, excluded_channels, reward_coins, reward_xp, starts_at, ends_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(input.guildId, input.kind, input.title.trim().slice(0, 80), input.target, input.channelId, JSON.stringify([...new Set(input.excludedChannels)]),
    input.rewardCoins, input.rewardXp, now, now + input.durationHours * 3_600_000);
  return convert(db().prepare("SELECT * FROM community_goals WHERE id = ?").get(Number(result.lastInsertRowid)) as unknown as GoalRow);
}

export function listCommunityGoals(guildId: string, now = Date.now()): CommunityGoal[] {
  db().prepare("UPDATE community_goals SET status = 'expired' WHERE guild_id = ? AND status = 'active' AND ends_at <= ?").run(guildId, now);
  return (db().prepare("SELECT * FROM community_goals WHERE guild_id = ? ORDER BY starts_at DESC LIMIT 50").all(guildId) as unknown as GoalRow[]).map(convert);
}

async function postProgress(guild: Guild, goal: CommunityGoal, completed: boolean): Promise<void> {
  if (!goal.channelId) return;
  const channel = guild.channels.cache.get(goal.channelId);
  if (!channel?.isTextBased()) {
    logger.warn(`Salon d'annonce d'objectif indisponible sur ${guild.id}/${goal.channelId}.`);
    return;
  }
  const text = completed
    ? `🎉 Objectif communautaire atteint : **${goal.title}** (${goal.progress}/${goal.target}). Récompenses créditées aux participants : ${goal.rewardCoins} pièces et ${goal.rewardXp} XP chacun.`
    : `🎯 **${goal.title}** — ${goal.progress}/${goal.target} ${goal.kind === "messages" ? "messages" : "bonnes réponses au quiz"}.`;
  try {
    await channel.send({ content: text, allowedMentions: { parse: [] } });
  } catch (error) {
    logger.warn(`Annonce de progression impossible pour l'objectif ${goal.id}:`, (error as Error).message);
  }
}

export async function recordCommunityGoalActivity(guild: Guild, userId: string, kind: CommunityGoalKind, sourceChannelId: string | null, now = Date.now()): Promise<void> {
  if (!isModuleEnabled(guild.id, "communitygoals")) return;
  const database = db();
  database.prepare("UPDATE community_goals SET status = 'expired' WHERE guild_id = ? AND status = 'active' AND ends_at <= ?").run(guild.id, now);
  const rows = database.prepare("SELECT * FROM community_goals WHERE guild_id = ? AND kind = ? AND status = 'active' AND starts_at <= ? AND ends_at > ?")
    .all(guild.id, kind, now, now) as unknown as GoalRow[];
  for (const row of rows) {
    const goal = convert(row);
    if (sourceChannelId && goal.excludedChannels.includes(sourceChannelId)) continue;
    database.exec("BEGIN IMMEDIATE");
    let updatedGoal: CommunityGoal | null = null;
    let completed = false;
    let shouldNotify = false;
    let participants: string[] = [];
    try {
      database.prepare("INSERT OR IGNORE INTO community_goal_members (goal_id, user_id) VALUES (?, ?)").run(goal.id, userId);
      const participation = database.prepare(`
        UPDATE community_goal_members SET progress = progress + 1, last_at = ?
        WHERE goal_id = ? AND user_id = ? AND last_at <= ?
      `).run(now, goal.id, userId, now - 30_000);
      if (!Number(participation.changes)) {
        database.exec("COMMIT");
        continue;
      }
      const current = database.prepare("SELECT progress, last_notice FROM community_goals WHERE id = ? AND status = 'active'").get(goal.id) as { progress: number; last_notice: number } | undefined;
      if (!current) {
        database.exec("COMMIT");
        continue;
      }
      database.prepare("UPDATE community_goals SET progress = MIN(target, progress + 1) WHERE id = ?").run(goal.id);
      const after = database.prepare("SELECT * FROM community_goals WHERE id = ?").get(goal.id) as unknown as GoalRow;
      updatedGoal = convert(after);
      const newBucket = Math.floor((updatedGoal.progress / goal.target) * 10);
      completed = updatedGoal.progress >= updatedGoal.target;
      shouldNotify = completed || newBucket > current.last_notice;
      if (completed) {
        database.prepare("UPDATE community_goals SET status = 'completed' WHERE id = ? AND status = 'active'").run(goal.id);
        participants = (database.prepare("SELECT user_id FROM community_goal_members WHERE goal_id = ? AND progress > 0").all(goal.id) as { user_id: string }[]).map((participant) => participant.user_id);
      }
      if (shouldNotify) database.prepare("UPDATE community_goals SET last_notice = ? WHERE id = ?").run(newBucket, goal.id);
      if (completed) {
        const formula = levelsConfig(guild.id).formula;
        for (const participantId of participants) {
          if (goal.rewardCoins > 0) rewardBalance(guild.id, participantId, goal.rewardCoins);
          if (goal.rewardXp > 0) addXp(guild.id, participantId, goal.rewardXp, formula);
        }
      }
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
    if (updatedGoal && shouldNotify) await postProgress(guild, updatedGoal, completed);
  }
}

export const communityGoalsModule: BotModule = {
  id: "communitygoals",
  name: "Événements collectifs",
  description: "Objectifs communautaires limités dans le temps, messages et bonnes réponses aux quiz.",
  toggleable: true,
  commands: [],
  events: [
    defineEvent({
      event: "messageCreate",
      async run(_client, message) {
        if (!message.inGuild() || message.author.bot) return;
        await recordCommunityGoalActivity(message.guild, message.author.id, "messages", message.channelId);
      },
    }),
  ],
};
