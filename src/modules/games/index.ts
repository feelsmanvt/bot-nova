import crypto from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder } from "discord.js";
import { moduleConfig } from "../../core/guildConfig";
import { registerStrings } from "../../i18n";
import { COLORS, embed, errorEmbed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import type { Command, CommandContext, ComponentHandler } from "../../bot/types";
import type { EconomyConfig } from "../economy";
import { rewardBalance, getWallet, trySpend } from "../economy/service";
import { blackjackOutcome, blackjackPayout, dealerPlay, handValue, isBlackjack, newDeck, RPS, rpsResult, showHand, slotMultiplier, spin, type Card, type Rps } from "./logic";

registerStrings({
  fr: {
    "module.games": "Mini-jeux",
    "games.poor": "Mise impossible : tu as {balance} {currency}.",
    "games.coin.heads": "Pile",
    "games.coin.tails": "Face",
    "games.coin.result": "🪙 La pièce tombe sur **{side}** !",
    "games.bet.win": "Tu gagnes **{amount}** {currency} !",
    "games.bet.lose": "Tu perds ta mise de {amount} {currency}.",
    "games.dice": "🎲 Tu lances {count} dé(s) à {faces} faces : {rolls} (total **{total}**)",
    "games.8ball.title": "🎱 Boule magique",
    "games.rps.prompt": "Pierre, feuille ou ciseaux ?",
    "games.rps.result": "Tu joues {player}, je joue {bot} : {outcome}",
    "games.rps.win": "**tu gagnes !**",
    "games.rps.lose": "**je gagne !**",
    "games.rps.draw": "**égalité !**",
    "games.bj.title": "🃏 Blackjack — mise : {bet} {currency}",
    "games.bj.you": "Ta main ({value})",
    "games.bj.dealer": "Croupier ({value})",
    "games.bj.hit": "Tirer",
    "games.bj.stand": "Rester",
    "games.bj.blackjack": "🎉 Blackjack ! +{amount} {currency}",
    "games.bj.win": "🎉 Gagné ! +{amount} {currency}",
    "games.bj.push": "🤝 Égalité, mise rendue.",
    "games.bj.lose": "💀 Perdu, -{amount} {currency}",
    "games.bj.notYours": "Ce n'est pas ta partie.",
    "games.bj.expired": "Partie expirée.",
    "games.slots.result": "🎰 | {reels} |",
    "games.slots.win": "x{mult} : tu gagnes **{amount}** {currency} !",
    "games.slots.lose": "Perdu, -{amount} {currency}.",
  },
  en: {
    "module.games": "Mini-games",
    "games.poor": "Bet impossible: you have {balance} {currency}.",
    "games.coin.heads": "Heads",
    "games.coin.tails": "Tails",
    "games.coin.result": "🪙 The coin lands on **{side}**!",
    "games.bet.win": "You win **{amount}** {currency}!",
    "games.bet.lose": "You lose your {amount} {currency} bet.",
    "games.dice": "🎲 You roll {count} {faces}-sided dice: {rolls} (total **{total}**)",
    "games.8ball.title": "🎱 Magic 8-ball",
    "games.rps.prompt": "Rock, paper or scissors?",
    "games.rps.result": "You play {player}, I play {bot}: {outcome}",
    "games.rps.win": "**you win!**",
    "games.rps.lose": "**I win!**",
    "games.rps.draw": "**draw!**",
    "games.bj.title": "🃏 Blackjack — bet: {bet} {currency}",
    "games.bj.you": "Your hand ({value})",
    "games.bj.dealer": "Dealer ({value})",
    "games.bj.hit": "Hit",
    "games.bj.stand": "Stand",
    "games.bj.blackjack": "🎉 Blackjack! +{amount} {currency}",
    "games.bj.win": "🎉 You win! +{amount} {currency}",
    "games.bj.push": "🤝 Push, bet returned.",
    "games.bj.lose": "💀 You lose, -{amount} {currency}",
    "games.bj.notYours": "This is not your game.",
    "games.bj.expired": "Game expired.",
    "games.slots.result": "🎰 | {reels} |",
    "games.slots.win": "x{mult}: you win **{amount}** {currency}!",
    "games.slots.lose": "You lose, -{amount} {currency}.",
  },
  es: {
    "module.games": "Minijuegos",
    "games.poor": "Apuesta imposible: tienes {balance} {currency}.",
    "games.coin.heads": "Cara",
    "games.coin.tails": "Cruz",
    "games.coin.result": "🪙 ¡La moneda cae en **{side}**!",
    "games.bet.win": "¡Ganas **{amount}** {currency}!",
    "games.bet.lose": "Pierdes tu apuesta de {amount} {currency}.",
    "games.dice": "🎲 Lanzas {count} dado(s) de {faces} caras: {rolls} (total **{total}**)",
    "games.8ball.title": "🎱 Bola mágica",
    "games.rps.prompt": "¿Piedra, papel o tijera?",
    "games.rps.result": "Juegas {player}, yo juego {bot}: {outcome}",
    "games.rps.win": "**¡ganas!**",
    "games.rps.lose": "**¡gano yo!**",
    "games.rps.draw": "**¡empate!**",
    "games.bj.title": "🃏 Blackjack — apuesta: {bet} {currency}",
    "games.bj.you": "Tu mano ({value})",
    "games.bj.dealer": "Crupier ({value})",
    "games.bj.hit": "Pedir",
    "games.bj.stand": "Plantarse",
    "games.bj.blackjack": "🎉 ¡Blackjack! +{amount} {currency}",
    "games.bj.win": "🎉 ¡Ganas! +{amount} {currency}",
    "games.bj.push": "🤝 Empate, apuesta devuelta.",
    "games.bj.lose": "💀 Pierdes, -{amount} {currency}",
    "games.bj.notYours": "Esta no es tu partida.",
    "games.bj.expired": "Partida caducada.",
    "games.slots.result": "🎰 | {reels} |",
    "games.slots.win": "x{mult}: ¡ganas **{amount}** {currency}!",
    "games.slots.lose": "Pierdes, -{amount} {currency}.",
  },
});

const EIGHT_BALL = [
  "C'est certain.",
  "Sans aucun doute.",
  "Oui, définitivement.",
  "Tu peux compter dessus.",
  "Très probablement.",
  "Les étoiles disent oui.",
  "Réponse floue, essaie encore.",
  "Redemande plus tard.",
  "Mieux vaut ne pas te le dire maintenant.",
  "Concentre-toi et redemande.",
  "N'y compte pas.",
  "Ma réponse est non.",
  "La nuit dit non.",
  "Très douteux.",
];

const currency = (guildId: string) => moduleConfig<EconomyConfig>(guildId, "economy").currency;
const fmt = (n: number) => n.toLocaleString("fr-FR");

/** Debite la mise ; renvoie un message d'erreur si le solde est insuffisant. */
function takeBet(guildId: string, userId: string, bet: number, ctx: Pick<CommandContext, "t">): string | null {
  if (bet <= 0) return null;
  if (trySpend(guildId, userId, bet)) return null;
  return ctx.t("games.poor", { balance: fmt(getWallet(guildId, userId).balance), currency: currency(guildId) });
}

const betOption = (b: SlashCommandBuilder) => b.addIntegerOption((o) => o.setName("mise").setDescription("Mise en pièces (optionnelle)").setMinValue(1).setMaxValue(1_000_000));

const coinflip: Command = {
  module: "games",
  data: betOption(
    new SlashCommandBuilder()
      .setName("coinflip")
      .setDescription("Pile ou face")
      .addStringOption((o) =>
        o
          .setName("choix")
          .setDescription("Ton pari")
          .addChoices({ name: "Pile", value: "heads" }, { name: "Face", value: "tails" }),
      ) as SlashCommandBuilder,
  ),
  async execute(interaction, ctx) {
    const bet = interaction.options.getInteger("mise") ?? 0;
    const choice = interaction.options.getString("choix") ?? "heads";
    const error = takeBet(interaction.guildId, interaction.user.id, bet, ctx);
    if (error) return interaction.reply({ embeds: [errorEmbed(error)], flags: MessageFlags.Ephemeral });
    const side = crypto.randomInt(2) === 0 ? "heads" : "tails";
    let text = ctx.t("games.coin.result", { side: ctx.t(`games.coin.${side}`) });
    if (bet > 0) {
      const won = side === choice;
      if (won) rewardBalance(interaction.guildId, interaction.user.id, bet * 2);
      text += `\n${ctx.t(won ? "games.bet.win" : "games.bet.lose", { amount: fmt(won ? bet * 2 : bet), currency: currency(interaction.guildId) })}`;
    }
    await interaction.reply({ embeds: [embed().setDescription(text)] });
  },
};

const dice: Command = {
  module: "games",
  data: new SlashCommandBuilder()
    .setName("dice")
    .setDescription("Lancer des dés")
    .addIntegerOption((o) => o.setName("faces").setDescription("Nombre de faces (6 par défaut)").setMinValue(2).setMaxValue(1000))
    .addIntegerOption((o) => o.setName("nombre").setDescription("Nombre de dés (1 par défaut)").setMinValue(1).setMaxValue(20)),
  async execute(interaction, ctx) {
    const faces = interaction.options.getInteger("faces") ?? 6;
    const count = interaction.options.getInteger("nombre") ?? 1;
    const rolls = Array.from({ length: count }, () => crypto.randomInt(1, faces + 1));
    await interaction.reply({ embeds: [embed().setDescription(ctx.t("games.dice", { count, faces, rolls: rolls.map((r) => `\`${r}\``).join(" "), total: rolls.reduce((a, b) => a + b, 0) }))] });
  },
};

const eightBall: Command = {
  module: "games",
  data: new SlashCommandBuilder()
    .setName("8ball")
    .setDescription("Pose une question à la boule magique")
    .addStringOption((o) => o.setName("question").setDescription("Ta question").setRequired(true).setMaxLength(250)),
  async execute(interaction, ctx) {
    const answer = EIGHT_BALL[crypto.randomInt(EIGHT_BALL.length)];
    await interaction.reply({ embeds: [embed().setTitle(ctx.t("games.8ball.title")).setDescription(`> ${interaction.options.getString("question", true)}\n\n**${answer}**`)] });
  },
};

const RPS_EMOJI: Record<Rps, string> = { pierre: "🪨", feuille: "📄", ciseaux: "✂️" };

const rps: Command = {
  module: "games",
  data: new SlashCommandBuilder().setName("rps").setDescription("Pierre-feuille-ciseaux contre le bot"),
  async execute(interaction, ctx) {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      RPS.map((r) => new ButtonBuilder().setCustomId(`rps:${interaction.user.id}:${r}`).setEmoji(RPS_EMOJI[r]).setStyle(ButtonStyle.Secondary)),
    );
    await interaction.reply({ embeds: [embed().setDescription(ctx.t("games.rps.prompt"))], components: [row] });
  },
};

