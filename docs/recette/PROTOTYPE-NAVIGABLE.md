# Prototype navigable

**Livrable §17.2** · Version 1.0 · 25 juillet 2026

---

## Ce qui est livré

Le CDC attend un « prototype navigable ». Ce qui est livré est **le site réel, en
ligne et fonctionnel** — ce qui dépasse un prototype : les formulaires
enregistrent véritablement, la connexion authentifie véritablement, et
l'administration modifie véritablement le site.

**Adresse actuelle** : `https://test.admin.iteam.courses`

> Nom d'hôte de **test**. Il sert `Disallow: /` aux moteurs de recherche
> (exigence §15 et critère 11 de la grille de recette). Le passage au domaine
> définitif est une opération de configuration : voir
> `NEIVOS-INFORMATIONS-REQUISES.md` §2.

---

## Parcours de recette guidé

À suivre dans l'ordre pendant la séance de recette. Chaque étape indique le
critère §18 qu'elle démontre.

### A. Site vitrine — 10 minutes

| # | Action | À vérifier | Critère |
|---|---|---|---|
| 1 | Ouvrir `/` | Le site est en **français**. Slogan « Plus qu'un ERP… ». Titre « Pilotez votre établissement… » | 1, 10 |
| 2 | Faire défiler l'accueil | Problématiques, solution, modules, bénéfices par public (8), migration, références, appel à l'action | — |
| 3 | Menu principal | Les 9 pages du §6 sont accessibles | — |
| 4 | Ouvrir `/modules` | 17 modules, chacun avec présentation, utilisateurs, fonctionnalités, bénéfices, **capture réelle**, appel à la démonstration | — |
| 5 | Ouvrir `/intelligence-qualite-competences` | L'encadré indiquant que les résultats de l'IA sont **une aide soumise à validation** | — |
| 6 | Ouvrir `/migration` | Intégrations **disponibles** et **feuille de route** clairement séparées | — |
| 7 | Ouvrir `/partenaires` | Aucune référence publiée, et la page l'explique | 12 |
| 8 | Ouvrir `/offres` | Trois offres, « Sur devis », quatre composantes du coût | 12 |
| 9 | Basculer FR / EN dans l'en-tête | La page change de langue sans rechargement | — |
| 10 | Afficher le code source de la page (Ctrl+U) | Le HTML **contient le texte** : ce n'est pas une coquille vide | 9 |

### B. Formulaires — 10 minutes

| # | Action | À vérifier | Critère |
|---|---|---|---|
| 11 | `/contact`, remplir et envoyer | Confirmation à l'écran | 5 |
| 12 | Consulter la boîte du prospect | Courriel de confirmation reçu | 5 |
| 13 | Consulter contact@neivos-group.com | Notification reçue, **Répondre** écrit au prospect | 5 |
| 14 | `/demo` | Les **dix** champs de qualification | 5 |
| 15 | Envoyer, puis backoffice → prospects | La demande est enregistrée avec sa source | 5 |

### C. Portail et connexion — 5 minutes

| # | Action | À vérifier | Critère |
|---|---|---|---|
| 16 | Cliquer « Se connecter » | Page d'orientation `/acceder` | 3, 4 |
| 17 | Saisir un code d'établissement | Redirection vers la page de connexion **à ses couleurs** | 3 |
| 18 | Sur la connexion | Œil d'affichage du mot de passe, « Mot de passe oublié ? », lien d'assistance | 4 |
| 19 | Demander une réinitialisation | Courriel reçu ; le lien pointe sur **le sous-domaine de l'établissement** | 4 |
| 20 | Utiliser le lien puis le réutiliser | Le second essai est refusé (usage unique) | 4 |

### D. Espace Neivos — 10 minutes

| # | Action | À vérifier | Critère |
|---|---|---|---|
| 21 | Ouvrir `admin.<domaine>` | Interface distincte, non liée depuis le site public | 3, 6 |
| 22 | Se connecter | Double authentification exigée | 6 |
| 23 | Site Content → créer un contenu | Créé en **brouillon**, absent du site public | 8 |
| 24 | Publier | Visible sur le site public | 8 |
| 25 | Historique → restaurer une version | Restauration appliquée **comme nouvelle version** | 8 |
| 26 | Bibliothèque de médias → téléverser | Le texte alternatif est **exigé** | 8 |
| 27 | Site Analytics | Visiteurs, sources, demandes de démo, taux de conversion, pages, campagnes | 9 |

### E. ERP — 10 minutes

| # | Action | À vérifier |
|---|---|---|
| 28 | Se connecter en administrateur d'établissement | Tableau de bord avec les chiffres réels |
| 29 | Emploi du temps → glisser un cours | Conflits signalés avant le dépôt ; un conflit réel est **refusé** |
| 30 | Se connecter en enseignant | Ses classes uniquement |
| 31 | Se connecter en étudiant | Son dossier uniquement |
| 32 | Délibération → lancer sur une classe | Moyennes calculées, décisions proposées, PV exportable |

---

## Comptes de démonstration

Fournis séparément, jamais dans un document versionné : un identifiant écrit ici
serait un accès valide publié dans le dépôt.

Pour les créer : `npm run bootstrap:super-admin -- <email>` (espace Neivos), puis
Utilisateurs → Définir le mot de passe pour les rôles d'établissement.

---

## Vérifications automatisées équivalentes

Chaque parcours ci-dessus a un équivalent exécutable, utile pour rejouer la
recette sans mobiliser une salle :

| Parcours | Commande |
|---|---|
| A. Site vitrine | `npm run e2e:pages` · `npm run e2e:seo` |
| B. Formulaires | `npm run e2e:contact` · `npm run e2e:demo` |
| C. Portail | `npm run e2e:password-reset` |
| D. Espace Neivos | `npm run e2e:cms` |
| Légal et cookies | `npm run e2e:legal` · `npm run e2e:cookie` |
| **Grille annexe A** | **`npm run e2e:recette`** |
