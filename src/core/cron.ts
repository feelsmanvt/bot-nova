/**
 * Mini parseur cron 5 champs (minute heure jour-du-mois mois jour-de-semaine), heure locale.
 * Supporte : *, valeurs, listes (1,2), intervalles (1-5) et pas (*\/15, 0-30/10).
 */
const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 6],
];

function parsePart(part: string, [min, max]: [number, number]): Set<number> | null {
  const values = new Set<number>();
  for (const piece of part.split(",")) {
    const [range, stepRaw] = piece.split("/");
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (!Number.isInteger(step) || step < 1) return null;
    let from: number;
    let to: number;
    if (range === "*") [from, to] = [min, max];
    else if (range.includes("-")) [from, to] = range.split("-").map(Number) as [number, number];
    else {
      from = Number(range);
      to = stepRaw === undefined ? from : max;
    }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < min || to > max || from > to) return null;
    for (let v = from; v <= to; v += step) values.add(v === 7 && max === 6 ? 0 : v);
  }
  return values;
}

export interface Cron {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
}

export function parseCron(expression: string): Cron | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const sets = parts.map((p, i) => parsePart(p, RANGES[i]));
  if (sets.some((s) => s === null || s.size === 0)) return null;
  const [minutes, hours, days, months, weekdays] = sets as Set<number>[];
  return { minutes, hours, days, months, weekdays };
}

export function cronMatches(cron: Cron, date: Date): boolean {
  return (
    cron.minutes.has(date.getMinutes()) &&
    cron.hours.has(date.getHours()) &&
    cron.days.has(date.getDate()) &&
    cron.months.has(date.getMonth() + 1) &&
    cron.weekdays.has(date.getDay())
  );
}

/** Prochaine minute (strictement apres `from`) correspondant a l'expression, ou null sous 1 an. */
export function nextCronRun(cron: Cron, from: Date): Date | null {
  const d = new Date(from.getTime());
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (cronMatches(cron, d)) return d;
    d.setMinutes(d.getMinutes() + 1);
  }
  return null;
}
