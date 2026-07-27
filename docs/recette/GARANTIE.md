# Période de garantie corrective

**Livrable §17.20** · Version 1.0 · 25 juillet 2026

---

## Ce que ce document est, et n'est pas

Une période de garantie est une **obligation contractuelle qui court dans le
temps**. Elle ne peut pas être « produite » : elle commence à une date, et cette
date est fixée par la signature du procès-verbal de recette.

Ce document en définit les **modalités**, prêtes à être annexées au contrat. Le
champ qui manque — la date de départ — sera renseigné par le PV.

---

## 1. Durée et point de départ

| | |
|---|---|
| **Durée** | À convenir contractuellement (usage : 3 à 12 mois) |
| **Point de départ** | Date de signature du procès-verbal de recette (`PV-DE-RECETTE.md`) |
| **Terme** | Point de départ + durée convenue |

---

## 2. Ce que la garantie couvre

Est corrigé **sans frais** tout écart entre le comportement livré et :

- le cahier des charges du 25 juillet 2026 ;
- la documentation utilisateur et technique remise ;
- le comportement constaté et accepté lors de la recette.

Cela comprend :

| Catégorie | Exemples |
|---|---|
| Anomalie fonctionnelle | Un formulaire n'enregistre pas ; une moyenne est mal calculée |
| Régression | Une fonctionnalité acceptée cesse de fonctionner |
| Anomalie de sécurité | Une donnée accessible à un rôle qui n'y a pas droit |
| Anomalie d'affichage | Une page inutilisable sur un support annoncé comme supporté |
| Erreur de contenu technique | Un lien mort, une métadonnée absente |

---

## 3. Ce que la garantie ne couvre pas

Pour éviter le désaccord qui survient toujours au premier ticket :

| Hors garantie | Pourquoi |
|---|---|
| Évolutions et nouvelles fonctionnalités | Une demande d'évolution n'est pas une anomalie |
| Contenus fournis par Neivos | Textes, logos, références : ils relèvent de l'éditeur |
| Anomalies dues à une modification hors livraison | Modification directe du code ou de la base par un tiers |
| Défaillance d'un service tiers | Brevo, Microsoft, Moodle, hébergeur |
| Configuration modifiée après recette | Variables d'environnement, DNS, nginx modifiés côté client |
| Traduction arabe | Livrée sans contenu, par décision partagée (voir §12 de l'audit) |

---

## 4. Niveaux de gravité et délais

| Gravité | Définition | Prise en compte | Correction visée |
|---|---|---|---|
| **Bloquant** | Le site ou l'ERP est inutilisable ; perte ou exposition de données | 4 h ouvrées | 1 jour ouvré |
| **Majeur** | Une fonctionnalité essentielle est indisponible sans contournement | 1 jour ouvré | 5 jours ouvrés |
| **Mineur** | Gêne avec contournement ; défaut d'affichage | 3 jours ouvrés | Prochaine livraison |

Ces délais sont indicatifs et à confirmer contractuellement.

---

## 5. Procédure de signalement

1. **Signaler** — par le formulaire de contact, par courriel à
   contact@neivos-education.fr, ou depuis le bouton de retour dans
   l'application (qui joint automatiquement la page et une capture).
2. **Décrire** — ce qui était attendu, ce qui s'est produit, comment le
   reproduire, avec quel compte et à quelle heure.
3. **Qualifier** — la gravité est proposée par Neivos et confirmée en commun.
4. **Corriger** — la correction est livrée, vérifiée par les tests automatisés
   concernés, puis validée par Neivos.
5. **Clore** — chaque correction est journalisée avec la référence du signalement.

---

## 6. Ce qui accompagne la garantie

- **Les suites de tests automatisées** (`npm run e2e:*`) restent le filet : toute
  correction doit les laisser vertes, y compris `npm run e2e:recette`.
- **Le journal d'audit** de la plateforme conserve la trace des actions sensibles,
  ce qui permet de reconstituer un incident.
- **Le code source et la documentation** sont remis (§17.18), de sorte que la
  garantie n'est pas un mécanisme de dépendance.

---

## 7. À l'issue de la garantie

À l'échéance, les corrections relèvent d'un contrat de maintenance à convenir.
La fin de la garantie n'affecte ni la licence d'usage, ni la propriété des
données de l'établissement, ni l'accès au code source déjà remis.
