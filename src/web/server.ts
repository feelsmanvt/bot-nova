import path from "node:path";
import type { Server } from "node:http";
import { ChannelType, type Client, type Guild } from "discord.js";
import cookieSession from "cookie-session";
import express, { type NextFunction, type Request, type Response } from "express";
import { config } from "../config";
import { formatDuration } from "../core/duration";
import { getGuildConfig, LOG_CATEGORIES, updateGuildConfig } from "../core/guildConfig";
import { logger } from "../core/logger";
import { LOCALE_NAMES } from "../i18n";
import { MODULE_GROUPS, modules } from "../bot/registry";
import { registerExtraRoutes } from "./extraRoutes";
import { listCases } from "../modules/moderation/service";
import { authorizeUrl, canManageGuild, exchangeCode, inviteUrl, randomToken, requireLogin, verifyCsrf } from "./auth";
import { conditionValue, parseAntinuke, parseAntiraid, parseAutomod, parseLogs, parseModeration, parseModules, parseVerification } from "./forms";
import { getRaidState } from "../modules/antiraid/lockdown";
import { deleteBackup, getBackup, listBackups, saveBackup } from "../modules/backups/snapshot";
import { grantVerification } from "../modules/verification";
import { readVerifyToken } from "../modules/verification/token";

const MODULE_INFO: Record<string, { name: string; description: string }> = {
  moderation: { name: "Modération", description: "Sanctions, strikes et escalade automatique, purge, casier." },
  logs: { name: "Logs", description: "Messages, membres, vocal, modération et serveur dans des salons séparés." },
};

Object.assign(MODULE_INFO, {
  automod: { name: "AutoMod", description: "Spam, mentions, invitations, liens, mots interdits, majuscules et règles personnalisées." },
  antiraid: { name: "Anti-raid", description: "Détecte les vagues d'arrivées et verrouille le serveur ou met les arrivants en quarantaine." },
  antinuke: { name: "Anti-nuke", description: "Neutralise un compte qui supprime salons ou rôles en masse." },
  verification: { name: "Vérification", description: "Bouton, captcha image ou page web avec Cloudflare Turnstile." },
  backups: { name: "Sauvegardes", description: "Snapshots du serveur et templates partageables par code." },
});

/** Modules dont la page est ecrite a la main (les autres sont generees depuis leur schema). */
const CUSTOM_PAGES = new Set(["moderation", "logs", "automod", "antiraid", "antinuke", "verification", "backups"]);

export function moduleName(id: string): string {
  return modules.find((m) => m.id === id)?.name ?? MODULE_INFO[id]?.name ?? id;
}

export function moduleHref(guildId: string, id: string): string {
  return CUSTOM_PAGES.has(id) ? `/dashboard/${guildId}/${id}` : `/dashboard/${guildId}/m/${id}`;
}

/** Icone de chaque module dans le menu et sur la vue d'ensemble. */
export const MODULE_ICONS: Record<string, string> = {
  moderation: "🔨",
  logs: "📜",
  automod: "🤖",
  antiraid: "🛡️",
  antinuke: "☢️",
  verification: "✅",
  backups: "💾",
  appeals: "⚖️",
  roles: "🎭",
  welcome: "👋",
  invites: "📨",
  suggestions: "💡",
  tickets: "🎫",
  applications: "📝",
  levels: "📈",
  bump: "🚀",
  giveaways: "🎁",
  quests: "🗺️",
  polls: "📊",
  trivia: "🧠",
  customcommands: "⌨️",
  scheduled: "⏰",
  analytics: "📉",
  economy: "🌙",
  games: "🎲",
};

interface NavItem {
  id: string;
  name: string;
  href: string;
  icon: string;
  disabled: boolean;
  /** Affiche le voyant actif/inactif. */
  toggle: boolean;
}

/** Menu lateral : groupes de modules + pages transverses. */
function navGroups(guildId: string): { title: string; items: NavItem[] }[] {
  const enabled = getGuildConfig(guildId).modules;
  const groups = MODULE_GROUPS.map((grp) => ({
    title: grp.title,
    items: grp.ids
      .filter((id) => modules.some((m) => m.id === id))
      .map((id) => ({ id, name: moduleName(id), href: moduleHref(guildId, id), icon: MODULE_ICONS[id] ?? "•", disabled: enabled[id] === false, toggle: true })),
  }));
  groups.push({
    title: "Serveur",
    items: [
      { id: "analytics-page", name: "Statistiques", href: `/dashboard/${guildId}/analytics`, icon: "📉", disabled: enabled.analytics === false, toggle: false },
      { id: "appeals-list", name: "Appels reçus", href: `/dashboard/${guildId}/appeals`, icon: "📬", disabled: enabled.appeals === false, toggle: false },
      { id: "messages", name: "Textes du bot", href: `/dashboard/${guildId}/messages`, icon: "✏️", disabled: false, toggle: false },
      { id: "whitelabel", name: "White-label", href: `/dashboard/${guildId}/whitelabel`, icon: "🪪", disabled: false, toggle: false },
    ],
  });
  return groups;
}

