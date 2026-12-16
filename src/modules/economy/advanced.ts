import crypto from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { formatDuration } from "../../core/duration";
import { embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { Command, ComponentHandler, CommandContext } from "../../bot/types";
import { levelsFormula } from "../levels/config";
import { addXp, getLevel, xpLeaderboard as listXpLeaderboard } from "../levels/service";
import { activeBuff, applyBuff, FOODS, JOBS, PETS } from "./catalog";
import {
  addBalance,
  claimCooldown,
  clearCooldown,
  cooldownUntil,
  deposit,
  getInventory,
  getWallet,
  removeMoney,
  resetEconomy,
  setPrison,
  setWeekly,
  transfer,
  trySpend,
  updateJob,
  workTop,
  withdraw,
} from "./service";
import {
  adoptPet,
  collectPetIncome,
  feedPet,
  foodByName,
  getPet,
  nextPetRank,
  petByRank,
  petIncome,
  playWithPet,
  renamePet,
} from "./petService";
import {
  answerCompanyInvite,
  companyByName,
  companyMembers,
  companyOf,
  companyTop,
  createCompany,
  createCompanyInvite,
  companyWork,
  payCompanyEmployee,
  removeCompanyMember,
  upgradeCompany,
} from "./companyService";

const fmt = (amount: number) => amount.toLocaleString("fr-FR");
const day = 24 * 60 * 60 * 1000;
const hour = 60 * 60 * 1000;

function normalized(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function riskySuccessChance(base: number, bonus: number): number {
  return Math.max(0, Math.min(100, base + bonus));
}

function parseAmount(raw: string): number | "all" | null {
  if (raw.trim().toLowerCase() === "all" || raw.trim().toLowerCase() === "tout") return "all";
  if (!/^\d+$/.test(raw.trim())) return null;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function amountCommand(name: "dep" | "ret"): Command {
  const isDeposit = name === "dep";
  return {
    module: "economy",
    data: new SlashCommandBuilder()
      .setName(name)
      .setDescription(isDeposit ? "Déposer de l’argent à la banque" : "Retirer de l’argent de la banque")
      .addStringOption((option) => option.setName("montant").setDescription("Montant à transférer ou « all »").setRequired(true)),
    async execute(interaction, ctx) {
      const amount = parseAmount(interaction.options.getString("montant", true));
      if (amount === null) return interaction.reply({ embeds: [errorEmbed("Indique un montant entier positif ou « all ».")], flags: MessageFlags.Ephemeral });
      const moved = isDeposit ? deposit(interaction.guildId, interaction.user.id, amount) : withdraw(interaction.guildId, interaction.user.id, amount);
      if (!moved) return interaction.reply({ embeds: [errorEmbed("Montant invalide ou solde insuffisant.")], flags: MessageFlags.Ephemeral });
      const currency = ctx.config.economy && typeof (ctx.config.economy as { currency?: unknown }).currency === "string" ? (ctx.config.economy as { currency: string }).currency : "💰";
      await interaction.reply({ embeds: [successEmbed(`${fmt(moved)} ${currency} ${isDeposit ? "déposé(s) à la banque" : "retiré(s) de la banque"}.`)] });
    },
  };
}

const weekly: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("weekly").setDescription("Récompense hebdomadaire"),
  async execute(interaction, ctx: CommandContext) {
    const now = Date.now();
    const wallet = getWallet(interaction.guildId, interaction.user.id);
    const cooldown = Math.floor(7 * day * (activeBuff(wallet, now)?.type === "cooldown" ? 0.95 : 1));
    if (now - wallet.lastWeekly < cooldown) {
      return interaction.reply({ embeds: [errorEmbed(`Prochaine récompense dans ${formatDuration(cooldown - (now - wallet.lastWeekly))}.`)], flags: MessageFlags.Ephemeral });
    }
    const hasBonus = interaction.member.premiumSinceTimestamp !== null || interaction.member.roles.cache.some((role) => {
      const name = normalized(role.name);
      return name === "tag" || name === "booster" || name === "nitrobooster";
    });
    const buff = activeBuff(wallet, now);
    const amount = applyBuff(hasBonus ? 2500 : 1500, buff, "all_gains");
    setWeekly(interaction.guildId, interaction.user.id, now);
    addBalance(interaction.guildId, interaction.user.id, amount);
    const currency = ctx.config.economy && typeof (ctx.config.economy as { currency?: unknown }).currency === "string" ? (ctx.config.economy as { currency: string }).currency : "💰";
    await interaction.reply({ embeds: [successEmbed(`🎁 Récompense hebdomadaire : **${fmt(amount)}** ${currency}${hasBonus ? " (bonus Tag/Booster inclus)" : ""}.`)] });
  },
};

const jobCommand: Command = {
  module: "economy",
  data: new SlashCommandBuilder()
    .setName("job")
    .setDescription("Consulter ou faire évoluer ton métier")
    .addSubcommand((option) => option.setName("liste").setDescription("Afficher les 25 métiers et leurs conditions"))
    .addSubcommand((option) => option.setName("actuel").setDescription("Afficher ton métier actuel"))
    .addSubcommand((option) =>
      option
        .setName("postuler")
        .setDescription("Postuler au métier suivant")
        .addStringOption((field) =>
          field.setName("metier").setDescription("Métier suivant").setRequired(true).addChoices(...JOBS.map((job) => ({ name: job.name, value: String(job.id) }))),
        ),
    ),
  async execute(interaction) {
    const action = interaction.options.getSubcommand();
    const wallet = getWallet(interaction.guildId, interaction.user.id);
    const currentJob = JOBS[wallet.jobId - 1] ?? JOBS[0];
    if (action === "liste") {
      const lines = JOBS.map((job) => `${job.id === wallet.jobId ? "▶" : job.id < wallet.jobId ? "✓" : "·"} **${job.id}. ${job.name}** — niv. ${job.minLevel}, ${fmt(job.min)}–${fmt(job.max)} 💰${job.risky ? " · risqué" : ""}`);
      return interaction.reply({ embeds: [embed().setTitle("Métiers").setDescription(lines.join("\n"))], flags: MessageFlags.Ephemeral });
    }
    if (action === "actuel") {
      return interaction.reply({ embeds: [embed().setDescription(`Métier actuel : **${currentJob.name}** (#${currentJob.id}/25).`)], flags: MessageFlags.Ephemeral });
    }
    const next = JOBS[wallet.jobId];
    const requested = Number(interaction.options.getString("metier", true));
    if (!next || requested !== next.id) {
      return interaction.reply({ embeds: [errorEmbed(`La progression est linéaire : ton prochain métier est **${next?.name ?? "aucun, tu as atteint le rang maximal"}**.`)], flags: MessageFlags.Ephemeral });
    }
    const level = getLevel(interaction.guildId, interaction.user.id).level;
    if (level < next.minLevel) return interaction.reply({ embeds: [errorEmbed(`Il faut atteindre le niveau ${next.minLevel} pour postuler à **${next.name}**.`)], flags: MessageFlags.Ephemeral });
    updateJob(interaction.guildId, interaction.user.id, next.id);
    await interaction.reply({ embeds: [successEmbed(`Candidature acceptée : tu es maintenant **${next.name}**.`)] });
  },
};

function riskBlocked(interaction: Parameters<Command["execute"]>[0], wallet: ReturnType<typeof getWallet>, now: number): string | null {
  if (wallet.prisonUntil > now) return `Tu es en prison jusqu’à <t:${Math.floor(wallet.prisonUntil / 1000)}:R>.`;
  return null;
}

function riskCooldown(guildId: string, userId: string, action: string, base: number, now: number): number | null {
  const buff = activeBuff(getWallet(guildId, userId), now);
  return claimCooldown(guildId, userId, action, Math.floor(base * (buff?.type === "cooldown" ? 0.95 : 1)), now);
}

function robCommand(): Command {
  return {
    module: "economy",
    data: new SlashCommandBuilder()
      .setName("rob")
      .setDescription("Tenter de voler une partie de l’argent liquide d’un membre")
      .addUserOption((option) => option.setName("membre").setDescription("Membre visé").setRequired(true)),
    async execute(interaction) {
      const target = interaction.options.getMember("membre");
      if (!target || target.user.bot || target.id === interaction.user.id) return interaction.reply({ embeds: [errorEmbed("Choisis un autre membre du serveur.")], flags: MessageFlags.Ephemeral });
      const now = Date.now();
      const wallet = getWallet(interaction.guildId, interaction.user.id);
      const blocked = riskBlocked(interaction, wallet, now);
      if (blocked) return interaction.reply({ embeds: [errorEmbed(blocked)], flags: MessageFlags.Ephemeral });
      if (wallet.balance < 200) return interaction.reply({ embeds: [errorEmbed("Il te faut au moins 200 💰 en liquide pour couvrir l’amende en cas d’échec.")], flags: MessageFlags.Ephemeral });
      const victim = getWallet(interaction.guildId, target.id);
      if (victim.shieldUntil > now) return interaction.reply({ embeds: [errorEmbed("La cible est protégée par un bouclier.")], flags: MessageFlags.Ephemeral });
      if (victim.balance < 200) return interaction.reply({ embeds: [errorEmbed("La cible doit avoir au moins 200 💰 en liquide.")], flags: MessageFlags.Ephemeral });
      const wait = riskCooldown(interaction.guildId, interaction.user.id, "rob", 12 * hour, now);
      if (wait) return interaction.reply({ embeds: [errorEmbed(`Tu pourras réessayer dans ${formatDuration(wait - now)}.`)], flags: MessageFlags.Ephemeral });
      const buff = activeBuff(wallet, now);
      const chance = riskySuccessChance(50, buff?.type === "risk" ? buff.percent : 0);
      if (crypto.randomInt(100) < chance) {
        const amount = Math.floor(victim.balance * crypto.randomInt(15, 36) / 100);
        if (!transfer(interaction.guildId, target.id, interaction.user.id, amount)) {
          return interaction.reply({ embeds: [errorEmbed("Le solde de la cible a changé, aucun transfert n’a été effectué.")], flags: MessageFlags.Ephemeral });
        }
        return interaction.reply({ embeds: [successEmbed(`Tu as volé **${fmt(amount)}** 💰 à <@${target.id}>.`)], allowedMentions: { parse: [] } });
      }
      const fine = 200;
      if (!transfer(interaction.guildId, interaction.user.id, target.id, fine)) {
        clearCooldown(interaction.guildId, interaction.user.id, "rob");
        return interaction.reply({ embeds: [errorEmbed("Ton solde a changé avant le paiement de l’amende; aucun transfert n’a été effectué.")], flags: MessageFlags.Ephemeral });
      }
      await interaction.reply({ embeds: [errorEmbed(`Échec ! Tu as versé **${fmt(fine)}** 💰 à <@${target.id}>.`)], allowedMentions: { parse: [] } });
    },
  };
}

const robbank: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("robbank").setDescription("Tenter de braquer la banque"),
  async execute(interaction) {
    const now = Date.now();
    const wallet = getWallet(interaction.guildId, interaction.user.id);
    if (wallet.prisonUntil > now) return interaction.reply({ embeds: [errorEmbed(`Tu es en prison jusqu’à <t:${Math.floor(wallet.prisonUntil / 1000)}:R>.`)], flags: MessageFlags.Ephemeral });
    if (wallet.balance < 500) return interaction.reply({ embeds: [errorEmbed("Il te faut au moins 500 💰 en liquide comme caution.")], flags: MessageFlags.Ephemeral });
    const wait = riskCooldown(interaction.guildId, interaction.user.id, "robbank", day, now);
    if (wait) return interaction.reply({ embeds: [errorEmbed(`Tu pourras réessayer dans ${formatDuration(wait - now)}.`)], flags: MessageFlags.Ephemeral });
    const buff = activeBuff(wallet, now);
    const chance = riskySuccessChance(30, buff?.type === "risk" ? buff.percent : 0);
    if (!trySpend(interaction.guildId, interaction.user.id, 500)) return interaction.reply({ embeds: [errorEmbed("Tu n’as plus les 500 💰 de caution nécessaires.")], flags: MessageFlags.Ephemeral });
    if (crypto.randomInt(100) < chance) {
      const reward = crypto.randomInt(2500, 5001);
      const total = 500 + applyBuff(reward, buff, "all_gains");
      addBalance(interaction.guildId, interaction.user.id, total);
      return interaction.reply({ embeds: [successEmbed(`Braquage réussi : tu repars avec **${fmt(total - 500)}** 💰.`)] });
    }
    setPrison(interaction.guildId, interaction.user.id, now + 2 * hour);
    await interaction.reply({ embeds: [errorEmbed("Braquage raté : ta caution de 500 💰 est perdue. Tu es en prison pendant 2 heures.")], flags: MessageFlags.Ephemeral });
  },
};

function killCommand(): Command {
  return {
    module: "economy",
    data: new SlashCommandBuilder()
      .setName("kill")
      .setDescription("Tenter une action risquée contre un membre")
      .addUserOption((option) => option.setName("membre").setDescription("Membre visé").setRequired(true)),
    async execute(interaction) {
      const target = interaction.options.getMember("membre");
      if (!target || target.user.bot || target.id === interaction.user.id) return interaction.reply({ embeds: [errorEmbed("Choisis un autre membre du serveur.")], flags: MessageFlags.Ephemeral });
      const now = Date.now();
      const wallet = getWallet(interaction.guildId, interaction.user.id);
      const blocked = riskBlocked(interaction, wallet, now);
      if (blocked) return interaction.reply({ embeds: [errorEmbed(blocked)], flags: MessageFlags.Ephemeral });
      const victimWallet = getWallet(interaction.guildId, target.id);
      if (victimWallet.shieldUntil > now) return interaction.reply({ embeds: [errorEmbed("La cible est protégée par un bouclier.")], flags: MessageFlags.Ephemeral });
      const victimWait = cooldownUntil(interaction.guildId, target.id, "kill-target");
      if (victimWait > now) return interaction.reply({ embeds: [errorEmbed(`Cette personne ne peut pas être ciblée avant <t:${Math.floor(victimWait / 1000)}:R>.`)], flags: MessageFlags.Ephemeral });
      const wait = riskCooldown(interaction.guildId, interaction.user.id, "kill", day, now);
      if (wait) return interaction.reply({ embeds: [errorEmbed(`Tu pourras réessayer dans ${formatDuration(wait - now)}.`)], flags: MessageFlags.Ephemeral });
      const targetLock = claimCooldown(interaction.guildId, target.id, "kill-target", day, now);
      if (targetLock) {
        clearCooldown(interaction.guildId, interaction.user.id, "kill");
        return interaction.reply({ embeds: [errorEmbed(`Cette personne ne peut pas être ciblée avant <t:${Math.floor(targetLock / 1000)}:R>.`)], flags: MessageFlags.Ephemeral });
      }
      const buff = activeBuff(wallet, now);
      const chance = riskySuccessChance(40, buff?.type === "risk" ? buff.percent : 0);
      const formula = levelsFormula(interaction.guildId);
      if (crypto.randomInt(100) < chance) {
        const amount = Math.floor(victimWallet.balance * 0.25);
        const victimXp = getLevel(interaction.guildId, target.id).xp;
        const stolenXp = Math.floor(victimXp * 0.05);
        if (amount > 0 && !transfer(interaction.guildId, target.id, interaction.user.id, amount)) {
          return interaction.reply({ embeds: [errorEmbed("Le solde de la cible a changé, aucun transfert n’a été effectué.")], flags: MessageFlags.Ephemeral });
        }
        if (stolenXp > 0) {
          addXp(interaction.guildId, target.id, -stolenXp, formula, {}, false);
          addXp(interaction.guildId, interaction.user.id, stolenXp, formula, {}, false);
        }
        return interaction.reply({ embeds: [successEmbed(`Action réussie : tu as pris **${fmt(amount)}** 💰 et **${fmt(stolenXp)} XP** à <@${target.id}>.`)], allowedMentions: { parse: [] } });
      }
      const lost = Math.floor(wallet.balance * 0.15);
      const lostXp = Math.floor(getLevel(interaction.guildId, interaction.user.id).xp * 0.03);
      if (lost > 0) transfer(interaction.guildId, interaction.user.id, target.id, lost);
      if (lostXp > 0) {
        addXp(interaction.guildId, interaction.user.id, -lostXp, formula, {}, false);
        addXp(interaction.guildId, target.id, lostXp, formula, {}, false);
      }
      await interaction.reply({ embeds: [errorEmbed(`Échec : tu as perdu **${fmt(lost)}** 💰 et **${fmt(lostXp)} XP**, transférés à <@${target.id}>.`)], allowedMentions: { parse: [] } });
    },
  };
}

type PetAction = "boutique" | "adopter" | "renommer" | "voir" | "nourrir" | "jouer" | "recolter";

/** +pets-shop, +adopter, +renommer-animal, +pets, +feed, +play, +recolter. */
function petCommand(name: string, description: string, action: PetAction, build: (b: SlashCommandBuilder) => SlashCommandBuilder = (b) => b): Command {
  return {
    module: "economy",
    data: build(new SlashCommandBuilder().setName(name).setDescription(description)),
    execute: (interaction, ctx) => petsAction(interaction, ctx, action),
  };
}

const petCommands: Command[] = [
  petCommand("pets-shop", "Animaux à adopter et nourritures à acheter", "boutique"),
  petCommand("adopter", "Adopter l’animal suivant (dans l’ordre)", "adopter", (b) =>
    b.addStringOption((field) => field.setName("animal").setDescription("Animal à adopter").setRequired(true).addChoices(...PETS.map((pet) => ({ name: pet.name, value: String(pet.rank) })))) as SlashCommandBuilder,
  ),
  petCommand("renommer-animal", "Renommer ton animal", "renommer", (b) => b.addStringOption((field) => field.setName("nom").setDescription("Nouveau nom").setRequired(true).setMaxLength(32)) as SlashCommandBuilder),
  petCommand("pets", "Fiche de ton animal : niveau, faim, humeur, buff, revenus", "voir"),
  petCommand("feed", "Nourrir ton animal et activer un bonus", "nourrir", (b) =>
    b.addStringOption((field) => field.setName("nourriture").setDescription("Nourriture possédée").setRequired(true).addChoices(...FOODS.map((food) => ({ name: food.name, value: food.id })))) as SlashCommandBuilder,
  ),
  petCommand("play", "Jouer avec ton animal (humeur et XP)", "jouer"),
  petCommand("recolter", "Récolter les revenus passifs de ton animal", "recolter"),
];

async function petsAction(interaction: Parameters<Command["execute"]>[0], ctx: CommandContext, action: PetAction) {
  {
    if (action === "boutique") {
      const petLines = PETS.map((pet) => `**${pet.rank}. ${pet.name}** — ${fmt(pet.price)} ${ctx.config.economy && typeof (ctx.config.economy as { currency?: unknown }).currency === "string" ? (ctx.config.economy as { currency: string }).currency : "💰"} · +${fmt(pet.baseIncome)}/h · nourriture : ${FOODS[pet.rank - 1].name}`);
      const foodLines = FOODS.map((food) => `**${food.name}** — ${fmt(food.price)} · rang ${food.rank}+ · buff ${food.percent}%`);
      return interaction.reply({ embeds: [embed().setTitle("Boutique des animaux").setDescription(`**Animaux**\n${petLines.join("\n")}\n\n**Nourritures**\n${foodLines.join("\n")}\n\nAdopte avec \`+adopter <animal>\`, achète la nourriture avec \`+acheter <nourriture>\`, puis \`+feed <nourriture>\`.`)], flags: MessageFlags.Ephemeral });
    }
    if (action === "adopter") {
      const read = getPet(interaction.guildId, interaction.user.id);
      const requestedRank = Number(interaction.options.getString("animal", true));
      const rank = nextPetRank(interaction.guildId, interaction.user.id);
      if (requestedRank !== rank || !PETS[rank - 1]) return interaction.reply({ embeds: [errorEmbed(`L’adoption est séquentielle. Le prochain animal disponible est **${PETS[rank - 1]?.name ?? "aucun, rang maximal atteint"}**.`)], flags: MessageFlags.Ephemeral });
      const adopted = adoptPet(interaction.guildId, interaction.user.id);
      if (!adopted) return interaction.reply({ embeds: [errorEmbed(`Il te faut **${fmt(PETS[rank - 1].price)}** 💰 en liquide pour adopter ${PETS[rank - 1].name}.`)], flags: MessageFlags.Ephemeral });
      const downgrade = read.died ? ` Ton animal précédent est mort : tu as rétrogradé au rang ${read.pet?.rank ?? 0}.` : "";
      return interaction.reply({ embeds: [successEmbed(`Tu as adopté un(e) **${adopted.name}** !${downgrade}`)] });
    }
    if (action === "renommer") {
      const name = interaction.options.getString("nom", true).trim();
      if (!renamePet(interaction.guildId, interaction.user.id, name)) return interaction.reply({ embeds: [errorEmbed("Adopte d’abord un animal et choisis un nom de 1 à 32 caractères.")], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed(`Ton animal s’appelle maintenant **${name}**.`)] });
    }
    if (action === "voir") {
      const read = getPet(interaction.guildId, interaction.user.id);
      if (!read.pet) return interaction.reply({ embeds: [errorEmbed(read.died ? "Ton animal est mort. Adopte à nouveau un animal." : "Tu n’as pas encore d’animal.")], flags: MessageFlags.Ephemeral });
      const pet = read.pet;
      const spec = petByRank(pet.rank)!;
      const wallet = getWallet(interaction.guildId, interaction.user.id);
      const buff = activeBuff(wallet);
      const passive = pet.hunger > 30 ? petIncome(pet) : 0;
      const death = read.died ? `\nTon animal précédent est mort : tu as rétrogradé au rang ${pet.rank}.` : "";
      return interaction.reply({
        embeds: [
          embed().setTitle(`${pet.name} · ${spec.name}`).setDescription(
            `Niveau **${pet.level}/20** · XP **${pet.xp}/${pet.level * 100}**\nFaim **${pet.hunger}%** · Humeur **${pet.mood}%**\nRevenus prêts : **${fmt(passive)}** 💰\nBuff : **${buff ? `${buff.type} +${buff.percent}%` : "aucun"}**${death}`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (action === "nourrir") {
      const food = foodByName(interaction.options.getString("nourriture", true));
      if (!food) return interaction.reply({ embeds: [errorEmbed("Nourriture inconnue.")], flags: MessageFlags.Ephemeral });
      const result = feedPet(interaction.guildId, interaction.user.id, food);
      if (result.cooldownUntil) return interaction.reply({ embeds: [errorEmbed(`Tu pourras nourrir ton animal dans ${formatDuration(result.cooldownUntil - Date.now())}.`)], flags: MessageFlags.Ephemeral });
      if (!result.pet) return interaction.reply({ embeds: [errorEmbed("Animal absent, nourriture trop élevée pour son rang, ou nourriture non possédée.")], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed(`Tu as nourri **${result.pet.name}** avec **${food.name}** : faim restaurée, +${20 + food.rank * 10} XP et buff **${food.buff} +${food.percent}%**.`)] });
    }
    if (action === "jouer") {
      const result = playWithPet(interaction.guildId, interaction.user.id);
      if (result.cooldownUntil) return interaction.reply({ embeds: [errorEmbed(`Tu pourras rejouer dans ${formatDuration(result.cooldownUntil - Date.now())}.`)], flags: MessageFlags.Ephemeral });
      if (!result.pet) return interaction.reply({ embeds: [errorEmbed("Tu n’as pas d’animal à qui tenir compagnie.")], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed(`Tu as joué avec **${result.pet.name}** : humeur restaurée et +25 XP.`)] });
    }
    const result = collectPetIncome(interaction.guildId, interaction.user.id);
    if (result.cooldownUntil) return interaction.reply({ embeds: [errorEmbed(`Tu pourras récolter dans ${formatDuration(result.cooldownUntil - Date.now())}.`)], flags: MessageFlags.Ephemeral });
    if (result.hunger === null) return interaction.reply({ embeds: [errorEmbed("Tu n’as pas d’animal à récolter.")], flags: MessageFlags.Ephemeral });
    if (result.hunger <= 30) return interaction.reply({ embeds: [errorEmbed(`Ton animal a trop faim (${result.hunger}%). Nourris-le avant de récolter.`)], flags: MessageFlags.Ephemeral });
    return interaction.reply({ embeds: [successEmbed(`Tu as récolté **${fmt(result.amount)}** 💰 de revenus passifs.`)] });
  }
}

type CompanyAction = "creer" | "inviter" | "travailler" | "ameliorer" | "payer" | "info" | "top" | "virer" | "quitter";

function companyCommand(name: string, description: string, action: CompanyAction, build: (b: SlashCommandBuilder) => SlashCommandBuilder = (b) => b): Command {
  return { module: "economy", data: build(new SlashCommandBuilder().setName(name).setDescription(description)), execute: (interaction) => companyAction(interaction, action) };
}

const companyCommands: Command[] = [
  companyCommand("ent-creer", "Créer une entreprise (5 000 💰), tu en deviens PDG", "creer", (b) => b.addStringOption((field) => field.setName("nom").setDescription("Nom de l’entreprise").setRequired(true).setMaxLength(64)) as SlashCommandBuilder),
  companyCommand("ent-inviter", "Proposer un poste dans ton entreprise", "inviter", (b) => b.addUserOption((field) => field.setName("membre").setDescription("Membre à inviter").setRequired(true)) as SlashCommandBuilder),
  companyCommand("ent-travailler", "Faire travailler l’entreprise (revenus dans le coffre)", "travailler"),
  companyCommand("ent-up", "Améliorer l’entreprise avec l’argent du coffre", "ameliorer"),
  companyCommand("ent-payer", "Verser un salaire depuis le coffre (PDG)", "payer", (b) =>
    b.addUserOption((field) => field.setName("membre").setDescription("Employé").setRequired(true)).addIntegerOption((field) => field.setName("montant").setDescription("Montant").setRequired(true).setMinValue(1)) as SlashCommandBuilder,
  ),
  companyCommand("ent-info", "Statistiques d’une entreprise (la tienne par défaut)", "info", (b) => b.addStringOption((field) => field.setName("nom").setDescription("Nom (facultatif)").setRequired(false)) as SlashCommandBuilder),
  companyCommand("ent-top", "Classement des entreprises", "top"),
  companyCommand("ent-virer", "Licencier un employé (PDG)", "virer", (b) => b.addUserOption((field) => field.setName("membre").setDescription("Employé").setRequired(true)) as SlashCommandBuilder),
  companyCommand("ent-quitter", "Démissionner de ton entreprise", "quitter"),
];

async function companyAction(interaction: Parameters<Command["execute"]>[0], action: CompanyAction) {
  {
    if (action === "creer") {
      const result = createCompany(interaction.guildId, interaction.user.id, interaction.options.getString("nom", true));
      if (result === "funds") return interaction.reply({ embeds: [errorEmbed("Il faut 5 000 💰 en liquide pour créer une entreprise.")], flags: MessageFlags.Ephemeral });
      if (result === "member") return interaction.reply({ embeds: [errorEmbed("Tu appartiens déjà à une entreprise.")], flags: MessageFlags.Ephemeral });
      if (result === "name") return interaction.reply({ embeds: [errorEmbed("Ce nom est invalide ou déjà utilisé.")], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed("Entreprise créée ! Tu es PDG et tu peux inviter trois employés.") ] });
    }
    if (action === "top") {
      const lines = companyTop(interaction.guildId).map((company, index) => `${index + 1}. **${company.name}** — ${fmt(company.balance)} 💰 · niv. ${company.level} · ${fmt(company.xp)} XP`);
      return interaction.reply({ embeds: [embed().setTitle("Classement des entreprises").setDescription(lines.join("\n") || "Aucune entreprise.")], allowedMentions: { parse: [] } });
    }
    if (action === "info") {
      const name = interaction.options.getString("nom");
      const company = name ? companyByName(interaction.guildId, name) : companyOf(interaction.guildId, interaction.user.id);
      if (!company) return interaction.reply({ embeds: [errorEmbed("Entreprise introuvable.")], flags: MessageFlags.Ephemeral });
      const members = companyMembers(company.id).map((member) => `• <@${member.userId}> — ${member.role === "ceo" ? "PDG" : "employé"}`);
      const capacity = company.level + 2;
      return interaction.reply({
        embeds: [embed().setTitle(company.name).setDescription(`Niveau **${company.level}/10** · XP **${fmt(company.xp)}**\nCoffre : **${fmt(company.balance)}** 💰\nEmployés : **${Math.max(0, members.length - 1)}/${capacity}\n\n${members.join("\n")}`)],
        allowedMentions: { parse: [] },
      });
    }
    if (action === "inviter") {
      const target = interaction.options.getMember("membre");
      if (!target || target.user.bot) return interaction.reply({ embeds: [errorEmbed("Choisis un membre humain du serveur.")], flags: MessageFlags.Ephemeral });
      const invite = createCompanyInvite(interaction.guildId, interaction.user.id, target.id);
      if (!invite) return interaction.reply({ embeds: [errorEmbed("Invitation impossible : il faut être PDG, avoir une place libre et inviter un membre sans entreprise.")], flags: MessageFlags.Ephemeral });
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`bizinvite:${invite.id}:yes`).setLabel("Accepter").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`bizinvite:${invite.id}:no`).setLabel("Refuser").setStyle(ButtonStyle.Secondary),
      );
      await interaction.reply({ content: `<@${target.id}>, tu as reçu une invitation à rejoindre l’entreprise.`, components: [row], allowedMentions: { users: [target.id] } });
      return;
    }
    if (action === "travailler") {
      const wallet = getWallet(interaction.guildId, interaction.user.id);
      const buff = activeBuff(wallet);
      const base = applyBuff(crypto.randomInt(100, 301), buff, "work", "xp_work", "all_gains");
      const result = companyWork(interaction.guildId, interaction.user.id, base, Date.now(), buff?.type === "cooldown" ? 0.95 : 1);
      if (!result.company) return interaction.reply({ embeds: [errorEmbed("Tu n’appartiens à aucune entreprise.")], flags: MessageFlags.Ephemeral });
      if (result.cooldownUntil) return interaction.reply({ embeds: [errorEmbed(`L’entreprise pourra retravailler dans ${formatDuration(result.cooldownUntil - Date.now())}.`)], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed(`L’entreprise a produit **${fmt(result.earned)}** 💰 et gagné autant d’XP.`)] });
    }
    if (action === "ameliorer") {
      const result = upgradeCompany(interaction.guildId, interaction.user.id);
      if (result.status === "not_ceo") return interaction.reply({ embeds: [errorEmbed("Seul le PDG peut améliorer l’entreprise.")], flags: MessageFlags.Ephemeral });
      if (result.status === "max") return interaction.reply({ embeds: [errorEmbed("L’entreprise est déjà au niveau maximal (10).")], flags: MessageFlags.Ephemeral });
      if (result.status === "funds") return interaction.reply({ embeds: [errorEmbed("Le coffre de l’entreprise ne contient pas assez d’argent.")], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed(`Entreprise améliorée au niveau ${result.level} (−${fmt(result.cost!)} 💰).`)] });
    }
    if (action === "payer") {
      const target = interaction.options.getUser("membre", true);
      const result = payCompanyEmployee(interaction.guildId, interaction.user.id, target.id, interaction.options.getInteger("montant", true));
      const messages = {
        not_ceo: "Seul le PDG peut verser les salaires.",
        not_employee: "Cette personne n’est pas employée dans ton entreprise.",
        limit: "Le paiement dépasse la limite de sécurité de 10 % du coffre.",
        funds: "Le coffre ne contient pas assez d’argent.",
      } as const;
      if (result !== "ok") return interaction.reply({ embeds: [errorEmbed(messages[result])], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed(`Salaire de **${fmt(interaction.options.getInteger("montant", true))}** 💰 versé à <@${target.id}>.`)], allowedMentions: { parse: [] } });
    }
    if (action === "virer") {
      const target = interaction.options.getUser("membre", true);
      const result = removeCompanyMember(interaction.guildId, interaction.user.id, target.id);
      if (result !== "ok") return interaction.reply({ embeds: [errorEmbed(result === "not_ceo" ? "Seul le PDG peut licencier." : "Cette personne n’est pas employée dans ton entreprise.")], flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [successEmbed(`<@${target.id}> a quitté l’entreprise.`)], allowedMentions: { parse: [] } });
    }
    const result = removeCompanyMember(interaction.guildId, interaction.user.id);
    if (result === "not_employee") return interaction.reply({ embeds: [errorEmbed("Tu n’appartiens à aucune entreprise.")], flags: MessageFlags.Ephemeral });
    if (result === "cannot_leave") return interaction.reply({ embeds: [errorEmbed("Le PDG ne peut pas quitter l’entreprise. Il doit la gérer ou licencier ses employés.")], flags: MessageFlags.Ephemeral });
    return interaction.reply({ embeds: [successEmbed("Tu as quitté ton entreprise.") ] });
  }
}

