import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo, Server } from "node:net";
import path from "node:path";
import ejs from "ejs";
import { formatDuration } from "../src/core/duration";
import { activitySince, pushActivity, relativeTime } from "../src/core/activity";
import { Client, PermissionFlagsBits } from "discord.js";
import { DEFAULT_GUILD_CONFIG } from "../src/core/guildConfig";
import { INVITE_PERMISSIONS } from "../src/web/auth";
import { conditionValue, parseAntinuke, parseAntiraid, parseAutomod, parseLogs, parseModeration, parseModules, parseVerification } from "../src/web/forms";
import { createApp } from "../src/web/server";

let server: Server;
let base: string;

before(async () => {
  // Client jamais connecte : suffisant pour les pages publiques.
  const client = new Client({ intents: [] });
  server = createApp(client).listen(0) as unknown as Server;
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

test("la page d'accueil s'affiche avec la photo de Nocturne", async () => {
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Nocturne/);
  assert.match(html, /\/public\/img\/nocturne\.jpg/);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
});

test("les fichiers statiques sont servis", async () => {
  const css = await fetch(base + "/public/css/nocturne.css");
  assert.equal(css.status, 200);
  const text = await css.text();
  const versioned = await fetch(base + "/public/v/abc123/css/nocturne.css");
  assert.equal(versioned.status, 200, "CSS servi aussi sous un chemin versionne");
  const home = await fetch(base + "/").then((r) => r.text());
  assert.match(home, /href="\/public\/v\/[a-z0-9]+\/css\/nocturne\.css"/);
  assert.match(text, /--accent: #d6d8dd/);
  assert.match(text, /svg\.i \{/, "style des icones au trait");
});

test("le dashboard exige une connexion", async () => {
  const res = await fetch(base + "/dashboard/123", { redirect: "manual" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/login");
});

test("/login redirige vers Discord OAuth2 avec un state", async () => {
  const res = await fetch(base + "/login", { redirect: "manual" });
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get("location")!);
  assert.equal(location.hostname, "discord.com");
  assert.equal(location.searchParams.get("scope"), "identify guilds");
  assert.ok((location.searchParams.get("state") ?? "").length >= 32);
});

test("le callback OAuth2 refuse un state invalide", async () => {
  const res = await fetch(base + "/api/auth/callback/discord?code=x&state=faux");
  assert.equal(res.status, 400);
});

test("un POST sans jeton CSRF est refuse", async () => {
  const res = await fetch(base + "/dashboard/123", { method: "POST", body: new URLSearchParams({ a: "b" }), redirect: "manual" });
  assert.equal(res.status, 403);
});

test("page introuvable", async () => {
  const res = await fetch(base + "/nexiste-pas");
  assert.equal(res.status, 404);
});

test("permissions d'invitation : granulaires, jamais Administrator", () => {
  assert.equal(INVITE_PERMISSIONS.has(PermissionFlagsBits.Administrator, false), false);
  assert.ok(INVITE_PERMISSIONS.has(PermissionFlagsBits.BanMembers));
  assert.ok(INVITE_PERMISSIONS.has(PermissionFlagsBits.ViewAuditLog));
});

test("formulaire des modules", () => {
  assert.deepEqual(parseModules({ modules: "logs" }, ["moderation", "logs"]), { moderation: false, logs: true });
  assert.deepEqual(parseModules({}, ["moderation"]), { moderation: false });
});

test("formulaire de moderation : validation et tri de l'escalade", () => {
  const result = parseModeration(
    {
      warnPoints: "2",
      strikeExpiryDays: "-5",
      dmOnAction: "on",
      escalation: [
        { threshold: "5", action: "ban" },
        { threshold: "2", action: "mute", duration: "30m" },
        { threshold: "", action: "kick" },
        { threshold: "2", action: "kick" },
        { threshold: "9", action: "pirater" },
      ],
    },
    DEFAULT_GUILD_CONFIG.moderation,
  );
  assert.equal(result.warnPoints, 2);
  assert.equal(result.strikeExpiryDays, 0);
  assert.equal(result.dmOnAction, true);
  assert.deepEqual(result.escalation, [
    { threshold: 2, action: "mute", durationMs: 30 * 60_000 },
    { threshold: 5, action: "ban" },
  ]);
});

test("les pages du dashboard se rendent sans erreur", async () => {
  const views = path.join(__dirname, "..", "src", "web", "views");
  const common = {
    user: { id: "1", username: "Test", avatar: null },
    csrf: "tok",
    saved: true,
    guild: { id: "42", name: "Serveur <test>", iconUrl: null },
    config: structuredClone(DEFAULT_GUILD_CONFIG),
    navModules: [{ id: "moderation", name: "Modération" }, { id: "logs", name: "Logs" }],
  };
  const overview = await ejs.renderFile(path.join(views, "guild", "overview.ejs"), {
    ...common,
    title: "x",
    active: "overview",
    memberCount: 12,
    locales: { fr: "Français" },
    toggleable: [{ id: "moderation", name: "Modération", description: "d", commands: ["ban"] }],
    groups: [{ title: "Modération & sécurité", items: [{ id: "moderation", name: "Modération", icon: "i-hammer", description: "d", href: "/dashboard/42/moderation", commands: ["ban"] }] }],
    stats: { members: 12, online: 3, enabled: 1, total: 1, commands: 50, cases: 4 },
    botStatus: { online: true, servers: 1, users: 30, latency: 105, uptime: "2 h 14 min", tag: "Nocturne#2801" },
    activity: [{ id: 1, at: 0, icon: "i-user-plus", title: "Arrivée", detail: "<b>bob</b>", when: "il y a 2 min" }],
    userGuilds: [{ id: "42", name: "S", iconUrl: null }],
    navGroups: [{ title: "Serveur", items: [{ id: "messages", name: "Textes", href: "/x", icon: "i-pen", disabled: false, toggle: false }] }],
  });
  assert.match(overview, /toggleModule\('moderation', this\)/, "interrupteur instantane");
  assert.match(overview, /<span class="stat-value">12 <small>· 3 en ligne<\/small>/);
  assert.match(overview, /Latence<b>105 ms/);
  assert.match(overview, /<symbol id="i-hammer"/, "pack d'icones inclus dans la page");
  assert.match(overview, /<use href="#i-hammer"\/>/, "icone du module");
  assert.doesNotMatch(overview, /🔨|🌙|📜/, "plus d'emoji dans le dashboard");
  assert.match(overview, /&lt;b&gt;bob&lt;\/b&gt;/, "activite echappee");
  assert.match(overview, /action="\/dashboard\/42\/locale"/);
  assert.match(overview, /Serveur &lt;test&gt;/, "le nom du serveur doit etre echappe");
  assert.match(overview, /name="_csrf" value="tok"/);
  const moderation = await ejs.renderFile(path.join(views, "guild", "moderation.ejs"), {
    ...common,
    title: "x",
    active: "moderation",
    formatDuration,
    cases: [{ caseNumber: 1, type: "tempban", userId: "u", moderatorId: "m", reason: "<b>", durationMs: 3_600_000, active: false, createdAt: 0 }],
  });
  assert.match(moderation, /escalation\[0\]\[threshold\]/);
  assert.match(moderation, /&lt;b&gt;/);
  const logs = await ejs.renderFile(path.join(views, "guild", "logs.ejs"), { ...common, title: "x", active: "logs", categories: ["messages", "voice"], channels: [{ id: "9", name: "général" }] });
  assert.match(logs, /channels\[voice\]/);
  const dashboard = await ejs.renderFile(path.join(views, "dashboard.ejs"), { ...common, title: "x", guilds: [{ id: "1", name: "A", iconUrl: null, members: 9, enabled: 4 }] });
  assert.match(dashboard, /href="\/dashboard\/1"/);
  assert.match(dashboard, /4 modules actifs/);
  assert.doesNotMatch(dashboard, /Inviter Nocturne/, "seuls les serveurs ou le bot est present sont listes");
  const empty = await ejs.renderFile(path.join(views, "dashboard.ejs"), { ...common, title: "x", guilds: [] });
  assert.match(empty, /Aucun serveur/);
});

test("flux d'activite : ordre, limite, filtre par id et temps relatif", () => {
  for (let i = 0; i < 55; i++) pushActivity("act-guild", { icon: "📥", title: "Arrivée", detail: `m${i}` }, 1000 + i);
  const all = activitySince("act-guild");
  assert.equal(all.length, 20, "20 evenements max par lecture");
  assert.equal(all.at(-1)!.detail, "m54", "du plus ancien au plus recent");
  const after = activitySince("act-guild", all.at(-2)!.id);
  assert.deepEqual(after.map((e) => e.detail), ["m54"]);
  assert.equal(activitySince("act-guild", 0, 100).length, 50, "50 evenements gardes au plus");
  assert.deepEqual(activitySince("autre-guild"), []);
  assert.equal(relativeTime(0, 10_000), "à l'instant");
  assert.equal(relativeTime(0, 3 * 60_000), "il y a 3 min");
  assert.equal(relativeTime(0, 2 * 3_600_000), "il y a 2 h");
  assert.equal(relativeTime(0, 3 * 86_400_000), "il y a 3 j");
});

test("routes du dashboard protegees : interrupteur, activite et langue exigent une connexion", async () => {
  for (const [method, url] of [["POST", "/dashboard/123/toggle"], ["GET", "/dashboard/123/activity"], ["POST", "/dashboard/123/locale"]] as const) {
    const res = await fetch(base + url, { method, redirect: "manual" });
    assert.ok(res.status === 302 || res.status === 403, `${method} ${url} -> ${res.status}`);
  }
});

test("formulaire des logs : seuls les salons du serveur sont acceptes", () => {
  const valid = new Set(["111111111111111111", "222222222222222222"]);
  const result = parseLogs(
    { channels: { messages: "111111111111111111", voice: "999999999999999999", server: "pas-un-id" }, ignoredChannels: ["222222222222222222", "222222222222222222", "x"] },
    valid,
  );
  assert.equal(result.channels.messages, "111111111111111111");
  assert.equal(result.channels.voice, null);
  assert.equal(result.channels.server, null);
  assert.deepEqual(result.ignoredChannels, ["222222222222222222"]);
});

// ---- Phase 2 ----

test("formulaire AutoMod : filtres, regles et exemptions valides", () => {
  const roles = new Set(["333333333333333333"]);
  const channels = new Set(["111111111111111111"]);
  const result = parseAutomod(
    {
      spam: { enabled: "on", maxMessages: "999", perSeconds: "4", action: { delete: "on", punishment: "mute", duration: "15m" } },
      links: { enabled: "on", allowedDomains: "YouTube.com\nexemple.fr, exemple.fr" },
      badWords: { words: "idiot\n\n con* " },
      ignoredChannels: ["111111111111111111", "999999999999999999"],
      ignoredRoles: "333333333333333333",
      rules: [
        {
          name: "Liens de comptes neufs",
          enabled: "on",
          match: "all",
          conditions: [
            { type: "accountAgeBelow", value: "7" },
            { type: "containsLink", value: "" },
            { type: "regex", value: "([" },
            { type: "hasRole", value: "444444444444444444" },
            { type: "", value: "x" },
          ],
          action: { punishment: "warn" },
        },
        { name: "", conditions: [{ type: "containsLink" }] },
        { name: "Sans condition", conditions: [] },
      ],
    },
    channels,
    roles,
    DEFAULT_GUILD_CONFIG.automod,
  );
  assert.equal(result.spam.enabled, true);
  assert.equal(result.spam.maxMessages, 50, "borne max");
  assert.deepEqual(result.spam.action, { delete: true, punishment: "mute", durationMs: 15 * 60_000 });
  assert.equal(result.mentions.enabled, false);
  assert.deepEqual(result.links.allowedDomains, ["youtube.com", "exemple.fr"]);
  assert.deepEqual(result.badWords.words, ["idiot", "con*"]);
  assert.deepEqual(result.ignoredChannels, ["111111111111111111"]);
  assert.deepEqual(result.ignoredRoles, ["333333333333333333"]);
  assert.equal(result.rules.length, 1);
  assert.deepEqual(result.rules[0].conditions, [{ type: "accountAgeBelow", days: 7 }, { type: "containsLink" }], "regex invalide et role inconnu ecartes");
  assert.match(result.rules[0].id, /^[a-f0-9]{8}$/);
  assert.equal(result.rules[0].action.delete, false);
});

test("formulaires anti-raid, anti-nuke et verification", () => {
  const roles = new Set(["333333333333333333"]);
  const channels = new Set(["111111111111111111"]);
  const raid = parseAntiraid({ joinThreshold: "1", joinWindowSeconds: "20", mode: "quarantine", quarantineRoleId: "333333333333333333", alertChannelId: "222222222222222222", autoEndMinutes: "30" }, channels, roles, DEFAULT_GUILD_CONFIG.antiraid);
  assert.equal(raid.joinThreshold, 3, "borne min");
  assert.equal(raid.mode, "quarantine");
  assert.equal(raid.quarantineRoleId, "333333333333333333");
  assert.equal(raid.alertChannelId, null, "salon hors serveur refuse");
  const nuke = parseAntinuke({ threshold: "5", punishment: "nuke", whitelist: "123456789012345678\nabc, 123456789012345678" }, DEFAULT_GUILD_CONFIG.antinuke);
  assert.equal(nuke.punishment, "strip");
  assert.deepEqual(nuke.whitelist, ["123456789012345678"]);
  const v = parseVerification({ mode: "captcha", verifiedRoleId: "333333333333333333", unverifiedRoleId: "x", kickAfterMinutes: "60" }, channels, roles, DEFAULT_GUILD_CONFIG.verification);
  assert.deepEqual(v, { mode: "captcha", channelId: null, verifiedRoleId: "333333333333333333", unverifiedRoleId: null, kickAfterMinutes: 60 });
});

test("les pages de securite se rendent sans erreur", async () => {
  const views = path.join(__dirname, "..", "src", "web", "views");
  const config = structuredClone(DEFAULT_GUILD_CONFIG);
  config.automod.rules = [{ id: "abcd1234", name: "<script>", enabled: true, match: "any", conditions: [{ type: "containsWord", words: ["a", "b"] }], action: { delete: true, punishment: "ban" } }];
  const common = {
    user: null,
    csrf: "tok",
    saved: false,
    guild: { id: "42", name: "S", iconUrl: null },
    config,
    navModules: [],
    channels: [{ id: "1", name: "general" }],
    roles: [{ id: "2", name: "Membre", editable: true }],
    formatDuration,
    conditionValue,
    title: "x",
  };
  const automodHtml = await ejs.renderFile(path.join(views, "guild", "automod.ejs"), { ...common, active: "automod" });
  assert.match(automodHtml, /rules\[0\]\[conditions\]\[0\]\[type\]/);
  assert.match(automodHtml, /value="a, b"/);
  assert.match(automodHtml, /value="&lt;script&gt;"/, "nom de regle echappe");
  await ejs.renderFile(path.join(views, "guild", "antiraid.ejs"), { ...common, active: "antiraid", raid: { active: true, startedAt: 0, reason: "test" } });
  await ejs.renderFile(path.join(views, "guild", "antinuke.ejs"), { ...common, active: "antinuke" });
  await ejs.renderFile(path.join(views, "guild", "verification.ejs"), { ...common, active: "verification", turnstile: false });
  const backups = await ejs.renderFile(path.join(views, "guild", "backups.ejs"), { ...common, active: "backups", created: "ABC", backups: [{ code: "ABC", createdAt: 0, roles: 1, channels: 2, createdBy: "1" }] });
  assert.match(backups, /backups\/ABC\/delete/);
  const verify = await ejs.renderFile(path.join(views, "verify.ejs"), { ...common, token: "tok", siteKey: "site", done: null });
  assert.match(verify, /cf-turnstile/);
});

test("un lien de verification invalide est refuse", async () => {
  const res = await fetch(base + "/verify/123?t=faux");
  assert.equal(res.status, 400);
});
test("acces proprietaire : tous les serveurs du bot pour OWNER_IDS", async () => {
  const { accessibleGuilds } = await import("../src/web/server");
  const { config } = await import("../src/config");
  const fake = { guilds: { cache: new Map([["a", {}], ["b", {}]]) } } as never;
  const session = [{ id: "a" }, { id: "z" }];
  const saved = [...config.ownerIds];
  config.ownerIds.splice(0, config.ownerIds.length);
  assert.deepEqual(accessibleGuilds(fake, "u1", session), [{ id: "a", ownerAccess: false }]);
  config.ownerIds.push("u1");
  assert.deepEqual(accessibleGuilds(fake, "u1", session), [{ id: "a", ownerAccess: false }, { id: "b", ownerAccess: true }]);
  config.ownerIds.splice(0, config.ownerIds.length, ...saved);
});
