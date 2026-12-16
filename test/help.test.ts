import { test } from "node:test";
import assert from "node:assert/strict";
import { commands } from "../src/bot/registry";
import { categoryById, commandsOf, HELP_CATEGORIES, helpMessage, helpPages } from "../src/modules/core/helpMenu";

test("+aide : chaque commande apparaît dans au moins une catégorie", () => {
  const covered = new Set(HELP_CATEGORIES.flatMap((c) => commandsOf(c).map((cmd) => cmd.data.name)));
  for (const name of commands.keys()) if (name !== "stickers") assert.ok(covered.has(name), `+${name} absente de l'aide`);
});

test("+aide : pages dans la limite d'un embed, menu à choix multiple et boutons de page", async () => {
  const all = HELP_CATEGORIES.map((c) => c.id);
  const pages = await helpPages(all);
  assert.ok(pages.length >= HELP_CATEGORIES.length);
  for (const page of pages) assert.ok(page.body.length <= 4096, `${page.title} trop longue`);
  const message = await helpMessage("Nova", all, 1);
  const json = message.components.map((row) => row.toJSON());
  assert.equal(json.length, 2);
  const menu = json[0].components[0] as { custom_id: string; max_values: number };
  assert.equal(menu.custom_id, "aide:menu");
  assert.equal(menu.max_values, HELP_CATEGORIES.length);
  for (const c of json[1].components as { custom_id: string }[]) assert.ok(c.custom_id.length <= 100);
  assert.match(message.embeds[0].toJSON().footer?.text ?? "", /^Page 2\//);
});

test("+aide : accueil sans sélection, et anciens types acceptés", async () => {
  const home = await helpMessage("Nova", []);
  assert.match(home.embeds[0].toJSON().title ?? "", /Aide de Nova/);
  assert.equal(home.components.length, 1);
  assert.equal(categoryById("pets")?.id, "animaux");
});
