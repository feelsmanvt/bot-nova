/**
 * Page publique /docs : a quoi sert chaque commande, avec des exemples.
 * L'utilisation, les valeurs possibles et les permissions sont lues dans les commandes elles-memes ;
 * ici, seulement l'explication et les exemples. Un test verifie que chaque commande a sa fiche.
 */
import { PermissionsBitField, type ApplicationCommandOptionType } from "discord.js";
import { usageOf } from "../bot/prefix";
import { commands, MODULE_GROUPS, modules } from "../bot/registry";
import type { Command } from "../bot/types";
import { t } from "../i18n";

export interface CommandDoc {
  /** A quoi sert la commande, en une ou deux phrases. */
  use: string;
  /** Exemples : [commande, ce qu'elle fait]. */
  ex: [string, string][];
  /** Qui peut l'utiliser, quand ce n'est pas une simple permission Discord. */
  who?: string;
  /** Precision utile (limite, astuce). */
  note?: string;
}

export const COMMAND_DOCS: Record<string, CommandDoc> = {
  // ---- Général ----
  ping: { use: "Vérifie que le bot répond et affiche sa latence.", ex: [["+ping", "affiche le temps de réponse du bot"]] },
  aide: { use: "Envoie l'aide en message privé : un seul message avec un menu pour choisir une ou plusieurs catégories (économie, XP, animaux…) et des boutons pour tourner les pages.", ex: [["+aide", "ouvre l'accueil de l'aide en MP"], ["+aide economie", "ouvre directement l'aide de l'économie"]] },
  tuto: { use: "Envoie en privé un tutoriel pas à pas sur l’économie, les animaux, les actions risquées et les entreprises.", ex: [["+tuto", "reçoit les quatre étapes du tutoriel en MP"]] },
  langue: { use: "Change la langue des réponses du bot sur ce serveur.", ex: [["+langue fr", "le bot répond en français"], ["+langue en", "le bot répond en anglais"]] },
  dashboard: {
    use: "Donne le lien du panel web pour régler le bot sur ce serveur.",
    ex: [["+dashboard", "envoie le lien du panel (visible seulement par toi)"]],
    who: "Propriétaire du serveur ou rôle Co-Owner",
  },
  "info-serveur": {
    use: "Affiche les informations du serveur, puis toutes ses listes de rôles et d’émojis sur des pages navigables.",
    ex: [["+info-serveur", "parcourt les informations, tous les rôles et tous les émojis du serveur"]],
  },
  last: {
    use: "Retrouve les 5 derniers messages où tu as été mentionné, avec un bouton pour aller y répondre.",
    ex: [["+last ping", "liste tes 5 dernières mentions (visible seulement par toi)"]],
  },
  snipe: {
    use: "Retrouve le dernier message supprimé dans le salon, pendant 24 heures.",
    ex: [["+snipe", "affiche le contenu et l'auteur du dernier message supprimé"]],
  },
  nouveautes: { use: "Montre les dernières fonctions et commandes ajoutées au bot.", ex: [["+nouveautes", "affiche le journal des nouveautés"]] },
  afk: {
    use: "Te met absent : le bot prévient ceux qui te mentionnent et t'enlève l'AFK dès que tu réécris.",
    ex: [["+afk", "te met AFK sans raison"], ["+afk Je mange", "te met AFK avec la raison « Je mange »"]],
    note: "« [AFK] » est ajouté devant ton pseudo quand le bot peut le changer.",
  },
  userinfo: {
    use: "Affiche les infos d'un membre : création du compte, arrivée, rôles, boost, AFK.",
    ex: [["+userinfo", "tes propres infos"], ["+userinfo @Membre", "les infos d'un membre"], ["+userinfo 123456789012345678", "les infos par ID, même hors du serveur"]],
    note: "Le nombre de sanctions n'est visible que par le staff.",
  },
  nick: {
    use: "Change le pseudo d'un membre (ou du bot) sur ce serveur.",
    ex: [["+nick @Membre Nouveau pseudo", "renomme le membre"], ["+nick @Membre", "lui rend son nom d'origine"], ["+nick @Nova Nova Bot", "renomme le bot"]],
    note: "Impossible sur un membre qui a un rôle égal ou supérieur au tien.",
  },
  say: {
    use: "Fait écrire un message au bot à ta place ; ta commande est supprimée.",
    ex: [["+say Bonjour à tous !", "le bot écrit « Bonjour à tous ! »"]],
    note: "@everyone, @here et les rôles ne notifient personne.",
  },
  roleadd: {
    use: "Donne un rôle à un membre, pour toujours ou pour une durée.",
    ex: [["+roleadd @Membre @VIP", "donne le rôle VIP pour toujours"], ["+roleadd @Membre @VIP 1d", "donne le rôle VIP pendant 1 jour, puis le retire"]],
    note: "Durées : 30m, 12h, 1d, 2w… (1 an au plus). Le rôle doit être sous ton rôle le plus haut.",
  },
  delrole: {
    use: "Retire un rôle à un membre, pour toujours ou pour une durée.",
    ex: [["+delrole @Membre @VIP", "retire le rôle VIP"], ["+delrole @Membre @Parole 2h", "retire le rôle pendant 2 heures, puis le rend"]],
  },
  emoji: {
    use: "Ajoute, renomme ou retire des emojis du serveur.",
    ex: [
      ["+emoji chat (avec une image jointe)", "ajoute l'image comme emoji « chat »"],
      ["+emoji add :emoji_d_un_autre_serveur:", "copie l'emoji sur ce serveur (plusieurs d'un coup possibles)"],
      ["+emoji add https://exemple.fr/image.png coeur", "ajoute une image depuis un lien"],
      ["+emoji rename :chat: minou", "renomme l'emoji"],
      ["+emoji remove :chat:", "retire l'emoji"],
    ],
  },
  sticker: {
    use: "Ajoute, renomme ou retire des stickers du serveur.",
    ex: [
      ["+sticker add Gros chat (avec une image jointe)", "ajoute l'image comme sticker"],
      ["+sticker add (en réponse à un message avec un sticker)", "copie ce sticker sur le serveur"],
      ["+sticker rename Gros chat -> Petit chat", "renomme le sticker"],
      ["+sticker remove Gros chat", "retire le sticker"],
    ],
    note: "Image PNG, APNG ou GIF, 512 Ko au plus, idéalement 320 × 320.",
  },
  stickers: { use: "Même commande que +sticker.", ex: [["+stickers add Gros chat (avec une image jointe)", "ajoute le sticker"]] },
  soundboard: {
    use: "Ajoute, renomme ou retire des sons du soundboard du serveur.",
    ex: [
      ["+soundboard add Gros rire 😂 (avec un MP3 joint)", "ajoute le son avec l'emoji 😂"],
      ["+soundboard add https://exemple.fr/son.mp3 boum", "ajoute un son depuis un lien"],
      ["+soundboard rename Gros rire -> Fou rire", "renomme le son"],
      ["+soundboard remove Fou rire", "retire le son"],
    ],
    note: "MP3 ou OGG, 512 Ko et 5,2 secondes au plus.",
  },
  embed: {
    use: "Publie un message encadré (embed) personnalisé, ou modifie un embed déjà envoyé par le bot.",
    ex: [
      ['+embed creer texte:"Bienvenue sur le serveur !" titre:"Règles" couleur:#5865F2', "publie un embed dans ce salon"],
      ['+embed creer texte:"Annonce" salon:#annonces mention:@everyone', "publie dans un autre salon avec une mention"],
      ["+embed modifier 123456789012345678", "ouvre le formulaire pour modifier cet embed"],
    ],
  },

  // ---- Modération ----
  ban: {
    use: "Bannit un utilisateur définitivement (même s'il n'est plus sur le serveur).",
    ex: [["+ban @Membre Insultes", "bannit avec une raison"], ["+ban 123456789012345678 3 Spam", "bannit par ID et supprime ses messages des 3 derniers jours"]],
  },
  tempban: { use: "Bannit pour une durée ; le bot débannit tout seul à la fin.", ex: [["+tempban @Membre 3d Provocation", "bannit 3 jours"]] },
  unban: { use: "Débannit un utilisateur par son ID.", ex: [["+unban 123456789012345678 Appel accepté", "débannit avec une raison"]] },
  kick: { use: "Expulse un membre (il peut revenir avec une invitation).", ex: [["+kick @Membre Comportement", "expulse avec une raison"]], who: "« Expulser des membres » ou « Bannir des membres »" },
  mute: {
    use: "Rend un membre muet (exclusion Discord). Sans durée : 28 jours, le maximum de Discord.",
    ex: [["+mute @Membre Spam", "mute en attendant l'avis d'un admin"], ["+mute @Membre 2h Spam", "mute 2 heures"]],
  },
  tempmute: { use: "Rend un membre muet pour une durée précise.", ex: [["+tempmute @Membre 15m Provocation", "mute 15 minutes"]] },
  unmute: { use: "Retire le mute d'un membre avant la fin.", ex: [["+unmute @Membre", "lui rend la parole"]] },
  warn: {
    use: "Donne un avertissement officiel, enregistré dans le casier du membre.",
    ex: [["+warn @Membre Langage", "avertit avec une raison"], ["+warn @Membre Récidive 3", "avertit avec 3 points de strike"]],
    note: "Les points s'additionnent : le barème du serveur peut sanctionner automatiquement.",
  },
  unwarn: { use: "Retire un avertissement : le dernier, ou un dossier précis.", ex: [["+unwarn @Membre", "retire son dernier avertissement"], ["+unwarn @Membre 12", "retire le dossier n°12"]] },
  purge: {
    use: "Supprime des messages en masse (spam, flood).",
    ex: [["+purge 20", "supprime les 20 derniers messages"], ["+purge 50 @Membre", "supprime ses messages parmi les 50 derniers"], ["+purge 100 liens", "supprime les messages avec des liens"]],
    note: "Discord ne permet pas de supprimer en masse les messages de plus de 14 jours.",
  },
  lock: { use: "Verrouille le salon courant en interdisant l’écriture; restaure les permissions d’origine à l’échéance.", ex: [["+lock", "verrouille jusqu’au déverrouillage manuel"], ["+lock 1d", "verrouille pendant un jour"], ["+lock 2h30m", "verrouille pendant deux heures et demie"]], who: "Permission « Gérer les salons »" },
  unlock: { use: "Déverrouille le salon courant et restaure les permissions d’écriture enregistrées avant le verrouillage.", ex: [["+unlock", "déverrouille le salon"]], who: "Permission « Gérer les salons »" },
  casier: { use: "Affiche l'historique des sanctions d'un membre et les numéros de dossiers.", ex: [["+casier @Membre", "affiche son casier"]] },
  pardon: { use: "Annule une sanction : elle ne compte plus dans les strikes.", ex: [["+pardon 12", "annule le dossier n°12"], ["+pardon @Membre 12", "vérifie que le dossier est bien le sien avant d'annuler"]] },
  lockdown: {
    use: "Mode raid : verrouille tout le serveur, puis le rouvre exactement comme avant.",
    ex: [["+lockdown activer Raid en cours", "verrouille le serveur"], ["+lockdown desactiver", "rouvre le serveur"], ["+lockdown statut", "indique si le mode raid est actif"]],
  },
  appels: { use: "Affiche dans le salon toutes les contestations de sanction en attente, avec les boutons Accepter / Refuser.", ex: [["+appels", "liste les contestations en attente"]] },
  verification: { use: "Publie le panneau de vérification des nouveaux membres.", ex: [["+verification panneau", "publie le panneau dans ce salon"], ["+verification panneau #verification", "publie dans un autre salon"]] },
  backup: {
    use: "Sauvegarde les rôles, salons et réglages du serveur, et les restaure si besoin.",
    ex: [
      ["+backup creer", "crée une sauvegarde et donne son code"],
      ["+backup liste", "liste les sauvegardes"],
      ["+backup info CODE", "détaille une sauvegarde"],
      ["+backup charger CODE roles:oui salons:oui", "restaure les rôles et les salons"],
      ["+backup supprimer CODE", "supprime une sauvegarde"],
    ],
  },

  // ---- Rôles, grades, accueil ----
  roles: {
    use: "Rôles en libre-service : panneau de boutons ou menu, ou rôles par réaction.",
    ex: [
      ["+roles panneau @Rouge @Bleu @Vert", "publie un panneau de boutons pour choisir sa couleur"],
      ["+roles panneau @Jeux @Musique type:select maximum:2", "menu déroulant, 2 rôles au plus"],
      ["+roles reaction 123456789012345678 🎮 @Jeux", "réagir 🎮 sur ce message donne le rôle Jeux"],
      ["+roles retirer-reaction 123456789012345678 🎮", "retire ce rôle par réaction"],
    ],
  },
  rankup: {
    use: "Monte un membre d'un grade du staff. Sans grade, il reçoit le premier grade et le rôle staff commun.",
    ex: [["+rankup @Membre", "le monte d'un grade"], ["+rankup @Membre 7d", "le monte avec 7 jours d'essai, à accepter ou refuser à la fin"]],
    who: "Staff classé dans les grades (on ne peut pas donner un grade égal ou supérieur au sien)",
    note: "Les grades se rangent dans le panel, module Grades du staff.",
  },
  derank: { use: "Descend un membre d'un grade du staff ; sous le dernier grade, il perd aussi le rôle staff commun.", ex: [["+derank @Membre", "le descend d'un grade"]], who: "Staff classé au-dessus du membre" },
  rankdown: { use: "Même commande que +derank.", ex: [["+rankdown @Membre", "le descend d'un grade"]], who: "Staff classé au-dessus du membre" },
  "bienvenue-test": { use: "Envoie les messages d'arrivée et de départ sur toi, pour vérifier leur rendu.", ex: [["+bienvenue-test", "teste les messages de bienvenue"]] },
  invitations: { use: "Montre combien de membres quelqu'un a invités (vraies, parties, fausses).", ex: [["+invitations", "tes invitations"], ["+invitations @Membre", "celles d'un membre"]] },
  "invitations-classement": { use: "Classement des membres qui ont invité le plus de monde.", ex: [["+invitations-classement", "affiche le classement"]] },
  suggest: { use: "Propose une idée pour le serveur ; les membres votent dessus.", ex: [["+suggest Ajouter un salon mèmes", "publie la suggestion"]] },
  suggestion: {
    use: "Change le statut d'une suggestion et répond à son auteur.",
    ex: [["+suggestion 12 accepted Bonne idée !", "accepte la suggestion n°12"], ["+suggestion 12 refused", "la refuse"]],
  },
  ticket: {
    use: "Tickets de support : panneau d'ouverture, puis gestion d'un ticket ouvert.",
    ex: [
      ["+ticket panneau", "publie le bouton « Ouvrir un ticket »"],
      ["+ticket ajouter @Membre", "ajoute un membre au ticket"],
      ["+ticket retirer @Membre", "le retire du ticket"],
      ["+ticket priorite urgent", "change la priorité"],
      ["+ticket fermer", "ferme le ticket (avec transcript)"],
    ],
  },
  candidature: { use: "Publie le panneau de candidature (staff, partenariat…) configuré dans le panel.", ex: [["+candidature panneau", "publie le panneau"]] },

  // ---- Communauté ----
  rank: { use: "Affiche la carte de niveau (XP, rang, progression).", ex: [["+rank", "ta carte"], ["+rank @Membre", "celle d'un membre"]] },
  leaderboard: { use: "Classement des niveaux du serveur.", ex: [["+leaderboard", "affiche le classement"]] },
  prestige: { use: "Remet ton niveau à zéro en échange d'un rang de prestige, une fois le niveau requis atteint.", ex: [["+prestige", "passe au prestige suivant"]] },
  xp: { use: "Ajuste l'XP ou le niveau d'un membre.", ex: [["+xp add @Membre 500", "ajoute 500 XP"], ["+xp remove @Membre 200", "retire 200 XP"], ["+xp level @Membre 10", "le met niveau 10"]] },
  "bump-classement": { use: "Classement des membres qui ont le plus bumpé le serveur.", ex: [["+bump-classement", "affiche le classement"]] },
  giveaway: {
    use: "Organise des giveaways avec conditions de participation.",
    ex: [["+giveaway creer Nitro 1d", "giveaway d'un Nitro pendant 1 jour"], ["+giveaway creer Nitro 2d gagnants:2 niveau_min:5", "2 gagnants, niveau 5 requis"], ["+giveaway fin ID", "termine maintenant"], ["+giveaway reroll ID", "tire un nouveau gagnant"]],
  },
  quetes: { use: "Tes quêtes du jour et de la semaine, et leur progression.", ex: [["+quetes", "affiche tes quêtes"]] },
  sondage: {
    use: "Crée un sondage à boutons (2 à 10 choix), anonyme ou non, avec clôture automatique.",
    ex: [
      ['+sondage question:"Pizza ou burger ?" choix:"Pizza | Burger"', "sondage simple"],
      ['+sondage question:"Un quiz tous les jours ?" choix:"Oui | Non" anonyme:oui duree:5m', "anonyme, fermé après 5 minutes"],
      ['+sondage question:"Tes jeux ?" choix:"LoL | Valo | CS" multiple:oui', "plusieurs choix possibles"],
    ],
    note: "Mets la question et les choix entre guillemets, les choix séparés par |.",
  },
  quiz: {
    use: "Pose une question à choix multiples ; les bonnes réponses gagnent des pièces.",
    ex: [["+quiz", "question au hasard"], ["+quiz culture", "question de la catégorie Culture"], ["+quiz 12", "envoie la question n°12 (staff)"]],
    note: "Les questions et leurs numéros se modifient dans le panel, module Quiz.",
  },

  // ---- Économie & jeux ----
  bal: { use: "Affiche ton argent liquide, ton solde en banque et le total (ou ceux d'un membre).", ex: [["+bal", "ton solde complet"], ["+bal @Membre", "celui d'un membre"]] },
  dep: { use: "Dépose du liquide à la banque, où il ne peut pas être volé.", ex: [["+dep 500", "dépose 500 pièces"], ["+dep all", "dépose tout ton liquide"]] },
  ret: { use: "Retire de l'argent de la banque vers ton porte-monnaie.", ex: [["+ret 500", "retire 500 pièces"], ["+ret all", "retire tout"]] },
  daily: { use: "Récupère ta récompense quotidienne et son bonus de série (24 h).", ex: [["+daily", "récupère tes pièces du jour"]] },
  weekly: { use: "Coffre hebdomadaire : 1 500 pièces, ou 2 500 avec le rôle Tag ou Booster (7 jours).", ex: [["+weekly", "réclame le coffre de la semaine"]] },
  work: { use: "Travaille selon ton métier actuel : plus le métier est haut, plus le salaire est grand (délai de 2 h).", ex: [["+work", "gagne le salaire de ton métier"]], note: "Pêcheur et Mineur sont risqués (70 % de réussite). Barman : 25 % de chances d'un pourboire de 10 %." },
  job: { use: "Consulte les 25 métiers et postule au suivant lorsque tu as le niveau requis.", ex: [["+job liste", "voit les niveaux et salaires"], ["+job actuel", "voit ton métier"], ["+job postuler 2", "postule au métier suivant"]] },
  pay: { use: "Donne des pièces de ton liquide à un autre membre.", ex: [["+pay @Membre 100", "lui donne 100 pièces"]] },
  "argent-top": { use: "Classement des membres les plus riches (liquide + banque).", ex: [["+argent-top", "affiche le classement"]] },
  "top-argent": { use: "Même classement que +argent-top.", ex: [["+top-argent", "affiche le classement"]] },
  "work-top": { use: "Classe les travailleurs par nombre de sessions et revenus générés.", ex: [["+work-top", "affiche les meilleurs travailleurs"]] },
  "xp-top": { use: "Classe les membres ayant accumulé le plus d'XP.", ex: [["+xp-top", "affiche le classement XP"]] },
  boutique: { use: "Affiche les articles à acheter : bouclier, rôles temporaires, VIP…", ex: [["+boutique", "liste les articles"]] },
  achats: { use: "Affiche tes 15 achats récents en boutique et indique ceux qui ont été remboursés.", ex: [["/achats", "consulte ton historique d’achats"]] },
  saison: { use: "Affiche le classement XP, pièces gagnées et travaux de la saison en cours.", ex: [["/saison", "consulte le classement périodique"]] },
  acheter: { use: "Achète un article de la boutique ou une nourriture pour ton animal.", ex: [["+acheter Bouclier", "achète le bouclier 24 h"], ["+acheter Pain", "achète du pain pour ton animal"]] },
  inv: { use: "Ton inventaire : les nourritures (avec leur rang) et les objets achetés.", ex: [["+inv", "affiche ton inventaire"]] },
  rob: { use: "Tente de voler 15 à 35 % du liquide d'un membre (50 % de réussite).", ex: [["+rob @Membre", "tente un vol (délai de 12 h)"]], note: "La cible doit avoir au moins 200 pièces en liquide. En cas d'échec, tu lui verses 200 pièces d'amende. La banque est intouchable et un bouclier bloque l'attaque." },
  robbank: { use: "Tente de braquer la banque avec 500 pièces de caution (30 % de réussite, gain de 2 500 à 5 000).", ex: [["+robbank", "tente le braquage (délai de 24 h)"]], note: "En cas d'échec, la caution est perdue et tu es en prison 2 h : plus de +work, +rob ni +kill." },
  kill: { use: "Action risquée (40 % de réussite) : vole 25 % du liquide et 5 % de l'XP de la cible.", ex: [["+kill @Membre", "tente l'action (délai de 24 h)"]], note: "En cas d'échec, tu perds 15 % de ton liquide et 3 % de ton XP, donnés à la cible. Une cible ne peut être visée qu'une fois par 24 h." },
  "pets-shop": { use: "Liste les 12 animaux (prix, revenus par heure) et les nourritures à acheter.", ex: [["+pets-shop", "affiche le catalogue"]] },
  adopter: { use: "Adopte l'animal suivant : ils s'achètent dans l'ordre, du Chien à la Licorne.", ex: [["+adopter Chien", "adopte ton premier animal"]] },
  "renommer-animal": { use: "Donne un nom à ton animal.", ex: [["+renommer-animal Luna", "il s'appelle maintenant Luna"]] },
  pets: { use: "Fiche de ton animal : niveau (1 à 20), faim, humeur, buff actif et revenus prêts à récolter.", ex: [["+pets", "affiche la fiche"]], note: "Faim et humeur baissent de 25 points toutes les 4 h. À 0 %, l'animal meurt et tu redescends d'un rang." },
  feed: { use: "Nourrit ton animal : faim à 100 %, XP selon la rareté, et bonus temporaire pour toi.", ex: [["+feed Pain", "donne du pain (+5 % sur +work pendant 1 h)"]], note: "Délai de 4 h. Un animal ne peut pas manger une nourriture d'un rang supérieur au sien." },
  play: { use: "Joue avec ton animal : humeur à 100 % et XP en plus.", ex: [["+play", "joue avec ton animal (délai de 4 h)"]] },
  recolter: { use: "Encaisse les revenus passifs de ton animal dans ton liquide.", ex: [["+recolter", "récupère les gains (délai de 6 h)"]], note: "Possible seulement si sa faim est au-dessus de 30 %." },
  "ent-creer": { use: "Fonde une entreprise pour 5 000 pièces : tu deviens PDG avec 3 places d'employés.", ex: [["+ent-creer Nova Corp", "crée l'entreprise Nova Corp"]], note: "Une seule entreprise par membre, comme PDG ou employé." },
  "ent-inviter": { use: "Propose un poste à un membre, qui accepte ou refuse avec les boutons.", ex: [["+ent-inviter @Membre", "envoie l'offre d'embauche"]] },
  "ent-travailler": { use: "Fait travailler l'entreprise : l'argent va dans son coffre et elle gagne de l'XP.", ex: [["+ent-travailler", "produit des revenus (délai de 3 h)"]] },
  "ent-up": { use: "Améliore l'entreprise avec son coffre : +1 place d'employé et +15 % de revenus par niveau.", ex: [["+ent-up", "passe au niveau suivant"]], note: "Coût : 5 000 × niveau actuel. Niveau maximal : 10." },
  "ent-payer": { use: "Le PDG verse un salaire depuis le coffre vers le liquide d'un employé.", ex: [["+ent-payer @Membre 300", "lui verse 300 pièces"]], note: "Chaque versement est limité à 10 % du coffre." },
  "ent-info": { use: "Statistiques d'une entreprise : niveau, coffre et membres.", ex: [["+ent-info", "ton entreprise"], ["+ent-info Nova Corp", "une autre entreprise"]] },
  "ent-top": { use: "Classement des entreprises les plus riches.", ex: [["+ent-top", "affiche le classement"]] },
  "ent-virer": { use: "Licencie un employé (PDG seulement).", ex: [["+ent-virer @Membre", "le retire de l'entreprise"]] },
  "ent-quitter": { use: "Démissionne de ton entreprise (employés seulement).", ex: [["+ent-quitter", "quitte l'entreprise"]] },
  addmoney: { use: "Crédite de l'argent à un membre.", ex: [["+addmoney @Membre 500", "ajoute 500 pièces"]] },
  removemoney: { use: "Débite de l'argent à un membre (le liquide d'abord, puis la banque).", ex: [["+removemoney @Membre 200", "retire 200 pièces"]] },
  "eco-reset": { use: "Remise à zéro saisonnière de toute l'économie : soldes, métiers, entreprises et animaux.", ex: [["+eco-reset", "demande une confirmation, puis remet tout à zéro"]], note: "Définitif : un bouton de confirmation s'affiche avant." },
  coinflip: { use: "Pile ou face, avec une mise facultative.", ex: [["+coinflip", "lance une pièce"], ["+coinflip heads 50", "parie 50 pièces sur pile"]] },
  dice: { use: "Lance des dés.", ex: [["+dice", "un dé à 6 faces"], ["+dice 20 2", "deux dés à 20 faces"]] },
  "8ball": { use: "Pose une question à la boule magique.", ex: [["+8ball Est-ce que je vais gagner ?", "la boule répond"]] },
  rps: { use: "Pierre-feuille-ciseaux contre le bot.", ex: [["+rps", "lance une partie"]] },
  blackjack: { use: "Partie de blackjack contre le croupier, avec une mise.", ex: [["+blackjack 100", "joue avec 100 pièces"]] },
  slots: { use: "Machine à sous avec une mise.", ex: [["+slots 50", "joue 50 pièces"]] },
};

