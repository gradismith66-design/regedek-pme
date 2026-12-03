# REGEDEK PME Mobile — revue production

Date de l’audit distant : 1 décembre 2026. Aucune écriture SQL, migration, modification de compte, déploiement ou build distante n’a été exécuté.

## Conclusion

**Ne pas diffuser l’application contre la production en l’état.** Les métadonnées et politiques interrogées en lecture seule montrent que les contrôles RLS actuels ne garantissent pas le périmètre exigé pour les Agents et Lecteurs. L’application mobile est fermée par défaut : elle exige une approbation de sécurité explicite dans `EXPO_PUBLIC_MOBILE_SECURITY_APPROVED`, actuellement absente. Cette variable n’est qu’un verrou de diffusion client; elle ne remplace jamais RLS.

## Backend contrôlé

- L’API du projet `gtwmzhzwhgolexelvola` est joignable. `supabase migration list --linked` et des requêtes catalogues `SELECT` ont fonctionné.
- RLS est activée sur les tables PME, documents, inspections, profils et activités interrogées.
- Les trois buckets contrôlés (`pme-documents`, `pme-inspection-files`, `pme-moratoria`) sont `public=false`, avec une limite de 10 Mio et des types de fichiers restreints. Cela n’empêche pas les utilisateurs authentifiés autorisés par les politiques trop larges de générer des liens signés.
- `private.reader_pme_assignments` et son journal n’apparaissent pas dans les tables distantes interrogées.
- L’inspection complète en dump a échoué faute de Docker/Podman. Les premières requêtes SQL ont aussi rencontré un problème de connexion PostgreSQL; les métadonnées RLS et RPC listées ici ont ensuite été lues via l’API de gestion liée. Aucun contenu de PME, document, compte ou mot de passe n’a été lu.

## Bloqueurs de sécurité observés

1. **Lecture PME non limitée aux affectations.** La politique distante `Staff can read registry` vérifie `private.staff_has_permission('pme.read')`, sans appel à une fonction de périmètre. Or `reader` reçoit `pme.read` dans la fonction distante `private.current_staff_permissions()`. Ainsi, un Lecteur autorisé à lire peut atteindre des PME non affectées par l’API. Le filtrage visuel de l’application ne serait pas une protection.
2. **Documents administratifs non limités à la PME accessible.** La politique de lecture `pme_documents` vérifie seulement `document.read`; elle ne contrôle pas l’accès à `pme_id`.
3. **Storage insuffisamment scellé par enregistrement.** La lecture `pme-documents` vérifie le bucket et `document.read`, pas le chemin de stockage associé à une PME accessible. La lecture `pme-inspection-files` vérifie le bucket et `private.can_access_inspections()`, sans permission `inspection.read`, affectation à la PME ou association à une pièce active.
4. **Inspection Agent trop large/incohérente.** La fonction distante `private.can_access_inspections()` donne accès au Super Admin et à un Agent identifié par une adresse e-mail précise; elle ne vérifie pas l’affectation de l’inspection. Les politiques d’inspection appellent cette fonction et `inspection.read`, sans contrôle d’affectation par ligne. Cela ne correspond pas au modèle demandé « uniquement les inspections réellement attribuées ».
5. **Rôle Superviseur indisponible dans les fonctions distantes inspectées.** La fonction `admin_set_staff_role` rejette le rôle `supervisor`; la fonction de permissions distante ne définit pas ce rôle.
6. **État de migration ambigu.** Le registre distant s’arrête à `20261123123000`; plusieurs migrations locales du 10/11 et 13/11 n’ont pas d’entrée distante, et toutes celles du 27/11 au 01/12 non plus. Pourtant, des RPC d’application présents dans l’inventaire distant correspondent à des changements locaux plus tardifs. Le registre ne décrit donc pas suffisamment le schéma effectif. La migration `20261201090000` supprime des affectations de Lecteurs pour certains changements de rôle; `20261201091000` ajoute des contraintes de référence vers les rendez-vous. Il ne faut pas les pousser aveuglément.

Les quatre premiers points sont des **bloqueurs de production** pour les rôles et données privées concernés. Ils ne peuvent pas être réparés de manière fiable par un contrôle React Native : la correction doit être appliquée côté serveur.

## Plan de remédiation — aucune étape exécutée

