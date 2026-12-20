import { botAvatar, botName } from "../bot/brand";
import path from "node:path";
import type { Server } from "node:http";
import { ChannelType, type Client, type Guild } from "discord.js";
import cookieSession from "cookie-session";
import express, { type NextFunction, type Request, type Response } from "express";
import { config } from "../config";
import { db } from "../db";
import { formatDuration } from "../core/duration";
import { getGuildConfig, LOG_CATEGORIES, updateGuildConfig } from "../core/guildConfig";
import { logger } from "../core/logger";
import { LOCALE_NAMES } from "../i18n";
import { MODULE_GROUPS, modules } from "../bot/registry";
import { registerExtraRoutes } from "./extraRoutes";
import { CUSTOM_PAGES, MODULE_ICONS } from "./moduleIcons";
import { runAutoSetup, SETUP_MODULES } from "./autoSetup";
import { commandDocSections } from "./commandDocs";
import { activitySince, relativeTime } from "../core/activity";
import { listCases } from "../modules/moderation/service";
import { countWebLogs, listWebLogs, type WebLogFilters } from "../modules/logs/history";
import { checkAltAtVerification } from "../modules/verification/altGuard";
import { ABOUT_ME_MAX, ACTIVITY_TYPES, canEditStatus, getAboutMe, setAboutMe, currentStatus, getStatusSettings, parseStatusForm, saveStatusSettings, STATUS_LIMITS } from "../core/botStatus";
import { authorizeUrl, canManageGuild, exchangeCode, hasModerationPermission, hasShopManagementPermission, inviteUrl, randomToken, requireLogin, verifyCsrf } from "./auth";
import { conditionValue, parseAntinuke, parseAntiraid, parseAutomod, parseLogs, parseModeration, parseModules, parseVerification } from "./forms";
import { getRaidState } from "../modules/antiraid/lockdown";
import { compareSnapshots, createSnapshot, deleteBackup, getBackup, listBackups, saveBackup } from "../modules/backups/snapshot";
import { grantVerification } from "../modules/verification";
import { readVerifyToken } from "../modules/verification/token";
import { backupTotpSecret, configureBackupTotp, consumeBackupTotp } from "./backupTotp";
import { channelUpdateMessages } from "../modules/logs";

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
  if (id === "securityalerts") return `/dashboard/${guildId}/security-alerts`;
  if (id === "communitygoals") return `/dashboard/${guildId}/community-goals`;
  return CUSTOM_PAGES.has(id) ? `/dashboard/${guildId}/${id}` : `/dashboard/${guildId}/m/${id}`;
}

const ANIMATOR_MODULE_IDS = new Set([
  "economy",
  "games",
  "giveaways",
  "quests",
  "polls",
  "trivia",
  "customcommands",
  "autoreact",
  "scheduled",
  "analytics",
]);