const companyInviteButtons: ComponentHandler = {
  prefix: "bizinvite",
  module: "economy",
  async handle(interaction, _ctx, [id, choice]) {
    if (!interaction.isButton()) return;
    const inviteId = Number(id);
    if (!Number.isSafeInteger(inviteId) || !["yes", "no"].includes(choice)) {
      return interaction.reply({ content: "Invitation invalide.", flags: MessageFlags.Ephemeral });
    }
    const result = answerCompanyInvite(inviteId, interaction.guildId, interaction.user.id, choice === "yes");
    const messages = {
      accepted: "Tu as rejoint l’entreprise.",
      declined: "Tu as refusé l’invitation.",
      expired: "Cette invitation a expiré.",
      full: "L’entreprise n’a plus de place.",
      invalid: "Cette invitation n’est plus valide.",
      member: "Tu appartiens déjà à une entreprise.",
    } as const;
    if (result === "accepted" || result === "declined" || result === "expired") await interaction.message.edit({ components: [] });
    await interaction.reply({ content: messages[result], flags: MessageFlags.Ephemeral });
  },
};

const workLeaderboard: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("work-top").setDescription("Classement des travailleurs"),
  async execute(interaction) {
    const lines = workTop(interaction.guildId).map((row, index) => `${index + 1}. <@${row.userId}> — ${row.workCount} session(s), ${fmt(row.workEarned)} 💰`);
    await interaction.reply({ embeds: [embed().setTitle("Meilleurs travailleurs").setDescription(lines.join("\n") || "Aucune session de travail.")], allowedMentions: { parse: [] } });
  },
};

