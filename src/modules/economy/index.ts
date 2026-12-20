import crypto from "node:crypto";
import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { formatDuration } from "../../core/duration";
import { db } from "../../db";
import { moduleConfig, registerModuleDefaults, updateGuildConfig } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { embed, errorEmbed, successEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command } from "../../bot/types";
import { grantTemporaryRole } from "../core/roleCommands";
import { addBalance, addItem, consumeBuffUse, getInventory, getWallet, nextDailyStreak, recordWork, richest, setDaily, setShield, transfer, trySpend } from "./service";
import { activeBuff, applyBuff, FOODS, JOBS, WORK_LINES, workTipBonus } from "./catalog";
import { foodByName } from "./petService";
import { listShopPurchases } from "./shopHistory";
import { activeSeason, seasonLeaderboard, setupSeasons } from "./seasons";
import { advancedEconomyCommands, advancedEconomyComponents } from "./advanced";

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  price: number;
  roleId: string | null;
  stock: number;
  kind?: "item" | "shield" | "role" | "vip";
  durationMs?: number;
  availableFrom?: number;
  availableUntil?: number;
}

export interface EconomyConfig {
  currency: string;
  dailyAmount: number;
  dailyStreakBonus: number;
  workCooldownMinutes: number;
  shop: ShopItem[];
  /** Roles Animateur choisis dans le panel. */
  shopManagerRoleIds: string[];
}

registerModuleDefaults("economy", {
  currency: "🌙",
  dailyAmount: 250,
  dailyStreakBonus: 20,
  workCooldownMinutes: 120,
  shop: [
    { id: "shield", name: "Bouclier anti-rob/kill", description: "Protection contre +rob et +kill pendant 24 heures.", price: 800, roleId: null, stock: 0, kind: "shield", durationMs: 86_400_000 },
  ],
  shopManagerRoleIds: [],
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
    .setName("bal")
    .setDescription("Ton argent : liquide, banque et total")
    .addUserOption((o) => o.setName("membre").setDescription("Membre (toi par défaut)")),
  async execute(interaction, ctx) {
    const user = interaction.options.getUser("membre") ?? interaction.user;
    const w = getWallet(interaction.guildId, user.id);
    const currency = cfgOf(interaction.guildId).currency;
    await interaction.reply({
      embeds: [
        embed().setThumbnail(user.displayAvatarURL()).setDescription(
          `**${user.username}**\nPorte-monnaie : **${fmt(w.balance)}** ${currency}\nBanque : **${fmt(w.bankBalance)}** ${currency}\nTotal : **${fmt(w.balance + w.bankBalance)}** ${currency}`,
        ),
      ],
    });
  },
};

const daily: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("daily").setDescription("Récompense quotidienne"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const w = getWallet(interaction.guildId, interaction.user.id);
    const now = Date.now();
    const cooldown = Math.floor(86_400_000 * (activeBuff(w, now)?.type === "cooldown" ? 0.95 : 1));
    const streak = nextDailyStreak(w.lastDaily, w.dailyStreak, now, cooldown);
    if (streak === null) {
      return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.daily.wait", { time: formatDuration(w.lastDaily + cooldown - now) }))], flags: MessageFlags.Ephemeral });
    }
    const baseAmount = cfg.dailyAmount + cfg.dailyStreakBonus * Math.min(streak - 1, 30);
    const buff = activeBuff(w, now);
    const amount = applyBuff(baseAmount, buff, "daily", "all_gains");
    setDaily(interaction.guildId, interaction.user.id, now, streak);
    addBalance(interaction.guildId, interaction.user.id, amount);
    consumeBuffUse(interaction.guildId, interaction.user.id, ["daily", "all_gains"], now);
    await interaction.reply({ embeds: [successEmbed(ctx.t("eco.daily", { amount: fmt(amount), currency: cfg.currency, streak }))] });
  },
};

