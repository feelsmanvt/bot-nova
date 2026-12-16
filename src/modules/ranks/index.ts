/**
 * Grades du staff : echelle de roles rangee dans le panel (1 = fondateur, le plus haut ;
 * la derniere ligne = premier grade du staff).
 *
 * +rankup @membre [duree] : monte d'un grade (sans grade : premier grade + role staff commun).
 *   Avec une duree : periode d'essai ; a la fin, un message dans le salon des rankups demande
 *   d'accepter (il garde le grade) ou de refuser (il revient a son grade d'avant).
 * +derank @membre : descend d'un grade ; sous le dernier grade, il perd aussi le role staff commun.
 *
 * On ne peut pas donner un grade egal ou superieur au sien, ni toucher quelqu'un de son grade ou
 * au-dessus. Le proprietaire du serveur est au-dessus de tout ; le createur du bot passe partout.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder, type Guild, type GuildMember } from "discord.js";
import { disabledComponents } from "../../bot/components";
import { getClient } from "../../bot/clientRef";
import { COLORS, embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { isBotOwner } from "../../bot/owners";
import type { BotModule } from "../../bot/registry";
import type { Command, ComponentHandler } from "../../bot/types";
import { formatDuration, parseDuration } from "../../core/duration";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { cancelTasks, registerTaskHandler, scheduleTask } from "../../core/scheduler";
import { db } from "../../db";
import { registerStrings } from "../../i18n";

export interface RankRow {
  roleId: string | null;
  /** Rang choisi dans le panel (1 = le plus haut) ; 0 = a mettre en dernier. */
  rank: number;
}
export interface RanksConfig {
  ladder: RankRow[];
  /** Role commun a tout le staff classe (« Modo »), donne avec le premier grade. */
  staffRoleId: string | null;
  /** Salon prive des annonces de rankup / derank et des fins de periode d'essai. */
  logChannelId: string | null;
}

registerModuleDefaults("ranks", { ladder: [], staffRoleId: null, logChannelId: null } satisfies RanksConfig);
registerStrings({
  fr: { "module.ranks": "Grades du staff" },
  en: { "module.ranks": "Staff ranks" },
  es: { "module.ranks": "Rangos del staff" },
});

export const TRIAL_TASK = "ranks.trial";
const MAX_TRIAL = 366 * 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------------------------
// Echelle et regles
// ---------------------------------------------------------------------------------------------

/** Tri du panel : rang croissant, les lignes sans rang a la fin, doublons retires, puis renumerotation 1..N. */
export function sortLadder(rows: RankRow[]): RankRow[] {
  const seen = new Set<string>();
  return rows
    .map((r, i) => ({ ...r, i }))
    .filter((r) => r.roleId && !seen.has(r.roleId) && seen.add(r.roleId))
    .sort((a, b) => (a.rank || Infinity) - (b.rank || Infinity) || a.i - b.i)
    .map((r, i) => ({ roleId: r.roleId, rank: i + 1 }));
}

/** Roles de l'echelle, du plus haut (index 0 = fondateur) au plus bas. */
export function ladderOf(cfg: RanksConfig): string[] {
  return sortLadder(cfg.ladder ?? []).map((r) => r.roleId as string);
}

/** Index du plus haut grade parmi ces roles (0 = fondateur), null = aucun grade. */
export function rankIndex(roleIds: Iterable<string>, ladder: string[]): number | null {
  const has = new Set(roleIds);
  const i = ladder.findIndex((id) => has.has(id));
  return i === -1 ? null : i;
}

/** Rang de celui qui agit : createur du bot -Infinity, proprietaire -1, sans grade +Infinity. */
export function actorRank(userId: string, ownerId: string, roleIds: Iterable<string>, ladder: string[]): number {
  if (isBotOwner(userId)) return -Infinity;
  if (userId === ownerId) return -1;
  return rankIndex(roleIds, ladder) ?? Infinity;
}

export type RankMove = { ok: true; to: number | null } | { ok: false; error: string };

/** Nouveau grade d'un rankup (null = deja au sommet). */
export function planRankup(current: number | null, ladderLength: number, actor: number): RankMove {
  if (!ladderLength) return { ok: false, error: "Aucun grade n'est réglé : range les rôles du staff dans le panel (module Grades du staff)." };
  if (current === 0) return { ok: false, error: "Ce membre a déjà le plus haut grade." };
  const to = current === null ? ladderLength - 1 : current - 1;
  if (current !== null && current <= actor) return { ok: false, error: "Ce membre a un grade égal ou supérieur au tien." };
  if (to <= actor) return { ok: false, error: "Tu ne peux pas donner un grade égal ou supérieur au tien." };
  return { ok: true, to };
}

