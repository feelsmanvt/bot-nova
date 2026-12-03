import crypto from "node:crypto";
import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { formatDuration } from "../../core/duration";
import { moduleConfig, registerModuleDefaults, updateGuildConfig } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command } from "../../bot/types";
import { addBalance, addItem, getInventory, getWallet, nextDailyStreak, richest, setDaily, setWork, transfer, trySpend } from "./service";

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  price: number;
  roleId: string | null;
  stock: number;
}

export interface EconomyConfig {
  currency: string;
  dailyAmount: number;
  dailyStreakBonus: number;
  workMin: number;
  workMax: number;
  workCooldownMinutes: number;
  jobs: string[];
  shop: ShopItem[];
}

registerModuleDefaults("economy", {
  currency: "🌙",
  dailyAmount: 200,
  dailyStreakBonus: 20,
  workMin: 50,
  workMax: 150,
  workCooldownMinutes: 60,
  jobs: ["Tu as veillé sur la ville endormie", "Tu as rangé les étoiles", "Tu as allumé les réverbères", "Tu as guidé un voyageur égaré", "Tu as écrit un poème au clair de lune"],
  shop: [],
} satisfies EconomyConfig);

registerStrings({
  fr: {
    "module.economy": "Économie",
    "eco.balance": "**{user}** possède **{amount}** {currency}",
    "eco.daily": "🎁 Récompense quotidienne : **+{amount}** {currency} (série de {streak} jour(s))",
    "eco.daily.wait": "Prochaine récompense dans {time}.",
    "eco.work": "💼 {job} et gagné **{amount}** {currency}.",
    "eco.work.wait": "Tu pourras retravailler dans {time}.",
    "eco.pay": "Tu as envoyé **{amount}** {currency} à {user}.",
    "eco.pay.self": "Tu ne peux pas te payer toi-même.",
    "eco.poor": "Solde insuffisant ({balance} {currency}).",
    "eco.shop.title": "🛒 Boutique",
    "eco.shop.empty": "La boutique est vide.",
    "eco.shop.item": "**{name}** — {price} {currency}{stock}\n{description}",
    "eco.shop.stock": " · stock : {stock}",
    "eco.buy.ok": "Achat réussi : **{name}** pour {price} {currency}.",
    "eco.buy.notFound": "Article introuvable.",
    "eco.buy.soldOut": "Rupture de stock.",
    "eco.buy.owned": "Tu as déjà ce rôle.",
    "eco.inventory.title": "🎒 Inventaire de {user}",
    "eco.inventory.empty": "Inventaire vide.",
    "eco.top.title": "💰 Les plus riches",
    "eco.top.empty": "Personne n'a encore de pièces.",
    "eco.admin": "Solde de {user} : {amount} {currency}.",
  },
  en: {
    "module.economy": "Economy",
    "eco.balance": "**{user}** has **{amount}** {currency}",
    "eco.daily": "🎁 Daily reward: **+{amount}** {currency} ({streak}-day streak)",
    "eco.daily.wait": "Next reward in {time}.",
    "eco.work": "💼 {job} and earned **{amount}** {currency}.",
    "eco.work.wait": "You can work again in {time}.",
    "eco.pay": "You sent **{amount}** {currency} to {user}.",
    "eco.pay.self": "You cannot pay yourself.",
    "eco.poor": "Insufficient balance ({balance} {currency}).",
    "eco.shop.title": "🛒 Shop",
    "eco.shop.empty": "The shop is empty.",
    "eco.shop.item": "**{name}** — {price} {currency}{stock}\n{description}",
    "eco.shop.stock": " · stock: {stock}",
    "eco.buy.ok": "Purchased **{name}** for {price} {currency}.",
    "eco.buy.notFound": "Item not found.",
    "eco.buy.soldOut": "Out of stock.",
    "eco.buy.owned": "You already have this role.",
    "eco.inventory.title": "🎒 {user}'s inventory",
    "eco.inventory.empty": "Empty inventory.",
    "eco.top.title": "💰 Richest members",
    "eco.top.empty": "Nobody has coins yet.",
    "eco.admin": "{user}'s balance: {amount} {currency}.",
  },
  es: {
    "module.economy": "Economía",
    "eco.balance": "**{user}** tiene **{amount}** {currency}",
    "eco.daily": "🎁 Recompensa diaria: **+{amount}** {currency} (racha de {streak} día(s))",
    "eco.daily.wait": "Próxima recompensa en {time}.",
    "eco.work": "💼 {job} y ganaste **{amount}** {currency}.",
    "eco.work.wait": "Podrás volver a trabajar en {time}.",
    "eco.pay": "Has enviado **{amount}** {currency} a {user}.",
    "eco.pay.self": "No puedes pagarte a ti mismo.",
    "eco.poor": "Saldo insuficiente ({balance} {currency}).",
    "eco.shop.title": "🛒 Tienda",
    "eco.shop.empty": "La tienda está vacía.",
    "eco.shop.item": "**{name}** — {price} {currency}{stock}\n{description}",
    "eco.shop.stock": " · existencias: {stock}",
    "eco.buy.ok": "Compra realizada: **{name}** por {price} {currency}.",
    "eco.buy.notFound": "Artículo no encontrado.",
    "eco.buy.soldOut": "Agotado.",
    "eco.buy.owned": "Ya tienes este rol.",
    "eco.inventory.title": "🎒 Inventario de {user}",
    "eco.inventory.empty": "Inventario vacío.",
    "eco.top.title": "💰 Los más ricos",
    "eco.top.empty": "Nadie tiene monedas todavía.",
    "eco.admin": "Saldo de {user}: {amount} {currency}.",
  },
});

