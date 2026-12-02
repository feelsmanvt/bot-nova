import type { Command, EventHandler } from "./types";
import { coreModule } from "../modules/core";
import { moderationModule } from "../modules/moderation";
import { logsModule } from "../modules/logs";

export interface BotModule {
  id: string;
  /** Peut etre desactive depuis le dashboard (le module "core" ne l'est jamais). */
  toggleable: boolean;
  commands: Command[];
  events: EventHandler<any>[];
  /** Appele une fois au demarrage (enregistrement des taches planifiees...). */
  setup?: () => void;
}

/** Ordre = ordre d'affichage sur le dashboard. Ajouter ici chaque nouveau module. */
export const modules: BotModule[] = [coreModule, moderationModule, logsModule];

export const commands = new Map<string, Command>();
for (const mod of modules) {
  for (const command of mod.commands) {
    if (commands.has(command.data.name)) throw new Error(`Commande en double : /${command.data.name}`);
    commands.set(command.data.name, command);
  }
}

export const events: EventHandler<any>[] = modules.flatMap((m) => m.events);

export function setupModules(): void {
  for (const mod of modules) mod.setup?.();
}