const xpLeaderboard: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("xp-top").setDescription("Classement de l’XP"),
  async execute(interaction) {
    const rows = listXpLeaderboard(interaction.guildId);
    const lines = rows.map((row, index) => `${index + 1}. <@${row.userId}> — niveau ${row.level}, ${fmt(row.xp)} XP`);
    await interaction.reply({ embeds: [embed().setTitle("Classement XP").setDescription(lines.join("\n") || "Aucun XP enregistré.")], allowedMentions: { parse: [] } });
  },
};

function adminMoneyCommand(name: "addmoney" | "removemoney"): Command {
  const add = name === "addmoney";
  return {
    module: "economy",
    data: new SlashCommandBuilder()
      .setName(name)
      .setDescription(add ? "Ajouter de l’argent à un membre" : "Retirer de l’argent à un membre")
      // Admins du staff (permission « Bannir des membres ») et au-dessus.
      .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
      .addUserOption((option) => option.setName("membre").setDescription("Membre visé").setRequired(true))
      .addIntegerOption((option) => option.setName("montant").setDescription("Montant").setRequired(true).setMinValue(1)),
    async execute(interaction) {
      const target = interaction.options.getUser("membre", true);
      const amount = interaction.options.getInteger("montant", true);
      if (add) addBalance(interaction.guildId, target.id, amount);
      else if (!removeMoney(interaction.guildId, target.id, amount)) return interaction.reply({ embeds: [errorEmbed("Solde total insuffisant.")], flags: MessageFlags.Ephemeral });
      await interaction.reply({ embeds: [successEmbed(`${add ? "Ajout" : "Retrait"} de **${fmt(amount)}** 💰 ${add ? "pour" : "à"} <@${target.id}>.`)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    },
  };
}

const reset: Command = {
  module: "economy",
  data: new SlashCommandBuilder()
    .setName("eco-reset")
    .setDescription("Remise à zéro saisonnière : soldes, métiers, entreprises et animaux")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    // Irreversible : on demande une confirmation par bouton (valable 60 secondes, pour l'auteur seulement).
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`ecoreset:${interaction.user.id}:${Date.now()}:yes`).setLabel("Tout remettre à zéro").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`ecoreset:${interaction.user.id}:${Date.now()}:no`).setLabel("Annuler").setStyle(ButtonStyle.Secondary),
    );
    await interaction.reply({
      embeds: [errorEmbed("⚠️ Cela efface **tous** les soldes (liquide et banque), métiers, inventaires, entreprises et animaux du serveur. C’est définitif. Confirmer ?")],
      components: [row],
    });
  },
};

