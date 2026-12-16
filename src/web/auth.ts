import crypto from "node:crypto";
import { PermissionFlagsBits, PermissionsBitField, type Client } from "discord.js";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config";

const DISCORD_API = "https://discord.com/api/v10";

export interface SessionUser {
  id: string;
  username: string;
  avatar: string | null;
}

export interface SessionGuild {
  id: string;
  manageGuild?: boolean;
  canManageShop?: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace CookieSessionInterfaces {
    interface CookieSessionObject {
      user?: SessionUser;
      guilds?: SessionGuild[];
      oauthState?: string;
      csrf?: string;
      returnTo?: string;
    }
  }
}

/** Permissions granulaires demandees a l'invitation (jamais Administrator). */
export const INVITE_PERMISSIONS = new PermissionsBitField([
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AddReactions,
  PermissionFlagsBits.UseExternalEmojis,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.CreatePublicThreads,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ViewAuditLog,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.Connect,
]);

export function inviteUrl(guildId?: string): string {
  const params = new URLSearchParams({ client_id: config.clientId, scope: "bot applications.commands", permissions: INVITE_PERMISSIONS.bitfield.toString() });
  if (guildId) params.set("guild_id", guildId);
  return `https://discord.com/oauth2/authorize?${params}`;
}

export function authorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.web.redirectUri,
    response_type: "code",
    scope: "identify guilds",
    state,
    prompt: "none",
  });
  return `https://discord.com/oauth2/authorize?${params}`;
}

export function randomToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

/** Echange le code OAuth2 contre le profil et les serveurs geres ou accessibles au staff. */
export async function exchangeCode(code: string): Promise<{ user: SessionUser; guilds: SessionGuild[] }> {
  const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: config.web.redirectUri,
    }),
  });
  if (!tokenRes.ok) throw new Error(`OAuth2 token: HTTP ${tokenRes.status}`);
  const token = (await tokenRes.json()) as { access_token: string; token_type: string };
  const auth = { Authorization: `${token.token_type} ${token.access_token}` };
  const [userRes, guildsRes] = await Promise.all([fetch(`${DISCORD_API}/users/@me`, { headers: auth }), fetch(`${DISCORD_API}/users/@me/guilds`, { headers: auth })]);
  if (!userRes.ok || !guildsRes.ok) throw new Error("OAuth2 : profil ou serveurs indisponibles");
  const user = (await userRes.json()) as { id: string; username: string; global_name?: string; avatar: string | null };
  const guilds = (await guildsRes.json()) as { id: string; name: string; icon: string | null; owner: boolean; permissions: string }[];
  return {
    user: { id: user.id, username: user.global_name || user.username, avatar: user.avatar },
    guilds: guilds
      .map((g) => {
        const permissions = new PermissionsBitField(BigInt(g.permissions));
        const manageGuild = g.owner || permissions.has(PermissionFlagsBits.ManageGuild);
        const canManageShop = manageGuild || hasShopManagementPermission(permissions);
        return { id: g.id, manageGuild, canManageShop };
      }),
  };
}

export function requireLogin(req: Request, res: Response, next: NextFunction): void {
  if (req.session?.user) return next();
  if (req.session) req.session.returnTo = req.originalUrl;
  res.redirect("/login");
}

/** Moderateurs : ceux qui peuvent sanctionner (« Gérer les messages » seul ne suffit pas). */
export function hasModerationPermission(permissions: PermissionsBitField): boolean {
  return [PermissionFlagsBits.BanMembers, PermissionFlagsBits.KickMembers, PermissionFlagsBits.ModerateMembers].some((permission) => permissions.has(permission));
}

/** Boutique : moderateurs, plus ceux qui gerent les evenements ou les roles (les « Rôles qui gèrent la boutique » du panel s'ajoutent). */
export function hasShopManagementPermission(permissions: PermissionsBitField): boolean {
  return hasModerationPermission(permissions) || [PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageEvents].some((permission) => permissions.has(permission));
}

/**
 * Verifie en direct (pas seulement via la session) que l'utilisateur peut gerer le serveur :
 * proprietaire du bot, ou membre avec la permission Gerer le serveur.
 */
export async function canManageGuild(client: Client, userId: string, guildId: string): Promise<boolean> {
  if (config.ownerIds.includes(userId)) return true;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  return !!member && member.permissions.has(PermissionFlagsBits.ManageGuild);
}

export function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== "POST") return next();
  const token = req.body?._csrf;
  const expected = req.session?.csrf;
  if (typeof token === "string" && expected && token.length === expected.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
    return next();
  }
  res.status(403).render("error", { title: "Requête refusée", message: "Jeton de sécurité invalide. Recharge la page et réessaie." });
}
