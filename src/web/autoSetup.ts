/**
 * Configuration automatique d'un module depuis le panel : cree (ou reutilise) les salons et roles
 * necessaires, remplit uniquement les reglages vides, publie les panneaux manquants et active le module.
 * Rien n'est supprime ni ecrase : un reglage deja renseigne et toujours valide est garde tel quel.
 */
import { botName } from "../bot/brand";
import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits as P,
  type CategoryChannel,
  type Guild,
  type OverwriteResolvable,
  type Role,
  type TextChannel,
} from "discord.js";
import { contextFor } from "../bot/context";
import { getGuildConfig, moduleConfig, updateGuildConfig } from "../core/guildConfig";
import type { AppealsConfig } from "../modules/appeals";
import type { InvitesConfig } from "../modules/invites";
import type { RanksConfig } from "../modules/ranks";
import { config } from "../config";
import type { SuggestionsConfig } from "../modules/suggestions";
import type { WelcomeConfig } from "../modules/welcome";
import { applicationsPanel, type ApplicationsConfig } from "../modules/applications";
import { ticketPanel, type TicketsConfig } from "../modules/tickets";
import { gateAllChannels, verificationPanel } from "../modules/verification";

export interface SetupReport {
  created: string[];
  reused: string[];
  configured: string[];
  notes: string[];
}

/** Permissions qui designent un role de staff (moderateurs, admins). */
const STAFF_PERMS = P.Administrator | P.ManageGuild | P.ModerateMembers | P.KickMembers | P.BanMembers;

/** Roles de staff : roles non geres par une integration, hors @everyone, avec une permission de moderation. */
export function staffRoleIds(roles: { id: string; managed: boolean; permissions: bigint }[], everyoneId: string): string[] {
  return roles.filter((r) => r.id !== everyoneId && !r.managed && (r.permissions & STAFF_PERMS) !== 0n).map((r) => r.id);
}

const BOT_ALLOW = P.ViewChannel | P.SendMessages | P.EmbedLinks | P.AttachFiles | P.ReadMessageHistory | P.ManageMessages | P.CreatePublicThreads | P.SendMessagesInThreads;

function staffOf(guild: Guild): string[] {
  return staffRoleIds(
    guild.roles.cache.map((r) => ({ id: r.id, managed: r.managed, permissions: r.permissions.bitfield })),
    guild.id,
  );
}

/** Salon prive : invisible pour @everyone, ouvert a Nocturne et au staff. */
function privateOverwrites(guild: Guild): OverwriteResolvable[] {
  return [
    { id: guild.id, type: OverwriteType.Role, deny: P.ViewChannel },
    { id: guild.client.user.id, type: OverwriteType.Member, allow: BOT_ALLOW | P.ManageChannels | P.ManageRoles },
    ...staffOf(guild).map((id) => ({ id, type: OverwriteType.Role, allow: P.ViewChannel | P.SendMessages | P.ReadMessageHistory })),
  ];
}

/** Salon en lecture seule : tout le monde lit (et peut repondre dans les fils), seul Nocturne y poste. */
function readOnlyOverwrites(guild: Guild): OverwriteResolvable[] {
  return [
    { id: guild.id, type: OverwriteType.Role, allow: P.ViewChannel | P.ReadMessageHistory | P.SendMessagesInThreads, deny: P.SendMessages | P.CreatePublicThreads | P.CreatePrivateThreads },
    { id: guild.client.user.id, type: OverwriteType.Member, allow: BOT_ALLOW },
  ];
}

/** Salon de verification : tout le monde lit et ecrit (pour taper son code), sans fils ni fichiers. */
function verifyOverwrites(guild: Guild): OverwriteResolvable[] {
  return [
    { id: guild.id, type: OverwriteType.Role, allow: P.ViewChannel | P.ReadMessageHistory | P.SendMessages, deny: P.CreatePublicThreads | P.CreatePrivateThreads | P.AttachFiles | P.AddReactions },
    { id: guild.client.user.id, type: OverwriteType.Member, allow: BOT_ALLOW },
  ];
}

function textChannel(guild: Guild, id: string | null | undefined): TextChannel | null {
  const c = id ? guild.channels.cache.get(id) : null;
  return c && c.type === ChannelType.GuildText ? c : null;
}