const cfgOf = (guildId: string) => moduleConfig<EconomyConfig>(guildId, "economy");
const fmt = (n: number) => n.toLocaleString("fr-FR");

const balance: Command = {
  module: "economy",
  data: new SlashCommandBuilder()
    .setName("balance")
    .setDescription("Ton solde")
    .addUserOption((o) => o.setName("membre").setDescription("Membre (toi par défaut)")),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre") ?? interaction.user;
    const w = getWallet(interaction.guildId, user.id);
    await interaction.reply({ embeds: [embed().setThumbnail(user.displayAvatarURL()).setDescription(ctx.t("eco.balance", { user: user.username, amount: fmt(w.balance), currency: cfgOf(interaction.guildId).currency }))] });
  },
};

const daily: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("daily").setDescription("Récompense quotidienne"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const w = getWallet(interaction.guildId, interaction.user.id);
    const now = Date.now();
    const streak = nextDailyStreak(w.lastDaily, w.dailyStreak, now);
    if (streak === null) {
      return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.daily.wait", { time: formatDuration(w.lastDaily + 86_400_000 - now) }))], flags: MessageFlags.Ephemeral });
    }
    const amount = cfg.dailyAmount + cfg.dailyStreakBonus * Math.min(streak - 1, 30);
    setDaily(interaction.guildId, interaction.user.id, now, streak);
    addBalance(interaction.guildId, interaction.user.id, amount);
    await interaction.reply({ embeds: [successEmbed(ctx.t("eco.daily", { amount: fmt(amount), currency: cfg.currency, streak }))] });
  },
};

const work: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("work").setDescription("Travailler pour gagner des pièces"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const w = getWallet(interaction.guildId, interaction.user.id);
    const cooldown = cfg.workCooldownMinutes * 60_000;
    const now = Date.now();
    if (now - w.lastWork < cooldown) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.work.wait", { time: formatDuration(w.lastWork + cooldown - now) }))], flags: MessageFlags.Ephemeral });
    const amount = crypto.randomInt(Math.min(cfg.workMin, cfg.workMax), Math.max(cfg.workMin, cfg.workMax) + 1);
    const job = cfg.jobs.length ? cfg.jobs[crypto.randomInt(cfg.jobs.length)] : "Tu as travaillé";
    setWork(interaction.guildId, interaction.user.id, now);
    addBalance(interaction.guildId, interaction.user.id, amount);
    await interaction.reply({ embeds: [successEmbed(ctx.t("eco.work", { job, amount: fmt(amount), currency: cfg.currency }))] });
  },
};

