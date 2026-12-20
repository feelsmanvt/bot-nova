import { test } from "node:test";
import assert from "node:assert/strict";
import { ChannelType, Collection, PermissionFlagsBits } from "discord.js";
import type { EscalationStep } from "../src/core/guildConfig";
import { commands } from "../src/bot/registry";
import { purgeMatches } from "../src/modules/moderation/commands";
import { caseCard } from "../src/modules/moderation/actions";
import { logCard } from "../src/modules/logs/card";
import { logContent, saveWebLog, countWebLogs, listWebLogs } from "../src/modules/logs/history";
import { t } from "../src/i18n";
import { checkHierarchy } from "../src/modules/moderation/hierarchy";
import { activeStrikePoints, createCase, deactivateCase, escalationFor, getCase, listCases } from "../src/modules/moderation/service";
import { setPermissionBit } from "../src/modules/moderation/channelLock";
import { channelUpdateMessages } from "../src/modules/logs";

const GUILD = "300000000000000003";
const DAY = 86_400_000;

test("les modifications de salon sont consignées en texte avec avant, après et auteur", () => {
  const before = { id: "channel-1", name: "general", topic: null, rateLimitPerUser: 0, type: ChannelType.GuildText };
  const after = { id: "channel-1", name: "annonces", topic: "Faut parler ici les gens", rateLimitPerUser: 30, type: ChannelType.GuildAnnouncement };
  assert.deepEqual(channelUpdateMessages(before, after, "user-1"), [
    'The channel name has changed from "general" to "annonces" in <#channel-1> by <@user-1>',
    'The channel description has changed from "nothing" to "Faut parler ici les gens" in <#channel-1> by <@user-1>',
    'The slowmode has changed from "off" to "30 seconds" in <#channel-1> by <@user-1>',
    'The channel type has changed from "Text channel" to "Announcement channel" in <#channel-1> by <@user-1>',
  ]);
  assert.deepEqual(channelUpdateMessages(before, before, null), []);
});

test("lock et unlock ne modifient que le bit d’envoi de messages", () => {
  const current = {
    allow: PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages,
    deny: PermissionFlagsBits.AttachFiles,
  };
  const locked = setPermissionBit(current, PermissionFlagsBits.SendMessages, "deny");
  assert.equal(locked.allow & PermissionFlagsBits.SendMessages, 0n);
  assert.notEqual(locked.deny & PermissionFlagsBits.SendMessages, 0n);
  assert.notEqual(locked.allow & PermissionFlagsBits.ViewChannel, 0n);
  assert.notEqual(locked.deny & PermissionFlagsBits.AttachFiles, 0n);
  assert.deepEqual(setPermissionBit(locked, PermissionFlagsBits.SendMessages, "allow"), current);
  assert.deepEqual(setPermissionBit(locked, PermissionFlagsBits.SendMessages, "neutral"), {
    allow: PermissionFlagsBits.ViewChannel,
    deny: PermissionFlagsBits.AttachFiles,
  });
});

test("les numeros de dossier s'incrementent par serveur", () => {
  const a = createCase({ guildId: GUILD, type: "warn", userId: "u1", moderatorId: "m1", reason: "spam", points: 1 });
  const b = createCase({ guildId: GUILD, type: "kick", userId: "u2", moderatorId: "m1" });
  const other = createCase({ guildId: "399999999999999999", type: "warn", userId: "u1", moderatorId: "m1" });
  assert.equal(b.caseNumber, a.caseNumber + 1);
  assert.equal(other.caseNumber, 1);
  assert.equal(getCase(GUILD, a.caseNumber)?.reason, "spam");
  assert.equal(listCases(GUILD, "u1").length, 1);
});

test("points de strike : expiration et pardon", () => {
  const now = 1_000 * DAY;
  createCase({ guildId: GUILD, type: "warn", userId: "s1", moderatorId: "m", points: 2, now: now - 40 * DAY });
  const recent = createCase({ guildId: GUILD, type: "warn", userId: "s1", moderatorId: "m", points: 3, now: now - DAY });
  createCase({ guildId: GUILD, type: "warn", userId: "s1", moderatorId: "m", points: 1, now });
  assert.equal(activeStrikePoints(GUILD, "s1", 30, now), 4);
  assert.equal(activeStrikePoints(GUILD, "s1", 0, now), 6);
  assert.equal(deactivateCase(GUILD, recent.caseNumber), true);
  assert.equal(deactivateCase(GUILD, recent.caseNumber), false);
  assert.equal(activeStrikePoints(GUILD, "s1", 30, now), 1);
});

