/** Validation du formulaire de la page « Embeds » du dashboard. */
import type { EmbedOverride, EmbedsConfig } from "../core/guildConfig";

type Body = Record<string, unknown>;

const obj = (v: unknown): Body => (v && typeof v === "object" ? (v as Body) : {});
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const checked = (v: unknown) => v === "on" || v === "1" || v === "true";

/** Couleur active seulement si sa case est cochee ; sinon null (= couleur d'origine). */
function color(enabled: unknown, value: unknown): number | null {
  if (!checked(enabled)) return null;
  const hex = String(value ?? "").replace("#", "");
  return /^[0-9a-f]{6}$/i.test(hex) ? Number.parseInt(hex, 16) : null;
}

/** URL d'image : https ou variable ({user.avatar}, {server.icon}). Autre chose est ignore. */
function image(v: unknown): string {
  const s = text(v, 500);
  return /^https:\/\/\S+$/.test(s) || /^\{(user\.avatar|server\.icon)\}$/.test(s) ? s : "";
}

function override(raw: Body): EmbedOverride {
  return {
    enabled: checked(raw.enabled),
    color: color(raw.colorOn, raw.color),
    title: text(raw.title, 256),
    description: text(raw.description, 4000),
    footer: text(raw.footer, 2048),
    footerIcon: image(raw.footerIcon),
    author: text(raw.author, 256),
    authorIcon: image(raw.authorIcon),
    thumbnail: image(raw.thumbnail),
    image: image(raw.image),
    timestamp: checked(raw.timestamp),
  };
}

/** Une personnalisation vide et desactivee n'est pas stockee. */
function isBlank(o: EmbedOverride): boolean {
  return !o.enabled && o.color === null && !o.timestamp && !o.title && !o.description && !o.footer && !o.footerIcon && !o.author && !o.authorIcon && !o.thumbnail && !o.image;
}

export function parseEmbedsForm(body: Body, commandNames: string[]): EmbedsConfig {
  const g = obj(body.global);
  const raw = obj(body.commands);
  const commands: Record<string, EmbedOverride> = {};
  for (const name of commandNames) {
    const o = override(obj(raw[name]));
    if (!isBlank(o)) commands[name] = o;
  }
  return {
    global: {
      accent: color(g.accentOn, g.accent),
      success: color(g.successOn, g.success),
      error: color(g.errorOn, g.error),
      footer: text(g.footer, 2048),
      footerIcon: image(g.footerIcon),
      author: text(g.author, 256),
      authorIcon: image(g.authorIcon),
      timestamp: checked(g.timestamp),
    },
    commands,
  };
}
