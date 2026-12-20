import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo, Server } from "node:net";
import path from "node:path";
import ejs from "ejs";
import { formatDuration } from "../src/core/duration";
import { activitySince, pushActivity, relativeTime } from "../src/core/activity";
import { Client, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { DEFAULT_GUILD_CONFIG } from "../src/core/guildConfig";
import { hasModerationPermission, hasShopManagementPermission, INVITE_PERMISSIONS } from "../src/web/auth";
import { conditionValue, parseAntinuke, parseAntiraid, parseAutomod, parseLogs, parseModeration, parseModules, parseVerification } from "../src/web/forms";
import { createApp, navGroups } from "../src/web/server";
import { parseShopItems } from "../src/web/shopForm";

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

test("la page d'accueil affiche le nom et la photo du bot (repli Nova hors connexion)", async () => {
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Nova/);
  assert.doesNotMatch(html, /Nocturne/);
  assert.match(html, /\/public\/img\/nocturne-256\.png/);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
});

test("page /docs : chaque commande expliquee avec ses exemples", async () => {
  const { COMMAND_DOCS } = await import("../src/web/commandDocs");
  const { commands } = await import("../src/bot/registry");
  for (const name of commands.keys()) {
    assert.ok(COMMAND_DOCS[name], `+${name} : fiche manquante dans commandDocs.ts`);
    assert.ok(COMMAND_DOCS[name].ex.length, `+${name} : au moins un exemple`);
  }
  for (const name of Object.keys(COMMAND_DOCS)) assert.ok(commands.has(name), `fiche en trop : ${name}`);
  const res = await fetch(base + "/docs");
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const name of commands.keys()) assert.ok(html.includes(`id="${name}"`), `+${name} absent de la page`);
  assert.match(html, /\+roleadd @Membre @VIP 1d/);
  assert.match(html, /Gérer les expressions/);
  assert.match(html, /filtre : bots, liens, embeds, fichiers/);
  assert.match(html, /href="\/docs"/, "lien dans l'en-tete");
});