test("escalade : palier franchi, plusieurs paliers, aucun palier", () => {
  const steps: EscalationStep[] = [
    { threshold: 3, action: "mute", durationMs: 3_600_000 },
    { threshold: 5, action: "kick" },
    { threshold: 7, action: "ban" },
  ];
  assert.equal(escalationFor(steps, 0, 2), null);
  assert.equal(escalationFor(steps, 2, 3)?.action, "mute");
  assert.equal(escalationFor(steps, 3, 4), null, "un palier deja depasse ne se redeclenche pas");
  assert.equal(escalationFor(steps, 2, 6)?.action, "kick", "la plus haute sanction franchie l'emporte");
  assert.equal(escalationFor(steps, 6, 20)?.action, "ban");
  assert.equal(escalationFor([], 0, 99), null);
});

test("hierarchie des roles", () => {
  const base = { ownerId: "owner", bot: { id: "bot", highestPosition: 10 } };
  const mod = { id: "mod", highestPosition: 8 };
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: { id: "x", highestPosition: 3 } }), "ok");
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: mod }), "self");
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: { id: "owner", highestPosition: 0 } }), "owner");
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: { id: "x", highestPosition: 8 } }), "moderator");
  // Le proprietaire peut viser plus haut que lui-meme, mais jamais au-dessus du bot.
  const owner = { id: "owner", highestPosition: 1 };
  assert.equal(checkHierarchy({ ...base, moderator: owner, target: { id: "x", highestPosition: 9 } }), "ok");
  assert.equal(checkHierarchy({ ...base, moderator: owner, target: { id: "x", highestPosition: 10 } }), "bot");
});

test("filtres de /purge", () => {
  const msg = (over: Partial<{ bot: boolean; id: string; content: string; embeds: number; files: number }>) => ({
    author: { id: over.id ?? "u", bot: over.bot ?? false },
    content: over.content ?? "",
    embeds: new Array(over.embeds ?? 0).fill({}),
    attachments: new Collection(Array.from({ length: over.files ?? 0 }, (_, i) => [String(i), {}])),
  }) as never;
  assert.equal(purgeMatches(msg({}), null, null), true);
  assert.equal(purgeMatches(msg({ id: "a" }), null, "b"), false);
  assert.equal(purgeMatches(msg({ bot: true }), "bots", null), true);
  assert.equal(purgeMatches(msg({}), "bots", null), false);
  assert.equal(purgeMatches(msg({ content: "va sur https://x.y" }), "liens", null), true);
  assert.equal(purgeMatches(msg({ content: "discord.gg/abc" }), "liens", null), true);
  assert.equal(purgeMatches(msg({ content: "salut" }), "liens", null), false);
  assert.equal(purgeMatches(msg({ embeds: 1 }), "embeds", null), true);
  assert.equal(purgeMatches(msg({ files: 2 }), "fichiers", null), true);
});

test("toutes les commandes slash sont valides pour l'API Discord", () => {
  assert.ok(commands.size >= 15);
  for (const command of commands.values()) {
    const json = command.data.toJSON();
    assert.match(json.name, /^[a-z0-9_-]{1,32}$/);
    assert.ok(json.description.length >= 1 && json.description.length <= 100, json.name);
    for (const option of json.options ?? []) assert.ok(option.description.length <= 100, `${json.name}.${option.name}`);
  }
  // Moindre privilege : aucune commande ne doit exiger Administrator.
  for (const command of commands.values()) assert.notEqual(command.data.toJSON().default_member_permissions, "8");
});

