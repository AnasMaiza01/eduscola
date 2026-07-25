# Dossier de validation des contenus — critère 10

**Destinataire : Neivos Groupe** · Version 1.0 · 25 juillet 2026

---

## Pourquoi ce dossier existe

Le critère 10 de la grille de recette §18 demande : **« Les textes et visuels
ont-ils été validés par Neivos ? »**

C'est le seul critère de la grille qu'aucun travail de développement ne peut
satisfaire. Il ne porte pas sur la qualité du site : il porte sur le fait que
l'éditeur en assume le contenu. Tant que Neivos n'a pas relu et approuvé, la
réponse est non — quelle que soit la qualité du texte.

Ce dossier rend cette relecture **faisable** : il rassemble en un endroit tout ce
qui est publié, avec une case à cocher et un espace pour les corrections.
Sans lui, valider le contenu supposerait de parcourir treize pages et une
trentaine de fichiers source.

---

## Ce qu'il y a à valider, en chiffres

| Élément | Volume | Où le relire |
|---|---|---|
| Textes français publiés | **250 entrées** | `apps/web/src/i18n/marketing-fr.ts` |
| Pages publiques | **13** | Le site en ligne |
| Fiches modules | **17** (présentation, utilisateurs, fonctionnalités, bénéfices) | `apps/web/src/marketing/modules.ts` |
| Captures de l'ERP | **15** | `apps/web/public/screenshots/` |
| Pages juridiques | **2** (français, non traduites automatiquement) | `/mentions-legales`, `/confidentialite` |
| Courriels transactionnels | **4** (confirmation contact, confirmation démo, notification interne, réinitialisation) | Voir §4 ci-dessous |

---

## Procédure recommandée

**Une passe par nature de contenu, pas une passe par page.** Relire page par page
conduit à valider dix fois la même formulation de navigation et à ne jamais
relire les courriels.

| Étape | Objet | Durée estimée | Qui |
|---|---|---|---|
| 1 | **Positionnement et promesse** — accueil, page Solution | 30 min | Direction |
| 2 | **Descriptions fonctionnelles** — les 17 fiches modules | 1 h | Direction produit |
| 3 | **Discours commercial** — offres, migration, appels à l'action | 30 min | Commercial |
| 4 | **Textes juridiques** — mentions légales, confidentialité, cookies | 30 min | Direction / conseil juridique |
| 5 | **Courriels** | 20 min | Commercial |
| 6 | **Visuels** — les 15 captures | 20 min | Direction produit |
| 7 | **Traduction française** — cohérence terminologique | 45 min | Un relecteur francophone |

Total : environ **4 heures**, réparties entre plusieurs personnes.

---

## 1. Positionnement et promesse

| # | Élément | Contenu actuel | Validé | Correction |
|---|---|---|---|---|
| 1.1 | Slogan | « Plus qu'un ERP, un assistant intelligent pour l'éducation » (repris du CDC) | ☐ | |
| 1.2 | Titre d'accueil | « Pilotez votre établissement avec une plateforme éducative unifiée » (§7 Zone 2) | ☐ | |
| 1.3 | Texte d'accueil | « EduScola centralise la scolarité, la pédagogie… » (§7 Zone 2) | ☐ | |
| 1.4 | Titre du navigateur / SEO | « EduScola — ERP éducatif pour l'enseignement supérieur et la formation professionnelle » | ☐ | |
| 1.5 | Les 7 problématiques | Section « Ce que les établissements nous disent » | ☐ | |
| 1.6 | Les 8 publics et leurs messages prioritaires | Section « Solutions » | ☐ | |
| 1.7 | Formulation ISO 21001 | « EduScola assiste les établissements… ne remplace pas les experts qualité » | ☐ | |
| 1.8 | Encadré sur l'IA | « aide à l'analyse… soumise à la validation des responsables » | ☐ | |

## 2. Fiches modules

Pour chacun des 17 modules : présentation courte, utilisateurs concernés,
fonctionnalités, bénéfices attendus.

| # | Module | Validé | Correction |
|---|---|---|---|
| 2.1 | Tableau de bord | ☐ | |
| 2.2 | Analytique | ☐ | |
| 2.3 | Scolarité et dossiers étudiants | ☐ | |
| 2.4 | Matières et programmes | ☐ | |
| 2.5 | Planification et emplois du temps | ☐ | |
| 2.6 | Évaluation et délibération | ☐ | |
| 2.7 | Assiduité | ☐ | |
| 2.8 | Examens | ☐ | |
| 2.9 | Finances | ☐ | |
| 2.10 | Documents | ☐ | |
| 2.11 | Apprentissage en ligne | ☐ | |
| 2.12 | Approche par compétences | ☐ | |
| 2.13 | Qualité et accréditation | ☐ | |
| 2.14 | Intelligence éducative | ☐ | |
| 2.15 | Stages et relations entreprises | ☐ | |
| 2.16 | Administration | ☐ | |
| 2.17 | Diplômés et insertion — **annoncé en feuille de route** | ☐ | |

> **Point d'attention 2.17** : ce module n'existe pas. Il est affiché avec un
> badge « feuille de route » et sans capture. Confirmer que Neivos souhaite le
> mentionner — l'alternative est de le retirer entièrement.

