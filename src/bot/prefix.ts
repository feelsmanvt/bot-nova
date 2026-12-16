/**
 * Commandes a prefixe « + » (ex : +ban @membre spam).
 *
 * Les commandes restent ecrites comme des commandes slash (SlashCommandBuilder + execute) : ce fichier
 * lit le message, retrouve les options declarees (membres, salons, roles, nombres...), verifie les
 * permissions que Discord verifiait pour les commandes slash, puis appelle execute() avec une
 * interaction simulee qui repond dans le salon.
 */
import crypto from "node:crypto";
import {
  ActionRowBuilder,
  ApplicationCommandOptionType,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionsBitField,
  type APIApplicationCommandOption,
  type ChatInputCommandInteraction,
  type GuildBasedChannel,
  type GuildMember,
  type Message,
  type ModalBuilder,
  type Role,
  type User,
} from "discord.js";
import { isModuleEnabled } from "../core/guildConfig";
import { logger } from "../core/logger";
import { contextFor } from "./context";
import { errorEmbed } from "./embeds";
import { runWithStyle } from "./embedStyle";
import type { Command, ComponentHandler } from "./types";
import { commands } from "./registry";
import { isBotOwner } from "./owners";

export const PREFIX = "+";

/** Les reponses « privees » (ephemeres) n'existent pas hors interaction : elles s'effacent apres ce delai. */
const EPHEMERAL_TTL = 30_000;

type Option = APIApplicationCommandOption & { required?: boolean; choices?: { name: string; value: string | number }[]; options?: Option[]; min_value?: number; max_value?: number; min_length?: number; max_length?: number };

// ---------------------------------------------------------------------------------------------
// Lecture du message
// ---------------------------------------------------------------------------------------------

export interface Token {
  /** Nom de l'option si ecrit « nom:valeur ». */
  name?: string;
  value: string;
  start: number;
  end: number;
}