export function animatorCanAccessPath(routePath: string): boolean {
  if (routePath === "/analytics") return true;
  const moduleId = /^\/m\/([^/]+)$/.exec(routePath)?.[1];
  return moduleId !== undefined && ANIMATOR_MODULE_IDS.has(moduleId);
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
export function navGroups(guildId: string, canManageShop = false, canManageAnimator = false, canViewStaff = false, canManageGuild = false): { title: string; items: NavItem[] }[] {
  const enabled = getGuildConfig(guildId).modules;
  const groups = MODULE_GROUPS.map((grp) => ({
    title: grp.title,
    items: grp.ids
      .filter((id) => modules.some((m) => m.id === id) && id !== "logs")
      .map((id) => ({ id, name: moduleName(id), href: moduleHref(guildId, id), icon: MODULE_ICONS[id] ?? "i-grid", disabled: enabled[id] === false, toggle: true })),
  }));
  const economyGroup = groups.find((group) => group.title === "Économie & jeux");
  if (canManageShop && economyGroup) {
    economyGroup.items.push({ id: "economy-shop", name: "Boutique", href: `/dashboard/${guildId}/economy/shop`, icon: "i-gift", disabled: false, toggle: false });
  }
  if (canManageAnimator && economyGroup) {
    economyGroup.items.push({ id: "economy-animators", name: "Rôle Animateur", href: `/dashboard/${guildId}/economy/animators`, icon: "i-tag", disabled: false, toggle: false });
  }
  groups.push({
    title: "Bot",
    items: [
      { id: "logs", name: moduleName("logs"), href: `/dashboard/${guildId}/logs/history`, icon: MODULE_ICONS.logs, disabled: enabled.logs === false, toggle: true },
      ...(canViewStaff ? [{ id: "staff", name: "Actions du staff", href: `/dashboard/${guildId}/staff`, icon: "i-users", disabled: false, toggle: false }] : []),
      ...(canManageGuild ? [{ id: "templates", name: "Modèles de configuration", href: `/dashboard/${guildId}/templates`, icon: "i-save", disabled: false, toggle: false }] : []),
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
 * Serveurs du bot visibles dans le dashboard : ceux que l'utilisateur gere ou ou il peut administrer la boutique,
 * et pour un proprietaire du bot (OWNER_IDS), tous les serveurs ou se trouve Nocturne (debug).
 * `ownerAccess` : serveur visible uniquement grace a l'acces proprietaire.
 */
export function accessibleGuilds(
  client: Client,
  userId: string,
  sessionGuilds: { id: string; manageGuild?: boolean; canManageShop?: boolean }[],
  animatorGuilds: Set<string> = new Set(),
): { id: string; ownerAccess: boolean; shopOnly: boolean }[] {
  const available = new Map(sessionGuilds.filter((guild) => guild.canManageShop !== false || animatorGuilds.has(guild.id)).filter((guild) => client.guilds.cache.has(guild.id)).map((guild) => [guild.id, guild]));
  if (!config.ownerIds.includes(userId)) return [...available.values()].map((guild) => ({ id: guild.id, ownerAccess: false, shopOnly: guild.manageGuild === false }));
  return [...client.guilds.cache.keys()].map((id) => ({ id, ownerAccess: !available.has(id), shopOnly: false }));
}

/** Roles choisis dans le panel (module Economie) qui donnent acces a la boutique, ex : Animateurs. */
export function shopManagerRoles(guildId: string): string[] {
  const economy = getGuildConfig(guildId).economy as { shopManagerRoleIds?: string[] } | undefined;
  return economy?.shopManagerRoleIds ?? [];
}

/** Serveurs ou ce membre n'a pas de permission mais a un role « gère la boutique ». */
async function animatorGuildsOf(client: Client, userId: string, sessionGuilds: { id: string; canManageShop?: boolean }[]): Promise<Set<string>> {
  const result = new Set<string>();
  for (const sg of sessionGuilds) {
    if (sg.canManageShop) continue;
    const guild = client.guilds.cache.get(sg.id);
    const roles = guild ? shopManagerRoles(guild.id) : [];
    if (!guild || !roles.length) continue;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member && roles.some((id) => member.roles.cache.has(id))) result.add(guild.id);
  }
  return result;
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
  // Le quiz peut compter des centaines de questions (7 champs chacune) : limites plus larges que par defaut.
  app.use(express.urlencoded({ extended: true, limit: "1mb", parameterLimit: 10_000 }));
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
    res.locals.canEditStatus = !!req.session?.user && canEditStatus(req.session.user.id);
    res.locals.csrf = req.session?.csrf ?? "";
    // Nom et photo du compte Discord du bot, lus a chaque page : suivent les changements de profil.
    res.locals.botName = botName();
    res.locals.botAvatarUrl = botAvatar;
    res.locals.botOnline = client.isReady();
    // Change a chaque demarrage : le navigateur recharge le CSS apres une mise a jour.
    res.locals.assetVersion = ASSET_VERSION;
    res.locals.path = req.path;
    next();
  });
  app.use(verifyCsrf);

  // ---- Public ----
  app.get("/", (_req, res) => res.render("home", { title: botName(), inviteUrl: inviteUrl(), guildCount: client.guilds.cache.size }));
  // Page publique : a quoi sert chaque commande, avec des exemples.
  app.get("/docs", (_req, res) => res.render("docs", { title: `Commandes de ${botName()}`, sections: commandDocSections() }));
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
      // Seulement les serveurs ou le bot est present : le cookie de session reste petit.
      req.session.guilds = guilds.filter((g) => client.guilds.cache.has(g.id));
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
  app.get("/dashboard", requireLogin, async (req, res) => {
    const sessionGuilds = req.session!.guilds ?? [];
    const animators = await animatorGuildsOf(client, req.session!.user!.id, sessionGuilds);
    const guilds = accessibleGuilds(client, req.session!.user!.id, sessionGuilds, animators)
      .map((g) => {
        const live = client.guilds.cache.get(g.id)!;
        const enabled = Object.values(getGuildConfig(g.id).modules).filter(Boolean).length;
        return { id: g.id, name: live.name, iconUrl: live.iconURL({ size: 128 }), members: live.memberCount, enabled, ownerAccess: g.ownerAccess, shopOnly: g.shopOnly };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    // Si le bot est present en un seul exemplaire, on ouvre directement son dashboard.
    if (guilds.length === 1 && req.query.liste !== "1") return res.redirect(guilds[0].shopOnly ? `/dashboard/${guilds[0].id}/economy/shop` : `/dashboard/${guilds[0].id}`);
    res.render("dashboard", { title: "Mes serveurs", guilds });
  });

  // ---- Statut du bot (proprietaires du bot et STATUS_EDITOR_IDS) ----
  const requireBotOwner = (req: Request, res: Response, next: NextFunction) => {
    if (canEditStatus(req.session!.user!.id)) return next();
    res.status(403).render("error", { title: "Accès refusé", message: `Seuls les propriétaires de ${botName()} peuvent changer son statut.` });
  };
  app.get("/statut", requireLogin, requireBotOwner, async (req, res, next) => {
    try {
      res.render("status", {
        title: "Statut du bot",
        activities: ACTIVITY_TYPES,
        settings: getStatusSettings(),
        current: currentStatus(),
        limits: STATUS_LIMITS,
        aboutMe: await getAboutMe(client),
        aboutMax: ABOUT_ME_MAX,
        saved: req.query.saved === "1",
        error: typeof req.query.erreur === "string" ? req.query.erreur : null,
        backupTotp: config.ownerIds.includes(req.session!.user!.id) ? backupTotpSecret() : null,
        canConfigureBackupTotp: config.ownerIds.includes(req.session!.user!.id),
      });
    } catch (err) {
      next(err);
    }
  });
  app.post("/statut", requireLogin, requireBotOwner, (req, res) => {
    saveStatusSettings(client, parseStatusForm(req.body as Record<string, unknown>));
    res.redirect("/statut?saved=1");
  });
  app.post("/statut/apropos", requireLogin, requireBotOwner, async (req, res, next) => {
    try {
      const error = await setAboutMe(client, String((req.body as Record<string, unknown>).aboutMe ?? ""));
      res.redirect(error ? `/statut?erreur=${encodeURIComponent(error)}` : "/statut?saved=1");
    } catch (err) {
      next(err);
    }
  });
  app.post("/statut/backup-totp", requireLogin, requireBotOwner, (req, res) => {
    if (!config.ownerIds.includes(req.session!.user!.id)) {
      return res.status(403).render("error", { title: "Accès refusé", message: "Seuls les propriétaires du bot peuvent configurer la validation des suppressions de sauvegarde." });
    }
    configureBackupTotp();
    res.redirect("/statut?saved=1");
  });

  const guildRouter = express.Router({ mergeParams: true });
  guildRouter.use(async (req: Request<{ guildId: string }>, res: Response, next: NextFunction) => {
    // Express 4 n'attrape pas les erreurs async : sans ce try, une exception laissait la page charger a l'infini.
    try {
      const guild = client.guilds.cache.get(req.params.guildId);
      if (!guild) return res.status(404).render("error", { title: "Serveur introuvable", message: `${botName()} n'est pas sur ce serveur.` });
      const userId = req.session!.user!.id;
      const canManage = await canManageGuild(client, userId, guild.id);
      const member = canManage && config.ownerIds.includes(userId) ? null : await guild.members.fetch(userId).catch(() => null);
      const moderationAccess = !!member && hasModerationPermission(member.permissions);
      const shopRoles = shopManagerRoles(guild.id);
      const isAnimator = !!member && shopRoles.some((id) => member.roles.cache.has(id));
      const isCoOwner = !!member && member.roles.cache.some((role) => role.name.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "").includes("coowner"));
      const canManageShop = canManage || (!!member && hasShopManagementPermission(member.permissions)) || isAnimator;
      const canManageAnimator = canManage || isAnimator;
      const canViewLogs = req.path.startsWith("/logs/history") && (canManage || moderationAccess);
      const canViewStaff = req.path === "/staff" && (canManage || moderationAccess);
      const canAccessServiceStatus = req.path === "/service-status" && canManage;
      const canManageRefunds = canManage || moderationAccess;
      const canAccessRefunds = req.path === "/economy/refunds" && canManageRefunds;
      const canAccessShop = req.path === "/economy/shop" && canManageShop;
      const canAccessAnimatorSettings = req.path === "/economy/animators" && canManageAnimator;
      const canAccessAnimatorModule = isAnimator && animatorCanAccessPath(req.path);
      const canManageBackups = config.ownerIds.includes(userId) || isCoOwner;
      const canAccessBackups = req.path.startsWith("/backups") && canManageBackups;
      if (!canManage && !canViewLogs && !canViewStaff && !canAccessServiceStatus && !canAccessRefunds && !canAccessShop && !canAccessAnimatorSettings && !canAccessAnimatorModule && !canAccessBackups) {
        if (req.path === "/" && canManageShop) return res.redirect(`/dashboard/${guild.id}/economy/shop`);
        return res.status(403).render("error", { title: "Accès refusé", message: `Il faut la permission « Gérer le serveur » pour configurer ${botName()} ici.` });
      }
      res.locals.guild = { id: guild.id, name: guild.name, iconUrl: guild.iconURL({ size: 128 }) };
      res.locals.canManageGuild = canManage;
      res.locals.canModerateGuild = moderationAccess;
      res.locals.canManageShop = canManageShop;
      res.locals.canManageAnimator = canManageAnimator;
      res.locals.canDeleteBackup = canManageBackups;
      res.locals.config = getGuildConfig(guild.id);
      res.locals.saved = req.query.saved === "1";
      const groups = navGroups(guild.id, canManageShop, canManageAnimator, canManage || moderationAccess, canManage);
      const botGroup = groups.find((group) => group.title === "Bot");
      if (botGroup && (canManage || moderationAccess)) {
        botGroup.items.push({ id: "economy-refunds", name: "Remboursements boutique", href: `/dashboard/${guild.id}/economy/refunds`, icon: "i-gift", disabled: false, toggle: false });
      }
      if (botGroup && canManage) {
        botGroup.items.push({ id: "service-status", name: "État des services", href: `/dashboard/${guild.id}/service-status`, icon: "i-activity", disabled: false, toggle: false });
        botGroup.items.push({ id: "seasons", name: "Saisons et classements", href: `/dashboard/${guild.id}/seasons`, icon: "i-chart", disabled: false, toggle: false });
      }
      res.locals.navGroups = canManage
        ? groups
        : groups.map((group) => ({
            ...group,
            items: group.items.filter((item) =>
              item.id === "logs"
              || (canManage || moderationAccess) && item.id === "staff"
              || (canManage || moderationAccess) && item.id === "economy-refunds"
              || (canManage && item.id === "templates")
              || (canManage && item.id === "service-status")
              || (canManage && item.id === "seasons")
              || (canManageBackups && item.id === "backups")
              || (canManageShop && item.id === "economy-shop")
              || (canManageAnimator && (item.id === "economy-animators" || ANIMATOR_MODULE_IDS.has(item.id))),
            ),
          })).filter((group) => group.items.length > 0);
      res.locals.setupModules = [...SETUP_MODULES];
      // Couleurs des roles pour les pastilles du selecteur (picker.js).
      res.locals.roleColors = Object.fromEntries(guild.roles.cache.map((r) => [r.id, r.color]));
      // Selecteur de serveur de la barre du haut : serveurs geres ou Nocturne est present.
      res.locals.userGuilds = accessibleGuilds(client, req.session!.user!.id, req.session!.guilds ?? [], await animatorGuildsOf(client, userId, req.session!.guilds ?? [])).map((sg) => {
        const live = client.guilds.cache.get(sg.id)!;
        return { id: live.id, name: live.name, iconUrl: live.iconURL({ size: 64 }), shopOnly: sg.shopOnly };
      });
      res.locals.discordGuild = guild;
      if (req.method === "POST" && !req.path.endsWith("/preview") && !req.path.startsWith("/backups/")) {
        res.once("finish", () => {
          if (res.statusCode < 200 || res.statusCode >= 400) return;
          try {
            db().prepare("INSERT INTO staff_actions (guild_id, actor_id, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)")
              .run(guild.id, userId, `panel:${req.path}`, "", "Configuration or staff action from dashboard", Date.now());
          } catch (error) {
            logger.error(`Impossible d'enregistrer l'action du panel pour ${guild.id}:`, error);
          }
        });
      }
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
      tag: client.user?.tag ?? botName(),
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
      res.status(500).json({ ok: false, error: `Discord a refusé une action : ${(err as Error).message}. Vérifie que ${botName()} a les permissions « Gérer les salons » et « Gérer les rôles ».` });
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
  guildRouter.get("/logs/history", (req, res) => {
    const guild = g(req, res);
    const category = LOG_CATEGORIES.find((item) => item === req.query.category);
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const filters: WebLogFilters = {
      from: typeof req.query.from === "string" ? req.query.from : "",
      to: typeof req.query.to === "string" ? req.query.to : "",
      member: typeof req.query.member === "string" ? req.query.member : "",
      channel: typeof req.query.channel === "string" ? req.query.channel : "",
    };
    const requestedPage = Number(req.query.page);
    const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const pageSize = 50;
    const total = countWebLogs(guild.id, category, search, filters);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(page, pages);
    const entries = listWebLogs(guild.id, pageSize, (currentPage - 1) * pageSize, category, search, filters).map((entry) => ({
      ...entry,
      date: new Date(entry.createdAt).toLocaleString("fr-FR"),
    }));
    res.render("guild/log-history", {
      title: "Historique des logs",
      active: "logs",
      entries,
      categories: LOG_CATEGORIES,
      category,
      search,
      filters,
      page: currentPage,
      pages,
      total,
    });
  });
  guildRouter.get("/logs/history.csv", (req, res) => {
    const guild = g(req, res);
    const category = LOG_CATEGORIES.find((item) => item === req.query.category);
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const filters: WebLogFilters = {
      from: typeof req.query.from === "string" ? req.query.from : "",
      to: typeof req.query.to === "string" ? req.query.to : "",
      member: typeof req.query.member === "string" ? req.query.member : "",
      channel: typeof req.query.channel === "string" ? req.query.channel : "",
    };
    const entries = listWebLogs(guild.id, 10_000, 0, category, search, filters);
    const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const csv = [
      ["id", "date", "category", "content"].map(quote).join(","),
      ...entries.map((entry) => [String(entry.id), new Date(entry.createdAt).toISOString(), entry.category, entry.content].map(quote).join(",")),
    ].join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="nova-logs-${guild.id}.csv"`);
    res.send(`\uFEFF${csv}`);
  });
  guildRouter.post("/logs", (req, res) => {
    const guild = g(req, res);
    const valid = new Set(guild.channels.cache.map((c) => c.id));
    updateGuildConfig(guild.id, { logs: parseLogs(req.body, valid) });
    res.redirect(`/dashboard/${guild.id}/logs?saved=1`);
  });
  guildRouter.post("/logs/preview", (req, res) => {
    const guild = g(req, res);
    const valid = new Set(guild.channels.cache.map((c) => c.id));
    const logs = parseLogs(req.body, valid);
    const preview = channelUpdateMessages(
      { id: "123456789012345678", name: "general", topic: "Ancienne description", rateLimitPerUser: 0, type: ChannelType.GuildText },
      { id: "123456789012345678", name: "general", topic: "Nouvelle description", rateLimitPerUser: 0, type: ChannelType.GuildText },
      req.session!.user!.id,
      { events: logs.announcementEvents, locale: logs.announcementLocale, template: logs.announcementTemplate },
    );
    res.render("guild/logs", {
      title: "Logs",
      active: "logs",
      channels: textChannels(guild),
      categories: LOG_CATEGORIES,
      config: { ...getGuildConfig(guild.id), logs },
      preview,
    });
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
    res.render("guild/backups", {
      title: "Sauvegardes",
      active: "backups",
      backups: listBackups(g(req, res).id),
      created: String(req.query.created ?? ""),
      saved: req.query.saved === "1",
      error: req.query.error === "totp" ? "Code TOTP invalide ou déjà utilisé." : null,
    });
  });
  guildRouter.post("/backups", (req, res) => {
    const guild = g(req, res);
    const info = saveBackup(guild, req.session!.user!.id);
    res.redirect(`/dashboard/${guild.id}/backups?created=${info.code}`);
  });
  guildRouter.get("/backups/:code/preview", (req, res) => {
    const guild = g(req, res);
    const backup = getBackup(String(req.params.code));
    if (!backup || backup.info.guildId !== guild.id) return res.status(404).render("error", { title: "Sauvegarde introuvable", message: "Cette sauvegarde n'existe pas sur ce serveur." });
    res.render("guild/backup-preview", {
      title: "Aperçu de restauration",
      active: "backups",
      backup: backup.info,
      diff: compareSnapshots(backup.snapshot, createSnapshot(guild)),
    });
  });
  guildRouter.post("/backups/:code/delete", async (req, res, next) => {
    try {
      const guild = g(req, res);
      const backup = getBackup(String(req.params.code));
      if (!backup || backup.info.guildId !== guild.id) return res.status(404).render("error", { title: "Sauvegarde introuvable", message: "Cette sauvegarde n'existe pas sur ce serveur." });
      const userId = req.session!.user!.id;
      const member = config.ownerIds.includes(userId) ? null : await guild.members.fetch(userId).catch(() => null);
      const coOwner = !!member?.roles.cache.some((role) => role.name.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "").includes("coowner"));
      if (!config.ownerIds.includes(userId) && !coOwner) return res.status(403).render("error", { title: "Accès refusé", message: "Seuls les propriétaires du bot et le rôle Co-Owner peuvent supprimer une sauvegarde." });
      if (!backupTotpSecret()) return res.status(503).render("error", { title: "Validation indisponible", message: "La validation à deux facteurs des sauvegardes n'est pas configurée par un propriétaire du bot." });
      if (!consumeBackupTotp(String(req.body.totp ?? "").trim())) return res.redirect(`/dashboard/${guild.id}/backups?error=totp`);
      deleteBackup(backup.info.code);
      db().prepare("INSERT INTO staff_actions (guild_id, actor_id, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(guild.id, userId, "backup.delete", backup.info.code, "Deleted server backup", Date.now());
      res.redirect(`/dashboard/${guild.id}/backups?saved=1`);
    } catch (err) {
      next(err);
    }
  });

  // Phases 3 a 6 : pages generees depuis les schemas des modules, analytique, appels, messages, white-label.
  registerExtraRoutes(app, guildRouter, client);

  app.use("/dashboard/:guildId", requireLogin, guildRouter);

  // ---- Verification web (lien personnel signe, sans connexion) ----
  app.get("/verification/donnees", (_req, res) => {
    res.render("verification-data", { title: "Données utilisées pour la vérification" });
  });
  app.get("/verify/:guildId", (req, res) => {
    const token = String(req.query.t ?? "");
    const data = readVerifyToken(token);
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!data || !guild || data.guildId !== guild.id) {
      return res.status(400).render("error", { title: "Lien invalide", message: "Ce lien de vérification a expiré ou n'est pas valide. Reclique sur « Me vérifier » dans Discord." });
    }
    const v = getGuildConfig(guild.id).verification;
    res.render("verify", { title: "Vérification", guild: { name: guild.name, iconUrl: guild.iconURL({ size: 128 }) }, token, siteKey: config.turnstile.siteKey, done: null, ipNotice: v.blockAlts !== false });
  });
  app.post("/verify/:guildId", async (req, res) => {
    const token = String(req.body.t ?? "");
    const data = readVerifyToken(token);
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!data || !guild || data.guildId !== guild.id) {
      return res.status(400).render("error", { title: "Lien invalide", message: "Ce lien de vérification a expiré ou n'est pas valide." });
    }
    const view = { title: "Vérification", guild: { name: guild.name, iconUrl: guild.iconURL({ size: 128 }) }, token, siteKey: config.turnstile.siteKey, ipNotice: getGuildConfig(guild.id).verification.blockAlts !== false };
    const ip = (req.headers["cf-connecting-ip"] as string | undefined) ?? req.ip;
    if (!(await checkTurnstile(String(req.body["cf-turnstile-response"] ?? ""), ip))) {
      return res.status(400).render("verify", { ...view, done: "captcha" });
    }
    if (await checkAltAtVerification(guild, data.userId, ip)) return res.status(403).render("verify", { ...view, done: "alt" });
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
