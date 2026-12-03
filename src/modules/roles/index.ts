import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type GuildMember,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  type User,
} from "discord.js";
import { db } from "../../db";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { passesFilter, type FilterMode } from "../../core/filters";
import { registerStrings } from "../../i18n";
import { contextFor } from "../../bot/context";
import { embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command, type ComponentHandler } from "../../bot/types";
import type { RolePanel } from "./panels";

export interface RolesConfig {
  autoroles: { humans: string[]; bots: string[] };
  /** Panneaux de roles crees depuis le dashboard (voir panels.ts). */
  panels?: RolePanel[];
  persistent: { enabled: boolean; exclude: string[]; excludeMode?: FilterMode };
}

registerModuleDefaults("roles", { autoroles: { humans: [], bots: [] }, persistent: { enabled: false, exclude: [], excludeMode: "exclude" }, panels: [] } satisfies RolesConfig);

registerStrings({
  fr: {
    "module.roles": "Rôles",
    "roles.added": "Rôle {role} ajouté.",
    "roles.removed": "Rôle {role} retiré.",
    "roles.updated": "Tes rôles ont été mis à jour.",
    "roles.error.notAllowed": "Ce rôle ne fait pas partie du panneau.",
    "roles.error.tooHigh": "Le rôle {role} est au-dessus de Nocturne : impossible de le gérer.",
    "roles.error.noRoles": "Indique au moins un rôle valide.",
    "roles.error.message": "Message introuvable dans ce salon.",
    "roles.panel.sent": "Panneau de rôles publié dans {channel}.",
    "roles.panel.placeholder": "Choisis tes rôles",
    "roles.reaction.added": "Réaction {emoji} → {role} ajoutée au message.",
    "roles.reaction.removed": "Réaction {emoji} retirée du message.",
    "roles.reason.panel": "Rôle choisi via le panneau",
    "roles.reason.auto": "Autorôle à l'arrivée",
    "roles.reason.persistent": "Rôles persistants restaurés",
  },
  en: {
    "module.roles": "Roles",
    "roles.added": "Role {role} added.",
    "roles.removed": "Role {role} removed.",
    "roles.updated": "Your roles have been updated.",
    "roles.error.notAllowed": "This role is not part of the panel.",
    "roles.error.tooHigh": "Role {role} is above Nocturne: it cannot be managed.",
    "roles.error.noRoles": "Provide at least one valid role.",
    "roles.error.message": "Message not found in this channel.",
    "roles.panel.sent": "Role panel posted in {channel}.",
    "roles.panel.placeholder": "Pick your roles",
    "roles.reaction.added": "Reaction {emoji} → {role} added to the message.",
    "roles.reaction.removed": "Reaction {emoji} removed from the message.",
    "roles.reason.panel": "Role picked from the panel",
    "roles.reason.auto": "Autorole on join",
    "roles.reason.persistent": "Persistent roles restored",
  },
  es: {
    "module.roles": "Roles",
    "roles.added": "Rol {role} añadido.",
    "roles.removed": "Rol {role} retirado.",
    "roles.updated": "Tus roles se han actualizado.",
    "roles.error.notAllowed": "Este rol no forma parte del panel.",
    "roles.error.tooHigh": "El rol {role} está por encima de Nocturne: no se puede gestionar.",
    "roles.error.noRoles": "Indica al menos un rol válido.",
    "roles.error.message": "Mensaje no encontrado en este canal.",
    "roles.panel.sent": "Panel de roles publicado en {channel}.",
    "roles.panel.placeholder": "Elige tus roles",
    "roles.reaction.added": "Reacción {emoji} → {role} añadida al mensaje.",
    "roles.reaction.removed": "Reacción {emoji} retirada del mensaje.",
    "roles.reason.panel": "Rol elegido en el panel",
    "roles.reason.auto": "Autorol al llegar",
    "roles.reason.persistent": "Roles persistentes restaurados",
  },
});

/** Cle d'un emoji de reaction : ID pour un emoji perso, caractere sinon. */
export function emojiKey(emoji: { id: string | null; name: string | null }): string {
  return emoji.id ?? emoji.name ?? "";
}

