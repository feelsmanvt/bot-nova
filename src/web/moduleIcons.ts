/** Icone (symbole du pack views/partials/icons.ejs) de chaque module. */
export const MODULE_ICONS: Record<string, string> = {
  moderation: "i-hammer",
  logs: "i-scroll",
  automod: "i-bot",
  antiraid: "i-shield-alert",
  securityalerts: "i-shield-alert",
  communitygoals: "i-gift",
  antinuke: "i-shield",
  verification: "i-check-badge",
  backups: "i-save",
  appeals: "i-scale",
  roles: "i-tag",
  welcome: "i-hand",
  invites: "i-mail",
  suggestions: "i-bulb",
  tickets: "i-ticket",
  applications: "i-clipboard",
  levels: "i-trending",
  bump: "i-rocket",
  giveaways: "i-gift",
  quests: "i-map",
  polls: "i-chart",
  trivia: "i-brain",
  customcommands: "i-terminal",
  autoreact: "i-smile",
  scheduled: "i-clock",
  analytics: "i-activity",
  economy: "i-moon",
  games: "i-dice",
};

export const moduleIcon = (id: string): string => MODULE_ICONS[id] ?? "i-grid";

/** Modules dont la page est ecrite a la main (les autres sont generees depuis leur schema). */
export const CUSTOM_PAGES = new Set(["moderation", "logs", "automod", "antiraid", "antinuke", "securityalerts", "communitygoals", "verification", "backups"]);