// ---- Blackjack (etat en memoire, 5 minutes) ----

interface BjGame {
  userId: string;
  guildId: string;
  bet: number;
  deck: Card[];
  player: Card[];
  dealer: Card[];
  expires: number;
}
const bjGames = new Map<string, BjGame>();

function bjView(game: BjGame, ctx: Pick<CommandContext, "t">, id: string, finished: string | null, revealDealer: boolean) {
  const cur = currency(game.guildId);
  const dealerShown = revealDealer ? game.dealer : [game.dealer[0]];
  const e = embed(finished ? (finished.includes("💀") ? COLORS.danger : COLORS.success) : COLORS.accent)
    .setTitle(ctx.t("games.bj.title", { bet: fmt(game.bet), currency: cur }))
    .addFields(
      { name: ctx.t("games.bj.you", { value: handValue(game.player) }), value: showHand(game.player), inline: true },
      { name: ctx.t("games.bj.dealer", { value: revealDealer ? handValue(game.dealer) : "?" }), value: showHand(dealerShown) + (revealDealer ? "" : " `??`"), inline: true },
    );
  if (finished) e.setDescription(finished);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`bj:${id}:hit`).setLabel(ctx.t("games.bj.hit")).setStyle(ButtonStyle.Primary).setDisabled(!!finished),
    new ButtonBuilder().setCustomId(`bj:${id}:stand`).setLabel(ctx.t("games.bj.stand")).setStyle(ButtonStyle.Secondary).setDisabled(!!finished),
  );
  return { embeds: [e], components: [row] };
}

