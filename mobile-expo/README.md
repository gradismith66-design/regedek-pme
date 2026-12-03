# REGEDEK PME Mobile

Client React Native/Expo connecté exclusivement au projet Supabase `gtwmzhzwhgolexelvola`. Il ne contient pas de comptes, de données métier ou de permissions fictifs. Sans configuration valide, l’authentification est désactivée.

## Configuration locale

1. Copier `.env.example` vers `.env`.
2. Garder l’URL `https://gtwmzhzwhgolexelvola.supabase.co`.
3. Renseigner une clé `sb_publishable_` créée dans les paramètres API du projet. Ne jamais utiliser de clé `service_role`, `sb_secret_`, de mot de passe de base ou de jeton d’administration.
4. Laisser `EXPO_PUBLIC_MOBILE_SECURITY_APPROVED` vide jusqu’à ce que les politiques RLS/Storage soient corrigées et testées. Tant que cette variable n’est pas explicitement égale à `1`, l’application refuse de se connecter.
5. Depuis ce dossier :

```powershell
npm install
npx expo start
```

La clé publishable est intégrée à l’application par le bundler et n’est pas une clé secrète. Les actions de l’application nécessitent un compte REGEDEK préexistant; aucun écran mobile ne crée de compte ou n’accorde de rôle. Les contrôles serveur et les politiques RLS restent l’autorité.

**Blocage actuel :** l’audit en lecture seule a révélé des permissions PME, inspections et Storage dont le périmètre n’est pas suffisamment lié aux affectations serveur, ainsi qu’une dérive du journal de migrations. Ne pas activer le verrou ni distribuer l’application avant la remédiation. Voir le [rapport de préparation production](./docs/production-readiness.md).

## Authentification et données

- Connexion e-mail/mot de passe Supabase Auth; session persistée dans SecureStore.
- À la restauration et au retour au premier plan, l’identité est vérifiée avec `auth.getUser()`, le rôle depuis `staff_profiles`, puis `my_permissions()`.
- Une erreur de vérification ferme l’accès aux vues protégées. Hors connexion, les permissions et données privées visibles sont effacées; aucune donnée métier n’est mise en cache.
- Les fichiers privés sont ouverts avec des URL Storage signées de courte durée.
- La production n’a pas été modifiée. Ne pas valider les écritures contre des comptes ou données réelles avant une approbation explicite et un protocole de test isolé.

## Builds EAS

Le profil `production` prépare un APK interne autonome; le profil `store` prépare un Android App Bundle. Dans le projet EAS, configure l’environnement `production` avec :

- `EXPO_PUBLIC_SUPABASE_URL=https://gtwmzhzwhgolexelvola.supabase.co`
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>`
- `EXPO_PUBLIC_MOBILE_SECURITY_APPROVED=1` **uniquement après** correction et validation des politiques RLS/Storage en préproduction et approbation de la diffusion.

Ces variables `EXPO_PUBLIC_` sont publiques dans le binaire et ne doivent contenir aucun secret. Avant tout build, vérifier le propriétaire/identifiant EAS, l’environnement de build, les permissions d’accès et l’absence de modifications Supabase. Une build EAS transmet le code source au service EAS; elle doit être lancée uniquement si cette transmission est autorisée.

Commandes de validation locale :

```powershell
npm run typecheck
npx expo install --check
npx expo-doctor
npx expo export --platform android
```

Génération distante, après configuration et autorisation :

```powershell
npx eas-cli build --platform android --profile production
```

## État de production vérifié en lecture seule

Le 1 décembre 2026, `supabase migration list --linked` a rejoint le projet de production sans appliquer de changement. Le journal distant et les fichiers locaux divergent : des migrations locales antérieures (2026-11-10/13) et toutes celles du 2026-11-27 au 2026-12-01 ne sont pas présentes dans le journal distant. Le RPC catalogue présente néanmoins certaines fonctions associées à des versions plus récentes. Il existe donc une dérive de suivi et/ou du schéma; le journal seul ne permet pas de déduire le schéma effectivement déployé.

La récupération du schéma en lecture seule a échoué : Docker/Podman manque pour `supabase db dump`; les requêtes SQL liées échouent à l’authentification PostgreSQL. Aucun SQL n’a été exécuté. Ne pas appliquer de migration en bloc. L’administrateur doit réconcilier le journal avec le schéma distant, examiner chaque migration, et tester les migrations manquantes sur une copie de production avant tout déploiement.

La configuration présente du CLI (`supabase/config.toml`) décrit l’environnement local, pas la configuration Auth/Storage réellement déployée. Le code confirme uniquement le parcours de connexion; l’authentification, les comptes et les rôles production n’ont pas été testés.

## Matrice de tests avant production

Exécuter chaque scénario sur un projet Supabase de préproduction avec comptes dédiés et données synthétiques, avant de répéter les tests de lecture et les refus sur production.

| Scénario | Administrateur | Superviseur | Agent | Lecteur |
|---|---|---|---|---|
| Authentifier un compte actif; refuser un compte désactivé/banni | À exécuter | À exécuter | À exécuter | À exécuter |
| Lire PME dans son périmètre et refuser une PME hors périmètre | À exécuter | À exécuter | À exécuter | À exécuter |
| Créer/modifier PME selon les permissions server-side | À exécuter | À exécuter | À exécuter | Refus attendu |
| Lire/ajouter documents privés selon RLS et Storage | À exécuter | À exécuter | À exécuter | Lecture seulement |
| Lire inspection attribuée/non attribuée et rendez-vous | À exécuter | À exécuter | Attribution seulement | Selon PME attribuée |
| Créer/modifier rendez-vous et rapport selon les permissions | À exécuter | À exécuter | À exécuter | Refus attendu |
| Gérer comptes, rôles et affectations de lecteurs | À exécuter | Refus attendu | Refus attendu | Refus attendu |
| Déconnexion, session restaurée, révocation/bannissement | À exécuter | À exécuter | À exécuter | À exécuter |

## Fonctions mobiles non livrées

Le client actuel couvre connexion, consultation paginée des PME, fiche/dossier, documents (lecture via lien signé), rendez-vous/rapports (lecture), création d’un rendez-vous et ajout d’une pièce à un rapport. Il ne fournit pas encore l’ensemble des opérations PME/dossier, l’édition de rendez-vous/rapports, l’affectation à d’autres agents, les écrans de gestion des comptes/permissions/lecteurs, ni les notifications mobiles. Ces éléments ne sont pas présentés comme opérationnels.
