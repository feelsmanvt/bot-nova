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
import { CUSTOM_PAGES, MODULE_ICONS } from "./moduleIcons";
import { runAutoSetup, SETUP_MODULES } from "./autoSetup";
import { activitySince, relativeTime } from "../core/activity";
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


export function moduleName(id: string): string {
  return modules.find((m) => m.id === id)?.name ?? MODULE_INFO[id]?.name ?? id;
}

export function moduleHref(guildId: string, id: string): string {
  if (id === "analytics") return `/dashboard/${guildId}/analytics`;
  return CUSTOM_PAGES.has(id) ? `/dashboard/${guildId}/${id}` : `/dashboard/${guildId}/m/${id}`;
}



/** Couleur de l'icone de chaque module (cartes de la vue d'ensemble). */
export const MODULE_COLORS: Record<string, string> = {
  moderation: "#2dd4bf",
  logs: "#94a3b8",
  automod: "#38bdf8",
  antiraid: "#f87171",
  antinuke: "#fb923c",
  verification: "#34d399",
  backups: "#a78bfa",
  appeals: "#facc15",
  roles: "#f472b6",
  welcome: "#a78bfa",
  invites: "#60a5fa",
  suggestions: "#fde047",
  tickets: "#2dd4bf",
  applications: "#c084fc",
  levels: "#4ade80",
  bump: "#22d3ee",
  giveaways: "#f472b6",
  quests: "#fbbf24",
  polls: "#818cf8",
  trivia: "#f9a8d4",
  customcommands: "#60a5fa",
  autoreact: "#fb923c",
  scheduled: "#fb7185",
  analytics: "#2dd4bf",
  economy: "#facc15",
  games: "#a3e635",
};

const ASSET_VERSION = Date.now().toString(36);

