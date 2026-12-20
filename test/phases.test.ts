import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import ejs from "ejs";
// Charge tous les modules (enregistre valeurs par defaut et textes).
import { commands, modules } from "../src/bot/registry";
import { contextFor } from "../src/bot/context";
import { guildIdOf, shouldHandle, assignGuild, releaseGuild } from "../src/bot/routing";
import { cronMatches, nextCronRun, parseCron } from "../src/core/cron";
import { defaultGuildConfig, getGuildConfig, moduleConfig, replaceGuildConfigSection, updateGuildConfig } from "../src/core/guildConfig";
import { argsVars, renderTemplate } from "../src/core/template";
import { db } from "../src/db";
import { compareSnapshots, type Snapshot } from "../src/modules/backups/snapshot";
import { createCommunityGoal, listCommunityGoals, recordCommunityGoalActivity } from "../src/modules/communityGoals";
import { createSeason, endSeason, recordSeasonScore } from "../src/modules/economy/seasons";
import { totpCodeAtStep } from "../src/web/backupTotp";
import { allKeys, LOCALES } from "../src/i18n";
import { dayHour, recordMember, recordMessage, summary } from "../src/modules/analytics";
import { canAppeal } from "../src/modules/appeals";
import { bumperOf, bumpService, isBumpConfirmation, recordBump, topBumpers } from "../src/modules/bump";
const DISBOARD = "302050872383242240";
import { parseTrigger } from "../src/modules/customcommands";
import { addBalance, getWallet, nextDailyStreak, transfer, trySpend } from "../src/modules/economy/service";
import { blackjackOutcome, blackjackPayout, handValue, rpsResult, slotMultiplier, type Card } from "../src/modules/games/logic";
import { drawWinners } from "../src/modules/giveaways";
import { findUsedInvite, inviteStats } from "../src/modules/invites";
import { multiplierFor, rewardRolesFor, voiceEligible } from "../src/modules/levels";
import { addXp, getLevel, levelFromXp, rankOf, totalXpForLevel, xpForNext } from "../src/modules/levels/service";
import { bar, tally } from "../src/modules/polls";
import { advanceQuests, periodKey } from "../src/modules/quests/service";
import { emojiKey, parseEmojiInput } from "../src/modules/roles";
import { isDue } from "../src/modules/scheduled";
import { castVote, voteCounts } from "../src/modules/suggestions";
import { escapeHtml, renderTranscript, resolveMentions } from "../src/modules/tickets/transcript";
import { ticketChannelName } from "../src/modules/tickets";
import bank from "../src/modules/trivia/questions.json";
import { defaultQuestions, numberQuestions, playableQuestions, shuffle } from "../src/modules/trivia";
import { decryptToken, encryptToken, looksLikeToken } from "../src/modules/whitelabel";
import { displayValue, parseField, parseFields, type Field, type GuildOptions } from "../src/web/schema";

const G = "500000000000000005";
const OPTS: GuildOptions = {
  channels: [{ id: "111111111111111111", name: "general" }],
  categories: [{ id: "222222222222222222", name: "Tickets" }],
  voices: [{ id: "333333333333333333", name: "Vocal" }],
  roles: [{ id: "444444444444444444", name: "Membre" }],
};
const card = (rank: string): Card => ({ rank, suit: "♠" });

// ---- Infrastructure ----

test("registre : 30 modules, commandes uniques, textes complets dans les 3 langues", () => {
  assert.equal(modules.length, 30);
  assert.ok(commands.size >= 50, `${commands.size} commandes du registre`);
  const fr = Object.keys(LOCALES.fr).sort();
  for (const lang of ["en", "es"]) assert.deepEqual(Object.keys(LOCALES[lang]).sort(), fr, `cles manquantes en ${lang}`);
  for (const m of modules.filter((x) => x.toggleable)) assert.ok(LOCALES.fr[`module.${m.id}`], `nom traduit pour ${m.id}`);
});

test("config : valeurs par defaut des modules, remplacement de section, textes personnalises", () => {
  const defaults = defaultGuildConfig();
  assert.equal((defaults.levels as { formula: { c: number } }).formula.c, 100);
  assert.equal(defaults.modules.tickets, false, "tickets desactives par defaut");
  assert.equal(defaults.modules.levels, true);
  updateGuildConfig(G, { messages: { "core.ping": "Pong perso {ws}" } });
  assert.equal(contextFor(G).t("core.ping", { ws: 5 }), "Pong perso 5");
  replaceGuildConfigSection(G, "messages", {});
  assert.match(contextFor(G).t("core.ping", { ws: 5 }), /Latence/);
  assert.ok(allKeys().includes("tickets.created"));
});

test("les aperçus de sauvegarde identifient les éléments manquants et les réglages modifiés", () => {
  const saved: Snapshot = {
    version: 1,
    guild: { name: "Nova", verificationLevel: 1, explicitContentFilter: 0, defaultMessageNotifications: 0, afkTimeout: 60, afkChannel: null, systemChannel: null },
    everyoneRef: "guild",
    everyonePermissions: "0",
    roles: [{ ref: "role-1", name: "Membre", color: 0, hoist: false, mentionable: false, permissions: "0", position: 1 }],
    channels: [{
      ref: "channel-1", name: "general", type: 0, parent: null, position: 0, topic: null, nsfw: false,
      rateLimitPerUser: 0, bitrate: null, userLimit: null, overwrites: [],
    }],
  };
  const current: Snapshot = { ...saved, guild: { ...saved.guild, name: "Nova 2" }, roles: [], channels: [] };
  const diff = compareSnapshots(saved, current);
  assert.deepEqual(diff.roles.created, ["Membre"]);
  assert.deepEqual(diff.channels.created, ["general (0)"]);
  assert.deepEqual(diff.settingsChanged, ["Server name"]);
});

