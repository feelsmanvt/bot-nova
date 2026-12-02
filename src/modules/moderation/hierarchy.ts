export type HierarchyResult = "ok" | "self" | "owner" | "moderator" | "bot";

/** Forme minimale d'un membre, pour pouvoir tester la logique sans discord.js. */
export interface MemberLike {
  id: string;
  highestPosition: number;
}

/**
 * Verifie qu'un moderateur peut agir sur une cible : pas soi-meme, pas le proprietaire,
 * et la cible doit etre strictement sous le moderateur ET sous le bot.
 */
export function checkHierarchy(params: {
  moderator: MemberLike;
  target: MemberLike;
  bot: MemberLike;
  ownerId: string;
}): HierarchyResult {
  const { moderator, target, bot, ownerId } = params;
  if (target.id === moderator.id) return "self";
  if (target.id === ownerId) return "owner";
  if (moderator.id !== ownerId && target.highestPosition >= moderator.highestPosition) return "moderator";
  if (target.highestPosition >= bot.highestPosition) return "bot";
  return "ok";
}
