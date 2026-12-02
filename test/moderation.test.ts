import { test } from "node:test";
import assert from "node:assert/strict";
import { Collection } from "discord.js";
import type { EscalationStep } from "../src/core/guildConfig";
import { commands } from "../src/bot/registry";
import { purgeMatches } from "../src/modules/moderation/commands";
import { caseCard } from "../src/modules/moderation/actions";
import { logCard } from "../src/modules/logs/card";
import { t } from "../src/i18n";
import { checkHierarchy } from "../src/modules/moderation/hierarchy";
import { activeStrikePoints, createCase, deactivateCase, escalationFor, getCase, listCases } from "../src/modules/moderation/service";

const GUILD = "300000000000000003";
const DAY = 86_400_000;

test("les numeros de dossier s'incrementent par serveur", () => {
  const a = createCase({ guildId: GUILD, type: "warn", userId: "u1", moderatorId: "m1", reason: "spam", points: 1 });
  const b = createCase({ guildId: GUILD, type: "kick", userId: "u2", moderatorId: "m1" });
  const other = createCase({ guildId: "399999999999999999", type: "warn", userId: "u1", moderatorId: "m1" });
  assert.equal(b.caseNumber, a.caseNumber + 1);
  assert.equal(other.caseNumber, 1);
  assert.equal(getCase(GUILD, a.caseNumber)?.reason, "spam");
  assert.equal(listCases(GUILD, "u1").length, 1);
});

test("points de strike : expiration et pardon", () => {
  const now = 1_000 * DAY;
  createCase({ guildId: GUILD, type: "warn", userId: "s1", moderatorId: "m", points: 2, now: now - 40 * DAY });
  const recent = createCase({ guildId: GUILD, type: "warn", userId: "s1", moderatorId: "m", points: 3, now: now - DAY });
  createCase({ guildId: GUILD, type: "warn", userId: "s1", moderatorId: "m", points: 1, now });
  assert.equal(activeStrikePoints(GUILD, "s1", 30, now), 4);
  assert.equal(activeStrikePoints(GUILD, "s1", 0, now), 6);
  assert.equal(deactivateCase(GUILD, recent.caseNumber), true);
  assert.equal(deactivateCase(GUILD, recent.caseNumber), false);
  assert.equal(activeStrikePoints(GUILD, "s1", 30, now), 1);
});

test("escalade : palier franchi, plusieurs paliers, aucun palier", () => {
  const steps: EscalationStep[] = [
    { threshold: 3, action: "mute", durationMs: 3_600_000 },
    { threshold: 5, action: "kick" },
    { threshold: 7, action: "ban" },
  ];
  assert.equal(escalationFor(steps, 0, 2), null);
  assert.equal(escalationFor(steps, 2, 3)?.action, "mute");
  assert.equal(escalationFor(steps, 3, 4), null, "un palier deja depasse ne se redeclenche pas");
  assert.equal(escalationFor(steps, 2, 6)?.action, "kick", "la plus haute sanction franchie l'emporte");
  assert.equal(escalationFor(steps, 6, 20)?.action, "ban");
  assert.equal(escalationFor([], 0, 99), null);
});

test("hierarchie des roles", () => {
  const base = { ownerId: "owner", bot: { id: "bot", highestPosition: 10 } };
  const mod = { id: "mod", highestPosition: 8 };
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: { id: "x", highestPosition: 3 } }), "ok");
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: mod }), "self");
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: { id: "owner", highestPosition: 0 } }), "owner");
  assert.equal(checkHierarchy({ ...base, moderator: mod, target: { id: "x", highestPosition: 8 } }), "moderator");
  // Le proprietaire peut viser plus haut que lui-meme, mais jamais au-dessus du bot.
  const owner = { id: "owner", highestPosition: 1 };
  assert.equal(checkHierarchy({ ...base, moderator: owner, target: { id: "x", highestPosition: 9 } }), "ok");
  assert.equal(checkHierarchy({ ...base, moderator: owner, target: { id: "x", highestPosition: 10 } }), "bot");
});