test("carte de log generique : avec membre, sans membre, blocs avant/apres", () => {
  const withUser = JSON.stringify(
    logCard({
      target: { id: "1", username: "nuit", avatarUrl: "https://x/a.png" },
      color: 1,
      headline: "✏️ **Message modifié**",
      blocks: [
        { label: "Avant", text: "salut" },
        { label: "Après", text: "salut ```hack```" },
      ],
      footer: ["🆔 `9`"],
    }).toJSON(),
  );
  assert.match(withUser, /"url":"https:\/\/x\/a.png"/);
  assert.match(withUser, /\*\*Avant\*\*\\n```\\nsalut\\n```/);
  assert.match(withUser, /salut ʼʼʼhackʼʼʼ/);
  assert.match(withUser, /-# 🆔 `9`/);
  const longChange = "texte".repeat(150);
  assert.match(JSON.stringify(logCard({
    title: "Serveur",
    color: 1,
    headline: "Salon modifié",
    blocks: [{ label: "Description", text: longChange, max: 2200 }],
    footer: [],
  }).toJSON()), new RegExp(longChange));
  const noTarget = logCard({ title: "Serveur", thumbnailUrl: null, color: 1, headline: "🧹 purge", footer: [] }).toJSON();
  assert.equal(noTarget.components[0].type, 10, "sans vignette : simple texte en en-tete");
  assert.match(JSON.stringify(noTarget), /## Serveur/);
});

test("historique du panel : extrait le texte des cartes et filtre les entrees par serveur", () => {
  const card = logCard({ title: "Serveur", color: 1, headline: "Membre banni", block: "spam", footer: [] });
  const content = logContent(card.toJSON());
  assert.match(content, /Membre banni/);
  assert.match(content, /spam/);
  const before = countWebLogs("history-guild", "moderation");
  saveWebLog("history-guild", "moderation", content, 1234);
  saveWebLog("different-guild", "moderation", "secret", 1235);
  assert.equal(countWebLogs("history-guild", "moderation"), before + 1);
  assert.deepEqual(listWebLogs("history-guild", 10, 0, "moderation").at(0), {
    id: listWebLogs("history-guild", 1, 0, "moderation")[0].id,
    category: "moderation",
    content,
    createdAt: 1234,
  });

  test("historique des logs : filtre par membre, salon et période", () => {
    const memberId = "638039731300728887";
    const channelId = "638039731300728888";
    const now = Date.now();
    saveWebLog(GUILD, "server", `Channel <#${channelId}> changed by <@${memberId}>`, now);
    const date = new Date(now).toISOString().slice(0, 10);
    const filters = { from: date, to: date, member: memberId, channel: channelId };
    assert.equal(countWebLogs(GUILD, "server", "", filters), 1);
    assert.match(listWebLogs(GUILD, 5, 0, "server", "", filters)[0].content, /changed by/);
    assert.equal(countWebLogs(GUILD, "server", "", { ...filters, member: "638039731300728889" }), 0);
  });
  assert.deepEqual(listWebLogs("history-guild", 10, 0, "members"), []);
  saveWebLog("history-guild", "server", "Salon #annonces créé", 1235);
  assert.equal(countWebLogs("history-guild", "moderation", "BANNI"), before + 1);
  assert.equal(listWebLogs("history-guild", 10, 0, "server", "ANNONCES")[0].content, "Salon #annonces créé");
  assert.deepEqual(listWebLogs("history-guild", 10, 0, "moderation", "annonces"), []);
});

test("carte de log d'une sanction : PP, duree, raison et statut du MP", () => {
  const ctx = { t: (key: string, vars: Record<string, string | number> = {}) => t("fr", key, vars) };
  const c = createCase({ guildId: GUILD, type: "mute", userId: "638039731300728887", moderatorId: "42", reason: "spam ```x```", durationMs: 60_000, now: 1_000_000 });
  const user = { id: "638039731300728887", username: "feelsmanvt", displayAvatarURL: () => "https://cdn.discordapp.com/avatars/1/a.png" };
  const json = JSON.stringify(caseCard(c, user as never, ctx, false).toJSON());
  assert.match(json, /## <@638039731300728887> \(feelsmanvt\)/);
  assert.match(json, /avatars\/1\/a\.png/, "la PP du membre sanctionne sert de vignette");
  assert.match(json, /⏱️ \*\*Mute\*\* <t:1060:R> \(`1m`\) :/);
  assert.match(json, /spam ʼʼʼxʼʼʼ/, "les ``` de la raison ne cassent pas le bloc");
  assert.match(json, /Le DM n'a pas été envoyé/);
  assert.match(json, new RegExp(`#${c.caseNumber}\` • Mod : <@42>`));
  assert.doesNotMatch(JSON.stringify(caseCard(c, user as never, ctx, null).toJSON()), /DM/, "pas de ligne MP quand sans objet");
});
test("unwarn : dernier avertissement actif, ou dossier precis du membre", async () => {
  const { warnToRemove } = await import("../src/modules/moderation/service");
  const base = { id: 0, guildId: "g", moderatorId: "m", reason: null, points: 1, durationMs: null, expiresAt: null, createdAt: 0 };
  const cases = [
    { ...base, caseNumber: 1, type: "warn" as const, userId: "u", active: true },
    { ...base, caseNumber: 2, type: "ban" as const, userId: "u", active: true },
    { ...base, caseNumber: 3, type: "warn" as const, userId: "u", active: false },
    { ...base, caseNumber: 4, type: "warn" as const, userId: "u", active: true },
    { ...base, caseNumber: 5, type: "warn" as const, userId: "autre", active: true },
  ];
  assert.equal(warnToRemove(cases, "u", null)?.caseNumber, 4);
  assert.equal(warnToRemove(cases, "u", 1)?.caseNumber, 1);
  assert.equal(warnToRemove(cases, "u", 2), null, "pas un avertissement");
  assert.equal(warnToRemove(cases, "u", 3), null, "deja retire");
  assert.equal(warnToRemove(cases, "u", 5), null, "autre membre");
  assert.equal(warnToRemove([], "u", null), null);
});

test("anti double compte : IP chiffree, comptes lies et bans definitifs", async () => {
  const { normalizeIp, hashIp, recordIp, accountsSharingIp, isPermanentBan } = await import("../src/modules/verification/altGuard");
  const { createCase } = await import("../src/modules/moderation/service");
  assert.equal(normalizeIp("126.1.1.1"), "126.1.1.1");
  assert.equal(normalizeIp("::ffff:126.1.1.1"), "126.1.1.1");
  assert.equal(normalizeIp("2a01:cb00:1234:5600:aaaa:bbbb:cccc:dddd"), "2a01:cb00:1234:5600::/64");
  assert.equal(normalizeIp("2a01:cb00:1234:5600::1"), "2a01:cb00:1234:5600::/64", "meme abonne IPv6");
  assert.equal(normalizeIp(""), null);
  const h = hashIp("126.1.1.1", "secret")!;
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(h, /126/, "l'IP n'apparait pas en clair");
  assert.equal(hashIp("126.1.1.1", "secret"), h);
  assert.notEqual(hashIp("126.1.1.2", "secret"), h);

  const g = "alt-guild";
  recordIp(g, "batman", h);
  recordIp(g, "machin", h);
  recordIp(g, "autre", hashIp("8.8.8.8", "secret")!);
  recordIp("autre-serveur", "robin", h);
  assert.deepEqual(accountsSharingIp(g, "batman"), ["machin"]);
  assert.deepEqual(accountsSharingIp(g, "nouveau", h), ["batman", "machin"].filter((x) => accountsSharingIp(g, "nouveau", h).includes(x)));
  assert.equal(accountsSharingIp(g, "nouveau", h).length, 2);
  assert.deepEqual(accountsSharingIp(g, "autre"), [], "IP differente");
  recordIp(g, "vieux", hashIp("9.9.9.9", "secret")!, Date.now() - 200 * 24 * 60 * 60 * 1000);
  recordIp(g, "frais", hashIp("9.9.9.9", "secret")!);
  assert.deepEqual(accountsSharingIp(g, "frais"), [], "empreintes de plus de 180 jours effacees");

  assert.equal(isPermanentBan(g, "batman"), true, "ban sans dossier (fait dans Discord) = definitif");
  createCase({ guildId: g, type: "tempban", userId: "temp", moderatorId: "m", reason: null, durationMs: 3_600_000 });
  assert.equal(isPermanentBan(g, "temp"), false);
  createCase({ guildId: g, type: "ban", userId: "temp", moderatorId: "m", reason: null });
  assert.equal(isPermanentBan(g, "temp"), true, "le dernier ban compte");
});
