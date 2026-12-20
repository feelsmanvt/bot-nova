import type { ShopItem } from "../modules/economy";
import { parseDuration } from "../core/duration";
import { FOODS } from "../modules/economy/catalog";

type ShopItemKind = NonNullable<ShopItem["kind"]>;

const SHOP_ITEM_KINDS = new Set<ShopItemKind>(["item", "shield", "role", "vip"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function rowsFrom(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const record = asRecord(value);
  if (!record) return [];
  if ("id" in record || "name" in record) return [record];
  return Object.keys(record).sort((a, b) => Number(a) - Number(b)).map((key) => record[key]);
}

function positiveOrZeroInteger(value: unknown): number | null {
  const raw = String(value ?? "").trim();
  if (!/^\d+$/.test(raw)) return null;
  const number = Number(raw);
  return Number.isSafeInteger(number) ? number : null;
}

function parseItem(value: unknown, editableRoleIds: ReadonlySet<string>): ShopItem | string {
  const row = asRecord(value);
  if (!row) return "Un article de la boutique est invalide.";

  const id = String(row.id ?? "").trim();
  const name = String(row.name ?? "").trim();
  const description = String(row.description ?? "").trim();
  const price = positiveOrZeroInteger(row.price);
  const stockRaw = String(row.stock ?? "").trim();
  const stock = /^-?\d+$/.test(stockRaw) ? Number(stockRaw) : NaN;
  const kindRaw = String(row.kind ?? "item") as ShopItemKind;
  const roleId = String(row.roleId ?? "").trim() || null;
  const durationRaw = String(row.duration ?? "").trim();
  const durationMs = durationRaw === "0" ? 0 : durationRaw ? parseDuration(durationRaw) : null;
  const availableFromRaw = String(row.availableFrom ?? "").trim();
  const availableUntilRaw = String(row.availableUntil ?? "").trim();
  const availableFrom = availableFromRaw ? Date.parse(availableFromRaw) : null;
  const availableUntil = availableUntilRaw ? Date.parse(availableUntilRaw) : null;

  if (!/^[a-z0-9_-]{1,40}$/i.test(id)) return "Chaque article doit avoir un identifiant de 1 à 40 caractères (lettres, chiffres, _ ou -).";
  if (!name || name.length > 80) return "Le nom d’un article doit contenir entre 1 et 80 caractères.";
  if (description.length > 500) return `La description de « ${name} » dépasse 500 caractères.`;
  if (price === null) return `Le prix de « ${name} » doit être un entier positif ou nul.`;
  if (!Number.isSafeInteger(stock) || stock < -1 || stock > 100_000) return `Le stock de « ${name} » doit être compris entre -1 et 100 000.`;
  if (!SHOP_ITEM_KINDS.has(kindRaw)) return `Le type de « ${name} » est invalide.`;
  if (roleId && !editableRoleIds.has(roleId)) return `Le rôle de « ${name} » est absent ou ne peut pas être attribué par le bot.`;
  if ((kindRaw === "role" || kindRaw === "vip") && !roleId) return `Choisis un rôle pour l’article « ${name} ».`;
  if (kindRaw === "shield" && roleId) return `Retire le rôle de « ${name} » : un bouclier n’attribue pas de rôle.`;
  if (durationRaw && (durationMs === null || !Number.isSafeInteger(durationMs) || durationMs > 10 * 365 * 24 * 60 * 60 * 1000)) return `La durée de « ${name} » doit être une durée valide de 10 ans maximum.`;
  if ((availableFromRaw && !Number.isFinite(availableFrom)) || (availableUntilRaw && !Number.isFinite(availableUntil))) return `La période de disponibilité de « ${name} » est invalide.`;
  if (availableFrom !== null && availableUntil !== null && availableFrom >= availableUntil) return `La fin de disponibilité de « ${name} » doit être postérieure au début.`;

  return {
    id,
    name,
    description,
    price,
    roleId,
    stock,
    kind: kindRaw,
    ...(durationMs === null ? {} : { durationMs }),
    ...(availableFrom === null ? {} : { availableFrom }),
    ...(availableUntil === null ? {} : { availableUntil }),
  };
}

export function parseShopItems(value: unknown, editableRoleIds: ReadonlySet<string>): { items: ShopItem[] | null; error: string | null } {
  const rows = rowsFrom(value);
  if (rows.length > 50) return { items: null, error: "La boutique ne peut pas contenir plus de 50 articles." };

  const items: ShopItem[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const row of rows) {
    const parsed = parseItem(row, editableRoleIds);
    if (typeof parsed === "string") return { items: null, error: parsed };
    const key = parsed.id.toLowerCase();
    if (ids.has(key)) return { items: null, error: `L’identifiant « ${parsed.id} » est utilisé plusieurs fois.` };
    const nameKey = parsed.name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
    if (names.has(nameKey)) return { items: null, error: `Le nom « ${parsed.name} » est utilisé plusieurs fois.` };
    if (FOODS.some((food) => food.name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase() === nameKey)) return { items: null, error: `Le nom « ${parsed.name} » est déjà utilisé par une nourriture.` };
    ids.add(key);
    names.add(nameKey);
    items.push(parsed);
  }
  return { items, error: null };
}