function roleList(guild: Guild) {
  return guild.roles.cache
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ id: r.id, name: r.name, editable: r.editable }));
}

const ids = (guild: Guild) => ({
  channels: new Set(guild.channels.cache.map((c) => c.id)),
  roles: new Set(guild.roles.cache.filter((r) => r.id !== guild.id).map((r) => r.id)),
});

/** Verifie le jeton Cloudflare Turnstile (toujours valide si aucune cle n'est configuree). */
async function checkTurnstile(token: string, ip: string | undefined): Promise<boolean> {
  if (!config.turnstile.secretKey) return true;
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret: config.turnstile.secretKey, response: token, ...(ip ? { remoteip: ip } : {}) }),
  }).catch(() => null);
  const data = (await res?.json().catch(() => null)) as { success?: boolean } | null;
  return data?.success === true;
}

function guildIcon(g: { id: string; icon: string | null }): string | null {
  return g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=96` : null;
}

function textChannels(guild: Guild) {
  return guild.channels.cache
    .filter((c) => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
    .sort((a, b) => ("rawPosition" in a && "rawPosition" in b ? a.rawPosition - b.rawPosition : 0))
    .map((c) => ({ id: c.id, name: c.name }));
}

export function createApp(client: Client): express.Express {
  const app = express();
  const webRoot = __dirname;
  app.set("view engine", "ejs");
  app.set("views", path.join(webRoot, "views"));
  app.set("trust proxy", 1); // derriere le tunnel Cloudflare
  app.disable("x-powered-by");

  app.use("/public", express.static(path.join(webRoot, "public"), { maxAge: "7d" }));
  app.use(express.urlencoded({ extended: true, limit: "100kb" }));
  app.use(
    cookieSession({
      name: "nocturne_session",
      keys: [config.web.sessionSecret || randomToken()],
      maxAge: 7 * 24 * 60 * 60 * 1000,
      sameSite: "lax",
      secure: config.web.panelUrl.startsWith("https://"),
      httpOnly: true,
    }),
  );
  app.use((req, res, next) => {
    if (req.session && !req.session.csrf) req.session.csrf = randomToken();
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.locals.user = req.session?.user ?? null;
    res.locals.csrf = req.session?.csrf ?? "";
    res.locals.botName = client.user?.username ?? "Nocturne";
    res.locals.botOnline = client.isReady();
    res.locals.path = req.path;
    next();
  });
  app.use(verifyCsrf);

  // ---- Public ----
  app.get("/", (_req, res) => res.render("home", { title: "Nocturne", inviteUrl: inviteUrl(), guildCount: client.guilds.cache.size }));
  app.get("/health", (_req, res) => res.json({ ok: true, discord: client.isReady(), ping: client.ws.ping }));

  // ---- OAuth2 ----
  app.get("/login", (req, res) => {
    const state = randomToken();
    req.session!.oauthState = state;
    res.redirect(authorizeUrl(state));
  });
  app.get("/api/auth/callback/discord", async (req, res) => {
    const { code, state } = req.query;
    if (typeof code !== "string" || typeof state !== "string" || state !== req.session?.oauthState) {
      return res.status(400).render("error", { title: "Connexion impossible", message: "La connexion Discord a échoué ou a expiré. Réessaie." });
    }
    try {
      const { user, guilds } = await exchangeCode(code);
      const returnTo = req.session.returnTo;
      req.session.user = user;
      req.session.guilds = guilds;
      req.session.oauthState = undefined;
      req.session.returnTo = undefined;
      res.redirect(returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/dashboard");
    } catch (err) {
      logger.warn("OAuth2 :", (err as Error).message);
      res.status(502).render("error", { title: "Connexion impossible", message: "Discord n'a pas répondu correctement. Réessaie dans un instant." });
    }
  });
  app.get("/logout", (req, res) => {
    req.session = null;
    res.redirect("/");
  });

  // ---- Dashboard ----
  // Seuls les serveurs ou Nocturne est deja present (bot prive : pas de liste d'invitations).
  app.get("/dashboard", requireLogin, (req, res) => {
    const guilds = (req.session!.guilds ?? [])
      .filter((g) => client.guilds.cache.has(g.id))
      .map((g) => {
        const live = client.guilds.cache.get(g.id)!;
        const enabled = Object.values(getGuildConfig(g.id).modules).filter(Boolean).length;
        return { ...g, name: live.name, iconUrl: live.iconURL({ size: 128 }) ?? guildIcon(g), members: live.memberCount, enabled };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    // Si le bot est present en un seul exemplaire, on ouvre directement son dashboard.
    if (guilds.length === 1 && req.query.liste !== "1") return res.redirect(`/dashboard/${guilds[0].id}`);
    res.render("dashboard", { title: "Mes serveurs", guilds });
  });

  const guildRouter = express.Router({ mergeParams: true });
  guildRouter.use(async (req: Request<{ guildId: string }>, res: Response, next: NextFunction) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).render("error", { title: "Serveur introuvable", message: "Nocturne n'est pas sur ce serveur." });
    if (!(await canManageGuild(client, req.session!.user!.id, guild.id))) {
      return res.status(403).render("error", { title: "Accès refusé", message: "Il faut la permission « Gérer le serveur » pour configurer Nocturne ici." });
    }
    res.locals.guild = { id: guild.id, name: guild.name, iconUrl: guild.iconURL({ size: 96 }) };
    res.locals.config = getGuildConfig(guild.id);
    res.locals.saved = req.query.saved === "1";
    res.locals.navGroups = navGroups(guild.id);
    res.locals.discordGuild = guild;
    next();
  });
  const g = (_req: Request, res: Response): Guild => res.locals.discordGuild as Guild;

  guildRouter.get("/", (req, res) => {
    const guild = g(req, res);
    const toggleable = modules
      .filter((m) => m.toggleable)
      .map((m) => ({
        id: m.id,
        name: moduleName(m.id),
        icon: MODULE_ICONS[m.id] ?? "•",
        description: m.description ?? MODULE_INFO[m.id]?.description ?? "",
        href: moduleHref(guild.id, m.id),
        commands: m.commands.map((c) => c.data.name),
      }));
    const groups = MODULE_GROUPS.map((grp) => ({ title: grp.title, items: grp.ids.map((id) => toggleable.find((t) => t.id === id)).filter((t): t is (typeof toggleable)[number] => !!t) }));
    const cfg = getGuildConfig(guild.id);
    const stats = {
      members: guild.memberCount,
      online: guild.members.cache.filter((m) => m.presence && m.presence.status !== "offline").size,
      enabled: toggleable.filter((t) => cfg.modules[t.id] !== false).length,
      total: toggleable.length,
      commands: modules.reduce((n, m) => n + m.commands.length, 0),
      cases: listCases(guild.id, undefined, 1)[0]?.caseNumber ?? 0,
    };
    res.render("guild/overview", { title: guild.name, active: "overview", toggleable, groups, stats, locales: LOCALE_NAMES, memberCount: guild.memberCount });
  });
  guildRouter.post("/", (req, res) => {
    const guild = g(req, res);
    const ids = modules.filter((m) => m.toggleable).map((m) => m.id);
    const locale = String(req.body.locale ?? "");
    updateGuildConfig(guild.id, { modules: parseModules(req.body, ids), ...(locale in LOCALE_NAMES ? { locale } : {}) });
    res.redirect(`/dashboard/${guild.id}?saved=1`);
  });

  guildRouter.get("/moderation", (req, res) => {
    const cases = listCases(g(req, res).id, undefined, 30);
    res.render("guild/moderation", { title: "Modération", active: "moderation", cases, formatDuration });
  });
  guildRouter.post("/moderation", (req, res) => {
    const guild = g(req, res);
    updateGuildConfig(guild.id, { moderation: parseModeration(req.body, getGuildConfig(guild.id).moderation) });
    res.redirect(`/dashboard/${guild.id}/moderation?saved=1`);
  });

  guildRouter.get("/logs", (req, res) => {
    res.render("guild/logs", { title: "Logs", active: "logs", channels: textChannels(g(req, res)), categories: LOG_CATEGORIES });
  });
  guildRouter.post("/logs", (req, res) => {
    const guild = g(req, res);
    const valid = new Set(guild.channels.cache.map((c) => c.id));
    updateGuildConfig(guild.id, { logs: parseLogs(req.body, valid) });
    res.redirect(`/dashboard/${guild.id}/logs?saved=1`);
  });

  // ---- AutoMod ----
  guildRouter.get("/automod", (req, res) => {
    const guild = g(req, res);
    res.render("guild/automod", { title: "AutoMod", active: "automod", channels: textChannels(guild), roles: roleList(guild), conditionValue, formatDuration });
  });
  guildRouter.post("/automod", (req, res) => {
    const guild = g(req, res);
    const valid = ids(guild);
    updateGuildConfig(guild.id, { automod: parseAutomod(req.body, valid.channels, valid.roles, getGuildConfig(guild.id).automod) });
    res.redirect(`/dashboard/${guild.id}/automod?saved=1`);
  });

  // ---- Anti-raid / anti-nuke ----
  guildRouter.get("/antiraid", (req, res) => {
    const guild = g(req, res);
    res.render("guild/antiraid", { title: "Anti-raid", active: "antiraid", channels: textChannels(guild), roles: roleList(guild), raid: getRaidState(guild.id) });
  });
  guildRouter.post("/antiraid", (req, res) => {
    const guild = g(req, res);
    const valid = ids(guild);
    updateGuildConfig(guild.id, { antiraid: parseAntiraid(req.body, valid.channels, valid.roles, getGuildConfig(guild.id).antiraid) });
    res.redirect(`/dashboard/${guild.id}/antiraid?saved=1`);
  });
  guildRouter.get("/antinuke", (req, res) => {
    res.render("guild/antinuke", { title: "Anti-nuke", active: "antinuke" });
  });
  guildRouter.post("/antinuke", (req, res) => {
    const guild = g(req, res);
    updateGuildConfig(guild.id, { antinuke: parseAntinuke(req.body, getGuildConfig(guild.id).antinuke) });
    res.redirect(`/dashboard/${guild.id}/antinuke?saved=1`);
  });

  // ---- Verification ----
  guildRouter.get("/verification", (req, res) => {
    const guild = g(req, res);
    res.render("guild/verification", { title: "Vérification", active: "verification", channels: textChannels(guild), roles: roleList(guild), turnstile: !!config.turnstile.siteKey });
  });
  guildRouter.post("/verification", (req, res) => {
    const guild = g(req, res);
    const valid = ids(guild);
    updateGuildConfig(guild.id, { verification: parseVerification(req.body, valid.channels, valid.roles, getGuildConfig(guild.id).verification) });
    res.redirect(`/dashboard/${guild.id}/verification?saved=1`);
  });

  // ---- Sauvegardes ----
  guildRouter.get("/backups", (req, res) => {
    res.render("guild/backups", { title: "Sauvegardes", active: "backups", backups: listBackups(g(req, res).id), created: String(req.query.created ?? "") });
  });
  guildRouter.post("/backups", (req, res) => {
    const guild = g(req, res);
    const info = saveBackup(guild, req.session!.user!.id);
    res.redirect(`/dashboard/${guild.id}/backups?created=${info.code}`);
  });
  guildRouter.post("/backups/:code/delete", (req, res) => {
    const guild = g(req, res);
    const backup = getBackup(String(req.params.code));
    if (backup && backup.info.guildId === guild.id) deleteBackup(backup.info.code);
    res.redirect(`/dashboard/${guild.id}/backups?saved=1`);
  });

  // Phases 3 a 6 : pages generees depuis les schemas des modules, analytique, appels, messages, white-label.
  registerExtraRoutes(app, guildRouter, client);

  app.use("/dashboard/:guildId", requireLogin, guildRouter);

  // ---- Verification web (lien personnel signe, sans connexion) ----
  app.get("/verify/:guildId", (req, res) => {
    const token = String(req.query.t ?? "");
    const data = readVerifyToken(token);
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!data || !guild || data.guildId !== guild.id) {
      return res.status(400).render("error", { title: "Lien invalide", message: "Ce lien de vérification a expiré ou n'est pas valide. Reclique sur « Me vérifier » dans Discord." });
    }
    res.render("verify", { title: "Vérification", guild: { name: guild.name, iconUrl: guild.iconURL({ size: 128 }) }, token, siteKey: config.turnstile.siteKey, done: null });
  });
  app.post("/verify/:guildId", async (req, res) => {
    const token = String(req.body.t ?? "");
    const data = readVerifyToken(token);
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!data || !guild || data.guildId !== guild.id) {
      return res.status(400).render("error", { title: "Lien invalide", message: "Ce lien de vérification a expiré ou n'est pas valide." });
    }
    const view = { title: "Vérification", guild: { name: guild.name, iconUrl: guild.iconURL({ size: 128 }) }, token, siteKey: config.turnstile.siteKey };
    const ip = (req.headers["cf-connecting-ip"] as string | undefined) ?? req.ip;
    if (!(await checkTurnstile(String(req.body["cf-turnstile-response"] ?? ""), ip))) {
      return res.status(400).render("verify", { ...view, done: "captcha" });
    }
    const result = await grantVerification(guild, data.userId);
    res.render("verify", { ...view, done: result });
  });

  app.use((_req, res) => res.status(404).render("error", { title: "Page introuvable", message: "Cette page s'est perdue dans la nuit." }));
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error("Erreur web :", err);
    res.status(500).render("error", { title: "Erreur", message: "Une erreur interne est survenue." });
  });
  return app;
}

export function startWebServer(client: Client): Server {
  const app = createApp(client);
  return app.listen(config.web.port, () => logger.info(`Dashboard en ecoute sur http://localhost:${config.web.port} (${config.web.panelUrl})`));
}
