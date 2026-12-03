import crypto from "node:crypto";

/**
 * Remplace les variables d'un texte personnalise :
 * {user} {user.name} {user.id} {server} {count} {args} {args.1}..., {channel},
 * {random:a|b|c} (choix au hasard). Les variables inconnues restent telles quelles.
 */
export function renderTemplate(text: string, vars: Record<string, string | number | undefined>, random: (n: number) => number = crypto.randomInt): string {
  return text
    .replace(/\{random:([^}]*)\}/g, (_w, list: string) => {
      const choices = list.split("|");
      return choices[random(choices.length)] ?? "";
    })
    .replace(/\{([\w.]+)\}/g, (whole, name: string) => {
      const value = vars[name];
      return value === undefined ? whole : String(value);
    });
}

/** Variables standard d'un membre. */
export function memberVars(member: { id: string; user: { username: string }; displayName: string; guild: { name: string; memberCount: number } }) {
  return {
    user: `<@${member.id}>`,
    "user.name": member.displayName,
    "user.username": member.user.username,
    "user.id": member.id,
    server: member.guild.name,
    count: member.guild.memberCount,
  };
}

/** Variables {args} et {args.1}, {args.2}... d'une commande texte. */
export function argsVars(args: string[]): Record<string, string> {
  const vars: Record<string, string> = { args: args.join(" ") };
  args.forEach((a, i) => (vars[`args.${i + 1}`] = a));
  return vars;
}
