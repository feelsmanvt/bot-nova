import { test } from "node:test";
import assert from "node:assert/strict";
import { addBalance, addItem, consumeBuffUse, deposit, getInventory, getWallet, nextDailyStreak, rewardBalance, setBuff, trySpend, updateJob, withdraw } from "../src/modules/economy/service";
import { riskySuccessChance } from "../src/modules/economy/advanced";
import { FOODS, JOBS, PETS, workTipBonus } from "../src/modules/economy/catalog";
import { adoptPet, collectPetIncome, feedPet, getPet, petIncome } from "../src/modules/economy/petService";
import { answerCompanyInvite, companyOf, companyWork, createCompany, createCompanyInvite, payCompanyEmployee, upgradeCompany } from "../src/modules/economy/companyService";
import { addXp, prestigeReset, xpLeaderboard } from "../src/modules/levels/service";
import { levelsFormula } from "../src/modules/levels/config";

test("banque, cooldowns et récompenses buffées gardent des soldes cohérents", () => {
  const guildId = "economy-bank-test";
  const userId = "bank-user";
  const now = 1_700_000_000_000;

  addBalance(guildId, userId, 500);
  assert.equal(deposit(guildId, userId, "all"), 500);
  assert.deepEqual([getWallet(guildId, userId).balance, getWallet(guildId, userId).bankBalance], [0, 500]);
  assert.equal(deposit(guildId, userId, 1), 0);
  assert.equal(withdraw(guildId, userId, 200), 200);
  assert.deepEqual([getWallet(guildId, userId).balance, getWallet(guildId, userId).bankBalance], [200, 300]);

  setBuff(guildId, userId, "all_gains", 25, now + 1_000);
  assert.equal(rewardBalance(guildId, userId, 100, now), 125);
  assert.equal(rewardBalance(guildId, userId, 100, now + 1_000), 100);
  assert.equal(getWallet(guildId, userId).balance, 425);
  assert.equal(trySpend(guildId, userId, 426), false);
  assert.equal(nextDailyStreak(now - 24 * 60 * 60 * 1000, 3, now), 4);
  setBuff(guildId, userId, "daily", 20, now + 60_000, 1);
  consumeBuffUse(guildId, userId, ["work"], now);
  assert.equal(getWallet(guildId, userId).buffUses, 1, "un buff quotidien ne doit pas être consommé par +work");
  consumeBuffUse(guildId, userId, ["daily"], now);
  assert.equal(getWallet(guildId, userId).buffUses, 0);

  const jobGuild = "economy-job-no-wallet-test";
  const jobUser = "job-user";
  addXp(jobGuild, jobUser, 500, levelsFormula(jobGuild));
  assert.equal(getWallet(jobGuild, jobUser).jobId, 1);
  updateJob(jobGuild, jobUser, 2);
  assert.equal(getWallet(jobGuild, jobUser).jobId, 2, "la candidature doit créer le portefeuille manquant");

  const leaderboardGuild = "economy-xp-leaderboard-test";
  addXp(leaderboardGuild, "prestiged-user", 200, levelsFormula(leaderboardGuild));
  prestigeReset(leaderboardGuild, "prestiged-user");
  addXp(leaderboardGuild, "prestiged-user", 100, levelsFormula(leaderboardGuild));
  addXp(leaderboardGuild, "higher-xp-user", 150, levelsFormula(leaderboardGuild));
  assert.deepEqual(xpLeaderboard(leaderboardGuild).map((row) => row.userId), ["higher-xp-user", "prestiged-user"]);

  assert.equal(JOBS.length, 25);
  assert.equal(PETS.length, 12);
  assert.equal(riskySuccessChance(95, 15), 100);
  assert.equal(riskySuccessChance(5, -20), 0);
  assert.equal(workTipBonus(JOBS[14], 200, null, 24), 20);
  assert.equal(workTipBonus(JOBS[14], 200, { type: "tips", percent: 15 }, 24), 23);
  assert.equal(workTipBonus(JOBS[14], 200, null, 25), 0);
  assert.equal(workTipBonus(JOBS[13], 200, { type: "tips", percent: 15 }, 0), 0);
  assert.throws(() => updateJob(guildId, userId, 26), RangeError);
});

