# Informations requises de Neivos pour clôturer la recette

**Destinataire : Neivos Groupe** · **Objet : les éléments que seul Neivos peut fournir**
**Date : 26 juillet 2026**

---

## Pourquoi ce document

La plateforme est conforme au cahier des charges **à environ 91 %** (voir
`AUDIT-CONFORMITE-CDC.md`), et **13 / 13** sur les domaines de l'annexe A qui
relèvent de la réalisation. Ce qui reste ne relève plus du développement : il
s'agit d'informations, d'autorisations et de validations que **seul Neivos peut
fournir**.

Ces éléments n'ont volontairement pas été inventés. Un numéro d'immatriculation
plausible mais faux, un logo d'établissement publié sans autorisation ou un
témoignage rédigé par nos soins seraient exactement le défaut que le critère 12
de la grille de recette rejette («aucun contenu fictif ne subsiste») — et, dans
le cas des mentions légales, une déclaration inexacte sur une société réelle,
publiée sous son propre nom.

Chaque rubrique ci-dessous indique **où l'information apparaît sur le site** et
**ce qu'elle débloque dans la grille de recette**.

---

## 1. Mentions légales — obligatoire (§11)

Sans ces informations, `/mentions-legales` et `/a-propos` affichent la mention
visible **`[à compléter]`**, et le domaine « Juridique » de l'annexe A reste non
conforme.

**Comment les fournir :** ce sont des variables d'environnement de build. Il
suffit de les renseigner dans `.env.production` puis de relancer `./deploy.sh`.
Aucune modification de code n'est nécessaire.

| # | Information | Variable | Exemple de format |
|---|---|---|---|
| 1 | Forme juridique | `VITE_LEGAL_LEGAL_FORM` | SARL, SUARL, SA… |
| 2 | Capital social | `VITE_LEGAL_CAPITAL` | `50 000 TND` |
| 3 | Numéro d'immatriculation (RNE / registre du commerce) | `VITE_LEGAL_REGISTRATION` | `RNE B01234562026` |
| 4 | Identifiant fiscal / TVA | `VITE_LEGAL_VAT` | `1234567/A/M/000` |
| 5 | Siège social (adresse complète) | `VITE_LEGAL_ADDRESS` | `12 rue …, 1002 Tunis, Tunisie` |
| 6 | Téléphone publié | `VITE_LEGAL_PHONE` | `+216 71 000 000` |
| 7 | Directeur de la publication (personne nommée) | `VITE_LEGAL_PUBLICATION_DIRECTOR` | `Prénom Nom` |
| 8 | Hébergeur — dénomination | `VITE_LEGAL_HOST_NAME` | |
| 9 | Hébergeur — adresse | `VITE_LEGAL_HOST_ADDRESS` | |
| 10 | Hébergeur — téléphone *(facultatif)* | `VITE_LEGAL_HOST_PHONE` | |
| 11 | Hébergeur — site web *(facultatif)* | `VITE_LEGAL_HOST_WEBSITE` | |

> **Note sur l'hébergeur.** Le site est actuellement servi depuis un VPS. La
> dénomination et l'adresse à publier sont celles du **fournisseur d'hébergement
> avec lequel Neivos a un contrat**, information que nous n'avons pas et qui ne
> doit pas être devinée à partir de l'adresse IP du serveur.

**Vérification :** `npm run e2e:recette` signale précisément les champs encore
manquants.

---

## 2. Domaine de production (§2, §15)

Le site est actuellement déployé sur `test.admin.iteam.courses`, un nom de test.
Le cahier des charges §2 mentionne `www.eduscola.com` à titre indicatif.

**Nécessaire :**
- le nom de domaine définitif ;
- la confirmation que le DNS (apex + `*.<domaine>` pour les sous-domaines des
  établissements + `admin.<domaine>`) pointe vers le serveur.

**Ce que cela débloque :** les URL canoniques, le `sitemap.xml`, les liens
`hreflang` et le `connect-src` de la politique de sécurité utilisent tous ce
domaine. Ils sont aujourd'hui corrects pour l'hôte de test.

---

## 3. Références et partenaires — autorisations écrites (§7)

La page `/partenaires` ne publie **aucune** référence aujourd'hui, et le dit
explicitement. Le cahier des charges est formel : «Aucun logo ne devra être
publié sans autorisation.»

**Nécessaire, pour chaque référence :**

| Élément | Détail |
|---|---|
| Dénomination exacte | telle qu'autorisée par l'établissement |
| Type d'établissement | université, institut, centre de formation… |
| Nature de la collaboration | client, pilote, partenaire académique/technologique… |
| Logo *(facultatif)* | **avec autorisation écrite d'utilisation de la marque** |
| Témoignage *(facultatif)* | texte **validé par l'établissement**, avec le nom et la fonction du signataire |

**Ce que cela débloque :** le domaine « Accueil » de l'annexe A (zone
« preuves ») et la page Partenaires.

---

## 4. Équipe fondatrice et historique (§7)

La page `/a-propos` comporte deux sections volontairement vides.

**Nécessaire :**
- présentation de Neivos : dates clés, jalons ;
- équipe fondatrice : noms, fonctions, expertises, **et l'accord des personnes
  concernées pour figurer sur un site public**.

---

## 5. Validation des textes et des visuels — critère 10

C'est le seul critère de la grille §18 qu'aucun travail de développement ne peut
satisfaire : il demande si **Neivos** a validé les contenus.

Le dossier de relecture est prêt : voir **`docs/recette/VALIDATION-CONTENUS.md`**.
Il liste chaque texte publié et chaque visuel, avec une case de validation et un
espace pour les corrections. La procédure est décrite dans ce document.

---

## 6. Contenu arabe (§12)

L'architecture arabe est en place et fonctionne : catalogue de traduction,
affichage de droite à gauche, métadonnées SEO par langue. **Le contenu**
n'existe que pour la navigation et les titres de pages.

**Nécessaire :** la traduction du contenu éditorial par un locuteur natif, à
saisir dans `apps/web/src/i18n/marketing-ar.ts` (le format est un simple
dictionnaire : texte source → texte arabe). L'arabe s'affichera automatiquement
dès que la couverture dépassera le seuil ; aucune modification de code n'est
requise.

---

## 7. Actes contractuels (§17)

Trois livrables §17 sont des actes, pas des documents à produire :

| Livrable | État | Ce qui manque |
|---|---|---|
| 16. Formation de l'équipe Neivos | Support et programme prêts (`docs/recette/FORMATION.md`) | La **session** elle-même, à planifier |
| 19. Procès-verbal de recette | Document pré-rempli avec les preuves (`docs/recette/PV-DE-RECETTE.md`) | Les **signatures** des deux parties |
| 20. Période de garantie corrective | Modalités rédigées (`docs/recette/GARANTIE.md`) | La **date de départ**, fixée par le PV |

---

## Récapitulatif — ce qui reste, et par qui

| # | Élément | Qui | Effort |
|---|---|---|---|
| 1 | 9 informations légales | Neivos | 15 min + un redéploiement |
| 2 | Domaine de production | Neivos | DNS |
| 3 | Références autorisées | Neivos | selon les accords |
| 4 | Équipe et historique | Neivos | rédaction |
| 5 | Validation des contenus | Neivos | relecture (voir le dossier) |
| 6 | Contenu arabe | Traducteur | traduction |
| 7 | Formation, PV, garantie | Les deux parties | planification et signature |

Aucun de ces points ne demande du développement. Dès qu'ils sont fournis, la
conformité passe de **≈ 91 %** à **100 %** sans nouvelle livraison de code —
à l'exception du contenu arabe, qui est une saisie de traduction.