/** Salon configure s'il existe encore, sinon un salon du meme nom, sinon un nouveau salon. */
async function ensureText(guild: Guild, report: SetupReport, current: string | null | undefined, name: string, overwrites: OverwriteResolvable[], parent?: string | null, topic?: string): Promise<TextChannel> {
  const existing = textChannel(guild, current) ?? guild.channels.cache.find((c): c is TextChannel => c.type === ChannelType.GuildText && c.name === name) ?? null;
  if (existing) {
    report.reused.push(`#${existing.name}`);
    return existing;
  }
  const created = await guild.channels.create({ name, type: ChannelType.GuildText, permissionOverwrites: overwrites, parent: parent ?? undefined, topic, reason: `Configuration automatique de ${botName()}` });
  report.created.push(`#${created.name}`);
  return created;
}

async function ensureCategory(guild: Guild, report: SetupReport, current: string | null | undefined, name: string): Promise<CategoryChannel> {
  const byId = current ? guild.channels.cache.get(current) : null;
  const existing =
    (byId?.type === ChannelType.GuildCategory ? byId : null) ??
    guild.channels.cache.find((c): c is CategoryChannel => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === name.toLowerCase()) ??
    null;
  if (existing) {
    report.reused.push(`catégorie ${existing.name}`);
    return existing;
  }
  const created = await guild.channels.create({ name, type: ChannelType.GuildCategory, permissionOverwrites: privateOverwrites(guild), reason: `Configuration automatique de ${botName()}` });
  report.created.push(`catégorie ${created.name}`);
  return created;
}

async function ensureRole(guild: Guild, report: SetupReport, current: string | null | undefined, name: string): Promise<Role> {
  const existing = (current ? guild.roles.cache.get(current) : undefined) ?? guild.roles.cache.find((r) => r.name === name && !r.managed);
  if (existing) {
    report.reused.push(`@${existing.name}`);
    if (!existing.editable) report.notes.push(`Le rôle @${existing.name} est au-dessus de ${botName()} : remonte le rôle de ${botName()} pour qu'il puisse le donner.`);
    return existing;
  }
  const created = await guild.roles.create({ name, permissions: [], reason: `Configuration automatique de ${botName()}` });
  report.created.push(`@${created.name}`);
  return created;
}

/** Vrai si un des derniers messages de Nocturne dans ce salon porte deja un bouton de ce panneau. */
async function hasPanel(channel: TextChannel, customIdPrefix: string): Promise<boolean> {
  const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  if (!messages) return false;
  return messages.some((m) => m.author.id === channel.client.user.id && JSON.stringify(m.components.map((c) => c.toJSON())).includes(`"custom_id":"${customIdPrefix}`));
}

/** Salon #logs prive partage par les modules qui n'ont besoin que d'un journal. */
async function logsChannel(guild: Guild, report: SetupReport): Promise<TextChannel> {
  const channels = getGuildConfig(guild.id).logs.channels;
  const current = Object.values(channels).find((id) => textChannel(guild, id));
  return ensureText(guild, report, current, "logs", privateOverwrites(guild), null, `Journal de ${botName()} : messages, membres, vocal, modération, serveur.`);
}

type Setup = (guild: Guild, report: SetupReport) => Promise<void>;

