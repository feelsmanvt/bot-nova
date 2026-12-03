import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PermissionFlagsBits, PermissionsBitField, ChannelType } from "discord.js";
import { DEFAULT_GUILD_CONFIG, type GuildConfig } from "../src/core/guildConfig";
import { RateWindow } from "../src/core/rateWindow";
import { capsPercent, evaluateRule, extractDomains, findBadWord, findViolation, isDomainAllowed, safeRegex, SpamTracker, type MessageFacts } from "../src/modules/automod/engine";
import { overwriteState, restoredBits } from "../src/modules/antiraid/lockdown";
import { isExempt } from "../src/modules/antinuke";
import { codeMatches, randomCode, renderCaptcha } from "../src/modules/verification/captcha";
import { createVerifyToken, readVerifyToken } from "../src/modules/verification/token";
import { channelsInCreationOrder, generateCode, isSnapshot, maskPermissions, rolesInCreationOrder, type Snapshot } from "../src/modules/backups/snapshot";
import { decodeOptions, encodeOptions } from "../src/modules/backups";

const DAY = 86_400_000;
const NOW = 1_000 * DAY;
const facts = (over: Partial<MessageFacts> = {}): MessageFacts => ({
  content: "",
  attachments: 0,
  mentionCount: 0,
  accountCreatedAt: NOW - 365 * DAY,
  joinedAt: NOW - 30 * DAY,
  roleIds: [],
  now: NOW,
  ...over,
});
const automod = (patch: Partial<GuildConfig["automod"]> = {}): GuildConfig["automod"] => ({ ...structuredClone(DEFAULT_GUILD_CONFIG.automod), ...patch });
const on = <T extends { enabled: boolean }>(f: T): T => ({ ...f, enabled: true });

// ---- AutoMod ----

test("automod : liens, domaines autorises et sous-domaines", () => {
  assert.deepEqual(extractDomains("va sur https://www.Example.com/page et http://a.b.fr:8080/x"), ["example.com", "a.b.fr"]);
  assert.equal(isDomainAllowed("music.youtube.com", ["youtube.com"]), true);
  assert.equal(isDomainAllowed("notyoutube.com", ["youtube.com"]), false);
  const cfg = automod();
  cfg.links = on(cfg.links);
  assert.equal(findViolation(cfg, facts({ content: "https://youtu.be/abc" }), 1), null);
  assert.equal(findViolation(cfg, facts({ content: "https://evil.example/x" }), 1)?.key, "links");
});

test("automod : mots interdits (casse, accents, joker, mot entier)", () => {
  assert.equal(findBadWord("Quel IDIOT celui-là", ["idiot"]), "idiot");
  assert.equal(findBadWord("c'est éNERVÉ", ["enerve"]), "enerve");
  assert.equal(findBadWord("quel connard", ["con*"]), "con*");
  assert.equal(findBadWord("de cette façon", ["con*"]), null, "pas de faux positif au milieu d'un mot");
  assert.equal(findBadWord("rien à signaler", ["idiot", ""]), null);
});

test("automod : majuscules, mentions, invitations, spam", () => {
  assert.equal(capsPercent("BONJOUR TOUT LE MONDE"), 100);
  assert.equal(capsPercent("Bonjour <@123456789012345678>"), 14);
  const cfg = automod();
  cfg.caps = on(cfg.caps);
  cfg.mentions = on(cfg.mentions);
  cfg.invites = on(cfg.invites);
  cfg.spam = on(cfg.spam);
  assert.equal(findViolation(cfg, facts({ content: "ARRETEZ DE CRIER SVP" }), 1)?.key, "caps");
  assert.equal(findViolation(cfg, facts({ content: "OK" }), 1), null, "message trop court pour le filtre majuscules");
  assert.equal(findViolation(cfg, facts({ mentionCount: 7 }), 1)?.key, "mentions");
  assert.equal(findViolation(cfg, facts({ content: "rejoins discord.gg/abcd" }), 1)?.key, "invites");
  assert.equal(findViolation(cfg, facts({ content: "salut" }), cfg.spam.maxMessages + 1)?.key, "spam");
  assert.equal(findViolation(automod(), facts({ content: "discord.gg/abcd", mentionCount: 50 }), 99), null, "filtres desactives par defaut");
});