/** Noms francais des permissions Discord utilisees par les commandes. */
const PERMISSION_NAMES: Record<string, string> = {
  Administrator: "Administrateur",
  ManageGuild: "Gérer le serveur",
  ManageRoles: "Gérer les rôles",
  ManageMessages: "Gérer les messages",
  ManageNicknames: "Gérer les pseudos",
  ModerateMembers: "Exclure temporairement des membres",
  BanMembers: "Bannir des membres",
  KickMembers: "Expulser des membres",
  ManageGuildExpressions: "Gérer les expressions",
  ManageEmojisAndStickers: "Gérer les expressions",
  ManageChannels: "Gérer les salons",
};

export function permissionText(command: Command): string {
  const raw = command.data.toJSON().default_member_permissions;
  if (!raw) return "Tout le monde";
  const names = new PermissionsBitField(BigInt(raw)).toArray().map((p) => PERMISSION_NAMES[p] ?? p);
  return [...new Set(names)].join(", ");
}

/** Valeurs proposees par les options a choix, ex : « filtre : bots, liens, embeds, fichiers ». */
function choicesOf(command: Command): string[] {
  const out: string[] = [];
  const walk = (opts: { name: string; type: ApplicationCommandOptionType; options?: unknown[]; choices?: { value: string | number }[] }[] = [], path = "") => {
    for (const o of opts) {
      if (o.options) walk(o.options as never, `${path}${o.name} `);
      else if (o.choices?.length) out.push(`${o.name} : ${o.choices.map((c) => c.value).join(", ")}`);
    }
  };
  walk(command.data.toJSON().options as never);
  return [...new Set(out)];
}

