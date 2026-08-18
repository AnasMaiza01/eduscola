# Audit de conformité — Site vitrine EduScola

**Référentiel** : `Cahier_des_charges_Site_vitrine_EduScola_Neivos.docx` (v1.0, Neivos Groupe)
**Objet audité** : `~/eduscola2` — code source + application déployée sur `https://test.admin.iteam.courses`
**Date** : 17 août 2026
**Méthode** : extraction intégrale du DOCX (786 paragraphes) → inventaire des exigences → vérification croisée du code **et** du HTML réellement servi en production (curl + rendu Chromium headless). Aucune exigence n'est déclarée conforme sur la seule existence d'une route, d'un composant ou d'un endpoint.

---

## Score global

| | Nombre | Pondération |
|---|---:|---:|
| ✅ Conforme | 146 | 146,0 |
| 🟡 Partiellement conforme | 44 | 22,0 |
| ⚠️ Différent de la spécification | 2 | 1,0 |
| ❌ Manquant | 30 | 0,0 |
| ❓ Non vérifiable | 4 | exclu |
| **Total évalué** | **222** | **169,0** |

## **Conformité globale : 76,1 %**

Calcul : `(146×1 + 44×0,5 + 2×0,5) ÷ (226 − 4 non vérifiables) = 169 ÷ 222`.
226 exigences discrètes ont été extraites du cahier des charges ; 4 ne sont pas vérifiables depuis le dépôt (sauvegardes, validation éditoriale Neivos).

### Conformité par section

| § | Domaine | Exig. | ✅ | 🟡 | ❌ | Score |
|---|---|---:|---:|---:|---:|---:|
| 1 | Objet | 5 | 4 | 0 | 1 | 80 % |
| 2 | Architecture / adressage | 7 | 3 | 1 (+2 ⚠️) | 0 | 64 % |
| 4 | Règles IA & ISO 21001 | 5 | 5 | 0 | 0 | **100 %** |
| 6 | Arborescence et navigation | 16 | 11 | 3 | 2 | 78 % |
| 7 | Accueil (9 zones) | 9 | 5 | 3 | 1 | 72 % |
| 7 | Page Solution | 6 | 5 | 1 | 0 | 92 % |
| 7 | Page Modules | 7 | 5 | 2 | 0 | 86 % |
| 7 | Page Intelligence/Qualité | 4 | 4 | 0 | 0 | **100 %** |
| 7 | Page Migration | 3 | 3 | 0 | 0 | **100 %** |
| 7 | Page Partenaires | 2 | 1 | 0 | 1 | 50 % |
| 7 | Page Offres | 3 | 2 | 1 | 0 | 83 % |
| 7 | Page Ressources | 3 | 0 | 2 | 1 | 33 % |
| 7 | Page À propos | 7 | 3 | 2 | 2 | 57 % |
| 7 | Formulaire contact | 9 | 7 | 0 | 2 | 78 % |
| 7 | Formulaire démonstration | 10 | 10 | 0 | 0 | **100 %** |
| 7 | Traitement après envoi | 5 | 5 | 0 | 0 | **100 %** |
| 8 | Portail d'accès ERP | 12 | 9 | 2 | 1 | 83 % |
| 9 | Espace administration Neivos | 18 | 7 | 9 | 2 | 64 % |
| 10 | Administration éditoriale (CMS) | 14 | 4 | 1 | 9 | 32 % |
| 11 | Identité visuelle et UX | 10 | 9 | 1 | 0 | 95 % |
| 12 | Langues | 6 | 3 | 2 | 1 | 67 % |
| 13 | Exigences techniques | 10 | 7 | 2 | 0 | 89 % |
| 14 | Sécurité et données personnelles | 15 | 7 | 3 | 4 | 61 % |
| 15 | Référencement naturel | 13 | 8 | 3 | 2 | 73 % |
| 16 | Analytics et conversions | 15 | 12 | 3 | 0 | 90 % |
| 18 | Critères de recette | 12 | 7 | 3 | 1 | 70 % |

---

## Synthèse dirigeante

Le site est **substantiellement construit** : les 10 pages du menu existent et répondent en 200, les 17 modules sont documentés, les deux formulaires fonctionnent de bout en bout (stockage, confirmation, notification, UTM, statut), l'anti-spam est sérieux, le prérendu rend le contenu indexable sans JavaScript, et l'honnêteté éditoriale exigée par le §7 et le §18 est respectée de façon exemplaire — aucun logo non autorisé, aucun témoignage inventé, aucune intégration présentée comme opérationnelle avant validation, et le disclaimer IA du §7 est présent mot pour mot.

