const UNITS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  j: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  sem: 7 * 24 * 60 * 60 * 1000,
};

/**
 * Convertit une duree lisible ("10m", "1h30m", "2j", "1w") en millisecondes.
 * Retourne null si la chaine est invalide ou nulle.
 */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!text) return null;
  const regex = /(\d+)(sem|s|m|h|d|j|w)/g;
  let total = 0;
  let consumed = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index !== consumed) return null;
    total += Number(match[1]) * UNITS[match[2]];
    consumed = match.index + match[0].length;
  }
  if (consumed !== text.length || total <= 0) return null;
  return total;
}

/** Formate une duree en texte court francais/neutre ("1j 2h 5m"). */
export function formatDuration(ms: number): string {
  const parts: string[] = [];
  const days = Math.floor(ms / UNITS.d);
  const hours = Math.floor((ms % UNITS.d) / UNITS.h);
  const minutes = Math.floor((ms % UNITS.h) / UNITS.m);
  const seconds = Math.floor((ms % UNITS.m) / UNITS.s);
  if (days) parts.push(`${days}j`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (seconds && !days) parts.push(`${seconds}s`);
  return parts.join(" ") || "0s";
}

/** Le timeout natif Discord est limite a 28 jours. */
export const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
