/**
 * Journal des nouveautes de Nocturne, affiche par /nouveautes (le plus recent en premier).
 * A chaque fonction ajoutee : nouvelle entree en tete (ou ligne dans l'entree du jour),
 * et les nouvelles commandes dans `commands` (nom de la commande, sans le /).
 */
export interface ChangelogEntry {
  date: string; // AAAA-MM-JJ
  title: string;
  items: string[];
  commands?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    date: "2026-12-04",
    title: "Auto-réactions, embeds et panneaux de rôles",
    items: [
      "**Nouveautés** : `/nouveautes` affiche ce journal, page par page.",
      "**Auto-réactions** : Nocturne réagit tout seul aux messages, selon le salon, des mots-clés, les images ou les liens. Réglages dans le panel web.",
      "**Embeds** : `/embed creer` publie un embed personnalisé (couleur, titre, image, mention) et `/embed modifier` le retouche.",
      "**Panneaux de rôles** : boutons, menu ou réactions, créés et publiés depuis le panel web, avec texte et image au choix.",
      "**Statut** : Nocturne affiche le lien du serveur, discord.gg/DvzqBqaZug.",
      "**Bump** : les bumps DiscordPlace sont comptés, et ceux de DISBOARD sont détectés même quand il modifie son message. `/bump-classement` prévient si Nocturne ne voit pas le salon.",
    ],
    commands: ["nouveautes", "embed"],
  },
  {
    date: "2026-12-03",
    title: "Statistiques, vérification et panel",
    items: [
      "**Statistiques** : survol pour voir les chiffres exacts, et choix de la vue (barres, lignes, aires, nuage de points, tableau).",
      "**Vérification** : les nouveaux arrivent avec le rôle Non vérifié et ne voient que le salon de vérification. Le captcha est à écrire dans le salon, avec un code différent pour chacun.",
      "**Configuration automatique** : un bouton crée les rôles et salons de la vérification, des logs et des autres modules.",
      "**Embeds personnalisés** : chaque commande peut avoir son propre embed (page Embeds du panel).",
      "**Panel** : sélecteurs de salons et de rôles en puces, bouton avec / sans sur tous les modules, couleurs de la photo de Nocturne.",
      "**Tous les serveurs** : les commandes marchent sur chaque serveur où se trouve Nocturne.",
    ],
  },
  {
    date: "2026-12-02",
    title: "Lancement de Nocturne",
    items: [
      "**Modération** : sanctions, avertissements, verrouillage des salons et logs complets.",
      "**Sécurité** : anti-raid, anti-nuke, automod et sauvegardes du serveur.",
      "**Communauté** : niveaux, économie, jeux, giveaways, quêtes, sondages, quiz, bumps et commandes personnalisées.",
      "**Serveur** : tickets, candidatures, suggestions, appels de sanction, rôles, bienvenue et invitations.",
      "**Dashboard web** pour tout régler sans commande. La liste complète des commandes est dans `/aide`.",
    ],
  },
];

/** Numero de page valide (0 = le plus recent). */
export function changelogPage(page: unknown): number {
  const n = Number.parseInt(String(page ?? "0"), 10);
  return Number.isFinite(n) ? Math.min(CHANGELOG.length - 1, Math.max(0, n)) : 0;
}

/** « 2026-12-04 » -> « 4 décembre 2026 ». */
export function formatChangelogDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
