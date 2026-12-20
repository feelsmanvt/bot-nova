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
    date: "2026-12-19",
    title: "Verrouillage temporaire des salons",
    items: [
      "**Verrouiller** : `+lock` empêche les membres d’écrire dans le salon courant ; ajoute une durée facultative, par exemple `+lock 1d`, pour le verrouiller pendant un jour.",
      "**Déverrouiller** : `+unlock` rétablit les permissions d’écriture précédentes. Un verrouillage temporaire se déverrouille automatiquement à la fin de sa durée.",
      "**Permissions** : les commandes demandent la permission « Gérer les salons ».",
    ],
    commands: ["lock", "unlock"],
  },
  {
    date: "2026-12-16",
    title: "Économie & RPG : métiers, animaux, entreprises",
    items: [
      "**Argent** : `+bal`, `+dep` / `+ret` (montant ou `all`) entre ton liquide et la banque, qui ne peut pas être volée. `+pay`, `+daily`, `+weekly` (2 500 avec Tag ou Booster).",
      "**Métiers** : 25 métiers à débloquer dans l'ordre (`+job liste`, `+job postuler`). `+work` paie selon ton métier, avec des phrases propres à chacun. Pêcheur et Mineur sont risqués, le Barman reçoit des pourboires.",
      "**Actions risquées** : `+rob @membre`, `+robbank` (prison 2 h en cas d'échec) et `+kill @membre`. Un bouclier de la boutique protège 24 h.",
      "**Animaux** : `+pets-shop`, `+adopter`, `+renommer-animal`, `+pets`, `+feed`, `+play`, `+recolter`. 12 animaux à adopter dans l'ordre ; ils rapportent de l'argent chaque heure, mais meurent s'ils sont négligés.",
      "**Entreprises** : `+ent-creer`, `+ent-inviter`, `+ent-travailler`, `+ent-up`, `+ent-payer`, `+ent-info`, `+ent-top`, `+ent-virer`, `+ent-quitter`.",
      "**Inventaire** : `+inv` montre tes nourritures et tes objets achetés.",
      "**Classements** : `+argent-top`, `+work-top`, `+xp-top`.",
      "**Admins** : `+addmoney`, `+removemoney`, et `+eco-reset` avec un bouton de confirmation.",
      "**Animateurs** : choisis les rôles dans « Rôle Animateur », sous « Économie & jeux » dans le panel. Ils peuvent gérer l’économie, les mini-jeux, la boutique, les statistiques, les messages programmés, les auto-réactions, les commandes personnalisées, les quiz, les quêtes, les sondages et les giveaways.",
      "**Aide** : `+aide` t'envoie un seul message privé avec un menu pour choisir une ou plusieurs catégories (économie, XP, animaux, modération…) et des boutons ◀ ▶ pour tourner les pages. `+tuto` envoie le tutoriel en MP.",
      "**Mentions** : `+last ping` liste tes 5 dernières mentions avec un bouton pour aller y répondre.",
      "**Snipe** : `+snipe` montre le dernier message supprimé du salon.",
      "**Doubles comptes** : quand un membre est banni, ses doubles comptes connus sont bannis aussi et le bot l'annonce.",
      "**Logs** : l'historique des logs du panel est réservé aux modérateurs.",
    ],
    commands: ["bal", "dep", "ret", "work", "job", "rob", "robbank", "kill", "pets-shop", "adopter", "pets", "feed", "play", "recolter", "inv", "ent-creer", "ent-info", "argent-top", "tuto", "aide", "last", "snipe"],
  },
  {
    date: "2026-12-08",
    title: "Préfixe +, statut du bot et unwarn",
    items: [
      "**Préfixe +** : toutes les commandes s'écrivent maintenant avec `+` (ex : `+ban @membre raison`). `+aide` donne la liste ; une commande mal écrite affiche son utilisation.",
      "**Nick** : `+nick @membre pseudo` change le pseudo d'un membre (mentionne {bot} pour le renommer) ; sans pseudo, il reprend son nom d'origine.",
      "**AFK** : `+afk raison` te met absent ; {bot} prévient ceux qui te mentionnent et t'enlève l'AFK dès que tu écris.",
      "**Userinfo** : `+userinfo` (ou `+userinfo @membre` / un ID) affiche le compte, l'arrivée, les rôles et l'AFK.",
      "**Say** : `+say message` supprime ta commande et {bot} écrit le message à ta place (réservé au staff).",
      "**Emojis** : `+emoji nom` avec une image jointe l'ajoute au serveur ; marche aussi avec des emojis d'un autre serveur (plusieurs d'un coup) ou un lien. `+emoji rename :emoji: nom` le renomme, `+emoji remove :emoji:` le retire.",
      "**Stickers** : `+sticker add nom` avec une image jointe (ou en réponse à un message avec un sticker pour le copier), `+sticker rename ancien -> nouveau`, `+sticker remove nom`.",
      "**Soundboard** : `+soundboard add nom` avec un fichier MP3/OGG joint (ou un lien), `+soundboard rename ancien -> nouveau`, `+soundboard remove nom`. Emojis, stickers et sons sont réservés à « Gérer les expressions ».",
      "**Permissions staff** : `+unwarn`, `+pardon`, `+appels` et `+lockdown` demandent maintenant « Bannir des membres » ; `+mute @membre raison` marche sans durée ; `+pardon @membre 12` vérifie que le dossier est bien le sien.",
      "**Rôles** : `+roleadd @membre @rôle [durée]` et `+delrole @membre @rôle [durée]` (ex : `1d`) ; sans durée, c'est pour toujours.",
      "**Grades du staff** : range les grades dans le panel, puis `+rankup @membre [7d]` (période d'essai à accepter ou refuser) et `+derank @membre`.",
      "**Quiz** : toutes les questions (celles de départ comprises) se modifient, se suppriment ou s'ajoutent dans le panel ; le staff envoie une question précise avec `+quiz 12`.",
      "**Page des commandes** : chaque commande expliquée avec des exemples sur le site du bot, page /docs.",
      "**Appels** : `+appels` envoie dans le salon toutes les contestations de sanction en attente, avec les boutons Accepter / Refuser.",
      "**Unwarn** : `+unwarn @membre` retire son dernier avertissement, ou `+unwarn @membre 12` le dossier #12.",
      "**Statut du bot** : page dédiée dans le panel (statut fixe ou aléatoire, « Joue à … », « Regarde … ») et texte « À propos de moi » du profil.",
    ],
    commands: ["unwarn", "nick", "appels", "afk", "userinfo", "say", "roleadd", "delrole", "rankup", "derank", "emoji", "sticker", "soundboard"],
  },
  {
    date: "2026-12-04",
    title: "Auto-réactions, embeds et panneaux de rôles",
    items: [
      "**Nouveautés** : `+nouveautes` affiche ce journal, page par page.",
      "**Auto-réactions** : {bot} réagit tout seul aux messages, selon le salon, des mots-clés, les images ou les liens. Réglages dans le panel web.",
      "**Embeds** : `+embed creer` publie un embed personnalisé (couleur, titre, image, mention) et `+embed modifier` le retouche.",
      "**Panneaux de rôles** : boutons, menu ou réactions, créés et publiés depuis le panel web, avec texte et image au choix.",
      "**Statut** : {bot} affiche le lien du serveur, discord.gg/RPG9aH6zDs.",
      "**Bump** : les bumps DiscordPlace sont comptés, et ceux de DISBOARD sont détectés même quand il modifie son message. `+bump-classement` prévient si {bot} ne voit pas le salon.",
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
      "**Panel** : sélecteurs de salons et de rôles en puces, bouton avec / sans sur tous les modules, couleurs de la photo de {bot}.",
      "**Tous les serveurs** : les commandes marchent sur chaque serveur où se trouve {bot}.",
    ],
  },
  {
    date: "2026-12-02",
    title: "Lancement de {bot}",
    items: [
      "**Modération** : sanctions, avertissements, verrouillage des salons et logs complets.",
      "**Sécurité** : anti-raid, anti-nuke, automod et sauvegardes du serveur.",
      "**Communauté** : niveaux, économie, jeux, giveaways, quêtes, sondages, quiz, bumps et commandes personnalisées.",
      "**Serveur** : tickets, candidatures, suggestions, appels de sanction, rôles, bienvenue et invitations.",
      "**Dashboard web** pour tout régler sans commande. La liste complète des commandes est dans `+aide`.",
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