test("filtres de /purge", () => {
  const msg = (over: Partial<{ bot: boolean; id: string; content: string; embeds: number; files: number }>) => ({
    author: { id: over.id ?? "u", bot: over.bot ?? false },
    content: over.content ?? "",
    embeds: new Array(over.embeds ?? 0).fill({}),
    attachments: new Collection(Array.from({ length: over.files ?? 0 }, (_, i) => [String(i), {}])),
  }) as never;
  assert.equal(purgeMatches(msg({}), null, null), true);
  assert.equal(purgeMatches(msg({ id: "a" }), null, "b"), false);
  assert.equal(purgeMatches(msg({ bot: true }), "bots", null), true);
  assert.equal(purgeMatches(msg({}), "bots", null), false);
  assert.equal(purgeMatches(msg({ content: "va sur https://x.y" }), "liens", null), true);
  assert.equal(purgeMatches(msg({ content: "discord.gg/abc" }), "liens", null), true);
  assert.equal(purgeMatches(msg({ content: "salut" }), "liens", null), false);
  assert.equal(purgeMatches(msg({ embeds: 1 }), "embeds", null), true);
  assert.equal(purgeMatches(msg({ files: 2 }), "fichiers", null), true);
});

test("toutes les commandes slash sont valides pour l'API Discord", () => {
  assert.ok(commands.size >= 15);
  for (const command of commands.values()) {
    const json = command.data.toJSON();
    assert.match(json.name, /^[a-z0-9_-]{1,32}$/);
    assert.ok(json.description.length >= 1 && json.description.length <= 100, json.name);
    for (const option of json.options ?? []) assert.ok(option.description.length <= 100, `${json.name}.${option.name}`);
  }
  // Moindre privilege : aucune commande ne doit exiger Administrator.
  for (const command of commands.values()) assert.notEqual(command.data.toJSON().default_member_permissions, "8");
});

test("carte de log generique : avec membre, sans membre, blocs avant/apres", () => {
  const withUser = JSON.stringify(
    logCard({
      target: { id: "1", username: "nuit", avatarUrl: "https://x/a.png" },
      color: 1,
      headline: "✏️ **Message modifié**",
      blocks: [
        { label: "Avant", text: "salut" },
        { label: "Après", text: "salut ```hack```" },
      ],
      footer: ["🆔 `9`"],
    }).toJSON(),
  );
  assert.match(withUser, /"url":"https:\/\/x\/a.png"/);
  assert.match(withUser, /\*\*Avant\*\*\\n```\\nsalut\\n```/);
  assert.match(withUser, /salut ʼʼʼhackʼʼʼ/);
  assert.match(withUser, /-# 🆔 `9`/);
  const noTarget = logCard({ title: "Serveur", thumbnailUrl: null, color: 1, headline: "🧹 purge", footer: [] }).toJSON();
  assert.equal(noTarget.components[0].type, 10, "sans vignette : simple texte en en-tete");
  assert.match(JSON.stringify(noTarget), /## Serveur/);
});

test("carte de log d'une sanction : PP, duree, raison et statut du MP", () => {
  const ctx = { t: (key: string, vars: Record<string, string | number> = {}) => t("fr", key, vars) };
  const c = createCase({ guildId: GUILD, type: "mute", userId: "638039731300728887", moderatorId: "42", reason: "spam ```x```", durationMs: 60_000, now: 1_000_000 });
  const user = { id: "638039731300728887", username: "feelsmanvt", displayAvatarURL: () => "https://cdn.discordapp.com/avatars/1/a.png" };
  const json = JSON.stringify(caseCard(c, user as never, ctx, false).toJSON());
  assert.match(json, /## <@638039731300728887> \(feelsmanvt\)/);
  assert.match(json, /avatars\/1\/a\.png/, "la PP du membre sanctionne sert de vignette");
  assert.match(json, /⏱️ \*\*Mute\*\* <t:1060:R> \(`1m`\) :/);
  assert.match(json, /spam ʼʼʼxʼʼʼ/, "les ``` de la raison ne cassent pas le bloc");
  assert.match(json, /Le DM n'a pas été envoyé/);
  assert.match(json, new RegExp(`#${c.caseNumber}\` • Mod : <@42>`));
  assert.doesNotMatch(JSON.stringify(caseCard(c, user as never, ctx, null).toJSON()), /DM/, "pas de ligne MP quand sans objet");
});