import { registerTaskHandler } from "../../core/scheduler";
import { getClient } from "../../bot/clientRef";
import { contextFor } from "../../bot/context";
import type { BotModule } from "../../bot/registry";
import { sendLogCard } from "../logs/send";
import { caseCard, UNBAN_TASK } from "./actions";
import { moderationCommands } from "./commands";
import { createCase } from "./service";
import { setupChannelLocks } from "./channelLock";

export const moderationModule: BotModule = {
  id: "moderation",
  toggleable: true,
  commands: moderationCommands,
  events: [],
  setup() {
    setupChannelLocks();
    // Fin d'un tempban : persistant en base, donc execute meme apres un redemarrage du bot.
    registerTaskHandler(UNBAN_TASK, async (task) => {
      const client = getClient();
      const guild = client?.guilds.cache.get(task.guildId);
      if (!client || !guild) throw new Error("Serveur indisponible");
      const userId = String(task.payload.userId);
      const ban = await guild.bans.fetch(userId).catch(() => null);
      if (!ban) return; // deja debanni a la main
      const ctx = contextFor(guild.id);
      const reason = ctx.t("mod.tempban.expired", { number: String(task.payload.caseNumber ?? "?") });
      await guild.members.unban(userId, reason);
      const c = createCase({ guildId: guild.id, type: "unban", userId, moderatorId: client.user!.id, reason });
      await sendLogCard(guild, "moderation", caseCard(c, ban.user, ctx, null));
    });
  },
};
