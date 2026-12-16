import { test } from "node:test";
import assert from "node:assert/strict";
import { commands } from "../src/bot/registry";
import { lastPings, recordPings } from "../src/modules/core/historyCommands";
import { altBanText } from "../src/modules/verification/altGuard";
import { JOBS, WORK_LINES } from "../src/modules/economy/catalog";

test("Nova #2 : les commandes portent les noms du cahier des charges, sans les anciens", () => {
  const wanted = ["bal", "dep", "ret", "pay", "argent-top", "top-argent", "work-top", "xp-top", "daily", "weekly", "work", "rob", "robbank", "kill",
    "pets-shop", "adopter", "renommer-animal", "pets", "inv", "feed", "play", "recolter",
    "ent-creer", "ent-inviter", "ent-travailler", "ent-up", "ent-payer", "ent-info", "ent-top", "ent-virer", "ent-quitter",
    "boutique", "acheter", "addmoney", "removemoney", "eco-reset", "tuto", "aide"];
  for (const name of wanted) assert.ok(commands.has(name), `+${name} manquante`);
  for (const old of ["balance", "depot", "retrait", "riches", "inventaire", "business", "eco"]) assert.equal(commands.has(old), false, `+${old} devrait avoir disparu`);
});

test("Nova #2 : chaque métier a ses phrases de +work", () => {
  assert.equal(JOBS.length, 25);
  for (const job of JOBS) assert.ok(WORK_LINES[job.id]?.length, `${job.name} sans phrase`);
});

test("+last ping : garde les 5 dernières mentions, sans l'auteur ni les bots", () => {
  const base = { guildId: "g-last", channelId: "c1", author: { id: "auteur", bot: false } };
  for (let i = 1; i <= 7; i++) recordPings({ ...base, id: `m${i}`, content: `salut ${i}`, createdTimestamp: i * 1000, mentionedIds: ["cible", "auteur"] });
  recordPings({ ...base, author: { id: "robot", bot: true }, id: "bot", content: "x", createdTimestamp: 99_000, mentionedIds: ["cible"] });
  const pings = lastPings("g-last", "cible");
  assert.deepEqual(pings.map((p) => p.messageId), ["m7", "m6", "m5", "m4", "m3"]);
  assert.equal(pings[0].content, "salut 7");
  assert.deepEqual(lastPings("g-last", "auteur"), []);
});

test("double compte banni en même temps : message d'annonce", () => {
  assert.equal(altBanText({ id: "2" } as never, { id: "1" } as never, "Raid"), "🚫 <@2> a été banni en simultané (double compte de <@1>) pour : Raid");
  assert.equal(altBanText({ id: "2" } as never, { id: "1" } as never, null), "🚫 <@2> a été banni en simultané (double compte de <@1>).");
});
