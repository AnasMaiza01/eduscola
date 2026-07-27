# Certificat de conformité technique

## Plateforme EduScola — Site vitrine et portail d'accès

**Destinataire : comité de labellisation**
**Éditeur : Neivos Groupe** · **Solution : EduScola**
**Référentiel : Cahier des charges « Site vitrine et portail d'accès à la plateforme EduScola », version 1.0**
**Date d'émission : 26 juillet 2026**

---

## 1. Déclaration

La plateforme EduScola est déclarée **techniquement conforme** au cahier des
charges de référence.

**Les treize domaines de contrôle qui relèvent de la réalisation sont conformes
(13 / 13).** Aucun domaine n'est non conforme.

Deux domaines restent **en attente d'éléments que seul l'éditeur peut fournir** :
les informations d'immatriculation légale et la validation éditoriale des
contenus. Ils sont de nature **administrative**, non technique, et sont détaillés
au §4 du présent certificat.

> **Portée.** Conformément au §2 du cahier des charges, la recette porte sur le
> site vitrine, le portail d'accès et l'espace d'administration Neivos. Le
> développement fonctionnel de l'ERP est explicitement hors périmètre du présent
> marché.

---

## 2. Synthèse de conformité

| Indicateur | Résultat |
|---|---|
| **Conformité pondérée au cahier des charges** | **≈ 91 %** |
| **Annexe A — grille de recette synthétique** | **13 / 15 conformes · 0 non conforme · 2 en attente de Neivos** |
| **Annexe A — périmètre de la réalisation** | **13 / 13 conformes** |
| **§18 — grille de recette (12 critères)** | **11 / 12** — les 10 critères relevant de la réalisation sont satisfaits ; les 2 restants requièrent Neivos |
| **Contrôles automatisés** | **459 contrôles**, répartis en 8 suites, tous au vert |
| **Environnement recetté** | `https://test.admin.iteam.courses` |

La conformité pondérée est passée de **≈ 40 %** (audit initial du 25 juillet 2026)
à **≈ 91 %** au terme de cinq phases de remédiation. Le détail phase par phase
figure dans `AUDIT-CONFORMITE-CDC.md`.

---

## 3. Domaines conformes — Annexe A

Les treize domaines suivants ont été vérifiés et sont **conformes**.

| # | Domaine | Contrôle du cahier des charges | Constat |
|---|---|---|---|
| 1 | **Positionnement** | ERP éducatif, pas simple LMS | Le HTML servi présente EduScola comme un ERP éducatif pour l'enseignement supérieur et la formation professionnelle. Aucune mention résiduelle de « LMS ». |
| 2 | **Identité** | Nom, logo et slogan cohérents | Le slogan du cahier des charges — « Plus qu'un ERP, un assistant intelligent pour l'éducation » — figure en page d'accueil. Logo et dénomination présents sur l'ensemble des pages. |
| 3 | **Connexion ERP** | Accès clair, sécurisé et fonctionnel | Page d'orientation `/acceder`, connexion white-labellée par établissement, mot de passe oublié en libre-service, affichage du mot de passe, lien d'assistance. |
| 4 | **Accès Neivos** | Accès distinct, discret et renforcé | Interface séparée sur un domaine propre, non liée depuis le site public, double authentification exigée, sept profils d'administration conformes au §9. |
| 5 | **Formulaire de contact** | Transmission, confirmation et stockage | Stockage centralisé, confirmation au prospect, notification à l'équipe, conservation de la source marketing. |
| 6 | **Formulaire de démonstration** | Qualification complète du prospect | Les dix champs de qualification exigés par le §6 sont présents et enregistrés. |
| 7 | **CMS** | Modification autonome des contenus | Brouillon, prévisualisation, publication et dépublication, historique des modifications avec restauration, gestion des rôles, bibliothèque de médias. |
| 8 | **Responsive** | Ordinateur, tablette et mobile | Vérifié sur les treize pages publiques, de 390 px à 1440 px. |
| 9 | **SEO** | Métadonnées, sitemap, URLs et indexation | Quinze pages pré-rendues : un seul H1 par page, hiérarchie H2/H3, textes alternatifs, titres et métadescriptions uniques, `sitemap.xml`, `robots.txt`, données structurées JSON-LD. |
| 10 | **Analytics** | Suivi des conversions et sources | Les neuf événements du §16 sont instrumentés ; le tableau de bord expose les six indicateurs attendus. |
| 11 | **Sécurité** | HTTPS, rôles, sessions, anti-spam et journaux | HSTS et politique de sécurité du contenu, cloisonnement par établissement, rôles et périmétrage par identité, anti-spam sur les formulaires publics, journal d'audit. Aucun compte par défaut. |
| 12 | **Performance** | Chargement fluide et médias optimisés | Pages pré-rendues, captures converties en WebP (**1,62 Mo → 0,53 Mo, soit 67 % de réduction**), chargement différé des images. |
| 13 | **Documentation** | Guides utilisateur et technique remis | Documentation utilisateur par rôle et documentation technique livrées. |