/** Duree lisible : "15 j 3 h", "2 h 14 min", "45 s". */
export function uptimeText(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return `${d} j ${h} h`;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min`;
  return `${Math.floor(seconds)} s`;
}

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
      .map((id) => ({ id, name: moduleName(id), href: moduleHref(guildId, id), icon: MODULE_ICONS[id] ?? "i-grid", disabled: enabled[id] === false, toggle: true })),
  }));
  groups.push({
    title: "Bot",
    items: [
      { id: "appeals-list", name: "Appels reçus", href: `/dashboard/${guildId}/appeals`, icon: "i-inbox", disabled: enabled.appeals === false, toggle: false },
      { id: "messages", name: "Textes du bot", href: `/dashboard/${guildId}/messages`, icon: "i-pen", disabled: false, toggle: false },
      { id: "embeds", name: "Embeds", href: `/dashboard/${guildId}/embeds`, icon: "i-palette", disabled: false, toggle: false },
      { id: "whitelabel", name: "White-label", href: `/dashboard/${guildId}/whitelabel`, icon: "i-id", disabled: false, toggle: false },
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

/**
 * Serveurs du bot visibles dans le dashboard : ceux que l'utilisateur gere (session OAuth2), et pour
 * un proprietaire du bot (OWNER_IDS), tous les serveurs ou se trouve Nocturne (debug).
 * `ownerAccess` : serveur visible uniquement grace a l'acces proprietaire.
 */
export function accessibleGuilds(client: Client, userId: string, sessionGuilds: { id: string }[]): { id: string; ownerAccess: boolean }[] {
  const managed = new Set(sessionGuilds.map((g) => g.id).filter((id) => client.guilds.cache.has(id)));
  if (!config.ownerIds.includes(userId)) return [...managed].map((id) => ({ id, ownerAccess: false }));
  return [...client.guilds.cache.keys()].map((id) => ({ id, ownerAccess: !managed.has(id) }));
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

  // Version dans le chemin (et non en ?v=) : le cache Cloudflare de la zone ignore les parametres d'URL.
  app.use("/public/v/:version", express.static(path.join(webRoot, "public"), { maxAge: "30d", immutable: true }));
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
    // Change a chaque demarrage : le navigateur recharge le CSS apres une mise a jour.
    res.locals.assetVersion = ASSET_VERSION;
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
    const guilds = accessibleGuilds(client, req.session!.user!.id, req.session!.guilds ?? [])
      .map((g) => {
        const live = client.guilds.cache.get(g.id)!;
        const enabled = Object.values(getGuildConfig(g.id).modules).filter(Boolean).length;
        return { id: g.id, name: live.name, iconUrl: live.iconURL({ size: 128 }), members: live.memberCount, enabled, ownerAccess: g.ownerAccess };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    // Si le bot est present en un seul exemplaire, on ouvre directement son dashboard.
    if (guilds.length === 1 && req.query.liste !== "1") return res.redirect(`/dashboard/${guilds[0].id}`);
    res.render("dashboard", { title: "Mes serveurs", guilds });
  });

  const guildRouter = express.Router({ mergeParams: true });
  guildRouter.use(async (req: Request<{ guildId: string }>, res: Response, next: NextFunction) => {
    // Express 4 n'attrape pas les erreurs async : sans ce try, une exception laissait la page charger a l'infini.
    try {
      const guild = client.guilds.cache.get(req.params.guildId);
      if (!guild) return res.status(404).render("error", { title: "Serveur introuvable", message: "Nocturne n'est pas sur ce serveur." });
      if (!(await canManageGuild(client, req.session!.user!.id, guild.id))) {
        return res.status(403).render("error", { title: "Accès refusé", message: "Il faut la permission « Gérer le serveur » pour configurer Nocturne ici." });
      }
      res.locals.guild = { id: guild.id, name: guild.name, iconUrl: guild.iconURL({ size: 128 }) };
      res.locals.config = getGuildConfig(guild.id);
      res.locals.saved = req.query.saved === "1";
      res.locals.navGroups = navGroups(guild.id);
      res.locals.setupModules = [...SETUP_MODULES];
      // Couleurs des roles pour les pastilles du selecteur (picker.js).
      res.locals.roleColors = Object.fromEntries(guild.roles.cache.map((r) => [r.id, r.color]));
      // Selecteur de serveur de la barre du haut : serveurs geres ou Nocturne est present.
      res.locals.userGuilds = accessibleGuilds(client, req.session!.user!.id, req.session!.guilds ?? []).map((sg) => {
        const live = client.guilds.cache.get(sg.id)!;
        return { id: live.id, name: live.name, iconUrl: live.iconURL({ size: 64 }) };
      });
      res.locals.discordGuild = guild;
      next();
    } catch (err) {
      next(err);
    }
  });
  const g = (_req: Request, res: Response): Guild => res.locals.discordGuild as Guild;

  guildRouter.get("/", (req, res) => {
    const guild = g(req, res);
    const toggleable = modules
      .filter((m) => m.toggleable)
      .map((m) => ({
        id: m.id,
        name: moduleName(m.id),
        icon: MODULE_ICONS[m.id] ?? "i-grid",
        color: MODULE_COLORS[m.id] ?? "#2dd4bf",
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
    const botStatus = {
      online: client.isReady(),
      servers: client.guilds.cache.size,
      users: client.guilds.cache.reduce((n, gg) => n + gg.memberCount, 0),
      latency: Math.max(0, Math.round(client.ws.ping)),
      uptime: uptimeText(process.uptime()),
      tag: client.user?.tag ?? "Nocturne",
    };
    const activity = activitySince(guild.id, 0, 8)
      .reverse()
      .map((e) => ({ ...e, when: relativeTime(e.at) }));
    res.render("guild/overview", { title: guild.name, active: "overview", toggleable, groups, stats, botStatus, activity, locales: LOCALE_NAMES, memberCount: guild.memberCount });
  });

  // Langue seule (ne touche pas aux modules, que les interrupteurs instantanes gerent).
  guildRouter.post("/locale", (req, res) => {
    const guild = g(req, res);
    const locale = String(req.body.locale ?? "");
    if (locale in LOCALE_NAMES) updateGuildConfig(guild.id, { locale });
    res.redirect(`/dashboard/${guild.id}?saved=1`);
  });

  // Interrupteur instantane d'un module (vue d'ensemble), sans recharger la page.
  guildRouter.post("/toggle", (req, res) => {
    const guild = g(req, res);
    const id = String(req.body.module ?? "");
    if (!modules.some((m) => m.id === id && m.toggleable)) return res.status(400).json({ ok: false, error: "Module inconnu" });
    const enabled = req.body.enabled === "1" || req.body.enabled === "true";
    updateGuildConfig(guild.id, { modules: { [id]: enabled } });
    res.json({ ok: true, module: id, enabled });
  });

  // Configuration automatique : cree salons et roles manquants, remplit les reglages vides, active le module.
  guildRouter.post("/setup/:moduleId", async (req: Request<{ guildId: string; moduleId: string }>, res) => {
    const guild = client.guilds.cache.get(req.params.guildId)!;
    if (!SETUP_MODULES.has(req.params.moduleId)) return res.status(400).json({ ok: false, error: "Ce module n'a pas de configuration automatique." });
    try {
      res.json({ ok: true, report: await runAutoSetup(guild, req.params.moduleId) });
    } catch (err) {
      logger.warn(`Configuration automatique ${req.params.moduleId} :`, (err as Error).message);
      res.status(500).json({ ok: false, error: `Discord a refusé une action : ${(err as Error).message}. Vérifie que Nocturne a les permissions « Gérer les salons » et « Gérer les rôles ».` });
    }
  });

  // Activite recente (notifications en direct), apres l'evenement `after`.
  guildRouter.get("/activity", (req, res) => {
    const after = Number(req.query.after) || 0;
    res.json(activitySince(g(req, res).id, after).map((e) => ({ ...e, when: relativeTime(e.at) })));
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
