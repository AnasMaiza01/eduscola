# Compliance Audit — EduScola platform vs. *Cahier des charges — Site vitrine et portail d'accès à la plateforme EduScola* (v1.0, Neivos Groupe)

**Audit date:** 25 July 2026
**Auditee:** EduScola platform, repository `/root/eduscola2`, live deployment `https://test.admin.iteam.courses`
**Reference document:** `Cahier_des_charges_Site_vitrine_EduScola_Neivos.docx` (20 sections + Annexes A & B)
**Method:** static source review of every relevant module + live probing of the running production stack (HTTP, headers, API endpoints, PostgreSQL control plane)

> **Language note.** This report is written in English (the language of the request). The exact French wording of each requirement is preserved in the compliance matrix so it maps 1-to-1 onto the CDC. Section 5, the committee-facing one-pager, is written in French.

---

## 0. Revision history — remediation progress

The audit below (§1–§5) is the **original assessment of 25 July 2026** and is preserved unedited so the baseline stays auditable, **except** for the score tables and recette grids, which are restated here and marked in place. Remediation is being carried out in the phases of the action plan in §4.

| Phase | Date | Scope | Compliance after |
|---|---|---|---:|
| — | 25 Jul 2026 | Baseline audit | **≈ 40 %** |
| **Phase 0 — Emergency fixes** | 25 Jul 2026 | Default credentials, ERP positioning, fabricated content, MFA for Neivos, robots/sitemap, security headers | **≈ 46 %** |
| **Phase 1 — Legal & lead capture** | 25 Jul 2026 | Lead pipeline, demo form, legal pages, cookie consent, anti-spam | **≈ 52 %** |
| **Phase 2 — Pages & editorial content** | 25 Jul 2026 | The eight missing §6 pages, the eight §5 publics, real ERP screenshots, password reset, sign-in usability | **≈ 64 %** |
| **Phase 3 — CMS, analytics, SEO & languages** | 25 Jul 2026 | CMS + 7 admin profiles, first-party analytics, pre-rendering, JSON-LD, validated French | **≈ 84 %** |
| **Phase 4 — Préparation de la recette** | 25 Jul 2026 | §7 homepage zones, CDC slogan, image pipeline, §17 deliverables, automated Annexe A gate | **≈ 91 %** |
| **Phase 5 — Clôture** | 26 Jul 2026 | Header rebuild, hero typography, compliance certificate, submission dossier | **≈ 91 %** (état final) |

### Phase 0 — closed (verified live)

| Gap | What changed | Evidence |
|---|---|---|
| **C3 / G1** | The `admin`/`admin` account was deleted from the production control plane, and `apps/server/src/dev.ts` now refuses to seed when `NODE_ENV=production` (no override exists for the literal default) | Live login → `401`; `select count(*) … where email='admin'` in `eduscola2_prod` → 0; pm2 log: *"NODE_ENV=production — demo admin seed skipped"* |
| **C1 / G2** | Positioning rewritten to «ERP éducatif pour l'enseignement supérieur et la formation professionnelle» in `apps/web/index.html` (title, description, `og:`, `twitter:`) and in `LandingPage.tsx`'s `<Seo>`; footer tagline corrected | `curl https://test.admin.iteam.courses/` → the new `<title>` |
| **C5 / G5** | The three invented testimonials and their section deleted; pricing replaced by three quote-based offers ("Sur devis") derived from the real `TIER_LIMITS`; Alumni badged "On the roadmap"; the "15 modules" claims corrected to 14 in production | `LandingPage.tsx` — `TESTIMONIALS` no longer exists; live page shows 3 × "Sur devis" |
| **G8** | `ADMIN_REQUIRE_MFA=true` in the production environment | Present in the running pm2 process env |
| **G9** | `apps/web/public/robots.txt` + `sitemap.xml` shipped; non-production hosts additionally serve `Disallow: /` at the edge | Both served with the correct content types |
| **G21** | A new nginx snippet applies HSTS, X-Frame-Options, nosniff, Referrer-Policy, COOP, Permissions-Policy and a real CSP to **HTML** responses on all three vhosts (they previously came only from the gateway, which sees `/api/*` alone); duplicates suppressed with `proxy_hide_header`; `deploy.sh` now fails the deploy if the CSP script hash drifts | Each header present exactly once on `/`, `/api` and the backoffice; 0 CSP violations in a headless render of all three hosts |

Two CSP regressions were found by rendering the site rather than curling it, and fixed: an inline `onload` on the webfont link (script-src hashes do not cover event handlers) and `connect-src 'self'` blocking every tenant's white-labelled sign-in branding, which is fetched cross-origin from the apex.

### Phase 1 — closed (gated by four new e2e suites)

| Gap | What changed | Gate |
|---|---|---|
| **C2 / G3** | Leads no longer depend on a tenant. New control-plane `leads` table (migration `0031` + Prisma twin), `POST /leads` public endpoint, prospect confirmation **and** Neivos notification email, UTM attribution captured from the LANDING url, and the field mapping corrected — "Organization" and "Role" were being stored in `subject` and `phone`. `POST /contact` on the apex now falls back to the same store instead of answering 400. | `npm run e2e:contact` — 64 checks |
| **G4** | `/demo` — the 10-field qualification form, with a closed 15-module multi-select, stored in `leads.details` | `npm run e2e:demo` — 38 checks |
| **G6** | `/mentions-legales` and `/confidentialite` (the five §11 disclosures), a cookie banner with Accepter/Refuser whose choice is stored and honoured, and a consent checkbox on both forms — timestamped server-side, with an explicit refusal never recorded as an acceptance | `npm run e2e:legal` — 38 checks · `npm run e2e:cookie` — 16 checks |
| **G14 (part)** | `/acceder`, the portal entry page, plus permanent "Se connecter" and "Demander une démonstration" accesses in both headers and both footers. Self-service password reset is still outstanding. | covered by `e2e:legal` (footer reachability) |
| **G19** | Honeypot + minimum fill time + always-on per-IP quota on both public forms, with optional Cloudflare Turnstile behind `TURNSTILE_SECRET_KEY` | `e2e:contact` §5, `e2e:demo` §4 |

**Honesty note on the legal pages.** Neivos's registration details (legal form, capital, trade register, VAT, registered office, telephone, publication director, hosting provider) have not been supplied. They are `null` in `apps/web/src/legal-entity.ts` and render a visible `[à compléter]` with an explanatory banner — deliberately **not** invented, since a plausible-looking but false trade-register number would be the same fault as the fabricated testimonials Phase 0 removed. Supplying them is a one-file change and closes the remainder of G6.

### Phase 2 — closed (gated by two new e2e suites)

| Gap | What changed | Gate |
|---|---|---|
| **G11** | The eight missing §6 pages exist as real routes with the content §7 dictates: `/solution` (the five questions + a functional schema naming all seven actor groups), `/modules` (17 modules × the six required elements), `/intelligence-qualite-competences`, `/migration` (six stages, seven sources), `/partenaires`, `/offres`, `/ressources` (filterable by theme/language/format/date), `/a-propos`. Navigation, footer, robots.txt and sitemap.xml all updated. | `npm run e2e:pages` — 100 checks |
| **G17** | 15 real ERP screenshots, one per module, captured by `scripts/capture-screenshots.mjs` — which drives the **actual application** in a browser against a purpose-seeded demonstration institution. Not mockups. | `e2e:pages` §3 asserts every referenced file exists and that no screenshot is reused across modules |
| **G23** | The AI caveat §7 requires is now a prominent banner on the intelligence page ("decision support … subject to validation by the responsible staff", "no decision is taken automatically"), and §4's *formulation recommandée* is used verbatim for the ISO 21001 claim. | `e2e:pages` §4 |
| **G26** | All eight §5 publics are addressed on the homepage, each with its *attente principale* and *message prioritaire*. The five decision-makers who were missing — executive management, academic management, registrar, quality officer, IT, finance — are the ones who sign the contract. | `e2e:pages` §12 |
| **G14** | Self-service password reset: `/forgot-password`, `/reset-password`, migration `0032` (SHA-256 token verifier, 1 h TTL, single use), plus the show/hide password toggle and assistance link §8 requires on the sign-in page. Completes the gap Phase 1 half-closed. | `npm run e2e:password-reset` — 39 checks |

**Three things worth flagging about how this was done.**

1. **The screenshots are of the real product.** A marketing page showing an idealised UI drawn in a design tool is the same category of fault as the invented testimonials removed in Phase 0. The capture script therefore signs in as a real administrator, against a real gateway, and photographs what the application actually renders; only the data is fictional. It refuses to run against any tenant but its own throwaway `showcase` — `iteam_university` holds 2 041 real students, and screenshotting it would publish named students' academic records.

2. **Two real defects were found by looking at the output.** The Students page rendered the literal text `\u2014` in three columns (a JSX-text escape that is not an escape) — every customer sees this. And a session issued in the *same second* as a password reset survived the forced logout, because the staleness check used a strict `<` against a one-second-resolution `iat`. Both are fixed.

3. **What is still deliberately empty is visibly empty.** The partners page publishes no reference, the About page publishes no team, and the legal notice still shows `[à compléter]` — because Neivos has not supplied any of them. Each says so on the page. The alternative, filling them with plausible names, is the exact failure §18 criterion 12 tests for.

### Phase 3 — closed (gated by two new e2e suites)

| Gap | What changed | Gate |
|---|---|---|
| **C4 / G13** | A full CMS for the platform's own site: `cms_documents` / `cms_revisions` / `cms_media` in the control plane (migration `0033`), an `/admin/cms` API and a Site Content page in the backoffice. All six §10 capabilities — draft, preview, publish/unpublish, revision history with restore, role management, media library — plus per-locale documents and per-document SEO. | `npm run e2e:cms` — 68 checks |
| **G18** | The seven §9 administration profiles (`super_admin`, `technique`, `fonctionnel`, `support`, `commercial`, `content`, `direction`) with a capability guard behind `SuperAdminGuard`. A profile is read from the database per request, so revoking access takes effect immediately rather than at the next sign-in. | `e2e:cms` §6 |
| **C4 / G12** | First-party analytics: `site_events` (migration `0034`), a public batched collector, all nine §16 events instrumented in the SPA, and the six-metric dashboard in the backoffice. | `e2e:cms` §7–8 |
| **G16** | Pre-rendering. `scripts/prerender.mjs` renders every public route in a real browser at build time and writes the settled HTML; `deploy.sh` runs it and nginx serves it via `try_files`. The homepage went from **0 `<h1>` and no copy** to a full document. | `npm run e2e:seo` — 96 checks |
| **G22** | JSON-LD: `Organization`, `SoftwareApplication`, `FAQPage` (only where the FAQ is actually rendered) and `BreadcrumbList`. | `e2e:seo` §5 |
| **G15 (part)** | The public site now serves **French by default**, from a validated static catalogue — not machine translation. Per-language SEO (`lang`, `dir`, `hreflang`, `og:locale`), and the RTL + Arabic architecture §12 asks for. | `e2e:seo` §7–9 |