Trois défauts empêchent néanmoins la recette, et chacun est **structurel, pas cosmétique** :

1. **Le CMS ne pilote aucun contenu.** Le back-office éditorial est complet et fonctionne (brouillon, publication, historique, médias) — mais **aucune des 18 pages publiques ne lit une seule valeur du CMS**. Vérifié : 0 appel à `/public/cms` dans `apps/web`, 0 document publié en base. Le §10 tout entier (« Neivos devra pouvoir modifier sans intervention technique ») est inopérant, et le critère de recette §18 « Les pages principales sont administrables » échoue.

2. **Le référencement est neutralisé en production.** Chaque page prérendue déclare `<link rel="canonical" href="http://localhost:4170/...">`. Vérifié en direct sur HTTPS. Un moteur qui suit cette directive n'indexe rien. S'y ajoutent une double balise `<meta name="description">` dont la générique l'emporte sur les 10 pages, et des titres SEO en anglais sur un site `lang="fr"`.

3. **L'accès « Administration Neivos » n'existe pas.** Exigé au §6 (accès permanent discret) et au §8 (second choix de la page intermédiaire). Vérifié : 0 occurrence de « Administration Neivos », « admin.eduscola » ou d'une URL de back-office dans tout `apps/web`. Le parcours n° 3 du §3 (« Collaborateur Neivos autorisé → accéder à l'espace d'administration ») est impraticable depuis le site.

Un quatrième point mérite attention parce qu'il touche la promesse éditoriale : **le site « français » est majoritairement en anglais**. Le catalogue FR couvre la navigation et les CTA, mais pas les corps de texte : `/modules` compte 196 marqueurs anglais contre 16 français dans le build livré.

---

# Détail des non-conformités

Chaque entrée : exigence exacte du DOCX → implémentation actuelle → écart → fichiers/routes → sévérité → correctif.

---

## 🔴 BLOQUANT

### B1 — Le CMS n'administre aucun contenu du site

**Exigence (§10)** : « Neivos devra pouvoir modifier **sans intervention technique** : les textes et les images ; les pages et les blocs de contenu ; les modules ; les partenaires et les témoignages ; les offres ; les articles et les vidéos ; les coordonnées et appels à l'action ; les métadonnées SEO. » — Repris au §18 : « Les pages principales sont administrables. »

**Implémentation actuelle** : back-office CMS complet et opérationnel (`apps/admin/src/pages/CmsPage.tsx`) ; API publique `GET /public/cms/:kind` en ligne (vérifiée : HTTP 200) ; tables `cms_documents` / `cms_revisions` / `cms_media` créées.

**Écart** : le site public ne consomme jamais le CMS.
- `grep -rn 'public/cms' apps/web/src` → **0**
- `grep -rniE 'useCms|cmsValue|apiGetCms' apps/web/src` → **0**
- `SELECT count(*) FROM control_plane.cms_documents` en production → **0 ligne**

Les 8 types de contenus sont codés en dur : modules dans `src/marketing/modules.ts:44-387`, offres dans `OffersPage.tsx:25-77`, coordonnées dans `ContactSection.tsx:10-12`, SEO dans 18 littéraux `<Seo>`. Un éditeur peut créer, publier, versionner et restaurer des documents que **personne ne verra jamais**.

**Fichiers / routes** : `apps/web/src/pages/public/*.tsx` (9), `src/marketing/modules.ts`, `src/legal-entity.ts`, `apps/gateway/src/cms/public-cms.controller.ts`, `apps/admin/src/pages/CmsPage.tsx`

**Sévérité : BLOQUANTE** — annule le §10 (14 exigences) et fait échouer un critère de recette §18.

**Correctif** : créer `apps/web/src/cms.tsx` exposant `useCmsValue(kind, slug, key, fallback)` — un `fetch` de `/public/cms/:kind/:slug` avec repli sur le littéral existant (le contrat prévoit déjà ce repli : `contracts/src/cms.ts:30-33`). Câbler d'abord les blocs à forte rotation : hero d'accueil, offres, coordonnées, métadonnées SEO. Puis amorcer les documents CMS depuis les constantes actuelles pour que la bascule soit invisible.

---

### B2 — `canonical`, `hreflang` et JSON-LD pointent vers `http://localhost:4170`

**Exigence (§15)** : « Chaque page publique devra comporter : une URL lisible ; […] des contenus indexables ; […] des données structurées lorsque cela est pertinent. »

**Implémentation actuelle** : `Seo.tsx:24-27` construit les URL absolues depuis `window.location.origin` ; le prérendu (`scripts/prerender.mjs:58,171`) sert le site sur `localhost:4170` et fige donc cette origine dans le HTML livré.