test("TOTP : calcule correctement un code RFC 6238 à six chiffres", () => {
  assert.equal(totpCodeAtStep("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 1), "287082");
});

test("objectifs collectifs : salons exclus ignorés, progression et récompenses à l'achèvement", async () => {
  const guildId = "520000000000000005";
  const sent: string[] = [];
  const channel = {
    isTextBased: () => true,
    send: async ({ content }: { content: string }) => { sent.push(content); },
  };
  const guild = {
    id: guildId,
    channels: { cache: { get: (id: string) => id === "announce" ? channel : null } },
  } as unknown as import("discord.js").Guild;
  const now = Date.now();
  const goal = createCommunityGoal({
    guildId,
    kind: "messages",
    title: "Lancement",
    target: 10,
    channelId: "announce",
    excludedChannels: ["excluded"],
    rewardCoins: 5,
    rewardXp: 2,
    durationHours: 24,
    now,
  });

  test("saisons : les trois récompenses configurées sont créditées sans modifier les totaux de progression", () => {
    const guildId = "520000000000000007";
    const now = 1_700_000_000_000;
    const season = createSeason({
      guildId,
      name: "Classement test",
      durationDays: 7,
      rewardCoins: 100,
      rewardSecondCoins: 40,
      rewardThirdCoins: 10,
      now,
    });
    recordSeasonScore(guildId, "first", { xp: 30 }, now + 1);
    recordSeasonScore(guildId, "second", { xp: 20 }, now + 1);
    recordSeasonScore(guildId, "third", { xp: 10 }, now + 1);

    assert.equal(endSeason(season.id, season.endsAt), true);
    assert.equal(getWallet(guildId, "first").balance, 100);
    assert.equal(getWallet(guildId, "second").balance, 40);
    assert.equal(getWallet(guildId, "third").balance, 10);
    assert.equal(getLevel(guildId, "first").xp, 0);
  });
  await recordCommunityGoalActivity(guild, "excluded-user", "messages", "excluded", now + 1);
  assert.equal(listCommunityGoals(guildId, now + 2).find((item) => item.id === goal.id)?.progress, 0);
  for (let index = 0; index < 10; index++) {
    await recordCommunityGoalActivity(guild, `member-${index}`, "messages", "general", now + index + 10);
  }
  const completed = listCommunityGoals(guildId, now + 100).find((item) => item.id === goal.id);
  assert.equal(completed?.status, "completed");
  assert.equal(completed?.progress, 10);
  assert.equal(getWallet(guildId, "member-0").balance, 5);
  assert.equal(getLevel(guildId, "member-0").xp, 2);
  assert.ok(sent.some((message) => message.includes("Objectif communautaire atteint")));
});

test("formulaires generes : types simples, groupes et listes", () => {
  const fields: Field[] = [
    { key: "on", type: "bool", label: "" },
    { key: "n", type: "number", label: "", min: 0, max: 10 },
    { key: "d", type: "duration", label: "" },
    { key: "c", type: "channel", label: "" },
    { key: "r", type: "roles", label: "" },
    { key: "s", type: "select", label: "", options: [["a", "A"], ["b", "B"]] },
    { key: "col", type: "color", label: "" },
    { key: "lines", type: "strings", label: "", max: 2 },
    { key: "grp", type: "group", label: "", fields: [{ key: "x", type: "number", label: "", min: 1, max: 5 }] },
    { key: "items", type: "list", label: "", max: 3, fields: [{ key: "name", type: "text", label: "" }, { key: "id", type: "id" }, { key: "cat", type: "category", label: "" }] },
  ];
  const parsed = parseFields(
    fields,
    {
      on: "on",
      n: "99",
      d: "1h30m",
      c: "999999999999999999",
      r: ["444444444444444444", "nope"],
      s: "z",
      col: "#ff0000",
      lines: "a\n\nb\nc",
      grp: { x: "0" },
      items: [{ name: "Support", id: "abc12345", cat: "222222222222222222" }, { name: "", cat: "222222222222222222" }, { name: "Autre" }],
    },
    OPTS,
  );
  assert.deepEqual(parsed, {
    on: true,
    n: 10,
    d: 90 * 60_000,
    c: null,
    r: ["444444444444444444"],
    s: "a",
    col: 0xff0000,
    lines: ["a", "b"],
    grp: { x: 1 },
    items: [
      { name: "Support", id: "abc12345", cat: "222222222222222222" },
      { name: "Autre", id: (parsed.items as { id: string }[])[1].id, cat: null },
    ],
  });
  assert.match((parsed.items as { id: string }[])[1].id, /^[a-f0-9]{8}$/, "identifiant genere pour un nouvel element");
  assert.equal(parseField({ key: "n", type: "number", label: "", min: 0, max: 10 }, "abc", OPTS, 7), 7, "valeur invalide : on garde l'actuelle");
  assert.equal(displayValue({ key: "d", type: "duration", label: "" }, 90 * 60_000), "1h30m");
  assert.equal(displayValue({ key: "c", type: "color", label: "" }, 0xc8ccd4), "#c8ccd4");
});

test("toutes les pages de reglages generees se rendent", async () => {
  const views = path.join(__dirname, "..", "src", "web", "views");
  const withSettings = modules.filter((m) => m.settings);
  assert.equal(withSettings.length, 16);
  for (const mod of withSettings) {
    const html = await ejs.renderFile(path.join(views, "guild", "module.ejs"), {
      user: null,
      csrf: "tok",
      botName: "Nova",
      botAvatarUrl: (size: number) => `https://cdn.discordapp.com/avatars/1/a.png?size=${size}`,
      saved: false,
      title: mod.settings!.title,
      active: mod.id,
      moduleId: mod.id,
      guild: { id: "1", name: "S", iconUrl: null },
      config: defaultGuildConfig(),
      navGroups: [],
      settings: mod.settings,
      values: defaultGuildConfig()[mod.id] ?? {},
      opts: OPTS,
      displayValue,
    });
    assert.match(html, /name="_csrf"/, mod.id);
  }
});

test("gabarits de texte et commandes perso", () => {
  assert.equal(renderTemplate("Salut {user} sur {server} ({count}) {inconnu}", { user: "<@1>", server: "Nuit", count: 42 }), "Salut <@1> sur Nuit (42) {inconnu}");
  assert.equal(renderTemplate("{random:a|b|c}", {}, () => 2), "c");
  assert.equal(renderTemplate("{args.2} / {args}", argsVars(["un", "deux"])), "deux / un deux");
  assert.deepEqual(parseTrigger("!Regles   vite", "!"), { name: "regles", args: ["vite"] });
  assert.equal(parseTrigger("bonjour", "!"), null);
  assert.equal(parseTrigger("!", "!"), null);
});

test("cron et messages programmes", () => {
  const cron = parseCron("0 20 * * 5")!;
  assert.ok(cron);
  assert.equal(cronMatches(cron, new Date(2026, 11, 4, 20, 0)), true, "vendredi 4 decembre 2026, 20 h");
  assert.equal(cronMatches(cron, new Date(2026, 11, 3, 20, 0)), false);
  assert.equal(parseCron("*/15 9-17 * * 1-5")!.minutes.size, 4);
  assert.equal(parseCron("60 * * * *"), null);
  assert.equal(parseCron("abc"), null);
  assert.equal(nextCronRun(cron, new Date(2026, 11, 2, 12, 0))!.getDate(), 4);
  assert.equal(isDue({ mode: "cron", cron: "30 9 * * *", everyHours: 1, enabled: true }, new Date(2026, 0, 1, 9, 30)), true);
  assert.equal(isDue({ mode: "cron", cron: "30 9 * * *", everyHours: 1, enabled: false }, new Date(2026, 0, 1, 9, 30)), false);
  assert.equal(isDue({ mode: "interval", cron: "", everyHours: 1, enabled: true }, new Date(2026, 0, 1, 9, 0)), true);
  assert.equal(isDue({ mode: "interval", cron: "", everyHours: 1, enabled: true }, new Date(2026, 0, 1, 9, 1)), false);
});

// ---- Economie & jeux ----

test("economie : solde, depense atomique, virement, serie du daily", () => {
  addBalance(G, "a", 100);
  assert.equal(trySpend(G, "a", 150), false);
  assert.equal(getWallet(G, "a").balance, 100, "rien n'est debite si le solde est insuffisant");
  assert.equal(transfer(G, "a", "b", 60), true);
  assert.equal(transfer(G, "a", "b", 60), false);
  assert.equal(getWallet(G, "a").balance, 40);
  assert.equal(getWallet(G, "b").balance, 60);
  const day = 86_400_000;
  assert.equal(nextDailyStreak(0, 0, 10 * day), 1);
  assert.equal(nextDailyStreak(10 * day, 3, 10.5 * day), null, "cooldown de 24 h");
  assert.equal(nextDailyStreak(10 * day, 3, 11.5 * day), 4, "serie continue entre 24 et 48 h");
  assert.equal(nextDailyStreak(10 * day, 3, 13 * day), 1, "serie cassee apres 48 h");
});

test("jeux : blackjack, machine a sous, pierre-feuille-ciseaux", () => {
  assert.equal(handValue([card("A"), card("K")]), 21);
  assert.equal(handValue([card("A"), card("A"), card("9")]), 21);
  assert.equal(handValue([card("K"), card("Q"), card("5")]), 25);
  assert.equal(blackjackOutcome([card("A"), card("K")], [card("10"), card("9")]), "blackjack");
  assert.equal(blackjackOutcome([card("10"), card("8")], [card("10"), card("K"), card("5")]), "win", "croupier saute");
  assert.equal(blackjackOutcome([card("10"), card("8")], [card("10"), card("8")]), "push");
  assert.equal(blackjackOutcome([card("10"), card("8"), card("9")], [card("2"), card("3")]), "lose");
  assert.equal(blackjackPayout("blackjack", 100), 250);
  assert.equal(blackjackPayout("win", 100), 200);
  assert.equal(blackjackPayout("push", 100), 100);
  assert.equal(blackjackPayout("lose", 100), 0);
  assert.equal(slotMultiplier(["💎", "💎", "💎"]), 15);
  assert.equal(slotMultiplier(["💎", "⭐", "💎"]), 1.5);
  assert.equal(slotMultiplier(["💎", "⭐", "🍒"]), 0);
  assert.equal(rpsResult("pierre", "ciseaux"), "win");
  assert.equal(rpsResult("pierre", "feuille"), "lose");
  assert.equal(rpsResult("feuille", "feuille"), "draw");
});

// ---- Engagement ----

test("niveaux : formule, niveau depuis l'XP, rang, multiplicateurs, recompenses, anti-AFK", () => {
  const f = { a: 5, b: 50, c: 100 };
  assert.equal(xpForNext(0, f), 100);
  assert.equal(xpForNext(1, f), 155);
  assert.equal(totalXpForLevel(2, f), 255);
  assert.deepEqual(levelFromXp(254, f), { level: 1, current: 154, needed: 155 });
  assert.equal(levelFromXp(255, f).level, 2);
  const r = addXp(G, "x1", 300, f, { messages: 1, at: 5 });
  assert.deepEqual([r.before, r.after], [0, 2]);
  addXp(G, "x2", 50, f);
  assert.equal(rankOf(G, "x1"), 1);
  assert.equal(rankOf(G, "x2"), 2);
  assert.equal(getLevel(G, "x1").messages, 1);
  assert.equal(multiplierFor(["r1", "r2"], [{ roleId: "r1", multiplier: 1.5 }, { roleId: "r2", multiplier: 2 }, { roleId: "r3", multiplier: 5 }]), 2);
  assert.equal(multiplierFor([], []), 1);
  const rewards = [{ level: 5, roleId: "a" }, { level: 10, roleId: "b" }, { level: 20, roleId: "c" }];
  assert.deepEqual(rewardRolesFor(12, rewards, true), ["a", "b"]);
  assert.deepEqual(rewardRolesFor(12, rewards, false), ["b"]);
  assert.deepEqual(rewardRolesFor(1, rewards, false), []);
  const base = { selfMute: false, selfDeaf: false, serverMute: false, serverDeaf: false, isAfkChannel: false };
  assert.equal(voiceEligible(base, 2, true), true);
  assert.equal(voiceEligible({ ...base, selfMute: true }, 2, true), false);
  assert.equal(voiceEligible(base, 1, true), false, "seul dans le salon");
  assert.equal(voiceEligible(base, 1, false), true, "anti-AFK desactive");
  assert.equal(voiceEligible({ ...base, isAfkChannel: true }, 3, false), false);
});

test("quetes : periodes et recompense versee une seule fois", () => {
  assert.equal(periodKey("daily", new Date("2026-12-02T10:00:00Z")), "2026-12-02");
  assert.equal(periodKey("weekly", new Date("2026-12-02T10:00:00Z")), "2026-W49");
  assert.equal(periodKey("weekly", new Date("2027-01-01T10:00:00Z")), "2026-W53");
  const now = new Date("2026-12-02T10:00:00Z");
  const before = getWallet(G, "q1").balance;
  assert.deepEqual(advanceQuests(G, "q1", "messages", 19, now), []);
  const done = advanceQuests(G, "q1", "messages", 5, now).map((q) => q.id);
  assert.deepEqual(done, ["msg20"]);
  assert.deepEqual(advanceQuests(G, "q1", "messages", 5, now), [], "deja terminee");
  assert.equal(getWallet(G, "q1").balance, before + 100);
});

test("bump : detection Disboard, compteur et classement", () => {
  const msg = (author: string, description: string) => ({ author: { id: author }, embeds: [{ description, title: null }] }) as never;
  assert.equal(isBumpConfirmation(msg("302050872383242240", "Bump done! :thumbsup: Check it on DISBOARD")), true);
  assert.equal(isBumpConfirmation(msg("302050872383242240", "Bump effectué ! 👍")), true);
  assert.equal(isBumpConfirmation(msg("302050872383242240", "Please wait another 87 minutes until the server can be bumped")), false);
  assert.equal(isBumpConfirmation(msg("123", "Bump done!")), false, "seul Disboard compte");
  // DiscordPlace : « Bumpe par <@id> » (auteur lu dans l'embed si pas de metadonnees).
  assert.equal(bumpService(msg("1283493009887068282", "👥 **33** membres\n\nBumpé par <@1504257023930273912>\nProchain bump dans 2 heures")), "DiscordPlace");
  assert.equal(bumperOf(msg("1283493009887068282", "Bumpé par <@1504257023930273912>")), "1504257023930273912");
  assert.equal(bumperOf({ ...(msg(DISBOARD, "Bump effectué !") as object), interactionMetadata: { user: { id: "42" } } } as never), "42");
  // Reponse differee de DISBOARD : vide a la creation, puis modifiee (accents decomposes acceptes).
  assert.equal(bumpService({ author: { id: DISBOARD }, embeds: [] } as never), null);
  assert.equal(bumpService(msg(DISBOARD, "Bump effectué !")), "DISBOARD");
  assert.equal(recordBump(G, "b1"), 1);
  assert.equal(recordBump(G, "b1"), 2);
  recordBump(G, "b2");
  assert.deepEqual(topBumpers(G).map((r) => [r.userId, r.count]), [["b1", 2], ["b2", 1]]);
});

test("invitations : invitation utilisee et statistiques (faux, departs rapides)", () => {
  const before = new Map([["abc", { uses: 3, inviterId: "i1" }], ["once", { uses: 0, inviterId: "i2" }]]);
  assert.deepEqual(findUsedInvite(before, new Map([["abc", { uses: 4, inviterId: "i1" }], ["once", { uses: 0, inviterId: "i2" }]])), { code: "abc", inviterId: "i1" });
  assert.deepEqual(findUsedInvite(before, new Map([["abc", { uses: 3, inviterId: "i1" }]])), { code: "once", inviterId: "i2" }, "invitation a usage unique disparue");
  assert.equal(findUsedInvite(before, before), null);
  const ins = db().prepare("INSERT INTO invite_joins (guild_id, user_id, inviter_id, code, joined_at, left_at, fake) VALUES (?, ?, ?, ?, ?, ?, ?)");
  ins.run(G, "m1", "inv", "c", 0, null, 0);
  ins.run(G, "m2", "inv", "c", 0, 3_600_000, 0);
  ins.run(G, "m3", "inv", "c", 0, 5 * 86_400_000, 0);
  ins.run(G, "m4", "inv", "c", 0, null, 1);
  assert.deepEqual(inviteStats(G, "inv", 24), { total: 4, left: 2, quick: 1, fake: 1, valid: 1 });
});

test("giveaways, sondages et suggestions", () => {
  const winners = drawWinners(["a", "b", "c", "d"], 2, ["a"]);
  assert.equal(winners.length, 2);
  assert.ok(!winners.includes("a") && new Set(winners).size === 2);
  assert.deepEqual(drawWinners(["a"], 3), ["a"]);
  const poll = Number(db().prepare("INSERT INTO polls (guild_id, channel_id, author_id, question, options) VALUES (?, ?, ?, ?, ?)").run(G, "c", "u", "Q", '["a","b","c"]').lastInsertRowid);
  const vote = db().prepare("INSERT INTO poll_votes (poll_id, user_id, option) VALUES (?, ?, ?)");
  vote.run(poll, "u1", 0);
  vote.run(poll, "u2", 0);
  vote.run(poll, "u2", 2);
  assert.deepEqual(tally(poll, 3), { counts: [2, 0, 1], voters: 2 });
  assert.equal(bar(1, 4, 8), "██░░░░░░");
  assert.equal(castVote(77, "u", 1), true);
  assert.equal(castVote(77, "v", -1), true);
  assert.deepEqual(voteCounts(77), { up: 1, down: 1 });
  assert.equal(castVote(77, "u", 1), false, "revoter pareil retire le vote");
  assert.deepEqual(voteCounts(77), { up: 0, down: 1 });
});

test("quiz : banque locale valide et questions du serveur", () => {
  const all = Object.values(bank as Record<string, { q: string; a: string[] }[]>).flat();
  assert.ok(all.length >= 40);
  for (const q of all) assert.ok(q.q && q.a.length === 4 && new Set(q.a).size === 4, q.q);
  const defaults = defaultQuestions();
  assert.equal(defaults.length, all.length, "toute la banque est modifiable dans le panel");
  assert.deepEqual(defaults.map((q) => q.id), defaults.map((_, i) => i + 1), "numeros 1, 2, 3...");
  // Numeros : garde ceux qui sont libres, donne le suivant aux nouveaux et aux doublons.
  const numbered = numberQuestions([{ id: 5, q: "a" }, { id: 0, q: "b" }, { id: 5, q: "c" }, { q: "d", category: "inconnue" }]);
  assert.deepEqual(numbered.map((q) => q.id), [5, 6, 7, 8]);
  assert.equal(numbered[3].category, "serveur");
  const playable = playableQuestions({
    questions: [
      { id: 1, category: "serveur", q: "Capitale ?", good: "Paris", bad1: "Lyon", bad2: "", bad3: "Nice" },
      { id: 2, category: "serveur", q: "Sans mauvaise ?", good: "x", bad1: "", bad2: "", bad3: "" },
      { id: 3, category: "serveur", q: "Sans bonne ?", good: "", bad1: "y", bad2: "z", bad3: "" },
    ],
  });
  assert.deepEqual(playable, [{ id: 1, category: "serveur", q: "Capitale ?", a: ["Paris", "Lyon", "Nice"] }]);
  assert.deepEqual(shuffle([1, 2, 3, 4]).sort(), [1, 2, 3, 4]);
});

test("quiz : le panel enregistre des centaines de questions dans l'ordre", async () => {
  const qs = (await import("qs")).default;
  const { triviaModule } = await import("../src/modules/trivia");
  const params = new URLSearchParams({ seconds: "20", reward: "30" });
  for (let i = 0; i < 300; i++) {
    params.set(`questions[${i}][q]`, i === 7 ? "" : `Question ${i}`);
    params.set(`questions[${i}][good]`, "oui");
    params.set(`questions[${i}][bad1]`, "non");
    params.set(`questions[${i}][category]`, "culture");
    params.set(`questions[${i}][id]`, i < 100 ? String(i + 1) : "");
  }
  const body = qs.parse(params.toString(), { parameterLimit: 10_000 }) as Record<string, unknown>;
  const settings = triviaModule.settings!;
  const opts: GuildOptions = { channels: [], categories: [], voices: [], roles: [] };
  const saved = settings.beforeSave!(parseFields(settings.fields, body, opts), {} as never).questions as { id: number; q: string }[];
  assert.equal(saved.length, 299, "la question videe est supprimee");
  assert.equal(saved[0].q, "Question 0");
  assert.equal(saved[298].q, "Question 299", "ordre garde au-dela de 20 lignes");
  assert.equal(saved.find((x) => x.q === "Question 8")!.id, 9, "numero garde");
  assert.equal(new Set(saved.map((x) => x.id)).size, 299, "numeros uniques");
});

test("analytique : jour/heure de Paris, cumul et retention", () => {
  assert.deepEqual(dayHour(new Date("2026-12-02T23:30:00Z")), { day: "2026-12-03", hour: 0 });
  const now = new Date();
  recordMessage(G, "chan1", now);
  recordMessage(G, "chan1", now);
  recordMember(G, "joins", now);
  const s = summary(G, 7, now);
  assert.equal(s.messagesPerDay.at(-1), 2);
  assert.equal(s.joinsPerDay.at(-1), 1);
  assert.equal(s.topChannels[0].channelId, "chan1");
  assert.equal(s.heatmap.flat().reduce((a, b) => a + b, 0), 2);
});

// ---- Roles, tickets, appels, white-label ----

test("roles : emojis de reaction", () => {
  assert.equal(parseEmojiInput("<:lune:123456789012345678>"), "123456789012345678");
  assert.equal(parseEmojiInput(" 🌙 "), "🌙");
  assert.equal(emojiKey({ id: "123", name: "lune" }), "123");
  assert.equal(emojiKey({ id: null, name: "🌙" }), "🌙");
});

test("tickets : nom de salon et transcript HTML echappe", () => {
  assert.equal(ticketChannelName(7, "Élodie_42!", "urgent"), "🔴-ticket-0007-elodie42");
  assert.equal(escapeHtml(`<script>"x"</script>`), "&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
  const html = renderTranscript(
    { guildName: "Nuit", ticketNumber: 3, category: "Support", ownerName: "bob", openedAt: 0, closedAt: 1, closedBy: "mod", answers: [{ question: "Pourquoi ?", answer: "<b>test</b>" }] },
    [{ authorName: "bob", authorAvatar: "https://x/a.png", bot: false, createdAt: 0, content: "salut **toi** https://ex.com <img src=x>", attachments: [{ name: "f.png", url: "https://x/f.png" }], embeds: [] }],
  );
  assert.match(html, /<strong>toi<\/strong>/);
  assert.match(html, /<a href="https:\/\/ex.com"/);
  assert.doesNotMatch(html, /<img src=x>/, "HTML utilisateur neutralise");
  assert.match(html, /&lt;b&gt;test&lt;\/b&gt;/);
});

test("appels : un appel en attente bloque, puis delai entre deux appels", () => {
  assert.equal(canAppeal(G, "ap", 24, 0), true);
  db().prepare("INSERT INTO appeals (guild_id, user_id, username, sanction, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(G, "ap", "x", "ban", "m", "pending", 0);
  assert.equal(canAppeal(G, "ap", 24, 10), false);
  db().prepare("UPDATE appeals SET status = 'refused' WHERE user_id = 'ap'").run();
  assert.equal(canAppeal(G, "ap", 24, 3_600_000), false);
  assert.equal(canAppeal(G, "ap", 24, 25 * 3_600_000), true);
});

test("white-label : token chiffre, format et routage des evenements", () => {
  const secret = "s".repeat(40);
  const token = "MTU3NzcxNzI5MTI4NDQzOTA4MA.GabcDE.abcdefghijklmnopqrstuvwxyz0123456789AB";
  const enc = encryptToken(token, secret);
  assert.ok(!enc.includes(token));
  assert.equal(decryptToken(enc, secret), token);
  assert.equal(decryptToken(enc, "autre-secret-autre-secret-autre-secret"), null);
  assert.equal(looksLikeToken(token), true);
  assert.equal(looksLikeToken("pas un token"), false);

  assert.equal(guildIdOf([{ guildId: "g1" }]), "g1");
  assert.equal(guildIdOf([{ guild: { id: "g2" } }]), "g2");
  assert.equal(guildIdOf([{ message: { guildId: "g3" } }, {}]), "g3");
  assert.equal(guildIdOf([{ id: "g4", ownerId: "o", members: {} }]), "g4");
  assert.equal(guildIdOf(["texte", null]), null);
  const main = {} as never;
  const dedicated = {} as never;
  assignGuild("gw", dedicated);
  assert.equal(shouldHandle(main, null, [{ guildId: "gw" }]), false, "le bot principal ignore le serveur white-label");
  assert.equal(shouldHandle(main, null, [{ guildId: "autre" }]), true);
  assert.equal(shouldHandle(dedicated, "gw", [{ guildId: "gw" }]), true);
  assert.equal(shouldHandle(dedicated, "gw", [{ guildId: "autre" }]), false);
  releaseGuild("gw", dedicated);
  assert.equal(shouldHandle(main, null, [{ guildId: "gw" }]), true);
});

test("config des modules lisible via moduleConfig", () => {
  assert.equal(moduleConfig<{ prefix: string }>(G, "customcommands").prefix, "!");
  assert.equal(getGuildConfig(G).locale, "fr");
});

test("tickets : mentions lisibles dans le transcript", () => {
  const lookup = { user: (id: string) => (id === "111111111111111111" ? "feelsman" : undefined), role: () => "Staff", channel: () => undefined };
  assert.equal(
    resolveMentions("Bonjour <@111111111111111111> et <@!222222222222222222>, voir <@&333333333333333333> dans <#444444444444444444>", lookup),
    "Bonjour @feelsman et @inconnu, voir @Staff dans #salon supprimé",
  );
});

test("composants : desactivation recursive sans toucher aux liens", async () => {
  const { disabledComponents } = await import("../src/bot/components");
  const row = { toJSON: () => ({ type: 1, components: [{ type: 2, style: 3, custom_id: "a" }, { type: 2, style: 5, url: "https://x" }] }) };
  const container = { toJSON: () => ({ type: 17, components: [{ type: 10, content: "x" }, { type: 1, components: [{ type: 3, custom_id: "m" }] }, { type: 9, accessory: { type: 2, style: 1, custom_id: "b" } }] }) };
  const [r, c] = disabledComponents([row, container]) as any[];
  assert.equal(r.components[0].disabled, true);
  assert.equal(r.components[1].disabled, undefined);
  assert.equal(c.components[1].components[0].disabled, true);
  assert.equal(c.components[2].accessory.disabled, true);
  assert.equal(c.components[0].disabled, undefined);
});

test("embeds : style global et personnalisation par commande", async () => {
  const { styleEmbed, EMPTY_OVERRIDE } = await import("../src/bot/embedStyle");
  const { COLORS } = await import("../src/bot/embeds");
  const ctx = { guildId: "1", command: "rank", user: { id: "42", username: "luna", avatarUrl: "https://cdn/a.png" }, server: { name: "Nuit", iconUrl: "https://cdn/s.png" } };
  const base = { global: { accent: null, success: null, error: null, footer: "", footerIcon: "", author: "", authorIcon: "", timestamp: false }, commands: {} };
  // Sans reglage : l'embed est rendu tel quel (copie).
  const src = { color: COLORS.accent, title: "Niveau", description: "Tu es niveau 3" };
  assert.deepEqual(styleEmbed(src, base, ctx), src);
  // Global : seules les couleurs par defaut changent, pied et auteur ajoutes s'ils manquent.
  const g = { ...base, global: { ...base.global, accent: 0x112233, error: 0x445566, footer: "{server}", author: "{user.name}", authorIcon: "{user.avatar}" } };
  const styled = styleEmbed(src, g, ctx);
  assert.equal(styled.color, 0x112233);
  assert.deepEqual(styled.footer, { text: "Nuit", icon_url: undefined });
  assert.deepEqual(styled.author, { name: "luna", icon_url: "https://cdn/a.png" });
  assert.equal(styleEmbed({ color: COLORS.danger }, g, ctx).color, 0x445566);
  assert.equal(styleEmbed({ color: 0x5865f2 }, g, ctx).color, 0x5865f2);
  // Par commande : modeles avec le texte d'origine, images https uniquement, desactive = ignore.
  const o = { ...EMPTY_OVERRIDE, enabled: true, color: 0xabcdef, title: "🌙 {title}", description: "{user} — {description}", thumbnail: "{server.icon}", image: "http://non-https.png" };
  const c = styleEmbed(src, { ...base, commands: { rank: o } }, ctx);
  assert.equal(c.color, 0xabcdef);
  assert.equal(c.title, "🌙 Niveau");
  assert.equal(c.description, "<@42> — Tu es niveau 3");
  assert.deepEqual(c.thumbnail, { url: "https://cdn/s.png" });
  assert.equal(c.image, undefined);
  assert.deepEqual(styleEmbed(src, { ...base, commands: { rank: { ...o, enabled: false } } }, ctx), src);
  assert.deepEqual(styleEmbed(src, { ...base, commands: { rank: o } }, { ...ctx, command: "ping" }), src);
});

test("embeds : validation du formulaire", async () => {
  const { parseEmbedsForm } = await import("../src/web/embedsForm");
  const cfg = parseEmbedsForm(
    {
      global: { accentOn: "on", accent: "#112233", successOn: "", success: "#00ff00", footer: " pied ", footerIcon: "javascript:alert(1)" },
      commands: {
        rank: { enabled: "on", colorOn: "on", color: "#abcdef", title: "T", image: "{user.avatar}" },
        ping: { title: "" },
        inconnue: { enabled: "on", title: "X" },
      },
    },
    ["rank", "ping"],
  );
  assert.equal(cfg.global.accent, 0x112233);
  assert.equal(cfg.global.success, null);
  assert.equal(cfg.global.footer, "pied");
  assert.equal(cfg.global.footerIcon, "");
  assert.deepEqual(Object.keys(cfg.commands), ["rank"]);
  assert.equal(cfg.commands.rank.color, 0xabcdef);
  assert.equal(cfg.commands.rank.image, "{user.avatar}");
});

test("niveaux : salons et roles avec ou sans gain d'XP", async () => {
  const { xpAllowed } = await import("../src/modules/levels/config");
  const none = { excludedChannels: [], channelsMode: "exclude" as const, excludedRoles: [], rolesMode: "exclude" as const };
  assert.equal(xpAllowed(["c1"], [], none), true);
  assert.equal(xpAllowed(["c1"], [], { ...none, excludedChannels: ["c1"] }), false);
  assert.equal(xpAllowed(["c2"], [], { ...none, excludedChannels: ["c1"] }), true);
  // Mode "avec" : XP seulement dans les salons listes (le salon parent d'un fil compte).
  assert.equal(xpAllowed(["c2"], [], { ...none, excludedChannels: ["c1"], channelsMode: "include" }), false);
  assert.equal(xpAllowed(["fil", "c1"], [], { ...none, excludedChannels: ["c1"], channelsMode: "include" }), true);
  assert.equal(xpAllowed(["c1"], ["r1"], { ...none, excludedRoles: ["r1"] }), false);
  assert.equal(xpAllowed(["c1"], ["r2"], { ...none, excludedRoles: ["r1"], rolesMode: "include" }), false);
  assert.equal(xpAllowed(["c1"], ["r1"], { ...none, excludedRoles: ["r1"], rolesMode: "include" }), true);
});

test("schema : mode avec / sans des listes de salons", async () => {
  const { parseFields } = await import("../src/web/schema");
  const opts = { channels: [{ id: "111111111111111111", name: "a" }], categories: [], voices: [], roles: [] };
  const fields = [{ key: "excludedChannels", type: "channels" as const, label: "Salons {mode} XP", modeKey: "channelsMode" }];
  assert.deepEqual(parseFields(fields, { excludedChannels: ["111111111111111111"], channelsMode: "include" }, opts), { excludedChannels: ["111111111111111111"], channelsMode: "include" });
  assert.deepEqual(parseFields(fields, { channelsMode: "n'importe quoi" }, opts), { excludedChannels: [], channelsMode: "exclude" });
});

test("filtres avec / sans : regle commune", async () => {
  const { passesFilter, filterMode } = await import("../src/core/filters");
  assert.equal(passesFilter(["a"], [], "include"), true);
  assert.equal(passesFilter(["a"], ["a"], "exclude"), false);
  assert.equal(passesFilter(["b"], ["a"], "exclude"), true);
  assert.equal(passesFilter(["b"], ["a"], "include"), false);
  assert.equal(passesFilter([null, "a"], ["a"], "include"), true);
  // Commandes perso : sans mode enregistre, la liste reste « reservee a ces roles ».
  assert.equal(passesFilter(["r2"], ["r1"], undefined, "include"), false);
  assert.equal(passesFilter(["r1"], ["r1"], undefined, "include"), true);
  assert.equal(filterMode("autre", "include"), "include");
});

test("/embed : couleur, texte, lien de message et embed construit", async () => {
  const { parseHexColor, optionText, parseMessageRef, buildCustomEmbed } = await import("../src/modules/core/embedCommand");
  assert.equal(parseHexColor("8B1A4A"), 0x8b1a4a);
  assert.equal(parseHexColor("#8b1a4a"), 0x8b1a4a);
  assert.equal(parseHexColor("rouge"), null);
  assert.equal(optionText("SALUT !!\\nVIP <:say_fleche:1576676109767016528>"), "SALUT !!\nVIP <:say_fleche:1576676109767016528>");
  assert.deepEqual(parseMessageRef("https://discord.com/channels/1576574084551016500/1576693973097906356/1578173714309193740"), { channelId: "1576693973097906356", messageId: "1578173714309193740" });
  assert.deepEqual(parseMessageRef("1578173714309193740"), { channelId: null, messageId: "1578173714309193740" });
  assert.equal(parseMessageRef("n'importe quoi"), null);
  const e = buildCustomEmbed({ color: 0x8b1a4a, title: "", description: "Texte", image: "http://non-https", thumbnail: "https://cdn/x.png", footer: "" }).toJSON();
  assert.equal(e.color, 0x8b1a4a);
  assert.equal(e.description, "Texte");
  assert.equal(e.image, undefined);
  assert.deepEqual(e.thumbnail, { url: "https://cdn/x.png" });
});

test("panneaux de roles : emojis et validation", async () => {
  const { normalizeEmoji, componentEmoji, reactionEmoji, parsePanel } = await import("../src/modules/roles/panels");
  const ids = new Set(["111111111111111111"]);
  assert.equal(normalizeEmoji("<:lune:111111111111111111>", ids), "lune:111111111111111111");
  assert.equal(normalizeEmoji("<a:dance:111111111111111111>", ids), "a:dance:111111111111111111");
  assert.equal(normalizeEmoji("<:autre:222222222222222222>", ids), "", "emoji d'un autre serveur refuse");
  assert.equal(normalizeEmoji("🎮", ids), "🎮");
  assert.equal(normalizeEmoji("texte", ids), "");
  assert.deepEqual(componentEmoji("a:dance:111111111111111111"), { id: "111111111111111111", name: "dance", animated: true });
  assert.deepEqual(componentEmoji("🎮"), { name: "🎮" });
  assert.deepEqual(reactionEmoji("lune:111111111111111111"), { react: "<:lune:111111111111111111>", key: "111111111111111111" });

  const opts = { roles: new Set(["r1", "r2", "r3"]), channels: new Set(["c1"]), emojis: ids };
  const p = parsePanel(
    {
      name: "Jeux", type: "buttons", channelId: "c1", title: "T", colorOn: "on", color: "#112233", image: "http://non",
      items: [
        { roleId: "r1", label: "Valorant", emoji: "🎮", style: "success" },
        { roleId: "r1", label: "doublon" },
        { roleId: "inconnu" },
        { roleId: "r2", style: "pirate" },
      ],
    },
    opts,
  );
  assert.equal(p.channelId, "c1");
  assert.equal(p.color, 0x112233);
  assert.equal(p.image, "");
  assert.deepEqual(p.items.map((i) => [i.roleId, i.style]), [["r1", "success"], ["r2", "secondary"]]);
  // Reactions : un emoji distinct par role est obligatoire.
  const r = parsePanel({ type: "reactions", items: [{ roleId: "r1", emoji: "🎮" }, { roleId: "r2", emoji: "🎮" }, { roleId: "r3" }] }, opts);
  assert.deepEqual(r.items.map((i) => i.roleId), ["r1"]);
  // Le message publie est garde si le salon ne change pas, oublie sinon.
  const kept = parsePanel({ type: "buttons", channelId: "c1", items: [] }, opts, { ...p, messageId: "m1" });
  assert.equal(kept.id, p.id);
  assert.equal(kept.messageId, "m1");
  assert.equal(parsePanel({ type: "buttons", channelId: "", items: [] }, opts, { ...p, messageId: "m1" }).messageId, null);
});

test("auto-reactions : emojis, mots-cles et regles", async () => {
  const { foldText, matchesKeywords, parseEmojiList, parseKeywords, reactionsFor, ruleMatches } = await import("../src/modules/autoreact");
  const known = { byName: new Map([["joobi", { id: "123456789012345678", animated: false }], ["dance", { id: "223456789012345678", animated: true }]]), ids: new Set(["123456789012345678", "223456789012345678"]) };
  assert.deepEqual(parseEmojiList("🔥 ❤️ :joobi: <a:dance:223456789012345678> <:x:999999999999999999> salut 🔥 :inconnu:", known), ["🔥", "❤️", "<:joobi:123456789012345678>", "<a:dance:223456789012345678>"]);
  assert.equal(parseEmojiList("😀 😁 😂 🤣 😃 😄 😅 😆 😉 😊 😋", known).length, 10);
  assert.equal(foldText("Été À"), "ete a");
  assert.deepEqual(parseKeywords("Bonjour, salut,, Bonne Nuit"), ["bonjour", "salut", "bonne nuit"]);
  assert.ok(matchesKeywords("SALUT tout le monde", ["salut"]));
  assert.ok(matchesKeywords("bonne nuit !", ["bonne nuit"]));
  assert.ok(matchesKeywords("Bon été", ["ete"]));
  assert.ok(!matchesKeywords("salutations", ["salut"]));

  const base = { emojis: "👋", channels: [], trigger: "all" as const, keywords: "", roles: [], includeBots: false };
  const msg = { content: "hello https://x.fr", channelIds: ["c1"], roleIds: ["r1"], isBot: false, hasAttachment: false };
  assert.ok(ruleMatches(base, msg));
  assert.ok(!ruleMatches(base, { ...msg, isBot: true }));
  assert.ok(ruleMatches({ ...base, includeBots: true }, { ...msg, isBot: true }));
  assert.ok(ruleMatches({ ...base, channels: ["c1"] }, msg));
  assert.ok(!ruleMatches({ ...base, channels: ["c2"] }, msg));
  assert.ok(ruleMatches({ ...base, channels: ["parent"] }, { ...msg, channelIds: ["thread", "parent"] }));
  assert.ok(!ruleMatches({ ...base, channels: ["c1"], channelsMode: "exclude" }, msg));
  assert.ok(!ruleMatches({ ...base, roles: ["r2"] }, msg));
  assert.ok(!ruleMatches({ ...base, roles: ["r1"], rolesMode: "exclude" }, msg));
  assert.ok(ruleMatches({ ...base, trigger: "links" }, msg));
  assert.ok(!ruleMatches({ ...base, trigger: "attachments" }, msg));
  assert.ok(ruleMatches({ ...base, trigger: "attachments" }, { ...msg, hasAttachment: true }));
  assert.ok(!ruleMatches({ ...base, trigger: "keywords", keywords: "" }, msg));
  assert.ok(ruleMatches({ ...base, trigger: "keywords", keywords: "bonjour, hello" }, msg));
  assert.deepEqual(reactionsFor([base, { ...base, emojis: "👋 🔥" }, { ...base, emojis: "❌", channels: ["c9"] }], msg, known), ["👋", "🔥"]);

  // Le formulaire du panel garde les regles et supprime une ligne sans emoji.
  const mod = modules.find((m) => m.id === "autoreact")!;
  const parsed = parseFields(mod.settings!.fields, { rules: [{ emojis: "🔥", trigger: "keywords", keywords: "gg", channels: ["111111111111111111"], channelsMode: "exclude" }, { emojis: "", trigger: "all" }] }, OPTS);
  const rules = parsed.rules as { emojis: string; trigger: string; channels: string[]; channelsMode: string; includeBots: boolean }[];
  assert.equal(rules.length, 1);
  assert.equal(rules[0].trigger, "keywords");
  assert.deepEqual(rules[0].channels, ["111111111111111111"]);
  assert.equal(rules[0].channelsMode, "exclude");
  assert.equal(rules[0].includeBots, false);
  assert.deepEqual(moduleConfig(G, "autoreact"), { rules: [] });
});

test("/nouveautes : journal, pages et commandes existantes", async () => {
  const { CHANGELOG, changelogPage, formatChangelogDate } = await import("../src/core/changelog");
  const { commandMention, newsPayload } = await import("../src/modules/core/newsCommand");
  assert.ok(CHANGELOG.length > 0);
  assert.deepEqual(CHANGELOG[0].commands, ["lock", "unlock"], "les commandes lock et unlock ouvrent le journal");
  assert.match(CHANGELOG[0].items.join(" "), /\+lock 1d/);
  assert.match(CHANGELOG[0].items.join(" "), /\+unlock/);
  // Le plus recent en premier, dates valides, et chaque commande annoncee existe vraiment.
  for (let i = 0; i < CHANGELOG.length; i++) {
    assert.match(CHANGELOG[i].date, /^\d{4}-\d{2}-\d{2}$/);
    if (i > 0) assert.ok(CHANGELOG[i - 1].date >= CHANGELOG[i].date);
    for (const name of CHANGELOG[i].commands ?? []) assert.ok(commands.has(name), `/${name} absente du registre`);
  }
  assert.ok(commands.has("nouveautes"));
  assert.equal(changelogPage(-3), 0);
  assert.equal(changelogPage("abc"), 0);
  assert.equal(changelogPage(999), CHANGELOG.length - 1);
  assert.equal(formatChangelogDate("2026-12-04"), "4 décembre 2026");
  assert.equal(commandMention("embed", new Map([["embed", "123"]])), "</embed:123>");
  assert.equal(commandMention("embed", new Map()), "`/embed`");
  const first = newsPayload(0, "42", new Map()).components[0].toJSON() as { components: { custom_id: string; disabled?: boolean }[] };
  assert.equal(first.components[0].disabled, true);
  assert.equal(first.components[1].custom_id, "news:42:1");
  const last = newsPayload(CHANGELOG.length - 1, "42", new Map()).components[0].toJSON() as { components: { disabled?: boolean }[] };
  assert.equal(last.components[1].disabled, true);
});

test("deploiement : toutes les commandes sont disponibles sur les serveurs", async () => {
  const { commandBodies } = await import("../src/bot/deployCommands");
  for (const body of commandBodies()) {
    assert.deepEqual(body.integration_types, [0], `/${body.name}`);
    assert.deepEqual(body.contexts, [0], `/${body.name}`);
  }
});

test("/dashboard : reconnaissance du role Co-Owner et /aide sans lien du dashboard", async () => {
  const { isCoOwnerRoleName } = await import("../src/modules/core");
  for (const name of ["Co-Owner", "co owner", "👑 Co-Owner", "COOWNER", "Co_Owner"]) assert.equal(isCoOwnerRoleName(name), true, name);
  for (const name of ["Owner", "Admin", "Coach", "Modo"]) assert.equal(isCoOwnerRoleName(name), false, name);
  assert.equal(allKeys().includes("core.help.description"), false, "plus de lien du dashboard dans /aide");
});

test("auto-reactions : les :nom: connus sont enregistres par ID", async () => {
  const { pinEmojiIds } = await import("../src/modules/autoreact");
  const known = { byName: new Map([["say_pp_nova", { id: "1578230494552789132", animated: false }], ["dance", { id: "123456789012345678", animated: true }]]), ids: new Set(["1578230494552789132", "123456789012345678"]) };
  assert.equal(pinEmojiIds(":say_pp_nova: 🔥  :dance: :inconnu: <:x:111111111111111111>", known), "<:say_pp_nova:1578230494552789132> 🔥 <a:dance:123456789012345678> :inconnu: <:x:111111111111111111>");
});

test("prefixe + : lecture des commandes et des options", async () => {
  const { Collection } = await import("discord.js");
  const { parseCommandLine, tokenize, resolveArgs, usageOf, UsageError, PREFIX } = await import("../src/bot/prefix");
  assert.equal(PREFIX, "+");
  assert.deepEqual(parseCommandLine("+Ban <@123> spam"), { name: "ban", rest: "<@123> spam" });
  assert.equal(commands.has(parseCommandLine("+1")!.name), false, "« +1 » ne correspond a aucune commande : ignore");
  assert.equal(parseCommandLine("/ban x"), null);
  assert.equal(parseCommandLine("salut +ban"), null);
  assert.deepEqual(tokenize('a "b c" nom:"d e" «f g»').map((t) => [t.name, t.value]), [[undefined, "a"], [undefined, "b c"], ["nom", "d e"], [undefined, "f g"]]);

  const ban = commands.get("ban")!;
  assert.deepEqual(usageOf(ban), ["+ban <membre> [supprimer_messages] [raison]"]);
  assert.ok(usageOf(commands.get("backup")!).includes("+backup info <code>"));

  const bob = { id: "123456789012345678", user: { id: "123456789012345678", username: "bob", globalName: null }, displayName: "Bob" };
  const message = {
    guild: {
      members: { cache: new Collection([[bob.id, bob]]), fetch: async (q: unknown) => (typeof q === "string" ? (q === bob.id ? bob : null) : new Collection()) },
      channels: { cache: new Collection() },
      roles: { cache: new Collection() },
    },
    client: { users: { fetch: async () => null } },
  } as never;
  const opts = (ban.data.toJSON().options ?? []) as never;
  // Le nombre facultatif est saute quand le mot n'est pas un nombre ; la raison prend toute la fin.
  let v = await resolveArgs(message, opts, `<@${bob.id}> spam de liens\nrépété`);
  assert.equal(v.get("membre")?.value, bob.id);
  assert.equal(v.has("supprimer_messages"), false);
  assert.equal(v.get("raison")?.value, "spam de liens\nrépété");
  v = await resolveArgs(message, opts, `bob 7 flood`);
  assert.equal(v.get("membre")?.value, bob.id, "membre retrouve par son nom");
  assert.equal(v.get("supprimer_messages")?.value, 7);
  assert.equal(v.get("raison")?.value, "flood");
  v = await resolveArgs(message, opts, `${bob.id} raison:"abus" supprimer_messages:1`);
  assert.equal(v.get("raison")?.value, "abus");
  assert.equal(v.get("supprimer_messages")?.value, 1);
  await assert.rejects(resolveArgs(message, opts, ""), UsageError, "membre obligatoire");
  await assert.rejects(resolveArgs(message, opts, "inconnu"), UsageError);
  await assert.rejects(resolveArgs(message, opts, `${bob.id} 99 x`), UsageError, "supprimer_messages au plus 7");

  const coin = (commands.get("coinflip")!.data.toJSON().options ?? []) as never;
  v = await resolveArgs(message, coin, "TAILS 50");
  assert.equal(v.get("choix")?.value, "tails");
  assert.equal(v.get("mise")?.value, 50);
});

test("+nick : nom du bot sur le serveur", async () => {
  const { cleanNickname } = await import("../src/modules/core");
  assert.equal(cleanNickname("  Nova   Bot "), "Nova Bot");
  assert.equal(cleanNickname(null), null, "sans nom : nom d'origine");
  assert.equal(cleanNickname("reset"), null);
  assert.equal(cleanNickname("x".repeat(33)), undefined, "trop long");
  assert.ok(commands.has("nick"));
  assert.deepEqual((await import("../src/bot/prefix")).usageOf(commands.get("nick")!), ["+nick <membre> [pseudo]"]);
});

test("+say : repete le texte tel quel, reserve aux moderateurs", async () => {
  const { sayText } = await import("../src/modules/core/utilityCommands");
  assert.equal(sayText("+say test"), "test");
  assert.equal(sayText("+SAY  **Salut** <@1>"), "**Salut** <@1>");
  assert.equal(sayText("+say\nligne 1\nligne 2"), "ligne 1\nligne 2", "retours a la ligne gardes");
  assert.equal(sayText("+say"), "");
  const json = commands.get("say")!.data.toJSON();
  assert.equal(json.default_member_permissions, String((await import("discord.js")).PermissionFlagsBits.ModerateMembers), "staff seulement");
});

test("permissions des commandes staff : moderateurs / admins", async () => {
  const perm = (name: string) => BigInt(commands.get(name)!.data.toJSON().default_member_permissions ?? 0);
  const MOD = (1n << 40n) | (1n << 13n) | (1n << 27n); // exclure, gerer les messages, gerer les pseudos
  const ADMIN = MOD | (1n << 2n); // + bannir
  for (const c of ["warn", "mute", "tempmute", "unmute", "say", "nick", "casier", "purge"]) assert.equal(perm(c) & ~MOD, 0n, `${c} : moderateur`);
  for (const c of ["unwarn", "pardon", "appels", "lockdown", "ban", "tempban", "unban"]) {
    assert.equal(perm(c) & ~ADMIN, 0n, `${c} : admin`);
    assert.notEqual(perm(c) & ~MOD, 0n, `${c} : pas moderateur`);
  }
  const { usageOf } = await import("../src/bot/prefix");
  assert.deepEqual(usageOf(commands.get("pardon")!), ["+pardon [membre] <dossier>"]);
  assert.equal(commands.get("kick")!.orPermission, 1n << 2n, "+kick : ouvert aux admins qui peuvent bannir");
});

test("+roleadd / +delrole : duree facultative", async () => {
  const { roleDuration } = await import("../src/modules/core/roleCommands");
  assert.equal(roleDuration(null), null, "sans duree : pour toujours");
  assert.equal(roleDuration("1d"), 86_400_000);
  assert.equal(roleDuration("2w"), 14 * 86_400_000);
  assert.equal(roleDuration("bof"), undefined);
  assert.equal(roleDuration("400d"), undefined, "1 an au plus");
  const { usageOf } = await import("../src/bot/prefix");
  assert.deepEqual(usageOf(commands.get("roleadd")!), ["+roleadd <membre> <role> [duree]"]);
  assert.deepEqual(usageOf(commands.get("delrole")!), ["+delrole <membre> <role> [duree]"]);
});

test("grades du staff : tri du panel, rankup, derank, essai", async () => {
  const r = await import("../src/modules/ranks");
  const sorted = r.sortLadder([
    { roleId: "c", rank: 0 },
    { roleId: "b", rank: 2 },
    { roleId: "a", rank: 1 },
    { roleId: null, rank: 3 },
    { roleId: "a", rank: 5 },
    { roleId: "d", rank: 9 },
  ]);
  assert.deepEqual(sorted, [{ roleId: "a", rank: 1 }, { roleId: "b", rank: 2 }, { roleId: "d", rank: 3 }, { roleId: "c", rank: 4 }], "rang vide = en dernier, doublons retires");
  const ladder = ["fondateur", "admin", "modo", "helper"];
  assert.equal(r.rankIndex(["x", "modo", "helper"], ladder), 2, "le plus haut grade compte");
  assert.equal(r.rankIndex(["x"], ladder), null);
  const { config } = await import("../src/config");
  config.ownerIds.push("638039731300728887");
  assert.equal(r.actorRank("638039731300728887", "own", [], ladder), -Infinity, "createur du bot");
  assert.equal(r.actorRank("own", "own", [], ladder), -1, "proprietaire au-dessus du fondateur");
  assert.equal(r.actorRank("u", "own", [], ladder), Infinity, "sans grade");
  // Admin (1) : sans grade -> helper ; helper -> modo ; modo -> admin refuse (egal a son grade).
  assert.deepEqual(r.planRankup(null, 4, 1), { ok: true, to: 3 });
  assert.deepEqual(r.planRankup(3, 4, 1), { ok: true, to: 2 });
  assert.equal(r.planRankup(2, 4, 1).ok, false, "pas de grade egal au sien");
  assert.equal(r.planRankup(1, 4, 1).ok, false, "pas de membre de son grade");
  assert.equal(r.planRankup(0, 4, -Infinity).ok, false, "deja au sommet");
  assert.deepEqual(r.planRankup(1, 4, -Infinity), { ok: true, to: 0 }, "le createur du bot passe partout");
  assert.equal(r.planRankup(null, 0, -1).ok, false, "aucun grade regle");
  assert.deepEqual(r.planDerank(2, 4, 1), { ok: true, to: 3 });
  assert.deepEqual(r.planDerank(3, 4, 1), { ok: true, to: null }, "sous le dernier grade : plus de role staff");
  assert.equal(r.planDerank(null, 4, 1).ok, false);
  assert.equal(r.planDerank(1, 4, 1).ok, false, "pas un membre de son grade");
  assert.equal(r.canDecide(1, ladder, "modo"), true);
  assert.equal(r.canDecide(2, ladder, "modo"), false);
  assert.equal(r.canDecide(-1, ladder, "fondateur"), true);
  for (const c of ["rankup", "derank", "rankdown"]) assert.ok(commands.has(c), c);
  const { usageOf } = await import("../src/bot/prefix");
  assert.deepEqual(usageOf(commands.get("rankup")!), ["+rankup <membre> [essai]"]);
  assert.deepEqual(usageOf(commands.get("quiz")!), ["+quiz [id] [categorie]"]);
  const { db } = await import("../src/db");
  assert.ok(db().prepare("SELECT name FROM sqlite_master WHERE name = 'rank_trials'").get(), "table des essais");
});

test("+emoji add : emojis d'un autre serveur, lien ou image jointe", async () => {
  const { emojiArgs, emojiName, emojiSources } = await import("../src/modules/core/emojiCommand");
  assert.equal(emojiArgs("+emoji chat").trim(), "chat", "sans add");
  assert.equal(emojiArgs("+Emoji add chat").trim(), "chat", "avec add");
  const { isEmojiRemoval, emojisToRemove, emojiRename } = await import("../src/modules/core/emojiCommand");
  assert.deepEqual(emojiRename("+emoji rename <:chat:111111111111111111> chat noir"), { target: "<:chat:111111111111111111>", name: "chat_noir" });
  assert.deepEqual(emojiRename("+emoji rename :chat:"), { target: ":chat:", name: null });
  assert.equal(emojiRename("+emoji chat"), null);
  assert.equal(isEmojiRemoval("+emoji remove :chat:"), true);
  assert.equal(isEmojiRemoval("+emoji removal"), false, "un nom qui commence par remove reste un ajout");
  const server = [{ id: "111111111111111111", name: "chat" }, { id: "222222222222222222", name: "Coeur" }];
  assert.deepEqual(emojisToRemove("+emoji remove <:chat:111111111111111111> :coeur: inconnu", server), { found: server, missing: ["inconnu"] });
  assert.equal(emojiName("Chat Noir!"), "Chat_Noir");
  assert.equal(emojiName("é"), null);
  assert.deepEqual(emojiSources(" <:chat:123456789012345678>", []), [{ name: "chat", url: "https://cdn.discordapp.com/emojis/123456789012345678.png" }]);
  assert.deepEqual(emojiSources(" <a:danse:123456789012345678> fete", []), [{ name: "fete", url: "https://cdn.discordapp.com/emojis/123456789012345678.gif" }], "un nom apres un seul emoji");
  assert.equal((emojiSources("<:a1:111111111111111111> <:b2:222222222222222222> <:a1:111111111111111111>", []) as unknown[]).length, 2, "doublons retires");
  assert.deepEqual(emojiSources(" https://exemple.fr/img/coeur.png", []), [{ name: "coeur", url: "https://exemple.fr/img/coeur.png" }]);
  assert.deepEqual(emojiSources(" minou", [{ url: "https://cdn/x.png", name: "x.png", contentType: "image/png" }]), [{ name: "minou", url: "https://cdn/x.png" }]);
  assert.match(emojiSources(" 😀", []) as string, /emoji de base/);
  assert.match(emojiSources("", []) as string, /Colle un emoji/);
  const { usageOf } = await import("../src/bot/prefix");
  assert.deepEqual(usageOf(commands.get("emoji")!), ["+emoji [emoji] [nom]"]);
});

test("+sticker : ajouter, renommer, retirer", async () => {
  const { stickerArgs, stickerName, renameParts, findSticker } = await import("../src/modules/core/stickerCommand");
  assert.deepEqual(stickerArgs("+stickers add Gros chat"), { action: "add", text: "Gros chat" });
  assert.deepEqual(stickerArgs("+sticker Gros chat"), { action: "add", text: "Gros chat" }, "add facultatif");
  assert.deepEqual(stickerArgs("+sticker rename a -> b"), { action: "rename", text: "a -> b" });
  assert.deepEqual(stickerArgs("+sticker remove Gros chat"), { action: "remove", text: "Gros chat" });
  assert.deepEqual(stickerArgs("+sticker removal"), { action: "add", text: "removal" }, "un nom qui commence par remove reste un ajout");
  assert.equal(stickerName("x"), null);
  assert.equal(stickerName("  Gros   chat "), "Gros chat");
  assert.deepEqual(renameParts("Gros chat -> Petit chat"), { from: "Gros chat", to: "Petit chat" });
  assert.deepEqual(renameParts("Petit chat"), { from: null, to: "Petit chat" });
  const list = [{ id: "1", name: "Gros chat" }, { id: "2", name: "Coeur" }];
  assert.equal(findSticker("gros CHAT", list)?.id, "1");
  assert.equal(findSticker("2", list)?.name, "Coeur");
  assert.ok(commands.has("sticker") && commands.has("stickers"));
});

test("+soundboard : ajouter, renommer, retirer", async () => {
  const { soundArgs, parseSoundAdd } = await import("../src/modules/core/soundboardCommand");
  assert.deepEqual(soundArgs("+soundboard add Gros rire"), { action: "add", text: "Gros rire" });
  assert.deepEqual(soundArgs("+Soundboard Gros rire"), { action: "add", text: "Gros rire" }, "add facultatif");
  assert.deepEqual(soundArgs("+soundboard rename a -> b"), { action: "rename", text: "a -> b" });
  assert.deepEqual(soundArgs("+soundboard remove Gros rire"), { action: "remove", text: "Gros rire" });
  assert.deepEqual(parseSoundAdd("Gros rire 😂"), { url: null, emojiId: null, emojiName: "😂", name: "Gros rire" });
  assert.deepEqual(parseSoundAdd("https://x.fr/a.mp3 boum <:feu:123456789012345678>"), { url: "https://x.fr/a.mp3", emojiId: "123456789012345678", emojiName: null, name: "boum" });
  assert.deepEqual(parseSoundAdd("123456789012345678 copie"), { url: "https://cdn.discordapp.com/soundboard-sounds/123456789012345678", emojiId: null, emojiName: null, name: "copie" });
  assert.equal(parseSoundAdd("x").name, null);
});

test("+emoji, +sticker, +soundboard : reserves a « Gerer les expressions »", () => {
  const { PermissionFlagsBits } = require("discord.js") as typeof import("discord.js");
  for (const c of ["emoji", "sticker", "stickers", "soundboard"]) {
    assert.equal(commands.get(c)!.data.toJSON().default_member_permissions, String(PermissionFlagsBits.ManageGuildExpressions), c);
  }
});

test("createur du bot : passe les permissions des commandes partout", async () => {
  const { isBotOwner } = await import("../src/bot/owners");
  const { config } = await import("../src/config");
  config.ownerIds.push("638039731300728887");
  assert.equal(isBotOwner("638039731300728887"), true);
  assert.equal(isBotOwner("123"), false);
  const src = (await import("node:fs")).readFileSync(path.join(__dirname, "..", "src", "bot", "prefix.ts"), "utf8");
  assert.match(src, /!isBotOwner\(message\.author\.id\) && !message\.member\.permissions\.has/, "verification des permissions du prefixe");
});

test("+appels : contestations en attente, plus anciennes d'abord, avec boutons", async () => {
  const { pendingAppeals, appealMessage } = await import("../src/modules/appeals");
  const ins = db().prepare("INSERT INTO appeals (guild_id, user_id, username, sanction, message, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const g = "appels-guild";
  const a = Number(ins.run(g, "u1", "un", "ban", "pardon", 2000).lastInsertRowid);
  const b = Number(ins.run(g, "u2", "deux", "mute", "svp", 1000).lastInsertRowid);
  const c = Number(ins.run(g, "u3", "trois", "ban", "deja vu", 1500).lastInsertRowid);
  db().prepare("UPDATE appeals SET status = 'refused' WHERE id = ?").run(c);
  ins.run("autre-guild", "u4", "quatre", "ban", "x", 500);
  assert.deepEqual(pendingAppeals(g).map((r) => r.id), [b, a]);
  const msg = appealMessage(g, pendingAppeals(g)[0], "https://cdn.discordapp.com/embed/avatars/0.png");
  const row = msg.components[1].toJSON() as { components: { custom_id: string }[] };
  assert.deepEqual(row.components.map((x) => x.custom_id), [`apl:accept:${b}`, `apl:refuse:${b}`]);
  assert.ok(commands.has("appels"));
  assert.equal(commands.get("appels")!.data.toJSON().default_member_permissions, String(1n << 2n), "Bannir des membres (admins)");
});

test("bienvenue : message simple « Bienvenue @membre » dans le salon choisi", async () => {
  const { sendSimple } = await import("../src/modules/welcome");
  const g = "simple-welcome-guild";
  const sent: { content: string; allowedMentions: unknown }[] = [];
  const channel = { isTextBased: () => true, send: async (p: never) => void sent.push(p) };
  const member = { id: "42", user: { username: "bob" }, displayName: "Bob", guild: { id: g, name: "Nova", memberCount: 10, channels: { cache: new Map([["c1", channel]]) } } } as never;
  await sendSimple(member);
  assert.equal(sent.length, 0, "sans salon : rien");
  replaceGuildConfigSection(g, "welcome", { ...moduleConfig(g, "welcome"), simple: { channelId: "c1", message: "" } });
  await sendSimple(member);
  assert.equal(sent[0].content, "Bienvenue <@42> !", "message par defaut");
  replaceGuildConfigSection(g, "welcome", { ...moduleConfig(g, "welcome"), simple: { channelId: "c1", message: "Salut {user.name}, bienvenue sur {server}" } });
  await sendSimple(member);
  assert.equal(sent[1].content, "Salut Bob, bienvenue sur Nova");
  assert.deepEqual(sent[1].allowedMentions, { users: ["42"] });
});

test("+afk, +userinfo et +nick @membre pseudo", async () => {
  const { getAfk, setAfk, clearAfk, afkNickname, userInfoFields } = await import("../src/modules/core/utilityCommands");
  const { resolveArgs, UsageError } = await import("../src/bot/prefix");
  const { Collection } = await import("discord.js");
  setAfk("afk-g", "u1", { reason: "manger", since: 1000, oldNick: null });
  assert.deepEqual(getAfk("afk-g", "u1"), { reason: "manger", since: 1000, oldNick: null });
  setAfk("afk-g", "u2", { reason: null, since: 5, oldNick: undefined });
  assert.equal(getAfk("afk-g", "u2")!.oldNick, undefined, "pseudo non touche");
  assert.equal(getAfk("autre", "u1"), null, "par serveur");
  clearAfk("afk-g", "u1");
  assert.equal(getAfk("afk-g", "u1"), null);
  assert.equal(afkNickname("Bob"), "[AFK] Bob");
  assert.equal(afkNickname("x".repeat(40)).length, 32);

  const user = { id: "9", username: "bob", globalName: "Bob", createdTimestamp: 0, bot: false } as never;
  const fields = userInfoFields(user, null, { afk: { reason: "dodo", since: 0, oldNick: undefined }, cases: 2 });
  assert.ok(fields.some((f) => f.name === "AFK" && f.value.includes("dodo")));
  assert.ok(fields.some((f) => f.value.includes("N'est pas sur ce serveur")));
  assert.ok(fields.some((f) => f.name === "Sanctions" && f.value.startsWith("2")));
  assert.ok(!userInfoFields(user, null, { afk: null, cases: null }).some((f) => f.name === "Sanctions"), "sanctions cachees hors staff");

  const bob = { id: "123456789012345678", user: { id: "123456789012345678", username: "bob", globalName: null }, displayName: "Bob" };
  const message = {
    guild: { members: { cache: new Collection([[bob.id, bob]]), fetch: async (q: unknown) => (typeof q === "string" ? (q === bob.id ? bob : null) : new Collection()) }, channels: { cache: new Collection() }, roles: { cache: new Collection() } },
    client: { users: { fetch: async () => null } },
  } as never;
  const nickOpts = (commands.get("nick")!.data.toJSON().options ?? []) as never;
  const v = await resolveArgs(message, nickOpts, `<@${bob.id}> Le Grand Bob`);
  assert.equal(v.get("membre")?.value, bob.id);
  assert.equal(v.get("pseudo")?.value, "Le Grand Bob");
  const info = (commands.get("userinfo")!.data.toJSON().options ?? []) as never;
  assert.equal((await resolveArgs(message, info, "")).size, 0, "sans argument : soi-meme");
  await assert.rejects(resolveArgs(message, info, "inconnu"), UsageError, "nom introuvable signale");
});
