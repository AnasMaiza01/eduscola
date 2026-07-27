# Dossier de recette — Site vitrine et portail EduScola

**Neivos Groupe** · 25 juillet 2026

Point d'entrée unique du dossier. Chaque affirmation renvoie soit à une commande
reproductible, soit à un document.

---

## 1. Où en est-on

| | |
|---|---|
| Conformité au cahier des charges | **≈ 91 %** (pondérée — voir `AUDIT-CONFORMITE-CDC.md` §1.3) |
| **Certificat de conformité** | **`docs/recette/CERTIFICAT-DE-CONFORMITE.md`** |
| Grille §18 (12 critères) | **11 / 12** — les 10 critères relevant de la réalisation sont satisfaits |
| Annexe A (15 domaines) | **13 / 15** — 13 conformes, **0 non conforme**, **13 / 13** sur le périmètre de la réalisation |
| Sur ce qui dépend du développement | **13 / 13** |

Les deux domaines restants ne sont pas des défauts de réalisation : ils attendent
des informations et des autorisations que seul Neivos peut fournir.
`NEIVOS-INFORMATIONS-REQUISES.md` les liste, avec l'effort associé.

---

## 2. Vérifier soi-même, en une commande

```bash
npm run e2e:recette
```

Construit le site, le pré-rend, évalue les quinze domaines de l'annexe A contre
les fichiers réellement produits, et affiche le score. C'est la même commande qui
produit les chiffres ci-dessus — il n'y a pas de version « à la main ».

Les suites détaillées :

| Domaine vérifié | Commande | Contrôles |
|---|---|---|
| Pages et contenus §6/§7 | `npm run e2e:pages` | 100 |
| SEO, pré-rendu, langues §15/§12 | `npm run e2e:seo` | 96 |
| CMS, profils §9, analytics §16 | `npm run e2e:cms` | 68 |
| Formulaire de contact §7 | `npm run e2e:contact` | 64 |
| Formulaire de démonstration §7 | `npm run e2e:demo` | 38 |
| Pages légales §11 | `npm run e2e:legal` | 38 |
| Réinitialisation de mot de passe §8 | `npm run e2e:password-reset` | 39 |
| Bandeau cookies §11 | `npm run e2e:cookie` | 16 |
| **Grille annexe A** | **`npm run e2e:recette`** | **15 domaines** |

---

## 3. Le dossier

| Document | Objet |
|---|---|
| **`docs/recette/CERTIFICAT-DE-CONFORMITE.md`** | **Certificat de conformité technique, destiné au comité de labellisation** |
| **`docs/recette/NOTE-DE-REMISE.md`** | **Note de remise : ce qui est livré, ce qui reste, prochaines étapes** |
| `AUDIT-CONFORMITE-CDC.md` | Audit complet, section par section, avec l'historique des cinq phases |
| **`NEIVOS-INFORMATIONS-REQUISES.md`** | **Ce que Neivos doit fournir, et ce que cela débloque** |
| `docs/recette/PV-DE-RECETTE.md` | Procès-verbal pré-rempli, à signer en séance |
| `docs/recette/VALIDATION-CONTENUS.md` | Dossier de relecture pour le critère 10 |
| `docs/recette/PROTOTYPE-NAVIGABLE.md` | Parcours de recette guidé, 45 minutes |
| `docs/recette/DOCUMENTATION-UTILISATEUR.md` | Guide utilisateur, par rôle |
| `docs/recette/MAQUETTES-DESIGN-SYSTEM.md` | Système de design appliqué |
| `docs/recette/FORMATION.md` | Programme et supports de formation |
| `docs/recette/GARANTIE.md` | Modalités de la garantie corrective |
| `DEPLOYMENT.md`, `SECURITY.md`, `CLAUDE.md` | Documentation technique |

---

## 4. Ce qui a changé, en bref

Le point de départ était un audit à **≈ 40 %**, avec cinq constats bloquants.
Tous sont clos :

| Constat initial | État |
|---|---|
| Le site se présentait comme un « Learning Management System » | Positionnement ERP dans le HTML servi |
| Le formulaire de contact renvoyait **HTTP 400 en production** — chaque demande était perdue | Pipeline de prospects en control-plane, double courriel, attribution de la source |
| Un compte **`admin`/`admin`** était actif en production | Supprimé ; le seed refuse de s'exécuter en production |
| Aucun CMS, aucun analytics | CMS complet (§10) et analytics première-partie (§16) |
| Contenus fictifs : 3 témoignages inventés, tarifs non fondés, un module inexistant | Supprimés ; ce qui n'existe pas est affiché comme tel |

Et, au-delà des constats : les huit pages manquantes, la réinitialisation de mot
de passe, le pré-rendu (l'accueil est passé de **0 `<h1>`** à un document
complet), les données structurées, les sept profils d'administration, le français
validé, et 459 contrôles automatisés qui empêchent la régression.

---

## 5. Deux points sur lesquels une décision est attendue

**Le module « Diplômés et insertion » est annoncé sans exister.** Il apparaît avec
un badge « feuille de route » et sans capture. Le conserver mesure l'intérêt ; le
retirer supprime toute ambiguïté. À trancher — voir `VALIDATION-CONTENUS.md` §2.17.

**Les captures d'écran sont en anglais.** Le corps du produit est traduit à
l'exécution par un modèle de langue, et §12 interdit de publier une traduction
automatique non validée — or une capture est une publication. Des captures en
français supposent de constituer et de faire relire le catalogue français du
**produit**, distinct de celui du site. Voir `VALIDATION-CONTENUS.md` §5.3.

---

## 6. Déroulé proposé de la séance

| Durée | Séquence | Support |
|---|---|---|
| 10 min | Périmètre et état des lieux | Le présent document |
| 45 min | Parcours de recette guidé | `PROTOTYPE-NAVIGABLE.md` |
| 10 min | Exécution de `npm run e2e:recette` en séance | — |
| 15 min | Les deux domaines suspendus et leur plan de résorption | `NEIVOS-INFORMATIONS-REQUISES.md` |
| 15 min | Réserves, décision, signature | `PV-DE-RECETTE.md` |

Total : environ **1 h 35**.

La validation des contenus (critère 10) se fait **avant** la séance, hors
réunion : environ 4 heures réparties entre plusieurs personnes.
