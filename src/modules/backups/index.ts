import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { config } from "../../config";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, ComponentHandler } from "../../bot/types";
import { compareSnapshots, createSnapshot, deleteBackup, getBackup, listBackups, restoreSnapshot, saveBackup, type RestoreOptions } from "./snapshot";

/** Options de restauration encodees dans le customId du bouton de confirmation. */
export function encodeOptions(o: RestoreOptions): string {
  return [o.roles, o.channels, o.settings, o.wipe].map((b) => (b ? "1" : "0")).join("");
}
export function decodeOptions(s: string): RestoreOptions {
  const [roles, channels, settings, wipe] = s.split("").map((c) => c === "1");
  return { roles, channels, settings, wipe };
}

const canRestore = (userId: string, ownerId: string) => userId === ownerId || config.ownerIds.includes(userId);

const command: Command = {
  module: "backups",
  data: new SlashCommandBuilder()
    .setName("backup")
    .setDescription("Sauvegardes et templates du serveur")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName("creer").setDescription("Sauvegarder rôles, salons, permissions et paramètres"))
    .addSubcommand((s) => s.setName("liste").setDescription("Sauvegardes de ce serveur"))
    .addSubcommand((s) =>
      s
        .setName("info")
        .setDescription("Détails d'une sauvegarde ou d'un template")
        .addStringOption((o) => o.setName("code").setDescription("Code de la sauvegarde").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("charger")
        .setDescription("Restaurer une sauvegarde ou appliquer un template (propriétaire du serveur)")
        .addStringOption((o) => o.setName("code").setDescription("Code de la sauvegarde").setRequired(true))
        .addBooleanOption((o) => o.setName("roles").setDescription("Restaurer les rôles (oui par défaut)"))
        .addBooleanOption((o) => o.setName("salons").setDescription("Restaurer les salons (oui par défaut)"))
        .addBooleanOption((o) => o.setName("parametres").setDescription("Restaurer les paramètres du serveur (oui par défaut)"))
        .addBooleanOption((o) => o.setName("tout_effacer").setDescription("Supprimer d'abord les rôles et salons actuels (non par défaut)")),
    )
    .addSubcommand((s) =>
      s
        .setName("supprimer")
        .setDescription("Supprimer une sauvegarde")
        .addStringOption((o) => o.setName("code").setDescription("Code de la sauvegarde").setRequired(true)),
    ),
  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand();
    const ephemeral = { flags: MessageFlags.Ephemeral } as const;

    if (sub === "creer") {
      await interaction.deferReply(ephemeral);
      const info = saveBackup(interaction.guild, interaction.user.id);
      return interaction.editReply({ embeds: [successEmbed(ctx.t("backup.created", { code: info.code, roles: info.roles, channels: info.channels }))] });
    }

    if (sub === "liste") {
      const list = listBackups(interaction.guildId);
      const lines = list.map((b) => `\`${b.code}\` — <t:${Math.floor(b.createdAt / 1000)}:f> · ${ctx.t("backup.counts", { roles: b.roles, channels: b.channels })}`);
      return interaction.reply({ embeds: [embed().setTitle(ctx.t("backup.list.title")).setDescription(lines.join("\n") || ctx.t("backup.list.empty"))], ...ephemeral });
    }

    const code = interaction.options.getString("code", true).trim().toUpperCase();
    const backup = getBackup(code);
    if (!backup) return interaction.reply({ embeds: [errorEmbed(ctx.t("backup.error.notFound", { code }))], ...ephemeral });

    if (sub === "info") {
      return interaction.reply({
        embeds: [
          embed()
            .setTitle(ctx.t("backup.info.title", { code }))
            .addFields(
              { name: ctx.t("backup.info.source"), value: backup.info.guildName, inline: true },
              { name: ctx.t("backup.info.date"), value: `<t:${Math.floor(backup.info.createdAt / 1000)}:f>`, inline: true },
              { name: ctx.t("backup.info.author"), value: `<@${backup.info.createdBy}>`, inline: true },
              { name: ctx.t("backup.info.content"), value: ctx.t("backup.counts", { roles: backup.info.roles, channels: backup.info.channels }) },
            ),
        ],
        ...ephemeral,
      });
    }

    if (sub === "supprimer") {
      const sourceOwner = interaction.client.guilds.cache.get(backup.info.guildId)?.ownerId;
      if (backup.info.createdBy !== interaction.user.id && sourceOwner !== interaction.user.id && !config.ownerIds.includes(interaction.user.id)) {
        return interaction.reply({ embeds: [errorEmbed(ctx.t("backup.error.notAllowed"))], ...ephemeral });
      }
      deleteBackup(code);
      return interaction.reply({ embeds: [successEmbed(ctx.t("backup.deleted", { code }))], ...ephemeral });
    }

    // charger
    if (!canRestore(interaction.user.id, interaction.guild.ownerId)) return interaction.reply({ embeds: [errorEmbed(ctx.t("backup.error.ownerOnly"))], ...ephemeral });
    const options: RestoreOptions = {
      roles: interaction.options.getBoolean("roles") ?? true,
      channels: interaction.options.getBoolean("salons") ?? true,
      settings: interaction.options.getBoolean("parametres") ?? true,
      wipe: interaction.options.getBoolean("tout_effacer") ?? false,
    };
    const parts = [options.roles && ctx.t("backup.part.roles"), options.channels && ctx.t("backup.part.channels"), options.settings && ctx.t("backup.part.settings")].filter(Boolean).join(", ");
    const diff = compareSnapshots(backup.snapshot, createSnapshot(interaction.guild));
    const changes = [
      ...(options.roles ? [`Roles: ${diff.roles.created.length} to create, ${diff.roles.changed.length} to modify${options.wipe ? `, ${diff.roles.removed.length} to remove` : ""}`] : []),
      ...(options.channels ? [`Channels: ${diff.channels.created.length} to create, ${diff.channels.changed.length} to modify${options.wipe ? `, ${diff.channels.removed.length} to remove` : ""}`] : []),
      ...(options.settings ? [`Server settings changed: ${diff.settingsChanged.length}`] : []),
    ];
    const examples = [
      ...(options.roles ? diff.roles.created.slice(0, 3).map((name) => `+ role ${name}`) : []),
      ...(options.roles ? diff.roles.changed.slice(0, 3).map((name) => `~ role ${name}`) : []),
      ...(options.channels ? diff.channels.created.slice(0, 3).map((name) => `+ channel ${name}`) : []),
      ...(options.channels ? diff.channels.changed.slice(0, 3).map((name) => `~ channel ${name}`) : []),
    ];
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`backup:confirm:${code}:${encodeOptions(options)}`).setLabel(ctx.t("backup.confirm.yes")).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("backup:cancel").setLabel(ctx.t("backup.confirm.no")).setStyle(ButtonStyle.Secondary),
    );
    return interaction.reply({
      embeds: [
        embed(COLORS.warning)
          .setTitle(ctx.t("backup.confirm.title", { code }))
          .setDescription([
            ctx.t("backup.confirm.description", { source: backup.info.guildName, parts: parts || "—" }),
            "",
            "**Changes compared with this server**",
            ...changes,
            ...(examples.length ? ["", ...examples] : []),
            ...(options.wipe ? [`\n${ctx.t("backup.confirm.wipe")}`] : []),
          ].join("\n")),
      ],
      components: [row],
      ...ephemeral,
    });
  },
};