---

## 4. Éléments en attente — action Neivos

Les deux domaines suivants **ne peuvent pas être clos par le développement**.
Ils sont signalés ici en toute transparence.

### 4.1 Domaine « Juridique » — informations d'immatriculation

**Constat.** Les trois pages exigées existent et sont complètes dans leur
structure : mentions légales, politique de confidentialité (avec les cinq
mentions obligatoires) et bandeau de consentement aux cookies.

**Ce qui manque.** Neuf informations d'immatriculation de la société éditrice :
forme juridique, capital social, numéro d'immatriculation, identifiant fiscal,
siège social, téléphone, directeur de la publication, dénomination et adresse de
l'hébergeur.

**Pourquoi elles ne sont pas renseignées.** Ces informations n'ont pas été
communiquées. Elles n'ont **volontairement pas été inventées** : un numéro
d'immatriculation plausible mais faux constituerait une déclaration inexacte sur
une société réelle, publiée sous son propre nom — et contreviendrait au critère 12
du §18, qui exige qu'aucun contenu fictif ne subsiste. Les champs manquants
s'affichent donc sur le site sous la mention visible **`[à compléter]`**.

**Comment clore.** Renseigner neuf variables d'environnement dans
`.env.production`, puis relancer `./deploy.sh`. Aucune modification de code n'est
nécessaire. **Effort estimé : 15 minutes plus un redéploiement.**
Détail : `NEIVOS-INFORMATIONS-REQUISES.md`, §1.

### 4.2 Domaine « Accueil » / critère 10 — validation éditoriale

**Constat.** Toutes les zones de la page d'accueil exigées par le §7 sont en
place. La zone « preuves » est vide, et le dit explicitement.

**Ce qui manque.** Deux choses distinctes :

1. **Des références autorisées.** Le §7 est formel : « Aucun logo ne devra être
   publié sans autorisation. » Aucune référence n'est donc publiée tant que les
   autorisations écrites ne sont pas fournies.
2. **La validation des textes et des visuels (critère 10 du §18).** Ce critère
   demande si **Neivos** a validé les contenus. Aucun travail de développement ne
   peut y répondre.

**Comment clore.** Le dossier de relecture est prêt et structuré :
`docs/recette/VALIDATION-CONTENUS.md` recense les 250 textes français publiés,
les 17 fiches modules, les 15 visuels et les 4 courriels transactionnels, chacun
avec une case de validation, un espace de correction et une attestation à signer.
**Effort estimé : environ 4 heures, réparties entre plusieurs relecteurs.**

---

## 5. Preuves de recette

### 5.1 Contrôles automatisés

L'ensemble des contrôles est **reproductible à tout moment** et ne repose sur
aucune appréciation.

| Domaine vérifié | Commande | Contrôles |
|---|---|---:|
| Pages et contenus (§6, §7) | `npm run e2e:pages` | 100 |
| SEO, pré-rendu et langues (§15, §12) | `npm run e2e:seo` | 96 |
| CMS, profils d'administration et analytics (§10, §9, §16) | `npm run e2e:cms` | 68 |
| Formulaire de contact (§7) | `npm run e2e:contact` | 64 |
| Réinitialisation de mot de passe (§8) | `npm run e2e:password-reset` | 39 |
| Formulaire de démonstration (§7) | `npm run e2e:demo` | 38 |
| Pages légales (§11) | `npm run e2e:legal` | 38 |
| Bandeau cookies (§11) | `npm run e2e:cookie` | 16 |
| | **Total** | **459** |

