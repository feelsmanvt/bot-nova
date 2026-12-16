/**
 * Apparence personnalisable de tous les embeds envoyes par Nocturne sur un serveur.
 *
 * - Style global : couleurs par defaut (accent, succes, erreur), pied de page, auteur, horodatage.
 * - Par commande : couleur, titre, description, pied, auteur, miniature, image. S'applique a la reponse
 *   de la commande, a ses suites (followUp, editReply) et aux boutons du message qu'elle a cree.
 *
 * Une seule accroche : MessagePayload.resolveBody, par ou passe tout message envoye par discord.js
 * (salon, interaction, webhook d'interaction). Les modules n'ont rien a changer.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { MessagePayload, type APIEmbed, type Interaction, type User } from "discord.js";
import { getGuildConfig, type EmbedOverride, type EmbedsConfig } from "../core/guildConfig";
import { logger } from "../core/logger";
import { COLORS } from "./embeds";

export interface StyleContext {
  guildId: string;
  /** Commande a l'origine du message (personnalisation par commande), si connue. */
  command?: string;
  user?: { id: string; username: string; avatarUrl: string };
  server?: { name: string; iconUrl: string | null };
}

export const EMPTY_OVERRIDE: EmbedOverride = {
  enabled: false,
  color: null,
  title: "",
  description: "",
  footer: "",
  footerIcon: "",
  author: "",
  authorIcon: "",
  thumbnail: "",
  image: "",
  timestamp: false,
};

const LIMITS = { title: 256, description: 4096, footer: 2048, author: 256 } as const;

/** Remplace les variables d'un modele. `{title}` et `{description}` reprennent le texte d'origine. */
export function fillTemplate(template: string, original: { title?: string; description?: string }, ctx: StyleContext): string {
  return template
    .replace(/\{title\}/g, original.title ?? "")
    .replace(/\{description\}/g, original.description ?? "")
    .replace(/\{user\}/g, ctx.user ? `<@${ctx.user.id}>` : "")
    .replace(/\{user\.name\}/g, ctx.user?.username ?? "")
    .replace(/\{user\.avatar\}/g, ctx.user?.avatarUrl ?? "")
    .replace(/\{server\}/g, ctx.server?.name ?? "")
    .replace(/\{server\.icon\}/g, ctx.server?.iconUrl ?? "")
    .replace(/\{command\}/g, ctx.command ? `+${ctx.command}` : "");
}