## 3. Discours commercial

| # | Élément | Point à confirmer | Validé | Correction |
|---|---|---|---|---|
| 3.1 | Offre Essentielle | Cible et contenu ; **limites annoncées : 200 étudiants, 20 enseignants, 50 classes** | ☐ | |
| 3.2 | Offre Professionnelle | **1 000 étudiants, 100 enseignants, 500 classes** | ☐ | |
| 3.3 | Offre Institutionnelle | Illimité ; modules qualité, compétences, IA, intégrations | ☐ | |
| 3.4 | « Sur devis » | Confirmer qu'aucun prix ne doit être affiché | ☐ | |
| 3.5 | Quatre composantes du coût | Implémentation, abonnement, accompagnement, développements | ☐ | |
| 3.6 | Parcours de migration | Les 6 étapes | ☐ | |
| 3.7 | Intégrations **disponibles** | Moodle, Microsoft Entra/Teams, Google, import CSV/XLSX | ☐ | |
| 3.8 | Intégrations **en feuille de route** | Comptabilité, plateformes ministérielles, paiement en ligne | ☐ | |
| 3.9 | Appels à l'action | « Demander une démonstration », « Découvrir la solution », « Se connecter » | ☐ | |

> **Point d'attention 3.1–3.3** : ces limites sont celles réellement appliquées
> par le produit. Les modifier sur le site sans les modifier dans le code
> créerait un écart entre la promesse et le comportement.

## 4. Courriels

| # | Courriel | Déclencheur | Validé | Correction |
|---|---|---|---|---|
| 4.1 | Confirmation de contact | Formulaire de contact | ☐ | |
| 4.2 | Confirmation de démonstration | Formulaire `/demo` | ☐ | |
| 4.3 | Notification interne | Reçue à contact@neivos-group.com | ☐ | |
| 4.4 | Réinitialisation de mot de passe | « Mot de passe oublié » | ☐ | |

Pour les relire sans envoyer : `npm run e2e:contact` et
`npm run e2e:password-reset` affichent les messages composés.

## 5. Visuels

Les 15 captures sont **des captures réelles du produit**, prises contre un
établissement de démonstration. Seules les données sont fictives.

| # | À vérifier | Validé | Correction |
|---|---|---|---|
| 5.1 | Les écrans montrent bien le produit tel qu'il est aujourd'hui | ☐ | |
| 5.2 | Aucune donnée réelle n'y figure (noms, courriels, montants) | ☐ | |
| 5.3 | L'interface est en anglais sur les captures — **à confirmer** | ☐ | |

> **Point d'attention 5.3** : les captures sont prises en anglais parce que le
> corps des pages du produit est traduit à l'exécution par un modèle de langue,
> et que §12 interdit de publier une traduction automatique non validée. Une
> capture est une publication. Des captures en français validé sont possibles
> une fois le catalogue français du **produit** (distinct de celui du site)
> constitué et relu.

## 6. Textes juridiques

| # | Élément | Validé | Correction |
|---|---|---|---|
| 6.1 | Mentions légales — structure | ☐ | |
| 6.2 | Politique de confidentialité — les 5 rubriques obligatoires | ☐ | |
| 6.3 | Durées de conservation annoncées (**prospects : 3 ans**, journaux : 12 mois) | ☐ | |
| 6.4 | Autorité de contrôle citée (INPDP, et RGPD pour l'UE) | ☐ | |
| 6.5 | Texte du bandeau cookies | ☐ | |
| 6.6 | Inventaire des cookies et stockages déclarés | ☐ | |

> Ces deux pages sont rédigées **en français littéral** et exclues de toute
> traduction automatique. Elles engagent l'éditeur : une relecture par un
> conseil juridique est recommandée.

## 7. Cohérence de la traduction française

| # | Terme | Choix retenu | Validé | Alternative |
|---|---|---|---|---|
| 7.1 | *student records* | Scolarité et dossiers étudiants | ☐ | |
| 7.2 | *courses* | Matières | ☐ | |
| 7.3 | *programmes* | Filières / programmes | ☐ | |
| 7.4 | *assessment* | Évaluation | ☐ | |
| 7.5 | *competency framework* | Approche par compétences | ☐ | |
| 7.6 | *timetable* | Emploi du temps | ☐ | |
| 7.7 | *attendance* | Assiduité | ☐ | |
| 7.8 | *deliberation* | Délibération | ☐ | |

---

## Comment transmettre les corrections

Trois voies, selon la nature :

1. **Correction de formulation** — indiquez le texte actuel et le texte
   souhaité dans la colonne « Correction ». La reprise est mécanique.
2. **Correction structurelle** (retirer une section, en ajouter une) — à
   signaler séparément : cela peut demander du développement.
3. **Contenu que Neivos fournit** (références, équipe, historique) — voir
   `NEIVOS-INFORMATIONS-REQUISES.md`.

Une fois toutes les cases cochées, le critère 10 est acquis et peut être porté au
procès-verbal de recette.

---

## Attestation de validation

Je soussigné·e, agissant pour Neivos Groupe, atteste avoir relu les contenus
listés dans le présent dossier et les valider pour publication, sous réserve des
corrections indiquées.

| | |
|---|---|
| Nom et fonction | |
| Date | |
| Signature | |
