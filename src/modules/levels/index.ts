import crypto from "node:crypto";
import { AttachmentBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type Client, type Guild, type GuildMember, type Message } from "discord.js";
import { config } from "../../config";
import { isModuleEnabled } from "../../core/guildConfig";
import { renderRankCard } from "../../core/images";
import { logger } from "../../core/logger";
import { registerStrings } from "../../i18n";
import { contextFor } from "../../bot/context";
import { embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";
import { progressQuest } from "../quests/service";
import { levelsConfig, xpAllowed, type LevelsConfig } from "./config";
import { addXp, getLevel, leaderboard, levelFromXp, prestigeReset, rankOf, totalXpForLevel } from "./service";

registerStrings({
  fr: {
    "module.levels": "Niveaux",
    "levels.top.title": "🏆 Classement — niveaux",
    "levels.top.empty": "Personne n'a encore d'XP.",
    "levels.top.line": "{medal} <@{user}> — niveau **{level}**{prestige} · {xp} XP",
    "levels.top.web": "Classement complet : {url}",
    "levels.prestige.done": "✦ {user} passe au prestige **{prestige}** ! Retour au niveau 0.",
    "levels.prestige.disabled": "Le prestige n'est pas activé sur ce serveur.",
    "levels.prestige.notYet": "Il faut atteindre le niveau {level} pour passer au prestige (tu es niveau {current}).",
    "levels.xp.done": "XP de {user} : {xp} (niveau {level}).",
    "levels.reason.reward": "Récompense de niveau",
  },
  en: {
    "module.levels": "Levels",
    "levels.top.title": "🏆 Leaderboard — levels",
    "levels.top.empty": "Nobody has XP yet.",
    "levels.top.line": "{medal} <@{user}> — level **{level}**{prestige} · {xp} XP",
    "levels.top.web": "Full leaderboard: {url}",
    "levels.prestige.done": "✦ {user} reached prestige **{prestige}**! Back to level 0.",
    "levels.prestige.disabled": "Prestige is not enabled on this server.",
    "levels.prestige.notYet": "You need level {level} to prestige (you are level {current}).",
    "levels.xp.done": "{user}'s XP: {xp} (level {level}).",
    "levels.reason.reward": "Level reward",
  },
  es: {
    "module.levels": "Niveles",
    "levels.top.title": "🏆 Clasificación — niveles",
    "levels.top.empty": "Nadie tiene XP todavía.",
    "levels.top.line": "{medal} <@{user}> — nivel **{level}**{prestige} · {xp} XP",
    "levels.top.web": "Clasificación completa: {url}",
    "levels.prestige.done": "✦ ¡{user} alcanza el prestigio **{prestige}**! Vuelve al nivel 0.",
    "levels.prestige.disabled": "El prestigio no está activado en este servidor.",
    "levels.prestige.notYet": "Necesitas el nivel {level} para el prestigio (estás en el nivel {current}).",
    "levels.xp.done": "XP de {user}: {xp} (nivel {level}).",
    "levels.reason.reward": "Recompensa de nivel",
  },
});

/** Multiplicateur d'XP : le plus eleve parmi les roles du membre (1 par defaut). */
export function multiplierFor(roleIds: string[], multipliers: LevelsConfig["multipliers"]): number {
  return multipliers.filter((m) => m.roleId && roleIds.includes(m.roleId)).reduce((max, m) => Math.max(max, m.multiplier), 1);
}

/** Roles-recompenses a posseder pour un niveau donne. */
export function rewardRolesFor(level: number, rewards: LevelsConfig["rewards"], stack: boolean): string[] {
  const reached = rewards.filter((r) => r.roleId && r.level <= level).sort((a, b) => a.level - b.level);
  if (stack) return reached.map((r) => r.roleId!);
  return reached.length ? [reached[reached.length - 1].roleId!] : [];
}

function excluded(member: GuildMember, channelIds: (string | null | undefined)[], cfg: LevelsConfig): boolean {
  return !xpAllowed(channelIds, [...member.roles.cache.keys()], cfg);
}

async function applyRewards(member: GuildMember, level: number, cfg: LevelsConfig): Promise<void> {
  const want = new Set(rewardRolesFor(level, cfg.rewards, cfg.stackRewards).filter((id) => member.guild.roles.cache.get(id)?.editable));
  const all = cfg.rewards.map((r) => r.roleId).filter((id): id is string => !!id);
  const reason = contextFor(member.guild.id).t("levels.reason.reward");
  const toAdd = [...want].filter((id) => !member.roles.cache.has(id));
  const toRemove = all.filter((id) => !want.has(id) && member.roles.cache.has(id) && member.guild.roles.cache.get(id)?.editable);
  if (toAdd.length) await member.roles.add(toAdd, reason).catch(() => null);
  if (toRemove.length) await member.roles.remove(toRemove, reason).catch(() => null);
}

async function announce(member: GuildMember, level: number, cfg: LevelsConfig, source: Message | null): Promise<void> {
  if (cfg.announce.mode === "off") return;
  const text = cfg.announce.message.replace(/\{user\}/g, `<@${member.id}>`).replace(/\{level\}/g, String(level)).replace(/\{user\.name\}/g, member.displayName);
  if (cfg.announce.mode === "dm") {
    await member.send(text).catch(() => null);
    return;
  }
  const channel = cfg.announce.mode === "channel" && cfg.announce.channelId ? member.guild.channels.cache.get(cfg.announce.channelId) : source?.channel;
  if (channel?.isTextBased() && "send" in channel) await channel.send({ content: text, allowedMentions: { users: [member.id] } }).catch(() => null);
}

/** Ajoute de l'XP a un membre et gere passage de niveau, recompenses et annonce. */
export async function grantXp(member: GuildMember, amount: number, source: Message | null, extra: { messages?: number; voiceMinutes?: number; at?: number } = {}): Promise<void> {
  const cfg = levelsConfig(member.guild.id);
  const result = addXp(member.guild.id, member.id, amount, cfg.formula, extra);
  if (result.after > result.before) {
    await applyRewards(member, result.after, cfg);
    await announce(member, result.after, cfg, source);
  }
}

async function onMessage(message: Message): Promise<void> {
  if (!message.inGuild() || message.author.bot || !message.member || !isModuleEnabled(message.guildId, "levels")) return;
  const cfg = levelsConfig(message.guildId);
  progressQuest(message.guild, message.author.id, "messages", 1);
  if (excluded(message.member, [message.channelId, message.channel.isThread() ? message.channel.parentId : null], cfg)) return;
  const now = Date.now();
  const row = getLevel(message.guildId, message.author.id);
  if (now - row.lastXpAt < cfg.cooldownSeconds * 1000) {
    addXp(message.guildId, message.author.id, 0, cfg.formula, { messages: 1 });
    return;
  }
  const base = crypto.randomInt(Math.min(cfg.messageXpMin, cfg.messageXpMax), Math.max(cfg.messageXpMin, cfg.messageXpMax) + 1);
  const amount = Math.round(base * multiplierFor([...message.member.roles.cache.keys()], cfg.multipliers));
  await grantXp(message.member, amount, message, { messages: 1, at: now });
}

/** Membre eligible a l'XP vocale : ni bot, ni muet/sourd (anti-AFK), pas seul, pas dans le salon AFK. */
export function voiceEligible(
  state: { selfMute: boolean; selfDeaf: boolean; serverMute: boolean; serverDeaf: boolean; isAfkChannel: boolean },
  humansInChannel: number,
  antiAfk: boolean,
): boolean {
  if (state.isAfkChannel) return false;
  if (!antiAfk) return true;
  return !state.selfMute && !state.selfDeaf && !state.serverMute && !state.serverDeaf && humansInChannel >= 2;
}

async function voiceTick(client: Client): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    if (!isModuleEnabled(guild.id, "levels")) continue;
    const cfg = levelsConfig(guild.id);
    if (cfg.voiceXpPerMinute <= 0) continue;
    for (const state of guild.voiceStates.cache.values()) {
      const member = state.member;
      if (!member || member.user.bot || !state.channel) continue;
      const humans = state.channel.members.filter((m) => !m.user.bot).size;
      const eligible = voiceEligible(
        { selfMute: !!state.selfMute, selfDeaf: !!state.selfDeaf, serverMute: !!state.serverMute, serverDeaf: !!state.serverDeaf, isAfkChannel: state.channelId === guild.afkChannelId },
        humans,
        cfg.voiceAntiAfk,
      );
      if (!eligible || excluded(member, [state.channel.id], cfg)) continue;
      progressQuest(guild, member.id, "voice", 1);
      const amount = Math.round(cfg.voiceXpPerMinute * multiplierFor([...member.roles.cache.keys()], cfg.multipliers));
      await grantXp(member, amount, null, { voiceMinutes: 1 }).catch((e) => logger.warn("XP vocale :", e.message));
    }
  }
}