/** Extrait un emoji saisi par l'utilisateur : "<:nom:123>" -> "123", "🌙" -> "🌙". */
export function parseEmojiInput(input: string): string {
  const custom = input.match(/<a?:\w+:(\d+)>/);
  return custom ? custom[1] : input.trim();
}

const rolePanel: Command = {
  module: "roles",
  data: new SlashCommandBuilder()
    .setName("roles")
    .setDescription("Rôles en libre-service")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addSubcommand((s) =>
      s
        .setName("panneau")
        .setDescription("Publier un panneau de rôles (boutons ou menu)")
        .addStringOption((o) => o.setName("roles").setDescription("Rôles à proposer (mentionne-les, 25 max)").setRequired(true))
        .addStringOption((o) =>
          o
            .setName("type")
            .setDescription("Boutons ou menu déroulant")
            .addChoices({ name: "Boutons", value: "buttons" }, { name: "Menu déroulant", value: "select" }),
        )
        .addStringOption((o) => o.setName("titre").setDescription("Titre du panneau").setMaxLength(100))
        .addStringOption((o) => o.setName("description").setDescription("Texte du panneau").setMaxLength(1000))
        .addIntegerOption((o) => o.setName("maximum").setDescription("Nombre max de rôles choisis (menu)").setMinValue(1).setMaxValue(25)),
    )
    .addSubcommand((s) =>
      s
        .setName("reaction")
        .setDescription("Ajouter une réaction-rôle à un message existant")
        .addStringOption((o) => o.setName("message").setDescription("ID du message (dans ce salon)").setRequired(true))
        .addStringOption((o) => o.setName("emoji").setDescription("Emoji").setRequired(true))
        .addRoleOption((o) => o.setName("role").setDescription("Rôle donné").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("retirer-reaction")
        .setDescription("Retirer une réaction-rôle")
        .addStringOption((o) => o.setName("message").setDescription("ID du message").setRequired(true))
        .addStringOption((o) => o.setName("emoji").setDescription("Emoji").setRequired(true)),
    ),
  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand();
    const ephemeral = { flags: MessageFlags.Ephemeral } as const;
    const me = interaction.guild.members.me!;

    if (sub === "panneau") {
      const ids = [...new Set(interaction.options.getString("roles", true).match(/\d{17,20}/g) ?? [])].slice(0, 25);
      const roles = ids.map((id) => interaction.guild.roles.cache.get(id)).filter((r) => r && r.id !== interaction.guild.id && !r.managed);
      if (roles.length === 0) return interaction.reply({ embeds: [errorEmbed(ctx.t("roles.error.noRoles"))], ...ephemeral });
      const tooHigh = roles.find((r) => r!.position >= me.roles.highest.position);
      if (tooHigh) return interaction.reply({ embeds: [errorEmbed(ctx.t("roles.error.tooHigh", { role: `<@&${tooHigh.id}>` }))], ...ephemeral });
      const type = interaction.options.getString("type") ?? "buttons";
      const e = embed()
        .setTitle(interaction.options.getString("titre") ?? "🌙 Rôles")
        .setDescription(interaction.options.getString("description") ?? roles.map((r) => `<@&${r!.id}>`).join("\n"));
      const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
      if (type === "select") {
        const max = Math.min(interaction.options.getInteger("maximum") ?? roles.length, roles.length);
        rows.push(
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId("rr:select")
              .setPlaceholder(ctx.t("roles.panel.placeholder"))
              .setMinValues(0)
              .setMaxValues(max)
              .addOptions(roles.map((r) => ({ label: r!.name.slice(0, 100), value: r!.id }))),
          ),
        );
      } else {
        for (let i = 0; i < roles.length; i += 5) {
          rows.push(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              roles.slice(i, i + 5).map((r) => new ButtonBuilder().setCustomId(`rr:toggle:${r!.id}`).setLabel(r!.name.slice(0, 80)).setStyle(ButtonStyle.Secondary)),
            ),
          );
        }
      }
      const channel = interaction.channel;
      if (!channel || channel.type === ChannelType.GuildStageVoice) return;
      await channel.send({ embeds: [e], components: rows });
      return interaction.reply({ embeds: [successEmbed(ctx.t("roles.panel.sent", { channel: `<#${channel.id}>` }))], ...ephemeral });
    }

    const messageId = interaction.options.getString("message", true).replace(/\D/g, "");
    const emoji = parseEmojiInput(interaction.options.getString("emoji", true));
    const message = await interaction.channel?.messages.fetch(messageId).catch(() => null);
    if (!message) return interaction.reply({ embeds: [errorEmbed(ctx.t("roles.error.message"))], ...ephemeral });

    if (sub === "reaction") {
      const role = interaction.options.getRole("role", true);
      if (role.position >= me.roles.highest.position) return interaction.reply({ embeds: [errorEmbed(ctx.t("roles.error.tooHigh", { role: `<@&${role.id}>` }))], ...ephemeral });
      db().prepare("INSERT OR REPLACE INTO reaction_roles (guild_id, message_id, emoji, role_id) VALUES (?, ?, ?, ?)").run(interaction.guildId, message.id, emoji, role.id);
      await message.react(emoji).catch(() => null);
      return interaction.reply({ embeds: [successEmbed(ctx.t("roles.reaction.added", { emoji: interaction.options.getString("emoji", true), role: `<@&${role.id}>` }))], ...ephemeral });
    }
    db().prepare("DELETE FROM reaction_roles WHERE message_id = ? AND emoji = ?").run(message.id, emoji);
    await message.reactions.cache.get(emoji)?.users.remove(interaction.client.user.id).catch(() => null);
    return interaction.reply({ embeds: [successEmbed(ctx.t("roles.reaction.removed", { emoji: interaction.options.getString("emoji", true) }))], ...ephemeral });
  },
};

