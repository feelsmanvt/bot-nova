---
tags:
  - dev
  - discord-bot
  - cahier-des-charges
  - architecture
  - projet
status: En conception
date: 2026-12-02
domain: nocturne.velox-panel.org
depot_git: https://github.com/feelsmanvt/bot-nocturne.git
---

# 🤖 Cahier des Charges : Bot Discord All-in-One

> [!abstract] Vision du Projet
> Développer un bot Discord complet, autonome, modulaire et scalable combinant les meilleures fonctionnalités des bots de référence (YAGPDB, Dyno, Xenon, ProBot, Mudae) avec une gestion via Dashboard Web hébergé sur **`https://nocturne.velox-panel.org`**, sans dépendance à des API externes tierces ni à l'intelligence artificielle.

---

## ⚙️ 0. Contraintes Plateforme, Infrastructure & Stack Technique

> [!warning] Règles d'or de l'API Discord
> - **Developer Portal** : Création de l'Application, génération du Token Bot, activation des *Privileged Gateway Intents* (Presence, Server Members, Message Content).
> - **URLs de redirection OAuth2** : Configurer `https://nocturne.velox-panel.org/api/auth/callback/discord` dans le Developer Portal.
> - **Hiérarchie des rôles** : Le bot ne peut modérer ou attribuer que les rôles situés **strictement en dessous** de son rôle le plus haut.
> - **Principe du moindre privilège** : **Ne jamais demander la permission `Administrator`** par défaut. Demander uniquement les permissions granulaires nécessaires par module.