export interface DocEntry extends CommandDoc {
  name: string;
  description: string;
  usage: string[];
  permission: string;
  choices: string[];
}

export interface DocSection {
  title: string;
  modules: { id: string; name: string; commands: DocEntry[] }[];
}

/** Toutes les commandes, rangees comme le menu du panel. */
export function commandDocSections(): DocSection[] {
  const entry = (c: Command): DocEntry => {
    const doc = COMMAND_DOCS[c.data.name] ?? { use: c.data.toJSON().description, ex: [] };
    return { ...doc, name: c.data.name, description: c.data.toJSON().description, usage: usageOf(c), permission: doc.who ?? permissionText(c), choices: choicesOf(c) };
  };
  const byModule = (id: string) => [...commands.values()].filter((c) => c.module === id).map(entry);
  const named = (id: string) => {
    const label = t("fr", `module.${id}`);
    return modules.find((m) => m.id === id)?.name ?? (label !== `module.${id}` ? label : id);
  };
  const general: DocSection = { title: "Général", modules: [{ id: "core", name: "Commandes générales", commands: byModule("core") }] };
  const groups = MODULE_GROUPS.map((g) => ({ title: g.title, modules: g.ids.map((id) => ({ id, name: named(id), commands: byModule(id) })).filter((m) => m.commands.length) }));
  return [general, ...groups].filter((s) => s.modules.length);
}