function bjFinish(game: BjGame, ctx: Pick<CommandContext, "t">): string {
  if (handValue(game.player) <= 21) game.dealer = dealerPlay(game.dealer, game.deck);
  const outcome = blackjackOutcome(game.player, game.dealer);
  const payout = blackjackPayout(outcome, game.bet);
  if (payout > 0) rewardBalance(game.guildId, game.userId, payout);
  const cur = currency(game.guildId);
  if (outcome === "push") return ctx.t("games.bj.push");
  if (outcome === "lose") return ctx.t("games.bj.lose", { amount: fmt(game.bet), currency: cur });
  return ctx.t(outcome === "blackjack" ? "games.bj.blackjack" : "games.bj.win", { amount: fmt(payout - game.bet), currency: cur });
}

const blackjack: Command = {
  module: "games",
  data: new SlashCommandBuilder()
    .setName("blackjack")
    .setDescription("Partie de blackjack contre le croupier")
    .addIntegerOption((o) => o.setName("mise").setDescription("Mise en pièces").setRequired(true).setMinValue(1).setMaxValue(1_000_000)),
  async execute(interaction, ctx) {
    const bet = interaction.options.getInteger("mise", true);
    const error = takeBet(interaction.guildId, interaction.user.id, bet, ctx);
    if (error) return interaction.reply({ embeds: [errorEmbed(error)], flags: MessageFlags.Ephemeral });
    const deck = newDeck();
    const game: BjGame = { userId: interaction.user.id, guildId: interaction.guildId, bet, deck, player: [deck.pop()!, deck.pop()!], dealer: [deck.pop()!, deck.pop()!], expires: Date.now() + 5 * 60_000 };
    const id = crypto.randomBytes(4).toString("hex");
    if (isBlackjack(game.player)) return interaction.reply(bjView(game, ctx, id, bjFinish(game, ctx), true));
    bjGames.set(id, game);
    await interaction.reply(bjView(game, ctx, id, null, false));
  },
};

