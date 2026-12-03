import type { Message } from "discord.js";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { passesFilter, type FilterMode } from "../../core/filters";
import { argsVars, memberVars, renderTemplate } from "../../core/template";
import { registerStrings } from "../../i18n";
import { embed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";

export interface CustomCommand {
  name: string;
  response: string;
  useEmbed: boolean;
  deleteTrigger: boolean;
  allowedRoles: string[];
  /** "include" (defaut) : reservee a ces roles ; "exclude" : interdite a ces roles. */
  allowedRolesMode?: FilterMode;
}

export interface CustomCommandsConfig {
  prefix: string;
  commands: CustomCommand[];
}

registerModuleDefaults(
  "customcommands",
  {
    prefix: "!",
    commands: [{ name: "regles", response: "📜 {user}, les règles sont dans le salon dédié. Bonne nuit sur {server} 🌙", useEmbed: true, deleteTrigger: false, allowedRoles: [] }],
  } satisfies CustomCommandsConfig,
);

registerStrings({ fr: { "module.customcommands": "Commandes perso" }, en: { "module.customcommands": "Custom commands" }, es: { "module.customcommands": "Comandos personalizados" } });

/** Decoupe "!nom arg1 arg2" ; null si le message ne commence pas par le prefixe. */
export function parseTrigger(content: string, prefix: string): { name: string; args: string[] } | null {
  if (!prefix || !content.startsWith(prefix)) return null;
  const [name, ...args] = content.slice(prefix.length).trim().split(/\s+/);
  return name ? { name: name.toLowerCase(), args } : null;
}

async function onMessage(message: Message): Promise<void> {
  if (!message.inGuild() || message.author.bot || !message.member || !isModuleEnabled(message.guildId, "customcommands")) return;
  const cfg = moduleConfig<CustomCommandsConfig>(message.guildId, "customcommands");
  const trigger = parseTrigger(message.content, cfg.prefix);
  if (!trigger) return;
  const command = cfg.commands.find((c) => c.name.toLowerCase() === trigger.name);
  if (!command) return;
  if (!passesFilter([...message.member.roles.cache.keys()], command.allowedRoles, command.allowedRolesMode, "include")) return;
  const text = renderTemplate(command.response, { ...memberVars(message.member), ...argsVars(trigger.args), channel: `<#${message.channelId}>` }).slice(0, 2000);
  const payload = command.useEmbed ? { embeds: [embed().setDescription(text)] } : { content: text };
  await message.channel.send({ ...payload, allowedMentions: { users: [message.author.id] } }).catch(() => null);
  if (command.deleteTrigger) await message.delete().catch(() => null);
}

export const customCommandsModule: BotModule = {
  id: "customcommands",
  name: "Commandes perso",
  description: "Commandes texte personnalisées avec variables ({user}, {server}, {args}, {random:…}).",
  toggleable: true,
  commands: [],
  events: [defineEvent({ event: "messageCreate", run: (_c, message) => onMessage(message) })],
  settings: {
    title: "Commandes personnalisées",
    description: "Exemple : <code>!regles</code>. Variables : {user} {user.name} {user.id} {server} {count} {channel} {args} {args.1} {random:a|b|c}.",
    fields: [
      { key: "prefix", type: "text", label: "Préfixe", max: 5 },
      {
        key: "commands",
        type: "list",
        label: "Commandes",
        max: 100,
        fields: [
          { key: "name", type: "text", label: "Nom (sans le préfixe)", max: 32 },
          { key: "response", type: "textarea", label: "Réponse" },
          { key: "useEmbed", type: "bool", label: "Répondre dans un embed" },
          { key: "deleteTrigger", type: "bool", label: "Supprimer le message qui a déclenché la commande" },
          { key: "allowedRoles", type: "roles", label: "Rôles {mode} accès à la commande", modeKey: "allowedRolesMode", modeDefault: "include", hint: "⇄ avec : réservée à ces rôles · sans : interdite à ces rôles. Vide = tout le monde." },
        ],
      },
    ],
  },
};