const component: ComponentHandler = {
  prefix: "backup",
  module: "backups",
  async handle(interaction, ctx, [action, code, flags]) {
    if (!interaction.isButton()) return;
    if (action === "cancel") return interaction.update({ embeds: [embed().setDescription(ctx.t("backup.confirm.cancelled"))], components: [] });
    if (!canRestore(interaction.user.id, interaction.guild.ownerId)) return interaction.reply({ embeds: [errorEmbed(ctx.t("backup.error.ownerOnly"))], flags: MessageFlags.Ephemeral });
    const backup = getBackup(code);
    if (!backup) return interaction.update({ embeds: [errorEmbed(ctx.t("backup.error.notFound", { code }))], components: [] });
    const options = decodeOptions(flags);
    await interaction.update({ embeds: [embed().setDescription(ctx.t("backup.restoring"))], components: [] });
    const report = await restoreSnapshot(interaction.guild, backup.snapshot, options, ctx.t("backup.reason", { code, user: interaction.user.tag }));
    const summary = embed(report.errors ? COLORS.warning : COLORS.success).setTitle(ctx.t("backup.done.title")).setDescription(ctx.t("backup.done.description", { ...report }));
    // Le salon de la commande peut avoir ete supprime (tout_effacer) : resultat aussi envoye en MP.
    await interaction.editReply({ embeds: [summary] }).catch(() => null);
    await interaction.user.send({ embeds: [summary.setFooter({ text: interaction.guild.name })] }).catch(() => null);
  },
};

export const backupsModule: BotModule = {
  id: "backups",
  toggleable: true,
  commands: [command],
  components: [component],
  events: [],
};