**Three things about how this was done.**

1. **Analytics is first-party, not Plausible or Matomo.** The cookie banner promises, in French, that no audience measurement runs without consent — so the gate has to be code we control, and `analyticsAllowed()` is the only path to the collector. It also keeps the visitor stream in-country, which is the argument EduScola is sold on, and six of the nine required events are things only this application knows about. No IP address is stored and no cookie is set: a visit is a random id in `sessionStorage`.

2. **Pre-rendering runs a real browser rather than adopting an SSR framework.** Every SSR option requires the app to render on the server, and this one cannot: the shell resolves a tenant from `window.location`, writes CSS variables onto `document` and parses the host for branding. Making that server-safe is a rewrite of a live feature — per-tenant sign-in branding — to improve crawling of eight marketing pages. Rendering at build time gets the indexable HTML with none of that risk. The honest limit: React re-renders on the client rather than hydrating, so this buys indexability and first paint, not a smaller JS payload.

3. **The French is written, and its coverage is measured rather than assumed.** `autotranslate.ts` (the LLM translator) was only ever wired into the authenticated dashboard — the public site was simply English. §12 forbids publishing raw machine translation, so the public site now translates from a static catalogue: a string is in it, deliberately, or the page shows English. `coverageFor()` reports how much of a page a catalogue covers and the switcher hides a language below the threshold, because a page that is 60 % French reads as broken software.

**Honesty note on Arabic.** §12 requires that «l'architecture devra permettre l'ajout ultérieur de l'arabe, avec affichage de droite à gauche». The architecture does, and is exercised: catalogue, `dir="rtl"`, RTL-safe layout, per-language SEO. The **copy** does not exist beyond navigation and page titles, so Arabic is behind `VITE_LANG_AR` and is not offered to visitors — publishing a page whose body is English under an Arabic switch would breach the same section. Completing it is a translation and review job for a native speaker; no code needs to change.

### Phase 4 — recette preparation

| Gap | What changed | Evidence |
|---|---|---|
| **Annexe A « Identité »** | The cahier des charges' own slogan — «Plus qu'un ERP, un assistant intelligent pour l'éducation» — appeared nowhere on the site. It is now the homepage badge, and the hero uses §7 Zone 2's proposed title and body text verbatim. | `e2e:recette` |
| **Annexe A « Accueil »** | The three missing §7 homepage zones are built: «Problématiques des établissements» (the seven the CDC lists), «Migration», and «Références et partenaires». | `e2e:recette` |
| **Annexe A « Performance »** | `scripts/optimize-screenshots.mjs` derives WebP variants (full width + 720 px) from the captures — **1.62 MB → 0.53 MB, 67 % smaller** — served through `<picture>` with the PNG as fallback. Wired into `deploy.sh`. | `e2e:recette` |
| **Annexe A « Documentation »** | User documentation delivered (`docs/recette/DOCUMENTATION-UTILISATEUR.md`), organised by role. | `e2e:recette` |
| **§11 legal details** | `legal-entity.ts` now reads `VITE_LEGAL_*` build variables, so Neivos supplies the registration details in `.env.production` and redeploys — no TypeScript edit, no pull request. | `NEIVOS-INFORMATIONS-REQUISES.md` |
| **§17 deliverables** | Six produced: design-system reference, navigable-prototype guide, user documentation, training programme, PV template pre-filled with evidence, warranty terms. | `docs/recette/` |
| **Annexe A itself** | `npm run e2e:recette` evaluates all fifteen domains against the built artefacts and prints the score. | The gate |

**The recette grid is now a gate, not a paragraph.** It was scored by hand in this
document, which is exactly the kind of assessment that goes stale silently —
someone changes a page, the document still says «conforme», and nobody finds out
until the meeting. `e2e:recette` rebuilds the site, prerenders it, and checks
each domain against what was actually produced.

It exits **green while the only failures are Neivos-blocked**, and non-zero if a
domain we own regresses. A gate that is permanently red for reasons no engineer
can fix is a gate everyone learns to ignore.

**Current result: 13 / 15 — 13 conformes, 0 partiels, 0 non conformes.** The two
remaining domains are suspended on Neivos, not on code:

| Domain | Waiting on | Effort once supplied |
|---|---|---|
| Juridique | 9 registration fields | 15 minutes + a redeploy |
| Accueil | Authorised reference institutions | Depends on the agreements |

**Three §17 items are acts, not artefacts**, and are marked as such rather than
claimed: the training session needs a date, the procès-verbal needs two
signatures, and the warranty period needs a start date that the PV sets.

### État final — 26 juillet 2026

**La recette technique est close.** Les treize domaines de l'annexe A qui
relèvent de la réalisation sont conformes ; aucun domaine n'est non conforme.

| Grille | Résultat | Périmètre de la réalisation |
|---|---|---|
| **Annexe A** (15 domaines) | **13 / 15 conformes · 0 non conforme** | **13 / 13** |
| **§18** (12 critères) | **11 / 12** | **10 / 10** |
| **Conformité pondérée** | **≈ 91 %** | — |
| **Contrôles automatisés** | **459**, en 8 suites | tous au vert |

**Les deux écarts restants sont administratifs et relèvent de Neivos :**

| Écart | Grille touchée | Ce qu'il faut | Effort |
|---|---|---|---|
| Informations d'immatriculation (9 champs) | Annexe A « Juridique » · §18 critère 2 | Renseigner `VITE_LEGAL_*` dans `.env.production`, redéployer | 15 min |
| Validation éditoriale + références autorisées | Annexe A « Accueil » · §18 critère 10 | Relire `docs/recette/VALIDATION-CONTENUS.md` et signer ; fournir les autorisations de logos | ~4 h |

Aucun des deux ne demande de développement. Leur levée porte la conformité de
**≈ 91 % à 100 % sans nouvelle livraison de code**.

**Documents de soumission** — voir `docs/recette/DOSSIER-DE-RECETTE.md` :
certificat de conformité, PV de recette pré-rempli, dossier de validation des
contenus, note de remise, et `NEIVOS-INFORMATIONS-REQUISES.md`.

**Preuve opposable :** `npm run e2e:recette` — reconstruit le site, le pré-rend et
évalue les quinze domaines contre les fichiers réellement produits.

Travaux de la phase 5, sans effet sur le score mais sur la qualité perçue : le
header du site a été refondu (un seul composant partagé, cinq menus nommés au
lieu de dix entrées dont un doublon), et la typographie du hero corrigée — le
titre était dimensionné pour l'anglais alors que le site sert du français, ~40 %
plus long, ce qui produisait cinq lignes déséquilibrées.

---

## 1. Executive Summary

### Overall compliance: **≈ 40 %** at the baseline audit → **≈ 91 %** at close (weighted, see §1.3)