test("automod : moteur de regles ET / OU", () => {
  const rule = {
    id: "abcd1234",
    name: "Comptes neufs avec lien",
    enabled: true,
    match: "all" as const,
    conditions: [{ type: "accountAgeBelow" as const, days: 7 }, { type: "containsLink" as const }],
    action: { delete: true, punishment: "warn" as const },
  };
  const fresh = NOW - 2 * DAY;
  assert.equal(evaluateRule(rule, facts({ accountCreatedAt: fresh, content: "https://x.y" })), true);
  assert.equal(evaluateRule(rule, facts({ accountCreatedAt: fresh, content: "salut" })), false);
  assert.equal(evaluateRule({ ...rule, match: "any" }, facts({ accountCreatedAt: fresh, content: "salut" })), true);
  assert.equal(evaluateRule({ ...rule, enabled: false }, facts({ accountCreatedAt: fresh, content: "https://x.y" })), false);
  assert.equal(evaluateRule({ ...rule, conditions: [{ type: "regex", pattern: "pr[i1]x\\s*gratuit" }] }, facts({ content: "PR1X GRATUIT ici" })), true);
  assert.equal(evaluateRule({ ...rule, conditions: [{ type: "lacksRole", roleId: "9" }] }, facts({ roleIds: ["9"] })), false);
  const violation = findViolation(automod({ rules: [rule] }), facts({ accountCreatedAt: fresh, content: "https://x.y" }), 1);
  assert.equal(violation?.key, "rule:abcd1234");
  assert.equal(violation?.reasonVars.rule, "Comptes neufs avec lien");
});

test("automod : regex invalide ou trop longue ignoree", () => {
  assert.equal(safeRegex("(["), null);
  assert.equal(safeRegex("a".repeat(201)), null);
  assert.ok(safeRegex("bonjour|salut"));
});

test("fenetres glissantes (spam, arrivees, actions)", () => {
  const spam = new SpamTracker();
  assert.equal(spam.hit("u", 0, 5000), 1);
  assert.equal(spam.hit("u", 1000, 5000), 2);
  assert.equal(spam.hit("u", 6500, 5000), 1, "les messages de plus de 5 s sont oublies");
  const joins = new RateWindow<string>();
  joins.hit("g", "a", 0, 10_000);
  joins.hit("g", "b", 5000, 10_000);
  assert.deepEqual(joins.hit("g", "c", 12_000, 10_000), ["b", "c"]);
  joins.reset("g");
  assert.deepEqual(joins.hit("g", "d", 12_000, 10_000), ["d"]);
});

// ---- Anti-raid / anti-nuke ----

test("lockdown : lecture de l'etat d'une surcharge", () => {
  const flag = PermissionFlagsBits.SendMessages;
  assert.equal(overwriteState(undefined, flag), "neutral");
  assert.equal(overwriteState({ allow: new PermissionsBitField(flag), deny: new PermissionsBitField() } as never, flag), "allow");
  assert.equal(overwriteState({ allow: new PermissionsBitField(), deny: new PermissionsBitField(flag) } as never, flag), "deny");
});

test("lockdown : restauration exacte des permissions @everyone", () => {
  const { SendMessages: send, SendMessagesInThreads: threads, CreatePublicThreads: create, ViewChannel: view, AddReactions: react } = PermissionFlagsBits;
  const locked = { allow: 0n, deny: send | threads | create };
  const neutral = { send: "neutral", threads: "neutral", create: "neutral" } as const;
  // Salon sans override avant le raid : resultat vide, donc l'override sera supprime (resynchro categorie).
  assert.deepEqual(restoredBits(locked, neutral), { allow: 0n, deny: 0n });
  // Les autres permissions deja presentes sont conservees.
  assert.deepEqual(restoredBits({ allow: view, deny: send | threads | create | react }, neutral), { allow: view, deny: react });
  // Les etats d'origine des trois permissions sont remis.
  assert.deepEqual(restoredBits(locked, { send: "allow", threads: "deny", create: "neutral" }), { allow: send, deny: threads });
  // Cache encore dans l'etat d'avant le verrouillage : meme resultat.
  assert.deepEqual(restoredBits({ allow: 0n, deny: 0n }, neutral), { allow: 0n, deny: 0n });
});

test("anti-nuke : exemptions", () => {
  const ctx = { ownerId: "owner", botId: "bot", whitelist: ["trusted"], botOwners: ["dev"] };
  for (const id of ["owner", "bot", "trusted", "dev"]) assert.equal(isExempt(id, ctx), true, id);
  assert.equal(isExempt("attacker", ctx), false);
});

// ---- Verification ----

