# Procès-verbal de recette — Site vitrine et portail EduScola

**Livrable §17.19** · Document préparé le 25 juillet 2026 · **NON SIGNÉ**

---

> **Statut.** Ce document est **pré-rempli avec les preuves**, prêt pour la
> séance de recette. Il ne devient un procès-verbal qu'une fois **daté et signé
> par les deux parties**. Aucune signature ne peut être portée à l'avance : un PV
> atteste d'une vérification contradictoire qui doit avoir lieu.
>
> Les cases « Constaté » se cochent **pendant la séance**.

---

## 1. Identification

| | |
|---|---|
| **Projet** | Site vitrine et portail d'accès à la plateforme EduScola |
| **Cahier des charges** | Version 1.0, Neivos Groupe |
| **Maître d'ouvrage** | Neivos Groupe |
| **Date de la recette** | ☐ ______________________ |
| **Lieu / modalité** | ☐ ______________________ |
| **Environnement recetté** | `https://test.admin.iteam.courses` (hôte de **test**) |
| **Version / commit** | ______________________ |

---

## 2. Périmètre

Conformément au §2 du cahier des charges, la recette porte sur **le site vitrine,
le portail d'accès et l'espace d'administration Neivos**. Le développement
fonctionnel de l'ERP est hors périmètre du présent marché.

---

## 3. Grille de recette §18 — les douze critères

| # | Critère | Vérification | Constaté |
|---|---|---|:--:|
| 1 | EduScola présenté comme un ERP éducatif, non comme un simple LMS | Code source de `/` : titre et description | ☐ |
| 2 | Neivos clairement identifié comme éditeur et gestionnaire | `/a-propos`, `/mentions-legales` | ☐ |
| 3 | Espaces public / ERP / administration distincts | Trois origines distinctes | ☐ |
| 4 | Les accès fonctionnent correctement | Parcours C du guide de recette | ☐ |
| 5 | Les formulaires transmettent, confirment et enregistrent | Parcours B | ☐ |
| 6 | L'administration Neivos est sécurisée | MFA exigée ; `/admin` anonyme → 401 | ☐ |
| 7 | Le site fonctionne sur mobile, tablette et ordinateur | Redimensionnement | ☐ |
| 8 | Les pages principales sont administrables | Parcours D, étapes 23–26 | ☐ |
| 9 | Le référencement et l'analytics sont configurés | Code source d'une page ; tableau de bord | ☐ |
| 10 | Les textes et visuels ont été validés par Neivos | Attestation de `VALIDATION-CONTENUS.md` | ☐ |
| 11 | Aucun environnement de test n'est indexé | `/robots.txt` → `Disallow: /` | ☐ |
| 12 | Aucun ancien nom de produit ni contenu fictif ne subsiste | Parcours A, étapes 7–8 | ☐ |

**Résultat : ______ / 12**

---

## 4. Annexe A — grille synthétique

Reproductible à tout moment par **`npm run e2e:recette`**, qui évalue les quinze
domaines contre les fichiers réellement construits.

| Domaine | Contrôle | État au 25/07/2026 | Constaté |
|---|---|---|:--:|
| Identité | Nom, logo et slogan cohérents | Conforme | ☐ |
| Positionnement | ERP éducatif, pas simple LMS | Conforme | ☐ |
| Accueil | Hero, bénéfices, modules, preuves et CTA | **Bloqué — références non fournies** | ☐ |
| Connexion ERP | Accès clair, sécurisé et fonctionnel | Conforme | ☐ |
| Accès Neivos | Accès distinct, discret et renforcé | Conforme | ☐ |
| Formulaire contact | Transmission, confirmation et stockage | Conforme | ☐ |
| Formulaire démo | Qualification complète du prospect | Conforme | ☐ |
| CMS | Modification autonome des contenus | Conforme | ☐ |
| Responsive | Ordinateur, tablette et mobile | Conforme | ☐ |
| SEO | Métadonnées, sitemap, URLs et indexation | Conforme | ☐ |
| Analytics | Suivi des conversions et sources | Conforme | ☐ |
| Sécurité | HTTPS, rôles, sessions, anti-spam et journaux | Conforme | ☐ |
| Performance | Chargement fluide et médias optimisés | Conforme | ☐ |
| Juridique | Mentions, confidentialité et cookies | **Bloqué — immatriculation non fournie** | ☐ |
| Documentation | Guides utilisateur et technique remis | Conforme | ☐ |

