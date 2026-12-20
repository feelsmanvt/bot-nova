import { ranksModule } from "../modules/ranks";
import type { Command, ComponentHandler, EventHandler } from "./types";
import type { ModuleSettings } from "../web/schema";
import { coreModule } from "../modules/core";
import { moderationModule } from "../modules/moderation";
import { logsModule } from "../modules/logs";
import { automodModule } from "../modules/automod";
import { antiraidModule } from "../modules/antiraid";
import { antinukeModule } from "../modules/antinuke";
import { verificationModule } from "../modules/verification";
import { backupsModule } from "../modules/backups";
import { rolesModule } from "../modules/roles";
import { welcomeModule } from "../modules/welcome";
import { suggestionsModule } from "../modules/suggestions";
import { invitesModule } from "../modules/invites";
import { ticketsModule } from "../modules/tickets";
import { bumpModule } from "../modules/bump";
import { levelsModule } from "../modules/levels";
import { giveawaysModule } from "../modules/giveaways";
import { questsModule } from "../modules/quests";
import { analyticsModule } from "../modules/analytics";
import { pollsModule } from "../modules/polls";
import { triviaModule } from "../modules/trivia";
import { customCommandsModule } from "../modules/customcommands";
import { autoReactModule } from "../modules/autoreact";
import { scheduledModule } from "../modules/scheduled";
import { economyModule } from "../modules/economy";
import { gamesModule } from "../modules/games";
import { appealsModule } from "../modules/appeals";
import { applicationsModule } from "../modules/applications";
import { securityAlertsModule } from "../modules/securityAlerts";
import { communityGoalsModule } from "../modules/communityGoals";

export interface BotModule {
  id: string;
  /** Nom et description affiches sur le dashboard. */
  name?: string;
  description?: string;
  /** Reglages generes automatiquement sur le dashboard (config[id]). */
  settings?: ModuleSettings;
  /** Peut etre desactive depuis le dashboard (le module "core" ne l'est jamais). */
  toggleable: boolean;
  commands: Command[];
  events: EventHandler<any>[];
  components?: ComponentHandler[];
  /** Appele une fois au demarrage (enregistrement des taches planifiees...). */
  setup?: () => void;
}

/** Groupes du menu du dashboard : ordre d'affichage. */
export const MODULE_GROUPS: { title: string; ids: string[] }[] = [
  { title: "Modération & sécurité", ids: ["moderation", "logs", "automod", "antiraid", "antinuke", "securityalerts", "verification", "backups", "appeals"] },
  { title: "Rôles & accueil", ids: ["roles", "ranks", "welcome", "invites", "suggestions", "tickets", "applications"] },
  { title: "Communauté", ids: ["levels", "bump", "giveaways", "quests", "polls", "trivia", "communitygoals", "customcommands", "autoreact", "scheduled", "analytics"] },
  { title: "Économie & jeux", ids: ["economy", "games"] },
];

/** Ordre = ordre d'affichage sur le dashboard. Ajouter ici chaque nouveau module. */
export const modules: BotModule[] = [
  coreModule,
  moderationModule,
  logsModule,
  automodModule,
  antiraidModule,
  antinukeModule,
  securityAlertsModule,
  verificationModule,
  backupsModule,
  appealsModule,
  rolesModule,
  ranksModule,
  welcomeModule,
  invitesModule,
  suggestionsModule,
  ticketsModule,
  applicationsModule,
  levelsModule,
  bumpModule,
  giveawaysModule,
  questsModule,
  pollsModule,
  triviaModule,
  customCommandsModule,
  autoReactModule,
  scheduledModule,
  analyticsModule,
  economyModule,
  gamesModule,
  communityGoalsModule,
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