test("captcha : code, comparaison et image PNG", () => {
  const code = randomCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(codeMatches("AB3CD4", " ab3 cd4 "), true);
  assert.equal(codeMatches("AB3CD4", "AB3CD5"), false);
  const png = renderCaptcha(code);
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("jeton de verification web : signe, lie au membre et expirant", () => {
  const secret = "s".repeat(40);
  const token = createVerifyToken("111", "222", 60_000, 1000, secret);
  assert.deepEqual(readVerifyToken(token, 2000, secret), { guildId: "111", userId: "222" });
  assert.equal(readVerifyToken(token, 70_000, secret), null, "expire");
  assert.equal(readVerifyToken(token, 2000, "autre-secret-autre-secret-autre-secret"), null, "mauvaise signature");
  const [payload, sig] = token.split(".");
  const forged = Buffer.from("111.999." + (1000 + 60_000)).toString("base64url");
  assert.equal(readVerifyToken(`${forged}.${sig}`, 2000, secret), null, "payload modifie");
  assert.equal(readVerifyToken(payload, 2000, secret), null);
});

// ---- Sauvegardes ----

const snapshot: Snapshot = {
  version: 1,
  guild: { name: "S", verificationLevel: 1, explicitContentFilter: 0, defaultMessageNotifications: 1, afkTimeout: 300, afkChannel: null, systemChannel: null },
  everyoneRef: "1",
  everyonePermissions: "0",
  roles: [
    { ref: "r1", name: "Membre", color: 0, hoist: false, mentionable: false, permissions: "0", position: 1 },
    { ref: "r3", name: "Admin", color: 0, hoist: true, mentionable: false, permissions: "8", position: 3 },
    { ref: "r2", name: "Modo", color: 0, hoist: true, mentionable: false, permissions: "0", position: 2 },
  ],
  channels: [
    { ref: "c2", name: "general", type: ChannelType.GuildText, parent: "c1", position: 0, topic: null, nsfw: false, rateLimitPerUser: 0, bitrate: null, userLimit: null, overwrites: [] },
    { ref: "c1", name: "Accueil", type: ChannelType.GuildCategory, parent: null, position: 1, topic: null, nsfw: false, rateLimitPerUser: 0, bitrate: null, userLimit: null, overwrites: [] },
  ],
};

test("sauvegardes : ordre de creation des roles et salons", () => {
  assert.deepEqual(rolesInCreationOrder(snapshot.roles).map((r) => r.name), ["Admin", "Modo", "Membre"]);
  assert.deepEqual(channelsInCreationOrder(snapshot.channels).map((c) => c.name), ["Accueil", "general"], "les categories d'abord");
});

test("sauvegardes : permissions masquees, codes, validation", () => {
  const botPerms = PermissionFlagsBits.SendMessages | PermissionFlagsBits.ViewChannel;
  assert.equal(maskPermissions((PermissionFlagsBits.Administrator | PermissionFlagsBits.SendMessages).toString(), botPerms), PermissionFlagsBits.SendMessages);
  assert.match(generateCode(), /^[A-Z2-9]{10}$/);
  assert.equal(isSnapshot(snapshot), true);
  assert.equal(isSnapshot({ ...snapshot, version: 2 }), false);
  assert.equal(isSnapshot(null), false);
  const opts = { roles: true, channels: false, settings: true, wipe: false };
  assert.equal(encodeOptions(opts), "1010");
  assert.deepEqual(decodeOptions("1010"), opts);
});

// ---- Qualite ----

test("aucun texte mal encode (mojibake) dans les sources", () => {
  const root = path.join(__dirname, "..", "src");
  const bad = /Ã[\u0080-¿]|â€|ï»¿|﻿/;
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const offenders = walk(root)
    .filter((f) => /\.(ts|ejs|css|json)$/.test(f))
    .filter((f) => bad.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(offenders, []);
});

test("configuration automatique : detection des roles de staff", async () => {
  const { staffRoleIds } = await import("../src/web/autoSetup");
  const P = PermissionFlagsBits;
  const roles = [
    { id: "everyone", managed: false, permissions: P.Administrator },
    { id: "admin", managed: false, permissions: P.Administrator },
    { id: "modo", managed: false, permissions: P.ModerateMembers | P.SendMessages },
    { id: "membre", managed: false, permissions: P.SendMessages | P.ViewChannel },
    { id: "bot", managed: true, permissions: P.Administrator },
  ];
  assert.deepEqual(staffRoleIds(roles, "everyone"), ["admin", "modo"]);
});

test("captcha : codes uniques et reponse ecrite dans le salon", async () => {
  const { uniqueCode, judgeAnswer, randomCode } = await import("../src/modules/verification/captcha");
  // Le nouveau code ne reprend jamais un code deja en attente.
  const taken = new Set<string>();
  for (let i = 0; i < 200; i++) taken.add(randomCode());
  const code = uniqueCode(taken);
  assert.equal(taken.has(code), false);
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);

  const now = 1_000;
  assert.deepEqual(judgeAnswer(undefined, "ABC", 3, now), { verdict: "none", left: 0 });
  assert.deepEqual(judgeAnswer({ code: "ABC234", expires: now - 1, attempts: 0 }, "ABC234", 3, now), { verdict: "expired", left: 0 });
  const entry = { code: "ABC234", expires: now + 60_000, attempts: 0 };
  assert.deepEqual(judgeAnswer(entry, "zzz", 3, now), { verdict: "wrong", left: 2 });
  assert.deepEqual(judgeAnswer(entry, " abc 234 ", 3, now), { verdict: "ok", left: 2 });
  assert.deepEqual(judgeAnswer(entry, "x", 3, now), { verdict: "wrong", left: 1 });
  assert.deepEqual(judgeAnswer(entry, "y", 3, now), { verdict: "tooMany", left: 0 });
});
