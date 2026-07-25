# Formation de l'équipe Neivos — programme et supports

**Livrable §17.16** · Version 1.0 · 25 juillet 2026

---

## Statut de ce livrable

Le programme et les supports sont **prêts**. La **session elle-même reste à
tenir** : c'est un acte, pas un document, et il demande une date, une salle et
les personnes concernées.

Ce livrable sera complet lorsque la session aura eu lieu et que la feuille de
présence en fin de document aura été signée.

---

## 1. Public et durée

| Session | Public | Durée | Prérequis |
|---|---|---|---|
| **A. Éditorial** | Gestionnaire de contenu, marketing | 1 h 30 | Un compte avec le profil `content` |
| **B. Commercial** | Équipe commerciale | 1 h | Un compte avec le profil `commercial` |
| **C. Administration plateforme** | Technique et fonctionnel | 2 h | Un compte super administrateur, MFA activée |
| **D. Direction** | Direction | 45 min | Un compte avec le profil `direction` |

Les quatre sessions sont indépendantes. Une personne peut suivre plusieurs.

---

## 2. Session A — Administration éditoriale (1 h 30)

**Objectif** : modifier le site public sans intervention technique.

| # | Sujet | Durée | Exercice |
|---|---|---|---|
| 1 | Les principes : brouillon, publication, historique | 10 min | — |
| 2 | Modifier un bloc de contenu existant | 20 min | Changer un titre de section et le publier |
| 3 | Créer un contenu dans une nouvelle langue | 15 min | Créer la version anglaise d'une page |
| 4 | Métadonnées SEO par page | 10 min | Rédiger un titre et une méta-description |
| 5 | Bibliothèque de médias | 15 min | Téléverser une image **avec son texte alternatif** |
| 6 | Historique et restauration | 10 min | Restaurer une version antérieure |
| 7 | Ce qui n'est **pas** modifiable ici, et pourquoi | 10 min | — |

**Points à retenir**

- Un contenu créé est un **brouillon** : il n'est pas en ligne tant qu'il n'est
  pas publié.
- Enregistrer une page publiée **ne la dépublie pas**. Dépublier est un acte
  distinct.
- Le texte alternatif d'une image est **obligatoire** : c'est une exigence SEO et
  d'accessibilité, et c'est au moment du téléversement que l'on sait ce que
  l'image montre.
- Restaurer crée une **nouvelle version**. L'historique n'est jamais réécrit.
- Chaque action est journalisée avec son auteur.

---

## 3. Session B — Suivi commercial (1 h)

**Objectif** : exploiter les demandes entrantes et comprendre leur origine.

| # | Sujet | Durée |
|---|---|---|
| 1 | Le parcours d'un prospect, du clic au dossier | 10 min |
| 2 | Consulter et qualifier les demandes | 15 min |
| 3 | Lire le tableau de bord analytique | 20 min |
| 4 | Attribution : d'où vient une demande | 15 min |

**Points à retenir**

- Une demande de démonstration porte **dix réponses de qualification** :
  elles servent à préparer la séance, pas à remplir un formulaire.
- La notification a le prospect en **Répondre à** : répondre au courriel écrit
  directement au prospect.
- Les campagnes sont classées par **conversions**, pas par trafic. Une campagne
  qui envoie mille visiteurs qui repartent n'est pas performante.
- Les chiffres comptent les visiteurs **ayant accepté les cookies**. Ce n'est pas
  la totalité du trafic, et c'est l'engagement pris dans la politique de
  confidentialité.

---

## 4. Session C — Administration de la plateforme (2 h)

**Objectif** : exploiter la plateforme au quotidien.

| # | Sujet | Durée |
|---|---|---|
| 1 | Architecture : cloisonnement par établissement | 15 min |
| 2 | Les sept profils d'administration | 15 min |
| 3 | Gérer les établissements | 25 min |
| 4 | Gérer les comptes ; réinitialiser un mot de passe | 20 min |
| 5 | Suspendre / rétablir un établissement ou un compte | 15 min |
| 6 | Santé du système et journal d'audit | 15 min |
| 7 | Triage des retours utilisateurs | 15 min |

**Points à retenir**

- Le drapeau super administrateur se pose **en ligne de commande**
  (`npm run bootstrap:super-admin`), jamais à l'inscription.
- Suspendre un **établissement** en bloque les membres mais **jamais** un
  propriétaire de plateforme — sinon personne ne pourrait lever la suspension.
- Réinitialiser un mot de passe **tue les sessions en cours** immédiatement.
- Un changement de profil prend effet **à la requête suivante**, pas à la
  prochaine connexion.

---

## 5. Session D — Direction (45 min)

| # | Sujet | Durée |
|---|---|---|
| 1 | Les six indicateurs et ce qu'ils mesurent | 20 min |
| 2 | Ce que la plateforme **ne** mesure pas | 10 min |
| 3 | Indicateurs d'exploitation | 15 min |

**Point à retenir** : les chiffres sont ceux des visiteurs consentants. Une
baisse peut être une baisse de consentement, pas de trafic — c'est le premier
réflexe d'interprétation à acquérir.

---

## 6. Supports remis

| Support | Emplacement |
|---|---|
| Documentation utilisateur | `docs/recette/DOCUMENTATION-UTILISATEUR.md` |
| Parcours de recette guidé | `docs/recette/PROTOTYPE-NAVIGABLE.md` |
| Système de design | `docs/recette/MAQUETTES-DESIGN-SYSTEM.md` |
| Documentation technique | `DEPLOYMENT.md`, `SECURITY.md`, `CLAUDE.md` |
| Informations à fournir | `NEIVOS-INFORMATIONS-REQUISES.md` |
| Dossier de validation des contenus | `docs/recette/VALIDATION-CONTENUS.md` |

---

## 7. Feuille de présence

À compléter et signer **le jour de la session**. Tant que cette section est
vide, le livrable §17.16 n'est pas acquis.

| Session | Date | Formateur | Participants | Signature |
|---|---|---|---|---|
| A. Éditorial | | | | |
| B. Commercial | | | | |
| C. Administration | | | | |
| D. Direction | | | | |

**Observations et questions restées ouvertes :**

_______________________________________________________________________

_______________________________________________________________________
