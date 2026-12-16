/**
 * Statut du bot principal, reglable depuis le panel par les proprietaires du bot :
 * un statut fixe, ou un statut tire au hasard dans une liste et change toutes les N minutes.
 */
import { ActivityType, Routes, type Client } from "discord.js";
import { config } from "../config";
import { db } from "../db";
import { logger } from "./logger";

export type StatusMode = "fixed" | "random";

/** Facon dont le texte s'affiche sous le nom du bot. */
export const ACTIVITY_TYPES = {
  custom: { label: "Statut personnalisé (texte seul)", type: ActivityType.Custom },
  playing: { label: "Joue à …", type: ActivityType.Playing },
  watching: { label: "Regarde …", type: ActivityType.Watching },
  listening: { label: "Écoute …", type: ActivityType.Listening },
  competing: { label: "Participe à : …", type: ActivityType.Competing },
} as const;
export type StatusActivity = keyof typeof ACTIVITY_TYPES;

/** Proprietaires du bot et IDs de STATUS_EDITOR_IDS. */
export function canEditStatus(userId: string): boolean {
  return config.ownerIds.includes(userId) || config.statusEditorIds.includes(userId);
}

export interface StatusSettings {
  mode: StatusMode;
  activity: StatusActivity;
  /** Un statut par entree ; en mode fixe, seul le premier sert. */
  statuses: string[];
  /** Minutes entre deux changements en mode aleatoire. */
  intervalMinutes: number;
}

export const STATUS_LIMITS = { maxStatuses: 25, maxLength: 128, minInterval: 1, maxInterval: 1440 };

const KEY = "status";

export function defaultStatusSettings(): StatusSettings {
  return { mode: "fixed", activity: "custom", statuses: [config.statusText], intervalMinutes: 10 };
}

/** Nettoie une saisie du formulaire (une ligne = un statut). */
export function parseStatusForm(body: Record<string, unknown>): StatusSettings {
  const statuses = String(body.statuses ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim().slice(0, STATUS_LIMITS.maxLength))
    .filter(Boolean)
    .slice(0, STATUS_LIMITS.maxStatuses);
  const interval = Math.round(Number(body.intervalMinutes));
  return {
    mode: body.mode === "random" ? "random" : "fixed",
    activity: Object.hasOwn(ACTIVITY_TYPES, String(body.activity)) ? (String(body.activity) as StatusActivity) : "custom",
    statuses: statuses.length ? statuses : [config.statusText],
    intervalMinutes: Number.isFinite(interval) ? Math.min(STATUS_LIMITS.maxInterval, Math.max(STATUS_LIMITS.minInterval, interval)) : 10,
  };
}

export function getStatusSettings(): StatusSettings {
  const row = db().prepare("SELECT value FROM bot_settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  if (!row) return defaultStatusSettings();
  try {
    return { ...defaultStatusSettings(), ...(JSON.parse(row.value) as Partial<StatusSettings>) };
  } catch {
    return defaultStatusSettings();
  }
}

/** Variables utilisables dans un statut. */
export function renderStatus(text: string, client: Client): string {
  const members = client.guilds.cache.reduce((sum, g) => sum + (g.memberCount ?? 0), 0);
  return text
    .replaceAll("{serveurs}", String(client.guilds.cache.size))
    .replaceAll("{membres}", String(members))
    .slice(0, STATUS_LIMITS.maxLength);
}

/** Prochain statut : au hasard, sans reprendre le meme deux fois de suite quand c'est possible. */
export function pickStatus(settings: StatusSettings, previous: string | null, random = Math.random): string {
  const list = settings.statuses.length ? settings.statuses : [config.statusText];
  if (settings.mode === "fixed" || list.length === 1) return list[0];
  const choices = list.filter((s) => s !== previous);
  return choices[Math.floor(random() * choices.length)] ?? list[0];
}

let timer: NodeJS.Timeout | null = null;
let current: string | null = null;

/** Activite envoyee a Discord pour un texte donne. */
export function activityFor(activity: StatusActivity, text: string): { name: string; state?: string; type: ActivityType } {
  const kind = ACTIVITY_TYPES[activity] ?? ACTIVITY_TYPES.custom;
  return kind.type === ActivityType.Custom ? { name: "Custom Status", state: text, type: kind.type } : { name: text, type: kind.type };
}

function apply(client: Client, text: string): void {
  current = text;
  if (!client.user) return;
  client.user.setPresence({ activities: [activityFor(getStatusSettings().activity, renderStatus(text, client))] });
}

/** (Re)lance l'affichage du statut selon les reglages enregistres. */
export function startStatus(client: Client): void {
  if (timer) clearInterval(timer);
  timer = null;
  const settings = getStatusSettings();
  apply(client, pickStatus(settings, null));
  if (settings.mode === "random" && settings.statuses.length > 1) {
    timer = setInterval(() => apply(client, pickStatus(getStatusSettings(), current)), settings.intervalMinutes * 60_000);
    timer.unref();
  }
}

export function saveStatusSettings(client: Client, settings: StatusSettings): void {
  db()
    .prepare("INSERT INTO bot_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .run(KEY, JSON.stringify(settings), Date.now());
  logger.info(`Statut du bot mis a jour (${settings.mode === "random" ? `aleatoire, ${settings.statuses.length} statuts, toutes les ${settings.intervalMinutes} min` : "fixe"})`);
  startStatus(client);
}

export function currentStatus(): string | null {
  return current;
}

// ---- « A propos de moi » du bot (description de l'application, liens cliquables) ----

export const ABOUT_ME_MAX = 400;

export async function getAboutMe(client: Client): Promise<string | null> {
  const app = (await client.rest.get(Routes.currentApplication()).catch(() => null)) as { description?: string } | null;
  return app ? (app.description ?? "") : null;
}

/** Renvoie un message d'erreur, ou null si c'est enregistre. */
export async function setAboutMe(client: Client, text: string): Promise<string | null> {
  const description = text.replace(/\r\n/g, "\n").trim().slice(0, ABOUT_ME_MAX);
  try {
    await client.rest.patch(Routes.currentApplication(), { body: { description } });
    logger.info("« A propos de moi » du bot mis a jour");
    return null;
  } catch (err) {
    logger.warn("« A propos de moi » non modifie :", (err as Error).message);
    return "Discord a refusé la modification. Réessaie dans un instant.";
  }
}
