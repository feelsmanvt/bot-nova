import type { Command, ComponentHandler, EventHandler } from "./types";
import { coreModule } from "../modules/core";
import { moderationModule } from "../modules/moderation";
import { logsModule } from "../modules/logs";
import { automodModule } from "../modules/automod";
import { antiraidModule } from "../modules/antiraid";
import { antinukeModule } from "../modules/antinuke";
import { verificationModule } from "../modules/verification";
import { backupsModule } from "../modules/backups";

export interface BotModule {
  id: string;
  /** Peut etre desactive depuis le dashboard (le module "core" ne l'est jamais). */
  toggleable: boolean;
  commands: Command[];
  events: EventHandler<any>[];
  components?: ComponentHandler[];
  /** Appele une fois au demarrage (enregistrement des taches planifiees...). */
  setup?: () => void;
}

/** Ordre = ordre d'affichage sur le dashboard. Ajouter ici chaque nouveau module. */
export const modules: BotModule[] = [
  coreModule,
  moderationModule,
  logsModule,
  automodModule,
  antiraidModule,
  antinukeModule,
  verificationModule,
  backupsModule,
];

export const commands = new Map<string, Command>();
export const components = new Map<string, ComponentHandler>();
for (const mod of modules) {
  for (const command of mod.commands) {
    if (commands.has(command.data.name)) throw new Error(`Commande en double : /${command.data.name}`);
    commands.set(command.data.name, command);
  }
  for (const component of mod.components ?? []) {
    if (components.has(component.prefix)) throw new Error(`Prefixe de composant en double : ${component.prefix}`);
    components.set(component.prefix, component);
  }
}

export const events: EventHandler<any>[] = modules.flatMap((m) => m.events);

export function setupModules(): void {
  for (const mod of modules) mod.setup?.();
}
