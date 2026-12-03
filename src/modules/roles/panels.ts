/**
 * Panneaux de roles configures depuis le dashboard : boutons, menu deroulant ou reactions.
 * Chaque panneau est enregistre dans la config du module « roles » et peut etre publie,
 * puis mis a jour (le message deja envoye est edite, pas duplique).
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type APIMessageComponentEmoji,
  type Guild,
  type GuildTextBasedChannel,
} from "discord.js";
import crypto from "node:crypto";
import { db } from "../../db";

export type PanelType = "buttons" | "select" | "reactions";
export type ButtonColor = "secondary" | "primary" | "success" | "danger";

export interface PanelItem {
  roleId: string;
  /** Texte du bouton ou de l'option (vide = nom du role). */
  label: string;
  /** Emoji : caractere unicode ou emoji du serveur « nom:id » / « a:nom:id ». Vide = aucun. */
  emoji: string;
  /** Description sous l'option du menu deroulant. */
  description: string;
  style: ButtonColor;
}

export interface RolePanel {
  id: string;
  name: string;
  type: PanelType;
  channelId: string | null;
  messageId: string | null;
  title: string;
  description: string;
  color: number | null;
  image: string;
  thumbnail: string;
  /** Menu deroulant : nombre maximum de roles choisis. */
  maxValues: number;
  items: PanelItem[];
}

export const PANEL_LIMITS = { buttons: 25, select: 25, reactions: 20 } as const;
const STYLES: Record<ButtonColor, ButtonStyle> = {
  secondary: ButtonStyle.Secondary,
  primary: ButtonStyle.Primary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
};

// ---- Emojis ----

/** Normalise une saisie d'emoji : « <:nom:123> », « <a:nom:123> », « nom:123 » ou un emoji unicode. */
export function normalizeEmoji(input: string, guildEmojiIds: Set<string>): string {
  const s = String(input ?? "").trim();
  if (!s) return "";
  const custom = s.match(/^<?(a)?:?(\w{2,32}):(\d{17,20})>?$/);
  if (custom) return guildEmojiIds.has(custom[3]) ? `${custom[1] ? "a:" : ""}${custom[2]}:${custom[3]}` : "";
  // Unicode : quelques caracteres au plus, sans lettres ni chiffres ASCII (evite le texte libre).
  return /^[^\w\s<>]{1,8}$/u.test(s) ? s : "";
}

/** Emoji au format composant Discord (bouton, option de menu). */
export function componentEmoji(emoji: string): APIMessageComponentEmoji | undefined {
  if (!emoji) return undefined;
  const custom = emoji.match(/^(a:)?(\w+):(\d+)$/);
  if (custom) return { id: custom[3], name: custom[2], animated: !!custom[1] };
  return { name: emoji };
}

/** Emoji pour message.react() et cle stockee dans reaction_roles (ID pour un emoji perso). */
export function reactionEmoji(emoji: string): { react: string; key: string } {
  const custom = emoji.match(/^(a:)?(\w+):(\d+)$/);
  if (custom) return { react: `<${custom[1] ? "a" : ""}:${custom[2]}:${custom[3]}>`, key: custom[3] };
  return { react: emoji, key: emoji };
}

// ---- Validation du formulaire ----

