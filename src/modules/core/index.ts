import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { config } from "../../config";
import { isBotOwner } from "../../bot/owners";
import { updateGuildConfig } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { startScheduler } from "../../core/scheduler";
import { pushActivity } from "../../core/activity";
import { LOCALE_NAMES, t } from "../../i18n";
import { embed, errorEmbed, successEmbed } from "../../bot/embeds";
import { handleInteraction } from "../../bot/interactions";
import type { BotModule } from "../../bot/registry";
import { commands } from "../../bot/registry";
import { defineEvent, type Command } from "../../bot/types";
import { embedCommand, embedModal } from "./embedCommand";
import { newsButtons, newsCommand } from "./newsCommand";
import { handlePrefixMessage, prefixModalButton } from "../../bot/prefix";
import { onAfkMessage, utilityCommands } from "./utilityCommands";
import { roleCommands, setupRoleTimers } from "./roleCommands";
import { emojiCommand } from "./emojiCommand";
import { stickerCommands } from "./stickerCommand";
import { soundboardCommand } from "./soundboardCommand";
import { historyCommands, historyComponents, historyEvents } from "./historyCommands";
export { cleanNickname } from "./utilityCommands";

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

const PET_COMMANDS = ["pets-shop", "adopter", "renommer-animal", "pets", "feed", "play", "recolter", "inv"];
const RISK_COMMANDS = ["rob", "robbank", "kill"];

const aide: Command = {
  module: "core",
  data: new SlashCommandBuilder()
    .setName("aide")
    .setDescription("Recevoir en message privé l’aide et la documentation des commandes")
    .addStringOption((option) =>
      option
        .setName("type")
        .setDescription("Catégorie à consulter")
        .addChoices(
          { name: "Tout", value: "tout" },
          { name: "Économie", value: "economie" },
          { name: "Animaux", value: "pets" },
          { name: "Actions risquées", value: "risque" },
          { name: "Entreprises", value: "entreprise" },
          { name: "Modération", value: "moderation" },
          { name: "Communauté", value: "communaute" },
        ),
    ),
  async execute(interaction, ctx) {
    const selected = interaction.options.getString("type") ?? "tout";
    const { COMMAND_DOCS } = await import("../../web/commandDocs");
    const lines: string[] = [];
    const commandEntries = [...commands.entries()];
    if (selected === "tout") {
      const priority = (name: string, module: string) => {
        if (PET_COMMANDS.includes(name)) return 1;
        if (RISK_COMMANDS.includes(name)) return 2;
        if (name.startsWith("ent-")) return 3;
        if (module === "economy" || module === "games") return 0;
        return 4;
      };
      commandEntries.sort(([nameA, commandA], [nameB, commandB]) => priority(nameA, commandA.module) - priority(nameB, commandB.module));
    }
    for (const [name, command] of commandEntries) {
      if (selected === "economie" && (command.module !== "economy" && command.module !== "games" || PET_COMMANDS.includes(name) || RISK_COMMANDS.includes(name) || name.startsWith("ent-"))) continue;
      if (selected === "pets" && !PET_COMMANDS.includes(name)) continue;
      if (selected === "risque" && !RISK_COMMANDS.includes(name)) continue;
      if (selected === "entreprise" && !name.startsWith("ent-")) continue;
      if (selected === "moderation" && command.module !== "moderation") continue;
      if (selected === "communaute" && !["levels", "bump", "giveaways", "quests", "polls", "trivia", "customcommands", "autoreact", "scheduled", "analytics"].includes(command.module)) continue;
      const doc = COMMAND_DOCS[name];
      if (!doc) continue;
      const examples = doc.ex.map(([example, description]) => `• \`${example}\` — ${description}`).join("\n");
      lines.push(`**+${name}** — ${doc.use}${examples ? `\n${examples}` : ""}${doc.note ? `\nℹ️ ${doc.note}` : ""}${doc.who ? `\nPermission : ${doc.who}` : ""}`);
    }
    if (!lines.length) return interaction.reply({ embeds: [errorEmbed("Catégorie inconnue ou sans commande.")], flags: MessageFlags.Ephemeral });
    const chunks: string[] = [];
    let chunk = `Aide ${selected === "tout" ? "complète" : `— ${selected}`} de ${interaction.client.user.username}\n\n`;
    for (const line of lines) {
      if (chunk.length + line.length + 2 > 1800) {
        chunks.push(chunk);
        chunk = "";
      }
      chunk += `${line}\n\n`;
    }
    if (chunk.trim()) chunks.push(chunk);
    try {
      for (const part of chunks) await interaction.user.send({ content: part, allowedMentions: { parse: [] } });
    } catch (error) {
      return interaction.reply({ embeds: [errorEmbed(`Je n’ai pas pu t’envoyer l’aide en MP. Vérifie que tes messages privés sont ouverts. (${(error as Error).message})`)], flags: MessageFlags.Ephemeral });
    }
    await interaction.reply({ embeds: [successEmbed(`Je t’ai envoyé ${chunks.length} message(s) d’aide en privé.`)], flags: MessageFlags.Ephemeral });
  },
};