**Écart** — vérifié en direct sur `https://test.admin.iteam.courses/solution` :
```html
<link rel="canonical" href="http://localhost:4170/solution">
<link rel="alternate" hreflang="fr" href="http://localhost:4170/solution?lang=fr">
<link rel="alternate" hreflang="en" href="http://localhost:4170/solution?lang=en">
"item":"http://localhost:4170/modules"     <!-- BreadcrumbList JSON-LD -->
```
Présent sur les **15 pages prérendues**. Un moteur respectant `rel=canonical` renvoie chaque page vers une adresse injoignable : le site entier devient inindexable, quels que soient les autres efforts SEO.

**Fichiers** : `apps/web/src/components/Seo.tsx:24-27`, `src/components/StructuredData.tsx:29-32`, `scripts/prerender.mjs:58,135-151,171`

**Sévérité : BLOQUANTE**

**Correctif** : introduire `VITE_SITE_ORIGIN` (valeur de production `https://www.eduscola.com`), l'utiliser dans `absoluteUrl()` / `siteOrigin()` avec repli sur `window.location.origin` uniquement côté client. **Et** ajouter au `validate()` de `prerender.mjs` un contrôle qui échoue le build si un `canonical` contient `localhost` — ce défaut a franchi le déploiement précisément parce que rien ne le vérifiait.

---

### B3 — Aucun accès « Administration Neivos »

**Exigence (§6)** : « Accès discret "Administration Neivos". » + **(§8)** : la page intermédiaire doit distinguer deux choix — « Accéder à mon établissement » et « **Accès Neivos** » — + **(§3)** parcours n° 3 : « Collaborateur Neivos autorisé → Accéder à l'espace d'administration ».