const slots: Command = {
  module: "games",
  data: new SlashCommandBuilder()
    .setName("slots")
    .setDescription("Machine à sous")
    .addIntegerOption((o) => o.setName("mise").setDescription("Mise en pièces").setRequired(true).setMinValue(1).setMaxValue(1_000_000)),
  async execute(interaction, ctx) {
    const bet = interaction.options.getInteger("mise", true);
    const error = takeBet(interaction.guildId, interaction.user.id, bet, ctx);
    if (error) return interaction.reply({ embeds: [errorEmbed(error)], flags: MessageFlags.Ephemeral });
    const reels = spin();
    const mult = slotMultiplier(reels);
    const win = Math.floor(bet * mult);
    if (win > 0) rewardBalance(interaction.guildId, interaction.user.id, win);
    const cur = currency(interaction.guildId);
    const text = `${ctx.t("games.slots.result", { reels: reels.join(" | ") })}\n\n${win > 0 ? ctx.t("games.slots.win", { mult, amount: fmt(win), currency: cur }) : ctx.t("games.slots.lose", { amount: fmt(bet), currency: cur })}`;
    await interaction.reply({ embeds: [embed(win > 0 ? COLORS.success : COLORS.danger).setDescription(text)] });
  },
};

const rpsComponent: ComponentHandler = {
  prefix: "rps",
  module: "games",
  async handle(interaction, ctx, [userId, choice]) {
    if (!interaction.isButton()) return;
    if (interaction.user.id !== userId) return interaction.reply({ embeds: [errorEmbed(ctx.t("games.bj.notYours"))], flags: MessageFlags.Ephemeral });
    const player = choice as Rps;
    const bot = RPS[crypto.randomInt(3)];
    const outcome = rpsResult(player, bot);
    await interaction.update({
      embeds: [embed().setDescription(ctx.t("games.rps.result", { player: `${RPS_EMOJI[player]} ${player}`, bot: `${RPS_EMOJI[bot]} ${bot}`, outcome: ctx.t(`games.rps.${outcome}`) }))],
      components: [],
    });
  },
};

const bjComponent: ComponentHandler = {
  prefix: "bj",
  module: "games",
  async handle(interaction, ctx, [id, action]) {
    if (!interaction.isButton()) return;
    const game = bjGames.get(id);
    if (!game || game.expires < Date.now()) {
      bjGames.delete(id);
      return interaction.reply({ embeds: [errorEmbed(ctx.t("games.bj.expired"))], flags: MessageFlags.Ephemeral });
    }
    if (interaction.user.id !== game.userId) return interaction.reply({ embeds: [errorEmbed(ctx.t("games.bj.notYours"))], flags: MessageFlags.Ephemeral });
    if (action === "hit") {
      game.player.push(game.deck.pop()!);
      if (handValue(game.player) < 21) return interaction.update(bjView(game, ctx, id, null, false));
    }
    bjGames.delete(id);
    await interaction.update(bjView(game, ctx, id, bjFinish(game, ctx), true));
  },
};

export const gamesModule: BotModule = {
  id: "games",
  name: "Mini-jeux",
  description: "Pile ou face, dés, 8ball, pierre-feuille-ciseaux, blackjack et machine à sous (mises en pièces).",
  toggleable: true,
  commands: [coinflip, dice, eightBall, rps, blackjack, slots],
  components: [rpsComponent, bjComponent],
  events: [],
};