const component: ComponentHandler = {
  prefix: "rr",
  module: "roles",
  async handle(interaction, ctx, [action, roleId]) {
    const member = interaction.member;
    const reason = ctx.t("roles.reason.panel");
    if (action === "toggle" && interaction.isButton()) {
      // Le role doit figurer dans les boutons du message (pas de role arbitraire via un customId forge).
      const allowed = JSON.stringify(interaction.message.components.map((row) => row.toJSON())).includes(`"rr:toggle:${roleId}"`);
      const role = interaction.guild.roles.cache.get(roleId);
      if (!allowed || !role) return interaction.reply({ embeds: [errorEmbed(ctx.t("roles.error.notAllowed"))], flags: MessageFlags.Ephemeral });
      if (!role.editable) return interaction.reply({ embeds: [errorEmbed(ctx.t("roles.error.tooHigh", { role: `<@&${role.id}>` }))], flags: MessageFlags.Ephemeral });
      const has = member.roles.cache.has(roleId);
      if (has) await member.roles.remove(roleId, reason);
      else await member.roles.add(roleId, reason);
      return interaction.reply({ embeds: [successEmbed(ctx.t(has ? "roles.removed" : "roles.added", { role: `<@&${roleId}>` }))], flags: MessageFlags.Ephemeral });
    }
    if (action === "select" && interaction.isStringSelectMenu()) {
      const offered = (interaction.component.options ?? []).map((o) => o.value).filter((id) => interaction.guild.roles.cache.get(id)?.editable);
      const chosen = new Set(interaction.values.filter((v) => offered.includes(v)));
      const toAdd = offered.filter((id) => chosen.has(id) && !member.roles.cache.has(id));
      const toRemove = offered.filter((id) => !chosen.has(id) && member.roles.cache.has(id));
      if (toAdd.length) await member.roles.add(toAdd, reason);
      if (toRemove.length) await member.roles.remove(toRemove, reason);
      return interaction.reply({ embeds: [successEmbed(ctx.t("roles.updated"))], flags: MessageFlags.Ephemeral });
    }
  },
};

async function onReaction(reaction: MessageReaction | PartialMessageReaction, user: User | PartialUser, add: boolean): Promise<void> {
  if (user.bot) return;
  const message = reaction.message;
  if (!message.guildId || !isModuleEnabled(message.guildId, "roles")) return;
  const row = db().prepare("SELECT role_id FROM reaction_roles WHERE message_id = ? AND emoji = ?").get(message.id, emojiKey(reaction.emoji)) as { role_id: string } | undefined;
  if (!row) return;
  const guild = message.guild ?? (await message.client.guilds.fetch(message.guildId).catch(() => null));
  const member = await guild?.members.fetch(user.id).catch(() => null);
  const role = guild?.roles.cache.get(row.role_id);
  if (!member || !role?.editable) return;
  const reason = contextFor(guild!.id).t("roles.reason.panel");
  if (add) await member.roles.add(role, reason).catch(() => null);
  else await member.roles.remove(role, reason).catch(() => null);
}

