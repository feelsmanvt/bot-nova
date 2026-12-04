import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { config } from "../../config";
import { updateGuildConfig } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { startScheduler } from "../../core/scheduler";
import { pushActivity } from "../../core/activity";
import { LOCALE_NAMES, t } from "../../i18n";
import { embed, successEmbed } from "../../bot/embeds";
import { handleInteraction } from "../../bot/interactions";
import type { BotModule } from "../../bot/registry";
import { commands } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";
import { embedCommand, embedModal } from "./embedCommand";
import { newsButtons, newsCommand } from "./newsCommand";

const ping: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("ping").setDescription("Latence du bot"),
  async execute(interaction, ctx) {
    await interaction.reply({
      embeds: [embed().setDescription(ctx.t("core.ping", { ws: Math.round(interaction.client.ws.ping) }))],
      flags: MessageFlags.Ephemeral,
    });
  },
};

const aide: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("aide").setDescription("Liste des commandes de Nocturne"),
  async execute(interaction, ctx) {
    const byModule = new Map<string, string[]>();
    for (const cmd of commands.values()) {
      const list = byModule.get(cmd.module) ?? [];
      list.push(`\`/${cmd.data.name}\``);
      byModule.set(cmd.module, list);
    }
    const e = embed()
      .setTitle(ctx.t("core.help.title"))
      .setDescription(ctx.t("core.help.description", { url: config.web.panelUrl }))
      .setThumbnail(interaction.client.user.displayAvatarURL());
    for (const [mod, list] of byModule) e.addFields({ name: ctx.t(`module.${mod}`), value: list.join(" ") });
    await interaction.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
  },
};

const langue: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("langue")
    .setDescription("Langue du bot sur ce serveur")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((o) =>
      o
        .setName("langue")
        .setDescription("Langue")
        .setRequired(true)
        .addChoices(...Object.entries(LOCALE_NAMES).map(([value, name]) => ({ name, value }))),
    ),
  async execute(interaction) {
    const locale = interaction.options.getString("langue", true);
    updateGuildConfig(interaction.guildId, { locale });
    await interaction.reply({ embeds: [successEmbed(t(locale, "core.language.set", { language: LOCALE_NAMES[locale] }))] });
  },
};

const dashboard: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("dashboard").setDescription("Lien vers le dashboard web"),
  async execute(interaction, ctx) {
    await interaction.reply({
      embeds: [embed().setDescription(ctx.t("core.dashboard", { url: `${config.web.panelUrl}/dashboard/${interaction.guildId}` }))],
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const coreModule: BotModule = {
  id: "core",
  toggleable: false,
  commands: [ping, aide, langue, dashboard, embedCommand, newsCommand],
  components: [embedModal, newsButtons],
  events: [
    defineEvent({
      event: "clientReady",
      once: true,
      run(client) {
        logger.info(`Connecte en tant que ${client.user?.tag} sur ${client.guilds.cache.size} serveur(s)`);
        startScheduler();
      },
    }),
    defineEvent({ event: "interactionCreate", run: (_client, interaction) => handleInteraction(interaction) }),
    // Flux d'activite du dashboard (notifications en direct).
    defineEvent({
      event: "guildMemberAdd",
      run: (_c, member) => pushActivity(member.guild.id, { icon: "i-user-plus", title: "Arrivée", detail: member.user.username }),
    }),
    defineEvent({
      event: "guildMemberRemove",
      run: (_c, member) => pushActivity(member.guild.id, { icon: "i-user-minus", title: "Départ", detail: member.user.username }),
    }),
  ],
};
