import { EmbedBuilder } from "discord.js";

/** Palette Nocturne : argent lunaire sur fond nuit, inspiree de la photo de profil du bot. */
export const COLORS = {
  accent: 0xc8ccd4,
  night: 0x16171a,
  success: 0x4aa66f,
  warning: 0xd4a017,
  danger: 0xd9534f,
  info: 0x7d8796,
} as const;

export function embed(color: number = COLORS.accent): EmbedBuilder {
  return new EmbedBuilder().setColor(color);
}

export function successEmbed(description: string): EmbedBuilder {
  return embed(COLORS.success).setDescription(`✅ ${description}`);
}

export function errorEmbed(description: string): EmbedBuilder {
  return embed(COLORS.danger).setDescription(`❌ ${description}`);
}