1. **Geler la diffusion mobile** et laisser `EXPO_PUBLIC_MOBILE_SECURITY_APPROVED` vide.
2. Avec l’administrateur du projet, établir un dump de schéma et comparer le schéma réel, la configuration des buckets et les entrées `supabase_migrations.schema_migrations`. Le mot de passe PostgreSQL doit rester dans un environnement local sécurisé; ne pas le transmettre dans le chat ni l’ajouter au dépôt.
3. Résoudre explicitement les migrations historiques locales absentes. Ne pas lancer ces anciennes migrations ni `migration repair` tant que leur effet réel n’est pas rapproché du schéma distant.
4. Créer un projet de préproduction isolé et y appliquer les changements dans l’ordre contrôlé après diff : `20261127130000_offline_inspection_sync.sql`, `20261130150000_supervisor_and_reader_assignments.sql`, `20261130153000_scoped_inspection_rls_and_storage.sql`, `20261130160000_scope_offline_inspection_sync.sql`, `20261201090000_harden_active_staff_reader_assignments.sql`, `20261201091000_link_inspection_records_to_appointments.sql`. Comparer chaque changement aux objets déjà présents avant exécution.
5. Vérifier en préproduction les politiques de chaque table et bucket avec quatre comptes dédiés. Corriger les lignes orphelines ou incohérentes et valider le journal des migrations.
6. Après revue, sauvegarde et approbation explicite, décider séparément si les changements contrôlés peuvent être déployés en production. Répéter ensuite les tests de refus et d’accès autorisé avec des comptes réels limités; aucun test d’écriture n’est fait par défaut.
7. Ne définir `EXPO_PUBLIC_MOBILE_SECURITY_APPROVED=1` et ne lancer une build destinée aux utilisateurs qu’après preuve de ces vérifications.

## Matrice de validation

Tous les cas ci-dessous restent **non exécutés** : aucun environnement de préproduction, compte de test ou appareil Android n’est disponible dans cette session.

| Test | Administrateur | Superviseur | Agent | Lecteur |
|---|---|---|---|---|
| Authentification active et restauration de session | À tester | À tester | À tester | À tester |
| Compte désactivé/banni refusé par le serveur | À tester | À tester | À tester | À tester |
| Lecture PME hors périmètre refusée côté RLS | À tester | À tester | À tester | À tester |
| Création/modification PME selon permission serveur | À tester | À tester | À tester | Refus attendu |
| Lecture document Storage hors PME attribuée refusée | À tester | À tester | À tester | À tester |
| Inspection non attribuée refusée | À tester | Vue globale prévue | Refus attendu | Selon PME attribuée |
| Rendez-vous et rapports | À tester | Lecture globale prévue | Attribués seulement | Selon PME attribuée |
| Gestion rôles/affectations | À tester | Refus attendu | Refus attendu | Refus attendu |
| Déconnexion, révocation et revalidation | À tester | À tester | À tester | À tester |

## État Expo/EAS

Le client retire les fixtures de démonstration et n’accepte que l’URL exacte du projet REGEDEK et une clé `sb_publishable_`. Il n’embarque aucune clé service. La session utilise SecureStore; les données privées ne sont pas mises en cache hors connexion.

Les profils EAS `production` (APK interne) et `store` (AAB) sont préparés. Le projet EAS n’est pas lié/configuré ici, la clé publishable n’est pas fournie, l’approbation RLS est absente, et ni EAS CLI ni Android SDK/JDK ne sont installés. Aucun APK, lien de téléchargement ou test Android n’est donc disponible. Un build EAS distant transférerait le code au service EAS et n’a pas été lancé.

## Comptes et rôles

- Les comptes ne sont jamais créés dans l’application mobile. L’invitation actuelle passe par la fonction Edge `manage-staff`, qui conserve la clé service côté serveur et applique une vérification Super Admin. N’embarquer ni déplacer cette clé dans l’application.
- La gestion des rôles s’effectue côté serveur via les RPC d’administration existants, pas par écriture directe du client dans `staff_profiles`.
- La production interrogée ne prend pas en charge `supervisor` dans la fonction distante de changement de rôle. Ne pas créer ce rôle avant la remédiation et la validation du schéma.
- Aucune page mobile de gestion des comptes, des affectations Lecteur, de notifications ou de toutes les opérations de dossier n’est encore livrée.