/** Nouveau grade d'un derank (null = plus aucun grade). */
export function planDerank(current: number | null, ladderLength: number, actor: number): RankMove {
  if (current === null) return { ok: false, error: "Ce membre n'a aucun grade du staff." };
  if (current <= actor) return { ok: false, error: "Ce membre a un grade égal ou supérieur au tien." };
  return { ok: true, to: current + 1 < ladderLength ? current + 1 : null };
}

/** Met le membre au grade `to` (null = aucun) : un seul role de l'echelle, plus le role staff commun s'il en a un. */
async function applyRank(member: GuildMember, ladder: string[], to: number | null, staffRoleId: string | null, reason: string): Promise<void> {
  const target = to === null ? null : ladder[to];
  const remove = ladder.filter((id) => id !== target && member.roles.cache.has(id));
  if (to === null && staffRoleId && member.roles.cache.has(staffRoleId)) remove.push(staffRoleId);
  const add = [target, to !== null ? staffRoleId : null].filter((id): id is string => !!id && !member.roles.cache.has(id));
  if (remove.length) await member.roles.remove(remove, reason);
  if (add.length) await member.roles.add(add, reason);
}

/** Roles que le bot devrait toucher mais ne peut pas (au-dessus de lui ou supprimes). */
function blockedRoles(guild: Guild, ids: (string | null)[]): string[] {
  return ids.filter((id): id is string => !!id).filter((id) => !guild.roles.cache.get(id)?.editable);
}

// ---------------------------------------------------------------------------------------------
// Periodes d'essai
// ---------------------------------------------------------------------------------------------

interface Trial {
  id: number;
  guildId: string;
  userId: string;
  fromRole: string | null;
  toRole: string;
  moderatorId: string;
  endsAt: number;
  status: "running" | "pending" | "accepted" | "refused" | "cancelled";
}

function trialById(id: number): Trial | null {
  const r = db().prepare("SELECT * FROM rank_trials WHERE id = ?").get(id) as Record<string, never> | undefined;
  return r ? { id: r.id, guildId: r.guild_id, userId: r.user_id, fromRole: r.from_role, toRole: r.to_role, moderatorId: r.moderator_id, endsAt: r.ends_at, status: r.status } : null;
}

/** Un nouveau rankup / derank remplace la periode d'essai en cours de ce membre. */
function cancelTrials(guildId: string, userId: string): void {
  const rows = db().prepare("SELECT id FROM rank_trials WHERE guild_id = ? AND user_id = ? AND status IN ('running', 'pending')").all(guildId, userId) as { id: number }[];
  for (const { id } of rows) {
    db().prepare("UPDATE rank_trials SET status = 'cancelled' WHERE id = ?").run(id);
    cancelTasks(TRIAL_TASK, guildId, (p) => p.trialId === id);
  }
}

async function logChannel(guild: Guild) {
  const id = moduleConfig<RanksConfig>(guild.id, "ranks").logChannelId;
  const ch = id ? guild.channels.cache.get(id) : null;
  return ch?.isTextBased() ? ch : null;
}

const roleText = (id: string | null) => (id ? `<@&${id}>` : "aucun grade");

async function announce(guild: Guild, card: ReturnType<typeof embed>, components: ActionRowBuilder<ButtonBuilder>[] = []) {
  const ch = await logChannel(guild);
  return ch ? ch.send({ embeds: [card], components, allowedMentions: { parse: [] } }).catch(() => null) : null;
}

function trialButtons(id: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`rk:accept:${id}`).setLabel("Accepter").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`rk:refuse:${id}`).setLabel("Refuser").setStyle(ButtonStyle.Danger),
  );
}

// ---------------------------------------------------------------------------------------------
// Commandes
// ---------------------------------------------------------------------------------------------