async function rankCard(guild: Guild, member: GuildMember) {
  const cfg = levelsConfig(guild.id);
  const row = getLevel(guild.id, member.id);
  const { level, current, needed } = levelFromXp(row.xp, cfg.formula);
  const png = await renderRankCard({
    avatarUrl: member.displayAvatarURL({ extension: "png", size: 256 }),
    username: member.displayName,
    level,
    rank: rankOf(guild.id, member.id),
    current,
    needed,
    totalXp: row.xp,
    prestige: row.prestige,
    accent: cfg.card.color,
    backgroundUrl: cfg.card.background || null,
  });
  return new AttachmentBuilder(png, { name: "rang.png" });
}

const rank: Command = {
  module: "levels",
  data: new SlashCommandBuilder()
    .setName("rank")
    .setDescription("Carte de niveau")
    .addUserOption((o) => o.setName("membre").setDescription("Membre (toi par défaut)")),
  async execute(interaction) {
    await interaction.deferReply();
    const member = interaction.options.getMember("membre") ?? interaction.member;
    await interaction.editReply({ files: [await rankCard(interaction.guild, member)] });
  },
};

const top: Command = {
  module: "levels",
  data: new SlashCommandBuilder().setName("leaderboard").setDescription("Classement des niveaux"),
  async execute(interaction, ctx) {
    const medals = ["🥇", "🥈", "🥉"];
    const lines = leaderboard(interaction.guildId, 10).map((r, i) =>
      ctx.t("levels.top.line", { medal: medals[i] ?? `**${i + 1}.**`, user: r.userId, level: r.level, prestige: r.prestige ? ` ✦${r.prestige}` : "", xp: r.xp.toLocaleString("fr-FR") }),
    );
    const url = `${config.web.panelUrl}/leaderboard/${interaction.guildId}`;
    await interaction.reply({
      embeds: [embed().setTitle(ctx.t("levels.top.title")).setDescription(`${lines.join("\n") || ctx.t("levels.top.empty")}\n\n${ctx.t("levels.top.web", { url })}`)],
      allowedMentions: { parse: [] },
    });
  },
};