/** Une URL d'image n'est gardee que si elle est en https (apres remplacement des variables). */
function imageUrl(template: string, ctx: StyleContext): string | null {
  const url = fillTemplate(template, {}, ctx).trim();
  return /^https:\/\/\S+$/.test(url) ? url : null;
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Applique le style global puis la personnalisation de la commande a un embed (copie, l'original est intact). */
export function styleEmbed(source: APIEmbed, cfg: EmbedsConfig, ctx: StyleContext): APIEmbed {
  const embed: APIEmbed = structuredClone(source);
  const g = cfg.global;

  // Couleurs : seules les couleurs par defaut de Nocturne sont remplacees (les couleurs de statut restent).
  if (g.accent !== null && (embed.color === undefined || embed.color === COLORS.accent)) embed.color = g.accent;
  else if (g.success !== null && embed.color === COLORS.success) embed.color = g.success;
  else if (g.error !== null && embed.color === COLORS.danger) embed.color = g.error;
  if (g.footer && !embed.footer) embed.footer = { text: cut(fillTemplate(g.footer, {}, ctx), LIMITS.footer), icon_url: imageUrl(g.footerIcon, ctx) ?? undefined };
  if (g.author && !embed.author) embed.author = { name: cut(fillTemplate(g.author, {}, ctx), LIMITS.author), icon_url: imageUrl(g.authorIcon, ctx) ?? undefined };
  if (g.timestamp && !embed.timestamp) embed.timestamp = new Date().toISOString();

  const o = ctx.command ? cfg.commands[ctx.command] : undefined;
  if (!o?.enabled) return embed;
  const original = { title: source.title, description: source.description };
  if (o.color !== null) embed.color = o.color;
  if (o.title) embed.title = cut(fillTemplate(o.title, original, ctx), LIMITS.title) || embed.title;
  if (o.description) embed.description = cut(fillTemplate(o.description, original, ctx), LIMITS.description) || embed.description;
  if (o.footer) embed.footer = { text: cut(fillTemplate(o.footer, original, ctx), LIMITS.footer), icon_url: imageUrl(o.footerIcon, ctx) ?? undefined };
  if (o.author) embed.author = { name: cut(fillTemplate(o.author, original, ctx), LIMITS.author), icon_url: imageUrl(o.authorIcon, ctx) ?? undefined };
  const thumb = o.thumbnail ? imageUrl(o.thumbnail, ctx) : null;
  if (thumb) embed.thumbnail = { url: thumb };
  const image = o.image ? imageUrl(o.image, ctx) : null;
  if (image) embed.image = { url: image };
  if (o.timestamp) embed.timestamp = embed.timestamp ?? new Date().toISOString();
  return embed;
}

// ---- Accroche discord.js ----

/** Commande a prefixe en cours : ses messages passent par le salon, pas par une interaction. */
const prefixRun = new AsyncLocalStorage<{ command: string; user: User }>();


/** Interactions recentes, retrouvees par jeton : followUp et editReply passent par un webhook sans serveur. */
const byToken = new Map<string, { ctx: StyleContext; expires: number }>();
const TOKEN_TTL = 15 * 60 * 1000;

function contextOfInteraction(interaction: Interaction): StyleContext | null {
  if (!interaction.inGuild()) return null;
  const command = interaction.isChatInputCommand()
    ? interaction.commandName
    : interaction.isMessageComponent()
      ? // Bouton ou menu d'un message cree par une commande : on garde le style de cette commande.
        (interaction.message.interactionMetadata && "commandName" in interaction.message.interactionMetadata
          ? String((interaction.message.interactionMetadata as { commandName?: string }).commandName ?? "")
          : (interaction.message.interaction?.commandName ?? "")
        ).split(" ")[0] || undefined
      : undefined;
  return {
    guildId: interaction.guildId,
    command,
    user: { id: interaction.user.id, username: interaction.user.username, avatarUrl: interaction.user.displayAvatarURL({ size: 256 }) },
    server: interaction.guild ? { name: interaction.guild.name, iconUrl: interaction.guild.iconURL({ size: 256 }) } : undefined,
  };
}

/** Execute une commande a prefixe : ses reponses recoivent le style de cette commande. */
export function runWithStyle<T>(run: { command: string; user: User }, fn: () => T): T {
  return prefixRun.run(run, fn);
}

/** A appeler a chaque interaction recue (avant de la traiter). */
export function trackInteraction(interaction: Interaction): void {
  const ctx = contextOfInteraction(interaction);
  if (!ctx) return;
  const now = Date.now();
  byToken.set(interaction.token, { ctx, expires: now + TOKEN_TTL });
  if (byToken.size > 500) for (const [k, v] of byToken) if (v.expires < now) byToken.delete(k);
}

function contextOfTarget(target: unknown): StyleContext | null {
  const t = target as { token?: string; guildId?: string | null; guild?: { id: string; name: string; iconURL(o?: object): string | null } | null; isRepliable?: () => boolean };
  if (t?.token) {
    const tracked = byToken.get(t.token);
    if (tracked) return tracked.ctx;
  }
  if (typeof t?.isRepliable === "function") return contextOfInteraction(target as Interaction);
  const guild = t?.guild ?? null;
  const guildId = t?.guildId ?? guild?.id ?? null;
  if (!guildId) return null;
  const server = guild ? { name: guild.name, iconUrl: guild.iconURL({ size: 256 }) } : undefined;
  const run = prefixRun.getStore();
  if (run) return { guildId, server, command: run.command, user: { id: run.user.id, username: run.user.username, avatarUrl: run.user.displayAvatarURL({ size: 256 }) } };
  return { guildId, server };
}

let installed = false;

/** Installe l'accroche une seule fois au demarrage du bot. */
export function installEmbedStyle(): void {
  if (installed) return;
  installed = true;
  const proto = MessagePayload.prototype as unknown as { resolveBody(this: MessagePayload): MessagePayload };
  const original = proto.resolveBody;
  proto.resolveBody = function (this: MessagePayload) {
    const already = Boolean(this.body);
    original.call(this);
    const body = this.body as { embeds?: APIEmbed[] } | null;
    if (already || !body?.embeds?.length) return this;
    try {
      const ctx = contextOfTarget(this.target);
      if (ctx) {
        const cfg = getGuildConfig(ctx.guildId).embeds;
        body.embeds = body.embeds.map((e) => styleEmbed(e, cfg, ctx));
      }
    } catch (err) {
      logger.warn("Style des embeds ignoré :", (err as Error).message);
    }
    return this;
  };
}
