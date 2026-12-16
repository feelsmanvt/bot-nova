import { AttachmentBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type GuildMember, type PartialGuildMember } from "discord.js";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { renderWelcomeCard } from "../../core/images";
import { logger } from "../../core/logger";
import { memberVars, renderTemplate } from "../../core/template";
import { registerStrings } from "../../i18n";
import { embed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";

export interface WelcomeConfig {
  join: { channelId: string | null; message: string; useEmbed: boolean; card: boolean; cardTitle: string; cardSubtitle: string; background: string; color: number; dm: string };
  leave: { channelId: string | null; message: string; useEmbed: boolean };
  /** Second message court, dans un autre salon (ex : le salon general). Sans salon : rien n'est envoye. */
  simple: { channelId: string | null; message: string };
}

registerModuleDefaults(
  "welcome",
  {
    join: {
      channelId: null,
      message: "🌙 Bienvenue {user} sur **{server}** ! Nous sommes maintenant {count}.",
      useEmbed: false,
      card: true,
      cardTitle: "Bienvenue",
      cardSubtitle: "Membre n°{count}",
      background: "",
      color: 0xc8ccd4,
      dm: "",
    },
    leave: { channelId: null, message: "**{user.name}** a quitté {server}. Nous sommes {count}.", useEmbed: false },
    simple: { channelId: null, message: "Bienvenue {user} !" },
  } satisfies WelcomeConfig,
  false,
);

registerStrings({
  fr: { "module.welcome": "Bienvenue", "welcome.test.sent": "Messages de test envoyés (arrivée et départ)." },
  en: { "module.welcome": "Welcome", "welcome.test.sent": "Test messages sent (join and leave)." },
  es: { "module.welcome": "Bienvenida", "welcome.test.sent": "Mensajes de prueba enviados (llegada y salida)." },
});

async function sendJoin(member: GuildMember): Promise<void> {
  const cfg = moduleConfig<WelcomeConfig>(member.guild.id, "welcome").join;
  const vars = memberVars(member);
  const channel = cfg.channelId ? member.guild.channels.cache.get(cfg.channelId) : null;
  if (channel?.isTextBased()) {
    const text = renderTemplate(cfg.message, vars);
    const files: AttachmentBuilder[] = [];
    if (cfg.card) {
      try {
        const png = await renderWelcomeCard({
          avatarUrl: member.displayAvatarURL({ extension: "png", size: 256 }),
          title: renderTemplate(cfg.cardTitle, vars),
          username: member.displayName,
          subtitle: renderTemplate(cfg.cardSubtitle, vars),
          backgroundUrl: cfg.background || null,
          accent: cfg.color,
        });
        files.push(new AttachmentBuilder(png, { name: "bienvenue.png" }));
      } catch (err) {
        logger.warn("Carte de bienvenue impossible :", (err as Error).message);
      }
    }
    if (cfg.useEmbed) {
      const e = embed(cfg.color).setDescription(text || null);
      if (files.length) e.setImage("attachment://bienvenue.png");
      await channel.send({ content: `<@${member.id}>`, embeds: [e], files, allowedMentions: { users: [member.id] } }).catch(() => null);
    } else {
      await channel.send({ content: text || undefined, files, allowedMentions: { users: [member.id] } }).catch(() => null);
    }
  }
  if (cfg.dm) await member.send(renderTemplate(cfg.dm, vars)).catch(() => null);
}

/** Message simple : « Bienvenue @membre ! » dans le salon choisi. */
export async function sendSimple(member: GuildMember): Promise<void> {
  const cfg = moduleConfig<WelcomeConfig>(member.guild.id, "welcome").simple;
  const channel = cfg?.channelId ? member.guild.channels.cache.get(cfg.channelId) : null;
  const text = renderTemplate(cfg?.message || "Bienvenue {user} !", memberVars(member)).trim();
  if (!channel?.isTextBased() || !text) return;
  await channel.send({ content: text, allowedMentions: { users: [member.id] } }).catch(() => null);
}

async function sendLeave(member: GuildMember | PartialGuildMember): Promise<void> {
  const cfg = moduleConfig<WelcomeConfig>(member.guild.id, "welcome").leave;
  const channel = cfg.channelId ? member.guild.channels.cache.get(cfg.channelId) : null;
  if (!channel?.isTextBased() || !cfg.message) return;
  const vars = memberVars({ id: member.id, user: member.user, displayName: member.displayName ?? member.user.username, guild: member.guild });
  const text = renderTemplate(cfg.message, vars);
  const payload = cfg.useEmbed ? { embeds: [embed().setDescription(text).setThumbnail(member.user.displayAvatarURL())] } : { content: text };
  await channel.send({ ...payload, allowedMentions: { parse: [] } }).catch(() => null);
}

const test: Command = {
  module: "welcome",
  data: new SlashCommandBuilder().setName("bienvenue-test").setDescription("Tester les messages d'arrivée et de départ sur toi").setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction, ctx) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await sendJoin(interaction.member);
    await sendSimple(interaction.member);
    await sendLeave(interaction.member);
    await interaction.editReply({ embeds: [successEmbed(ctx.t("welcome.test.sent"))] });
  },
};

const VARS_HINT = "Variables : {user} {user.name} {user.id} {server} {count} {random:a|b}";

export const welcomeModule: BotModule = {
  id: "welcome",
  name: "Bienvenue",
  description: "Messages d'arrivée et de départ, carte image personnalisée, MP de bienvenue.",
  toggleable: true,
  commands: [test],
  settings: {
    title: "Bienvenue & départ",
    description: "Teste le rendu avec <code>+bienvenue-test</code>.",
    fields: [
      {
        key: "join",
        type: "group",
        label: "Arrivée",
        fields: [
          { key: "channelId", type: "channel", label: "Salon" },
          { key: "message", type: "textarea", label: "Message", hint: VARS_HINT },
          { key: "useEmbed", type: "bool", label: "Afficher dans un embed" },
          { key: "card", type: "bool", label: "Joindre une carte image (avatar, pseudo, compteur)" },
          { key: "cardTitle", type: "text", label: "Titre de la carte" },
          { key: "cardSubtitle", type: "text", label: "Sous-titre de la carte" },
          { key: "background", type: "text", label: "Image de fond (URL, optionnel)", placeholder: "https://…" },
          { key: "color", type: "color", label: "Couleur d'accent" },
          { key: "dm", type: "textarea", label: "Message privé envoyé au nouveau membre (vide = aucun)" },
        ],
      },
      {
        key: "simple",
        type: "group",
        label: "Message simple (en plus)",
        fields: [
          { key: "channelId", type: "channel", label: "Salon", hint: "Ex : le salon général. Vide = pas de message simple." },
          { key: "message", type: "textarea", label: "Message", placeholder: "Bienvenue {user} !", hint: VARS_HINT },
        ],
      },
      {
        key: "leave",
        type: "group",
        label: "Départ",
        fields: [
          { key: "channelId", type: "channel", label: "Salon" },
          { key: "message", type: "textarea", label: "Message", hint: VARS_HINT },
          { key: "useEmbed", type: "bool", label: "Afficher dans un embed" },
        ],
      },
    ],
  },
  events: [
    defineEvent({
      event: "guildMemberAdd",
      run: (_c, member) => (isModuleEnabled(member.guild.id, "welcome") ? Promise.all([sendJoin(member), sendSimple(member)]) : undefined),
    }),
    defineEvent({
      event: "guildMemberRemove",
      run: (_c, member) => (isModuleEnabled(member.guild.id, "welcome") ? sendLeave(member) : undefined),
    }),
  ],
};