type Body = Record<string, unknown>;
const obj = (v: unknown): Body => (v && typeof v === "object" ? (v as Body) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const httpsUrl = (v: unknown) => {
  const s = text(v, 500);
  return /^https:\/\/\S+$/.test(s) ? s : "";
};

export interface PanelOptions {
  roles: Set<string>;
  channels: Set<string>;
  emojis: Set<string>;
}

/** Valide un panneau envoye par le formulaire. `current` garde l'ID et le message deja publie. */
export function parsePanel(body: Body, opts: PanelOptions, current?: RolePanel): RolePanel {
  const type: PanelType = body.type === "select" || body.type === "reactions" ? body.type : "buttons";
  const seen = new Set<string>();
  const items: PanelItem[] = [];
  for (const raw of list(body.items)) {
    const it = obj(raw);
    const roleId = String(it.roleId ?? "");
    if (!opts.roles.has(roleId) || seen.has(roleId)) continue;
    seen.add(roleId);
    const style = ["primary", "success", "danger"].includes(String(it.style)) ? (String(it.style) as ButtonColor) : "secondary";
    items.push({ roleId, label: text(it.label, 80), emoji: normalizeEmoji(String(it.emoji ?? ""), opts.emojis), description: text(it.description, 100), style });
  }
  const limited = items.slice(0, PANEL_LIMITS[type]);
  // En mode reactions, chaque role a besoin d'un emoji distinct.
  const reactions = type === "reactions" ? limited.filter((it, i) => it.emoji && limited.findIndex((o) => o.emoji === it.emoji) === i) : limited;
  const hex = String(body.color ?? "").replace("#", "");
  const channelId = String(body.channelId ?? "");
  const maxValues = Math.round(Number(body.maxValues));
  return {
    id: current?.id ?? crypto.randomBytes(4).toString("hex"),
    name: text(body.name, 60) || "Panneau de rôles",
    type,
    channelId: opts.channels.has(channelId) ? channelId : null,
    messageId: current?.channelId === channelId ? (current?.messageId ?? null) : null,
    title: text(body.title, 256),
    description: text(body.description, 4000),
    color: body.colorOn === "on" && /^[0-9a-f]{6}$/i.test(hex) ? Number.parseInt(hex, 16) : null,
    image: httpsUrl(body.image),
    thumbnail: httpsUrl(body.thumbnail),
    maxValues: Number.isFinite(maxValues) ? Math.min(25, Math.max(1, maxValues)) : 25,
    items: reactions,
  };
}

// ---- Message du panneau ----

/** Nom d'affichage d'un element : texte choisi, sinon nom du role. */
export function itemLabel(item: PanelItem, roleName: (id: string) => string): string {
  return item.label || roleName(item.roleId);
}

export function panelMessage(panel: RolePanel, guild: Guild) {
  const roleName = (id: string) => guild.roles.cache.get(id)?.name ?? "rôle supprimé";
  const embed = new EmbedBuilder().setColor(panel.color ?? 0xc8ccd4);
  const lines = panel.items.map((it) => `${it.emoji ? `${reactionEmoji(it.emoji).react} ` : ""}<@&${it.roleId}>${it.description ? ` — ${it.description}` : ""}`);
  embed.setTitle(panel.title || "🌙 Rôles");
  embed.setDescription(panel.description || lines.join("\n") || "​");
  if (panel.image) embed.setImage(panel.image);
  if (panel.thumbnail) embed.setThumbnail(panel.thumbnail);

  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  if (panel.type === "buttons") {
    for (let i = 0; i < panel.items.length; i += 5) {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          panel.items.slice(i, i + 5).map((it) => {
            const b = new ButtonBuilder().setCustomId(`rr:toggle:${it.roleId}`).setStyle(STYLES[it.style]);
            const emoji = componentEmoji(it.emoji);
            if (emoji) b.setEmoji(emoji);
            // Un emoji seul suffit si le texte est volontairement vide et qu'un emoji est choisi.
            if (it.label || !emoji) b.setLabel(itemLabel(it, roleName).slice(0, 80));
            return b;
          }),
        ),
      );
    }
  } else if (panel.type === "select" && panel.items.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId("rr:select")
      .setPlaceholder("Choisis tes rôles")
      .setMinValues(0)
      .setMaxValues(Math.min(panel.maxValues, panel.items.length))
      .addOptions(
        panel.items.map((it) => ({
          label: itemLabel(it, roleName).slice(0, 100),
          value: it.roleId,
          description: it.description || undefined,
          emoji: componentEmoji(it.emoji),
        })),
      );
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  }
  return { embeds: [embed], components: rows };
}

/**
 * Publie le panneau, ou met a jour le message deja publie. En mode reactions, ajoute les reactions
 * et remplace les reaction-roles de ce message. Retourne l'ID du message.
 */
export async function publishPanel(panel: RolePanel, guild: Guild): Promise<string> {
  const channel = panel.channelId ? guild.channels.cache.get(panel.channelId) : null;
  if (!channel || !channel.isTextBased()) throw new Error("Salon introuvable : choisis un salon pour ce panneau.");
  const text = channel as GuildTextBasedChannel;
  const payload = panelMessage(panel, guild);
  const existing = panel.messageId ? await text.messages.fetch(panel.messageId).catch(() => null) : null;
  const message = existing ? await existing.edit(payload) : await text.send(payload);

  const database = db();
  database.prepare("DELETE FROM reaction_roles WHERE message_id = ?").run(message.id);
  if (panel.type === "reactions") {
    await message.reactions.removeAll().catch(() => null);
    const insert = database.prepare("INSERT OR REPLACE INTO reaction_roles (guild_id, message_id, emoji, role_id) VALUES (?, ?, ?, ?)");
    for (const it of panel.items) {
      const e = reactionEmoji(it.emoji);
      insert.run(guild.id, message.id, e.key, it.roleId);
      await message.react(e.react).catch(() => null);
    }
  } else if (existing) {
    // Passage de reactions a boutons/menu : on retire les anciennes reactions.
    await message.reactions.removeAll().catch(() => null);
  }
  return message.id;
}