async function onJoin(member: GuildMember): Promise<void> {
  if (!isModuleEnabled(member.guild.id, "roles")) return;
  const cfg = moduleConfig<RolesConfig>(member.guild.id, "roles");
  const { t } = contextFor(member.guild.id);
  const editable = (ids: string[]) => ids.filter((id) => member.guild.roles.cache.get(id)?.editable);
  const auto = editable(member.user.bot ? cfg.autoroles.bots : cfg.autoroles.humans);
  if (auto.length) await member.roles.add(auto, t("roles.reason.auto")).catch(() => null);
  if (cfg.persistent.enabled && !member.user.bot) {
    const row = db().prepare("SELECT roles FROM persistent_roles WHERE guild_id = ? AND user_id = ?").get(member.guild.id, member.id) as { roles: string } | undefined;
    if (row) {
      const saved = editable((JSON.parse(row.roles) as string[]).filter((id) => passesFilter([id], cfg.persistent.exclude, cfg.persistent.excludeMode)));
      if (saved.length) await member.roles.add(saved, t("roles.reason.persistent")).catch(() => null);
      db().prepare("DELETE FROM persistent_roles WHERE guild_id = ? AND user_id = ?").run(member.guild.id, member.id);
    }
  }
}

export const rolesModule: BotModule = {
  id: "roles",
  name: "Rôles",
  description: "Panneaux de rôles (boutons, menu, réactions), autorôles et rôles persistants.",
  toggleable: true,
  commands: [rolePanel],
  components: [component],
  settings: {
    title: "Rôles",
    description: "<a class=\"btn small\" href=\"../roles-panels\">Gérer les panneaux de rôles</a> Boutons, menu ou réactions, avec texte et image par rôle. Aussi en commande : <code>/roles panneau</code>, <code>/roles reaction</code>. Ici : rôles automatiques et persistants.",
    fields: [
      {
        key: "autoroles",
        type: "group",
        label: "Autorôles à l'arrivée",
        fields: [
          { key: "humans", type: "roles", label: "Rôles donnés aux humains" },
          { key: "bots", type: "roles", label: "Rôles donnés aux bots" },
        ],
      },
      {
        key: "persistent",
        type: "group",
        label: "Rôles persistants",
        fields: [
          { key: "enabled", type: "bool", label: "Rendre ses rôles à un membre qui quitte puis revient" },
          { key: "exclude", type: "roles", label: "Rôles {mode} restitution au retour", modeKey: "excludeMode", hint: "⇄ sans : ces rôles ne sont jamais rendus (ex : quarantaine, muet) · avec : seuls ces rôles sont rendus. Vide = tous." },
        ],
      },
    ],
  },
  events: [
    defineEvent({ event: "messageReactionAdd", run: (_c, reaction, user) => onReaction(reaction, user, true) }),
    defineEvent({ event: "messageReactionRemove", run: (_c, reaction, user) => onReaction(reaction, user, false) }),
    defineEvent({ event: "guildMemberAdd", run: (_c, member) => onJoin(member) }),
    defineEvent({
      event: "guildMemberRemove",
      run(_c, member) {
        if (!isModuleEnabled(member.guild.id, "roles") || !moduleConfig<RolesConfig>(member.guild.id, "roles").persistent.enabled) return;
        const roles = member.roles?.cache.filter((r) => r.id !== member.guild.id && !r.managed).map((r) => r.id) ?? [];
        if (roles.length) {
          db()
            .prepare("INSERT OR REPLACE INTO persistent_roles (guild_id, user_id, roles, saved_at) VALUES (?, ?, ?, ?)")
            .run(member.guild.id, member.id, JSON.stringify(roles), Date.now());
        }
      },
    }),
  ],
};
