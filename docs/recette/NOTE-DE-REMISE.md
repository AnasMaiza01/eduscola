# Note de remise — Site vitrine et portail EduScola

**De :** l'équipe de réalisation
**À :** la direction de Neivos Groupe et au comité de labellisation
**Objet :** remise du site vitrine et du portail d'accès EduScola — état final
**Date :** 26 juillet 2026

---

## En une phrase

Le site vitrine, le portail d'accès et l'espace d'administration Neivos sont
**techniquement conformes** au cahier des charges ; il reste deux éléments
administratifs, que seul Neivos peut fournir, pour atteindre 100 %.

---

## 1. Ce qui est livré

Le périmètre du §2 du cahier des charges — site vitrine, portail d'accès,
espace d'administration Neivos — est réalisé et en ligne.

| Grille de contrôle | Résultat |
|---|---|
| Annexe A — 15 domaines | **13 conformes · 0 non conforme · 2 en attente de Neivos** |
| Annexe A — périmètre de la réalisation | **13 / 13** |
| §18 — 12 critères de recette | **11 / 12** |
| Conformité pondérée au cahier des charges | **≈ 91 %** (contre ≈ 40 % à l'audit initial) |
| Contrôles automatisés | **459**, tous au vert |

**Le détail des livraisons :**

- **Les dix pages du §6** : accueil, solution, modules, intelligence éducative /
  qualité / compétences, migration, partenaires, offres, ressources, à propos,
  contact — chacune avec le contenu que le §7 impose.
- **Les deux formulaires** : contact et demande de démonstration (dix champs de
  qualification), avec confirmation au prospect, notification à l'équipe,
  conservation de la source marketing et protection anti-spam.
- **Le portail d'accès** : page d'orientation, connexion aux couleurs de chaque
  établissement, mot de passe oublié en libre-service, lien d'assistance.
- **L'espace Neivos** : interface séparée, double authentification, et les sept
  profils d'administration décrits au §9.
- **Le CMS** : modification des contenus sans intervention technique — brouillon,
  prévisualisation, publication, historique avec restauration, bibliothèque de
  médias.
- **L'analytics** : les neuf événements du §16 et les six indicateurs du tableau
  de bord, en première partie, sans cookie ni adresse IP conservée.
- **Le référencement** : quinze pages pré-rendues, données structurées, sitemap,
  robots.txt. La page d'accueil est passée de **zéro titre H1** à un document
  complet lisible par un moteur qui n'exécute pas JavaScript.
- **Le français par défaut**, depuis un catalogue rédigé et non une traduction
  automatique — ce que le §12 interdit de publier sans validation.

**Corrections notables en cours de route.** Le formulaire de contact renvoyait
une erreur HTTP 400 en production : **toute demande envoyée depuis le site était
perdue**. Un compte `admin` / `admin` était actif en production. Trois
témoignages inventés, des tarifs non fondés et un module inexistant étaient
publiés. Ces points sont clos et vérifiés.

---

## 2. Ce qui reste — et qui doit agir

Deux éléments, **administratifs et non techniques**.

### 2.1 Informations légales d'immatriculation — *Neivos, 15 minutes*

Neuf informations manquent aux mentions légales : forme juridique, capital
social, numéro d'immatriculation, identifiant fiscal, siège social, téléphone,
directeur de la publication, dénomination et adresse de l'hébergeur.

Elles **n'ont volontairement pas été inventées** : un numéro d'immatriculation
plausible mais faux serait une déclaration inexacte sur une société réelle,
publiée sous son propre nom. Les champs concernés affichent donc `[à compléter]`.

> **Pour clore :** renseigner les neuf variables listées dans
> `NEIVOS-INFORMATIONS-REQUISES.md` §1, puis relancer `./deploy.sh`.
> Aucune modification de code.

### 2.2 Validation des contenus — *Neivos, environ 4 heures*

Le critère 10 du §18 demande si **Neivos** a validé les textes et les visuels.
Aucun travail de développement ne peut y répondre.

Le dossier de relecture est prêt : **`docs/recette/VALIDATION-CONTENUS.md`**
recense les 250 textes français publiés, les 17 fiches modules, les 15 visuels et
les 4 courriels, chacun avec une case de validation, un espace de correction et
une attestation à signer.

Le même dossier couvre les **références et logos de partenaires**, qui ne peuvent
être publiés sans autorisation écrite (§7) — c'est pourquoi la page Partenaires
est aujourd'hui vide et le dit explicitement.

---

## 3. Prochaines étapes

| # | Étape | Qui | Durée |
|---|---|---|---|
| 1 | Fournir les 9 informations légales et redéployer | Neivos | 15 min |
| 2 | Relire et signer le dossier de validation des contenus | Neivos | ~4 h |
| 3 | Fournir les autorisations de références *(facultatif)* | Neivos | selon accords |
| 4 | Rejouer `npm run e2e:recette` — la grille doit afficher **15 / 15** | Technique | 5 min |
| 5 | Tenir la séance de recette (parcours guidé de 45 min) | Les deux parties | 1 h 35 |
| 6 | Signer le procès-verbal de recette | Les deux parties | — |
| 7 | Soumettre le dossier au comité de labellisation | Neivos | — |

Les étapes 1 et 2 sont **indépendantes** et peuvent être menées en parallèle.

---

## 4. Le dossier de soumission

| Document | Objet |
|---|---|
| **`docs/recette/CERTIFICAT-DE-CONFORMITE.md`** | **Certificat de conformité technique, pour le comité** |
| `docs/recette/DOSSIER-DE-RECETTE.md` | Point d'entrée : état, preuves, déroulé de séance |
| `docs/recette/PV-DE-RECETTE.md` | Procès-verbal pré-rempli, à signer |
| `docs/recette/VALIDATION-CONTENUS.md` | Dossier de relecture (critère 10) |
| `NEIVOS-INFORMATIONS-REQUISES.md` | Les éléments attendus de Neivos |
| `AUDIT-CONFORMITE-CDC.md` | Audit détaillé, exigence par exigence |
| `docs/recette/PROTOTYPE-NAVIGABLE.md` | Parcours de recette guidé |
| `docs/recette/DOCUMENTATION-UTILISATEUR.md` | Guide utilisateur par rôle |
| `docs/recette/MAQUETTES-DESIGN-SYSTEM.md` | Système de design appliqué |
| `docs/recette/FORMATION.md` | Programme et supports de formation |
| `docs/recette/GARANTIE.md` | Modalités de la garantie corrective |

---

## 5. Ce que le comité doit savoir

Trois points de transparence, énoncés plutôt que passés sous silence.

1. **L'environnement recetté est un hôte de test** (`test.admin.iteam.courses`),
   qui sert `Disallow: /` aux moteurs conformément au §15. Le passage au domaine
   définitif est une opération de configuration.
2. **Les captures de l'ERP sont en anglais** : le corps de l'application est
   traduit à l'exécution par un modèle de langue, et le §12 interdit de publier
   une traduction automatique non validée — or une capture est une publication.
3. **L'arabe dispose de l'architecture, pas du contenu.** Le §12 exige que
   l'architecture *permette* l'ajout de l'arabe avec affichage de droite à
   gauche : c'est livré et fonctionnel. La langue reste masquée tant que le
   contenu n'est pas rédigé et relu, plutôt que de publier une page à moitié
   traduite.

---

## 6. Vérification indépendante

Toutes les affirmations de cette note sont reproductibles :

```bash
npm run e2e:recette   # grille annexe A, quinze domaines, contre les fichiers produits
npm run e2e:pages     # 100 contrôles — contenus des pages §6 / §7
npm run e2e:seo       #  96 contrôles — SEO, pré-rendu, langues
npm run e2e:cms       #  68 contrôles — CMS, profils §9, analytics §16
```

`npm run e2e:recette` reste **au vert tant que les seuls écarts relèvent de
Neivos**, et passe au rouge si un domaine relevant de la réalisation régresse.
Elle nomme les champs précis encore manquants.