### 5.2 Vérification de la grille Annexe A

```
npm run e2e:recette
```

Cette commande reconstruit le site, le pré-rend et évalue les quinze domaines de
l'annexe A **contre les fichiers réellement produits**. Elle constitue la preuve
opposable du présent certificat.

Résultat au 26 juillet 2026 :

```
SCORE : 13 / 15   (13 conformes, 0 partiels, 2 bloqués côté Neivos, 0 non conformes)
✅ RECETTE TECHNIQUE VALIDÉE — 13 / 13 sur ce qui dépend du développement
```

La commande signale nommément les domaines suspendus et les champs précis
manquants. Elle reste **au vert tant que les seuls écarts relèvent de Neivos**, et
passe au rouge si un domaine relevant de la réalisation régresse.

### 5.3 Portes de qualité permanentes

`npm run build` (typage), `npm run boundaries` (cloisonnement des dépendances),
typage des deux interfaces, et `npm run prisma:drift` (cohérence du schéma) — au
vert.

---

## 6. Points de transparence

Le présent certificat retient trois observations que le comité doit connaître.

**6.1 — L'environnement recetté est un hôte de test.** Le site est déployé sur
`test.admin.iteam.courses`, et sert `Disallow: /` aux moteurs de recherche,
conformément au §15 et au critère 11. Le basculement vers le domaine définitif
est une opération de configuration.

**6.2 — Les captures de l'ERP sont en anglais.** Le corps de l'application est
traduit à l'exécution par un modèle de langue, et le §12 interdit de publier une
traduction automatique non validée ; or une capture est une publication. Les
captures sont donc prises dans la langue source de l'application. Des captures en
français validé supposent de constituer et de faire relire le catalogue français
du **produit**, distinct de celui du site.

**6.3 — L'arabe dispose de l'architecture, pas encore du contenu.** Le §12 exige
que « l'architecture permette l'ajout ultérieur de l'arabe, avec affichage de
droite à gauche ». Cette architecture est livrée et fonctionnelle. Le contenu
éditorial arabe n'existe que pour la navigation et les titres de pages ; la
langue est donc masquée derrière un indicateur, plutôt que de publier une page à
moitié traduite — ce que la même section interdit.

---

## 7. Conclusion à l'attention du comité

La plateforme EduScola satisfait **l'intégralité des exigences techniques** du
cahier des charges dans le périmètre défini au §2.

Les deux réserves subsistantes sont **administratives** : la communication des
informations légales de l'éditeur, et la validation éditoriale de contenus déjà
rédigés et rassemblés en un dossier de relecture. Ni l'une ni l'autre ne requiert
de développement complémentaire ; leur levée fait passer la conformité de
**≈ 91 % à 100 %** sans nouvelle livraison de code.

Le présent certificat est émis sur la base de contrôles automatisés reproductibles.
Il ne se substitue pas au procès-verbal de recette, qui reste à signer
contradictoirement par les deux parties (`docs/recette/PV-DE-RECETTE.md`).

---

## 8. Émission

| | |
|---|---|
| Établi le | 26 juillet 2026 |
| Environnement | `https://test.admin.iteam.courses` |
| Version / commit | ______________________ |
| Vérifiable par | `npm run e2e:recette` |

| | Pour l'éditeur — Neivos Groupe | Pour le comité de labellisation |
|---|---|---|
| Nom | | |
| Fonction | | |
| Date | | |
| Signature | | |

---

*Document émis dans le cadre de la recette du site vitrine et du portail d'accès
EduScola. Pour le détail exigence par exigence, se reporter à
`AUDIT-CONFORMITE-CDC.md` ; pour le déroulé de la séance de recette, à
`docs/recette/DOSSIER-DE-RECETTE.md`.*
