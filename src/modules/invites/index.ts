import { SlashCommandBuilder, type Guild, type GuildMember, type PartialGuildMember } from "discord.js";
import { db } from "../../db";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { registerStrings } from "../../i18n";
import { contextFor } from "../../bot/context";
import { embed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";

export interface InvitesConfig {
  /** Un compte plus jeune que N jours est compte comme faux. */
  fakeAccountDays: number;
  /** Un depart avant N heures est compte comme depart rapide. */
  quickLeaveHours: number;
  logChannelId: string | null;
}

registerModuleDefaults("invites", { fakeAccountDays: 7, quickLeaveHours: 24, logChannelId: null } satisfies InvitesConfig);

registerStrings({
  fr: {
    "module.invites": "Invitations",
    "invites.stats": "**{user}** a **{valid}** invitation(s) valide(s)\n({total} au total · {left} départ(s) dont {quick} rapide(s) · {fake} faux compte(s))",
    "invites.top.title": "🏆 Meilleurs recruteurs",
    "invites.top.empty": "Aucune invitation suivie pour l'instant.",
    "invites.top.line": "**{rank}.** <@{user}> — {valid} ({total} au total, {left} départs, {fake} faux)",
    "invites.log.join": "📥 <@{user}> a rejoint via **{code}**, invité par <@{inviter}> ({valid} invitations valides){fake}",
    "invites.log.unknown": "📥 <@{user}> a rejoint (invitation inconnue : lien personnalisé, découverte ou widget)",
    "invites.log.fake": " ⚠️ compte récent",
  },
  en: {
    "module.invites": "Invites",
    "invites.stats": "**{user}** has **{valid}** valid invite(s)\n({total} total · {left} left, {quick} quickly · {fake} fake account(s))",
    "invites.top.title": "🏆 Top recruiters",
    "invites.top.empty": "No tracked invites yet.",
    "invites.top.line": "**{rank}.** <@{user}> — {valid} ({total} total, {left} left, {fake} fake)",
    "invites.log.join": "📥 <@{user}> joined via **{code}**, invited by <@{inviter}> ({valid} valid invites){fake}",
    "invites.log.unknown": "📥 <@{user}> joined (unknown invite: vanity link, discovery or widget)",
    "invites.log.fake": " ⚠️ new account",
  },
  es: {
    "module.invites": "Invitaciones",
    "invites.stats": "**{user}** tiene **{valid}** invitación(es) válida(s)\n({total} en total · {left} salida(s), {quick} rápida(s) · {fake} cuenta(s) falsa(s))",
    "invites.top.title": "🏆 Mejores reclutadores",
    "invites.top.empty": "Aún no hay invitaciones registradas.",
    "invites.top.line": "**{rank}.** <@{user}> — {valid} ({total} en total, {left} salidas, {fake} falsas)",
    "invites.log.join": "📥 <@{user}> entró con **{code}**, invitado por <@{inviter}> ({valid} invitaciones válidas){fake}",
    "invites.log.unknown": "📥 <@{user}> entró (invitación desconocida: enlace personalizado, descubrimiento o widget)",
    "invites.log.fake": " ⚠️ cuenta reciente",
  },
});

/** Cache des invitations : guildId -> code -> { uses, inviterId }. */
const cache = new Map<string, Map<string, { uses: number; inviterId: string | null }>>();

async function refresh(guild: Guild): Promise<Map<string, { uses: number; inviterId: string | null }> | null> {
  const invites = await guild.invites.fetch().catch((err: Error) => {
    logger.warn(`Invitations illisibles sur ${guild.name} :`, err.message);
    return null;
  });
  if (!invites) return null;
  const map = new Map([...invites.values()].map((i) => [i.code, { uses: i.uses ?? 0, inviterId: i.inviterId }]));
  if (guild.vanityURLCode) {
    const vanity = await guild.fetchVanityData().catch(() => null);
    if (vanity) map.set(guild.vanityURLCode, { uses: vanity.uses, inviterId: null });
  }
  cache.set(guild.id, map);
  return map;
}

/** Trouve l'invitation utilisee : celle dont le compteur a augmente (ou qui a disparu car usage unique). */
export function findUsedInvite(
  before: Map<string, { uses: number; inviterId: string | null }>,
  after: Map<string, { uses: number; inviterId: string | null }>,
): { code: string; inviterId: string | null } | null {
  for (const [code, now] of after) {
    const old = before.get(code);
    if ((old?.uses ?? 0) < now.uses) return { code, inviterId: now.inviterId };
  }
  const vanished = [...before.entries()].filter(([code]) => !after.has(code));
  if (vanished.length === 1) return { code: vanished[0][0], inviterId: vanished[0][1].inviterId };
  return null;
}

export interface InviteStats {
  total: number;
  left: number;
  /** Departs survenus moins de quickLeaveHours apres l'arrivee (inclus dans left). */
  quick: number;
  fake: number;
  valid: number;
}

/** Une arrivee valide : toujours presente et pas un faux compte. */
export function inviteStats(guildId: string, inviterId: string, quickLeaveHours = 24): InviteStats {
  const row = db()
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(left_at IS NOT NULL), 0) AS left_count,
              COALESCE(SUM(left_at IS NOT NULL AND left_at - joined_at < ?), 0) AS quick,
              COALESCE(SUM(fake), 0) AS fake,
              COALESCE(SUM(left_at IS NULL AND fake = 0), 0) AS valid
       FROM invite_joins WHERE guild_id = ? AND inviter_id = ?`,
    )
    .get(quickLeaveHours * 3_600_000, guildId, inviterId) as Record<string, number>;
  return { total: Number(row.total), left: Number(row.left_count), quick: Number(row.quick), fake: Number(row.fake), valid: Number(row.valid) };
}

export function topInviters(guildId: string, limit = 10): ({ userId: string } & InviteStats)[] {
  const rows = db().prepare("SELECT DISTINCT inviter_id FROM invite_joins WHERE guild_id = ? AND inviter_id IS NOT NULL").all(guildId) as { inviter_id: string }[];
  return rows
    .map((r) => ({ userId: r.inviter_id, ...inviteStats(guildId, r.inviter_id) }))
    .sort((a, b) => b.valid - a.valid || b.total - a.total)
    .slice(0, limit);
}

async function onJoin(member: GuildMember): Promise<void> {
  if (!isModuleEnabled(member.guild.id, "invites")) return;
  // Sans cache precedent, toute invitation paraitrait "nouvelle" : on n'attribue pas l'arrivee plutot que de se tromper.
  const before = cache.get(member.guild.id);
  const after = await refresh(member.guild);
  const used = before && after ? findUsedInvite(before, after) : null;
  const cfg = moduleConfig<InvitesConfig>(member.guild.id, "invites");
  const fake = Date.now() - member.user.createdTimestamp < cfg.fakeAccountDays * 86_400_000 ? 1 : 0;
  db()
    .prepare("INSERT INTO invite_joins (guild_id, user_id, inviter_id, code, joined_at, fake) VALUES (?, ?, ?, ?, ?, ?)")
    .run(member.guild.id, member.id, used?.inviterId ?? null, used?.code ?? null, Date.now(), fake);
  const channel = cfg.logChannelId ? member.guild.channels.cache.get(cfg.logChannelId) : null;
  if (channel?.isTextBased()) {
    const { t } = contextFor(member.guild.id);
    const text = used?.inviterId
      ? t("invites.log.join", { user: member.id, code: used.code, inviter: used.inviterId, valid: inviteStats(member.guild.id, used.inviterId).valid, fake: fake ? t("invites.log.fake") : "" })
      : t("invites.log.unknown", { user: member.id });
    await channel.send({ content: text, allowedMentions: { parse: [] } }).catch(() => null);
  }
}

function onLeave(member: GuildMember | PartialGuildMember): void {
  db()
    .prepare("UPDATE invite_joins SET left_at = ? WHERE guild_id = ? AND user_id = ? AND left_at IS NULL")
    .run(Date.now(), member.guild.id, member.id);
}

const invites: Command = {
  module: "invites",
  data: new SlashCommandBuilder()
    .setName("invitations")
    .setDescription("Invitations d'un membre")
    .addUserOption((o) => o.setName("membre").setDescription("Membre (toi par défaut)")),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre") ?? interaction.user;
    const s = inviteStats(interaction.guildId, user.id, moduleConfig<InvitesConfig>(interaction.guildId, "invites").quickLeaveHours);
    await interaction.reply({ embeds: [embed().setThumbnail(user.displayAvatarURL()).setDescription(ctx.t("invites.stats", { user: user.username, ...s }))] });
  },
};

const top: Command = {
  module: "invites",
  data: new SlashCommandBuilder().setName("invitations-classement").setDescription("Classement des meilleurs recruteurs"),
  async execute(interaction, ctx) {
    const list = topInviters(interaction.guildId);
    const lines = list.map((r, i) => ctx.t("invites.top.line", { rank: i + 1, user: r.userId, valid: r.valid, total: r.total, left: r.left, fake: r.fake }));
    await interaction.reply({ embeds: [embed().setTitle(ctx.t("invites.top.title")).setDescription(lines.join("\n") || ctx.t("invites.top.empty"))], allowedMentions: { parse: [] } });
  },
};

export const invitesModule: BotModule = {
  id: "invites",
  name: "Invitations",
  description: "Qui a invité qui, classement des recruteurs, faux comptes et départs rapides.",
  toggleable: true,
  commands: [invites, top],
  events: [
    defineEvent({
      event: "clientReady",
      once: true,
      async run(client) {
        for (const guild of client.guilds.cache.values()) await refresh(guild);
        logger.info(`Invitations mises en cache pour ${cache.size} serveur(s)`);
        // Nouvel essai pour les serveurs pas encore disponibles au demarrage.
        setTimeout(async () => {
          for (const guild of client.guilds.cache.values()) if (!cache.has(guild.id)) await refresh(guild);
        }, 30_000);
      },
    }),
    defineEvent({ event: "inviteCreate", run: (_c, invite) => (invite.guild && "invites" in invite.guild ? refresh(invite.guild as Guild) : undefined) }),
    defineEvent({ event: "inviteDelete", run: (_c, invite) => (invite.guild && "invites" in invite.guild ? setTimeout(() => void refresh(invite.guild as Guild), 2000) : undefined) }),
    defineEvent({ event: "guildMemberAdd", run: (_c, member) => onJoin(member) }),
    defineEvent({ event: "guildMemberRemove", run: (_c, member) => onLeave(member) }),
  ],
  settings: {
    title: "Invitations",
    description: "Nécessite la permission « Gérer le serveur » pour lire les invitations. Commandes : <code>/invitations</code>, <code>/invitations-classement</code>.",
    fields: [
      { key: "logChannelId", type: "channel", label: "Salon où annoncer qui a invité chaque nouveau membre" },
      { key: "fakeAccountDays", type: "number", label: "Compte considéré comme faux s'il a moins de (jours)", min: 0, max: 365 },
      { key: "quickLeaveHours", type: "number", label: "Départ rapide si le membre part en moins de (heures)", min: 1, max: 720 },
    ],
  },
};
