import { ChannelType, type Client, type Guild } from "discord.js";
import express, { type Request, type Response } from "express";
import { getGuildConfig, isModuleEnabled, moduleConfig, replaceGuildConfigSection } from "../core/guildConfig";
import { allKeys, LOCALES, normalizeLocale } from "../i18n";
import { modules } from "../bot/registry";
import { summary } from "../modules/analytics";
import { activeSanction, canAppeal, decideAppeal, listAppeals, submitAppeal, type AppealsConfig } from "../modules/appeals";
import { leaderboard } from "../modules/levels/service";
import { levelsConfig } from "../modules/levels/config";
import { levelFromXp } from "../modules/levels/service";
import { getTranscript } from "../modules/tickets";
import { deleteWhitelabel, saveWhitelabel, updateWhitelabelProfile, whitelabelInfo } from "../modules/whitelabel";
import { requireLogin } from "./auth";
import { CUSTOM_PAGES, moduleIcon } from "./moduleIcons";
import { parseEmbedsForm } from "./embedsForm";
import type { RolesConfig } from "../modules/roles";
import { PANEL_LIMITS, parsePanel, publishPanel, type RolePanel } from "../modules/roles/panels";
import { displayValue, parseFields, type GuildOptions } from "./schema";
import { parseShopItems } from "./shopForm";
import type { ShopItem } from "../modules/economy";
import { formatDuration } from "../core/duration";

/** Salons, categories, vocaux et roles du serveur pour les formulaires generes. */
export function guildOptions(guild: Guild): GuildOptions {
  const sorted = [...guild.channels.cache.values()].sort((a, b) => ("rawPosition" in a && "rawPosition" in b ? a.rawPosition - b.rawPosition : 0));
  return {
    channels: sorted.filter((c) => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement).map((c) => ({ id: c.id, name: c.name })),
    categories: sorted.filter((c) => c.type === ChannelType.GuildCategory).map((c) => ({ id: c.id, name: c.name })),
    voices: sorted.filter((c) => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice).map((c) => ({ id: c.id, name: c.name })),
    roles: guild.roles.cache
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, editable: r.editable })),
  };
}

const guildOf = (res: Response): Guild => res.locals.discordGuild as Guild;