**Score au 25/07/2026 : 13 / 15**, dont **2 domaines suspendus à des éléments que
seul Neivos peut fournir**. Aucun domaine n'est non conforme du fait de la
réalisation.

---

## 5. Livrables §17

| # | Livrable | État | Référence |
|---|---|---|---|
| 1 | Maquettes graphiques | Livré (système de design + captures réelles) | `docs/recette/MAQUETTES-DESIGN-SYSTEM.md` |
| 2 | Prototype navigable | Livré (site réel en ligne) | `docs/recette/PROTOTYPE-NAVIGABLE.md` |
| 3 | Site vitrine responsive | Livré | En ligne |
| 4 | Interface d'administration des contenus | Livré | `admin.<domaine>` → Site Content |
| 5 | Page de connexion EduScola | Livré | `{code}.<domaine>/login` |
| 6 | Accès sécurisé à l'administration Neivos | Livré | `admin.<domaine>`, MFA |
| 7 | Formulaires fonctionnels | Livré | `/contact`, `/demo` |
| 8 | Pages partenaires et références | Livré — **sans références publiées** | `/partenaires` |
| 9 | Page offres et modèle économique | Livré | `/offres` |
| 10 | Espace ressources | Livré | `/ressources` |
| 11 | Intégration analytics | Livré | Site Analytics |
| 12 | Optimisation SEO | Livré | Pré-rendu, données structurées, sitemap |
| 13 | Configuration de sécurité | Livré | HSTS, CSP, MFA, anti-spam, audit |
| 14 | Documentation utilisateur | Livré | `docs/recette/DOCUMENTATION-UTILISATEUR.md` |
| 15 | Documentation technique | Livré | `DEPLOYMENT.md`, `SECURITY.md`, `CLAUDE.md` |
| 16 | Formation de l'équipe Neivos | **Programme prêt — session à tenir** | `docs/recette/FORMATION.md` |
| 17 | Sauvegarde complète du site | Livré | `scripts/backup.sh` |
| 18 | Codes sources et éléments graphiques | Livré | Dépôt Git |
| 19 | Procès-verbal de recette | **Le présent document, à signer** | — |
| 20 | Période de garantie corrective | **Modalités prêtes — départ à la signature** | `docs/recette/GARANTIE.md` |

---

## 6. Réserves

Réserves émises pendant la séance. Une réserve **bloquante** empêche la
réception ; une réserve **mineure** est levée pendant la garantie.

| # | Description | Gravité | Délai convenu | Levée le |
|---|---|---|---|---|
| 1 | | ☐ bloquante ☐ mineure | | |
| 2 | | ☐ bloquante ☐ mineure | | |
| 3 | | ☐ bloquante ☐ mineure | | |

---

## 7. Éléments restant à la charge de Neivos

Constatés au 25 juillet 2026, détaillés dans `NEIVOS-INFORMATIONS-REQUISES.md`.
Ils ne relèvent pas de la réalisation et ne constituent pas des réserves.

| # | Élément | Effet | Pris en charge par | Échéance |
|---|---|---|---|---|
| 1 | Informations d'immatriculation (9 champs) | Domaine « Juridique » | Neivos | |
| 2 | Domaine de production et DNS | URLs canoniques | Neivos | |
| 3 | Références et autorisations de logos | Domaine « Accueil » | Neivos | |
| 4 | Équipe fondatrice et historique | Page « À propos » | Neivos | |
| 5 | Validation des contenus (critère 10) | Critère 10 | Neivos | |
| 6 | Traduction arabe | §12 (architecture livrée) | Neivos / traducteur | |

---

## 8. Décision

☐ **Réception sans réserve**
☐ **Réception avec réserves mineures** — la garantie court à compter de ce jour
☐ **Réception prononcée sous condition** des éléments du §7 ci-dessus
☐ **Réception refusée** — motifs :

_______________________________________________________________________

**Date de départ de la période de garantie : ______________________**

---

## 9. Signatures

| | Pour Neivos Groupe | Pour le prestataire |
|---|---|---|
| Nom | | |
| Fonction | | |
| Date | | |
| Signature | | |