const prestige: Command = {
  module: "levels",
  data: new SlashCommandBuilder().setName("prestige").setDescription("Remettre ton niveau à zéro contre un rang de prestige"),
  async execute(interaction, ctx) {
    const cfg = levelsConfig(interaction.guildId);
    if (!cfg.prestige.enabled) return interaction.reply({ embeds: [errorEmbed(ctx.t("levels.prestige.disabled"))], flags: MessageFlags.Ephemeral });
    const row = getLevel(interaction.guildId, interaction.user.id);
    if (row.level < cfg.prestige.maxLevel) return interaction.reply({ embeds: [errorEmbed(ctx.t("levels.prestige.notYet", { level: cfg.prestige.maxLevel, current: row.level }))], flags: MessageFlags.Ephemeral });
    const p = prestigeReset(interaction.guildId, interaction.user.id);
    await applyRewards(interaction.member, 0, cfg);
    if (cfg.prestige.roleId && interaction.guild.roles.cache.get(cfg.prestige.roleId)?.editable) await interaction.member.roles.add(cfg.prestige.roleId).catch(() => null);
    await interaction.reply({ embeds: [successEmbed(ctx.t("levels.prestige.done", { user: `<@${interaction.user.id}>`, prestige: p }))] });
  },
};

const xpAdmin: Command = {
  module: "levels",
  data: new SlashCommandBuilder()
    .setName("xp")
    .setDescription("Gérer l'XP d'un membre (staff)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((o) =>
      o
        .setName("action")
        .setDescription("Action")
        .setRequired(true)
        .addChoices({ name: "Ajouter", value: "add" }, { name: "Retirer", value: "remove" }, { name: "Définir le niveau", value: "level" }),
    )
    .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true))
    .addIntegerOption((o) => o.setName("valeur").setDescription("XP ou niveau").setRequired(true).setMinValue(0).setMaxValue(10_000_000)),
  async execute(interaction, ctx) {
    const member = interaction.options.getMember("membre");
    if (!member) return interaction.reply({ embeds: [errorEmbed(ctx.t("mod.error.notMember"))], flags: MessageFlags.Ephemeral });
    const cfg = levelsConfig(interaction.guildId);
    const value = interaction.options.getInteger("valeur", true);
    const action = interaction.options.getString("action", true);
    const current = getLevel(interaction.guildId, member.id).xp;
    const delta = action === "add" ? value : action === "remove" ? -value : totalXpForLevel(value, cfg.formula) - current;
    const result = addXp(interaction.guildId, member.id, delta, cfg.formula);
    await applyRewards(member, result.after, cfg);
    await interaction.reply({ embeds: [successEmbed(ctx.t("levels.xp.done", { user: `<@${member.id}>`, xp: result.xp, level: result.after }))], flags: MessageFlags.Ephemeral });
  },
};