export const TUTORIAL_PAGES = [
  {
    title: "1 · Économie et métiers",
    body: "`+bal` affiche liquide, banque et total. `+dep all` et `+ret all` déplacent l’argent. Réclame `+daily` et `+weekly`, puis travaille avec `+work`. Consulte `+job liste`, puis postule au métier suivant avec `+job postuler <numéro>` quand ton niveau le permet. `+pay @membre montant` transfère du liquide. `+argent-top`, `+work-top` et `+xp-top` affichent les classements.",
  },
  {
    title: "2 · Animaux et revenus passifs",
    body: "`+pets-shop` liste les 12 animaux et leurs nourritures. Adopte dans l’ordre avec `+adopter <animal>` (Chien d’abord), achète la nourriture avec `+acheter <nourriture>`, puis `+feed <nourriture>` pour le nourrir et gagner un buff. `+play` remonte son humeur. `+pets` affiche sa fiche, `+renommer-animal <nom>` le renomme et `+recolter` encaisse ses revenus quand sa faim dépasse 30 %. `+inv` affiche tes nourritures et objets. ⚠️ Faim ou humeur à 0 % : l’animal meurt et tu redescends d’un rang.",
  },
  {
    title: "3 · Actions risquées",
    body: "`+rob @membre` vole parfois son liquide. `+robbank` peut rapporter gros mais un échec mène en prison 2 h. `+kill @membre` risque ton argent et ton XP. Le liquide est volable, la banque jamais : pense à `+dep`. Un bouclier de la boutique protège 24 h contre +rob et +kill, et une victime de +kill est protégée 24 h.",
  },
  {
    title: "4 · Entreprises et boutique",
    body: "`+ent-creer <nom>` fonde ton entreprise. Le PDG invite avec `+ent-inviter @membre`; le membre accepte/refuse avec les boutons. `+ent-travailler` remplit le coffre; `+ent-up` l’améliore; `+ent-payer @employé montant` verse un salaire plafonné. `+ent-info`, `+ent-top`, `+ent-virer` et `+ent-quitter` gèrent l’entreprise. La boutique et ses articles se règlent depuis le panel web.",
  },
] as const;

const tutoriel: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("tuto").setDescription("Recevoir en privé le tutoriel économie, animaux, risques et entreprises"),
  async execute(interaction) {
    try {
      for (const page of TUTORIAL_PAGES) {
        await interaction.user.send({ embeds: [embed().setTitle(page.title).setDescription(page.body)], allowedMentions: { parse: [] } });
      }
    } catch (error) {
      return interaction.reply({ embeds: [errorEmbed(`Je n’ai pas pu t’envoyer le tutoriel en MP. Vérifie que tes messages privés sont ouverts. (${(error as Error).message})`)], flags: MessageFlags.Ephemeral });
    }
    await interaction.reply({ embeds: [successEmbed("Le tutoriel complet t’a été envoyé en message privé.")], flags: MessageFlags.Ephemeral });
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

/** Role de co-proprietaire : "Co-Owner", "co owner", "👑 Co-Owner"... (accents, emojis et separateurs ignores). */
export function isCoOwnerRoleName(name: string): boolean {
  return name.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "").includes("coowner");
}

const dashboard: Command = {
  module: "core",
  data: new SlashCommandBuilder().setName("dashboard").setDescription("Lien vers le dashboard web"),
  async execute(interaction, ctx) {
    const guild = interaction.guild;
    const member = guild ? await guild.members.fetch(interaction.user.id).catch(() => null) : null;
    const allowed = !!guild && (isBotOwner(interaction.user.id) || guild.ownerId === interaction.user.id || !!member?.roles.cache.some((r) => isCoOwnerRoleName(r.name)));
    if (!allowed) return void (await interaction.reply({ embeds: [errorEmbed(ctx.t("core.dashboard.denied"))], flags: MessageFlags.Ephemeral }));
    await interaction.reply({
      embeds: [embed().setDescription(ctx.t("core.dashboard", { url: `${config.web.panelUrl}/dashboard/${interaction.guildId}` }))],
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const coreModule: BotModule = {
  id: "core",
  toggleable: false,
  commands: [ping, aide, tutoriel, langue, dashboard, ...utilityCommands, ...historyCommands, ...roleCommands, emojiCommand, ...stickerCommands, soundboardCommand, embedCommand, newsCommand],
  setup: setupRoleTimers,
  components: [embedModal, newsButtons, prefixModalButton, ...historyComponents],
  events: [
    ...historyEvents,
    defineEvent({
      event: "clientReady",
      once: true,
      run(client) {
        logger.info(`Connecte en tant que ${client.user?.tag} sur ${client.guilds.cache.size} serveur(s)`);
        startScheduler();
      },
    }),
    defineEvent({ event: "interactionCreate", run: (_client, interaction) => handleInteraction(interaction) }),
    // Commandes a prefixe « + ».
    defineEvent({ event: "messageCreate", run: (_client, message) => handlePrefixMessage(message) }),
    // AFK : retour automatique et rappel aux mentions.
    defineEvent({ event: "messageCreate", run: (_client, message) => onAfkMessage(message) }),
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
