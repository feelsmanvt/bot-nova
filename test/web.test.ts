import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo, Server } from "node:net";
import path from "node:path";
import ejs from "ejs";
import { formatDuration } from "../src/core/duration";
import { Client, PermissionFlagsBits } from "discord.js";
import { DEFAULT_GUILD_CONFIG } from "../src/core/guildConfig";
import { INVITE_PERMISSIONS } from "../src/web/auth";
import { parseLogs, parseModeration, parseModules } from "../src/web/forms";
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
  assert.match(await css.text(), /--accent: #c8ccd4/);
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
  });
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
  const dashboard = await ejs.renderFile(path.join(views, "dashboard.ejs"), { ...common, title: "x", guilds: [{ id: "1", name: "A", iconUrl: null, botPresent: false, inviteUrl: "https://x" }] });
  assert.match(dashboard, /Inviter Nocturne/);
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
