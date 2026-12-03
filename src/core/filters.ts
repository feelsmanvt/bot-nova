/**
 * Filtres « avec / sans » des listes de salons et de roles du dashboard (bouton ⇄).
 * - "exclude" (sans) : les elements listes sont exclus.
 * - "include" (avec) : seuls les elements listes sont concernes.
 * Une liste vide ne restreint jamais rien, quel que soit le mode.
 */
export type FilterMode = "include" | "exclude";

export function filterMode(value: unknown, fallback: FilterMode = "exclude"): FilterMode {
  return value === "include" || value === "exclude" ? value : fallback;
}

/** Vrai si le filtre laisse passer. `ids` : salon (+ salon parent d'un fil) ou roles du membre. */
export function passesFilter(ids: (string | null | undefined)[], list: string[], mode: FilterMode | undefined, fallback: FilterMode = "exclude"): boolean {
  if (!list.length) return true;
  const listed = ids.some((id) => !!id && list.includes(id));
  return (mode ?? fallback) === "include" ? listed : !listed;
}
