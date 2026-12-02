import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDuration, parseDuration } from "../src/core/duration";
import { clearConfigCache, deepMerge, DEFAULT_GUILD_CONFIG, getGuildConfig, isModuleEnabled, updateGuildConfig } from "../src/core/guildConfig";
import { cancelTasks, dueTasks, registerTaskHandler, runDueTasks, scheduleTask } from "../src/core/scheduler";
import { db } from "../src/db";
import { LOCALES, normalizeLocale, t } from "../src/i18n";

test("parseDuration accepte les formats combines", () => {
  assert.equal(parseDuration("10m"), 10 * 60_000);
  assert.equal(parseDuration("1h30m"), 90 * 60_000);
  assert.equal(parseDuration("2j"), 2 * 86_400_000);
  assert.equal(parseDuration("1w"), 7 * 86_400_000);
  assert.equal(parseDuration(" 1h 5m "), 65 * 60_000);
});

test("parseDuration refuse les entrees invalides", () => {
  for (const bad of ["", "abc", "10", "0m", "5x", "1h abc", "m10"]) assert.equal(parseDuration(bad), null, bad);
});

test("formatDuration", () => {
  assert.equal(formatDuration(90 * 60_000), "1h 30m");
  assert.equal(formatDuration(86_400_000 + 5_000), "1j");
  assert.equal(formatDuration(0), "0s");
});

test("deepMerge fusionne les objets et remplace les tableaux", () => {
  const merged = deepMerge({ a: { b: 1, c: 2 }, list: [1, 2] }, { a: { c: 3 }, list: [9] });
  assert.deepEqual(merged, { a: { b: 1, c: 3 }, list: [9] });
});

test("la config de serveur part des valeurs par defaut et persiste les mises a jour", () => {
  const guildId = "100000000000000001";
  assert.deepEqual(getGuildConfig(guildId), DEFAULT_GUILD_CONFIG);
  updateGuildConfig(guildId, { modules: { logs: false }, logs: { channels: { voice: "200000000000000002" } } });
  clearConfigCache();
  const reloaded = getGuildConfig(guildId);
  assert.equal(reloaded.modules.logs, false);
  assert.equal(reloaded.modules.moderation, true);
  assert.equal(reloaded.logs.channels.voice, "200000000000000002");
  assert.equal(reloaded.logs.channels.messages, null);
  assert.equal(isModuleEnabled(guildId, "logs"), false);
  // La valeur par defaut ne doit jamais etre modifiee par une mise a jour.
  assert.equal(DEFAULT_GUILD_CONFIG.modules.logs, true);
});

test("le planificateur execute les taches echues et les supprime", async () => {
  const seen: unknown[] = [];
  registerTaskHandler("test.ok", async (task) => {
    seen.push(task.payload.value);
  });
  scheduleTask("test.ok", "g1", 1_000, { value: "a" });
  scheduleTask("test.ok", "g1", 10_000_000_000_000, { value: "futur" });
  await runDueTasks(2_000);
  assert.deepEqual(seen, ["a"]);
  assert.equal(dueTasks(2_000).length, 0);
  assert.equal(cancelTasks("test.ok", "g1", (p) => p.value === "futur"), 1);
});

test("une tache en echec est retentee plus tard", async () => {
  registerTaskHandler("test.fail", async () => {
    throw new Error("boom");
  });
  scheduleTask("test.fail", "g1", 1_000);
  await runDueTasks(2_000);
  const row = db().prepare("SELECT attempts, run_at FROM scheduled_tasks WHERE type = 'test.fail'").get() as { attempts: number; run_at: number };
  assert.equal(row.attempts, 1);
  assert.ok(row.run_at > 2_000);
  cancelTasks("test.fail", "g1", () => true);
});

test("i18n : interpolation et repli", () => {
  assert.equal(t("fr", "core.ping", { ws: 42 }), "🌙 Pong ! Latence : **42 ms**");
  assert.equal(t("en", "core.ping", { ws: 42 }), "🌙 Pong! Latency: **42 ms**");
  assert.equal(t("de", "mod.type.ban"), "Bannissement");
  assert.equal(t("fr", "cle.inconnue"), "cle.inconnue");
  assert.equal(normalizeLocale("en-US"), "en");
  assert.equal(normalizeLocale("es-ES"), "es");
  assert.equal(normalizeLocale("ja"), "fr");
});

test("i18n : toutes les langues ont exactement les memes cles", () => {
  const reference = Object.keys(LOCALES.fr).sort();
  for (const [code, dict] of Object.entries(LOCALES)) {
    assert.deepEqual(Object.keys(dict).sort(), reference, `cles differentes pour ${code}`);
  }
});
