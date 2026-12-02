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
import { modules } from "../bot/registry";
import { listCases } from "../modules/moderation/service";
import { authorizeUrl, canManageGuild, exchangeCode, inviteUrl, randomToken, requireLogin, verifyCsrf } from "./auth";
import { parseLogs, parseModeration, parseModules } from "./forms";

const MODULE_INFO: Record<string, { name: string; description: string }> = {
  moderation: { name: "ModÃ©ration", description: "Sanctions, strikes et escalade automatique, purge, casier." },
  logs: { name: "Logs", description: "Messages, membres, vocal, modÃ©ration et serveur dans des salons sÃ©parÃ©s." },
};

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
      return res.status(400).render("error", { title: "Connexion impossible", message: "La connexion Discord a Ã©chouÃ© ou a expirÃ©. RÃ©essaie." });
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
      res.status(502).render("error", { title: "Connexion impossible", message: "Discord n'a pas rÃ©pondu correctement. RÃ©essaie dans un instant." });
    }
  });
  app.get("/logout", (req, res) => {
    req.session = null;
    res.redirect("/");
  });

  // ---- Dashboard ----
  app.get("/dashboard", requireLogin, (req, res) => {
    const guilds = (req.session!.guilds ?? []).map((g) => ({ ...g, iconUrl: guildIcon(g), botPresent: client.guilds.cache.has(g.id), inviteUrl: inviteUrl(g.id) }));
    guilds.sort((a, b) => Number(b.botPresent) - Number(a.botPresent) || a.name.localeCompare(b.name));
    res.render("dashboard", { title: "Mes serveurs", guilds });
  });

  const guildRouter = express.Router({ mergeParams: true });
  guildRouter.use(async (req: Request<{ guildId: string }>, res: Response, next: NextFunction) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).render("error", { title: "Serveur introuvable", message: "Nocturne n'est pas sur ce serveur." });
    if (!(await canManageGuild(client, req.session!.user!.id, guild.id))) {
      return res.status(403).render("error", { title: "AccÃ¨s refusÃ©", message: "Il faut la permission Â« GÃ©rer le serveur Â» pour configurer Nocturne ici." });
    }
    res.locals.guild = { id: guild.id, name: guild.name, iconUrl: guild.iconURL({ size: 96 }) };
    res.locals.config = getGuildConfig(guild.id);
    res.locals.saved = req.query.saved === "1";
    res.locals.navModules = modules.filter((m) => m.toggleable).map((m) => ({ id: m.id, name: MODULE_INFO[m.id]?.name ?? m.id }));
    res.locals.discordGuild = guild;
    next();
  });
  const g = (_req: Request, res: Response): Guild => res.locals.discordGuild as Guild;

  guildRouter.get("/", (req, res) => {
    const guild = g(req, res);
    const toggleable = modules.filter((m) => m.toggleable).map((m) => ({ id: m.id, ...MODULE_INFO[m.id], commands: m.commands.map((c) => c.data.name) }));
    res.render("guild/overview", { title: guild.name, active: "overview", toggleable, locales: LOCALE_NAMES, memberCount: guild.memberCount });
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
    res.render("guild/moderation", { title: "ModÃ©ration", active: "moderation", cases, formatDuration });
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

  app.use("/dashboard/:guildId", requireLogin, guildRouter);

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