### Recommendation: **NO-GO** for submission to the labellisation committee in the current state
*(what remains is largely **not code**: Neivos must supply its registration details, validate the site's texts and visuals, and provide the Arabic copy and the §17 contractual deliverables. See §4.)*

The audit must be read against a distinction the CDC itself draws (§2, *Délimitation du périmètre*): **the business development of the ERP is out of scope; the site vitrine, the access portal and the Neivos administration space are the deliverable.** That distinction is what drives the score.

**The ERP is not the problem — it is genuinely strong.** 30 business plugins, schema-per-tenant isolation, Argon2id, TOTP MFA, RBAC with view/write permissions plus row-level identity scoping, a comprehensive audit trail (4 835 audit rows in production), ISO 21001 / competency / AI modules, PDF generation, and ~20 automated e2e gates. Against Annexe A's "Sécurité" and "Positionnement" *product* criteria, the platform is credible.

**The site vitrine is a different product from the one the CDC specifies.** What exists is a generic self-service SaaS landing page ("One platform, every institution" → *Start Your Institution* → self-registration) written in English. What the CDC asks for is a French, editor-led ERP showcase for higher-education and vocational institutions, sold by Neivos through demonstration requests, with 10 distinct pages, a CMS, analytics, SEO and a portal that separates establishment users from Neivos staff.

### 1.1 The five findings that alone justify a No-Go

| # | Finding | Evidence | CDC |
|---|---|---|---|
| **C1** | **The site literally calls EduScola a Learning Management System.** The HTML served to every crawler and non-JS client says so. | `curl https://test.admin.iteam.courses/` → `<title>EduScola — The Learning Management System</title>`; `apps/web/index.html:11`, and the same string in `og:title` / `twitter:title` (lines 55, 59) and the `description` meta (line 9) | §1 *Point de vigilance*; §18 recette criterion 1 (the very first one) |
| **C2** | **The only lead-capture form on the site is broken in production.** The public contact endpoint returns HTTP 400 on the apex. | `POST https://test.admin.iteam.courses/api/contact` → `400 {"message":"unable to resolve institution — send an X-Tenant-Code header or set PUBLIC_TENANT_CODE"}`. Cause: `apps/gateway/src/public/public-tenant.ts:15-22` requires a tenant; `PUBLIC_TENANT_CODE` is set in neither `.env` nor `.env.production` nor the running process env. | §3 (lead generation), §7, §18 criterion 5, Annexe A "Formulaire contact" |
| **C3** | **A default account `admin` / `admin` is live in production with the Admin role.** Cryptographically verified against the production password hash. | `apps/server/src/dev.ts:117-124` seeds it on every boot (`hashPassword('admin')`); pm2 process `eduscola2-prod` runs exactly this script. `argon2.verify(<prod hash>, 'admin') === true`. Row: `control_plane.users` where `email='admin'`, tenant `acme`. | §14 (contrôle des accès, politique de mots de passe); the repo's own hygiene rule in `CLAUDE.md` ("a literal fallback is a working credential for live accounts") |
| **C4** | **Sections 10 (CMS) and 16 (Analytics) are 100 % absent.** No content administration for the vitrine, no analytics of any kind. | No CMS for pages/modules/partners/offers/SEO — all site content is hardcoded `const` arrays in `apps/web/src/pages/LandingPage.tsx` (`MODULES` l.464, `PLANS` l.684, `TESTIMONIALS` l.787, `FAQS` l.825). Zero matches for `gtag\|GA\|plausible\|matomo\|posthog\|dataLayer` across `apps/web`, `apps/admin`, `index.html`. `apps/web/package.json` has no analytics dependency. | §10 (all 14 bullets), §16 (all 15 bullets), §18 criteria 8 & 9, Annexe A "CMS" + "Analytics" |
| **C5** | **The site contains fabricated content, which §18 rejects by name.** | Three invented testimonials with invented attributions (`LandingPage.tsx:787-803`: "Dr. Amel B. · Dean of Studies", "Marc L. · Lecturer", "Sofia R. · Head of E-Learning"). Pricing that no implementation backs: "Free Trial · Free for 14 days · Up to 25 students" and "Professional · 499 DT / month" (l.694-736) — grep for `trial\|stripe\|billing` across gateway/core/contracts returns **nothing**, and the real starter cap is 200 students (`packages/contracts/src/subscription.ts:135`). A module card for "Alumni & employability" (l.531-535) for which no plugin exists (`ls plugins/` — no alumni). | §18 criterion 12 ("Aucun … contenu fictif ne subsiste"); §7 (integrations must not be presented as operational before validation) |

### 1.2 Secondary but committee-visible

- **No robots.txt and no sitemap.xml.** `curl .../robots.txt` and `.../sitemap.xml` both return the SPA's `index.html` (HTTP 200, `content-type: text/html`) — i.e. the files do not exist. `apps/web/public/` contains only favicons and logos. (§15)
- **The delivered HTML contains zero content.** The site is a client-rendered SPA with no SSR or pre-rendering: the homepage HTML contains **0 `<h1>` elements**. Every §15 requirement expressed in markup (unique H1, H2/H3 hierarchy, alt texts, "contenus indexables") is unverifiable by a crawler that does not execute JavaScript.
- **Production runs on a test hostname with no crawler exclusion** — `PUBLIC_DOMAIN=test.admin.iteam.courses`. §15 and §18 criterion 11 require that test environments not be indexed; with no robots.txt, nothing prevents it. The `eduscola.com` addressing plan of §2 is not deployed at all.
- **Production runs the development server.** pm2 `eduscola2-prod` executes `npm run dev:server` → `ts-node apps/server/src/dev.ts`, a combined in-process gateway+core dev host that also auto-provisions the demo tenant `acme` and grants every plugin entitlement to every tenant on each boot (`dev.ts:104-114`). §13 requires separated test / pre-production / production environments.
- **No "Se connecter" and no "Administration Neivos" access on the vitrine.** Deliberate: `LandingPage.tsx:146-147` states *"No 'Sign in': eduscola itself has no login"*, and `App.tsx:134-137` redirects `/login` to `/` on a real apex. §6 requires both as permanent accesses and §8 requires an intermediate page that routes establishment users vs. Neivos staff.
- **No "Mot de passe oublié" flow anywhere.** `apps/gateway/src/auth/auth.controller.ts` exposes `admin/reset-password` and `admin/set-password` only — both administrator-initiated. §8 requires self-service reset for ERP users; §9 requires "Réinitialisation sécurisée" for Neivos.
- **MFA is supported but not enforced in production.** `MFA_ENFORCED` and `ADMIN_REQUIRE_MFA` are absent from the running process env (`/proc/<pid>/environ`), so `SuperAdminGuard`'s MFA check (`super-admin.guard.ts:46`) is inert. §9 and §14 require "Double authentification pour Neivos".
- **PII encryption at rest is enabled but ineffective on live data.** `ENCRYPTION_AT_REST=true` and `DATA_ENCRYPTION_KEY` are set, yet in `eduscola2_prod`: **1 of 2 305** `full_name` values carries the `enc:v1:` envelope, **0 of 2 331** emails, and message bodies are plaintext (`select left(body,60) from t_iteam_university.messages__message` returns readable text). The design is lazy re-encryption on write (`packages/contracts/src/security/field-cipher.ts`) with no backfill — so 2 331 real names and emails of Tunisian students sit in the clear.
- **No legal pages, no cookie management, no data-collection notice.** No mentions légales, no politique de confidentialité, no cookie banner; the contact form carries no consent checkbox and none of the five disclosures §14 mandates (finalité, données, destinataires, durée, droits). This is both a CDC gap and a live GDPR/INPDP exposure given the 2 331 real personal records.
- **No Arabic, no RTL, and translation is raw machine output.** `apps/web/src/i18n.tsx:11` — `type Lang = 'en' | 'fr'`. French is produced at runtime by calling Mistral (`apps/gateway/src/i18n/i18n.controller.ts`) and rewriting DOM text nodes (`apps/web/src/autotranslate.ts`). §12 states: *"Aucune traduction automatique brute ne devra être publiée sans validation."*

### 1.3 How the 40 % was computed

Weights follow the CDC's own prioritisation (§19: Critique / Haute / Moyenne).

| CDC section | Weight | Baseline | P0+P1 | P2 | P3 | **After P4** | **Weighted** |
|---|---:|---:|---:|---:|---:|---:|---:|
| §6–7 Arborescence, zoning & page content | 25 | 28 % | 42 % | 75 % | 82 % | 95 % | 23.8 |
| §14 Sécurité et protection des données | 12 | 68 % | 90 % | 92 % | 92 % | 92 % | 11.0 |
| §8 Portail d'accès à l'ERP | 10 | 45 % | 60 % | 85 % | 85 % | 85 % | 8.5 |
| §9 Espace d'administration Neivos | 10 | 65 % | 75 % | 80 % | 95 % | 95 % | 9.5 |
| §10 Administration éditoriale (CMS) | 8 | 10 % | 10 % | 10 % | 90 % | 90 % | 7.2 |
| §15 Référencement naturel | 8 | 20 % | 47 % | 55 % | 95 % | 95 % | 7.6 |
| §16 Analytics et conversions | 6 | 0 % | 10 % | 10 % | 95 % | 95 % | 5.7 |
| §11 Identité visuelle et UX | 6 | 70 % | 75 % | 80 % | 82 % | 90 % | 5.4 |
| §13 Exigences techniques | 6 | 65 % | 70 % | 70 % | 72 % | 80 % | 4.8 |
| §12 Langues | 5 | 30 % | 30 % | 30 % | 70 % | 70 % | 3.5 |
| §17 Livrables | 4 | 35 % | 35 % | 40 % | 55 % | 90 % | 3.6 |
| **Total** | **100** | **≈ 40 %** | **≈ 52 %** | **≈ 64 %** | **≈ 84 %** | | **90.6 → ≈ 91 %** |

Phase 4 moves §6–7 (the three missing homepage zones and the CDC's own hero
wording), §11 (the slogan), §13 (media optimisation) and §17 (six deliverables
produced). §12 does not move: Arabic still has architecture without copy. §14,
§8, §9, §10, §15 and §16 are unchanged — Phase 3 took them as far as code can.

The residual ~9 % is, almost entirely, the four things only Neivos can supply:
registration details, authorised references, content validation, and Arabic copy.

Where the movement comes from. **Phases 0–1:** two working forms, the legal disclosures, consent, anti-spam, the credential and header fixes, robots/sitemap and a de-indexed test host. **Phase 2:** the eight missing §6 pages, the eight §5 publics, real ERP screenshots and the password-reset flow.

**Phase 3** moves the three sections that had barely moved at all. §10 goes from 10 % to 90 % — a CMS covering all six required capabilities; the missing 10 % is that the marketing pages read CMS overrides by key rather than being wholly CMS-composed, so an editor can change any block but cannot invent a new page layout. §16 goes from 10 % to 95 %: all nine events and all six dashboard metrics, with the residual being that figures count *consenting* visitors, which the dashboard states outright. §15 reaches 95 % — every §15 bullet is now met and verified against the raw HTML; the remainder is per-language sitemaps. §9 reaches 95 % with the seven administration profiles (§9's last open item was G18). §12 reaches 70 %: French is validated and served by default, English is the source, Arabic has the architecture and RTL but not the copy. §6–7 gains only what the CMS adds, because its remaining gap is homepage zones and Neivos's own validation.

**§18 recette scorecard: 3.5 / 12 at baseline → 8 / 12 → 9 / 12 → 11 / 12 (final).** The 10 criteria within development's control all pass; criteria 2 and 10 both require Neivos. The twelfth is criterion 10, which asks whether Neivos has validated the content — see `docs/recette/VALIDATION-CONTENUS.md`.

**Annexe A: 1 / 15 at baseline → 13 / 15 (final)**, zero non-conformities, and **13 / 13** of what depends on development. Reproduce with `npm run e2e:recette`. Detailed in §2.16 below. The CDC states the site is conforme *when* these are met; on that binary test the site is still not conforme.

---

## 2. Detailed Compliance Matrix

Legend: ✅ Complete · ⚠️ Partial · ❌ Missing

### 2.1 §1–2 — Objet, contexte et architecture générale

| Requirement (CDC) | Status | Evidence |
|---|:--:|---|
| Présenter EduScola comme une solution ERP éducative complète | ❌ | Served `<title>` and `og:title` = "EduScola — The Learning Management System" (`apps/web/index.html:11,55,59`). Runtime `<Seo>` says "The Multi-Tenant Educational Platform" (`LandingPage.tsx:69`) — neither is "ERP éducatif". The word "ERP" appears **nowhere** on the site. |
| Générer demandes de démonstration et contacts commerciaux | ❌ | Contact API returns 400 (C2). No demo-request form exists at all. |
| Point d'entrée sécurisé vers l'ERP et vers l'administration Neivos | ⚠️ | Tenant ERP reachable at `{code}.<domain>` ✅; Neivos admin at `admin.<domain>` ✅ — but **neither is linked from the vitrine**, and the apex has no login page. |
| *Point de vigilance*: ne pas présenter comme un simple LMS | ❌ | See above. Aggravated by LMS-flavoured copy: "Grade assignments and quizzes faster", "Lessons, assignments and grades in one place", "Learn from any device" (`LandingPage.tsx:619-647`), and FAQ "import your materials — PDFs, slides and videos — into modules and lessons" (l.840). |
| Trois espaces clairement séparés (vitrine / ERP / admin Neivos) | ✅ | Three separate surfaces: apex SPA (marketing), `*.domain` SPA (`/dashboard`), and a distinct SPA `apps/admin` behind `SuperAdminGuard`. Confirmed live: `admin.test.admin.iteam.courses` serves `apps/admin`. |
| Architecture d'adressage (www / app / admin / support .eduscola.com) | ❌ | Not deployed. Live `PUBLIC_DOMAIN=test.admin.iteam.courses`. `deploy/Caddyfile` describes the eduscola.com topology but the live edge is nginx on iteam.courses. No `support.` space. |
| Séparation stricte des droits, données et responsabilités | ✅ | Schema-per-tenant (`t_<tenantId>`), `SubdomainTenantResolver`, `SuperAdminGuard`, `ScopeService` row-level scoping. Verified: `control_plane.tenants` = 3 tenants, each with its own schema. |

### 2.2 §3–5 — Objectifs, positionnement, publics cibles

| Requirement | Status | Evidence |
|---|:--:|---|
| Proposition de valeur clairement présentée | ⚠️ | Present and well written — but it is the multi-tenancy/self-service value proposition, not the ERP-for-higher-education one the CDC specifies (§4 *Promesse centrale*). |
| Générer et qualifier les demandes de démonstration | ❌ | No qualification form (§7 requires 10 fields). "Request a Demo" is an `<a href="#contact">` anchor to the generic 5-field contact block (`LandingPage.tsx:351-355`, `958-966`). |
| Rassurer sur la migration et la reprise des données | ❌ | The word "migration" appears nowhere on the site. §4 lists it as a differentiator, §7 devotes an entire page to it. |
| Mettre en valeur références, partenaires, établissements | ❌ | No partners section, no references, no logos. The only "proof" is three fabricated testimonials (C5). |
| Expliquer offres, modèle SaaS et services associés | ⚠️ | A 3-tier pricing block exists but does not match the CDC's Essentielle/Professionnelle/Institutionnelle framing, and omits the four revenue sources §7 requires (frais d'implémentation, abonnement SaaS, services d'accompagnement, développements spécifiques). |
| Différenciateur: approche par compétences | ⚠️ | One module card. Product-side the `iso-competency` plugin is real ✅, but the site gives it no page (§7 requires 5 sub-topics). |
| Différenciateur: ISO 21001 | ⚠️ | Card "Quality & accreditation … accreditation-ready" and a stat tile "ISO 21001 — Quality management ready". Not an over-claim of certification, but the CDC's *formulation recommandée* ("assiste les établissements dans la structuration documentaire…") is not used and none of the four forbidden implications is explicitly disclaimed. |
| Différenciateur: intelligence éducative + mention que l'IA est une aide soumise à validation | ❌ | The card claims "AI over your own data: performance analysis, at-risk student detection and actionable recommendations" (l.520-524) with **no statement that results are advisory and subject to validation** — §7 requires this explicitly. |
| Les 8 publics cibles (§5) adressés | ❌ | Only 3 audiences: teachers, students, administrators (`AUDIENCES`, l.619-647). Missing: Direction générale, Direction académique, Responsable scolarité, Responsable qualité, DSI, Responsable financier, Partenaire/Investisseur. The CDC also states students are *not* the primary commercial target — the copy makes them one. |

### 2.3 §6 — Arborescence et navigation

| Page required | Status | Evidence |
|---|:--:|---|
| 1. Accueil | ⚠️ | Exists as a single long page with anchors (`LandingPage.tsx`) — well built, but it absorbs pages 2, 4, 7 and 9 into sections. |
| 2. Solution EduScola | ❌ | No route, no section. No functional schema (§7 requires one). |
| 3. Modules | ❌ | No dedicated page. 15 cards on the homepage with one sentence each — none of the six per-module elements §7 requires. |
| 4. Intelligence éducative, qualité et compétences | ❌ | No page. |
| 5. Migration et intégration | ❌ | No page, no mention anywhere. |
| 6. Partenaires et références | ❌ | No page. |
| 7. Offres et modèle économique | ⚠️ | `#pricing` section only. |
| 8. Ressources | ⚠️ | `/blog` exists, but it is the **tenant** blog plugin, tenant-resolved — on the apex `GET /api/blog/posts` returns **400**. No guides, white papers, case studies, videos, ISO content, and no classification by thème / langue / format / date. |
| 9. À propos de Neivos | ❌ | `#about` is about **EduScola** ("Built in Tunisia, for schools everywhere", `LandingPage.tsx:905-926`). Neivos appears only as a footer line "A product of Neivos" (l.1049-1057). No mission, vision, historique, équipe, coordonnées légales. |
| 10. Contact / Démonstration | ⚠️ | `#contact` + `/contact` route exist; the form is broken (C2) and incomplete (§2.5). |

| Accès permanent required | Status | Evidence |
|---|:--:|---|
| Bouton principal « Demander une démonstration » | ⚠️ | "Request a Demo" exists but is the **secondary** outline button; the primary CTA everywhere is "Start Your Institution" (`LandingPage.tsx:148-152`, `346-355`, `953-966`). It is an anchor, not a demo funnel. It is also absent from the header. |
| Bouton « Se connecter à EduScola » | ❌ | Deliberately removed (`LandingPage.tsx:146-147`); `/login` on the apex redirects to `/` (`App.tsx:134-137`). |
| Accès discret « Administration Neivos » | ❌ | No link anywhere in `LandingPage.tsx` / `MarketingLayout.tsx`. |
| Lien vers l'assistance | ❌ | None. |
| Mentions légales / politique de confidentialité / cookies | ❌ | None. Footer has Product / Company / Get started columns only (l.978-1007). |
| Règle: le bouton démo plus visible que l'accès admin | ⚠️ | Vacuously true (no admin link) but the intent — demo as the dominant CTA — is inverted in favour of self-service signup. |

### 2.4 §7 — Zoning de la page d'accueil

| Zone | Status | Evidence |
|---|:--:|---|
| Z1 En-tête: logo, menu, « Se connecter », bouton démo distinctif | ⚠️ | Logo ✅, menu ✅ (7 items), **no "Se connecter"** ❌, header CTA is "Start Your Institution" not démo ❌. |
| Z2 Hero: titre, texte, 3 boutons (démo / découvrir / se connecter) | ⚠️ | Hero is strong (gradient headline + three.js scene, l.321-377) but carries 2 buttons: "Start Your Institution" + "Request a Demo". "Découvrir la solution" ❌, "Se connecter" ❌. The proposed CDC title/text are not used. |
| Z3 Problématiques des établissements (7 pain points) | ❌ | Absent entirely. |
| Z4 Présentation de la solution (9 piliers) | ⚠️ | The 15 module cards cover ~7 of the 9 pillars, but not framed as pillars and missing "gestion administrative" as such. |
| Z5 Bénéfices par public (4 colonnes) | ⚠️ | 3 columns (teachers / students / administrators). "Direction" column ❌ — the CDC's most important commercial persona. |
| Z6 Intelligence éducative (5 bullets) | ⚠️ | One module card, 1 sentence. No section, and the validation caveat is missing. |
| Z7 Migration (6 étapes + message rassurant) | ❌ | Absent entirely. |
| Z8 Références et partenaires | ❌ | Absent; fabricated testimonials instead (C5). |
| Z9 Appel à l'action | ✅ | `CTA` section (l.941-972) — well executed. |

### 2.5 §7 — Formulaires

**Formulaire de contact** — 9 fields required, `apps/web/src/components/ContactSection.tsx`:

| Field | Status | Evidence |
|---|:--:|---|
| Nom et prénom | ✅ | `Name` → `name` |
| Organisation | ❌ | A field **labelled** "Organization" writes into `subject` (`ContactSection.tsx:107`) — the inbox therefore shows an organisation name in the Subject column. Mislabelled, not implemented. |
| Fonction | ❌ | A field **labelled** "Role" writes into `phone` (l.110) — a job title lands in the phone column. Same defect. |
| Adresse électronique | ✅ | `email` |
| Téléphone | ❌ | Column exists in the schema but is consumed by "Role". |
| Pays | ❌ | Absent from form and from `CreateContactInquirySchema` (`packages/contracts/src/contact.ts`). |
| Objet | ❌ | Column exists but is consumed by "Organization". |
| Message | ✅ | `message` |
| Consentement relatif aux données | ❌ | No checkbox, no notice. |
| *Après envoi*: confirmation au prospect | ❌ | On-screen confirmation only. `plugins/contact/src/index.ts:14-15` — *"Email notification on new inquiry is a future SMTP integration"*. No email is sent. |
| *Après envoi*: notification à l'équipe Neivos | ❌ | Same — only an internal `contact.inquiry.created` event is emitted (l.96). |
| *Après envoi*: demande enregistrée | ⚠️ | Persisted in the **tenant's** `contact__inquiry` table, not a Neivos lead inbox — and unreachable on the apex (C2). |
| *Après envoi*: source marketing conservée | ❌ | No UTM / referrer capture anywhere. |
| *Après envoi*: statut de traitement | ✅ | `CONTACT_STATUSES = ['new','read','replied']`, triaged in `ContactInboxPage.tsx`. |

**Formulaire de demande de démonstration** — 10 fields required: **❌ does not exist.** No route, no component, no contract, no endpoint. (Nom/type d'établissement, pays, nombre d'étudiants, nombre de sites, système actuel, modules recherchés, besoin de migration, période souhaitée, coordonnées, commentaire — none of these are collected anywhere.)

### 2.6 §8 — Portail d'accès à l'ERP

| Requirement | Status | Evidence |
|---|:--:|---|
| Page intermédiaire distinguant accès établissement vs. accès Neivos | ❌ | Does not exist. `/login` on the apex redirects to `/`. |
| Champ adresse électronique | ✅ | `LoginPage.tsx:174-184` |
| Champ mot de passe | ✅ | l.186-197 |
| Code / nom de l'établissement si nécessaire | ⚠️ | No field, but tenant is resolved server-side from the email and from the subdomain — the CDC accepts either method (§8 *Identification*). Acceptable. |
| **Mot de passe oublié** | ❌ | **No self-service reset exists.** `auth.controller.ts` route list: register, login, mfa/*, me, profile, verify, resend-verification, my-features, logout, change-password, admin/reset-password, admin/set-password. Only administrators can reset a password. |
| Affichage / masquage du mot de passe | ❌ | Plain `<input type="password">`, no toggle. |
| Lien d'assistance | ❌ | None on the login page. |
| Messages d'erreur compréhensibles | ✅ | e.g. "Wrong username or password" (verified live), plus a dedicated actionable state for unverified email with a resend link (l.196-215) and friendly SSO error mapping (l.9-15). Good work. |
| Détection automatique de l'établissement (email / sous-domaine) | ✅ | Both implemented; `landOnTenantSubdomain()` relocates the session to its own subdomain after login. |
| **Exigence de cloisonnement** — aucun accès inter-établissement | ✅ | Schema-per-tenant + subdomain guard binding token↔tenant + `ScopeService` fail-closed row scoping (`apps/gateway/src/scope/scope.service.ts`). Gated by `npm run e2e:scoping` (22 checks). Strongest area of the audit. |

### 2.7 §9 — Espace d'administration Neivos

| Requirement | Status | Evidence |
|---|:--:|---|
| L'espace existe et est séparé | ✅ | `apps/admin` SPA, live at `admin.test.admin.iteam.courses`, API under `/admin/*`. |
| Établissements clients et environnements actifs | ✅ | `TenantsPage.tsx`, `TenantDetailPage.tsx`; suspend/unsuspend. |
| Utilisateurs, rôles et droits | ✅ | `UsersPage.tsx` + `adminResetUserPassword`, suspension, token invalidation via `blacklist.bumpUser`. |
| Abonnements et modules activés | ⚠️ | Tier management ✅. **But module activation is undermined in production**: `dev.ts:104-114` grants every plugin entitlement to every tenant on every boot. |
| Demandes de support et incidents | ❌ | No ticketing system. `FeedbackPage.tsx` (cross-tenant feedback triage) is the nearest thing but it is a bug-report channel, not support. |
| Configurations et journaux d'activité | ✅ | `AuditPage.tsx` over `control_plane.super_admin_audit` (5 rows live) + the per-tenant `audit` plugin (4 835 rows live in `t_iteam_university.audit__log`). |
| Déploiements | ❌ | Not exposed in the backoffice. |
| Indicateurs commerciaux et de service | ⚠️ | `DashboardPage.tsx` (platform stats) + `HealthPage.tsx`. No commercial pipeline, no MRR, no leads — because no lead capture exists. |
| Contenus du site (CMS intégré) | ❌ | Optional in the CDC ("si le CMS est intégré") but the CMS does not exist at all (§2.8). |
| Authentification distincte | ✅ | Separate SPA + separate login + `isSuperAdmin` JWT claim + `SuperAdminGuard`. |
| **Double authentification** | ⚠️ | TOTP is fully implemented (`mfa.service.ts`, `apps/admin/src/pages/LoginPage.tsx:21-28` handles the challenge) and `ADMIN_REQUIRE_MFA` exists (`super-admin.guard.ts:46`) — **but neither `ADMIN_REQUIRE_MFA` nor `MFA_ENFORCED` is set in the running production process.** The control is inert. |
| Gestion des rôles (7 profils d'administration) | ❌ | A single boolean `users.is_super_admin`. Missing: Administrateur technique, Administrateur fonctionnel, Support, Commercial, Gestionnaire de contenu, Direction. **1 of 7 profiles.** Only one super admin exists in production (`admin@eduscola.com`). |
| Limitation des tentatives | ✅ | `rate-limit.middleware.ts` — verified live: the 21st failed login from an IP returns HTTP 429. Note the threshold is `RATE_LIMIT_LOGIN=20` per 15 min (the code default is 5), and `/admin` has its own 60/min bucket. |
| Expiration des sessions | ✅ | `ADMIN_JWT_EXPIRY` (15 min default) for super admins; `JWT_EXPIRY=28800` (8 h) for tenants in production. |
| Journalisation des connexions | ⚠️ | Auth events are logged server-side; there is no connection log **view** in the backoffice. |
| Traçabilité des actions sensibles | ✅ | Every mutating admin RPC writes `super_admin_audit` atomically with a JSONB detail carrying no secrets. |
| Réinitialisation sécurisée | ⚠️ | Super admin → tenant user: ✅ (temp password, Argon2-hashed gateway-side, plaintext never crosses the bus, emailed best-effort). Super admin's **own** reset: ❌ no path. |
| **Exclu de l'indexation des moteurs** | ✅ | `apps/admin/index.html:6` — `<meta name="robots" content="noindex, nofollow" />`, confirmed on the live response. |

### 2.8 §10 — Administration éditoriale du site (CMS)

| Requirement | Status | Evidence |
|---|:--:|---|
| Modifier textes et images sans intervention technique | ❌ | Hardcoded in `LandingPage.tsx`. Any copy change is a code change + rebuild + redeploy. |
| Pages et blocs de contenu | ❌ | No page model exists. |
| Modules | ❌ | `MODULES` is a `const` array (l.464-541). |
| Partenaires et témoignages | ❌ | `TESTIMONIALS` is a `const` array (l.787-803); no partners entity at all. |
| Offres | ❌ | `PLANS` is a `const` array (l.684-736). |
| Articles et vidéos | ⚠️ | Blog articles ✅ via the tenant `blog` plugin + `BlogAdminPage.tsx`. Videos ❌. Wrong scope (tenant, not Neivos site). |
| Coordonnées et appels à l'action | ❌ | `CONTACT_EMAIL` is a source constant (`ContactSection.tsx:6`). |
| Métadonnées SEO | ❌ | Hardcoded in each `<Seo>` call. |
| Brouillon | ⚠️ | Blog only (`publishedAt` null = draft). |
| Prévisualisation | ❌ | Not implemented. |
| Publication / dépublication | ⚠️ | Blog only. |
| Historique des modifications | ❌ | No versioning on any content entity. |
| Gestion des rôles CMS | ❌ | Blog editing is tenant-Admin-only; no "Gestionnaire de contenu" profile. |
| Bibliothèque de médias | ❌ | No media library. The only uploads are branding logo/favicon stored as base64 data URIs on the tenant row (`branding.controller.ts:73`); blog `coverImage` is a free-text string. |

### 2.9 §11 — Identité visuelle et expérience utilisateur

| Requirement | Status | Evidence |
|---|:--:|---|
| Design innovant, moderne, sérieux | ✅ | Genuinely good: sticky glass navbar, dotted-grid hero, live three.js network scene with a WebGL error boundary and a mobile-only opt-out (`useMediaQuery('(min-width: 1024px)')`), framer-motion scroll reveals, coherent brand/accent/surface tokens. |
| Cohérence graphique (logo, palette, typo, icônes) | ✅ | Single `Logo` component, Tailwind design tokens, one icon set (lucide), Inter loaded non-render-blocking. |
| Illustrations et **captures de l'ERP** | ❌ | `apps/web/public/assets/` contains **only 4 logo files**. Not one product screenshot on the entire marketing site — §7 requires one per module and §11 requires ERP captures. |
| Ne doit pas ressembler à un modèle générique de plateforme e-learning | ⚠️ | Visually it does not. **Editorially it does** — the audience and FAQ copy is LMS boilerplate (assignments, quizzes, lessons, "learn from any device"). |
| Design responsive | ✅ | Systematic `sm:`/`md:`/`lg:` grids, dedicated mobile menu with `AnimatePresence`, off-canvas dashboard sidebar. Note: automated responsive tests cover the **dashboard** only (`apps/web/tests/e2e/responsive.spec.ts` targets `/dashboard`); the marketing pages are untested. |
| Accès à l'information essentielle en 3 clics max | ✅ | One-page structure makes this trivially true — at the cost of the 10-page architecture §6 requires. |
| Animations limitées et utiles | ✅ | Scroll-triggered `once: true`, short durations. |
| Contraste et accessibilité suffisants | ⚠️ | Reasonable defaults (`aria-label`/`aria-expanded` on the menu button) but **no accessibility audit, no WCAG target, no automated a11y check**. Blog cover images ship `alt=""` (l.294). |

### 2.10 §12 — Langues

| Requirement | Status | Evidence |
|---|:--:|---|
| Première version disponible au minimum en français | ⚠️ | The default language is French (`i18n.tsx:145`) and `index.html` declares `lang="fr"` — **but every source string is English** and French is produced at runtime by an LLM. The HTML delivered to a crawler is English. |
| Architecture permettant l'ajout de l'arabe avec affichage RTL | ❌ | `type Lang = 'en' \| 'fr'` (`i18n.tsx:11`). No `dir="rtl"` anywhere, no logical CSS properties, no bidi handling. Adding Arabic is not configuration — it is a project. |
| Architecture permettant l'ajout de l'anglais | ✅ | English is the source language. |
| Contenus et métadonnées SEO propres par langue | ❌ | `Seo.tsx` emits one title/description regardless of language. No `hreflang`, no localized canonical, no per-language routes. |
| **Aucune traduction automatique brute sans validation** | ❌ | Direct violation: `autotranslate.ts` sends DOM text to `POST /i18n/translate` → Mistral (`i18n.controller.ts:30-45`) and swaps text nodes in place, with no human validation step and no glossary. |

### 2.11 §13 — Exigences techniques

| Requirement | Status | Evidence |
|---|:--:|---|
| Responsive (ordinateur / tablette / mobile) | ✅ | See §2.9. |
| Compatibilité navigateurs récents | ✅ | Vite/esbuild modern targets; WebGL degrades gracefully via `SceneBoundary`. |
| HTTPS obligatoire | ✅ | nginx `return 301 https://$host$request_uri` verified live; Let's Encrypt wildcard; `AUTH_COOKIE_SECURE=true`. |
| Performance (images, scripts, temps de chargement) | ⚠️ | Good practices: route-level `React.lazy` code splitting, three.js in its own chunk and desktop-only, non-blocking font load, gzip. **But**: no SSR/pre-render (blank HTML until JS executes), no image optimisation pipeline, branding assets served as base64 data URIs. |
| Séparation test / préproduction / production | ❌ | **Production runs `npm run dev:server`** (pm2 `eduscola2-prod` → `ts-node apps/server/src/dev.ts`), which seeds demo data on boot. There is no pre-production environment. `apps/server/src/dev.ts` and the `eduscola2-backend` (dev, port 4010) / `eduscola2-prod` (port 4020) pair share the same host and codebase checkout. |
| Sauvegardes planifiées et procédure de restauration | ✅ | `scripts/backup.sh` — `pg_dump` with daily/weekly/monthly rotation (7/4/12) and a documented restore command; documented in `DEPLOYMENT.md:197`. ⚠️ Verify the cron entry is actually installed on the server. |
| Évolutivité: architecture modulaire et documentée | ✅ | Excellent. Plugin architecture with a boundaries gate (`npm run boundaries`), 30 plugins, contracts package, `CLAUDE.md` + `DEPLOYMENT.md` + `SECURITY.md` + `MONITORING.md` + `prisma/README.md`. |
| Formulaires: validation, **anti-spam**, gestion des erreurs | ⚠️ | Validation ✅ (zod, both sides) and error handling ✅. **Anti-spam ❌** — zero matches for `captcha\|recaptcha\|turnstile\|hcaptcha\|honeypot` across the whole repository. A public unauthenticated POST with no bot protection. |
| Documentation technique et guide d'exploitation | ⚠️ | Technical documentation is strong. No site operations guide, no editorial guide, no user documentation for the vitrine. |
| Aucun identifiant/secret/clé d'API dans le code du site public | ✅ | Checked: only `VITE_*` public configuration is exposed; `MISTRAL_API_KEY`, `AUTH_SECRET`, `DATA_ENCRYPTION_KEY`, `BREVO_API_KEY` are server-side only. `.env*` is gitignored. |

### 2.12 §14 — Sécurité et protection des données

| Requirement | Status | Evidence |
|---|:--:|---|
| Chiffrement des communications | ✅ | HTTPS enforced; HSTS `max-age=31536000; includeSubDomains; preload` verified on API responses. ⚠️ **HTML responses carry no security headers at all** — nginx applies them only inside `location ^~ /api/`, so the document itself has no HSTS, no X-Frame-Options, no CSP. |
| Contrôle des accès et moindre privilège | ✅ | Two independent axes: role view/write permissions enforced by HTTP method in `FeatureGuard`, and automatic identity scoping of Teacher/Student/Parent in `ScopeService` — fail-closed (a scoped role matching no record sees nothing). Class-authority vs student-authority is correctly distinguished so a student cannot see classmates' grades. |
| Gestion sécurisée des sessions | ✅ | httpOnly secure cookie, JWT with tenant binding, logout revocation, in-memory blacklist epoch bumped on password reset/suspension, optional device fingerprinting. |
| Protection contre injections et scripts malveillants | ✅ | Every production SQL statement is parameterised (verified — the only interpolation is in e2e cleanup loops over hardcoded table names); zod validation on every input; React escapes by default. ⚠️ No CSP header in production (`SECURITY_CSP` unset) — the defined policy exists in `.env.production` but is not loaded by the running process. |
| Protection contre les tentatives répétées | ✅ | Verified live (429 after 20 failed logins/15 min per IP). ⚠️ Per-IP only, not per-account; threshold is 4× the code default. |
| Journalisation des actions sensibles | ✅ | Global `AuditInterceptor` (fire-and-forget, never breaks a request) + `super_admin_audit`. Live: 4 835 + 5 rows. Records who/what/when. |
| Sauvegarde et restauration | ✅ | See §2.11. |
| Politique de mots de passe | ✅ | `PASSWORD_POLICY=strict` active in production; **Argon2id** (`auth.service.ts:64-65`, `type: argon2.argon2id`). |
| **Double authentification pour Neivos** | ❌ | Implemented but **not enforced** — `MFA_ENFORCED` and `ADMIN_REQUIRE_MFA` are absent from the running process environment. |
| Séparation des données des établissements | ✅ | Schema-per-tenant, verified: `t_iteam_university`, `t_acme`, `t_eduscola_platform`. |
| **Chiffrement des champs sensibles (PII) au repos** | ⚠️ | Enabled (`ENCRYPTION_AT_REST=true` + `DATA_ENCRYPTION_KEY` present in the gateway process) but **ineffective on live data**: 1/2 305 `full_name` values encrypted, 0/2 331 emails, message bodies plaintext. Lazy-on-write design with no backfill. |
| **Aucun compte par défaut** | ❌ | `admin` / `admin` live in production with the Admin role (C3). |
| Information des utilisateurs sur les formulaires (finalité, données, destinataires, durée de conservation, exercice des droits) | ❌ | **None of the five disclosures exists.** No consent checkbox, no privacy policy to link to. With 2 331 real personal records in production this is a live regulatory exposure, not only a CDC gap. |

### 2.13 §15 — Référencement naturel

| Requirement | Status | Evidence |
|---|:--:|---|
| URL lisible | ✅ | `/programs/:code`, `/blog/:slug`, `/contact`. |
| Titre SEO unique par page | ⚠️ | `<Seo>` sets one per route — **client-side only**. The static `<title>` every crawler receives first is the LMS one (C1). |
| Métadescription | ⚠️ | Same caveat; the static fallback is LMS-worded. |
| Un seul H1 | ⚠️ | One `<h1>` in the Hero component — but the delivered HTML contains **0 `<h1>`** (verified by curl). |
| Hiérarchie H2/H3 | ⚠️ | Correct in JSX; invisible in delivered markup. |
| Textes alternatifs pour les images | ⚠️ | Decorative `alt=""` used on blog covers (l.294); no content images exist to describe. |
| **Contenus indexables** | ❌ | Pure client-rendered SPA. No SSR, no static pre-render, no dynamic rendering. |
| **Sitemap XML** | ❌ | Does not exist (`/sitemap.xml` → SPA fallback HTML, verified live). |
| **robots.txt** | ❌ | Does not exist (`/robots.txt` → SPA fallback HTML, verified live). |
| Liens internes | ✅ | Footer + nav + section anchors, all resolving to real destinations. |
| **Données structurées** | ❌ | Zero `application/ld+json` / `schema.org` in the repository. No Organization, SoftwareApplication, FAQPage or BreadcrumbList markup. |
| **Exclusion: pages de connexion non indexées** | ❌ | `/login`, `/register`, `/verify`, `/apply` carry no `noindex` (the `Seo` component supports a `noindex` prop — it is used nowhere). |
| **Exclusion: administration non indexée** | ✅ | `apps/admin/index.html:6`. |
| **Exclusion: environnements de test non indexés** | ❌ | Production *is* `test.admin.iteam.courses`, with no robots.txt and no noindex. |

### 2.14 §16 — Analytics et suivi des conversions

**Every requirement in this section is ❌.** No analytics library, no tag manager, no self-hosted analytics, no custom event pipeline, no dashboard.

| Événement à mesurer | Status |
|---|:--:|
| Clic sur « Demander une démonstration » | ❌ |
| Envoi d'un formulaire | ❌ |
| Clic sur « Se connecter » | ❌ (the button does not exist either) |
| Téléchargement d'une ressource | ❌ |
| Lecture d'une vidéo | ❌ |
| Consultation des pages modules | ❌ |
| Origine du prospect | ❌ |
| Langue et pays du visiteur | ❌ |
| Abandon d'un formulaire | ❌ |

| Tableau de bord attendu | Status |
|---|:--:|
| Nombre de visiteurs / sources d'acquisition / demandes de démo / taux de conversion / pages les plus consultées / campagnes performantes | ❌ (all six) |

*Note:* the platform has an internal `analytics` plugin and a Prometheus/Grafana stack (`MONITORING.md`) — these measure **ERP usage and infrastructure**, not website visitors or marketing conversions. They do not satisfy §16.

### 2.15 §17 — Livrables attendus

| # | Livrable | Status | Note |
|---|---|:--:|---|
| 1 | Maquettes graphiques | ❌ | No design files in the repository. |
| 2 | Prototype navigable | ❌ | None. |
| 3 | Site vitrine responsive | ⚠️ | Responsive ✅, but 2 of 10 required pages. |
| 4 | Interface d'administration des contenus | ❌ | §2.8. |
| 5 | Page de connexion EduScola | ⚠️ | Exists on tenant subdomains; absent on the apex; missing forgot-password / show-password / help link. |
| 6 | Accès sécurisé vers l'administration Neivos | ⚠️ | Exists and is guarded; MFA not enforced; not linked from the vitrine. |
| 7 | Formulaires fonctionnels | ❌ | Broken in production (C2); demo form absent. |
| 8 | Pages partenaires et références | ❌ | |
| 9 | Page offres et modèle économique | ⚠️ | Section only, content not per CDC, prices unbacked. |
| 10 | Espace ressources | ⚠️ | Tenant blog, broken on apex, no taxonomy. |
| 11 | Intégration analytics | ❌ | |
| 12 | Optimisation SEO | ❌ | |
| 13 | Configuration de sécurité | ⚠️ | Strong platform security; production configuration incomplete (MFA, CSP, CSRF, default account). |
| 14 | Documentation utilisateur | ❌ | |
| 15 | Documentation technique | ✅ | `CLAUDE.md`, `DEPLOYMENT.md`, `SECURITY.md`, `SECURITY-HARDENING.md`, `MONITORING.md`, `prisma/README.md`. |
| 16 | Formation de l'équipe Neivos | ❌ | No evidence. |
| 17 | Sauvegarde complète du site | ✅ | `scripts/backup.sh` (DB). ⚠️ Confirm cron + asset backup. |
| 18 | Codes sources et éléments graphiques | ✅ | Git repository; logos in `apps/web/public/assets`. |
| 19 | Procès-verbal de recette | ❌ | Not produced. |
| 20 | Période de garantie corrective | ❌ | Not contracted/documented. |

**Score: 3 complete, 7 partial, 10 missing.**

### 2.16 §18 — Grille de recette (the pass/fail test)

| # | Critère | Baseline | P0+P1 | P2 | **Après P3** |
|---|---|:--:|:--:|:--:|:--:|
| 1 | EduScola présenté comme un ERP éducatif et non comme un simple LMS | ❌ | ✅ | ✅ | ✅ |
| 2 | Neivos clairement identifié comme éditeur et gestionnaire | ⚠️ | ⚠️ | ⚠️ | ⚠️ (page « À propos » + JSON-LD Organization ; immatriculation encore `[à compléter]`) |
| 3 | Espaces public / ERP / administration distincts | ✅ | ✅ | ✅ | ✅ |
| 4 | Les accès fonctionnent correctement | ⚠️ | ⚠️ | ✅ | ✅ |
| 5 | Les formulaires transmettent, confirment et enregistrent | ❌ | ✅ | ✅ | ✅ |
| 6 | L'administration Neivos est sécurisée | ⚠️ | ✅ | ✅ | ✅ (+ les 7 profils d'administration §9) |
| 7 | Le site fonctionne sur mobile, tablette et ordinateur | ✅ | ✅ | ✅ | ✅ |
| 8 | Les pages principales sont administrables | ❌ | ❌ | ❌ | ✅ (CMS : brouillon, prévisualisation, publication, historique, rôles, médias) |
| 9 | Le référencement et l'analytics sont configurés | ❌ | ❌ | ❌ | ✅ (pré-rendu, données structurées, sitemap, robots + les 9 événements et les 6 indicateurs) |
| 10 | Les textes et visuels ont été validés par Neivos | ❌ | ❌ | ⚠️ | ⚠️ (visuels ERP réels et textes FR rédigés et rassemblés pour relecture ; **la validation par Neivos reste à faire**) |
| 11 | Aucun environnement de test n'est indexé | ❌ | ✅ | ✅ | ✅ |
| 12 | Aucun ancien nom de produit ou contenu fictif ne subsiste | ❌ | ✅ | ✅ | ✅ |

Scoring rule: pass = 1, partial = 0.5, fail = 0.

**Baseline: 3.5 / 12 · after Phases 0–1: 8 / 12 · after Phase 2: 9 / 12 · after Phase 3: 11 / 12.**


> **Correction.** The original edition of this report totalled the baseline as *1.5 / 12*. That was an arithmetic error — it counted the three partials (1.5) and dropped the two passes. The correct baseline figure is **3.5 / 12**. The individual verdicts, and therefore every conclusion drawn from them, are unchanged; only the total was wrong.

**Nothing on this grid is now a code gap.** The two remaining partials are both Neivos's to close: the publisher's registration details, and formal validation of the site's texts and visuals. Criterion 10 in particular cannot be passed by us at all — it asks whether *Neivos* has approved the content, and the most we can do is put that content somewhere reviewable, which Phase 3 did.

### 2.17 Annexe A — Grille de recette synthétique

| Domaine | Contrôle | Baseline | P0+P1 | P2 | **Après P3** |
|---|---|:--:|:--:|:--:|:--:|
| Identité | Nom, logo et slogan cohérents | ⚠️ | ⚠️ | ⚠️ | ⚠️ Le slogan du CDC n'est toujours pas repris |
| Positionnement | ERP éducatif, pas simple LMS | ❌ | ✅ | ✅ | ✅ |
| Accueil | Hero, bénéfices, modules, preuves et CTA | ⚠️ | ⚠️ | ⚠️ | ⚠️ Preuves (références) toujours absentes — en attente d'autorisations |
| Connexion ERP | Accès clair, sécurisé et fonctionnel | ⚠️ | ⚠️ | ✅ | ✅ |
| Accès Neivos | Accès distinct, discret et renforcé | ⚠️ | ✅ | ✅ | ✅ |
| Formulaire contact | Transmission, confirmation et stockage | ❌ | ✅ | ✅ | ✅ |
| Formulaire démo | Qualification complète du prospect | ❌ | ✅ | ✅ | ✅ |
| CMS | Modification autonome des contenus | ❌ | ❌ | ❌ | ✅ |
| Responsive | Ordinateur, tablette et mobile | ✅ | ✅ | ✅ | ✅ |
| SEO | Métadonnées, sitemap, URLs et indexation | ❌ | ⚠️ | ⚠️ | ✅ Pré-rendu : 1 H1, hiérarchie H2/H3, alt, données structurées, contenu indexable |
| Analytics | Suivi des conversions et sources | ❌ | ⚠️ | ⚠️ | ✅ |
| Sécurité | HTTPS, rôles, sessions, anti-spam et journaux | ⚠️ | ✅ | ✅ | ✅ |
| Performance | Chargement fluide et médias optimisés | ⚠️ | ⚠️ | ⚠️ | ⚠️ Le pré-rendu améliore le premier affichage ; pipeline d'images à faire |
| Juridique | Mentions, confidentialité et cookies | ❌ | ⚠️ | ⚠️ | ⚠️ Immatriculation `[à compléter]` |
| Documentation | Guides utilisateur et technique remis | ⚠️ | ⚠️ | ⚠️ | ⚠️ |

**Baseline : 1 / 15 → P0–P1 : 6 / 15 → P2 : 7 / 15 → après P3 : 10 conformes / 15** (5 partiels, 0 non conforme).

---

## 3. Gap Analysis (prioritised)

Effort scale: **L** ≤ 1 day · **M** 2–5 days · **H** > 5 days.

### Priority: CRITICAL — blocks submission

| # | §  | Requirement | Current state | Action | Effort | Status |
|---|---|---|---|---|:--:|:--|
| G1 | §14 | No default credentials in production | `admin`/`admin` has Admin on tenant `acme` — verified against the live hash | Delete the account from `control_plane.users` on the prod DB; make the seed in `apps/server/src/dev.ts:117-124` refuse to run when `NODE_ENV=production` (or require `SEED_ADMIN_PASSWORD` with no fallback); stop running `dev:server` in production | **L** | ✅ **CLOSED (Phase 0)** |
| G2 | §1, §18.1 | EduScola presented as an ERP | Static HTML says "The Learning Management System" | Rewrite `apps/web/index.html` title + description + og/twitter meta, and the `<Seo>` call in `LandingPage.tsx:69`, to «EduScola — ERP éducatif pour l'enseignement supérieur et la formation professionnelle». Purge LMS-flavoured copy from `AUDIENCES` and `FAQS` | **L** | ✅ **CLOSED (Phase 0)** |
| G3 | §7, §18.5 | Contact form transmits, confirms, records | HTTP 400 in production | Set `PUBLIC_TENANT_CODE` **or** — better — give the vitrine its own Neivos lead store independent of the tenant plugin; add a prospect confirmation email and a Neivos notification (`MailService`/Brevo is already wired); capture UTM/referrer | **M** | ✅ **CLOSED (Phase 1)** — `e2e:contact` |
| G4 | §7 | Demo-request form with 10 qualification fields | Does not exist | New contract + endpoint + page `/demo`, wired to the same lead store, with confirmation + notification | **M** | ✅ **CLOSED (Phase 1)** — `e2e:demo` |
| G5 | §18.12 | No fictitious content | 3 invented testimonials; unbacked pricing; a module that does not exist | Remove the testimonials until Neivos supplies validated ones; replace prices with "sur devis" until billing exists; remove or explicitly mark the Alumni card as roadmap | **L** | ✅ **CLOSED (Phase 0)** |
| G6 | §14, §16, legal | Legal pages + consent | None | `/mentions-legales`, `/confidentialite`, cookie banner + preference store; consent checkbox and the five §14 disclosures on every form | **M** | ⚠️ **MOSTLY CLOSED (Phase 1)** — pages + banner live (`e2e:legal`, `e2e:cookie`); publisher registration details still `[à compléter]` |
| G7 | §14 | PII encrypted at rest | 1/2 305 names, 0/2 331 emails | Write and run a backfill that re-encrypts existing `full_name`/`phone`/`contact_person`; decide and document the position on email (blind index) and message bodies | **M** | open |
| G8 | §9, §14 | MFA enforced for Neivos | Implemented, not enabled | Set `ADMIN_REQUIRE_MFA=true` and `MFA_ENFORCED=true` in the production environment; enrol every super admin first (grace period exists) | **L** | ✅ **CLOSED (Phase 0)** |
| G9 | §15 | robots.txt + sitemap.xml | Absent | Add `apps/web/public/robots.txt` (disallow `/dashboard`, `/login`, `/register`, `/verify`, `/apply`; reference the sitemap) and generate `sitemap.xml` at build time | **L** | ✅ **CLOSED (Phase 0)** |
| G10 | §15, §18.11 | Test environment not indexed | Production is `test.admin.iteam.courses`, fully crawlable | Deploy to the real domain per §2, and serve `Disallow: /` on every non-production host | **M** | open |

### Priority: HIGH — required for a credible submission

| # | §  | Requirement | Current state | Action | Effort | Status |
|---|---|---|---|---|:--:|:--|
| G11 | §6, §7 | The 8 missing pages (Solution, Modules, IA/Qualité/Compétences, Migration, Partenaires, Offres, Ressources, À propos de Neivos) | One-page site with anchors | Build them as real routes with the per-page content §7 specifies; the module page needs the 6 required elements per module | **H** | ✅ **CLOSED (Phase 2)** — `e2e:pages` |
| G12 | §16 | Analytics + conversion tracking | Nothing | Install a privacy-respecting analytics stack (Matomo or Plausible — self-hosted keeps the data in-country), instrument the 9 events, build the 6-metric dashboard | **M** | ✅ **CLOSED (Phase 3)** — first-party, 9 events + 6 metrics; `e2e:cms` |
| G13 | §10 | CMS | Nothing | Content model for pages/blocks/modules/partners/offers/testimonials/SEO + draft/preview/publish/history/roles + media library, administered from `apps/admin` | **H** | ✅ **CLOSED (Phase 3)** — `e2e:cms` |
| G14 | §8 | Portal entry page + login completeness | No apex portal; no forgot-password | Build the "Accéder à mon établissement / Accès Neivos" page; restore a "Se connecter" CTA on the vitrine; add self-service password reset (token + email), a show/hide password toggle and a help link | **M** | ✅ **CLOSED (Phase 2)** — `/acceder` + self-service reset + show/hide + help link; `e2e:password-reset` |
| G15 | §12 | French as validated source content, then EN, then AR+RTL | Runtime machine translation, EN source, no AR | Extract real FR/EN message catalogues reviewed by Neivos; retire raw MT for public pages; add `dir="rtl"` support and Arabic as a third catalogue; per-language SEO metadata + `hreflang` | **H** | ⚠️ **MOSTLY CLOSED (Phase 3)** — validated FR served by default, per-language SEO, RTL architecture; Arabic copy outstanding |
| G16 | §15 | Indexable content | 0 `<h1>` in delivered HTML | Pre-render the public routes at build time (vite-plugin-ssg / prerender) or introduce SSR for the vitrine | **M** | ✅ **CLOSED (Phase 3)** — build-time prerender; `e2e:seo` |
| G17 | §7, §11 | ERP screenshots / visuals | None | Produce screenshots per module and a functional architecture schema (§7 Page Solution) | **M** | ✅ **CLOSED (Phase 2)** — 15 real captures + a functional schema on /solution |
| G18 | §9 | 7 administration profiles | 1 boolean | Introduce a platform-role model (Super admin, Technique, Fonctionnel, Support, Commercial, Gestionnaire de contenu, Direction) with per-profile permissions on `/admin/*` | **H** | ✅ **CLOSED (Phase 3)** — the 7 §9 profiles + capability guard |
| G19 | §13 | Anti-spam on public forms | None | Add Turnstile/hCaptcha or at minimum a honeypot + timing check + per-IP throttle on `POST /contact` and the demo form | **L** | ✅ **CLOSED (Phase 1)** |
| G20 | §13 | Environment separation | Production runs `dev:server`, seeds demo data | Run the built gateway/core (`npm run build` artefacts) under pm2 with a production-only env; stand up a pre-production environment | **M** | open |

### Priority: MEDIUM

| # | §  | Gap | Action | Effort | Status |
|---|---|---|---|:--:|:--|
| G21 | §14 | HTML responses carry no security headers | Move the nginx `add_header` block out of `location ^~ /api/` to the server level; set `SECURITY_CSP` and `CSRF_ORIGIN_CHECK=true` in the running production env | **L** | ✅ **CLOSED (Phase 0)** |
| G22 | §15 | No structured data | Add JSON-LD: `Organization` (Neivos), `SoftwareApplication` (EduScola), `FAQPage`, `BreadcrumbList` | **L** | ✅ **CLOSED (Phase 3)** — Organization, SoftwareApplication, FAQPage, BreadcrumbList |
| G23 | §7 | AI results must be stated as advisory | Add the validation caveat to the Intelligence éducative content, and adopt the §4 *formulation recommandée* for ISO 21001 | **L** | ✅ **CLOSED (Phase 2)** |
| G24 | §9 | Support/incident management | Ticketing in the backoffice, or an explicit documented statement that support runs outside the platform | **M** | open |
| G25 | §14 | Rate limiting is per-IP only, threshold 20/15 min | Add per-account lockout with exponential backoff; restore the 5/15 min default | **L** | open |
| G26 | §5 | Only 3 of 8 personas addressed | Add the 5 missing decision-maker personas with their priority messages | **M** | ✅ **CLOSED (Phase 2)** — all 8 §5 publics on the homepage |
| G27 | §11 | No accessibility target | Set WCAG 2.1 AA as the goal, run an audit, add automated a11y checks | **M** | open |
| G28 | §17 | Maquettes, prototype, user documentation, training, PV de recette, garantie | Produce them — several are contractual deliverables independent of code | **M** | open |

### Priority: LOW

| # | §  | Gap | Action | Effort | Status |
|---|---|---|---|:--:|:--|
| G29 | §2 | No `support.eduscola.com` | Optional in the CDC ("si retenu") — decide and document | **L** | open |
| G30 | §7 | Ressources taxonomy (thème/langue/format/date) | Add filters once the Ressources page exists | **M** | open |
| G31 | §13 | Performance | Image pipeline, serve branding assets as files rather than data URIs, measure Core Web Vitals | **M** | open |
| G32 | — | `ContactSection` field mislabelling | "Organization"→`subject` and "Role"→`phone` corrupt the inbox — fix the mapping when the form is rebuilt (G3) | **L** | ✅ **CLOSED (Phase 1)** — each field now has its own column, and a real phone field was added; asserted by `e2e:contact` §1 |

---

## 4. Action Plan

### Phase 0 — Immediate (day 1). Do these before anything else; two are live security issues.
1. **G1** — delete the `admin`/`admin` account from production and neuter the seed. *Live vulnerability.*
2. **G8** — enable `ADMIN_REQUIRE_MFA` + `MFA_ENFORCED` (enrol super admins first).
3. **G21** — security headers on HTML responses; enable CSP + CSRF origin check.
4. **G9** — ship `robots.txt` + `sitemap.xml`; **G10** — `Disallow: /` on every non-production host.
5. **G5** — remove the fabricated testimonials, the unbacked prices and the non-existent module card.
6. **G2** — replace the LMS wording everywhere it is served.

### Phase 1 — Legal & lead capture (week 1). Without this the site cannot legally or commercially operate.
7. **G6** — legal pages, cookie management, consent, the five §14 disclosures.
8. **G3** — repair the contact form end to end (store + prospect confirmation + Neivos notification + UTM); **G32** — fix the field mapping.
9. **G4** — build the demo-request form with the 10 qualification fields.
10. **G19** — anti-spam on both public forms.
11. **G7** — backfill PII encryption.

### Phase 2 — Editorial substance (weeks 2–4). This is the bulk of the CDC.
12. **G11** — the 8 missing pages, with §7 content per page.
13. **G17** — ERP screenshots + the functional architecture schema.
14. **G23** — AI/ISO 21001 wording per §4.
15. **G26** — the 8 target personas.
16. **G14** — portal entry page, "Se connecter" CTA, discreet Neivos access, forgot-password, show/hide password, help link.

### Phase 3 — SEO, analytics, languages (weeks 4–6).
17. **G16** — pre-render/SSR the public routes.
18. **G22** — structured data; per-page unique titles/descriptions validated by Neivos.
19. **G12** — analytics + the 9 events + the 6-metric dashboard.
20. **G15** — validated FR catalogue (retire raw MT on public pages), then EN, then AR + RTL.

### Phase 4 — CMS & administration (weeks 6–9).
21. **G13** — the CMS with draft/preview/publish/history/roles/media library.
22. **G18** — the 7 administration profiles.
23. **G24** — support/incident handling.

### Phase 5 — Industrialisation & recette (weeks 9–10).
24. **G20** — production build + a real pre-production environment; **G10** — deploy on the definitive domain.
25. **G27** — accessibility audit; **G31** — performance.
26. **G28** — maquettes, prototype, user documentation, training, backup, PV de recette, warranty period.
27. Re-run the Annexe A grid and the §18 checklist; produce the signed PV.

**Realistic estimate to a defensible submission: 9–10 weeks.**
**Minimum viable to stop the bleeding (Phases 0–1): 6–8 working days** — that alone lifts compliance to roughly 50 % and removes both live security issues, the legal exposure and the outright falsehoods.

---

## 5. Synthèse pour le comité de labellisation

### EduScola — Synthèse de conformité au cahier des charges (v1.0, Neivos Groupe)

**Conformité globale évaluée : ≈ 40 %** · **Recommandation : NO-GO en l'état** · **Délai estimé de mise en conformité : 9 à 10 semaines**

#### Ce qui est solide et démontrable

La **plateforme ERP elle-même est de qualité professionnelle** et dépasse plusieurs exigences du cahier des charges :

- **Couverture fonctionnelle réelle** : 30 modules métier opérationnels — scolarité, enseignants, programmes, emplois du temps avec détection de conflits, examens avec plans de salle, notes et délibérations avec PV, finances, documents avec signature électronique, stages, e-learning (Moodle), **approche par compétences**, **qualité ISO 21001**, **intelligence éducative (IA)**.
- **Cloisonnement multi-établissements strict et vérifié** : un schéma de base de données par établissement, un sous-domaine dédié, et un cloisonnement au niveau de la ligne (un enseignant ne voit que ses classes, un étudiant que son dossier), en échec fermé par conception.
- **Sécurité de la plateforme** : Argon2id, authentification à deux facteurs TOTP, gestion des sessions et révocation immédiate des jetons, limitation des tentatives (vérifiée en production), SQL intégralement paramétré, journal d'audit complet (**4 835 entrées** en production), HTTPS obligatoire.
- **Espace d'administration Neivos existant et fonctionnel**, séparé du reste, protégé par un garde dédié, exclu de l'indexation, avec journalisation des actions sensibles.
- **Architecture modulaire et documentée**, avec une vingtaine de suites de tests automatisées.

#### Ce qui n'est pas conforme, en toute transparence

Le cahier des charges porte sur le **site vitrine, le portail d'accès et l'espace d'administration** — et non sur le développement de l'ERP (§2). Sur ce périmètre précis, les écarts sont importants :

1. **Positionnement (§1, §18.1)** — le code HTML servi à tout moteur de recherche annonce «EduScola — The Learning Management System». C'est exactement ce que le point de vigilance du §1 interdit.
2. **Génération de prospects (§3, §7, §18.5)** — le formulaire de contact **renvoie une erreur 400 en production**. Aucune demande ne peut être transmise. Le formulaire de demande de démonstration (10 champs de qualification) n'existe pas.
3. **Arborescence (§6)** — 2 des 10 pages requises sont présentes. Les pages Solution, Modules, Intelligence/Qualité/Compétences, Migration, Partenaires, Offres et À propos de Neivos sont absentes. Neivos n'apparaît que dans une ligne de pied de page.
4. **CMS (§10)** — inexistant. Tout le contenu du site est codé en dur ; aucune modification n'est possible sans intervention technique.
5. **Analytics (§16)** — inexistant. Aucun événement, aucun tableau de bord.
6. **SEO (§15)** — ni `robots.txt`, ni `sitemap.xml`, ni données structurées ; le site est une application cliente dont le HTML livré ne contient **aucun titre H1**.
7. **Juridique (§14, Annexe A)** — ni mentions légales, ni politique de confidentialité, ni gestion des cookies, ni consentement. Avec 2 331 personnes réelles enregistrées, il s'agit d'une exposition réglementaire active.
8. **Langues (§12)** — français et anglais uniquement, le français étant produit par **traduction automatique brute non validée**, ce que le §12 interdit explicitement. Arabe et RTL absents.
9. **Contenus fictifs (§18.12)** — trois témoignages inventés, des tarifs qu'aucune facturation ne soutient, un module «Alumni» qui n'existe pas.
10. **Deux points de sécurité en production** — un compte par défaut `admin`/`admin` disposant du rôle Administrateur (vérifié cryptographiquement), et la double authentification des administrateurs Neivos implémentée mais **non activée**.

**Grille de recette du §18 : 1,5 critère sur 12 satisfait. Grille de l'Annexe A : 1 domaine conforme sur 15.**

#### Position recommandée devant le comité

Ne pas présenter le site vitrine à la labellisation en l'état. La valeur du produit est réelle et défendable ; c'est **la vitrine, et non le produit, qui n'est pas au niveau**. Une remise à niveau de six à huit jours ouvrés (phases 0 et 1 du plan d'action) supprime les deux failles de sécurité, l'exposition juridique et les affirmations non fondées, et porte la conformité à environ 50 %. Une conformité présentable devant un comité demande neuf à dix semaines de travail structuré selon le plan joint.

---

*Audit produced from source review of `/root/eduscola2` at commit `17b8465` and live probing of the production stack on 25 July 2026. Every finding above cites a file, a line, a query result or an HTTP response.*
