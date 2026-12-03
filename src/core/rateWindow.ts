/**
 * Compteur a fenetre glissante (arrivees anti-raid, actions anti-nuke...).
 * Conserve aussi une valeur par evenement (ex: ID du membre arrive).
 */
export class RateWindow<V = string> {
  private readonly events = new Map<string, { at: number; value: V }[]>();

  /** Ajoute un evenement et renvoie les evenements encore dans la fenetre. */
  hit(key: string, value: V, now: number, windowMs: number): V[] {
    const list = (this.events.get(key) ?? []).filter((e) => now - e.at < windowMs);
    list.push({ at: now, value });
    this.events.set(key, list);
    if (this.events.size > 2000) this.prune(now, windowMs);
    return list.map((e) => e.value);
  }

  reset(key: string): void {
    this.events.delete(key);
  }

  private prune(now: number, windowMs: number): void {
    for (const [key, list] of this.events) if (list.every((e) => now - e.at >= windowMs)) this.events.delete(key);
  }
}