export function registerExtraRoutes(app: express.Express, guildRouter: express.Router, client: Client): void {
  const shopView = (guild: Guild, shopItems: ShopItem[], error = "") => ({
    title: "Boutique de l’économie",
    active: "economy-shop",
    shopItems,
    roles: [...guild.roles.cache.values()]
      .filter((role) => role.id !== guild.id && !role.managed)
      .sort((a, b) => b.position - a.position)
      .map((role) => ({ id: role.id, name: role.name, editable: role.editable })),
    managerRoleIds: ((getGuildConfig(guild.id).economy as { shopManagerRoleIds?: string[] } | undefined)?.shopManagerRoleIds ?? []),
    formatDuration,
    error,
  });
  guildRouter.get("/economy/shop", (_req, res) => {
    const guild = guildOf(res);
    const economy = getGuildConfig(guild.id).economy as { shop?: ShopItem[] } | undefined;
    res.render("guild/shop", shopView(guild, economy?.shop ?? [], String(res.req.query.erreur ?? "")));
  });
  guildRouter.post("/economy/shop", (req, res) => {
    const guild = guildOf(res);
    const currentConfig = getGuildConfig(guild.id);
    const economy = (currentConfig.economy ?? {}) as Record<string, unknown> & { shop?: ShopItem[] };
    const currentItems = economy.shop ?? [];
    const editableRoleIds = new Set([...guild.roles.cache.values()].filter((role) => role.editable).map((role) => role.id));

    // Roles Animateurs : seuls ceux qui gerent le serveur les choisissent (un animateur ne s'ajoute pas d'autres roles).
    if (req.body.action === "managers") {
      if (!res.locals.canManageGuild) return res.status(403).render("guild/shop", shopView(guild, currentItems, "Seuls ceux qui gèrent le serveur choisissent les animateurs."));
      const raw = req.body.managers;
      const ids = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String).filter((id) => id !== guild.id && guild.roles.cache.has(id)).slice(0, 25);
      replaceGuildConfigSection(guild.id, "economy", { ...economy, shopManagerRoleIds: [...new Set(ids)] });
      return res.redirect(`/dashboard/${guild.id}/economy/shop?saved=1`);
    }

    if (typeof req.body.deleteId === "string" && req.body.deleteId) {
      const next = currentItems.filter((item) => item.id !== req.body.deleteId);
      if (next.length === currentItems.length) {
        return res.status(400).render("guild/shop", shopView(guild, currentItems, "Article introuvable; aucune modification n’a été enregistrée."));
      }
      replaceGuildConfigSection(guild.id, "economy", { ...economy, shop: next });
      return res.redirect(`/dashboard/${guild.id}/economy/shop?saved=1`);
    }

    // L'identifiant est interne : genere a partir du nom pour un nouvel article.
    if (req.body.action === "add" && req.body.newItem && typeof req.body.newItem === "object" && !String(req.body.newItem.id ?? "").trim()) {
      const slug = String(req.body.newItem.name ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "article";
      let id = slug;
      for (let n = 2; currentItems.some((item) => item.id.toLowerCase() === id); n++) id = `${slug}-${n}`;
      req.body.newItem.id = id;
    }
    const submitted = req.body.action === "add" ? [req.body.newItem] : req.body.items;
    const parsed = parseShopItems(submitted, editableRoleIds);
    if (parsed.error || !parsed.items) {
      return res.status(400).render("guild/shop", shopView(guild, currentItems, parsed.error ?? "Les articles soumis sont invalides."));
    }
    const next = req.body.action === "add" ? [...currentItems, ...parsed.items] : parsed.items;
    const uniqueIds = new Set<string>();
    const uniqueNames = new Set<string>();
    if (next.length > 50) {
      return res.status(400).render("guild/shop", shopView(guild, currentItems, "La boutique ne peut pas contenir plus de 50 articles."));
    }
    for (const item of next) {
      const key = item.id.toLowerCase();
      if (uniqueIds.has(key)) {
        return res.status(400).render("guild/shop", shopView(guild, currentItems, `L’identifiant « ${item.id} » est utilisé plusieurs fois.`));
      }
      const nameKey = item.name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
      if (uniqueNames.has(nameKey)) {
        return res.status(400).render("guild/shop", shopView(guild, currentItems, `Le nom « ${item.name} » est utilisé plusieurs fois.`));
      }
      uniqueIds.add(key);
      uniqueNames.add(nameKey);
    }
    replaceGuildConfigSection(guild.id, "economy", { ...economy, shop: next });
    res.redirect(`/dashboard/${guild.id}/economy/shop?saved=1`);
  });

  // ---- Reglages generes depuis le schema du module ----
  guildRouter.get("/m/:moduleId", (req: Request<{ moduleId: string }>, res) => {
    // Modules a page dediee (securite, logs...) : on renvoie vers leur vraie page plutot qu'une page vide.
    if (CUSTOM_PAGES.has(req.params.moduleId)) return res.redirect(`/dashboard/${guildOf(res).id}/${req.params.moduleId}`);
    const mod = modules.find((m) => m.id === req.params.moduleId && m.toggleable);
    if (!mod) return res.status(404).render("error", { title: "Module introuvable", message: "Ce module n'existe pas." });
    const guild = guildOf(res);
    // Module sans reglages : page d'information (description + commandes), sans formulaire.
    const settings = mod.settings ?? { title: mod.name ?? mod.id, description: mod.description ?? "", fields: [] };
    res.render("guild/module", {
      title: settings.title,
      active: mod.id,
      moduleId: mod.id,
      settings,
      commandList: mod.commands.map((c) => {
        const json = c.data.toJSON();
        return { name: json.name, description: json.description, subcommands: (json.options ?? []).filter((o) => o.type === 1).map((o) => o.name) };
      }),
      enabled: getGuildConfig(guild.id).modules[mod.id] !== false,
      icon: moduleIcon(mod.id),
      values: getGuildConfig(guild.id)[mod.id] ?? {},
      opts: guildOptions(guild),
      displayValue,
    });
  });
  guildRouter.post("/m/:moduleId", (req: Request<{ moduleId: string }>, res) => {
    const mod = modules.find((m) => m.id === req.params.moduleId && m.settings);
    if (!mod?.settings) return res.status(404).render("error", { title: "Module introuvable", message: "Ce module n'a pas de réglages." });
    const guild = guildOf(res);
    const current = (getGuildConfig(guild.id)[mod.id] ?? {}) as Record<string, unknown>;
    const values = { ...current, ...parseFields(mod.settings.fields, req.body, guildOptions(guild), current) };
    replaceGuildConfigSection(guild.id, mod.id, mod.settings.beforeSave ? mod.settings.beforeSave(values, guild) : values);
    res.redirect(`/dashboard/${guild.id}/m/${mod.id}?saved=1`);
  });

  // ---- Statistiques ----
  guildRouter.get("/analytics", (req, res) => {
    const guild = guildOf(res);
    const days = Math.min(90, Math.max(7, Number(req.query.jours) || 30));
    const data = summary(guild.id, days);
    const channelName = (id: string) => guild.channels.cache.get(id)?.name ?? id;
    res.render("guild/analytics", { title: "Statistiques", active: "analytics", data, days, channelName, memberCount: guild.memberCount });
  });

  // ---- Appels recus ----
  guildRouter.get("/appeals", (_req, res) => {
    res.render("guild/appeals", { title: "Appels reçus", active: "appeals-list", appeals: listAppeals(guildOf(res).id) });
  });
  guildRouter.post("/appeals/:id", async (req: Request<{ id: string }>, res) => {
    const guild = guildOf(res);
    await decideAppeal(guild, Number(req.params.id), req.body.decision === "accept", req.session!.user!.id, String(req.body.note ?? "").slice(0, 1000) || null);
    res.redirect(`/dashboard/${guild.id}/appeals?saved=1`);
  });

  // ---- Textes du bot (personnalisation de tous les messages) ----
  guildRouter.get("/messages", (req, res) => {
    const guild = guildOf(res);
    const cfg = getGuildConfig(guild.id);
    const locale = normalizeLocale(cfg.locale);
    const q = String(req.query.q ?? "").toLowerCase();
    const keys = allKeys().filter((k) => !q || k.toLowerCase().includes(q) || (LOCALES[locale][k] ?? "").toLowerCase().includes(q) || (cfg.messages[k] ?? "").toLowerCase().includes(q));
    res.render("guild/messages", { title: "Textes du bot", active: "messages", keys: keys.slice(0, 300), total: keys.length, defaults: LOCALES[locale], overrides: cfg.messages, q });
  });
  guildRouter.post("/messages", (req, res) => {
    const guild = guildOf(res);
    const cfg = getGuildConfig(guild.id);
    const known = new Set(allKeys());
    const next = { ...cfg.messages };
    const sent = (req.body.messages ?? {}) as Record<string, unknown>;
    for (const [key, raw] of Object.entries(sent)) {
      if (!known.has(key)) continue;
      const text = String(raw ?? "").trim().slice(0, 2000);
      if (text) next[key] = text;
      else delete next[key];
    }
    replaceGuildConfigSection(guild.id, "messages", next);
    res.redirect(`/dashboard/${guild.id}/messages?saved=1${req.body.q ? `&q=${encodeURIComponent(String(req.body.q))}` : ""}`);
  });

  // ---- Panneaux de roles (boutons, menu, reactions) ----
  const rolesCfg = (guildId: string) => (getGuildConfig(guildId).roles ?? {}) as RolesConfig;
  const savePanels = (guildId: string, panels: RolePanel[]) => replaceGuildConfigSection(guildId, "roles", { ...rolesCfg(guildId), panels });
  guildRouter.get("/roles-panels", (req, res) => {
    const guild = guildOf(res);
    const panels = rolesCfg(guild.id).panels ?? [];
    const editing = req.query.nouveau === "1" ? null : (panels.find((p) => p.id === req.query.id) ?? panels[0] ?? null);
    const me = guild.members.me;
    res.render("guild/rolePanels", {
      title: "Panneaux de rôles",
      active: "roles",
      panels,
      editing,
      isNew: req.query.nouveau === "1" || !panels.length,
      error: String(req.query.erreur ?? ""),
      published: req.query.publie === "1",
      limits: PANEL_LIMITS,
      roles: guild.roles.cache
        .filter((r) => r.id !== guild.id && !r.managed)
        .sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, name: r.name, color: r.hexColor, editable: !!me && r.position < me.roles.highest.position })),
      channels: guildOptions(guild).channels,
      emojis: guild.emojis.cache.map((e) => ({ id: e.id, name: e.name ?? "emoji", animated: !!e.animated, url: e.imageURL({ size: 64 }) })),
    });
  });
  guildRouter.post("/roles-panels", async (req, res) => {
    const guild = guildOf(res);
    const panels = [...(rolesCfg(guild.id).panels ?? [])];
    const body = req.body as Record<string, unknown>;
    const index = panels.findIndex((p) => p.id === body.id);
    const back = (id: string, extra = "") => res.redirect(`/dashboard/${guild.id}/roles-panels?id=${id}${extra}`);

    if (body.action === "delete" && index >= 0) {
      const [removed] = panels.splice(index, 1);
      savePanels(guild.id, panels);
      const channel = removed.channelId ? guild.channels.cache.get(removed.channelId) : null;
      if (removed.messageId && channel?.isTextBased()) await channel.messages.delete(removed.messageId).catch(() => null);
      return res.redirect(`/dashboard/${guild.id}/roles-panels?saved=1`);
    }

    const panel = parsePanel(body, { roles: new Set(guild.roles.cache.keys()), channels: new Set(guildOptions(guild).channels.map((c) => c.id)), emojis: new Set(guild.emojis.cache.keys()) }, panels[index]);
    if (index >= 0) panels[index] = panel;
    else panels.push(panel);
    savePanels(guild.id, panels);
    if (body.action !== "publish") return back(panel.id, "&saved=1");
    try {
      if (!panel.items.length) throw new Error(panel.type === "reactions" ? "Ajoute au moins un rôle avec un emoji (obligatoire pour les réactions)." : "Ajoute au moins un rôle.");
      panel.messageId = await publishPanel(panel, guild);
      savePanels(guild.id, panels);
      return back(panel.id, "&publie=1");
    } catch (err) {
      return back(panel.id, `&erreur=${encodeURIComponent((err as Error).message.slice(0, 200))}`);
    }
  });

  // ---- Embeds : style global et personnalisation par commande ----
  const commandCatalog = () =>
    modules
      .flatMap((m) => m.commands.map((c) => ({ name: c.data.name, description: c.data.toJSON().description ?? "", module: m.name ?? m.id, moduleId: m.id })))
      .sort((a, b) => a.module.localeCompare(b.module, "fr") || a.name.localeCompare(b.name));
  guildRouter.get("/embeds", (req, res) => {
    const guild = guildOf(res);
    res.render("guild/embeds", {
      title: "Embeds",
      active: "embeds",
      catalog: commandCatalog(),
      embeds: getGuildConfig(guild.id).embeds,
      botName: guild.client.user.username,
      botAvatar: guild.client.user.displayAvatarURL({ size: 64 }),
      serverIcon: guild.iconURL({ size: 128 }) ?? "",
    });
  });
  guildRouter.post("/embeds", (req, res) => {
    const guild = guildOf(res);
    replaceGuildConfigSection(guild.id, "embeds", parseEmbedsForm(req.body as Record<string, unknown>, commandCatalog().map((c) => c.name)));
    res.redirect(`/dashboard/${guild.id}/embeds?saved=1`);
  });

  // ---- White-label ----
  guildRouter.get("/whitelabel", (req, res) => {
    res.render("guild/whitelabel", { title: "White-label", active: "whitelabel", info: whitelabelInfo(guildOf(res).id), error: String(req.query.erreur ?? "") });
  });
  guildRouter.post("/whitelabel", async (req, res) => {
    const guild = guildOf(res);
    const error = await saveWhitelabel(guild.id, { token: String(req.body.token ?? "") || undefined, statusText: String(req.body.statusText ?? ""), enabled: req.body.enabled === "on" });
    res.redirect(`/dashboard/${guild.id}/whitelabel?${error ? `erreur=${encodeURIComponent(error)}` : "saved=1"}`);
  });
  guildRouter.post("/whitelabel/profile", async (req, res) => {
    const guild = guildOf(res);
    const error = await updateWhitelabelProfile(guild.id, { username: String(req.body.username ?? "").trim() || undefined, avatarUrl: String(req.body.avatarUrl ?? "").trim() || undefined });
    res.redirect(`/dashboard/${guild.id}/whitelabel?${error ? `erreur=${encodeURIComponent(error)}` : "saved=1"}`);
  });
  guildRouter.post("/whitelabel/delete", async (_req, res) => {
    const guild = guildOf(res);
    await deleteWhitelabel(guild.id);
    res.redirect(`/dashboard/${guild.id}/whitelabel?saved=1`);
  });

  // ---- Pages publiques ----
  app.get("/leaderboard/:guildId", (req: Request<{ guildId: string }>, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild || !isModuleEnabled(guild.id, "levels")) return res.status(404).render("error", { title: "Classement introuvable", message: "Ce serveur n'a pas de classement public." });
    const formula = levelsConfig(guild.id).formula;
    const rows = leaderboard(guild.id, 100).map((r, i) => {
      const member = guild.members.cache.get(r.userId);
      const progress = levelFromXp(r.xp, formula);
      return {
        rank: i + 1,
        name: member?.displayName ?? "Membre parti",
        avatar: member?.displayAvatarURL({ size: 64 }) ?? "https://cdn.discordapp.com/embed/avatars/0.png",
        level: r.level,
        prestige: r.prestige,
        xp: r.xp,
        messages: r.messages,
        voice: r.voiceMinutes,
        percent: Math.round((progress.current / progress.needed) * 100),
      };
    });
    res.render("public/leaderboard", { title: `Classement — ${guild.name}`, guild: { name: guild.name, iconUrl: guild.iconURL({ size: 128 }) }, rows });
  });

  app.get("/transcripts/:id", (req: Request<{ id: string }>, res) => {
    const html = getTranscript(req.params.id);
    if (!html) return res.status(404).render("error", { title: "Transcript introuvable", message: "Ce transcript n'existe pas ou a été supprimé." });
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    res.setHeader("X-Robots-Tag", "noindex");
    res.type("html").send(html);
  });

  app.get("/appeal/:guildId", requireLogin, async (req: Request<{ guildId: string }>, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild || !isModuleEnabled(guild.id, "appeals")) return res.status(404).render("error", { title: "Appels indisponibles", message: "Ce serveur n'accepte pas d'appels en ligne." });
    const user = req.session!.user!;
    const cfg = moduleConfig<AppealsConfig>(guild.id, "appeals");
    const sanction = await activeSanction(guild, user.id);
    const allowed = canAppeal(guild.id, user.id, cfg.cooldownHours);
    res.render("public/appeal", { title: "Contester une sanction", guild: { id: guild.id, name: guild.name, iconUrl: guild.iconURL({ size: 128 }) }, intro: cfg.intro, sanction, allowed, sent: req.query.envoye === "1" });
  });
  app.post("/appeal/:guildId", requireLogin, async (req: Request<{ guildId: string }>, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild || !isModuleEnabled(guild.id, "appeals")) return res.status(404).render("error", { title: "Appels indisponibles", message: "Ce serveur n'accepte pas d'appels en ligne." });
    const user = req.session!.user!;
    const sanction = await activeSanction(guild, user.id);
    const message = String(req.body.message ?? "").trim();
    if (!sanction || message.length < 20 || !canAppeal(guild.id, user.id, moduleConfig<AppealsConfig>(guild.id, "appeals").cooldownHours)) {
      return res.redirect(`/appeal/${guild.id}`);
    }
    const avatarUrl = user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : "https://cdn.discordapp.com/embed/avatars/0.png";
    await submitAppeal(guild, { id: user.id, username: user.username, avatarUrl }, sanction, message);
    res.redirect(`/appeal/${guild.id}?envoye=1`);
  });
}
