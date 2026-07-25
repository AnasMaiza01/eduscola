# Maquettes graphiques et système de design

**Livrable §17.1** · Version 1.0 · 25 juillet 2026

---

## Avertissement sur la nature de ce livrable

Le cahier des charges §17 attend des « maquettes graphiques ». Une maquette est
normalement un artefact **antérieur** à la réalisation : on la produit pour faire
valider une direction artistique avant d'écrire du code.

Ici, le site **existe et est en ligne**. Produire après coup des images statiques
d'écrans déjà réalisés donnerait un document qui serait faux dès la première
modification du site, et qui n'apporterait rien de plus que le site lui-même.

Ce livrable prend donc la forme qui a de la valeur à ce stade : **la référence du
système de design effectivement appliqué** — ce qui est utilisé, où, et pourquoi
— accompagnée des **captures réelles** de chaque écran. Un designer reprenant le
projet y trouve les règles ; un validateur y trouve ce qu'il doit approuver.

Les écrans eux-mêmes se consultent en ligne : voir `PROTOTYPE-NAVIGABLE.md`.

---

## 1. Direction artistique (§11)

Le CDC demande que le design exprime : innovation, confiance, expertise
éducative, simplicité, modernité, sérieux institutionnel — et **qu'il ne
ressemble pas à un modèle générique de plateforme e-learning**.

Les décisions qui traduisent cela :

| Intention | Traduction concrète |
|---|---|
| Sérieux institutionnel | Typographie sans-serif neutre (Inter), pas d'illustration mascotte, pas d'emoji dans l'interface |
| Confiance | Sections vides assumées plutôt que remplies de contenu factice ; chiffres vérifiables uniquement |
| Expertise éducative | Vocabulaire métier exact (délibération, rattrapage, mention, référentiel de compétences) |
| Simplicité | Une action principale par écran, visuellement dominante |
| Modernité | Palette pilotée par variables CSS, mode sombre natif, animations courtes et fonctionnelles |
| Innovation | Constructeur d'emploi du temps en glisser-déposer, intelligence éducative — présentés sans surpromesse |

---

## 2. Palette

Les couleurs ne sont pas figées : ce sont des **variables CSS** réécrites à
l'exécution, ce qui permet à chaque établissement d'appliquer sa propre identité
sans reconstruction.

| Rôle | Variable | Défaut | Usage |
|---|---|---|---|
| Marque | `--brand-600` | `#4F46E5` | Actions principales, liens, éléments actifs |
| Accent | `--accent-500` | `#06B6D4` | Dégradés, éléments secondaires |
| Surfaces | `surface-50…950` | gris neutres | Fonds, bordures, textes |
| Succès / alerte / erreur | emerald / amber / red | | États, jamais décoratifs |

**Règle** : une couleur porte une information. Un badge ambre signale un état
(« feuille de route », « à compléter »), jamais une simple envie de couleur.

---

## 3. Typographie et hiérarchie

- **Police** : Inter (chargée sans bloquer le premier affichage, avec repli sur
  les polices système).
- **H1** : un seul par page — exigence §15, vérifiée automatiquement par
  `npm run e2e:seo`.
- **H2** : titres de section. **H3** : sous-sections.
- **Corps** : 14–16 px, longueur de ligne limitée (`max-w-3xl`) pour la lisibilité.

---

## 4. Composants

| Composant | Fichier | Rôle |
|---|---|---|
| `MarketingLayout` | `components/MarketingLayout.tsx` | En-tête et pied de page publics |
| `MarketingPage` | `components/marketing/PageShell.tsx` | Ossature des pages de contenu |
| `Section`, `CardGrid`, `InfoCard`, `CheckList`, `Step` | idem | Blocs réutilisables |
| `NotYetAvailable` | idem | **Contenu absent, assumé comme tel** |
| `ClosingCta` | idem | Appel à la démonstration en fin de page (§7) |
| `AuthShell` | `components/AuthShell.tsx` | Écrans d'authentification, white-labellés |
| `Button`, `Badge`, `field` | `components/ui/` | Contrôles de base |

Le composant `NotYetAvailable` mérite une note : il matérialise une règle
éditoriale dans le système de design. Une section sans contenu réel s'affiche
comme visiblement vide et explique pourquoi, plutôt que d'être meublée.

---

## 5. Principes ergonomiques (§11)

| Principe | Application |
|---|---|
| Information essentielle en trois clics | Accueil → page de section → détail. Aucun contenu public à plus de trois clics |
| Actions prioritaires visibles | « Demander une démonstration » en bouton plein ; « Administration Neivos » n'est pas sur le site public (§6) |
| Textes lisibles et structurés | H1/H2/H3, longueur de ligne limitée, listes plutôt que paragraphes denses |
| Navigation stable | Même en-tête et même pied de page sur toutes les pages publiques |
| Responsive | Points de rupture 640/768/1024 px ; vérifié sur les 13 pages |
| Animations limitées | Apparitions au défilement de 0,5 s maximum ; aucune animation décorative en boucle |
| Contraste | Texte principal sur fond clair ou sombre selon le thème ; états jamais signalés par la seule couleur (icône + texte) |

---

## 6. Captures des écrans réalisés

Quinze captures **du produit réel**, prises automatiquement par
`scripts/capture-screenshots.mjs` contre un établissement de démonstration :
`apps/web/public/screenshots/`.

Elles sont régénérables (`node scripts/capture-screenshots.mjs`) et donc toujours
à jour — contrairement à des exports d'un outil de maquettage.

Les écrans publics se consultent en ligne, ce qui est plus fidèle qu'une image.

---

## 7. Cohérence graphique (§11)

| Élément | État |
|---|---|
| Logo et palette | Une source unique, variables CSS, déclinable par établissement |
| Typographies et icônes | Inter + lucide-react sur tout le produit |
| Illustrations et captures ERP | 15 captures réelles ; aucune illustration décorative |
| Boutons et formulaires | Classes partagées (`btn-primary`, `field`) |
| Pages publiques et écrans de connexion | Même système ; les écrans de connexion héritent en plus de l'identité de l'établissement |
