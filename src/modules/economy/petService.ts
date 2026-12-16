import { db } from "../../db";
import { claimCooldown, getWallet, setBuff, trySpend, addBalance } from "./service";
import { FOODS, PETS, activeBuff, applyBuff, type Food, type PetSpec } from "./catalog";

const FOUR_HOURS = 4 * 60 * 60 * 1000;
const SIX_HOURS = 6 * 60 * 60 * 1000;

export interface Pet {
  guildId: string;
  userId: string;
  rank: number;
  name: string;
  level: number;
  xp: number;
  hunger: number;
  mood: number;
  updatedAt: number;
  lastFedAt: number;
  lastPlayedAt: number;
  lastCollectedAt: number;
}

export interface PetRead {
  pet: Pet | null;
  died: boolean;
  previousRank: number | null;
}

function fromRow(row: Record<string, unknown> | undefined): Pet | null {
  if (!row) return null;
  return {
    guildId: String(row.guild_id),
    userId: String(row.user_id),
    rank: Number(row.rank),
    name: String(row.name),
    level: Number(row.level),
    xp: Number(row.xp),
    hunger: Number(row.hunger),
    mood: Number(row.mood),
    updatedAt: Number(row.updated_at),
    lastFedAt: Number(row.last_fed_at),
    lastPlayedAt: Number(row.last_played_at),
    lastCollectedAt: Number(row.last_collected_at),
  };
}

function rawPet(guildId: string, userId: string): Pet | null {
  return fromRow(db().prepare("SELECT * FROM pets WHERE guild_id = ? AND user_id = ?").get(guildId, userId) as Record<string, unknown> | undefined);
}

export function getPet(guildId: string, userId: string, now = Date.now()): PetRead {
  const pet = rawPet(guildId, userId);
  if (!pet) return { pet: null, died: false, previousRank: null };
  const hungerPeriods = Math.floor(Math.max(0, now - pet.lastFedAt) / FOUR_HOURS);
  const moodPeriods = Math.floor(Math.max(0, now - pet.lastPlayedAt) / FOUR_HOURS);
  if (!hungerPeriods && !moodPeriods) return { pet, died: false, previousRank: null };
  const hunger = Math.max(0, pet.hunger - hungerPeriods * 25);
  const mood = Math.max(0, pet.mood - moodPeriods * 25);
  if (hunger === 0 || mood === 0) {
    const previousRank = pet.rank;
    const lower = PETS[pet.rank - 2];
    if (!lower) {
      db().prepare("DELETE FROM pets WHERE guild_id = ? AND user_id = ?").run(guildId, userId);
      return { pet: null, died: true, previousRank };
    }
    db()
      .prepare(
        "UPDATE pets SET rank = ?, name = ?, level = 1, xp = 0, hunger = 100, mood = 100, updated_at = ?, last_fed_at = ?, last_played_at = ?, last_collected_at = ? WHERE guild_id = ? AND user_id = ?",
      )
      .run(lower.rank, lower.name, now, now, now, now, guildId, userId);
    return { pet: rawPet(guildId, userId), died: true, previousRank };
  }
  const updatedAt = now;
  const lastFedAt = pet.lastFedAt + hungerPeriods * FOUR_HOURS;
  const lastPlayedAt = pet.lastPlayedAt + moodPeriods * FOUR_HOURS;
  db()
    .prepare("UPDATE pets SET hunger = ?, mood = ?, updated_at = ?, last_fed_at = ?, last_played_at = ? WHERE guild_id = ? AND user_id = ?")
    .run(hunger, mood, updatedAt, lastFedAt, lastPlayedAt, guildId, userId);
  return { pet: { ...pet, hunger, mood, updatedAt, lastFedAt, lastPlayedAt }, died: false, previousRank: null };
}

export function nextPetRank(guildId: string, userId: string): number {
  return (rawPet(guildId, userId)?.rank ?? 0) + 1;
}