const work: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("work").setDescription("Travailler pour gagner des pièces"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const w = getWallet(interaction.guildId, interaction.user.id);
    const now = Date.now();
    if (w.prisonUntil > now) return interaction.reply({ embeds: [errorEmbed(`Tu es en prison jusqu’à <t:${Math.floor(w.prisonUntil / 1000)}:R>.`)], flags: MessageFlags.Ephemeral });
    const buff = activeBuff(w, now);
    const cooldown = Math.floor(cfg.workCooldownMinutes * 60_000 * (buff?.type === "cooldown" ? 0.95 : 1));
    if (now - w.lastWork < cooldown) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.work.wait", { time: formatDuration(w.lastWork + cooldown - now) }))], flags: MessageFlags.Ephemeral });
    const job = JOBS[w.jobId - 1] ?? JOBS[0];
    if (job.risky && crypto.randomInt(100) >= 70 + (buff?.type === "risk" ? buff.percent : 0)) {
      recordWork(interaction.guildId, interaction.user.id, now, 0);
      return interaction.reply({ embeds: [errorEmbed(`Ton travail de ${job.name} a échoué. Réessaie après le délai de travail.`)] });
    }
    const baseAmount = crypto.randomInt(job.min, job.max + 1);
    const amount = applyBuff(baseAmount, buff, "work", "xp_work", "all_gains");
    const tip = workTipBonus(job, amount, buff, crypto.randomInt(100));
    const total = amount + tip;
    recordWork(interaction.guildId, interaction.user.id, now, total);
    addBalance(interaction.guildId, interaction.user.id, total);
    consumeBuffUse(interaction.guildId, interaction.user.id, ["work", "xp_work", "all_gains"], now);
    const lines = WORK_LINES[job.id] ?? [];
    const line = lines.length ? `Tu as ${lines[crypto.randomInt(lines.length)]}` : `Tu as travaillé comme ${job.name}`;
    await interaction.reply({ embeds: [successEmbed(`💼 **${job.name}** · ${line} et gagné **${fmt(amount)}** ${cfg.currency}${tip ? ` + **${fmt(tip)}** de pourboire 🍸` : ""}.`)] });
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
        description: `${i.roleId ? `<@&${i.roleId}> ` : ""}${i.description || ""}${i.durationMs ? ` · durée : ${formatDuration(i.durationMs)}` : ""}`,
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
    const food = foodByName(query);
    if (food) {
      if (!trySpend(interaction.guildId, interaction.user.id, food.price)) {
        return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.poor", { balance: fmt(getWallet(interaction.guildId, interaction.user.id).balance), currency: cfg.currency }))], flags: MessageFlags.Ephemeral });
      }
      addItem(interaction.guildId, interaction.user.id, food.id);
      db().prepare("INSERT INTO shop_purchases (guild_id, user_id, item_id, item_name, price, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(interaction.guildId, interaction.user.id, food.id, food.name, food.price, cfg.currency, Date.now());
      return interaction.reply({ embeds: [successEmbed(`Tu as acheté **${food.name}** pour **${fmt(food.price)}** ${cfg.currency}.`)] });
    }
    const item = cfg.shop.find((i) => i.name.toLowerCase() === query) ?? cfg.shop.find((i) => i.name.toLowerCase().includes(query));
    if (!item) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.buy.notFound"))], flags: MessageFlags.Ephemeral });
    const now = Date.now();
    if ((item.availableFrom && now < item.availableFrom) || (item.availableUntil && now > item.availableUntil)) {
      return interaction.reply({ embeds: [errorEmbed("Cet article n’est pas disponible actuellement.")], flags: MessageFlags.Ephemeral });
    }
    if (item.roleId && interaction.member.roles.cache.has(item.roleId)) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.buy.owned"))], flags: MessageFlags.Ephemeral });
    if (item.stock < 0) return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.buy.soldOut"))], flags: MessageFlags.Ephemeral });
    if ((item.kind === "role" || item.kind === "vip") && !item.roleId) return interaction.reply({ embeds: [errorEmbed("Cet article n’a pas encore de rôle : le staff doit le choisir dans le panel.")], flags: MessageFlags.Ephemeral });
    if (!trySpend(interaction.guildId, interaction.user.id, item.price)) {
      return interaction.reply({ embeds: [errorEmbed(ctx.t("eco.poor", { balance: fmt(getWallet(interaction.guildId, interaction.user.id).balance), currency: cfg.currency }))], flags: MessageFlags.Ephemeral });
    }
    try {
      if (item.kind === "shield") {
        setShield(interaction.guildId, interaction.user.id, Date.now() + (item.durationMs ?? 86_400_000));
      } else if (item.roleId) {
        const role = interaction.guild.roles.cache.get(item.roleId);
        if (!role) throw new Error("Le rôle de l’article n’existe plus.");
        const duration = item.durationMs ?? (item.kind === "role" || item.kind === "vip" ? 7 * 86_400_000 : 0);
        if (duration) await grantTemporaryRole(interaction.member, role, duration, "Achat en boutique");
        else await interaction.member.roles.add(role, "Achat en boutique");
      } else {
        addItem(interaction.guildId, interaction.user.id, item.id);
      }
    } catch (error) {
      addBalance(interaction.guildId, interaction.user.id, item.price);
      return interaction.reply({ embeds: [errorEmbed(`Achat annulé : ${(error as Error).message}`)], flags: MessageFlags.Ephemeral });
    }
    // Stock limite : 0 = illimite ; un stock positif diminue a chaque achat (-1 = epuise).
    if (item.stock > 0) {
      const remaining = item.stock - 1;
      updateGuildConfig(interaction.guildId, { economy: { shop: cfg.shop.map((i) => (i.id === item.id ? { ...i, stock: remaining === 0 ? -1 : remaining } : i)) } });
    }
    db().prepare("INSERT INTO shop_purchases (guild_id, user_id, item_id, item_name, price, currency, role_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(interaction.guildId, interaction.user.id, item.id, item.name, item.price, cfg.currency, item.roleId, Date.now());
    await interaction.reply({ embeds: [successEmbed(ctx.t("eco.buy.ok", { name: item.name, price: fmt(item.price), currency: cfg.currency }))] });
  },
};

const inventory: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("inv").setDescription("Ton inventaire : nourritures et objets achetés"),
  async execute(interaction, ctx) {
    const cfg = cfgOf(interaction.guildId);
    const lines = getInventory(interaction.guildId, interaction.user.id).map((item) => {
      const food = FOODS.find((entry) => entry.id === item.itemId);
      return { food: !!food, line: `• ${food ? `${food.name} · rang ${food.rank}` : cfg.shop.find((shopItem) => shopItem.id === item.itemId)?.name ?? item.itemId} × ${item.quantity}` };
    });
    const foods = lines.filter((l) => l.food).map((l) => l.line);
    const objects = lines.filter((l) => !l.food).map((l) => l.line);
    const body = [foods.length ? `**🍖 Nourritures** (pour \`+feed\`)\n${foods.join("\n")}` : "", objects.length ? `**🎁 Objets**\n${objects.join("\n")}` : ""].filter(Boolean).join("\n\n");
    await interaction.reply({ embeds: [embed().setTitle(ctx.t("eco.inventory.title", { user: interaction.user.username })).setDescription(body || ctx.t("eco.inventory.empty"))], flags: MessageFlags.Ephemeral });
  },
};