const pay: Command = {
  module: "economy",
  data: new SlashCommandBuilder()
    .setName("pay")
    .setDescription("Donner des pièces à un membre")
    .addUserOption((o) => o.setName("membre").setDescription("Destinataire").setRequired(true))
    .addIntegerOption((o) => o.setName("montant").setDescription("Montant").setRequired(true).setMinValue(1)),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const target = interaction.options.getUser("membre", true);
    const amount = interaction.options.getInteger("montant", true);
    if (target.id === interaction.user.id || target.bot) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.pay.self"))], flags: MessageFlags.Ephemeral });
    if (!transfer(interaction.guildId, interaction.user.id, target.id, amount)) {
      return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.poor", { balance: fmt(getWallet(interaction.guildId, interaction.user.id).balance), currency: cfg.currency }))], flags: MessageFlags.Ephemeral });
    }
    await interaction.reply({ embeds: [successEmbed(ctx.t("eco.pay", { amount: fmt(amount), currency: cfg.currency, user: `<@${target.id}>` }))] });
  },
};

const shop: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("boutique").setDescription("Articles en vente"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const lines = cfg.shop.map((i) =>
      ctx.t("eco.shop.item", {
        name: i.name,
        price: fmt(i.price),
        currency: cfg.currency,
        stock: i.stock > 0 ? ctx.t("eco.shop.stock", { stock: i.stock }) : "",
        description: (i.roleId ? `<@&${i.roleId}> ` : "") + (i.description || ""),
      }),
    );
    await interaction.reply({ embeds: [embed().setTitle(ctx.t("eco.shop.title")).setDescription(lines.join("\n\n") || ctx.t("eco.shop.empty"))], allowedMentions: { parse: [] } });
  },
};

const buy: Command = {
  module: "economy",
  data: new SlashCommandBuilder()
    .setName("acheter")
    .setDescription("Acheter un article de la boutique")
    .addStringOption((o) => o.setName("article").setDescription("Nom de l'article").setRequired(true)),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const query = interaction.options.getString("article", true).toLowerCase().trim();
    const item = cfg.shop.find((i) => i.name.toLowerCase() === query) ?? cfg.shop.find((i) => i.name.toLowerCase().includes(query));
    if (!item) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.buy.notFound"))], flags: MessageFlags.Ephemeral });
    if (item.roleId && interaction.member.roles.cache.has(item.roleId)) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.buy.owned"))], flags: MessageFlags.Ephemeral });
    if (item.stock < 0) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.buy.soldOut"))], flags: MessageFlags.Ephemeral });
    if (!trySpend(interaction.guildId, interaction.user.id, item.price)) {
      return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.poor", { balance: fmt(getWallet(interaction.guildId, interaction.user.id).balance), currency: cfg.currency }))], flags: MessageFlags.Ephemeral });
    }
    if (item.roleId && interaction.guild.roles.cache.get(item.roleId)?.editable) await interaction.member.roles.add(item.roleId, "Achat en boutique").catch(() => null);
    else addItem(interaction.guildId, interaction.user.id, item.id);
    // Stock limite : 0 = illimite ; un stock positif diminue a chaque achat (-1 = epuise).
    if (item.stock > 0) {
      const remaining = item.stock - 1;
      updateGuildConfig(interaction.guildId, { economy: { shop: cfg.shop.map((i) => (i.id === item.id ? { ...i, stock: remaining === 0 ? -1 : remaining } : i)) } });
    }
    await interaction.reply({ embeds: [successEmbed(ctx.t("eco.buy.ok", { name: item.name, price: fmt(item.price), currency: cfg.currency }))] });
  },
};

