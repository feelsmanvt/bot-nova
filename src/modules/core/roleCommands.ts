/**
 * +roleadd @membre @role [duree] et +delrole @membre @role [duree].
 * Sans duree : definitif. Avec une duree (1d, 12h, 2w...) : le bot retire (ou rend) le role a la fin.
 */
import { PermissionFlagsBits, SlashCommandBuilder, type Guild, type GuildMember, type Role } from "discord.js";
import { errorEmbed, successEmbed } from "../../bot/embeds";
import { isBotOwner } from "../../bot/owners";
import type { Command } from "../../bot/types";
import { formatDuration, parseDuration } from "../../core/duration";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { getClient } from "../../bot/clientRef";

export const ROLE_TIMER_TASK = "role.timer";
/** Une duree plus longue n'a pas de sens pour un role temporaire. */
export const MAX_ROLE_DURATION = 366 * 24 * 60 * 60 * 1000;

/** Duree facultative : null = definitif, undefined = invalide. */
export function roleDuration(raw: string | null): number | null | undefined {
  if (!raw) return null;
  const ms = parseDuration(raw);
  return ms && ms <= MAX_ROLE_DURATION ? ms : undefined;
}

/** Raison pour laquelle ce moderateur ne peut pas gerer ce role, sinon null. */
export function roleRefusal(role: Role, actor: GuildMember, guild: Guild): string | null {
  if (role.id === guild.id) return "On ne peut pas donner ou retirer @everyone.";
  if (role.managed) return `Le rôle @${role.name} est géré par une intégration (bot, boost) : Discord ne permet pas de le donner.`;
  if (!role.editable) return `Le rôle @${role.name} est au-dessus du rôle du bot : remonte le rôle du bot dans les paramètres du serveur.`;
  const bypass = isBotOwner(actor.id) || actor.id === guild.ownerId;
  if (!bypass && role.position >= actor.roles.highest.position) return `Le rôle @${role.name} est égal ou supérieur à ton rôle le plus haut.`;
  return null;
}

/** Annule les minuteurs en cours de ce role pour ce membre (un nouvel ordre remplace l'ancien). */
function cancelRoleTimers(guildId: string, userId: string, roleId: string): void {
  cancelTasks(ROLE_TIMER_TASK, guildId, (p) => p.userId === userId && p.roleId === roleId);
}

export async function grantTemporaryRole(member: GuildMember, role: Role, durationMs: number, reason: string): Promise<void> {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || durationMs > MAX_ROLE_DURATION) throw new RangeError("Durée du rôle temporaire invalide.");
  if (!role.editable) throw new Error("Le bot ne peut pas gérer ce rôle.");
  await member.roles.add(role, reason);
  cancelRoleTimers(member.guild.id, member.id, role.id);
  scheduleTask(ROLE_TIMER_TASK, member.guild.id, Date.now() + durationMs, { userId: member.id, roleId: role.id, action: "remove" });
}

function roleCommand(name: "roleadd" | "delrole"): Command {
  const adding = name === "roleadd";
  return {
    module: "core",
    data: new SlashCommandBuilder()
      .setName(name)
      .setDescription(adding ? "Donner un rôle à un membre (pour une durée ou pour toujours)" : "Retirer un rôle à un membre (pour une durée ou pour toujours)")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
      .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true))
      .addRoleOption((o) => o.setName("role").setDescription("Rôle").setRequired(true))
      .addStringOption((o) => o.setName("duree").setDescription(adding ? "Durée (ex : 1d, 12h, 2w) ; vide = pour toujours" : "Durée (ex : 1d) avant de rendre le rôle ; vide = pour toujours")),
    async execute(interaction) {
      const member = interaction.options.getMember("membre");
      if (!member) return interaction.reply({ embeds: [errorEmbed("Ce membre n'est pas sur le serveur.")] });
      const role = interaction.options.getRole("role", true);
      const duration = roleDuration(interaction.options.getString("duree"));
      if (duration === undefined) return interaction.reply({ embeds: [errorEmbed("Durée invalide : écris par exemple `30m`, `12h`, `1d`, `2w` (1 an au plus).")] });
      const refusal = roleRefusal(role, interaction.member, interaction.guild);
      if (refusal) return interaction.reply({ embeds: [errorEmbed(refusal)] });

      const has = member.roles.cache.has(role.id);
      if (adding && has && !duration) return interaction.reply({ embeds: [errorEmbed(`<@${member.id}> a déjà le rôle <@&${role.id}>.`)], allowedMentions: { parse: [] } });
      if (!adding && !has) return interaction.reply({ embeds: [errorEmbed(`<@${member.id}> n'a pas le rôle <@&${role.id}>.`)], allowedMentions: { parse: [] } });

      const reason = `${adding ? "Ajouté" : "Retiré"} par ${interaction.user.tag}${duration ? ` pour ${formatDuration(duration)}` : ""}`;
      try {
        if (adding && !has) await member.roles.add(role, reason);
        if (!adding) await member.roles.remove(role, reason);
      } catch {
        return interaction.reply({ embeds: [errorEmbed("Discord a refusé : le bot a besoin de la permission « Gérer les rôles ».")] });
      }
      cancelRoleTimers(interaction.guildId, member.id, role.id);
      const until = duration ? Date.now() + duration : null;
      if (until) scheduleTask(ROLE_TIMER_TASK, interaction.guildId, until, { userId: member.id, roleId: role.id, action: adding ? "remove" : "add" });

      const when = until ? ` jusqu'à <t:${Math.floor(until / 1000)}:f> (<t:${Math.floor(until / 1000)}:R>)` : " pour toujours";
      const text = adding ? `<@${member.id}> a reçu le rôle <@&${role.id}>${when}.` : `<@${member.id}> n'a plus le rôle <@&${role.id}>${until ? `, il lui sera rendu <t:${Math.floor(until / 1000)}:R>` : ""}.`;
      return interaction.reply({ embeds: [successEmbed(text)], allowedMentions: { parse: [] } });
    },
  };
}

export const roleCommands: Command[] = [roleCommand("roleadd"), roleCommand("delrole")];

/** Fin d'un role temporaire (ou d'un retrait temporaire) : survit aux redemarrages. */
export function setupRoleTimers(): void {
  registerTaskHandler(ROLE_TIMER_TASK, async (task) => {
    const guild = getClient()?.guilds.cache.get(task.guildId);
    if (!guild) throw new Error("Serveur indisponible");
    const { userId, roleId, action } = task.payload as { userId: string; roleId: string; action: "add" | "remove" };
    const role = guild.roles.cache.get(roleId);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!role || !member || !role.editable) return; // Membre parti ou role supprime : rien a faire.
    if (action === "remove") await member.roles.remove(role, "Fin du rôle temporaire");
    else await member.roles.add(role, "Fin du retrait temporaire");
  });
}