/** Decoupe en mots ; « "deux mots" », « «deux mots» » et « nom:valeur » / « nom:"deux mots" » sont reconnus. */
export function tokenize(input: string): Token[] {
  const out: Token[] = [];
  const re = /(?:([\p{L}0-9_-]+):)?(?:"([^"]*)"|«\s*([^»]*?)\s*»|(\S+))/gu;
  for (const m of input.matchAll(re)) {
    const quoted = m[2] ?? m[3];
    out.push({ name: m[1]?.toLowerCase(), value: quoted ?? m[4] ?? "", start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

/** « +ban @x spam » -> { name: "ban", rest: "@x spam" } ; null si ce n'est pas une commande. */
export function parseCommandLine(content: string, prefix = PREFIX): { name: string; rest: string } | null {
  if (!content.startsWith(prefix)) return null;
  const m = content.slice(prefix.length).match(/^([\p{L}0-9_-]+)(?:\s+([\s\S]*))?$/u);
  if (!m) return null;
  return { name: m[1].toLowerCase(), rest: (m[2] ?? "").trim() };
}

const TYPE_LABEL: Partial<Record<ApplicationCommandOptionType, string>> = {
  [ApplicationCommandOptionType.User]: "membre",
  [ApplicationCommandOptionType.Channel]: "salon",
  [ApplicationCommandOptionType.Role]: "rôle",
  [ApplicationCommandOptionType.Integer]: "nombre",
  [ApplicationCommandOptionType.Number]: "nombre",
  [ApplicationCommandOptionType.Boolean]: "oui/non",
};

function optionsOf(command: Command): Option[] {
  return (command.data.toJSON().options ?? []) as Option[];
}

const isSub = (o: Option) => o.type === ApplicationCommandOptionType.Subcommand;

/** « +ban <membre> [supprimer_messages] [raison] » */
export function usageOf(command: Command, sub?: string): string[] {
  const opts = optionsOf(command);
  const line = (prefix: string, list: Option[]) => [prefix, ...list.map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`))].join(" ");
  const subs = opts.filter(isSub);
  if (!subs.length) return [line(`${PREFIX}${command.data.name}`, opts)];
  return subs.filter((s) => !sub || s.name === sub).map((s) => line(`${PREFIX}${command.data.name} ${s.name}`, s.options ?? []));
}

// ---------------------------------------------------------------------------------------------
// Valeurs des options
// ---------------------------------------------------------------------------------------------

type Resolved = { type: ApplicationCommandOptionType; value: string | number | boolean; user?: User; member?: GuildMember | null; channel?: GuildBasedChannel; role?: Role };

export class UsageError extends Error {}

const TRUE = new Set(["oui", "o", "yes", "y", "true", "vrai", "on", "1"]);
const FALSE = new Set(["non", "n", "no", "false", "faux", "off", "0"]);
const idOf = (raw: string, re: RegExp) => raw.match(re)?.[1] ?? (/^\d{17,20}$/.test(raw) ? raw : null);
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Valeur simple (texte, nombre, oui/non) ; null si le mot ne convient pas a ce type. */
export function parseScalar(option: Option, raw: string): string | number | boolean | null {
  switch (option.type) {
    case ApplicationCommandOptionType.Integer:
      if (!/^-?\d+$/.test(raw)) return null;
      return Number(raw);
    case ApplicationCommandOptionType.Number: {
      const n = Number(raw.replace(",", "."));
      return raw.trim() && Number.isFinite(n) ? n : null;
    }
    case ApplicationCommandOptionType.Boolean:
      return TRUE.has(fold(raw)) ? true : FALSE.has(fold(raw)) ? false : null;
    case ApplicationCommandOptionType.String: {
      if (!option.choices?.length) return raw;
      const c = option.choices.find((ch) => fold(String(ch.value)) === fold(raw) || fold(ch.name) === fold(raw));
      return c ? String(c.value) : null;
    }
    default:
      return raw;
  }
}

async function resolveOption(message: Message<true>, option: Option, raw: string): Promise<Resolved | null> {
  const guild = message.guild;
  const type = option.type;
  if (type === ApplicationCommandOptionType.User) {
    const id = idOf(raw, /^<@!?(\d{17,20})>$/);
    let member: GuildMember | null = null;
    if (id) member = await guild.members.fetch(id).catch(() => null);
    else {
      const q = raw.replace(/^@/, "");
      member =
        guild.members.cache.find((m) => [m.user.username, m.displayName, m.user.globalName ?? ""].some((n) => fold(n) === fold(q))) ??
        (await guild.members.fetch({ query: q, limit: 1 }).catch(() => null))?.first() ??
        null;
    }
    const user = member?.user ?? (id ? await message.client.users.fetch(id).catch(() => null) : null);
    return user ? { type, value: user.id, user, member } : null;
  }
  if (type === ApplicationCommandOptionType.Channel) {
    const id = idOf(raw, /^<#(\d{17,20})>$/);
    const channel = id ? guild.channels.cache.get(id) : guild.channels.cache.find((c) => fold(c.name) === fold(raw.replace(/^#/, "")));
    return channel ? { type, value: channel.id, channel } : null;
  }
  if (type === ApplicationCommandOptionType.Role) {
    const id = idOf(raw, /^<@&(\d{17,20})>$/);
    const role = id ? guild.roles.cache.get(id) : guild.roles.cache.find((r) => fold(r.name) === fold(raw.replace(/^@/, "")));
    return role ? { type, value: role.id, role } : null;
  }
  const value = parseScalar(option, raw);
  if (value === null) return null;
  if (typeof value === "number") {
    if (option.min_value !== undefined && value < option.min_value) throw new UsageError(`« ${option.name} » doit être au moins ${option.min_value}.`);
    if (option.max_value !== undefined && value > option.max_value) throw new UsageError(`« ${option.name} » doit être au plus ${option.max_value}.`);
  }
  if (typeof value === "string" && option.max_length !== undefined && value.length > option.max_length) throw new UsageError(`« ${option.name} » : ${option.max_length} caractères au plus.`);
  return { type, value };
}

/** Associe les mots du message aux options de la commande. */
export async function resolveArgs(message: Message<true>, options: Option[], rest: string): Promise<Map<string, Resolved>> {
  const tokens = tokenize(rest);
  const byName = new Map(options.map((o) => [o.name, o]));
  const named = tokens.filter((t) => t.name && byName.has(t.name));
  // « https://… » ou « 12:30 » ne sont pas des options nommees : on garde le mot entier.
  const positional = tokens.filter((t) => !(t.name && byName.has(t.name))).map((t) => (t.name ? { value: rest.slice(t.start, t.end), start: t.start, end: t.end } : t));
  const out = new Map<string, Resolved>();

  for (const t of named) {
    const option = byName.get(t.name!)!;
    const r = await resolveOption(message, option, t.value);
    if (!r) throw new UsageError(`Valeur invalide pour « ${option.name} » : ${t.value}`);
    out.set(option.name, r);
  }

  const remaining = options.filter((o) => !out.has(o.name));
  let i = 0;
  for (const [index, option] of remaining.entries()) {
    if (i >= positional.length) break;
    const isText = option.type === ApplicationCommandOptionType.String && !option.choices?.length;
    // Un texte libre sans autre texte libre apres lui prend toute la fin du message (ex : la raison).
    const laterText = remaining.slice(index + 1).some((o) => o.type === ApplicationCommandOptionType.String && !o.choices?.length);
    let raw: string;
    let used: number;
    if (isText && !laterText) {
      const last = positional.slice(i);
      const namedAfter = named.some((t) => t.start > last[0].start);
      raw = last.length === 1 ? last[0].value : namedAfter ? last.map((t) => rest.slice(t.start, t.end)).join(" ") : rest.slice(last[0].start).trim();
      used = last.length;
    } else {
      raw = positional[i].value;
      used = 1;
    }
    const r = await resolveOption(message, option, raw);
    if (!r) {
      // Option facultative qui ne correspond pas (ex : un nombre attendu, un mot donne) : on passe a la suivante.
      if (!option.required) continue;
      throw new UsageError(`${TYPE_LABEL[option.type] ? `${TYPE_LABEL[option.type]} introuvable` : "Valeur invalide"} pour « ${option.name} » : ${raw}`);
    }
    out.set(option.name, r);
    i += used;
  }
  const missing = options.filter((o) => o.required && !out.has(o.name));
  if (missing.length) throw new UsageError(`Il manque : ${missing.map((o) => `« ${o.name} »`).join(", ")}.`);
  // Mots qu'aucune option n'a pris (ex : « +userinfo nomInconnu ») : on le dit plutot que de les ignorer.
  if (options.length && i < positional.length) throw new UsageError(`Je n'ai pas compris : « ${positional.slice(i).map((t) => t.value).join(" ")} » (membre, salon ou valeur introuvable).`);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Interaction simulee
// ---------------------------------------------------------------------------------------------

/** Formulaires (modals) en attente : un message ne peut pas ouvrir de formulaire, un bouton si. */
const pendingModals = new Map<string, { userId: string; modal: ModalBuilder; expires: number }>();

type Payload = string | (Record<string, unknown> & { flags?: unknown; ephemeral?: boolean; withResponse?: boolean; fetchReply?: boolean });

function flagBits(flags: unknown): bigint {
  if (flags === undefined || flags === null) return 0n;
  try {
    return Array.isArray(flags) ? flags.reduce((acc: bigint, f) => acc | BigInt(f as never), 0n) : BigInt(flags as never);
  } catch {
    return 0n;
  }
}

function isEphemeral(p: Payload): boolean {
  if (typeof p === "string") return false;
  return !!p.ephemeral || (flagBits(p.flags) & BigInt(MessageFlags.Ephemeral)) !== 0n;
}

/** Retire ce qui n'existe que pour les interactions ; garde les drapeaux valables pour un message. */
function toMessagePayload(p: Payload): Record<string, unknown> {
  if (typeof p === "string") return { content: p };
  const { flags, ephemeral: _e, withResponse: _w, fetchReply: _f, ...rest } = p;
  const bits = flagBits(flags);
  let kept = 0;
  for (const f of [MessageFlags.SuppressEmbeds, MessageFlags.SuppressNotifications, MessageFlags.IsComponentsV2]) if (bits & BigInt(f)) kept |= f;
  return kept ? { ...rest, flags: kept } : rest;
}

class PrefixInteraction {
  readonly id = crypto.randomBytes(8).toString("hex");
  readonly token = this.id;
  readonly createdTimestamp = Date.now();
  replied = false;
  deferred = false;
  ephemeral = false;
  private replyMessage: Message | null = null;

  constructor(
    readonly message: Message<true>,
    readonly commandName: string,
    readonly options: PrefixOptions,
  ) {}

  get guild() { return this.message.guild; }
  get guildId() { return this.message.guildId; }
  get channel() { return this.message.channel; }
  get channelId() { return this.message.channelId; }
  get user() { return this.message.author; }
  get member() { return this.message.member!; }
  get client() { return this.message.client; }
  get locale() { return this.message.guild.preferredLocale; }
  get guildLocale() { return this.message.guild.preferredLocale; }
  get appPermissions() { return this.message.guild.members.me?.permissionsIn(this.message.channel) ?? new PermissionsBitField(0n); }
  get memberPermissions() { return this.message.member?.permissions ?? null; }
  inGuild() { return true; }
  inCachedGuild() { return true; }
  isChatInputCommand() { return true; }
  isCommand() { return true; }
  isRepliable() { return true; }
  isButton() { return false; }
  isModalSubmit() { return false; }
  isStringSelectMenu() { return false; }
  isMessageComponent() { return false; }

  private async send(p: Payload, asReply: boolean): Promise<Message> {
    const ephemeral = isEphemeral(p) || (asReply && this.ephemeral);
    const body = toMessagePayload(p);
    const sent = asReply
      ? await this.message.reply({ ...body, failIfNotExists: false } as never)
      : await this.message.channel.send(body as never);
    if (ephemeral) setTimeout(() => void sent.delete().catch(() => null), EPHEMERAL_TTL).unref();
    return sent;
  }

  async reply(p: Payload) {
    this.ephemeral = isEphemeral(p);
    this.replyMessage = await this.send(p, true);
    this.replied = true;
    return typeof p !== "string" && p.withResponse ? { resource: { message: this.replyMessage } } : this.replyMessage;
  }

  async deferReply(p?: Payload) {
    this.ephemeral = p ? isEphemeral(p) : false;
    this.deferred = true;
    await this.message.channel.sendTyping().catch(() => null);
    return undefined;
  }

  async editReply(p: Payload) {
    if (this.replyMessage) {
      const body = toMessagePayload(p);
      delete (body as { flags?: unknown }).flags;
      this.replyMessage = await this.replyMessage.edit(body as never);
    } else {
      this.replyMessage = await this.send(p, true);
    }
    this.replied = true;
    return this.replyMessage;
  }

  async followUp(p: Payload) {
    return this.send(p, true);
  }

  async fetchReply() {
    return this.replyMessage;
  }

  async deleteReply() {
    await this.replyMessage?.delete().catch(() => null);
    this.replyMessage = null;
  }

  async showModal(modal: ModalBuilder) {
    const key = crypto.randomBytes(8).toString("hex");
    pendingModals.set(key, { userId: this.user.id, modal, expires: Date.now() + 15 * 60_000 });
    for (const [k, v] of pendingModals) if (v.expires < Date.now()) pendingModals.delete(k);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`pfxm:${key}`).setLabel("Ouvrir le formulaire").setEmoji("📝").setStyle(ButtonStyle.Primary));
    this.replyMessage = await this.message.reply({ content: "Clique pour remplir le formulaire.", components: [row], failIfNotExists: false } as never);
    this.replied = true;
    return undefined;
  }
}

/** Equivalent de interaction.options pour les commandes a prefixe. */
export class PrefixOptions {
  constructor(
    private readonly values: Map<string, Resolved>,
    private readonly subcommand: string | null,
  ) {}

  private get(name: string, required = false): Resolved | null {
    const v = this.values.get(name) ?? null;
    if (!v && required) throw new UsageError(`Il manque « ${name} ».`);
    return v;
  }
  getSubcommand(required = true): string | null {
    if (!this.subcommand && required) throw new UsageError("Sous-commande manquante.");
    return this.subcommand;
  }
  getSubcommandGroup(): string | null {
    return null;
  }
  getString(name: string, required = false): string | null {
    const v = this.get(name, required);
    return v ? String(v.value) : null;
  }
  getInteger(name: string, required = false): number | null {
    const v = this.get(name, required);
    return v ? Number(v.value) : null;
  }
  getNumber(name: string, required = false): number | null {
    return this.getInteger(name, required);
  }
  getBoolean(name: string, required = false): boolean | null {
    const v = this.get(name, required);
    return v ? Boolean(v.value) : null;
  }
  getUser(name: string, required = false): User | null {
    return this.get(name, required)?.user ?? null;
  }
  getMember(name: string): GuildMember | null {
    return this.values.get(name)?.member ?? null;
  }
  getChannel(name: string, required = false): GuildBasedChannel | null {
    return this.get(name, required)?.channel ?? null;
  }
  getRole(name: string, required = false): Role | null {
    return this.get(name, required)?.role ?? null;
  }
}

// ---------------------------------------------------------------------------------------------
// Point d'entree
// ---------------------------------------------------------------------------------------------

async function replyError(message: Message<true>, text: string): Promise<void> {
  const sent = await message.reply({ embeds: [errorEmbed(text)], failIfNotExists: false }).catch(() => null);
  if (sent) setTimeout(() => void sent.delete().catch(() => null), EPHEMERAL_TTL).unref();
}

/** Traite un message « +commande ... ». Renvoie vrai si c'etait une commande connue. */
export async function handlePrefixMessage(message: Message): Promise<boolean> {
  if (!message.inGuild() || message.author.bot || message.system || !message.member) return false;
  const parsed = parseCommandLine(message.content);
  if (!parsed) return false;
  const command = commands.get(parsed.name);
  if (!command) return false;
  const ctx = contextFor(message.guildId);

  if (command.module !== "core" && !isModuleEnabled(message.guildId, command.module)) {
    await replyError(message, ctx.t("common.moduleDisabled", { module: ctx.t(`module.${command.module}`) }));
    return true;
  }

  // Discord verifiait ces permissions pour les commandes slash : on les verifie nous-memes.
  const json = command.data.toJSON();
  const required = json.default_member_permissions;
  if (required !== undefined && required !== null && !isBotOwner(message.author.id) && !message.member.permissions.has(BigInt(required)) && !(command.orPermission && message.member.permissions.has(command.orPermission))) {
    const names = new PermissionsBitField(BigInt(required)).toArray().join(", ");
    await replyError(message, `Tu n'as pas la permission d'utiliser cette commande (${names}).`);
    return true;
  }

  let rest = parsed.rest;
  let options = optionsOf(command);
  let sub: string | null = null;
  const subs = options.filter(isSub);
  if (subs.length) {
    const first = tokenize(rest)[0];
    const found = first && subs.find((s) => fold(s.name) === fold(first.value));
    if (!found) {
      await replyError(message, `Précise une action :\n${usageOf(command).map((u) => `\`${u}\``).join("\n")}`);
      return true;
    }
    sub = found.name;
    options = found.options ?? [];
    rest = rest.slice(first.end).trim();
  }

  let values: Map<string, Resolved>;
  try {
    values = await resolveArgs(message, options, rest);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    await replyError(message, `${err.message}\nUtilisation : ${usageOf(command, sub ?? undefined).map((u) => `\`${u}\``).join("\n")}`);
    return true;
  }

  const interaction = new PrefixInteraction(message, command.data.name, new PrefixOptions(values, sub));
  try {
    await runWithStyle({ command: command.data.name, user: message.author }, () => command.execute(interaction as unknown as ChatInputCommandInteraction<"cached">, ctx));
  } catch (err) {
    if (err instanceof UsageError) {
      await replyError(message, `${err.message}\nUtilisation : ${usageOf(command, sub ?? undefined).map((u) => `\`${u}\``).join("\n")}`);
      return true;
    }
    logger.error(`Commande ${PREFIX}${command.data.name} :`, err);
    await replyError(message, ctx.t("common.error"));
  }
  return true;
}

/** Bouton « Ouvrir le formulaire » des commandes a prefixe. */
export const prefixModalButton: ComponentHandler = {
  prefix: "pfxm",
  module: "core",
  async handle(interaction, _ctx, [key]) {
    if (!interaction.isButton()) return;
    const pending = pendingModals.get(key);
    if (!pending || pending.expires < Date.now()) {
      return interaction.reply({ embeds: [errorEmbed("Ce formulaire a expiré : relance la commande.")], flags: MessageFlags.Ephemeral });
    }
    if (pending.userId !== interaction.user.id) {
      return interaction.reply({ embeds: [errorEmbed("Ce formulaire n'est pas pour toi.")], flags: MessageFlags.Ephemeral });
    }
    pendingModals.delete(key);
    await interaction.showModal(pending.modal);
    await interaction.message.delete().catch(() => null);
  },
};