test("+info-serveur : toutes les listes de rôles et d’émojis sont paginées sans perte", async () => {
  const { serverInfoPages } = await import("../src/modules/core/serverInfoCommand");
  const roles = Array.from({ length: 59 }, (_, i) => ({ id: `role-${i + 1}` }));
  const emojis = Array.from({ length: 161 }, (_, i) => ({ name: `emoji_${i + 1}`, display: `<:emoji_${i + 1}:emoji-id-${i + 1}>` }));
  const pages = serverInfoPages({
    name: "Nova",
    id: "guild-id",
    ownerId: "owner-id",
    createdTimestamp: 0,
    memberCount: 93,
    channelCount: 73,
    boostCount: 9,
    boostLevel: 2,
    roles,
    emojis,
  });
  const rolePages = pages.filter((page) => page.title.startsWith("Rôles"));
  const emojiPages = pages.filter((page) => page.title.startsWith("Émojis"));
  assert.equal(rolePages.length > 0, true);
  assert.equal(emojiPages.length > 1, true);
  assert.ok(pages.every((page) => page.description.length <= 4096));
  for (const role of roles) assert.equal(rolePages.filter((page) => page.description.includes(`<@&${role.id}>`)).length, 1, role.id);
  for (const emoji of emojis) assert.equal(emojiPages.filter((page) => page.description.includes(`:${emoji.name}:`)).length, 1, emoji.name);
  assert.match(pages[0].description, /\*\*Rôles :\*\* 59/);
  assert.match(pages[0].description, /\*\*Émojis :\*\* 161/);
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

test("historique des logs : accès modérateur explicite", () => {
  assert.equal(hasModerationPermission(new PermissionsBitField()), false);
  // « Gérer les messages » seul (ex : Luminous Nova) ne donne pas accès aux logs.
  assert.equal(hasModerationPermission(new PermissionsBitField(PermissionFlagsBits.ManageMessages)), false);
  assert.equal(hasModerationPermission(new PermissionsBitField(PermissionFlagsBits.ModerateMembers)), true);
  assert.equal(hasModerationPermission(new PermissionsBitField(PermissionFlagsBits.BanMembers)), true);
});

test("gestion de la boutique réservée au staff avec permission de gestion", () => {
  assert.equal(hasShopManagementPermission(new PermissionsBitField(PermissionFlagsBits.ViewAuditLog)), false);
  assert.equal(hasShopManagementPermission(new PermissionsBitField(PermissionFlagsBits.ManageRoles)), true);
  assert.equal(hasShopManagementPermission(new PermissionsBitField(PermissionFlagsBits.ManageEvents)), true);
  assert.equal(hasShopManagementPermission(new PermissionsBitField(PermissionFlagsBits.ModerateMembers)), true);
});

test("les logs sont dans le groupe Bot du menu du dashboard", () => {
  const groups = navGroups("logs-nav-guild");
  assert.equal(groups.find((group) => group.title === "Modération & sécurité")?.items.some((item) => item.id === "logs"), false);
  const item = groups.find((group) => group.title === "Bot")?.items.find((entry) => entry.id === "logs");
  assert.deepEqual(item && { href: item.href, icon: item.icon, toggle: item.toggle }, { href: "/dashboard/logs-nav-guild/logs/history", icon: "i-scroll", toggle: true });
});

test("la boutique est visible au staff autorisé et valide les articles", () => {
  const noAccess = navGroups("shop-nav-guild");
  const staffAccess = navGroups("shop-nav-guild", true);
  const animatorAccess = navGroups("shop-nav-guild", true, true);
  assert.equal(noAccess.find((group) => group.title === "Économie & jeux")?.items.some((item) => item.id === "economy-shop"), false);
  assert.deepEqual(staffAccess.find((group) => group.title === "Économie & jeux")?.items.find((item) => item.id === "economy-shop")?.href, "/dashboard/shop-nav-guild/economy/shop");
  assert.deepEqual(animatorAccess.find((group) => group.title === "Économie & jeux")?.items.find((item) => item.id === "economy-animators")?.href, "/dashboard/shop-nav-guild/economy/animators");

  const parsed = parseShopItems(
    { id: "vip", name: "VIP", description: "Accès VIP", price: "500", stock: "3", kind: "vip", roleId: "role-1", duration: "7j" },
    new Set(["role-1"]),
  );
  assert.equal(parsed.error, null);
  assert.deepEqual(parsed.items?.[0], {
    id: "vip",
    name: "VIP",
    description: "Accès VIP",
    price: 500,
    roleId: "role-1",
    stock: 3,
    kind: "vip",
    durationMs: 7 * 24 * 60 * 60 * 1000,
  });
  const timed = parseShopItems({
    id: "limited",
    name: "Offre limitée",
    price: "100",
    stock: "2",
    kind: "item",
    availableFrom: "2030-01-01T10:00",
    availableUntil: "2030-01-02T10:00",
  }, new Set());
  assert.equal(timed.error, null);
  assert.equal(timed.items?.[0].availableFrom, new Date("2030-01-01T10:00").getTime());
  assert.equal(timed.items?.[0].availableUntil, new Date("2030-01-02T10:00").getTime());
  assert.match(parseShopItems({
    id: "bad-range",
    name: "Mauvaise période",
    price: "100",
    stock: "1",
    availableFrom: "2030-01-02T10:00",
    availableUntil: "2030-01-01T10:00",
  }, new Set()).error ?? "", /postérieure/);
  assert.match(parseShopItems(
    { id: "vip", name: "VIP", price: "500", stock: "3", kind: "role", roleId: "role-1" },
    new Set(),
  ).error ?? "", /rôle.*absent|rôle.*choisis/i);
  assert.match(parseShopItems(
    { id: "pain-custom", name: "Pain", price: "10", stock: "0", kind: "item" },
    new Set(),
  ).error ?? "", /nourriture/);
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
    botName: "Nova",
    botAvatarUrl: (size: number) => `https://cdn.discordapp.com/avatars/1/a.png?size=${size}`,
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
  const historyLocals = {
    ...common,
    title: "x",
    active: "logs",
    entries: [{ id: 1, category: "moderation", content: "<script>", date: "15/12/2026" }],
    categories: ["messages", "moderation"],
    category: "moderation",
    search: "banni",
    page: 1,
    pages: 2,
    total: 51,
    canManageGuild: true,
  };
  const history = await ejs.renderFile(path.join(views, "guild", "log-history.ejs"), historyLocals);
  assert.match(history, /&lt;script&gt;/, "contenu des logs échappé");
  assert.match(history, /Consulter|Historique des logs/);
  assert.match(history, /name="search"/);
  assert.match(history, /category=moderation&amp;search=banni&amp;page=/);
  assert.match(history, /Configurer les salons de logs/);
  const moderatorHistory = await ejs.renderFile(path.join(views, "guild", "log-history.ejs"), { ...historyLocals, canManageGuild: false });
  assert.doesNotMatch(moderatorHistory, /Configurer les salons de logs/);
  const shop = await ejs.renderFile(path.join(views, "guild", "shop.ejs"), {
    ...common,
    title: "Boutique",
    active: "economy-shop",
    navGroups: [{ title: "Économie & jeux", items: [{ id: "economy-shop", name: "Boutique", href: "/shop", icon: "i-gift", disabled: false, toggle: false }] }],
    canManageGuild: false,
    setupModules: [],
    shopItems: [{ id: "shield", name: "Bouclier", description: "Protection", price: 800, stock: 0, kind: "shield", roleId: null, durationMs: 86_400_000 }],
    roles: [],
    error: "",
    formatDuration,
  });
  assert.match(shop, /name="items\[0\]\[name\]"/);
  assert.match(shop, /name="newItem\[id\]"/);
  assert.match(shop, /Supprimer/);
  assert.doesNotMatch(shop, /Rôles qui gèrent la boutique/, "la sélection des animateurs est déplacée dans sa page dédiée");
  const animators = await ejs.renderFile(path.join(views, "guild", "animators.ejs"), {
    ...common,
    title: "Rôle Animateur",
    active: "economy-animators",
    canManageGuild: true,
    navGroups: [{ title: "Économie & jeux", items: [{ id: "economy-animators", name: "Rôle Animateur", href: "/animators", icon: "i-tag", disabled: false, toggle: false }] }],
    roles: [{ id: "role-1", name: "Animateur" }],
    managerRoleIds: ["role-1"],
    error: "",
  });
  assert.match(animators, /name="managers" multiple/);
  assert.match(animators, /value="role-1" selected/);
  assert.match(animators, /les statistiques/);
  const animatorReadOnly = await ejs.renderFile(path.join(views, "guild", "animators.ejs"), {
    ...common,
    title: "Rôle Animateur",
    active: "economy-animators",
    canManageGuild: false,
    navGroups: [],
    roles: [],
    managerRoleIds: [],
    error: "",
  });
  assert.doesNotMatch(animatorReadOnly, /name="managers"/, "les animateurs ne peuvent pas modifier les rôles qui leur donnent accès");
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
  assert.deepEqual(v, { mode: "captcha", channelId: null, verifiedRoleId: "333333333333333333", unverifiedRoleId: null, kickAfterMinutes: 60, blockAlts: false });
  assert.equal(parseVerification({ mode: "web", blockAlts: "on" }, channels, roles, DEFAULT_GUILD_CONFIG.verification).blockAlts, true);
  assert.equal(DEFAULT_GUILD_CONFIG.verification.blockAlts, true, "active par defaut");
});

test("les pages de securite se rendent sans erreur", async () => {
  const views = path.join(__dirname, "..", "src", "web", "views");
  const config = structuredClone(DEFAULT_GUILD_CONFIG);
  config.automod.rules = [{ id: "abcd1234", name: "<script>", enabled: true, match: "any", conditions: [{ type: "containsWord", words: ["a", "b"] }], action: { delete: true, punishment: "ban" } }];
  const common = {
    user: null,
    csrf: "tok",
    botName: "Nova",
    botAvatarUrl: (size: number) => `https://cdn.discordapp.com/avatars/1/a.png?size=${size}`,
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
  const verif = await ejs.renderFile(path.join(views, "guild", "verification.ejs"), { ...common, active: "verification", turnstile: false });
  assert.match(verif, /action="\/dashboard\/42\/verification"/, "le formulaire envoie au bon endroit");
  assert.match(verif, /name="blockAlts" checked/);
  for (const done of [null, "alt"]) {
    const page = await ejs.renderFile(path.join(views, "verify.ejs"), { ...common, title: "V", token: "t", siteKey: "", done, ipNotice: true });
    if (done === "alt") assert.match(page, /double compte/);
    else assert.match(page, /Conditions et données utilisées/);
  }
  const backups = await ejs.renderFile(path.join(views, "guild", "backups.ejs"), { ...common, active: "backups", created: "ABC", backups: [{ code: "ABC", createdAt: 0, roles: 1, channels: 2, createdBy: "1" }] });
  assert.match(backups, /backups\/ABC\/delete/);
  await ejs.renderFile(path.join(views, "guild", "backup-preview.ejs"), {
    ...common,
    active: "backups",
    backup: { code: "ABC", guildName: "S", createdAt: 0 },
    diff: { roles: { created: [], removed: [], changed: [] }, channels: { created: [], removed: [], changed: [] }, settingsChanged: [] },
  });
  await ejs.renderFile(path.join(views, "guild", "security-alerts.ejs"), { ...common, active: "securityalerts", settings: config.securityAlerts, error: "" });
  await ejs.renderFile(path.join(views, "guild", "community-goals.ejs"), { ...common, active: "communitygoals", goals: [], error: "" });
  await ejs.renderFile(path.join(views, "guild", "staff.ejs"), { ...common, active: "staff", rows: [], staffTotals: [], days: 30, truncated: false });
  await ejs.renderFile(path.join(views, "guild", "seasons.ejs"), { ...common, active: "seasons", season: null, leaderboard: [], history: [], error: "" });
  await ejs.renderFile(path.join(views, "guild", "templates.ejs"), { ...common, active: "templates", templates: [], rollback: "", created: "" });
  await ejs.renderFile(path.join(views, "guild", "template-preview.ejs"), { ...common, active: "templates", template: { id: 1, name: "Test" }, changes: [] });
  await ejs.renderFile(path.join(views, "guild", "refunds.ejs"), { ...common, active: "economy-refunds", purchases: [], error: "" });
  await ejs.renderFile(path.join(views, "guild", "service-status.ejs"), {
    ...common,
    active: "service-status",
    botOnline: true,
    ping: 20,
    tasks: { total: 0, due: 0, nextAt: null },
    moduleStates: [],
    configuredLogChannels: [],
    databaseReachable: true,
    sessionConfigured: true,
  });
  const verify = await ejs.renderFile(path.join(views, "verify.ejs"), { ...common, token: "tok", siteKey: "site", done: null });
  assert.match(verify, /cf-turnstile/);
});

test("un lien de verification invalide est refuse", async () => {
  const res = await fetch(base + "/verify/123?t=faux");
  assert.equal(res.status, 400);
});

test("les conditions de traitement des données sont accessibles sans connexion", async () => {
  const res = await fetch(base + "/verification/donnees");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /empreinte HMAC-SHA256/);
  assert.match(html, /180 jours/);
  assert.match(html, /Cloudflare/);
});
test("acces proprietaire : tous les serveurs du bot pour OWNER_IDS", async () => {
  const { accessibleGuilds } = await import("../src/web/server");
  const { config } = await import("../src/config");
  const fake = { guilds: { cache: new Map([["a", {}], ["b", {}]]) } } as never;
  const session = [{ id: "a" }, { id: "z" }];
  const saved = [...config.ownerIds];
  config.ownerIds.splice(0, config.ownerIds.length);
  assert.deepEqual(accessibleGuilds(fake, "u1", session), [{ id: "a", ownerAccess: false, shopOnly: false }]);
  assert.deepEqual(accessibleGuilds(fake, "u1", [{ id: "b", manageGuild: false, canManageShop: true }]), [{ id: "b", ownerAccess: false, shopOnly: true }]);
  config.ownerIds.push("u1");
  assert.deepEqual(accessibleGuilds(fake, "u1", session), [{ id: "a", ownerAccess: false, shopOnly: false }, { id: "b", ownerAccess: true, shopOnly: false }]);
  config.ownerIds.splice(0, config.ownerIds.length, ...saved);
});

test("statut du bot : page, formulaire, tirage et acces protege", async () => {
  const { activityFor, ACTIVITY_TYPES, canEditStatus, parseStatusForm, pickStatus, STATUS_LIMITS } = await import("../src/core/botStatus");
  const { ActivityType } = await import("discord.js");
  const { config } = await import("../src/config");
  assert.equal(parseStatusForm({ activity: "playing" }).activity, "playing");
  assert.equal(parseStatusForm({ activity: "toString" }).activity, "custom");
  assert.deepEqual(activityFor("playing", "Nova"), { name: "Nova", type: ActivityType.Playing });
  assert.deepEqual(activityFor("custom", "gg"), { name: "Custom Status", state: "gg", type: ActivityType.Custom });
  config.statusEditorIds.push("555");
  assert.equal(canEditStatus("555"), true, "editeur de statut");
  assert.equal(canEditStatus("666"), false);
  const parsed = parseStatusForm({ mode: "random", statuses: " a \r\n\r\nb\n" + "x".repeat(300), intervalMinutes: "0" });
  assert.equal(parsed.mode, "random");
  assert.deepEqual(parsed.statuses.slice(0, 2), ["a", "b"]);
  assert.equal(parsed.statuses[2].length, STATUS_LIMITS.maxLength);
  assert.equal(parsed.intervalMinutes, STATUS_LIMITS.minInterval);
  assert.equal(parseStatusForm({ mode: "nimporte", statuses: "" }).mode, "fixed");
  assert.equal(parseStatusForm({ statuses: "" }).statuses.length, 1, "liste vide -> statut par defaut");
  assert.equal(pickStatus({ mode: "fixed", statuses: ["a", "b"], intervalMinutes: 5 }, null), "a");
  for (let i = 0; i < 20; i++) assert.notEqual(pickStatus({ mode: "random", statuses: ["a", "b", "c"], intervalMinutes: 5 }, "b"), "b");

  const views = path.join(__dirname, "..", "src", "web", "views");
  const html = await ejs.renderFile(path.join(views, "status.ejs"), {
    user: { id: "1", username: "T", avatar: null }, canEditStatus: true, csrf: "tok", botName: "Nova",
    botAvatarUrl: () => "x", title: "Statut", saved: true, current: "discord.gg/<a>",
    settings: { mode: "random", activity: "playing", statuses: ["un", "deux"], intervalMinutes: 7 }, limits: STATUS_LIMITS, activities: ACTIVITY_TYPES, aboutMe: "Serveur : https://discord.gg/<x>", aboutMax: 400, error: null,
  });
  assert.match(html, /value="random" selected/);
  assert.match(html, /value="playing" selected/);
  assert.match(html, /action="\/statut\/apropos"/);
  assert.match(html, /Serveur : https:\/\/discord\.gg\/&lt;x&gt;<\/textarea>/);
  assert.match(html, /un\ndeux/);
  assert.match(html, /discord\.gg\/&lt;a&gt;/);
  assert.match(html, /href="\/statut"/);

  const res = await fetch(base + "/statut", { redirect: "manual" });
  assert.equal(res.status, 302, "connexion exigee");
});

test("Animateurs : les rôles configurés ouvrent uniquement les pages autorisées", async () => {
  const { accessibleGuilds, animatorCanAccessPath, shopManagerRoles } = await import("../src/web/server");
  const { config } = await import("../src/config");
  const saved = [...config.ownerIds];
  config.ownerIds.splice(0, config.ownerIds.length);
  const fake = { guilds: { cache: new Map([["anim", {}]]) } } as never;
  const session = [{ id: "anim", manageGuild: false, canManageShop: false }];
  assert.deepEqual(accessibleGuilds(fake, "u1", session), []);
  assert.deepEqual(accessibleGuilds(fake, "u1", session, new Set(["anim"])), [{ id: "anim", ownerAccess: false, shopOnly: true }]);
  for (const route of ["/m/economy", "/m/games", "/analytics", "/m/scheduled", "/m/autoreact", "/m/customcommands", "/m/trivia", "/m/quests", "/m/polls", "/m/giveaways"]) {
    assert.equal(animatorCanAccessPath(route), true, `${route} accessible aux animateurs`);
  }
  for (const route of ["/", "/m/moderation", "/m/logs", "/messages", "/economy/animators"]) {
    assert.equal(animatorCanAccessPath(route), false, `${route} reste hors du périmètre animateur`);
  }
  config.ownerIds.splice(0, config.ownerIds.length, ...saved);
  assert.deepEqual(shopManagerRoles("anim-sans-config"), []);
});