**Implémentation actuelle** : `/acceder` (`AccessPage.tsx`) propose **uniquement** le parcours établissement — champ code établissement + 3 cartes Étudiants / Enseignants et parents / Personnel administratif (le « Personnel » désigne le back-office de l'**école**, pas Neivos). Rendu Chromium confirmé : occurrences de « Administration Neivos » = **0**.

**Écart** : vérifié sur tout `apps/web/src` — `Administration Neivos` 0, `Accès Neivos` 0, `admin.eduscola` 0, `VITE_ADMIN_URL` 0, `backoffice` 0. Le back-office existe (`admin.test.admin.iteam.courses`, opérationnel) mais n'est atteignable que par URL connue d'avance.

Effet de bord : la règle §6 « le bouton de démonstration doit être plus visible que l'accès à l'administration Neivos » n'est satisfaite que **vacuement**.

**Fichiers / routes** : `apps/web/src/pages/public/AccessPage.tsx:71-113`, `src/components/marketing/SiteHeader.tsx`, `src/components/MarketingLayout.tsx`

**Sévérité : BLOQUANTE** (exigence explicite, deux fois)

**Correctif** : ajouter sur `/acceder` un second bloc « Accès Neivos » — visuellement secondaire (lien texte discret en pied de page de la carte, conformément à « accès de travail réservé, pas un message commercial ») — pointant vers `VITE_ADMIN_URL`. Ajouter le même lien discret dans le pied de page du site.

---

## 🟠 MAJEUR

### M1 — Métadescription dupliquée, générique sur les 10 pages

**Exigence (§15)** : « une métadescription » par page.
**Écart** : chaque page prérendue porte **deux** balises `<meta name="description">` — celle, statique et générique, de `apps/web/index.html` en **premier** dans l'ordre du document, puis celle de Helmet. Vérifié : les 10 pages du menu renvoient toutes la même chaîne « EduScola est un ERP éducatif SaaS destiné aux établissements… ».
**Fichiers** : `apps/web/index.html`, `src/components/Seo.tsx:36`
**Sévérité : MAJEURE** · **Correctif** : supprimer la balise statique d'`index.html` (Helmet fournit toujours la sienne), ou la marquer `data-rh` pour que Helmet la remplace.

### M2 — Titres SEO en anglais sur un site `lang="fr"`

**Exigence (§12)** : « Chaque langue devra disposer de contenus **et de métadonnées SEO propres**. » + (§15) « un titre SEO unique ».
**Écart** : 12 des 14 pages prérendues affichent `<html lang="fr">` avec un `<h1>` français et un `<title>` anglais — `The EduScola solution — eduscola`, `Offers and commercial model`, `Migration and integration`, `Partners and references`, `About Neivos`, `Resources`. Cause : le traducteur ne parcourt que `<main>` (`MarketingLocaleProvider.tsx:102`), jamais le `<head>`. Accessoirement le suffixe de marque est en minuscules (« — eduscola »), contraire au §18 « Nom EduScola […] cohérent ».
**Fichiers** : `src/components/Seo.tsx`, `src/pages/public/*.tsx` (props `title`/`description`), `src/i18n/MarketingLocaleProvider.tsx`
**Sévérité : MAJEURE** · **Correctif** : passer les `title`/`description` par le catalogue FR (les rédiger en français dans `marketing-fr.ts` et les résoudre au moment du rendu `<Seo>`), et corriger la casse de la marque.

### M3 — Le site « français » est majoritairement anglais

**Exigence (§12)** : « La première version devra être disponible **au minimum en français**. » + « Aucune traduction automatique brute ne devra être publiée sans validation. »
**Implémentation** : défaut FR correct (`DEFAULT_LOCALE = 'fr'`), catalogue **validé à la main** (bon point : aucune traduction machine publiée, conformément à la règle).
**Écart** : le catalogue couvre la navigation et les CTA, pas les corps de texte. Mesure sur le build livré (marqueurs anglais / français) : `/modules` 196/16 · `/offres` 80/32 · `/solution` 59/33 · `/migration` 56/17 · `/intelligence` 55/18 · `/a-propos` 55/19 · `/partenaires` 45/16. La page `/modules` s'ouvre en français par « 16 modules in production, covering the academic… ». Le garde-fou de couverture existe mais est **du code mort** : `isPublishable()` (`marketing-locale.ts:107`) n'est jamais appelé.
**Sévérité : MAJEURE** (le §12 est l'exigence linguistique de base) · **Correctif** : compléter `marketing-fr.ts` pour les corps de texte des 7 pages de contenu, puis activer `isPublishable()` afin qu'une langue sous le seuil ne soit pas proposée.

### M4 — `/ressources` ne peut afficher aucun contenu

**Exigence (§7)** : page Ressources avec articles, guides, études de cas, vidéos, contenus ISO 21001 / compétences / transformation numérique.
**Écart** : la page appelle `apiGetBlogPosts()` → `GET /blog/posts`, qui exige un tenant. Sur le domaine apex, `X-Tenant-Code` n'est jamais envoyé (`api.ts:322-325`) et `PUBLIC_TENANT_CODE` n'est défini dans aucun `.env`. L'appel renvoie 400 ; la page affiche en permanence « The resource library is being built ». C'est **exactement** le défaut apex/tenant qui avait motivé la table `leads` — corrigé pour les leads seulement.
**Fichiers** : `src/pages/public/ResourcesPage.tsx:76-80`, `apps/gateway/src/blog/blog.controller.ts:63`, `apps/gateway/src/public/public-tenant.ts:15-22`
**Sévérité : MAJEURE** · **Correctif** : définir `PUBLIC_TENANT_CODE` en production, ou (préférable, cohérent avec les leads) déplacer les ressources éditoriales vers le CMS control-plane plutôt que le plugin blog par tenant.

### M5 — Formulaire de contact : `Pays` et `Objet` absents

**Exigence (§7)** : 9 champs — Nom et prénom, Organisation, Fonction, Adresse électronique, Téléphone, **Pays**, **Objet**, Message, Consentement.
**Écart** : 7 des 9 présents. `Pays` manque alors que le backend le supporte déjà (`CreateLeadSchema.country`, et l'e-mail commercial imprime « Pays : — »). `Objet` manque **et n'existe pas au contrat** (`lead.ts:118-158`).
**Fichiers** : `src/components/ContactSection.tsx:145-193`, `packages/contracts/src/lead.ts`
**Sévérité : MAJEURE** · **Correctif** : ajouter le sélecteur `Pays` (câbler sur le champ existant) et un champ `subject` (contrat + colonne + affichage back-office).

### M6 — §14 : 4 des 5 mentions obligatoires absentes des formulaires

**Exigence (§14)** : « Les formulaires devront indiquer : la finalité de la collecte ; les données collectées ; les destinataires ; la durée de conservation ; la procédure d'exercice des droits. »
**Écart** : le seul texte présent sur les deux formulaires est la case de consentement — « I agree that my details may be used to answer my request, as described in the privacy policy ». Cela couvre partiellement la **finalité** ; les 4 autres mentions sont absentes du formulaire. Elles sont correctement rédigées, mais **dans `/confidentialite`**, soit un clic plus loin. Aggravant : cette phrase de consentement n'est pas dans le catalogue FR — elle s'affiche **en anglais** sur le site français.
**Fichiers** : `src/components/ContactSection.tsx:206-224`, `src/pages/public/DemoPage.tsx:323`
**Sévérité : MAJEURE** (exigence RGPD/INPDP explicite) · **Correctif** : bloc « Vos données » repliable sous chaque formulaire, reprenant les 5 mentions en une phrase chacune + lien vers la politique ; ajouter les chaînes au catalogue FR.

### M7 — Zone 6 de l'accueil (Intelligence éducative) absente

**Exigence (§7, Zone 6)** : section d'accueil « Intelligence éducative » avec 5 items — analyse des performances, détection des risques, recommandations pédagogiques, suivi de la qualité, approche par compétences.
**Écart** : aucune section. Le sujet n'apparaît que comme **une carte parmi quinze** (`LandingPage.tsx:574-578`, une phrase). Aucun lien depuis le corps de l'accueil vers `/intelligence-qualite-competences` — seulement depuis le pied de page. C'est pourtant le différenciateur n° 1 du §4.
**Fichiers** : `src/pages/LandingPage.tsx:78-96`
**Sévérité : MAJEURE** · **Correctif** : insérer une section dédiée entre `Audiences` et `MigrationTeaser`, avec les 5 items et un lien vers la page Intelligence.

### M8 — Aucune journalisation des connexions administrateur

**Exigence (§9)** : « Journalisation des connexions. »
**Écart** : absente. `super_admin_audit` trace 24+ actions sensibles mais **aucune connexion** ; pas de `last_login`, pas d'historique. Seuls les échecs partent sur stdout (`auth.controller.ts:343`) ; le chemin de succès `issueSession` (`:194-208`) n'écrit rien.
**Sévérité : MAJEURE** (exigence de sécurité explicite) · **Correctif** : écrire une entrée `super_admin_audit` (action `login`) à chaque session super-admin émise, avec IP et user-agent.

### M9 — Prévisualisation CMS : lien mort

**Exigence (§10)** : le CMS doit proposer « prévisualisation ».
**Écart** : `CmsPage.tsx:295` construit `/preview?kind=…&slug=…` en **relatif**, donc sur l'origine du back-office. Aucune route `/preview` n'existe ni dans `apps/admin` (`App.tsx:33-45`, catch-all → `/dashboard`) ni dans `apps/web`, et le site public ne lit aucun paramètre `preview`. Le commentaire du code décrit un comportement jamais implémenté.
**Sévérité : MAJEURE** · **Correctif** : route `/preview` côté `apps/web` lisant le brouillon via un jeton court, et URL absolue vers `VITE_SITE_ORIGIN`.

---

## 🟡 MOYEN

| # | Exigence (DOCX) | Écart constaté | Fichiers | Correctif |
|---|---|---|---|---|
| N1 | §6 « Lien vers l'assistance » (accès permanent) | Absent de l'en-tête et des deux pieds de page. N'existe que sur `/login` (`LoginPage.tsx:181-187`). | `SiteHeader.tsx`, `MarketingLayout.tsx`, `LandingPage.tsx:1160-1227` | Ajouter « Assistance » au pied de page |
| N2 | §6 « gestion des cookies » (accès permanent) | Aucun lien permanent : la bannière disparaît après le 1er choix (`CookieBanner.tsx:39`) ; le seul retour est un bouton enfoui dans `/confidentialite` | `CookieBanner.tsx`, `MarketingLayout.tsx` | Lien « Gestion des cookies » au pied de page appelant `resetCookieConsent()` |
| N3 | §7 Zone 9 — bouton « **Planifier une démonstration** » | Le CTA final est « Request a Demo » pointant sur l'ancre `#contact`, pas sur `/demo` ; le bouton principal est « Start Your Institution » → `/register`. Les deux libellés sont absents du catalogue FR → affichés **en anglais** | `LandingPage.tsx:1079-1110` | Renommer, pointer vers `/demo`, ajouter au catalogue FR |
| N4 | §7 Modules — 17 modules nommés | 17 entrées, mais **« Scolarité »** et **« Gestion des enseignants »** n'ont pas d'entrée dédiée (fondues dans `student-records`) ; `attendance` et `exams` sont des ajouts hors liste | `src/marketing/modules.ts:44-387` | Scinder `student-records`, ou renommer pour couvrir les 17 intitulés |
| N5 | §7 Modules — « un visuel ou une capture d'écran » | 15/17 en ont une. **`educational-intelligence` n'en a pas alors qu'il est marqué `live`** → affiche « Screenshot to come » sur le module différenciateur | `modules.ts:325`, `ModulesMarketingPage.tsx:143` | Capturer l'écran via `scripts/capture-screenshots.mjs` |
| N6 | §7 Solution — « Un **schéma fonctionnel** devra illustrer les relations » | Ce n'est pas un schéma : `<div>`s disposés autour d'une boîte centrale, **aucun `<svg>`, aucune ligne, aucune flèche**, aucune relation dessinée. Les commentaires du code affirment le contraire (`SolutionPage.tsx:22-24`) | `SolutionPage.tsx:155-192` | Dessiner un vrai SVG avec connecteurs entre les 7 acteurs et le noyau |
| N7 | §7 Offres — CTA « Demander une proposition » ou « Planifier une démonstration » | 2 offres sur 3 conformes ; l'offre **Essentielle** porte « Start your institution » → `/register` | `OffersPage.tsx:44` | Aligner le libellé et la cible |
| N8 | §7 À propos — « Équipe fondatrice et expertises » | Absente (`NotYetAvailable`) — en attente de contenu Neivos | `AboutPage.tsx:76-84` | **Contenu à fournir par Neivos** (annexe B) |
| N9 | §7 À propos — « historique » | Absent (`NotYetAvailable`) | `AboutPage.tsx:69-74` | **Contenu à fournir par Neivos** |
| N10 | §7 À propos — « Coordonnées légales » | Les 9 champs légaux affichent `[à compléter]` : aucune variable `VITE_LEGAL_*` n'est définie | `src/legal-entity.ts:107-117` | **Configuration** : renseigner les `VITE_LEGAL_*` puis rebuild |
| N11 | §7 Partenaires — références | `REFERENCES = []` : zéro référence publiée. Le **mécanisme** est conforme 5/5 (logo, nom, type, collaboration, témoignage) et la règle d'autorisation est respectée | `PartnersPage.tsx:42` | **Contenu + autorisations écrites à fournir par Neivos** |
| N12 | §7 Ressources — classement par thème/langue/format/**date** | 4 contrôles présents, mais « date » est un **tri** (récent/ancien), pas un filtre ; pas de modèle de contenu propre aux guides/études de cas/vidéos (tout est un article de blog tagué) | `ResourcesPage.tsx:27-47,109-126` | Filtre par période + type de contenu dédié |
| N13 | §9 — « déploiements » | Aucune page, aucun endpoint | `apps/admin/src/pages/` | Écran de déploiements ou retrait négocié du périmètre |
| N14 | §9 — « abonnements et **modules activés** » | Seul le palier (tier) est modifiable ; aucun réglage par module (0 occurrence d'`entitlement` dans `apps/admin`) | `apps/admin/src/pages/TenantsPage.tsx:122` | UI de gestion des entitlements |
| N15 | §9 — « demandes de support et incidents » | Triage des feedbacks uniquement ; aucune entité ticket/incident | `apps/admin/src/pages/FeedbackPage.tsx` | Modèle d'incident, ou périmètre à clarifier |
| N16 | §9 — 7 profils d'administration | Les 7 sont **définis** (`contracts/src/cms.ts:205-213`) mais **inopérants** : seuls 2 des 7 jeux de capacités sont appliqués (`@AdminCapability` n'existe que sur `cms` et `analytics`), et **aucune UI n'attribue un profil** (`setAdminProfile` n'a aucune route gateway). Un profil `support` peut donc suspendre un établissement | `admin-capability.guard.ts`, `admin-users.controller.ts` | Poser `@AdminCapability` sur les 6 contrôleurs restants + écran d'attribution |
| N17 | §9 — « Limitation des tentatives » | Le rate-limit `/admin` est derrière `RATE_LIMIT !== 'true'`, **désactivé par défaut**, contrairement aux garde-fous publics toujours actifs | `rate-limit.middleware.ts:55,96-100` | Rendre le bucket admin inconditionnel |
| N18 | §9 — double authentification | Implémentée (TOTP) mais **`ADMIN_REQUIRE_MFA` désactivé par défaut** ; activé dans `.env.production` (non confirmé sur le process live, qui charge une config externe) | `super-admin.guard.ts:46` | Confirmer l'activation en production |
| N19 | §15 — sitemap XML | Statique : `lastmod` figés au 2026-07-25, `<loc>` en `www.eduscola.com` alors que le site est servi ailleurs ; aucun générateur | `apps/web/public/sitemap.xml` | Générer dans `deploy.sh` depuis la table des routes |
| N20 | §16 — « Téléchargement d'une ressource » / « Lecture d'une vidéo » | Événements correctement implémentés mais **sans surface de déclenchement** : aucun fichier téléchargeable, aucun `<video>` sur le site | `analytics.ts:195-206` | Se résout avec M4 (contenus de ressources) |
| N21 | §16 — « Consultation des pages modules » | Suivi au niveau page uniquement (`path === '/modules'`) ; les 17 modules partageant une page, la consultation par module n'est pas distinguée | `AnalyticsRouteTracker.tsx:23` | Événement à l'ouverture d'une carte module |
| N22 | §2 — adressage `www` / `app` / `admin` / `support` | Servi sur `test.admin.iteam.courses` ; back-office sur `admin.test.admin.iteam.courses` ; pas de `app.`, pas de `support.` | infrastructure | Décision Neivos (annexe B) puis DNS/vhosts |
| N23 | §12 — arabe + RTL | Mécanisme complet (`dir="rtl"`, catalogue, détection) mais **désactivé** : `VITE_LANG_AR` n'est défini nulle part, et le catalogue AR compte 13 entrées contre 189 en FR | `MarketingLocaleProvider.tsx:114` | Conforme en tant qu'« architecture permettant l'ajout » — à activer quand la traduction sera rédigée et relue |
| N24 | §13 — « Séparation test, préproduction et production » | Deux environnements (dev 4010 / prod 4020) ; pas de préproduction | `ecosystem`/pm2 | Ajouter un environnement de préproduction |
| N25 | §11 — « Contraste et accessibilité suffisants » | Corrigé récemment côté application (anneaux de focus, `aria-label`, sémantique des dialogues), mais **aucun audit de contraste formel** sur les pages publiques | `src/index.css` | Passe axe/Lighthouse sur les 10 pages |

---

## ❓ Non vérifiables depuis le dépôt

| Exigence | Raison |
|---|---|
| §13 « Sauvegardes planifiées et procédure de restauration » | Relève de l'exploitation serveur ; aucune trace dans le dépôt |
| §14 « Sauvegarde et restauration » | Idem |
| §18 « Les textes et visuels ont été validés par Neivos » | Validation éditoriale externe |
| §2 `support.eduscola.com` « si retenu » | Optionnel, décision Neivos non prise |

---

## ✅ Points de conformité remarquables

Ces éléments dépassent l'attendu et méritent d'être préservés :

- **§4 (100 %)** — Aucune des 4 affirmations interdites sur l'IA/ISO 21001. La formulation recommandée est reprise presque mot pour mot, avec l'ajout explicite « It does not certify an institution, and it does not replace quality experts ».
- **§7 Migration (100 %)** — Les 6 étapes, les 7 sources de données, et surtout la distinction **structurelle** disponible / feuille de route : un booléen `available` partitionne l'affichage en deux groupes visuellement distincts, avec la mention « Nothing below is described as operational before it has been validated technically ».
- **§7 Formulaire de démonstration (100 %)** — 10 champs sur 10, avec un soin réel : `migrationNeeded` reste tri-état (un champ vide n'est pas « non »), un effectif vide reste `undefined` et non `0`.
- **§7 Traitement après envoi (100 %)** — Les 5 comportements : confirmation prospect, notification Neivos avec `Reply-To`, stockage control-plane, UTM capturés **à l'atterrissage** (et non à la soumission — sinon tout visiteur ayant navigué serait attribué « direct »), statut de traitement avec écran de triage.
- **Anti-spam** — 4 couches, dont 3 toujours actives ; Turnstile **fail-open** en cas de panne du fournisseur, avec la justification explicite qu'un formulaire de capture qui rejette silencieusement de vrais prospects est la pire des défaillances.
- **Honnêteté éditoriale (§7, §18)** — Zéro logo non autorisé, zéro témoignage inventé, `[à compléter]` visible plutôt qu'un numéro RCS plausible, sections vides assumées avec explication. Le critère §18 « aucun contenu fictif ne subsiste » est pleinement satisfait.
- **§15 exclusion d'indexation** — L'environnement de test renvoie `Disallow: /` **et** l'en-tête `x-robots-tag: noindex, nofollow` au niveau nginx ; le back-office ajoute son propre `noindex`.
- **§16 (90 %)** — Analytics **première partie**, sans cookie et sans colonne IP, avec le consentement comme unique porte d'entrée ; tableau de bord livrant les 6 métriques exigées.

---

# Plan de mise en conformité

Effort en jours-homme. L'ordre est celui du chemin critique : les trois premiers points sont ceux qui bloquent la recette.

### Phase 1 — Débloquer la recette (≈ 6 j)

| # | Action | § | Effort | Effet |
|---|---|---|---:|---|
| 1 | `VITE_SITE_ORIGIN` + garde `canonical` dans `prerender.mjs` | 15 | 0,5 j | **B2** — rend le site indexable |
| 2 | Supprimer la `<meta description>` statique d'`index.html` | 15 | 0,25 j | **M1** |
| 3 | Bloc « Accès Neivos » sur `/acceder` + lien discret au pied de page | 6, 8 | 0,5 j | **B3** |
| 4 | Hook `useCmsValue` + câblage des blocs prioritaires (hero, offres, coordonnées, SEO) | 10 | 3 j | **B1** — rend le §10 opérant |
| 5 | Amorcer les documents CMS depuis les constantes actuelles | 10 | 0,75 j | Bascule invisible |
| 6 | Route `/preview` + URL absolue | 10 | 1 j | **M9** |

### Phase 2 — Conformité éditoriale et RGPD (≈ 5,5 j)

| # | Action | § | Effort |
|---|---|---|---:|
| 7 | Titres/descriptions SEO en français via le catalogue + casse de la marque | 12, 15 | 1 j |
| 8 | Compléter `marketing-fr.ts` pour les corps de texte des 7 pages ; activer `isPublishable()` | 12 | 2 j |
| 9 | Bloc « Vos données » (5 mentions §14) sous les deux formulaires + traduction du consentement | 14 | 0,75 j |
| 10 | Champs `Pays` et `Objet` au formulaire de contact (contrat + colonne + back-office) | 7 | 1 j |
| 11 | Journalisation des connexions super-admin | 9 | 0,75 j |

### Phase 3 — Complétude des pages (≈ 5 j)

| # | Action | § | Effort |
|---|---|---|---:|
| 12 | Section « Intelligence éducative » sur l'accueil (5 items + lien) | 7 | 0,75 j |
| 13 | CTA final « Planifier une démonstration » → `/demo` + libellés FR | 7 | 0,25 j |
| 14 | Schéma fonctionnel SVG réel sur la page Solution | 7 | 1,5 j |
| 15 | `PUBLIC_TENANT_CODE` ou bascule des ressources vers le CMS | 7 | 1 j |
| 16 | Capture d'écran du module Intelligence éducative | 7 | 0,25 j |
| 17 | Entrées « Scolarité » et « Gestion des enseignants » | 7 | 0,5 j |
| 18 | Liens « Assistance » et « Gestion des cookies » au pied de page | 6 | 0,5 j |
| 19 | CTA de l'offre Essentielle | 7 | 0,25 j |

### Phase 4 — Sécurité et back-office (≈ 4,5 j)

| # | Action | § | Effort |
|---|---|---|---:|
| 20 | `@AdminCapability` sur les 6 contrôleurs restants + écran d'attribution de profil | 9 | 2 j |
| 21 | Rate-limit `/admin` inconditionnel ; confirmer `ADMIN_REQUIRE_MFA` en production | 9 | 0,5 j |
| 22 | Générateur de sitemap dans `deploy.sh` | 15 | 0,5 j |
| 23 | Gestion des entitlements par établissement | 9 | 1,5 j |

### Phase 5 — Contenus Neivos (bloqué côté client)

Ces éléments **ne sont pas des défauts de réalisation** : le cahier des charges (annexe B) les met à la charge de Neivos, et le code les attend déjà proprement.

| # | À fournir | § | Destination |
|---|---|---|---|
| 24 | Coordonnées légales (9 champs) | 7, 14 | variables `VITE_LEGAL_*` |
| 25 | Références + autorisations écrites de logos | 7 | `PartnersPage.REFERENCES` |
| 26 | Équipe fondatrice et historique | 7 | `AboutPage` |
| 27 | Guides, études de cas, vidéos | 7 | CMS / ressources |
| 28 | Arbitrage du pays de l'éditeur — « société française » sur À propos vs Tunisie partout ailleurs (INPDP, TND, adresse Tunis) | 7 | incohérence à trancher |
| 29 | Noms de domaine définitifs (`www` / `app` / `admin` / `support`) | 2 | DNS + vhosts |

---

## Conformité projetée

| Étape | Conformité |
|---|---:|
| Aujourd'hui | **76,1 %** |
| Après phase 1 | ≈ 85 % |
| Après phase 2 | ≈ 91 % |
| Après phase 3 | ≈ 96 % |
| Après phase 4 | ≈ 98 % |
| Après phase 5 (contenus Neivos) | ≈ 100 % |

**Charge de développement : ≈ 21 jours-homme**, hors fourniture de contenus.

---

*Rapport produit sans modification du code, conformément à la consigne. Toutes les affirmations sont vérifiées soit dans le source (référence fichier:ligne), soit sur l'application déployée (HTTP/DOM), soit en base de données.*
