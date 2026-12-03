import crypto from "node:crypto";

// ---- Blackjack ----

export type Card = { rank: string; suit: string };
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♠", "♥", "♦", "♣"];

export function newDeck(): Card[] {
  const deck = SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit })));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Valeur d'une main : les As valent 11 puis 1 si on depasse 21. */
export function handValue(hand: Card[]): number {
  let total = 0;
  let aces = 0;
  for (const c of hand) {
    if (c.rank === "A") {
      aces++;
      total += 11;
    } else if (["J", "Q", "K"].includes(c.rank)) total += 10;
    else total += Number(c.rank);
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return total;
}

export const isBlackjack = (hand: Card[]) => hand.length === 2 && handValue(hand) === 21;
export const showHand = (hand: Card[]) => hand.map((c) => `\`${c.rank}${c.suit}\``).join(" ");

/** Le croupier tire jusqu'a 17. */
export function dealerPlay(dealer: Card[], deck: Card[]): Card[] {
  const hand = [...dealer];
  while (handValue(hand) < 17 && deck.length) hand.push(deck.pop()!);
  return hand;
}

export type BlackjackOutcome = "blackjack" | "win" | "push" | "lose";

export function blackjackOutcome(player: Card[], dealer: Card[]): BlackjackOutcome {
  const p = handValue(player);
  const d = handValue(dealer);
  if (p > 21) return "lose";
  if (isBlackjack(player) && !isBlackjack(dealer)) return "blackjack";
  if (d > 21 || p > d) return "win";
  if (p === d) return "push";
  return "lose";
}

/** Gain net (mise deja retiree) : blackjack 3:2, victoire 1:1, egalite rendue. */
export function blackjackPayout(outcome: BlackjackOutcome, bet: number): number {
  if (outcome === "blackjack") return bet + Math.floor(bet * 1.5);
  if (outcome === "win") return bet * 2;
  if (outcome === "push") return bet;
  return 0;
}

// ---- Machine a sous ----

export const SLOT_SYMBOLS = ["🌙", "⭐", "🍒", "🔔", "💎", "7️⃣"];
const SLOT_MULTIPLIER: Record<string, number> = { "🌙": 3, "⭐": 4, "🍒": 5, "🔔": 8, "💎": 15, "7️⃣": 25 };

export function spin(): string[] {
  return [0, 1, 2].map(() => SLOT_SYMBOLS[crypto.randomInt(SLOT_SYMBOLS.length)]);
}

/** Multiplicateur de la mise : 3 identiques = table, 2 identiques = x1.5 (arrondi bas), sinon 0. */
export function slotMultiplier(reels: string[]): number {
  const [a, b, c] = reels;
  if (a === b && b === c) return SLOT_MULTIPLIER[a] ?? 2;
  if (a === b || b === c || a === c) return 1.5;
  return 0;
}

// ---- Pierre-feuille-ciseaux ----

export type Rps = "pierre" | "feuille" | "ciseaux";
export const RPS: Rps[] = ["pierre", "feuille", "ciseaux"];
export function rpsResult(player: Rps, bot: Rps): "win" | "lose" | "draw" {
  if (player === bot) return "draw";
  const beats: Record<Rps, Rps> = { pierre: "ciseaux", feuille: "pierre", ciseaux: "feuille" };
  return beats[player] === bot ? "win" : "lose";
}