const purchases: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("achats").setDescription("Consulter l’historique de tes achats en boutique"),
  async execute(interaction) {
    const history = listShopPurchases(interaction.guildId, interaction.user.id, 15);
    const lines = history.map((purchase) => {
      const state = purchase.status === "refunded" ? " · remboursé" : "";
      return `• ${new Date(purchase.createdAt).toLocaleDateString("fr-FR")} — **${purchase.itemName}** · ${fmt(purchase.price)} ${purchase.currency}${state}`;
    });
    await interaction.reply({
      embeds: [embed().setTitle("Tes achats récents").setDescription(lines.join("\n") || "Aucun achat enregistré.")],
      flags: MessageFlags.Ephemeral,
    });
  },
};

const seasonRanking: Command = {
  module: "economy",
  data: new SlashCommandBuilder().setName("saison").setDescription("Consulter le classement de la saison en cours"),
  async execute(interaction) {
    const season = activeSeason(interaction.guildId);
    if (!season) return interaction.reply({ embeds: [embed().setDescription("Aucune saison active sur ce serveur.")], flags: MessageFlags.Ephemeral });
    const lines = seasonLeaderboard(interaction.guildId, season.id, 10).map((score, index) =>
      `${index + 1}. <@${score.userId}> — ${score.xp} XP · ${fmt(score.coins)} pièces · ${score.work} session(s) de travail`,
    );
    await interaction.reply({
      embeds: [embed().setTitle(`🏆 ${season.name}`).setDescription(lines.join("\n") || "Le classement se remplira avec l’activité.")],
      allowedMentions: { parse: [] },
    });
  },
};