export function adoptPet(guildId: string, userId: string, now = Date.now()): PetSpec | null {
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const rank = nextPetRank(guildId, userId);
    const spec = PETS[rank - 1];
    if (!spec || !trySpend(guildId, userId, spec.price)) {
      database.exec("ROLLBACK");
      return null;
    }
    database
      .prepare(
        `INSERT INTO pets (guild_id, user_id, rank, name, level, xp, hunger, mood, updated_at, last_fed_at, last_played_at, last_collected_at)
         VALUES (?, ?, ?, ?, 1, 0, 100, 100, ?, ?, ?, ?)
         ON CONFLICT(guild_id, user_id) DO UPDATE SET rank = excluded.rank, name = excluded.name, level = 1, xp = 0,
           hunger = 100, mood = 100, updated_at = excluded.updated_at, last_fed_at = excluded.last_fed_at,
           last_played_at = excluded.last_played_at, last_collected_at = excluded.last_collected_at`,
      )
      .run(guildId, userId, spec.rank, spec.name, now, now, now, now);
    database.exec("COMMIT");
    return spec;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function renamePet(guildId: string, userId: string, name: string): boolean {
  const normalized = name.trim().replace(/\s+/g, " ");
  if (!normalized || normalized.length > 32) return false;
  const result = db().prepare("UPDATE pets SET name = ? WHERE guild_id = ? AND user_id = ?").run(normalized, guildId, userId);
  return Number(result.changes) > 0;
}

function addPetXp(pet: Pet, amount: number): Pet {
  let level = pet.level;
  let xp = pet.xp + amount;
  while (level < 20 && xp >= level * 100) {
    xp -= level * 100;
    level++;
  }
  if (level === 20) xp = Math.min(xp, 1999);
  return { ...pet, level, xp };
}

export function feedPet(guildId: string, userId: string, food: Food, now = Date.now()): { pet: Pet | null; cooldownUntil: number | null } {
  const read = getPet(guildId, userId, now);
  if (!read.pet || food.rank > read.pet.rank) return { pet: null, cooldownUntil: null };
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const inventory = database.prepare("UPDATE inventory SET quantity = quantity - 1 WHERE guild_id = ? AND user_id = ? AND item_id = ? AND quantity > 0").run(guildId, userId, food.id);
    if (!Number(inventory.changes)) {
      database.exec("ROLLBACK");
      return { pet: null, cooldownUntil: null };
    }
    const wallet = getWallet(guildId, userId);
    const cooldown = Math.floor(FOUR_HOURS * (activeBuff(wallet, now)?.type === "cooldown" ? 0.95 : 1));
    const blockedUntil = claimCooldown(guildId, userId, "pet-feed", cooldown, now);
    if (blockedUntil) {
      database.exec("ROLLBACK");
      return { pet: null, cooldownUntil: blockedUntil };
    }
    const next = addPetXp({ ...read.pet, hunger: 100, updatedAt: now, lastFedAt: now }, 20 + food.rank * 10);
    database.prepare("UPDATE pets SET hunger = 100, xp = ?, level = ?, updated_at = ?, last_fed_at = ? WHERE guild_id = ? AND user_id = ?").run(next.xp, next.level, now, now, guildId, userId);
    setBuff(guildId, userId, food.buff, food.percent, now + food.durationMs, food.uses ?? 0);
    database.exec("COMMIT");
    return { pet: next, cooldownUntil: null };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function playWithPet(guildId: string, userId: string, now = Date.now()): { pet: Pet | null; cooldownUntil: number | null } {
  const read = getPet(guildId, userId, now);
  if (!read.pet) return { pet: null, cooldownUntil: null };
  const wallet = getWallet(guildId, userId);
  const cooldown = Math.floor(FOUR_HOURS * (activeBuff(wallet, now)?.type === "cooldown" ? 0.95 : 1));
  const blockedUntil = claimCooldown(guildId, userId, "pet-play", cooldown, now);
  if (blockedUntil) return { pet: null, cooldownUntil: blockedUntil };
  const next = addPetXp({ ...read.pet, mood: 100, updatedAt: now, lastPlayedAt: now }, 25);
  db().prepare("UPDATE pets SET mood = 100, xp = ?, level = ?, updated_at = ?, last_played_at = ? WHERE guild_id = ? AND user_id = ?").run(next.xp, next.level, now, now, guildId, userId);
  return { pet: next, cooldownUntil: null };
}

export function petIncome(pet: Pet, now = Date.now()): number {
  const fullHours = Math.floor(Math.max(0, now - pet.lastCollectedAt) / 3_600_000);
  const spec = PETS[pet.rank - 1];
  return spec ? Math.floor(fullHours * spec.baseIncome * (1 + pet.level * 0.15)) : 0;
}

export function collectPetIncome(guildId: string, userId: string, now = Date.now()): { amount: number; cooldownUntil: number | null; hunger: number | null } {
  const read = getPet(guildId, userId, now);
  if (!read.pet) return { amount: 0, cooldownUntil: null, hunger: null };
  if (read.pet.hunger <= 30) return { amount: 0, cooldownUntil: null, hunger: read.pet.hunger };
  const wallet = getWallet(guildId, userId);
  const cooldown = Math.floor(SIX_HOURS * (activeBuff(wallet, now)?.type === "cooldown" ? 0.95 : 1));
  const blockedUntil = claimCooldown(guildId, userId, "pet-collect", cooldown, now);
  if (blockedUntil) return { amount: 0, cooldownUntil: blockedUntil, hunger: read.pet.hunger };
  const buff = activeBuff(wallet, now);
  const petBonus = buff?.type === "pet_income" ? buff.percent : 0;
  const fullHours = Math.floor(Math.max(0, now - read.pet.lastCollectedAt) / 3_600_000);
  const amount = applyBuff(Math.floor(fullHours * PETS[read.pet.rank - 1].baseIncome * (1 + read.pet.level * 0.15) * (1 + petBonus / 100)), buff, "all_gains");
  if (fullHours > 0) db().prepare("UPDATE pets SET last_collected_at = last_collected_at + ? WHERE guild_id = ? AND user_id = ?").run(fullHours * 3_600_000, guildId, userId);
  if (amount > 0) addBalance(guildId, userId, amount);
  return { amount, cooldownUntil: null, hunger: read.pet.hunger };
}

export function foodByName(name: string): Food | undefined {
  const query = name.trim().toLocaleLowerCase("fr");
  return FOODS.find((food) => food.id === query || food.name.toLocaleLowerCase("fr") === query || food.name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase() === query.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase());
}

export function petByRank(rank: number): PetSpec | undefined {
  return PETS[rank - 1];
}
