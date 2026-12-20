import { getClient } from "../../bot/clientRef";
import { db } from "../../db";
import { registerTaskHandler, scheduleTask } from "../../core/scheduler";

const END_TASK = "community-season-end";

export interface Season {
  id: number;
  guildId: string;
  name: string;
  startsAt: number;
  endsAt: number;
  rewardCoins: number;
  rewardSecondCoins: number;
  rewardThirdCoins: number;
  status: "active" | "completed";
}

export interface SeasonScore {
  userId: string;
  xp: number;
  coins: number;
  work: number;
}

function convert(row: { id: number; guild_id: string; name: string; starts_at: number; ends_at: number; reward_coins: number; reward_second: number; reward_third: number; status: "active" | "completed" }): Season {
  return {
    id: row.id,
    guildId: row.guild_id,
    name: row.name,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    rewardCoins: row.reward_coins,
    rewardSecondCoins: row.reward_second,
    rewardThirdCoins: row.reward_third,
    status: row.status,
  };
}

export function activeSeason(guildId: string, now = Date.now()): Season | null {
  const row = db().prepare("SELECT * FROM community_seasons WHERE guild_id = ? AND status = 'active' AND starts_at <= ? AND ends_at > ? ORDER BY starts_at DESC LIMIT 1")
    .get(guildId, now, now) as Parameters<typeof convert>[0] | undefined;
  return row ? convert(row) : null;
}

export function createSeason(input: { guildId: string; name: string; durationDays: number; rewardCoins: number; rewardSecondCoins?: number; rewardThirdCoins?: number; now?: number }): Season {
  const now = input.now ?? Date.now();
  const rewardSecondCoins = input.rewardSecondCoins ?? 0;
  const rewardThirdCoins = input.rewardThirdCoins ?? 0;
  const validReward = (reward: number) => Number.isSafeInteger(reward) && reward >= 0 && reward <= 1_000_000;
  if (!input.name.trim() || !Number.isSafeInteger(input.durationDays) || input.durationDays < 7 || input.durationDays > 90 || !validReward(input.rewardCoins) || !validReward(rewardSecondCoins) || !validReward(rewardThirdCoins)) {
    throw new RangeError("Invalid season name, duration, or reward.");
  }
  const existing = db().prepare("SELECT id FROM community_seasons WHERE guild_id = ? AND status = 'active' AND ends_at > ?").get(input.guildId, now);
  if (existing) throw new Error("An active season already exists for this server.");
  const endsAt = now + input.durationDays * 86_400_000;
  const result = db().prepare("INSERT INTO community_seasons (guild_id, name, starts_at, ends_at, reward_coins, reward_second, reward_third) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(input.guildId, input.name.trim().slice(0, 60), now, endsAt, input.rewardCoins, rewardSecondCoins, rewardThirdCoins);
  const id = Number(result.lastInsertRowid);
  scheduleTask(END_TASK, input.guildId, endsAt, { seasonId: id });
  return {
    id,
    guildId: input.guildId,
    name: input.name.trim().slice(0, 60),
    startsAt: now,
    endsAt,
    rewardCoins: input.rewardCoins,
    rewardSecondCoins,
    rewardThirdCoins,
    status: "active",
  };
}

export function recordSeasonScore(guildId: string, userId: string, score: { xp?: number; coins?: number; work?: number }, now = Date.now()): void {
  const season = activeSeason(guildId, now);
  if (!season) return;
  db().prepare(`
    INSERT INTO seasonal_scores (guild_id, season_id, user_id, xp, coins, work)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, season_id, user_id) DO UPDATE SET
      xp = xp + excluded.xp,
      coins = coins + excluded.coins,
      work = work + excluded.work
  `).run(guildId, String(season.id), userId, Math.max(0, Math.trunc(score.xp ?? 0)), Math.max(0, Math.trunc(score.coins ?? 0)), Math.max(0, Math.trunc(score.work ?? 0)));
}

export function seasonLeaderboard(guildId: string, seasonId?: number, limit = 10): SeasonScore[] {
  const season = seasonId
    ? db().prepare("SELECT id FROM community_seasons WHERE guild_id = ? AND id = ?").get(guildId, seasonId) as { id: number } | undefined
    : activeSeason(guildId);
  if (!season) return [];
  return (db().prepare("SELECT user_id, xp, coins, work FROM seasonal_scores WHERE guild_id = ? AND season_id = ? ORDER BY xp DESC, coins DESC, work DESC LIMIT ?")
    .all(guildId, String(season.id), Math.max(1, Math.min(50, Math.trunc(limit)))) as { user_id: string; xp: number; coins: number; work: number }[])
    .map((row) => ({ userId: row.user_id, xp: row.xp, coins: row.coins, work: row.work }));
}

export function endSeason(seasonId: number, now = Date.now()): boolean {
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const season = database.prepare("SELECT * FROM community_seasons WHERE id = ? AND status = 'active' AND ends_at <= ?").get(seasonId, now) as Parameters<typeof convert>[0] | undefined;
    if (!season) {
      database.exec("COMMIT");
      return false;
    }
    database.prepare("UPDATE community_seasons SET status = 'completed' WHERE id = ? AND status = 'active'").run(seasonId);
    const winners = database.prepare("SELECT user_id FROM seasonal_scores WHERE guild_id = ? AND season_id = ? ORDER BY xp DESC, coins DESC, work DESC LIMIT 3")
      .all(season.guild_id, String(season.id)) as { user_id: string }[];
    const rewards = [season.reward_coins, season.reward_second, season.reward_third];
    winners.forEach((winner, index) => {
      const reward = rewards[index];
      if (!reward) return;
      database.prepare("INSERT OR IGNORE INTO economy (guild_id, user_id) VALUES (?, ?)").run(season.guild_id, winner.user_id);
      database.prepare("UPDATE economy SET balance = balance + ? WHERE guild_id = ? AND user_id = ?").run(reward, season.guild_id, winner.user_id);
    });
    database.exec("COMMIT");
    const guild = getClient()?.guilds.cache.get(season.guild_id);
    if (guild?.systemChannel) void guild.systemChannel.send(`🏁 La saison « ${season.name} » est terminée. Les récompenses du classement ont été créditées.`).catch(() => null);
    return true;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function setupSeasons(): void {
  registerTaskHandler(END_TASK, async (task) => {
    const seasonId = Number(task.payload.seasonId);
    if (!Number.isSafeInteger(seasonId) || !endSeason(seasonId)) throw new Error("Season end task is invalid or not yet due.");
  });
}
