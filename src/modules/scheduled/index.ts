import type { Client } from "discord.js";
import { cronMatches, parseCron } from "../../core/cron";
import { isModuleEnabled, moduleConfig, registerModuleDefaults } from "../../core/guildConfig";
import { logger } from "../../core/logger";
import { renderTemplate } from "../../core/template";
import { registerStrings } from "../../i18n";
import { embed } from "../../bot/embeds";
import type { BotModule } from "../../bot/registry";
import { defineEvent } from "../../bot/types";

export interface ScheduledMessage {
  id: string;
  channelId: string | null;
  content: string;
  useEmbed: boolean;
  mode: "interval" | "cron";
  /** Mode interval : toutes les N heures (alignees sur minuit). */
  everyHours: number;
  /** Mode cron : "minute heure jour mois jour-semaine", ex : "0 20 * * 5" = vendredi 20 h. */
  cron: string;
  enabled: boolean;
}

export interface ScheduledConfig {
  messages: ScheduledMessage[];
}

registerModuleDefaults("scheduled", { messages: [] } satisfies ScheduledConfig);
registerStrings({ fr: { "module.scheduled": "Messages programmés" }, en: { "module.scheduled": "Scheduled messages" }, es: { "module.scheduled": "Mensajes programados" } });

/** Le message doit-il partir a cette minute (heure locale) ? */
export function isDue(msg: Pick<ScheduledMessage, "mode" | "everyHours" | "cron" | "enabled">, date: Date): boolean {
  if (!msg.enabled) return false;
  if (msg.mode === "cron") {
    const cron = parseCron(msg.cron);
    return !!cron && cronMatches(cron, date);
  }
  const hours = Math.max(1, Math.round(msg.everyHours));
  return date.getMinutes() === 0 && Math.floor(date.getTime() / 3_600_000) % hours === 0;
}

let timer: NodeJS.Timeout | null = null;
let lastMinute = -1;

async function tick(client: Client): Promise<void> {
  const now = new Date();
  const minute = Math.floor(now.getTime() / 60_000);
  if (minute === lastMinute) return;
  lastMinute = minute;
  for (const guild of client.guilds.cache.values()) {
    if (!isModuleEnabled(guild.id, "scheduled")) continue;
    for (const msg of moduleConfig<ScheduledConfig>(guild.id, "scheduled").messages) {
      if (!msg.channelId || !isDue(msg, now)) continue;
      const channel = guild.channels.cache.get(msg.channelId);
      if (!channel?.isTextBased()) continue;
      const text = renderTemplate(msg.content, { server: guild.name, count: guild.memberCount });
      await channel
        .send(msg.useEmbed ? { embeds: [embed().setDescription(text)] } : { content: text, allowedMentions: { parse: ["roles", "users"] } })
        .catch((e) => logger.warn(`Message programmé ${msg.id} :`, e.message));
    }
  }
}

export const scheduledModule: BotModule = {
  id: "scheduled",
  name: "Messages programmés",
  description: "Annonces récurrentes toutes les X heures ou à heure fixe (cron).",
  toggleable: true,
  commands: [],
  events: [
    defineEvent({
      event: "clientReady",
      once: true,
      run(client) {
        if (!timer) timer = setInterval(() => void tick(client), 15_000);
      },
    }),
  ],
  settings: {
    title: "Messages programmés",
    description:
      "Mode cron : <code>minute heure jour mois jour-semaine</code> (heure de Paris). Exemples : <code>0 20 * * 5</code> = vendredi 20 h, <code>30 9 * * 1-5</code> = 9 h 30 en semaine, <code>0 */6 * * *</code> = toutes les 6 h.",
    fields: [
      {
        key: "messages",
        type: "list",
        label: "Messages",
        max: 50,
        fields: [
          { key: "content", type: "textarea", label: "Contenu ({server} {count})" },
          { key: "id", type: "id" },
          { key: "channelId", type: "channel", label: "Salon" },
          { key: "useEmbed", type: "bool", label: "Dans un embed" },
          {
            key: "mode",
            type: "select",
            label: "Fréquence",
            options: [
              ["interval", "Toutes les X heures"],
              ["cron", "Expression cron"],
            ],
          },
          { key: "everyHours", type: "number", label: "Toutes les (heures)", min: 1, max: 720 },
          { key: "cron", type: "text", label: "Expression cron", placeholder: "0 20 * * 5" },
          { key: "enabled", type: "bool", label: "Actif" },
        ],
      },
    ],
  },
};