const inventory: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("inventaire").setDescription("Tes objets"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const lines = getInventory(interaction.guildId, interaction.user.id).map((i) => `• ${cfg.shop.find((s) => s.id === i.itemId)?.name ?? i.itemId} × ${i.quantity}`);
    await interaction.reply({ embeds: [embed().setTitle(ctx.t("eco.inventory.title", { user: interaction.user.username })).setDescription(lines.join("\n") || ctx.t("eco.inventory.empty"))], flags: MessageFlags.Ephemeral });
  },
};

const top: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("riches").setDescription("Classement des plus riches"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const medals = ["🥇", "🥈", "🥉"];
    const lines = richest(interaction.guildId).map((r, i) => `${medals[i] ?? `**${i + 1}.**`} <@${r.userId}> — ${fmt(r.balance)} ${cfg.currency}`);
    await interaction.reply({ embeds: [embed().setTitle(ctx.t("eco.top.title")).setDescription(lines.join("\n") || ctx.t("eco.top.empty"))], allowedMentions: { parse: [] } });
  },
};

const ecoAdmin: Command = {
  module: "economy",
  data: new SlashCommandBuilder()
    .setName("eco")
    .setDescription("Ajuster le solde d'un membre (staff)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addUserOption((o) => o.setName("membre").setDescription("Membre").setRequired(true))
    .addIntegerOption((o) => o.setName("montant").setDescription("Montant à ajouter (négatif pour retirer)").setRequired(true)),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre", true);
    const amount = addBalance(interaction.guildId, user.id, interaction.options.getInteger("montant", true));
    await interaction.reply({ embeds: [successEmbed(ctx.t("eco.admin", { user: `<@${user.id}>`, amount: fmt(amount), currency: cfgOf(interaction.guildId).currency }))], flags: MessageFlags.Ephemeral });
  },
};

export const economyModule: BotModule = {
  id: "economy",
  name: "Économie",
  description: "Monnaie du serveur, /daily avec série, /work, /pay, boutique de rôles et d'objets, inventaire.",
  toggleable: true,
  commands: [balance, daily, work, pay, shop, buy, inventory, top, ecoAdmin],
  events: [],
  settings: {
    title: "Économie",
    description: "Commandes : <code>/balance</code> <code>/daily</code> <code>/work</code> <code>/pay</code> <code>/boutique</code> <code>/acheter</code> <code>/inventaire</code> <code>/riches</code> <code>/eco</code> (staff).",
    fields: [
      { key: "currency", type: "text", label: "Symbole de la monnaie", max: 20 },
      { key: "dailyAmount", type: "number", label: "Montant du /daily", min: 0, max: 1000000 },
      { key: "dailyStreakBonus", type: "number", label: "Bonus par jour de série (30 jours max)", min: 0, max: 100000 },
      { key: "workMin", type: "number", label: "Gain minimum du /work", min: 0, max: 1000000 },
      { key: "workMax", type: "number", label: "Gain maximum du /work", min: 0, max: 1000000 },
      { key: "workCooldownMinutes", type: "number", label: "Délai entre deux /work (minutes)", min: 1, max: 10080 },
      { key: "jobs", type: "strings", label: "Phrases du /work (une par ligne)" },
      {
        key: "shop",
        type: "list",
        label: "Boutique",
        max: 50,
        fields: [
          { key: "name", type: "text", label: "Nom" },
          { key: "id", type: "id" },
          { key: "description", type: "text", label: "Description" },
          { key: "price", type: "number", label: "Prix", min: 0, max: 100000000 },
          { key: "roleId", type: "role", label: "Rôle donné à l'achat (vide = objet d'inventaire)" },
          { key: "stock", type: "number", label: "Stock (0 = illimité, -1 = épuisé)", min: -1, max: 100000 },
        ],
      },
    ],
  },
};