test("animaux : achat séquentiel, nourriture, revenus, dégradation et mort", () => {
  const guildId = "economy-pet-test";
  const userId = "pet-user";
  const progressionUserId = "pet-progression-user";
  const now = 1_700_000_000_000;
  addBalance(guildId, userId, 2_000);
  addBalance(guildId, progressionUserId, 10_000);

  assert.equal(adoptPet(guildId, userId, now)?.rank, 1);
  assert.equal(adoptPet(guildId, progressionUserId, now)?.rank, 1);
  assert.equal(adoptPet(guildId, progressionUserId, now)?.rank, 2);
  assert.equal(adoptPet(guildId, progressionUserId, now)?.rank, 3);
  assert.equal(adoptPet(guildId, progressionUserId, now)?.rank, 4);
  assert.equal(adoptPet(guildId, progressionUserId, now)?.rank, 5);
  assert.equal(adoptPet(guildId, progressionUserId, now)?.rank, 6);
  assert.equal(adoptPet(guildId, progressionUserId, now + 1), null);
  assert.equal(getWallet(guildId, userId).balance, 1_500);

  const pet = getPet(guildId, userId, now).pet!;
  assert.equal(petIncome(pet, now + 60 * 60 * 1000), 11);
  addItem(guildId, userId, FOODS[0].id);
  const fed = feedPet(guildId, userId, FOODS[0], now);
  assert.equal(fed.pet?.hunger, 100);
  assert.equal(getWallet(guildId, userId).buffType, "work");
  assert.deepEqual(getInventory(guildId, userId), []);

  setBuff(guildId, userId, "pet_income", 10, now + 2 * 60 * 60 * 1000);
  assert.equal(collectPetIncome(guildId, userId, now + 60 * 60 * 1000).amount, 12);
  assert.equal(collectPetIncome(guildId, userId, now + 2 * 60 * 60 * 1000).cooldownUntil, now + 7 * 60 * 60 * 1000);

  addItem(guildId, userId, FOODS[0].id);
  const blockedFeed = feedPet(guildId, userId, FOODS[0], now + 60 * 60 * 1000);
  assert.equal(blockedFeed.cooldownUntil, now + 4 * 60 * 60 * 1000);
  assert.equal(getInventory(guildId, userId)[0]?.quantity, 1);

  const decayed = getPet(guildId, userId, now + 4 * 60 * 60 * 1000).pet!;
  assert.equal(decayed.hunger, 75);
  assert.equal(decayed.mood, 75);
  assert.equal(getPet(guildId, userId, now + 4 * 60 * 60 * 1000).pet?.hunger, 75);
  assert.deepEqual(collectPetIncome(guildId, userId, now + 12 * 60 * 60 * 1000), { amount: 0, cooldownUntil: null, hunger: 25 });
  assert.equal(getPet(guildId, userId, now + 16 * 60 * 60 * 1000).died, true);
  assert.equal(getPet(guildId, userId, now + 16 * 60 * 60 * 1000).pet, null);
});

test("entreprises : adhésion unique, invitations, progression et plafond salarial", () => {
  const guildId = "economy-company-test";
  const ceoId = "company-ceo";
  const employeeId = "company-employee";
  const now = 1_700_000_000_000;
  addBalance(guildId, ceoId, 10_000);
  assert.equal(createCompany(guildId, ceoId, "Étoile", now), "ok");
  assert.equal(getWallet(guildId, ceoId).balance, 5_000);
  assert.equal(createCompany(guildId, ceoId, "Autre", now), "member");

  const invite = createCompanyInvite(guildId, ceoId, employeeId, now)!;
  assert.ok(invite);
  assert.equal(answerCompanyInvite(invite.id, guildId, employeeId, true, now), "accepted");
  assert.equal(companyOf(guildId, employeeId)?.memberRole, "employee");
  assert.equal(createCompany(guildId, employeeId, "Autre", now), "member");

  const work = companyWork(guildId, employeeId, 6_000, now);
  assert.equal(work.earned, 6_000);
  assert.equal(upgradeCompany(guildId, ceoId).level, 2);
  const companyWorked = companyWork(guildId, ceoId, 1_000, now + 3 * 60 * 60 * 1000, 0.95);
  assert.equal(companyWorked.earned, 1_150);
  const companyCooldown = companyWork(guildId, ceoId, 1_000, now + 3 * 60 * 60 * 1000 + 1, 0.95);
  assert.equal(companyCooldown.cooldownUntil, now + 3 * 60 * 60 * 1000 + Math.floor(3 * 60 * 60 * 1000 * 0.95));
  assert.equal(payCompanyEmployee(guildId, ceoId, employeeId, 216), "limit");
  assert.equal(payCompanyEmployee(guildId, ceoId, employeeId, 215), "ok");
  assert.equal(getWallet(guildId, employeeId).balance, 215);

  const expired = createCompanyInvite(guildId, ceoId, "expired-employee", now + 4 * 60 * 60 * 1000)!;
  assert.ok(expired);
  assert.equal(answerCompanyInvite(expired.id, guildId, "expired-employee", true, expired.expiresAt), "expired");
});