const SETUPS: Record<string, Setup> = {
  async logs(guild, report) {
    const ch = await logsChannel(guild, report);
    const current = getGuildConfig(guild.id).logs.channels;
    const patch: Record<string, string> = {};
    for (const [key, id] of Object.entries(current)) if (!textChannel(guild, id)) patch[key] = ch.id;
    if (Object.keys(patch).length) {
      updateGuildConfig(guild.id, { logs: { channels: patch } });
      report.configured.push(`logs ${Object.keys(patch).join(", ")} → #${ch.name}`);
    }
  },

  async verification(guild, report) {
    const cfg = getGuildConfig(guild.id).verification;
    const role = await ensureRole(guild, report, cfg.verifiedRoleId, "Vérifié");
    const ch = await ensureText(guild, report, cfg.channelId, "vérification", verifyOverwrites(guild), null, "Vérifie-toi pour accéder au serveur.");
    const mode = cfg.mode === "button" ? "captcha" : cfg.mode;
    updateGuildConfig(guild.id, { verification: { verifiedRoleId: role.id, channelId: ch.id, mode } });
    report.configured.push(`rôle vérifié @${role.name}, salon #${ch.name}, mode ${mode}`);
    if (mode === "captcha") {
      // Le code s'ecrit dans le salon : les membres doivent pouvoir y ecrire, Nocturne doit pouvoir supprimer.
      await ch.permissionOverwrites.edit(guild.id, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true }, { reason: "Captcha écrit dans le salon" });
      await ch.permissionOverwrites.edit(guild.client.user.id, { ViewChannel: true, SendMessages: true, ManageMessages: true, EmbedLinks: true, AttachFiles: true }, { reason: "Captcha écrit dans le salon" });
      if (ch.rateLimitPerUser < 3) await ch.setRateLimitPerUser(3, "Limite le spam de codes");
      const logs = getGuildConfig(guild.id).logs;
      if (!logs.ignoredChannels.includes(ch.id)) {
        updateGuildConfig(guild.id, { logs: { ignoredChannels: [...logs.ignoredChannels, ch.id] } });
        report.configured.push(`#${ch.name} exclu des logs (les codes supprimés n'y apparaissent pas)`);
      }
      report.configured.push(`les membres écrivent leur code dans #${ch.name}, leurs messages sont supprimés`);
    }
    if (!(await hasPanel(ch, "verify:"))) {
      await ch.send(verificationPanel(guild, contextFor(guild.id)));
      report.configured.push(`panneau publié dans #${ch.name}`);
    }
    // Blocage : les arrivants recoivent « Non verifie », qui ne voit que le salon de verification.
    // Les membres deja presents n'ont pas ce role : ils gardent leur acces.
    const unverified = await ensureRole(guild, report, cfg.unverifiedRoleId, "Non vérifié");
    updateGuildConfig(guild.id, { verification: { unverifiedRoleId: unverified.id } });
    const changed = await gateAllChannels(guild, unverified.id, ch.id);
    report.configured.push(`à l'arrivée : rôle @${unverified.name}, qui ne voit que #${ch.name} (${changed} salon(s) mis à jour)`);
    report.notes.push(
      `Les membres déjà présents gardent leur accès. Un rôle qui donne explicitement « Voir le salon » à un arrivant (rôle automatique par exemple) passe outre le blocage : donne ces rôles après la vérification.`,
    );
  },

  async welcome(guild, report) {
    const cfg = moduleConfig<WelcomeConfig>(guild.id, "welcome");
    const ch = await ensureText(guild, report, cfg.join.channelId, "bienvenue", readOnlyOverwrites(guild), null, "Arrivées et départs.");
    updateGuildConfig(guild.id, { welcome: { join: { channelId: textChannel(guild, cfg.join.channelId) ? cfg.join.channelId : ch.id }, leave: { channelId: textChannel(guild, cfg.leave.channelId) ? cfg.leave.channelId : ch.id } } });
    report.configured.push(`arrivées et départs → #${ch.name}`);
  },

  async suggestions(guild, report) {
    const cfg = moduleConfig<SuggestionsConfig>(guild.id, "suggestions");
    const ch = await ensureText(guild, report, cfg.channelId, "suggestions", readOnlyOverwrites(guild), null, "Propose tes idées avec +suggest.");
    updateGuildConfig(guild.id, { suggestions: { channelId: ch.id } });
    report.configured.push(`suggestions → #${ch.name}`);
  },

  async tickets(guild, report) {
    const cfg = getGuildConfig(guild.id).tickets as TicketsConfig;
    const category = await ensureCategory(guild, report, cfg.categories.find((c) => c.parentId)?.parentId, "Tickets");
    const logs = await ensureText(guild, report, cfg.logChannelId, "tickets-logs", privateOverwrites(guild), category.id, "Ouvertures, fermetures, transcripts et notes.");
    const staff = cfg.staffRoles.length ? cfg.staffRoles : staffOf(guild);
    const categories = cfg.categories.map((c) => ({ ...c, parentId: c.parentId && guild.channels.cache.has(c.parentId) ? c.parentId : category.id }));
    updateGuildConfig(guild.id, { tickets: { logChannelId: logs.id, staffRoles: staff, categories } });
    report.configured.push(`tickets ouverts dans « ${category.name} », logs → #${logs.name}, ${staff.length} rôle(s) staff`);
    const panelChannel = await ensureText(guild, report, null, "support", readOnlyOverwrites(guild), null, "Ouvre un ticket privé avec le staff.");
    if (!(await hasPanel(panelChannel, "tk:open"))) {
      await panelChannel.send(ticketPanel(getGuildConfig(guild.id).tickets as TicketsConfig, contextFor(guild.id)));
      report.configured.push(`panneau publié dans #${panelChannel.name}`);
    }
  },

  async applications(guild, report) {
    const cfg = getGuildConfig(guild.id).applications as ApplicationsConfig;
    const review = await ensureText(guild, report, cfg.forms.find((f) => f.reviewChannelId)?.reviewChannelId, "candidatures-staff", privateOverwrites(guild), null, "Candidatures à examiner.");
    const forms = cfg.forms.map((f) => ({ ...f, reviewChannelId: textChannel(guild, f.reviewChannelId) ? f.reviewChannelId : review.id }));
    updateGuildConfig(guild.id, { applications: { forms } });
    report.configured.push(`revue des candidatures → #${review.name}`);
    const panel = applicationsPanel(guild.id, contextFor(guild.id));
    if (!panel) return void report.notes.push("Aucun formulaire ouvert : le panneau n'a pas été publié.");
    const panelChannel = await ensureText(guild, report, null, "candidatures", readOnlyOverwrites(guild), null, "Postule pour rejoindre l'équipe.");
    if (!(await hasPanel(panelChannel, "app:open"))) {
      await panelChannel.send(panel);
      report.configured.push(`panneau publié dans #${panelChannel.name}`);
    }
  },

  async appeals(guild, report) {
    const cfg = moduleConfig<AppealsConfig>(guild.id, "appeals");
    const ch = await ensureText(guild, report, cfg.reviewChannelId, "appels", privateOverwrites(guild), null, "Appels de sanctions à examiner.");
    updateGuildConfig(guild.id, { appeals: { reviewChannelId: ch.id } });
    report.configured.push(`appels → #${ch.name}`);
  },

  async antiraid(guild, report) {
    const cfg = getGuildConfig(guild.id).antiraid;
    if (textChannel(guild, cfg.alertChannelId)) return void report.reused.push("salon d'alerte déjà réglé");
    const ch = await logsChannel(guild, report);
    updateGuildConfig(guild.id, { antiraid: { alertChannelId: ch.id } });
    report.configured.push(`alertes de raid → #${ch.name}`);
  },

  async invites(guild, report) {
    const cfg = moduleConfig<InvitesConfig>(guild.id, "invites");
    if (textChannel(guild, cfg.logChannelId)) return void report.reused.push("salon des invitations déjà réglé");
    const ch = await logsChannel(guild, report);
    updateGuildConfig(guild.id, { invites: { logChannelId: ch.id } });
    report.configured.push(`arrivées par invitation → #${ch.name}`);
  },

  /** Salon des rankups visible seulement par le proprietaire du serveur et le createur du bot. Les grades ne sont pas crees. */
  async ranks(guild, report) {
    const cfg = moduleConfig<RanksConfig>(guild.id, "ranks");
    const people = [guild.ownerId, ...config.ownerIds];
    const members = (await Promise.all([...new Set(people)].map((id) => guild.members.fetch(id).catch(() => null)))).filter((m) => m !== null);
    const overwrites: OverwriteResolvable[] = [
      { id: guild.id, type: OverwriteType.Role, deny: P.ViewChannel },
      { id: guild.client.user.id, type: OverwriteType.Member, allow: BOT_ALLOW },
      ...members.map((m) => ({ id: m.id, type: OverwriteType.Member, allow: P.ViewChannel | P.SendMessages | P.ReadMessageHistory })),
    ];
    const ch = await ensureText(guild, report, cfg.logChannelId, "rankup", overwrites, null, "Rankups, derank et fins de périodes d'essai du staff.");
    updateGuildConfig(guild.id, { ranks: { logChannelId: ch.id } });
    report.configured.push(`salon des rankups → #${ch.name}`);
    if (!(cfg.ladder ?? []).some((r) => r.roleId)) report.notes.push("Les grades ne sont pas créés : choisis les rôles du staff et leur rang dans la liste, puis enregistre.");
  },
};

/** Modules qui proposent le bouton « Configuration automatique ». */
export const SETUP_MODULES = new Set(Object.keys(SETUPS));

export async function runAutoSetup(guild: Guild, moduleId: string): Promise<SetupReport> {
  const setup = SETUPS[moduleId];
  if (!setup) throw new Error("Ce module n'a pas de configuration automatique.");
  const report: SetupReport = { created: [], reused: [], configured: [], notes: [] };
  await setup(guild, report);
  updateGuildConfig(guild.id, { modules: { [moduleId]: true } });
  report.configured.push("module activé");
  return report;
}
