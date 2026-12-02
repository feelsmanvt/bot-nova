/**
 * Flux d'activite en direct pour le dashboard (notifications en haut a droite).
 * Garde les 50 derniers evenements par serveur, en memoire.
 */
export interface ActivityEvent {
  id: number;
  at: number;
  icon: string;
  title: string;
  detail: string;
}

const MAX = 50;
const feeds = new Map<string, ActivityEvent[]>();
let counter = 0;

export function pushActivity(guildId: string, event: Omit<ActivityEvent, "id" | "at">, at = Date.now()): ActivityEvent {
  const entry = { ...event, id: ++counter, at };
  const list = feeds.get(guildId) ?? [];
  list.push(entry);
  if (list.length > MAX) list.splice(0, list.length - MAX);
  feeds.set(guildId, list);
  return entry;
}

/** Evenements plus recents que `afterId` (tous si 0), du plus ancien au plus recent. */
export function activitySince(guildId: string, afterId = 0, limit = 20): ActivityEvent[] {
  return (feeds.get(guildId) ?? []).filter((e) => e.id > afterId).slice(-limit);
}

/** "a l'instant", "il y a 3 min", "il y a 2 h", "il y a 4 j". */
export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "à l'instant";
  const m = Math.round(s / 60);
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}
