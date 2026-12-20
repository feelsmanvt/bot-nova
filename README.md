# Nocturne

Bot Discord privé et personnalisé, avec dashboard web sur `https://nova.velox-panel.org`.
Le cahier des charges complet est dans [`cahier des charge.md`](cahier%20des%20charge.md).

**Stack :** Node.js 22.13+ · TypeScript · discord.js v14 · SQLite intégré à Node (`node:sqlite`) · Express + EJS. Aucun service externe à installer.

## Installation

1. **Developer Portal** (https://discord.com/developers/applications) :
   - Bot → activer les 3 *Privileged Gateway Intents* (Presence, Server Members, Message Content).
   - OAuth2 → Redirects → ajouter `https://nova.velox-panel.org/api/auth/callback/discord`.
2. Copier `.env.example` en `.env` et remplir `DISCORD_TOKEN`, `CLIENT_ID`, `CLIENT_SECRET`, `DEV_GUILD_ID`, `OWNER_IDS` et `SESSION_SECRET` (32 caractères minimum). Optionnel : `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` pour la vérification web.
3. Tunnel Cloudflare dédié (une seule fois) : `powershell -ExecutionPolicy Bypass -File cloudflare\setup-tunnel.ps1`
   (crée le tunnel `nocturne` et la route DNS `nova.velox-panel.org → localhost:3050`). `start-tunnel.bat` le lance aussi automatiquement s'il manque.
4. Lancer `start-nova.bat` (ou `lancer-tous.bat`, qui démarre le bot et son tunnel).

`start-nova.bat` vérifie Node.js, se met à jour depuis `main` sur GitHub (seulement si la copie locale est propre et sur `main`), réinstalle les dépendances si `package-lock.json` a changé, recompile et redéploie les commandes slash si le code a changé, puis relance le bot automatiquement en cas d'arrêt. `NOCTURNE_NO_UPDATE=1` désactive la mise à jour automatique.

## Développement

```powershell
npm install
npm run dev          # bot + dashboard avec rechargement
npm test             # tests (base SQLite jetable)
npm run typecheck
npm run build
npm run deploy-commands
```

## Architecture

```
src/
  index.ts              démarrage (BDD, modules, client Discord, dashboard)
  config.ts             variables d'environnement
  db/                   SQLite + migrations versionnées
  core/                 config par serveur, tâches planifiées persistantes, durées, logs console
  i18n/                 traductions FR / EN / ES (fichiers JSON)
  bot/                  client, registre des modules, routage des commandes, embeds
  modules/<module>/     un dossier par module (commandes + événements + tâches)
  web/                  dashboard (OAuth2 Discord, vues EJS, CSS)
test/                   tests node:test
```

Ajouter un module : créer `src/modules/<id>/index.ts` qui exporte un `BotModule`, puis l'ajouter à la liste dans `src/bot/registry.ts`.

## Avancement (roadmap du cahier des charges)

- [x] **Phase 1 — Socle** : handlers, SQLite, config par serveur, tâches planifiées persistantes, i18n FR/EN/ES, dashboard OAuth2, tunnel dédié, lancement auto.
- [x] **Modération** : `/ban` `/tempban` `/unban` `/kick` `/mute` `/tempmute` `/unmute` `/warn` `/purge` (filtres membre / bots / liens / embeds / fichiers) `/lock [durée]` `/unlock` (restauration des permissions, déverrouillage temporisé) `/casier` `/pardon`, strikes avec escalade automatique configurable.
- [x] **Logs** : messages, membres, vocal, modération et serveur, un salon par catégorie, salons ignorés. Les changements de nom, description, mode lent et type de salon sont annoncés en texte brut dans le salon concerné et consignés dans les logs en carte avec valeurs avant/après et auteur quand le journal d'audit le permet.
- [x] **Phase 2 — Sécurité** : AutoMod (spam, mentions, invitations, liens, mots interdits, majuscules + moteur de règles ET/OU), anti-raid (lockdown / quarantaine, `/lockdown`), anti-nuke (journal d'audit), vérification (bouton, captcha image local, page web + Cloudflare Turnstile), sauvegardes et templates (`/backup`).
- [x] Logs de sanctions en carte : PP du membre sanctionné, durée, raison, statut du MP, dossier et modérateur.
- [x] **Phase 3 — Rôles & onboarding** : panneaux de rôles (boutons, menu, réactions), autorôles, rôles persistants, bienvenue/départ avec carte image, suggestions, suivi des invitations, tickets (formulaires, claim, priorités, transcripts web, note de satisfaction).
- [x] **Phase 4 — Engagement** : bump Disboard (rappel 2 h, classement, récompenses), niveaux/XP (vocal anti-AFK, paliers, prestige, `/rank`, classement web), giveaways à conditions, quêtes, analytique, sondages, quiz, commandes perso, messages programmés (intervalle ou cron).
- [x] **Phase 5 — Économie & jeux** : `/balance` `/daily` `/work` `/pay` boutique, inventaire, coinflip, dice, 8ball, rps, blackjack, slots.
- [x] **Phase 6 — Formulaires & dashboard** : appels de sanction sur `/appeal/{serveur}`, candidatures, réglages de chaque module générés depuis un schéma, éditeur de tous les textes, statistiques, white-label (token chiffré).

### Ajouter un réglage à un module
Chaque module déclare `settings` (schéma de champs) dans `src/modules/<id>/index.ts` ; la page `/dashboard/{serveur}/m/<id>` est générée et validée automatiquement (`src/web/schema.ts`).

### Fonctionnalités complémentaires du dashboard

- **Logs** : recherche par catégorie, texte, période, membre et salon, export CSV (10 000 lignes maximum), réglage des annonces et aperçu. L’historique n’est pas purgé automatiquement.
- **Sauvegardes** : création manuelle, aperçu des différences avant restauration. La suppression depuis le panel exige un code TOTP à usage unique et un compte propriétaire du bot ou le rôle Co-Owner reconnu par le serveur; aucune sauvegarde périodique automatique n’est activée.
- **Sécurité et staff** : alertes configurables en mode observation (sans sanction automatique) et tableau filtrable des sanctions, décisions et actions du panel.
- **Engagement** : objectifs collectifs temporisés avec salons exclus et récompenses; saisons séparées des totaux permanents, avec durée et prix configurables pour les trois premières places.
- **Économie** : dates de disponibilité de la boutique, historique des achats via `/achats` et remboursements réservés au staff. Un remboursement crédite le prix payé, sans retirer automatiquement l’objet ou le rôle associé.
- **Configuration** : modèles enregistrables, comparables et applicables après confirmation, avec possibilité de revenir au modèle précédent; page d’état des services sans exposition de secrets.

Pour initialiser la validation TOTP, un propriétaire du bot ouvre **Statut du bot**, initialise la clé, puis ajoute la clé affichée à son application d’authentification (Google Authenticator, Aegis, 1Password ou équivalent) comme entrée TOTP à six chiffres et période de 30 secondes. Garder cette clé privée. La suppression des sauvegardes demande le code courant; chaque code ne peut être utilisé qu’une seule fois.

L'audio (Lavalink) est volontairement hors périmètre.