function topCommand(name: "argent-top" | "top-argent"): Command {
  return {
    module: "economy",
    data: new SlashCommandBuilder().setName(name).setDescription("Classement des plus riches (liquide + banque)"),
    async execute(interaction, ctx) {
      const cfg = cfgOf(interaction.guildId);
      const medals = ["🥇", "🥈", "🥉"];
      const lines = richest(interaction.guildId).map((r, i) => `${medals[i] ?? `**${i + 1}.**`} <@${r.userId}> — ${fmt(r.balance)} ${cfg.currency}`);
      await interaction.reply({ embeds: [embed().setTitle(ctx.t("eco.top.title")).setDescription(lines.join("\n") || ctx.t("eco.top.empty"))], allowedMentions: { parse: [] } });
    },
  };
}

export const economyModule: BotModule = {
  id: "economy",
  name: "Économie",
  description: "Monnaie du serveur, +daily avec série, +work, +pay, boutique de rôles et d'objets, inventaire.",
  toggleable: true,
  commands: [balance, daily, work, pay, shop, buy, inventory, purchases, seasonRanking, topCommand("argent-top"), topCommand("top-argent"), ...advancedEconomyCommands],
  events: [],
  components: advancedEconomyComponents,
  setup: setupSeasons,
  settings: {
    title: "Économie",
    description:
      "Argent liquide et banque (<code>+bal</code> <code>+dep</code> <code>+ret</code>), <code>+daily</code> <code>+weekly</code> <code>+work</code> avec 25 métiers (<code>+job</code>), <code>+rob</code> <code>+robbank</code> <code>+kill</code>, animaux (<code>+pets</code>), entreprises (<code>+ent-creer</code>…), boutique. Admins : <code>+addmoney</code> <code>+removemoney</code> <code>+eco-reset</code>. Explications complètes : page /docs.",
    fields: [
      { key: "currency", type: "text", label: "Symbole de la monnaie", max: 20 },
      { key: "dailyAmount", type: "number", label: "Montant du +daily", min: 0, max: 1000000 },
      { key: "dailyStreakBonus", type: "number", label: "Bonus par jour de série (30 jours max)", min: 0, max: 100000 },
      { key: "workCooldownMinutes", type: "number", label: "Délai entre deux +work (minutes)", min: 1, max: 10080 },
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
          { key: "kind", type: "select", label: "Type d’article", options: [["item", "Objet"], ["shield", "Bouclier"], ["role", "Rôle temporaire"], ["vip", "Grade VIP"]] },
          { key: "roleId", type: "role", label: "Rôle donné à l'achat (vide = objet d'inventaire)" },
          { key: "durationMs", type: "duration", label: "Durée du rôle ou du bouclier" },
          { key: "stock", type: "number", label: "Stock (0 = illimité, -1 = épuisé)", min: -1, max: 100000 },
        ],
      },
    ],
  },
};