const resetConfirm: ComponentHandler = {
  prefix: "ecoreset",
  module: "economy",
  async handle(interaction, _ctx, [ownerId, at, choice]) {
    if (!interaction.isButton()) return;
    if (interaction.user.id !== ownerId) return interaction.reply({ content: "Seule la personne qui a lancé +eco-reset peut répondre.", flags: MessageFlags.Ephemeral });
    if (choice !== "yes") return interaction.update({ embeds: [embed().setDescription("Remise à zéro annulée.")], components: [] });
    if (Date.now() - Number(at) > 60_000) return interaction.update({ embeds: [errorEmbed("Confirmation expirée : relance +eco-reset.")], components: [] });
    resetEconomy(interaction.guildId);
    return interaction.update({ embeds: [successEmbed("Économie du serveur réinitialisée : soldes, cooldowns, métiers, inventaires, entreprises et animaux.")], components: [] });
  },
};

export const advancedEconomyCommands: Command[] = [
  amountCommand("dep"),
  amountCommand("ret"),
  weekly,
  jobCommand,
  robCommand(),
  robbank,
  killCommand(),
  ...petCommands,
  ...companyCommands,
  workLeaderboard,
  xpLeaderboard,
  adminMoneyCommand("addmoney"),
  adminMoneyCommand("removemoney"),
  reset,
];

export const advancedEconomyComponents: ComponentHandler[] = [companyInviteButtons, resetConfirm];