let voiceTimer: NodeJS.Timeout | null = null;

export const levelsModule: BotModule = {
  id: "levels",
  name: "Niveaux",
  description: "XP par message et en vocal (anti-AFK), paliers de rôles, prestige, carte /rank et classement web.",
  toggleable: true,
  commands: [rank, top, prestige, xpAdmin],
  events: [
    defineEvent({ event: "messageCreate", run: (_c, message) => onMessage(message) }),
    defineEvent({
      event: "clientReady",
      once: true,
      run(client) {
        if (!voiceTimer) voiceTimer = setInterval(() => void voiceTick(client), 60_000);
      },
    }),
  ],
  settings: {
    title: "Niveaux & XP",
    description: "Commandes : <code>/rank</code>, <code>/leaderboard</code>, <code>/prestige</code>, <code>/xp</code> (staff). Classement public : <a href=\"/leaderboard\">/leaderboard/{serveur}</a>.",
    fields: [
      { key: "messageXpMin", type: "number", label: "XP minimum par message", min: 0, max: 1000 },
      { key: "messageXpMax", type: "number", label: "XP maximum par message", min: 0, max: 1000 },
      { key: "cooldownSeconds", type: "number", label: "Délai entre deux gains d'XP (secondes)", min: 0, max: 3600 },
      { key: "voiceXpPerMinute", type: "number", label: "XP par minute en vocal (0 = désactivé)", min: 0, max: 1000 },
      { key: "voiceAntiAfk", type: "bool", label: "Anti-AFK : pas d'XP vocale si muet, sourd ou seul" },
      { key: "excludedChannels", type: "channels", label: "Salons {mode} gain d'XP", modeKey: "channelsMode", hint: "⇄ pour choisir : sans XP dans ces salons, ou XP uniquement dans ces salons. Liste vide = tous les salons." },
      { key: "excludedRoles", type: "roles", label: "Rôles {mode} gain d'XP", modeKey: "rolesMode", hint: "⇄ pour choisir : ces rôles ne gagnent pas d'XP, ou seuls ces rôles en gagnent. Liste vide = tout le monde." },
      {
        key: "multipliers",
        type: "list",
        label: "Multiplicateurs d'XP par rôle (le plus élevé s'applique)",
        max: 20,
        fields: [
          { key: "roleId", type: "role", label: "Rôle" },
          { key: "multiplier", type: "number", label: "Multiplicateur (ex : 1.5)", min: 0, max: 10 },
        ],
      },
      {
        key: "formula",
        type: "group",
        label: "Formule : XP pour passer au niveau suivant = a × niveau² + b × niveau + c",
        fields: [
          { key: "a", type: "number", label: "a", min: 0, max: 10000 },
          { key: "b", type: "number", label: "b", min: 0, max: 100000 },
          { key: "c", type: "number", label: "c", min: 1, max: 1000000 },
        ],
      },
      {
        key: "rewards",
        type: "list",
        label: "Rôles-récompenses par palier",
        max: 50,
        fields: [
          { key: "level", type: "number", label: "Niveau", min: 1, max: 1000 },
          { key: "roleId", type: "role", label: "Rôle" },
        ],
      },
      { key: "stackRewards", type: "bool", label: "Cumuler les rôles-récompenses (sinon seul le plus haut est gardé)" },
      {
        key: "announce",
        type: "group",
        label: "Annonce de passage de niveau",
        fields: [
          {
            key: "mode",
            type: "select",
            label: "Où annoncer",
            options: [
              ["same", "Dans le salon du message"],
              ["channel", "Dans un salon dédié"],
              ["dm", "En message privé"],
              ["off", "Ne pas annoncer"],
            ],
          },
          { key: "channelId", type: "channel", label: "Salon dédié" },
          { key: "message", type: "textarea", label: "Message", hint: "{user} {user.name} {level}" },
        ],
      },
      {
        key: "prestige",
        type: "group",
        label: "Prestige",
        fields: [
          { key: "enabled", type: "bool", label: "Activer /prestige" },
          { key: "maxLevel", type: "number", label: "Niveau requis", min: 1, max: 1000 },
          { key: "roleId", type: "role", label: "Rôle donné à chaque prestige" },
        ],
      },
      {
        key: "card",
        type: "group",
        label: "Carte /rank",
        fields: [
          { key: "color", type: "color", label: "Couleur d'accent" },
          { key: "background", type: "text", label: "Image de fond (URL, optionnel)" },
        ],
      },
    ],
  },
};
