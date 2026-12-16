import "dotenv/config";
import path from "node:path";

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

const PANEL_URL = (process.env.PANEL_URL || "https://nova.velox-panel.org").replace(/\/+$/, "");

export const config = {
  token: process.env.DISCORD_TOKEN ?? "",
  clientId: process.env.CLIENT_ID ?? "",
  clientSecret: process.env.CLIENT_SECRET ?? "",
  devGuildId: process.env.DEV_GUILD_ID ?? "",
  ownerIds: list(process.env.OWNER_IDS),
  /** IDs qui peuvent seulement modifier le statut du bot (en plus des proprietaires). */
  statusEditorIds: list(process.env.STATUS_EDITOR_IDS),
  defaultLocale: process.env.DEFAULT_LOCALE || "fr",
  /** Statut personnalise affiche sous le nom du bot (sans « Joue a » / « Regarde »). */
  statusText: process.env.STATUS_TEXT || "discord.gg/RPG9aH6zDs",
  web: {
    port: Number(process.env.WEB_PORT || 3050),
    panelUrl: PANEL_URL,
    redirectUri: process.env.OAUTH_REDIRECT_URI || `${PANEL_URL}/api/auth/callback/discord`,
    sessionSecret: process.env.SESSION_SECRET || "",
  },
  /** Cloudflare Turnstile pour la verification web (optionnel : sans cles, simple bouton). */
  turnstile: {
    siteKey: process.env.TURNSTILE_SITE_KEY ?? "",
    secretKey: process.env.TURNSTILE_SECRET_KEY ?? "",
  },
  databasePath: path.resolve(process.env.DATABASE_PATH || "./data/nocturne.sqlite"),
};

/** Liste les variables obligatoires manquantes (vide = configuration valide). */
export function missingConfig(): string[] {
  const missing: string[] = [];
  if (!config.token) missing.push("DISCORD_TOKEN");
  if (!config.clientId) missing.push("CLIENT_ID");
  if (!config.clientSecret) missing.push("CLIENT_SECRET");
  if (!config.web.sessionSecret || config.web.sessionSecret.length < 32) missing.push("SESSION_SECRET (32 caracteres minimum)");
  return missing;
}
