import type { Guild } from "discord.js";
import crypto from "node:crypto";
import { formatDuration, parseDuration } from "../core/duration";
import { filterMode } from "../core/filters";

/**
 * Description declarative des reglages d'un module : le dashboard genere le formulaire
 * et valide les valeurs recues a partir de ce schema.
 */
export type Field =
  | { key: string; type: "bool"; label: string; hint?: string }
  | { key: string; type: "number"; label: string; min: number; max: number; hint?: string }
  | { key: string; type: "text" | "textarea"; label: string; max?: number; hint?: string; placeholder?: string }
  | { key: string; type: "duration"; label: string; hint?: string }
  | { key: string; type: "select"; label: string; options: [string, string][]; hint?: string }
  | { key: string; type: "channel" | "category" | "voice" | "role"; label: string; hint?: string }
  /**
   * `modeKey` : reglage voisin "include" | "exclude" (bouton avec / sans du selecteur).
   * Le libelle peut contenir {mode}, remplace par « avec / sans ».
   */
  | { key: string; type: "channels" | "roles"; label: string; hint?: string; modeKey?: string; modeDefault?: "include" | "exclude" }
  | { key: string; type: "strings"; label: string; hint?: string; max?: number }
  | { key: string; type: "color"; label: string; hint?: string }
  | { key: string; type: "id" }
  | { key: string; type: "list"; label: string; fields: Field[]; max: number; hint?: string; blank?: number }
  | { key: string; type: "group"; label: string; fields: Field[]; hint?: string };

export interface ModuleSettings {
  title: string;
  description: string;
  fields: Field[];
  /** Derniere retouche des valeurs du formulaire avant l'enregistrement. */
  beforeSave?: (values: Record<string, unknown>, guild: Guild) => Record<string, unknown>;
}

export interface GuildOptions {
  channels: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  voices: { id: string; name: string }[];
  roles: { id: string; name: string; editable?: boolean }[];
}

type Body = Record<string, unknown>;
const SNOWFLAKE = /^\d{17,20}$/;

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return Object.values(value);
  return value === undefined || value === null || value === "" ? [] : [value];
}

function validIds(options: GuildOptions, type: string): Set<string> {
  const list = type.startsWith("role") ? options.roles : type === "category" ? options.categories : type === "voice" ? options.voices : options.channels;
  return new Set(list.map((o) => o.id));
}

/** Valide une valeur de formulaire selon son champ. `current` sert de repli pour les nombres invalides. */
export function parseField(field: Field, raw: unknown, options: GuildOptions, current: unknown): unknown {
  switch (field.type) {
    case "bool":
      return raw === "on" || raw === "1" || raw === "true";
    case "number": {
      const n = Number.parseFloat(String(raw ?? ""));
      if (!Number.isFinite(n)) return typeof current === "number" ? current : field.min;
      return Math.min(field.max, Math.max(field.min, n));
    }
    case "text":
    case "textarea":
      return String(raw ?? "").slice(0, field.max ?? (field.type === "text" ? 200 : 2000));
    case "duration":
      return parseDuration(String(raw ?? "")) ?? 0;
    case "select": {
      const value = String(raw ?? "");
      return field.options.some(([v]) => v === value) ? value : field.options[0][0];
    }
    case "channel":
    case "category":
    case "voice":
    case "role": {
      const id = String(raw ?? "");
      return SNOWFLAKE.test(id) && validIds(options, field.type).has(id) ? id : null;
    }
    case "channels":
    case "roles": {
      const valid = validIds(options, field.type);
      return [...new Set(asArray(raw).map(String).filter((id) => SNOWFLAKE.test(id) && valid.has(id)))];
    }
    case "strings": {
      const list = String(raw ?? "")
        .split(/\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      return [...new Set(list)].slice(0, field.max ?? 200);
    }
    case "color": {
      const hex = String(raw ?? "").replace("#", "");
      return /^[0-9a-f]{6}$/i.test(hex) ? Number.parseInt(hex, 16) : typeof current === "number" ? current : 0xc8ccd4;
    }
    case "id": {
      const id = String(raw ?? "");
      return /^[a-z0-9]{6,12}$/.test(id) ? id : crypto.randomBytes(4).toString("hex");
    }
    case "group":
      return parseFields(field.fields, (raw && typeof raw === "object" ? raw : {}) as Body, options, (current ?? {}) as Body);
    case "list": {
      const currentItems = Array.isArray(current) ? current : [];
      const firstVisible = field.fields.find((f) => f.type !== "id" && f.type !== "bool");
      return asArray(raw)
        .map((item, i) => {
          const b = (item && typeof item === "object" ? item : {}) as Body;
          // Une ligne dont le premier champ visible est vide est consideree supprimee.
          if (firstVisible && String(b[firstVisible.key] ?? "").trim() === "" && firstVisible.type !== "number") return null;
          return parseFields(field.fields, b, options, (currentItems[i] ?? {}) as Body);
        })
        .filter((x): x is Body => x !== null)
        .slice(0, field.max);
    }
  }
}

export function parseFields(fields: Field[], body: Body, options: GuildOptions, current: Body = {}): Body {
  const result: Body = {};
  for (const field of fields) {
    result[field.key] = parseField(field, body[field.key], options, current[field.key]);
    if ((field.type === "channels" || field.type === "roles") && field.modeKey) result[field.modeKey] = filterMode(body[field.modeKey], field.modeDefault ?? "exclude");
  }
  return result;
}

/** Valeur affichee dans le formulaire. */
export function displayValue(field: Field, value: unknown): string {
  if (field.type === "duration") return typeof value === "number" && value > 0 ? formatDuration(value).replace(/\s/g, "") : "";
  if (field.type === "color") return `#${(typeof value === "number" ? value : 0xc8ccd4).toString(16).padStart(6, "0")}`;
  if (field.type === "strings") return Array.isArray(value) ? value.join("\n") : "";
  return value === null || value === undefined ? "" : String(value);
}
