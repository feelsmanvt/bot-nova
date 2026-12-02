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
  target: CardTarget;
  color: number;
  /** Ligne principale, ex : "⏱️ **Timeout** <t:..:R> (`1m`) :" */
  headline: string;
  /** Texte affiche dans le bloc encadre (raison, contenu du message...). */
  block: string;
  /** Petites lignes de bas de carte (statut du MP, dossier, moderateur...). */
  footer: string[];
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
  const header = new SectionBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## <@${input.target.id}> (${input.target.username})`),
      new TextDisplayBuilder().setContent(`🆔 \`${input.target.id}\``),
    )
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(input.target.avatarUrl));
  const container = new ContainerBuilder()
    .setAccentColor(input.color)
    .addSectionComponents(header)
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${input.headline}\n${codeBlock(input.block)}`));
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