function rankCommand(name: "rankup" | "derank" | "rankdown"): Command {
  const up = name === "rankup";
  const data = new SlashCommandBuilder()
    .setName(name)
    .setDescription(up ? "Monter un membre d'un grade du staff (période d'essai possible)" : "Descendre un membre d'un grade du staff")
    .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true));
  if (up) data.addStringOption((o) => o.setName("essai").setDescription("Période d'essai (ex : 7d) ; vide = grade définitif"));
  return {
    module: "ranks",
    data,
    async execute(interaction) {
      const guild = interaction.guild;
      const cfg = moduleConfig<RanksConfig>(guild.id, "ranks");
      const ladder = ladderOf(cfg).filter((id) => guild.roles.cache.has(id));
      const actor = actorRank(interaction.user.id, guild.ownerId, interaction.member.roles.cache.keys(), ladder);
      if (actor === Infinity) return interaction.reply({ embeds: [errorEmbed("Il faut avoir un grade du staff pour utiliser cette commande.")] });
      const member = interaction.options.getMember("membre");
      if (!member) return interaction.reply({ embeds: [errorEmbed("Ce membre n'est pas sur le serveur.")] });
      if (member.user.bot) return interaction.reply({ embeds: [errorEmbed("On ne donne pas de grade à un bot.")] });

      const rawTrial = up ? interaction.options.getString("essai") : null;
      const trialMs = rawTrial ? parseDuration(rawTrial) : null;
      if (rawTrial && (!trialMs || trialMs > MAX_TRIAL)) return interaction.reply({ embeds: [errorEmbed("Durée d'essai invalide : écris par exemple `3d`, `7d`, `2w` (1 an au plus).")] });
      if (trialMs && !(await logChannel(guild))) return interaction.reply({ embeds: [errorEmbed("Choisis d'abord le salon des rankups dans le panel : c'est là qu'on accepte ou refuse la fin de l'essai.")] });

      const current = rankIndex(member.roles.cache.keys(), ladder);
      const move = up ? planRankup(current, ladder.length, actor) : planDerank(current, ladder.length, actor);
      if (!move.ok) return interaction.reply({ embeds: [errorEmbed(move.error)] });
      const blocked = blockedRoles(guild, [current === null ? null : ladder[current], move.to === null ? null : ladder[move.to], cfg.staffRoleId]);
      if (blocked.length) return interaction.reply({ embeds: [errorEmbed(`Le bot ne peut pas gérer ${blocked.map((id) => `<@&${id}>`).join(", ")} : ce rôle est au-dessus du sien.`)], allowedMentions: { parse: [] } });

      const from = current === null ? null : ladder[current];
      const to = move.to === null ? null : ladder[move.to];
      try {
        await applyRank(member, ladder, move.to, cfg.staffRoleId, `${up ? "Rankup" : "Derank"} par ${interaction.user.tag}`);
      } catch {
        return interaction.reply({ embeds: [errorEmbed("Discord a refusé : le bot a besoin de la permission « Gérer les rôles ».")] });
      }
      cancelTrials(guild.id, member.id);

      let trialLine = "";
      if (trialMs && to) {
        const endsAt = Date.now() + trialMs;
        const id = Number(
          db()
            .prepare("INSERT INTO rank_trials (guild_id, user_id, from_role, to_role, moderator_id, ends_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'running', ?)")
            .run(guild.id, member.id, from, to, interaction.user.id, endsAt, Date.now()).lastInsertRowid,
        );
        scheduleTask(TRIAL_TASK, guild.id, endsAt, { trialId: id });
        trialLine = `\nPériode d'essai de **${formatDuration(trialMs)}** : fin <t:${Math.floor(endsAt / 1000)}:R>.`;
      }

      await announce(
        guild,
        embed(up ? COLORS.success : COLORS.warning)
          .setTitle(up ? (trialMs ? "📈 Rankup (période d'essai)" : "📈 Rankup") : "📉 Derank")
          .setDescription(`<@${member.id}> : ${roleText(from)} → ${roleText(to)}${trialLine}\nPar <@${interaction.user.id}>`)
          .setTimestamp(),
      );
      const text = up ? `<@${member.id}> passe ${roleText(to)}.${trialLine}` : to ? `<@${member.id}> redescend ${roleText(to)}.` : `<@${member.id}> n'a plus de grade du staff.`;
      return interaction.reply({ embeds: [successEmbed(text)], allowedMentions: { parse: [] } });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Fin d'essai : accepter / refuser
// ---------------------------------------------------------------------------------------------

/** Peut-il trancher cet essai ? Createur du bot, proprietaire, ou grade au-dessus du grade en essai. */
export function canDecide(actor: number, ladder: string[], toRole: string): boolean {
  const i = ladder.indexOf(toRole);
  return i === -1 ? actor <= -1 : actor < i;
}

const decision: ComponentHandler = {
  prefix: "rk",
  module: "ranks",
  async handle(interaction, _ctx, [action, rawId]) {
    if (!interaction.isButton()) return;
    const trial = trialById(Number(rawId));
    if (!trial || trial.guildId !== interaction.guildId) return interaction.reply({ embeds: [errorEmbed("Période d'essai introuvable.")], flags: MessageFlags.Ephemeral });
    if (trial.status !== "pending" && trial.status !== "running") {
      await interaction.message.edit({ components: disabledComponents(interaction.message.components) as never }).catch(() => null);
      return interaction.reply({ embeds: [errorEmbed("Cette période d'essai est déjà terminée ou a été remplacée.")], flags: MessageFlags.Ephemeral });
    }
    const guild = interaction.guild;
    const cfg = moduleConfig<RanksConfig>(guild.id, "ranks");
    const ladder = ladderOf(cfg);
    const actor = actorRank(interaction.user.id, guild.ownerId, interaction.member.roles.cache.keys(), ladder);
    if (!canDecide(actor, ladder, trial.toRole)) return interaction.reply({ embeds: [errorEmbed("Il faut un grade au-dessus de ce grade pour décider.")], flags: MessageFlags.Ephemeral });

    const accept = action === "accept";
    let note = "";
    if (!accept) {
      const member = await guild.members.fetch(trial.userId).catch(() => null);
      if (!member) note = "\n-# Le membre a quitté le serveur.";
      else if (!member.roles.cache.has(trial.toRole)) note = "\n-# Il n'avait déjà plus ce grade : rien n'a été retiré.";
      else {
        const back = trial.fromRole ? ladder.indexOf(trial.fromRole) : -1;
        try {
          await applyRank(member, ladder, back === -1 ? null : back, cfg.staffRoleId, `Période d'essai refusée par ${interaction.user.tag}`);
        } catch {
          return interaction.reply({ embeds: [errorEmbed("Discord a refusé de retirer le rôle : vérifie que le rôle du bot est au-dessus des grades.")], flags: MessageFlags.Ephemeral });
        }
      }
    }
    db().prepare("UPDATE rank_trials SET status = ? WHERE id = ?").run(accept ? "accepted" : "refused", trial.id);
    cancelTasks(TRIAL_TASK, guild.id, (p) => p.trialId === trial.id);
    await interaction.message.edit({ components: disabledComponents(interaction.message.components) as never }).catch(() => null);
    const text = accept
      ? `✅ <@${trial.userId}> garde ${roleText(trial.toRole)} (accepté par <@${interaction.user.id}>).`
      : `❌ <@${trial.userId}> perd ${roleText(trial.toRole)} et revient à ${roleText(trial.fromRole)} (refusé par <@${interaction.user.id}>).${note}`;
    return interaction.reply({ embeds: [embed(accept ? COLORS.success : COLORS.danger).setDescription(text)], allowedMentions: { parse: [] } });
  },
};

export const ranksModule: BotModule = {
  id: "ranks",
  name: "Grades du staff",
  description: "Échelle des grades du staff, +rankup / +derank, périodes d'essai à accepter ou refuser.",
  toggleable: true,
  commands: [rankCommand("rankup"), rankCommand("derank"), rankCommand("rankdown")],
  components: [decision],
  events: [],
  setup() {
    registerTaskHandler(TRIAL_TASK, async (task) => {
      const guild = getClient()?.guilds.cache.get(task.guildId);
      if (!guild) throw new Error("Serveur indisponible");
      const trial = trialById(Number(task.payload.trialId));
      if (!trial || trial.status !== "running" || !isModuleEnabled(guild.id, "ranks")) return;
      db().prepare("UPDATE rank_trials SET status = 'pending' WHERE id = ?").run(trial.id);
      const sent = await announce(
        guild,
        embed(COLORS.info)
          .setTitle("⏳ Fin de la période d'essai")
          .setDescription(`<@${trial.userId}> a fini sa période d'essai en ${roleText(trial.toRole)} (rankup par <@${trial.moderatorId}>).\n**Accepter** : il garde le grade. **Refuser** : il revient à ${roleText(trial.fromRole)}.`)
          .setTimestamp(),
        [trialButtons(trial.id)],
      );
      if (!sent) throw new Error("Salon des rankups introuvable");
    });
  },
  settings: {
    title: "Grades du staff",
    description:
      "Range les rôles du staff du plus haut (rang 1 = fondateur) au plus bas (dernier rang = premier grade). <code>+rankup @membre</code> monte d'un grade, <code>+rankup @membre 7d</code> avec 7 jours d'essai, <code>+derank @membre</code> descend d'un grade. Personne ne peut donner un grade égal ou supérieur au sien. Les rôles ne sont jamais créés par le bot : choisis-les ici.",
    fields: [
      {
        key: "ladder",
        type: "list",
        label: "Grades, du plus haut au plus bas",
        hint: "Rang 1 = fondateur. Le dernier rang est le grade donné au premier +rankup. Laisse le rang vide pour mettre le rôle en dernier ; l'ordre est remis à 1, 2, 3… à l'enregistrement.",
        max: 25,
        blank: 1,
        fields: [
          { key: "roleId", type: "role", label: "Rôle" },
          { key: "rank", type: "number", label: "Rang", min: 0, max: 999 },
        ],
      },
      { key: "staffRoleId", type: "role", label: "Rôle staff commun (« Modo »)", hint: "Donné avec le premier grade, retiré quand le membre est descendu sous le dernier grade." },
      { key: "logChannelId", type: "channel", label: "Salon des rankups", hint: "Annonces des rankups / derank et boutons Accepter / Refuser à la fin des périodes d'essai." },
    ],
    beforeSave(values) {
      return { ...values, ladder: sortLadder((values.ladder as RankRow[]) ?? []) };
    },
  },
};
