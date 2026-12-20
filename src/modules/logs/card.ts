import {
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from "discord.js";
import { formatDuration } from "../../core/duration";

/** Membre vise par une carte de log : sa photo de profil sert de vignette. */
export interface CardTarget {
  id: string;
  username: string;
  avatarUrl: string;
}

export interface CardInput {
  /** Membre concerne (sa PP sert de vignette). Absent : `title` + `thumbnailUrl` sont utilises. */
  target?: CardTarget | null;
  title?: string;
  thumbnailUrl?: string | null;
  color: number;
  /** Ligne principale, ex : "⏱️ **Timeout** <t:..:R> (`1m`) :" */
  headline: string;
  /** Texte affiche dans le bloc encadre (raison, contenu du message...). */
  block?: string | null;
  /** Blocs encadres supplementaires avec un titre (ex : Avant / Apres). */
  blocks?: { label: string; text: string; max?: number }[];
  /** Lignes libres (markdown) apres les blocs. */
  lines?: string[];
  /** Petites lignes de bas de carte (statut du MP, dossier, moderateur...). */
  footer: string[];
}

/** Cible de carte a partir d'un utilisateur Discord. */
export function targetOf(user: { id: string; username: string; displayAvatarURL(options?: { size?: number }): string }): CardTarget {
  return { id: user.id, username: user.username, avatarUrl: user.displayAvatarURL({ size: 256 }) };
}

/** Neutralise les ``` pour qu'un texte utilisateur ne casse pas le bloc de code. */
export function codeBlock(text: string, max = 900): string {
  const clean = (text || "—").replace(/```/g, "ʼʼʼ");
  return "```\n" + (clean.length > max ? `${clean.slice(0, max - 1)}…` : clean) + "\n```";
}

/**
 * Carte de log (Components V2) :
 *   @membre (pseudo)                [PP du membre]
 *   🆔 `id`
 *   ─────────────
 *   ligne principale
 *   ```bloc```
 *   -# pied de carte
 */
export function logCard(input: CardInput): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(input.color);
  const thumbnail = input.target?.avatarUrl ?? input.thumbnailUrl ?? null;
  const headerTexts = input.target
    ? [`## <@${input.target.id}> (${input.target.username})`, `🆔 \`${input.target.id}\``]
    : [`## ${input.title ?? "—"}`];
  if (thumbnail) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(...headerTexts.map((t) => new TextDisplayBuilder().setContent(t)))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail)),
    );
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(headerTexts.join("\n")));
  }
  const body = [input.headline];
  if (input.block !== undefined && input.block !== null) body.push(codeBlock(input.block));
  for (const b of input.blocks ?? []) body.push(`**${b.label}**\n${codeBlock(b.text, b.max ?? 700)}`);
  body.push(...(input.lines ?? []));
  container
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body.join("\n")));
  if (input.footer.length) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(input.footer.map((l) => `-# ${l}`).join("\n")));
  return container;
}

/** Ligne principale d'une sanction : type, expiration relative et duree. */
export function sanctionHeadline(emoji: string, label: string, durationMs: number | null, expiresAt: number | null): string {
  let line = `${emoji} **${label}**`;
  if (expiresAt) line += ` <t:${Math.floor(expiresAt / 1000)}:R>`;
  if (durationMs) line += ` (\`${formatDuration(durationMs).replace(/\s/g, "")}\`)`;
  return `${line} :`;
}