### Réseau, Sécurité & Cloudflare (`nocturne.velox-panel.org`)
- [ ] **DNS & Proxy Cloudflare** : Pointer le sous-domaine `nocturne.velox-panel.org` vers l'IP du serveur (Proxy activé - Nuage Orange).
- [ ] **Certificat SSL/TLS** : Mode *Full (Strict)* avec certificat d'origine Cloudflare pour sécuriser le trafic HTTPS (Dashboard, OAuth2, Transcripts).
- [ ] **Cloudflare Tunnel (Optionnel)** : Exposer l'application locale/VPS sans ouvrir les ports entrants du pare-feu.
- [ ] **Protection WAF & Rate Limiting** : Règles Cloudflare pour protéger les endpoints publics (formulaires d'appel de sanction, pages de vérification captcha) contre les attaques DDoS et le spam.

### Choix de la Stack
- **Bibliothèques Discord** :
  - [ ] `discord.js` (v14+ - Node.js/TypeScript) *(Recommandé pour l'écosystème web)*
  - [ ] `discord.py` (v2.0+ avec `app_commands` pour les slash commands) ou `Pycord` (Python)
  - [ ] `JDA` (Java - Très performant pour les gros bots)
- **Base de données & Cache** :
  - [ ] PostgreSQL / MongoDB (Stockage persistant : configs, XP, économie, inventaires, backups)
  - [ ] Redis (Cache rapide : cooldowns, anti-spam, sessions web)
- **Génération d'images locale** : `@napi-rs/canvas` ou `node-canvas` (Python : `Pillow`) pour les cartes de bienvenue, rang et captchas sans service externe.

---

## 🛡️ 1. Modération & Sécurité

### Commandes Manuelles & Sanctions
- [ ] **Actions de base** : `/ban`, `/kick`, `/mute` (Timeout natif Discord), `/unmute`, `/warn`, `/purge` (avec filtres : par utilisateur, bots, liens, embeds).
- [ ] **Sanctions temporisées** : `/tempban` et `/tempmute` (gestion via tâches planifiées / cron en base de données).
- [ ] **Système de Strikes (Escalades)** :
  - [ ] Configuration d'un barème de points par infraction.
  - [ ] Escalade automatique configurable (ex: `3 warns` $\rightarrow$ `Mute 1h` $\rightarrow$ `Kick` $\rightarrow$ `Ban`).

### Auto-Modération (Inspiration : *YAGPDB*)
- [ ] **Filtres classiques** : Anti-spam (fréquence de messages), mentions de masse, liens/invitations Discord, mots interdits (Blacklist), majuscules abusives (Caps Lock).
- [ ] **Moteur de règles avancées** : Enchaînement de conditions logiques (ex: *SI âge du compte < 7 jours ET contient un lien ET détection Regex* $\rightarrow$ *Suppression + Warn*).

### Logs Avancés (Inspiration : *Dyno*)
- [ ] Salon(s) de logs séparés par catégorie (Messages, Membres, Vocal, Modération, Serveur).
- [ ] Éditions et suppressions de messages (avec affichage de l'ancien et du nouveau contenu + pièces jointes).
- [ ] Arrivées et départs (avec âge du compte).
- [ ] Changements de rôles, de pseudos et d'avatars.

### Anti-Raid, Anti-Nuke & Vérification
- [ ] **Détection Anti-Raid** : Analyse des vagues d'arrivées (ex: > 10 membres en 10 secondes) $\rightarrow$ Passage automatique en mode **Lockdown** ou **Quarantaine**.
- [ ] **Protection Anti-Nuke** : Surveillance des logs d'audit pour bloquer la suppression massive de salons/rôles ou l'abus de webhooks (révocation immédiate des permissions de l'auteur).
- [ ] **Vérification à l'arrivée** :
  - [ ] Validation simple par bouton.
  - [ ] Captcha généré localement en image (Canvas).
  - [ ] Vérification externe via page Web sur `https://nocturne.velox-panel.org/verify` (avec Cloudflare Turnstile anti-bot).

### Sauvegarde & Restauration (Inspiration : *Xenon*)
- [ ] Création de snapshots du serveur (arborescence des salons, rôles, permissions, paramètres).
- [ ] Système de **Templates** partageables via un code unique.
- [ ] Restauration sélective ou complète d'un serveur.

---

## 🎭 2. Rôles & Onboarding

- [ ] **Gestion des Rôles** :
  - [ ] *Reaction Roles* modernes (Menus déroulants / Select Menus, Boutons, et réactions emojis classiques).
  - [ ] *Autoroles* à l'arrivée (différenciation humains / bots).
  - [ ] *Rôles persistants* : Sauvegarde des rôles d'un membre qui quitte pour les lui réattribuer s'il revient.
- [ ] **Accueil & Départ (Inspiration : *ProBot*)** :
  - [ ] Messages personnalisables (Embeds ou texte).
  - [ ] Génération dynamique de **cartes image locales** (Avatar, pseudo, compteur de membres, arrière-plan custom).![[Pasted image 20261202161842.png]]
- [ ] **Système de Suggestions** :
  - [ ] Commande `/suggest` créant un embed avec boutons de vote (Pour / Contre) et fil de discussion automatique.
  - [ ] Commandes staff pour changer le statut : `Acceptée`, `Refusée`, `Implémentée` (avec changement de couleur de l'embed).
- [ ] **Invite Tracking** :
  - [ ] Suivi précis de qui a invité qui (via comparaison du cache des invitations Discord).
  - [ ] Leaderboard des meilleurs recruteurs.
  - [ ] Détection des faux comptes / double-comptes (âge du compte trop récent) et des départs rapides.

---

## 🔥 3. Engagement & Communauté

### Système de Bump & Rappels (Disboard)
- [ ] **Détection automatique des Bumps** : Écoute de l'embed de confirmation du bot Disboard (`ID: 302050872383242240`) suite à la commande `/bump` et récupération de l'auteur via `interactionMetadata`.
    
- [ ] **Message de remerciement** : Envoi d'un embed de confirmation personnalisé affichant le compteur total de bumps de l'utilisateur (ex: _« ✅ Merci pour le bump @membre ! (X bumps au total) »_).
    
- [ ] **Rappel automatique (Timer 2h)** : Planification persistante en base de données/Redis pour envoyer un message de rappel (avec mention de rôle configurable) exactement **2 heures** après le dernier bump valide, même en cas de redémarrage du bot.
    
- [ ] **Classement des Bumpeurs (`/bump-classement`)** :
    
    - [ ] Commande affichant le podium et le classement des meilleurs bumpeurs du serveur avec leur nombre de bumps.
        
    - [ ] Option de récompenses automatiques (attribution de monnaie virtuelle, d'XP bonus ou d'un rôle temporaire « Top Bumpeur »).

### Niveaux & XP
- [ ] Gain d'XP par **message texte** et par **temps passé en vocal** (anti-AFK : vérifier si le micro n'est pas coupé/sourdine).
- [ ] Paramètres granulaires : Cooldowns, salons et rôles exclus, multiplicateurs d'XP.
- [ ] **Formule d'XP personnalisable** (ex: $5 \times (\text{niveau}^2) + 50 \times \text{niveau} + 100$).
- [ ] Rôles-récompenses par palier (cumulables ou remplaçables).
- [ ] Système de **Prestige** (remise à zéro du niveau contre un badge/rôle spécial).
- [ ] Cartes de rang personnalisables (`/rank`) et Leaderboards web sur `https://nocturne.velox-panel.org/leaderboard/{guild_id}` (`/leaderboard`).

### Giveaways & Événements
- [ ] Création interactive de giveaways avec bouton de participation.
- [ ] **Conditions d'entrée** : Rôle requis, niveau minimum, nombre d'invitations ou de messages sur le serveur.
- [ ] Reroll et fin anticipée.

### Quêtes & Analytique (Inspiration : *CommunityOne*)
- [ ] Système de quêtes journalières/hebdomadaires (ex: *Envoyer 20 messages*, *Rester 30 min en vocal*) donnant des points.
- [ ] **Module Analytique interne** : Suivi statistique de la rétention des membres, compteurs de messages et heatmap d'activité par salon (graphiques sur le dashboard).

### Animations & Automatisation
- [ ] **Jeux rapides** : Sondages avancés, enquêtes anonymes, quiz / Trivia (base de données locale de questions par catégories).
- [ ] **Commandes personnalisées** : Création de commandes avec système de variables dynamiques (`{user}`, `{server}`, `{args}`, `{random}`).
- [ ] **Messages programmés** : Annonces récurrentes (toutes les X heures, ou à heure fixe via Cron).

---

## 🎮 4. Économie, Collection & Jeux

### Économie & Boutique
- [ ] Monnaie virtuelle globale ou par serveur (`/balance`, `/daily`, `/work`, `/pay`, boutique de rôles et d'objets).
### Mini-jeux Intégrés
- [ ] **Jeux classiques** : Pile ou face (`coinflip`), Dés (`dice`), Boule magique (`8ball`), Pierre-Feuille-Ciseaux (`rps`), Blackjack interactif (avec boutons), Machine à sous (`slots`).

---

## 🎫 5. Support, Tickets & Candidatures

### Système de Tickets Avancé
- [ ] Panneaux de création avec boutons multiples ou menus déroulants (1 panneau = plusieurs catégories).
- [ ] Création d'un salon privé (ou fil privé) par ticket avec permissions strictes.
- [ ] **Modals (Formulaires natifs Discord)** : Questions préalables avant l'ouverture du ticket.
- [ ] **Gestion Staff** :
  - [ ] Bouton `Claim` (prendre en charge le ticket).
  - [ ] Ajout/retrait manuel d'utilisateurs au ticket.
  - [ ] Système de priorités (Basse, Moyenne, Haute, Urgente) avec renommage du salon.
  - [ ] Déplacement du ticket d'une catégorie à une autre.
- [ ] **Clôture & Archivage** :
  - [ ] Génération automatique d'un **Transcript HTML** hébergé sur `https://nocturne.velox-panel.org/transcripts/{id}` et envoyé en MP / logs.
  - [ ] Enquête de satisfaction (note de 1 à 5 étoiles) envoyée à l'utilisateur après fermeture.

### Formulaires & Recrutement
- [ ] **Appels de sanction** : Formulaire accessible aux membres bannis/mutés via `https://nocturne.velox-panel.org/appeal/{guild_id}` pour contester une sanction.
- [ ] **Candidatures** : Système complet pour recruter du Staff ou gérer des Whitelists (questions séquentielles, Modal ou formulaire web, salon de vote pour le staff avec boutons Accepter/Refuser).
---

## 🌐 6. Architecture Transverse & Dashboard Web (`nocturne.velox-panel.org`)

- [ ] **Dashboard Web (`https://nocturne.velox-panel.org`)** :
  - [ ] Authentification via **OAuth2 Discord**.
  - [ ] Sélection des serveurs où l'utilisateur a la permission `Manage Guild`.
  - [ ] Configuration visuelle de tous les modules (interrupteurs On/Off, éditeur d'embeds en direct, gestion des règles AutoMod).
- [ ] **Multilingue (i18n)** : Support complet de plusieurs langues (FR, EN, ES...) via fichiers JSON locaux, configurable par serveur et par utilisateur.
- [ ] **Personnalisation totale** : Tous les messages envoyés par le bot (réponses, erreurs, embeds) sont éditables depuis le dashboard.
- [ ] **Mode White-Label (Premium)** : Possibilité pour un administrateur de renseigner le token de son propre bot pour personnaliser le nom, l'avatar, la bannière et le statut du bot sur son serveur.

---

## 🗺️ Roadmap de Développement Suggérée

```mermaid
graph TD
    A[Phase 1 : Core, BDD & Config Cloudflare] --> B[Phase 2 : Modération, Logs & AutoMod]
    B --> C[Phase 3 : Onboarding, Tickets & Rôles]
    C --> D[Phase 4 : Engagement, XP & Économie]
    D --> E[Phase 5 : Collection, Mini-jeux & Audio]
    E --> F[Phase 6 : Dashboard nocturne.velox-panel.org & White-Label]
```

- [ ] **Étape 1** : Setup du projet, Handler de commandes/événements, connexion BDD, configuration DNS/SSL sur Cloudflare pour `nocturne.velox-panel.org`.
- [ ] **Étape 2** : Modération de base, Logs complets, Anti-raid, Système de tickets (avec transcripts web).
- [ ] **Étape 3** : XP, Niveaux, Bienvenue (Canvas), Invite tracking, Commandes perso.
- [ ] **Étape 4** : Économie, Collection/Gacha local, Mini-jeux, Audio (Lavalink auto-hébergé).
- [ ] **Étape 5** : Déploiement du Dashboard Web complet sur `nocturne.velox-panel.org` et intégration du système White-Label.




Publier tout sa sur le github a chaque modification cree une branche des pull request etc faire les test et faire une demande de commit ne jamais les mettre dans main je les accepterais moi meme et ne mais jamais de co auteur ou truc fait par IA mais uniquement feelsmanvt (connecte au git) 
 https://github.com/feelsmanvt/bot-nocturne.git
 ajouter au fichier C:\Users\LocalAdmin\Documents\lancer-tous.bat le lancement automatique avec la vérification des dépendance et mise ajour automatique en cas de besoin
 c'est un bot prive personnalise pour un serveur
 utilise la DA de C:\Users\LocalAdmin\Documents\bot_moderation pour le site