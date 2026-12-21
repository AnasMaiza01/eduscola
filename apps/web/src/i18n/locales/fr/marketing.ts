/**
 * VALIDATED French for the public site (cahier des charges §12).
 *
 * Every entry here was WRITTEN, not machine-translated. §12 forbids publishing
 * raw machine output without validation, so nothing reaches this file from an
 * API — a string is either in here, deliberately, or the page shows the English
 * source.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  ⚠  THIS COPY STILL NEEDS NEIVOS'S SIGN-OFF BEFORE THE SITE GOES PUBLIC.
 * ─────────────────────────────────────────────────────────────────────────────
 * §18 criterion 10 asks whether «les textes et visuels ont été validés par
 * Neivos», and that is not a question code can answer. What this file gives them
 * is something concrete to validate: the commercial wording of the whole
 * navigable surface, in one reviewable place, instead of a page-by-page hunt
 * through JSX.
 *
 * SCOPE — the critical surface, deliberately:
 *   navigation and footer · every page title, eyebrow and introduction · every
 *   section heading · every call to action · form labels and buttons · the
 *   module catalogue's titles.
 * Long body paragraphs are NOT all covered yet; `coverageFor()` measures exactly
 * how much is, and the language switcher hides a locale that falls below the
 * publishable threshold rather than shipping a half-French page.
 *
 * KEYS ARE THE ENGLISH SOURCE STRINGS, verbatim. That makes an entry
 * self-documenting and a mismatch obvious, and it means adding a translation
 * never requires touching the page. It also means CHANGING ENGLISH COPY ORPHANS
 * ITS TRANSLATION — the e2e gate reports coverage, so an orphan shows up as a
 * drop rather than as silent English on a French page.
 */
const marketing = {
  // ── navigation, chrome, calls to action ──────────────────────────────────
  Solution: 'Solution',
  Offers: 'Offres',
  Resources: 'Ressources',
  Contact: 'Contact',
  Apply: 'Candidater',
  'Sign in': 'Se connecter',
  'Request a demonstration': 'Demander une démonstration',
  'Request a proposal': 'Demander une proposition',
  'Ask a question': 'Poser une question',
  'Start your institution': 'Créer votre établissement',
  'Create your institution': 'Créer mon établissement',
  'Ready now? Create your institution': 'Prêt à démarrer ? Créez votre établissement',
  'Choose this plan': 'Choisir cette formule',
  'Open your institution on EduScola': 'Ouvrez votre établissement sur EduScola',
  'Choose a plan, pay online and your workspace is ready in minutes. A demonstration stays available if you prefer to see it first.': 'Choisissez une formule, payez en ligne et votre espace est prêt en quelques minutes. Une démonstration reste possible si vous préférez découvrir la plateforme d’abord.',
  'Three offers sized by the shape of the institution rather than by a feature count, and four things that make up the cost of a deployment. Each one is a monthly or annual subscription, paid online.': 'Trois offres dimensionnées selon la forme de l’établissement plutôt que selon un nombre de fonctionnalités, et quatre composantes qui font le coût d’un déploiement. Chacune est un abonnement mensuel ou annuel, payé en ligne.',
  'How subscribing works': 'Comment s’abonner',
  'Create your institution, confirm your email address and pay securely with Stripe. Your workspace is created as soon as the payment is confirmed, and you sign in with the password you chose.': 'Créez votre établissement, confirmez votre adresse email et payez en toute sécurité avec Stripe. Votre espace est créé dès que le paiement est confirmé, et vous vous connectez avec le mot de passe choisi.',
  'Data migration, training and specific developments are agreed separately. Ask for a demonstration if you want to discuss them first.': 'La migration des données, la formation et les développements spécifiques sont convenus séparément. Demandez une démonstration si vous souhaitez en discuter au préalable.',
  'A deployment is not only a subscription. These are the four components; the price above is the SaaS subscription.': 'Un déploiement n’est pas seulement un abonnement. Voici ses quatre composantes ; le prix ci-dessus est l’abonnement SaaS.',
  'Create your organization': 'Créer votre organisation',
  'Contact us': 'Nous contacter',
  // Header group triggers. Short on purpose: they sit in a tight bar, and
  // each must predict its contents (see SiteHeader.tsx).
  About: 'À propos',
  More: 'Plus',
  Overview: 'Présentation',
  Explore: 'Explorer',
  'Get started': 'Commencer',
  Legal: 'Mentions légales',
  'About Neivos': 'À propos de Neivos',
  'Partners & references': 'Partenaires et références',
  'Migration & integration': 'Migration et intégration',
  'Intelligence, quality & competencies': 'Intelligence, qualité et compétences',
  'Educational ERP for higher education and vocational training: academic, administrative, financial and decision-making management in one place.':
    'ERP éducatif pour l’enseignement supérieur et la formation professionnelle : gestion académique, administrative, financière et décisionnelle en un seul endroit.',
  Menu: 'Menu',
  'by Neivos': 'par Neivos',

  // ── homepage, §7 zoning ───────────────────────────────────────────────────
  // The slogan and the hero wording come from the cahier des charges itself
  // (its cover page, and §7 Zone 2's «titre proposé» / «texte proposé») — so
  // the French here is the CDC's own, not a translation of our English.
  'More than an ERP, an intelligent assistant for education':
    'Plus qu’un ERP, un assistant intelligent pour l’éducation',
  // Co-branding pill, ADDITIVE above the CDC slogan — see LandingPage.tsx's own
  // comment on why it is a separate string rather than folded into it.
  'Engineered by Neivos Groupe': 'Conçu par Neivos Groupe',
  'EduScola brings student administration, teaching, online learning, quality, competencies and decision support together in an ERP designed for higher education and vocational training.':
    'EduScola centralise la scolarité, la pédagogie, l’enseignement en ligne, la qualité, les compétences et l’aide à la décision dans un ERP conçu pour l’enseignement supérieur et la formation professionnelle.',
  "Built on Neivos Groupe's own microservices architecture and AI practice, from the ground up for enterprise-scale institutions.":
    'Conçu sur l’architecture microservices et l’expertise en intelligence artificielle de Neivos Groupe, pensé dès l’origine pour les établissements à grande échelle.',
  'Discover the solution': 'Découvrir la solution',
  'Sign in to EduScola': 'Se connecter à EduScola',
  'Higher education and vocational training · One isolated space per institution · 14 modules in production':
    'Enseignement supérieur et formation professionnelle · Un espace cloisonné par établissement · 14 modules en production',

  'The starting point': 'Le point de départ',
  'What institutions tell us': 'Ce que les établissements nous disent',
  'Seven problems, in almost every conversation. They are symptoms of one cause: the information lives in as many places as there are services.':
    'Sept problématiques, dans presque chaque échange. Ce sont les symptômes d’une même cause : l’information vit dans autant d’endroits qu’il y a de services.',
  'Data scattered across spreadsheets, with no authoritative copy':
    'Dispersion des données et dépendance aux fichiers Excel',
  'No visibility on performance or on the risks building up':
    'Manque de visibilité sur les performances et les risques',
  'Coordination between services done by email and corridor':
    'Difficultés de coordination entre les services',
  'Teaching tools disconnected from the academic record':
    'Outils pédagogiques non connectés au dossier académique',
  'A competency approach that is documented but not operated':
    'Complexité de l’approche par compétences',
  'Quality follow-up assembled by hand before each audit':
    'Lourdeur du suivi qualité',
  'The fear of losing years of data in a migration':
    'Crainte de perdre les données lors d’une migration',

  'Your existing data should not become an obstacle to your digital transformation':
    'Vos anciennes données ne doivent pas devenir un obstacle à votre transformation numérique',
  'Migration is treated as a project with its own stages and its own acceptance, not as a data load performed the weekend before go-live. The previous system stays available until your teams have validated the result.':
    'La migration est traitée comme un projet, avec ses étapes et sa recette, et non comme un chargement de données effectué le week-end précédant la mise en production. L’ancien système reste disponible jusqu’à la validation par vos équipes.',
  'See the migration journey': 'Voir le parcours de migration',
  'Analysis of the existing data': 'Analyse des données existantes',
  'Preparation and cleaning': 'Préparation et nettoyage',
  'Migration tests': 'Tests de migration',
  'Validation by the institution': 'Validation avec l’établissement',
  'Progressive deployment': 'Déploiement progressif',
  'Training and support': 'Formation et accompagnement',

  Proof: 'Preuves',
  'References and partners': 'Références et partenaires',
  'Institutions and partners are named here once they have authorised it in writing.':
    'Les établissements et partenaires sont nommés ici une fois leur autorisation écrite obtenue.',
  'No reference is published yet. Rather than fill this section with placeholder logos, it stays empty until there is something real to put in it.':
    'Aucune référence n’est encore publiée. Plutôt que de remplir cette section de logos fictifs, elle reste vide tant qu’il n’y a rien de réel à y mettre.',
  'About our partnerships': 'En savoir plus sur nos partenariats',

  // ── page: Solution ────────────────────────────────────────────────────────
  'The solution': 'La solution',
  'One system for the whole institution': 'Un seul système pour tout l’établissement',
  'EduScola brings academic, administrative, pedagogical, financial and quality management into a single platform, so that the same fact is recorded once and read everywhere it matters.':
    'EduScola réunit la gestion académique, administrative, pédagogique, financière et qualité dans une seule plateforme : une information est saisie une fois et lue partout où elle compte.',
  'Who it is for': 'À qui s’adresse EduScola',
  'What it resolves': 'Quels problèmes sont résolus',
  'How the modules communicate': 'Comment les modules communiquent',
  'One record, one place': 'Une donnée, un seul endroit',
  'Steering the institution': 'Le pilotage de l’établissement',
  'Universities and faculties': 'Universités et facultés',
  'Private higher education': 'Enseignement supérieur privé',
  'Vocational training centres': 'Centres de formation professionnelle',
  'Centralised, not duplicated': 'Centralisé, non dupliqué',
  'Isolated per institution': 'Cloisonné par établissement',
  'Access by function': 'Accès selon la fonction',
  'Questions the platform answers directly': 'Les questions auxquelles la plateforme répond directement',
  'And what that changes': 'Ce que cela change',
  'See what each module does': 'Découvrir chaque module',
  'Functional schema: every actor reads from and writes to the same institutional record.':
    'Schéma fonctionnel : chaque acteur lit et écrit dans le même dossier institutionnel.',
  'Shared record': 'Dossier partagé',
  'Executive management': 'Direction générale',
  'Programme coordinators': 'Responsables pédagogiques',
  'Quality officers': 'Responsables qualité',
  'Partner companies': 'Entreprises partenaires',

  // ── page: Modules ─────────────────────────────────────────────────────────
  'Functional coverage': 'Couverture fonctionnelle',
  'Main features': 'Principales fonctionnalités',
  'Expected benefits': 'Bénéfices attendus',
  'Users concerned': 'Utilisateurs concernés',
  'See this module in a demonstration': 'Voir ce module en démonstration',
  'On the roadmap': 'Dans la feuille de route',
  'Screenshot to come for this module.': 'Capture d’écran à venir pour ce module.',
  'No screenshot: this module is not in production yet.':
    'Aucune capture d’écran : ce module n’est pas encore en production.',
  'Student records': 'Scolarité et dossiers étudiants',
  'Courses and programmes': 'Matières et programmes',
  'Planning and timetables': 'Planification et emplois du temps',
  'Assessment and deliberation': 'Évaluation et délibération',
  Examinations: 'Examens',
  Finance: 'Finances',
  'Competency framework': 'Approche par compétences',
  'Quality and accreditation': 'Qualité et accréditation',
  'Educational intelligence': 'Intelligence éducative',
  'Internships and company relations': 'Stages et relations entreprises',
  'Alumni and employability': 'Diplômés et insertion professionnelle',

  // ── page: Intelligence, quality, competencies ────────────────────────────
  Differentiators: 'Différenciateurs',
  'Educational intelligence, quality and competencies': 'Intelligence éducative, qualité et compétences',
  "Three capabilities that separate an educational ERP from a school administration tool: a competency approach that is actually operated, a quality system aligned with ISO 21001, and analysis over the institution's own data.":
    'Trois capacités qui distinguent un ERP éducatif d’un simple outil d’administration scolaire : une approche par compétences réellement opérée, un système qualité aligné sur l’ISO 21001, et une analyse portant sur les données propres de l’établissement.',
  'The competency approach': 'L’approche par compétences',
  'A competency framework is easy to write and hard to run. The difference is whether competencies are attached to the teaching that develops them and assessed alongside the marks.':
    'Un référentiel de compétences est facile à rédiger et difficile à exploiter. Ce qui fait la différence, c’est que les compétences soient rattachées aux enseignements qui les développent et évaluées aux côtés des notes.',
  'Competency reference frameworks maintained by the institution': 'Référentiels de compétences tenus à jour par l’établissement',
  'Mapping between competencies and programmes': 'Correspondance entre compétences et programmes',
  'Association of competencies with teaching units': 'Association des compétences aux unités d’enseignement',
  'Assessment by competency, alongside conventional marks': 'Évaluation par compétence, aux côtés des notes classiques',
  'Attainment tracking per student, with the gaps made visible': 'Suivi de l’acquisition par étudiant, avec les écarts rendus visibles',
  'Why it matters at accreditation': 'Pourquoi cela compte lors de l’accréditation',
  'An assessor does not ask whether you have a framework: they ask for evidence that a named student attained a named competency through a named teaching unit. That chain is the thing most institutions cannot produce, and it is what this module records as a by-product of normal assessment.':
    'Un évaluateur ne demande pas si vous disposez d’un référentiel : il demande la preuve qu’un étudiant nommé a acquis une compétence nommée à travers un enseignement nommé. C’est cette chaîne que la plupart des établissements ne peuvent pas produire, et c’est ce que ce module enregistre comme sous-produit de l’évaluation courante.',
  'Quality and ISO 21001': 'Qualité et ISO 21001',
  'Quality follow-up usually gets assembled in the fortnight before an audit, from documents scattered across services. It works, once, and then has to be done again.':
    'Le suivi qualité est généralement assemblé dans les quinze jours précédant un audit, à partir de documents dispersés entre les services. Cela fonctionne, une fois, puis il faut tout recommencer.',
  'Tracking of quality objectives': 'Suivi des objectifs qualité',
  'Documentary management': 'Gestion documentaire',
  'Quality indicators and their history': 'Indicateurs qualité et leur historique',
  'Preparation of internal audits': 'Préparation des audits internes',
  'Follow-up of non-conformities': 'Suivi des non-conformités',
  'Improvement plans with a history of actions taken': 'Plans d’amélioration avec historique des actions menées',
  'What EduScola claims, precisely': 'Ce qu’EduScola affirme, précisément',
  'EduScola assists institutions in structuring their documentation, monitoring indicators, identifying gaps and preparing their quality process in accordance with ISO 21001. It does not certify an institution, and it does not replace quality experts or pedagogical managers.':
    'EduScola aide les établissements à structurer leur documentation, à suivre leurs indicateurs, à identifier les écarts et à préparer leur démarche qualité conformément à l’ISO 21001. La plateforme ne certifie pas un établissement et ne remplace ni les experts qualité ni les responsables pédagogiques.',
  // 'Educational intelligence' (section title) is already translated above (page: Modules).
  "Analysis runs over the institution's own records (its marks, its attendance, its cohorts) rather than over a general model of what students elsewhere do.":
    'L’analyse porte sur les données propres de l’établissement (ses notes, son assiduité, ses promotions) et non sur un modèle général du comportement d’étudiants ailleurs.',
  'Performance analysis': 'Analyse des performances',
  'Academic results examined by cohort, module and period, with the comparisons a coordinator would otherwise build by hand.':
    'Résultats académiques examinés par promotion, module et période, avec les comparaisons qu’un responsable pédagogique devrait sinon construire à la main.',
  'Trends and risk': 'Tendances et situations à risque',
  'Identification of trends across periods, and detection of situations that resemble those which previously ended in failure or withdrawal.':
    'Identification des tendances d’une période à l’autre, et détection des situations qui ressemblent à celles ayant précédemment mené à un échec ou un abandon.',
  'Recommended actions': 'Recommandations d’actions',
  "Suggested interventions and an assistant that answers questions about the institution's own data, as support for a decision, never as the decision.":
    'Interventions suggérées et un assistant qui répond aux questions portant sur les données propres de l’établissement, en aide à la décision, jamais en tant que décision.',
  'Results are an aid to analysis, not a decision': 'Les résultats sont une aide à l’analyse, pas une décision',
  'Everything produced by the educational-intelligence module (analyses, risk detection and recommendations) constitutes decision support and remains subject to validation by the responsible staff of the institution. No academic, disciplinary or administrative decision is taken automatically, and no recommendation is applied without a human acting on it.':
    'Tout ce que produit le module d’intelligence éducative (analyses, détection des risques et recommandations) constitue une aide à la décision et reste soumis à la validation des responsables compétents de l’établissement. Aucune décision académique, disciplinaire ou administrative n’est prise automatiquement, et aucune recommandation n’est appliquée sans l’intervention d’une personne.',

  // ── page: Migration ───────────────────────────────────────────────────────
  'Migration and integration': 'Migration et intégration',
  'Your existing data should not block your transformation':
    'Vos anciennes données ne doivent pas devenir un obstacle à votre transformation numérique',
  'The migration journey': 'Le parcours de migration',
  'Where the data comes from': 'D’où proviennent les données',
  Integrations: 'Intégrations',
  Diagnosis: 'Diagnostic',
  Preparation: 'Préparation',
  'Pilot migration': 'Migration pilote',
  Validation: 'Validation',
  'Switch-over': 'Bascule',
  Support: 'Accompagnement',
  'Available today': 'Disponible aujourd’hui',
  'On the roadmap, not available today': 'Dans la feuille de route, non disponible aujourd’hui',
  'Excel and CSV files': 'Fichiers Excel et CSV',
  'Legacy databases': 'Anciennes bases de données',
  'Existing ERP systems': 'ERP existants',
  'Learning management systems': 'Plateformes d’apprentissage (LMS)',
  'Student administration software': 'Logiciels de scolarité',
  'Internal applications': 'Applications internes',
  'Financial systems': 'Systèmes financiers',

  // ── page: Partners ────────────────────────────────────────────────────────
  'Partners and references': 'Partenaires et références',
  'Who we work with': 'Avec qui nous travaillons',
  'Types of partner': 'Types de partenaires',
  References: 'Références',
  'Becoming a partner': 'Devenir partenaire',
  'User and pilot institutions': 'Établissements utilisateurs et pilotes',
  'Academic partners': 'Partenaires académiques',
  'Technology partners': 'Partenaires technologiques',
  'Research laboratories': 'Laboratoires de recherche',
  'Quality experts and support bodies': 'Experts qualité et organismes d’accompagnement',
  'No reference is published on this page yet': 'Aucune référence n’est encore publiée sur cette page',

  // ── page: Offers ──────────────────────────────────────────────────────────
  'Offers and commercial model': 'Offres et modèle économique',
  'The three offers': 'Les trois offres',
  'What makes up the cost': 'Ce qui compose le coût',
  'How pricing is established': 'Comment le tarif est établi',
  'On quote': 'Sur devis',
  'Established with you, according to size and scope': 'Établi avec vous, selon la taille et le périmètre',
  'Most institutions': 'La plupart des établissements',
  Starter: 'Starter',
  Professional: 'Professionnel',
  Enterprise: 'Entreprise',
  'Small structures': 'Petites structures',
  'Structured institutions': 'Établissements structurés',
  'Large structures and groups': 'Grandes structures et groupes',
  'Included in every offer': 'Inclus dans toutes les offres',
  'These are not sold by tier. They carry no subscription gate in the product, so a Starter institution has exactly the same access to them as an Enterprise one.':
    'Ces éléments ne sont pas vendus par palier. Ils ne portent aucune restriction d’abonnement dans le produit : un établissement en offre Starter y accède exactement comme un établissement en offre Entreprise.',
  'Unlimited students': 'Étudiants illimités',
  'Up to {count} students': 'Jusqu’à {count} étudiants',
  'Unlimited teachers and classes': 'Enseignants et classes en nombre illimité',
  'Everything in Starter': 'Tout le contenu de l’offre Starter',
  'Everything in Professional': 'Tout le contenu de l’offre Professionnel',

  // offer positioning
  'The registry and the money basics: students, teachers, the curriculum and what each student has paid, properly kept.':
    'Le registre et l’essentiel financier : étudiants, enseignants, le cursus et ce que chaque étudiant a réglé, tenus correctement.',
  'Everything an institution needs to assess: marks, examinations, attendance and the records that come out of them.':
    'Tout ce qu’il faut pour évaluer : notes, examens, assiduité et les dossiers qui en découlent.',
  'Quality, competencies, educational intelligence, the portals and the whole finance suite, with reinforced support.':
    'Qualité, compétences, intelligence pédagogique, les portails et l’ensemble de la suite financière, avec un accompagnement renforcé.',

  // offer capabilities (Essential)
  'Student registry with the full record': 'Registre des étudiants avec le dossier complet',
  'Teacher registry': 'Registre des enseignants',
  'Classes and cohorts': 'Classes et promotions',
  'Programmes and filières': 'Programmes et filières',
  'Units and modules: the study plan': 'Unités et modules : le plan d’études',
  Courses: 'Cours',
  'Student fees, receipts and invoices': 'Frais de scolarité, reçus et factures',

  // offer capabilities (Professional)
  'Marks, averages and per-class grading formulas': 'Notes, moyennes et formules de calcul par classe',
  'Examinations, exam sittings and seating plans': 'Examens, épreuves et plans de placement',
  'Attendance registers': 'Registres d’assiduité',
  'Transcripts (relevés de notes)': 'Relevés de notes',
  'Student complaints (réclamations)': 'Réclamations des étudiants',
  'Institution statistics: enrolments, teaching, marks, attendance and fees': "Statistiques de l'établissement : effectifs, enseignement, notes, assiduité et frais",
  'Jury deliberation, decisions and printable PV': 'Délibération du jury, décisions et PV imprimables',

  // offer capabilities (Institutional)
  'Teacher, student and parent portals, grantable tab by tab':
    'Portails enseignant, étudiant et parent, attribuables onglet par onglet',
  'Timetable builder with conflict detection': 'Constructeur d’emploi du temps avec détection des conflits',
  'Admissions and the applicant pipeline': 'Admissions et suivi des candidatures',
  'Internships (stages): supervisors, reports and evaluations':
    'Stages : encadrants, rapports et évaluations',
  'Document catalogue, requests and parent e-signature':
    'Catalogue de documents, demandes et signature électronique des parents',
  'Teacher fees computed from delivered sessions': 'Honoraires enseignants calculés à partir des séances effectuées',
  'Caisse: expenses, cash register and instalment plans': 'Caisse : dépenses, registre et échéanciers',
  'Course materials': 'Supports de cours',
  'Analytics dashboards, global search and the AI assistant':
    'Tableaux de bord analytiques, recherche globale et assistant IA',
  'ISO 21001 quality management': 'Management de la qualité ISO 21001',
  'Competency frameworks and assessment': 'Référentiels de compétences et évaluation',
  'Institution blog': 'Blog de l’établissement',
  'Public contact inbox': 'Boîte de réception des demandes de contact',
  'Reinforced support and accompaniment': 'Support et accompagnement renforcés',

  // included in every offer
  'Internal messaging between staff, teachers and students':
    'Messagerie interne entre administration, enseignants et étudiants',
  'Notifications and the institution calendar': 'Notifications et calendrier de l’établissement',
  'Audit trail of every change, with error reporting':
    'Journal d’audit de chaque modification, avec remontée des erreurs',
  'Single sign-on (Google, Microsoft) and Microsoft 365 provisioning, activated per deployment':
    'Authentification unique (Google, Microsoft) et provisionnement Microsoft 365, activés selon le déploiement',
  'Problem reporting from inside the application': 'Signalement de problème depuis l’application',
  'Institution branding: logo, colours and a white-labelled sign-in page':
    'Identité visuelle de l’établissement : logo, couleurs et page de connexion en marque blanche',
  'Roles and permissions, defined per institution': 'Rôles et permissions, définis par établissement',
  'An isolated database schema per institution': 'Un schéma de base de données isolé par établissement',

  Implementation: 'Frais d’implémentation',
  'SaaS subscription': 'Abonnement SaaS',
  'Support and accompaniment': 'Services d’accompagnement',
  'Specific developments': 'Développements spécifiques',

  // ── page: Resources ───────────────────────────────────────────────────────
  'Guides, articles and case studies': 'Guides, articles et études de cas',
  Browse: 'Parcourir',
  Format: 'Format',
  'All formats': 'Tous les formats',
  'All themes': 'Tous les thèmes',
  'All languages': 'Toutes les langues',
  'Articles and news': 'Articles et actualités',
  'Guides and white papers': 'Guides et livres blancs',
  'Case studies': 'Études de cas',
  'Videos and demonstrations': 'Vidéos et démonstrations',
  'Competency approach': 'Approche par compétences',
  'Digital transformation': 'Transformation numérique',
  Migration: 'Migration',
  'Newest first': 'Plus récents d’abord',
  'Oldest first': 'Plus anciens d’abord',
  'The resource library is being built': 'La bibliothèque de ressources est en cours de constitution',
  'Nothing matches those filters yet': 'Aucune ressource ne correspond encore à ces filtres',

  // ── page: About Neivos ────────────────────────────────────────────────────
  'The publisher': 'L’éditeur',
  'Mission and vision': 'Mission et vision',
  Mission: 'Mission',
  Vision: 'Vision',
  Commitments: 'Engagements',
  'Founding team and expertise': 'Équipe fondatrice et expertises',
  'Partners and engagements': 'Partenaires et engagements',
  'Legal and commercial contact': 'Coordonnées légales et commerciales',
  Commercial: 'Commercial',
  'Company details': 'Informations sur la société',
  Company: 'Dénomination sociale',
  'Legal form': 'Forme juridique',
  Registration: 'Immatriculation',
  'Registered office': 'Siège social',
  'Full legal notice': 'Mentions légales complètes',
  'See the partners page': 'Voir la page partenaires',
  'Team profiles are not published here yet': 'Les profils de l’équipe ne sont pas encore publiés',
  'The company history is not published here yet': 'L’historique de la société n’est pas encore publié',

  // ── contact and demo forms ────────────────────────────────────────────────
  'Get in touch': 'Nous contacter',
  Email: 'Adresse électronique',
  Organization: 'Organisation',
  Role: 'Fonction',
  'Send message': 'Envoyer le message',
  'Sending…': 'Envoi en cours…',
  'Message sent': 'Message envoyé',
  'Send another message': 'Envoyer un autre message',
  '(optional)': '(facultatif)',
  'Based in': 'Basé en',
  'Looking for a demonstration?': 'Vous souhaitez une démonstration ?',
  'Request received': 'Demande reçue',
  'Your institution': 'Votre établissement',
  'What you are looking for': 'Ce que vous recherchez',
  'Your details': 'Vos coordonnées',
  'Institution name': 'Nom de l’établissement',
  'Type of institution': 'Type d’établissement',
  Country: 'Pays',
  'Approximate number of students': 'Nombre approximatif d’étudiants',
  'Number of sites': 'Nombre de sites',
  'System currently used': 'Système actuellement utilisé',
  'Modules of interest': 'Modules recherchés',
  'Do you need to migrate existing data?': 'Avez-vous besoin de migrer des données existantes ?',
  'When would you like to go live?': 'Quelle période souhaitez-vous ?',
  'Anything else we should know?': 'Commentaire complémentaire',
  'As soon as possible': 'Dès que possible',
  'Within 3 months': 'Sous 3 mois',
  'In 3 to 6 months': 'De 3 à 6 mois',
  'In more than 6 months': 'Plus de 6 mois',
  'Not decided yet': 'Non déterminée',

  // ── portal entry + sign-in ────────────────────────────────────────────────
  'Access your space': 'Accéder à mon établissement',
  'Institution code': 'Code de l’établissement',
  Continue: 'Continuer',
  'Checking…': 'Vérification…',
  Staff: 'Personnel administratif',
  'Teachers & parents': 'Enseignants et parents',
  "Don't know your institution's code?": 'Vous ne connaissez pas le code de votre établissement ?',
  'Each institution has its own address and its own sign-in page. Enter the code of your institution and we will take you there.':
    'Chaque établissement dispose de sa propre adresse et de sa propre page de connexion. Indiquez le code de votre établissement et nous vous y conduirons.',
  'Enter the code of your institution (at least 2 characters).':
    'Indiquez le code de votre établissement (2 caractères minimum).',
  in: 'dans',
  'Timetable, grades, attendance, documents and payments.': 'Emploi du temps, notes, présence, documents et paiements.',
  'Classes, marks, attendance, internships and messages.': 'Classes, notes, présence, stages et messages.',
  'The full administrative, academic and financial back office.':
    'L’ensemble du back-office administratif, pédagogique et financier.',
  "It is in the invitation email your institution sent you. If you cannot find it, ask your institution's administrator, for security reasons we cannot look it up for you.":
    'Il figure dans l’e-mail d’invitation envoyé par votre établissement. Si vous ne le trouvez pas, demandez-le à l’administrateur de votre établissement : pour des raisons de sécurité, nous ne pouvons pas le retrouver pour vous.',

  // ── closing call to action, shared by every content page ─────────────────
  'See it against your own institution': 'Voyez-le sur votre propre établissement',
  'A demonstration is prepared around the modules you actually need: tell us about your establishment and we will build the session on that.':
    'La démonstration est préparée autour des modules dont vous avez réellement besoin : parlez-nous de votre établissement et nous construirons la séance sur cette base.',

  'An educational ERP is bought by management, configured by IT, and lived in by everyone else. Each of these publics has a different first question: these are the answers.': 'Un ERP éducatif est acheté par la direction, configuré par l\'informatique, et utilisé au quotidien par tous les autres. Chacun de ces publics a une question différente : voici les réponses.',
  'An offer for every size of institution': 'Une offre pour chaque taille d\'établissement',
  'Built in Tunisia, for schools everywhere': 'Conçu en Tunisie, pour les écoles du monde entier',
  'Designed for scale & isolation': 'Conçu pour l\'échelle et l\'isolation',
  'Designed for universities, faculties, schools and training centers, each fully independent.': 'Conçu pour les universités, facultés, écoles et centres de formation, chacun totalement indépendant.',
  'EduScola brings admissions, academics, and administration together in one place, so your team spends less time on paperwork and more time on students.': 'EduScola réunit les admissions, les études et l\'administration en un seul endroit, pour que votre équipe passe moins de temps sur la paperasse et plus de temps avec les étudiants.',
  'Engineered in Tunisia': 'Conçu en Tunisie',
  'Everything your institution runs on': 'Tout ce dont votre établissement a besoin',
  'Find the academic track that fits your goals.': 'Trouvez la filière qui correspond à vos objectifs.',
  'Fourteen integrated modules in production, from admissions to accreditation, each institution with its own structure and data. Module availability depends on the chosen offer.': 'Quatorze modules intégrés en production, des admissions à l\'accréditation, chaque établissement avec sa propre structure et ses données. La disponibilité des modules dépend de l\'offre choisie.',
  'Launch your institution on EduScola': 'Lancer votre établissement sur EduScola',
  'One platform serving many institutions, each in its own fully isolated space, never sharing data.': 'Une plateforme au service de nombreux établissements, chacun dans son espace totalement isolé, sans jamais partager de données.',
  'Self-service onboarding: no deployment, no infrastructure, no waiting on IT.': 'Inscription en libre-service : pas de déploiement, pas d\'infrastructure, pas d\'attente informatique.',
  'Three levels of coverage, from a single structure to a multi-site group. Pricing is established with you and communicated on quote.': 'Trois niveaux de couverture, d\'une structure unique à un groupe multisite. La tarification est établie avec vous et communiquée sur devis.',
  'What each role gets out of it': 'Ce que chaque rôle en retire',
  'Most popular': 'Le plus populaire',
  'News, stories, and updates from our community.': 'Actualités, histoires et mises à jour de notre communauté.',

  // ── homepage, "Powered by the Neivos ecosystem" section ──────────────────
  'Powered by the Neivos ecosystem': 'Propulsé par l’écosystème Neivos',
  'Engineered on Neivos Groupe\'s enterprise foundation': 'Conçu sur les fondations d’entreprise de Neivos Groupe',
  'EduScola is Neivos Groupe\'s flagship product, the same infrastructure discipline, AI practice and architecture the group brings to every enterprise engagement.':
    'EduScola est le produit phare de Neivos Groupe, la même rigueur d’infrastructure, la même expertise en intelligence artificielle et la même architecture que le groupe applique à chacun de ses engagements.',
  'Enterprise infrastructure': 'Infrastructure d’entreprise',
  'Every institution runs in its own isolated database, behind the same security hardening and high-availability practices Neivos Groupe builds for its enterprise clients.':
    'Chaque établissement fonctionne dans sa propre base de données isolée, derrière le même durcissement de sécurité et les mêmes pratiques de haute disponibilité que Neivos Groupe met en œuvre pour ses clients grands comptes.',
  'AI intelligence': 'Intelligence artificielle',
  'The built-in AI assistant and educational-intelligence modules come out of Neivos Groupe\'s own AI practice, the same one behind its wider portfolio of AI and digital solutions.':
    'L’assistant IA intégré et les modules d’intelligence pédagogique sont issus de l’expertise IA de Neivos Groupe, celle-là même qui porte son portefeuille plus large de solutions IA et digitales.',
  'Scalable architecture': 'Architecture évolutive',
  'A gateway-and-core services architecture, connected over an internal message bus, lets EduScola grow from a single training center to a multi-campus institution without a rewrite.':
    'Une architecture en services gateway et core, reliés par un bus de messages interne, permet à EduScola de grandir d’un centre de formation unique jusqu’à un établissement multi-campus, sans réécriture.',

  // ── homepage: "Discover EduScola in action" (§7 Zone 3) ──────────────────
  'See it working': 'Le produit en fonctionnement',
  'Discover EduScola in action': 'Découvrez EduScola en action',
  'One platform to centralise the academic, administrative and financial management of your institution.':
    'Une plateforme complète pour centraliser la gestion académique, administrative et financière de votre établissement.',
  'The recorded walkthrough is being produced. Until it is published, the interface tour below is made of screenshots taken from the running application, and a demonstration is given live by a person, no slideware.':
    'La démonstration enregistrée est en cours de production. En attendant sa publication, la visite de l’interface ci-dessous est composée de captures prises dans l’application en fonctionnement, et la démonstration est présentée en direct par une personne, sans diaporama.',
  'The EduScola dashboard, captured in the running application':
    'Le tableau de bord EduScola, capturé dans l’application en fonctionnement',
  'Explore the platform': 'Explorer la plateforme',

  // ── homepage: institution types (EXAMPLES, never a customer list) ────────
  'Who it is built for': 'Pour qui ?',
  'A platform designed for different kinds of institution': 'Une plateforme pensée pour différents établissements',
  'The five profiles below are examples of the establishments EduScola is designed for. They are not customers, and no institution is named on this site without its written authorisation.':
    'Les cinq profils ci-dessous sont des exemples d’établissements auxquels EduScola s’adresse. Ce ne sont pas des clients, et aucun établissement n’est nommé sur ce site sans son autorisation écrite.',
  'Universities and higher education schools': 'Universités et écoles supérieures',
  'Several faculties or specialities, juries and deliberation, transcripts and accreditation obligations.':
    'Plusieurs facultés ou spécialités, des jurys et des délibérations, des relevés de notes et des obligations d’accréditation.',
  'Private institutions': 'Établissements privés',
  'Enrolment, tuition and instalments followed alongside the academic record rather than in a separate ledger.':
    'Inscriptions, frais de scolarité et échéanciers suivis avec le dossier pédagogique, et non dans un registre séparé.',
  'IT training centres': 'Centres de formation IT',
  'Short cohorts starting all year, trainers paid by delivered session, and course documents shared with each cohort.':
    'Des promotions courtes qui démarrent toute l’année, des formateurs rémunérés à la séance effectuée, et des supports de cours partagés avec chaque promotion.',
  // 'Vocational training centres' is already translated above (page: Solution).
  'Competency frameworks, internships in companies and the paperwork each of them produces.':
    'Référentiels de compétences, stages en entreprise et documents que chacun d’eux génère.',
  'Training organisations': 'Organismes de formation',
  'Several sites and programmes under one roof, each needing its own planning, attendance and reporting.':
    'Plusieurs sites et programmes sous un même toit, chacun avec sa planification, son assiduité et ses rapports.',

  // ── homepage: security and data protection ───────────────────────────────
  // NOTHING HERE MAY BE INFLATED IN TRANSLATION. «Sécurisé à 100 %» or «niveau
  // bancaire» would be a claim the English never made — the French is a
  // translation, not a second, bolder version of the same section.
  Trust: 'Confiance',
  'Security and data protection': 'Sécurité et protection des données',
  'What the platform does with the data an institution entrusts to it, described precisely.':
    'Ce que la plateforme fait des données que lui confie un établissement, décrit précisément.',
  'Access control': 'Contrôle des accès',
  'Each user holds only the permissions their role requires. Roles are defined by the institution, screen by screen, in viewing and in writing.':
    'Chaque utilisateur dispose uniquement des permissions nécessaires à son rôle. Les rôles sont définis par l’établissement, écran par écran, en consultation comme en écriture.',
  'Institution isolation': 'Isolation des établissements',
  'Each institution keeps its data in its own database schema. One establishment never reads another’s records.':
    'Chaque établissement conserve ses données dans son propre schéma de base de données. Un établissement ne lit jamais les dossiers d’un autre.',
  'Secure authentication': 'Authentification sécurisée',
  'Passwords are hashed, sessions expire, and two-factor authentication can be required. Single sign-on is available where the institution already uses it.':
    'Les mots de passe sont hachés, les sessions expirent et la double authentification peut être exigée. L’authentification unique est disponible lorsque l’établissement en dispose déjà.',
  'Data protection': 'Protection des données',
  'Personal information is handled with protection mechanisms appropriate to its sensitivity, including encryption of the most sensitive fields.':
    'Les informations personnelles sont traitées avec des mécanismes de protection adaptés à leur sensibilité, dont le chiffrement des champs les plus sensibles.',
  Traceability: 'Traçabilité',
  'Significant operations are recorded so they can be reviewed afterwards: who changed what, and when.':
    'Les opérations importantes sont enregistrées afin de pouvoir être contrôlées ensuite : qui a modifié quoi, et quand.',
  Backups: 'Sauvegardes',
  'A backup strategy with regular rotation protects against data loss, and restoration is part of the operating procedure.':
    'Une stratégie de sauvegarde avec rotation régulière protège contre les pertes de données, et la restauration fait partie de la procédure d’exploitation.',
  'EduScola claims no security certification and publishes no availability figure it does not measure. What is described here is what the platform implements, and it can be reviewed in detail with your technical teams.':
    'EduScola ne revendique aucune certification de sécurité et ne publie aucun taux de disponibilité qu’elle ne mesure pas. Ce qui est décrit ici est ce que la plateforme met en œuvre, et peut être examiné en détail avec vos équipes techniques.',

  // ── homepage: use case (an ILLUSTRATION, not a customer story) ───────────
  'Use case': 'Cas d’utilisation',
  'What changes, concretely': 'Ce qui change, concrètement',
  'An illustrative example of a situation institutions describe to us. It is not a customer case study and reports no measured result.':
    'Un exemple illustratif d’une situation que les établissements nous décrivent. Ce n’est pas une étude de cas client et aucun résultat mesuré n’y est annoncé.',
  'Example: a training centre': 'Exemple : un centre de formation',
  Before: 'Avant',
  'With EduScola': 'Avec EduScola',
  'Spreadsheets passed between services, each with its own version':
    'Des tableurs qui circulent entre les services, chacun avec sa version',
  'Paper files for enrolment, attendance and justifications':
    'Des dossiers papier pour les inscriptions, les présences et les justificatifs',
  'Instant messaging for anything urgent, with no trace afterwards':
    'La messagerie instantanée pour tout ce qui est urgent, sans trace ensuite',
  'Separate tools for marks, timetables and payments':
    'Des outils séparés pour les notes, les emplois du temps et les paiements',
  'Students, classes and programmes in one record': 'Étudiants, classes et programmes dans un seul dossier',
  'Attendance and marks entered where they are produced': 'Présences et notes saisies là où elles sont produites',
  'Timetables built with conflicts detected as you go':
    'Des emplois du temps construits avec détection des conflits au fur et à mesure',
  'Tuition, instalments and receipts against the same student file':
    'Frais, échéanciers et reçus rattachés au même dossier étudiant',
  'Reports read from the data instead of rebuilt from it':
    'Des rapports lus depuis les données au lieu d’être reconstitués à partir d’elles',

  // ── homepage: pilot institutions ─────────────────────────────────────────
  'Pilot programme': 'Programme pilote',
  'Become a partner institution': 'Devenir établissement partenaire',
  'We are looking for institutions willing to take part in the first deployment phases of EduScola and to contribute to how it evolves. You get close support throughout, and a say in building the platform around what your establishment actually needs.':
    'Nous recherchons des établissements souhaitant participer aux premières phases de déploiement d’EduScola et contribuer à son évolution. Bénéficiez d’un accompagnement personnalisé et participez à la construction de la plateforme adaptée à vos besoins.',
  'How partnerships work': 'Comment fonctionnent les partenariats',

  // ── mission statement (homepage "About" + /a-propos, same sentence) ──────
  'Simplify the daily running of institutions, so that their teams can devote more of their time to teaching.':
    'Simplifier la gestion quotidienne des établissements afin que leurs équipes puissent consacrer davantage de temps à leur mission pédagogique.',

  // ── page: Explore the platform ───────────────────────────────────────────
  'Guided tour': 'Visite guidée',
  'Screen by screen, the interface your teams would work in every day. Every image below is a capture of the running application, not a mockup.':
    'Écran par écran, l’interface dans laquelle vos équipes travailleraient au quotidien. Chaque image ci-dessous est une capture de l’application en fonctionnement, et non une maquette.',
  'Choose a module': 'Choisissez un module',
  'Pick a module on the left to see the screen it opens on and what can be done from it.':
    'Sélectionnez un module à gauche pour voir l’écran sur lequel il s’ouvre et ce qu’on peut y faire.',
  'See this module in detail': 'Voir ce module en détail',
  'Want to try it with your own data?': 'Envie de l’essayer avec vos propres données ?',
  'A demonstration is given live by a person, on the modules that concern your establishment. There is no public test account: an anonymous login published on the open web would be a permanent unauthenticated account on the production platform.':
    'La démonstration est présentée en direct par une personne, sur les modules qui concernent votre établissement. Il n’existe pas de compte de test public : un identifiant anonyme publié en ligne constituerait un accès permanent non authentifié à la plateforme de production.',
  'Every module, in writing': 'Tous les modules, en détail',
  'The module catalogue lists what each one covers, who uses it, what it changes for the institution, and says plainly which modules are still on the roadmap.':
    'Le catalogue des modules indique ce que chacun couvre, qui l’utilise, ce qu’il change pour l’établissement, et précise clairement lesquels sont encore dans la feuille de route.',
  'Open the module catalogue': 'Ouvrir le catalogue des modules',

  // ── page: demonstration request (the «Fonction» field, §6) ───────────────
  'Role in the institution': 'Fonction dans l’établissement',
  'Director, registrar, IT manager…': 'Direction, scolarité, responsable informatique…',
  'Professional email': 'Email professionnel',

  // ── homepage: the capability figures (STATS in LandingPage.tsx) ──────────
  // These four were never in the catalogue, so the French homepage was showing
  // them in English. «Isolé» is the value of the isolation tile, which states a
  // property rather than counting one — see the comment on STATS itself.
  'Integrated modules': 'Modules intégrés',
  'Student records, finance, planning, communication and more':
    'Scolarité, finance, planning, communication et plus',
  Isolated: 'Isolé',
  'Per institution': 'Par établissement',
  'A dedicated database schema, never shared with another establishment':
    'Un schéma de base de données dédié, jamais partagé avec un autre établissement',
  'Built-in roles': 'Rôles prédéfinis',
  'Admin, Manager, Teacher, Parent and Student, customisable screen by screen':
    'Admin, Gestionnaire, Enseignant, Parent et Étudiant, personnalisables écran par écran',
  'Quality management ready': 'Prêt pour le management de la qualité',
  'Requirements, supporting evidence, audits and compliance status':
    'Exigences, preuves à l’appui, audits et état de conformité',

  // ── 2026-09-10 — everything the rendered public pages still showed in English ──
  // Found by dumping every public route in headless Chromium and diffing the
  // visible text nodes + placeholder/alt/title attributes against this file
  // (493 strings: body paragraphs of every content page, the /demo
  // and admission forms, the sign-in shell, screenshot alt texts, page titles).
  'Neivos services': 'Services Neivos',
  '© 2025 EduScola. All rights reserved.': '© 2025 EduScola. Tous droits réservés.',
  'EduScola home': 'Accueil EduScola',
  'Main': 'Principal',
  'A question about the modules, deployment, migration or pricing? Send us a message and our team in Tunisia will get back to you.':
    'Une question sur les modules, le déploiement, la migration ou les tarifs ? Envoyez-nous un message et notre équipe en Tunisie vous répondra.',
  'Tell us about your institution and we will prepare a session around the modules you actually need.':
    'Parlez-nous de votre établissement et nous préparerons une session autour des modules dont vous avez réellement besoin.',
  'Tunisia': 'Tunisie',
  'Courses & programs': 'Cours et programmes',
  'Planning & timetables': 'Planification et emplois du temps',
  'Assessment & deliberation': 'Évaluation et délibération',
  'Quality & accreditation': 'Qualité et accréditation',
  'Alumni & employability': 'Alumni et employabilité',
  'Platform modules': 'Modules de la plateforme',
  'A live overview of enrolment, attendance, results and revenue the moment you sign in.':
    'Une vue en direct des inscriptions, de l’assiduité, des résultats et des recettes dès la connexion.',
  'Cohort performance, attendance trends and financial reporting across your whole institution.':
    'Performance des promotions, tendances d’assiduité et reporting financier à l’échelle de tout l’établissement.',
  'Students, teachers, classes and parents: the complete registry, with role-scoped access to every record.':
    'Étudiants, enseignants, classes et parents : le registre complet, avec un accès à chaque dossier limité selon le rôle.',
  'Subjects, modules, programs and credit structures, organised per institution.':
    'Matières, modules, programmes et structures de crédits, organisés par établissement.',
  'Drag-and-drop timetables with live conflict detection, room allocation and a shared academic calendar.':
    'Emplois du temps par glisser-déposer avec détection des conflits en direct, affectation des salles et calendrier universitaire partagé.',
  'Assessment': 'Évaluation',
  'Grades, exams with seating plans, attendance, transcripts and full jury deliberations with PV export.':
    'Notes, examens avec plans de salle, assiduité, relevés de notes et délibérations de jury complètes avec export du PV.',
  'Student payments, invoicing and overdue tracking, plus teacher fees calculated from taught sessions.':
    'Paiements des étudiants, facturation et suivi des impayés, plus les honoraires des enseignants calculés à partir des séances assurées.',
  'Certificates, attestations and transcripts: requested, approved, e-signed by parents and issued as PDF.':
    'Certificats, attestations et relevés de notes : demandés, approuvés, signés électroniquement par les parents et délivrés en PDF.',
  'Course documents published by the teacher and downloaded by the students enrolled in that course.':
    'Documents de cours publiés par l’enseignant et téléchargés par les étudiants inscrits à ce cours.',
  'Reference frameworks, course mapping, competency assessment and per-student progress tracking.':
    'Référentiels, cartographie des cours, évaluation des compétences et suivi de la progression de chaque étudiant.',
  'ISO 21001 requirements, compliance indicators, audits and improvement plans, accreditation-ready.':
    'Exigences ISO 21001, indicateurs de conformité, audits et plans d’amélioration, prêts pour l’accréditation.',
  'AI over your own data: performance analysis, at-risk student detection and actionable recommendations.':
    'L’IA sur vos propres données : analyse des performances, détection des étudiants à risque et recommandations concrètes.',
  'Internship tracking end to end: company supervisors, student reports and graded evaluations with validation.':
    'Suivi des stages de bout en bout : tuteurs en entreprise, rapports des étudiants et évaluations notées avec validation.',
  'Graduate network, employment surveys and professional insertion statistics.':
    'Réseau des diplômés, enquêtes d’emploi et statistiques d’insertion professionnelle.',
  'Users, roles with granular view/write permissions, institution settings and subscription management.':
    'Utilisateurs, rôles avec permissions fines de lecture/écriture, paramètres de l’établissement et gestion de l’abonnement.',
  'Plus admissions, internal messaging, bulk data import and a complete audit trail. Admissions is part of the Enterprise offer; messaging, import and the audit trail are available on every offer.':
    'Sans oublier les admissions, la messagerie interne, l’import de données en masse et une piste d’audit complète. Les admissions font partie de l’offre Entreprise ; la messagerie, l’import et la piste d’audit sont disponibles dans toutes les offres.',
  'Solutions': 'Solutions',
  'Consolidated vision and steering': 'Vision consolidée et pilotage',
  'Decide on reliable data': 'Décider sur des données fiables',
  'One current picture of enrolment, results, attendance and revenue':
    'Une image à jour des inscriptions, des résultats, de l’assiduité et des recettes',
  'Indicators consolidated across programmes, sites and academic years':
    'Des indicateurs consolidés par programme, par site et par année universitaire',
  'Evidence ready for boards, ministries and accreditation bodies':
    'Des preuves prêtes pour les conseils, les ministères et les organismes d’accréditation',
  'Academic management': 'Direction des études',
  'Pedagogical coordination': 'Coordination pédagogique',
  'Unify programmes, assessment and competencies': 'Unifier programmes, évaluation et compétences',
  'Programmes, modules and credit structures held in one place':
    'Programmes, modules et structures de crédits tenus en un seul endroit',
  'Grading rules applied consistently, per programme and per class':
    'Des règles de notation appliquées de façon cohérente, par programme et par classe',
  'Competency frameworks mapped onto the teaching that develops them':
    'Des référentiels de compétences reliés aux enseignements qui les développent',
  'Registrar': 'Scolarité',
  'Smooth day-to-day operations': 'Un fonctionnement quotidien fluide',
  'Cut duplicate entry and manual work': 'Réduire les doubles saisies et le travail manuel',
  'One student record instead of a copy per service':
    'Un seul dossier étudiant au lieu d’une copie par service',
  'Timetables built by drag and drop, with conflicts refused':
    'Des emplois du temps construits par glisser-déposer, avec refus des conflits',
  'Certificates and attestations issued from a tracked request':
    'Des certificats et attestations délivrés à partir d’une demande suivie',
  'Quality officer': 'Responsable qualité',
  'Traceability and improvement': 'Traçabilité et amélioration',
  'Structure quality follow-up and action plans': 'Structurer le suivi qualité et les plans d’action',
  'ISO 21001 requirements with their compliance state and evidence':
    'Les exigences ISO 21001 avec leur état de conformité et leurs preuves',
  'Internal audit preparation and non-conformity tracking':
    'Préparation des audits internes et suivi des non-conformités',
  'Improvement plans with owners, dates and a history of actions':
    'Des plans d’amélioration avec responsables, échéances et historique des actions',
  'IT management': 'Direction informatique',
  'Security and integration': 'Sécurité et intégration',
  'Migrate and connect without disruption': 'Migrer et connecter sans interruption',
  'A staged migration validated by the institution before switch-over':
    'Une migration par étapes, validée par l’établissement avant la bascule',
  'Single sign-on and Microsoft 365 account provisioning':
    'Authentification unique et provisionnement des comptes Microsoft 365',
  'Per-institution data isolation, encryption at rest and a full audit trail':
    'Isolation des données par établissement, chiffrement au repos et piste d’audit complète',
  'Control of the flows': 'Maîtrise des flux',
  'Connect financial management to academic life': 'Relier la gestion financière à la vie académique',
  'Fees, instalments and outstanding balances per student and programme':
    'Frais, échéances et soldes restant dus par étudiant et par programme',
  'Receipts issued and recorded against the student file':
    'Des reçus émis et enregistrés dans le dossier de l’étudiant',
  'Teacher fees computed from the sessions actually delivered':
    'Des honoraires enseignants calculés à partir des séances réellement assurées',
  'Useful teaching tools': 'Des outils utiles pour enseigner',
  'Plan, assess and follow attainment': 'Planifier, évaluer et suivre les acquis',
  'Attendance and marks entered once, in the session':
    'Présences et notes saisies une seule fois, pendant la séance',
  'Competency assessment alongside conventional grading':
    'L’évaluation par compétences à côté de la notation classique',
  'Taught hours recorded automatically from the session clock':
    'Les heures enseignées enregistrées automatiquement grâce au pointage des séances',
  'Students and parents': 'Étudiants et parents',
  'Centralised access': 'Un accès centralisé',
  'Timetable, results, documents and fees in one place':
    'Emploi du temps, résultats, documents et frais au même endroit',
  'Timetable, marks and attendance from any device':
    'Emploi du temps, notes et assiduité depuis n’importe quel appareil',
  'Documents requested and tracked without queuing at a counter':
    'Des documents demandés et suivis sans faire la queue à un guichet',
  'Parents see their own children, and only their own children':
    'Les parents voient leurs propres enfants, et seulement eux',
  'Built for multi-tenancy': 'Conçu pour le multi-établissement',
  'True multi-tenancy': 'Un vrai multi-établissement',
  'Each institution gets its own database schema and subdomain ({school}.eduscola.net). Complete data isolation: your data stays yours.':
    'Chaque établissement dispose de son propre schéma de base de données et de son sous-domaine ({school}.eduscola.net). Isolation complète des données : vos données restent les vôtres.',
  'White-label ready': 'Prêt pour la marque blanche',
  'Every institution gets custom branding, logos and colours. Your platform, your identity.':
    'Chaque établissement dispose de sa propre identité visuelle, de son logo et de ses couleurs. Votre plateforme, votre identité.',
  'Instant onboarding': 'Démarrage immédiat',
  'Register, set up your institution and start managing students in minutes, with no complex deployment required.':
    'Inscrivez-vous, configurez votre établissement et commencez à gérer vos étudiants en quelques minutes, sans déploiement complexe.',
  'Enterprise-grade security': 'Sécurité de niveau entreprise',
  'MFA, field-level encryption, SSO and role-based permissions, built for the highest education standards.':
    'MFA, chiffrement au niveau des champs, SSO et permissions par rôle, conçus pour les exigences les plus élevées de l’éducation.',
  'How it works': 'Comment ça marche',
  'From sign-up to a live workspace in minutes':
    'De l’inscription à un espace opérationnel en quelques minutes',
  'Register your institution': 'Inscrivez votre établissement',
  'Sign up and your workspace is provisioned automatically: its own database schema, its own subdomain, isolated from every other institution.':
    'Inscrivez-vous : votre espace est provisionné automatiquement, avec son propre schéma de base de données et son propre sous-domaine, isolé de tous les autres établissements.',
  'Customise branding & invite users': 'Personnalisez l’identité visuelle et invitez les utilisateurs',
  'Add your logo and colours, then invite admins, teachers, students and parents, each with exactly the permissions their role needs.':
    'Ajoutez votre logo et vos couleurs, puis invitez administrateurs, enseignants, étudiants et parents, chacun avec exactement les permissions que son rôle exige.',
  'Run your educational activities': 'Pilotez vos activités pédagogiques',
  'Admissions, academics, planning, assessment, finance and accreditation, all from your own space, from day one.':
    'Admissions, scolarité, planification, évaluation, finances et accréditation, le tout depuis votre propre espace, dès le premier jour.',
  'About us': 'À propos de nous',
  'Purpose-built for schools': 'Conçu pour les établissements',
  'Every feature is designed around how institutions actually run: admissions, academics, and administration in one connected platform.':
    'Chaque fonctionnalité est pensée autour du fonctionnement réel des établissements : admissions, scolarité et administration dans une seule plateforme connectée.',
  'Student-first': 'L’étudiant d’abord',
  'We measure success by student outcomes. Our tools free educators from busywork so they can focus on teaching.':
    'Nous mesurons la réussite aux résultats des étudiants. Nos outils libèrent les enseignants des tâches répétitives pour qu’ils se concentrent sur l’enseignement.',
  'Secure and private': 'Sûr et confidentiel',
  'Complete isolation between institutions, role-based access, and data protection are built into the foundation, not bolted on.':
    'L’isolation complète entre établissements, l’accès par rôle et la protection des données sont intégrés dès la conception, pas ajoutés après coup.',
  'Always improving': 'En amélioration continue',
  'A modular, plugin-based architecture means new capabilities ship continuously without disrupting your workflow.':
    'Une architecture modulaire, à base de plugins, permet de livrer de nouvelles capacités en continu sans perturber votre travail.',
  'Up to 200 students': 'Jusqu’à 200 étudiants',
  'Students, teachers, courses and classes': 'Étudiants, enseignants, cours et classes',
  'Programs and modules': 'Programmes et modules',
  'Your own subdomain and custom branding': 'Votre propre sous-domaine et votre identité visuelle',
  'Start Your Institution': 'Créer votre établissement',
  'Up to 1,000 students': 'Jusqu’à 1 000 étudiants',
  'Grades, exams, attendance and transcripts': 'Notes, examens, assiduité et relevés de notes',
  'Programs, modules and student payments': 'Programmes, modules et paiements des étudiants',
  'Teacher, student and parent spaces': 'Espaces enseignant, étudiant et parent',
  'Timetabling, admissions, internships and documents':
    'Emplois du temps, admissions, stages et documents',
  'Quality (ISO 21001), competencies and educational intelligence':
    'Qualité (ISO 21001), compétences et intelligence pédagogique',
  'Microsoft Teams integration, SSO and MFA': 'Intégration Microsoft Teams, SSO et MFA',
  'Implementation, support and specific developments are quoted separately. Contact us for a proposal tailored to your institution.':
    'La mise en œuvre, le support et les développements spécifiques font l’objet d’un devis séparé. Contactez-nous pour une proposition adaptée à votre établissement.',
  'Questions, answered': 'Vos questions, nos réponses',
  'How isolated is each institution’s data?':
    'Dans quelle mesure les données de chaque établissement sont-elles isolées ?',
  'Completely. Every institution gets its own database schema and a dedicated subdomain: data is never shared or co-mingled between institutions, and every request is scoped by role on top of that.':
    'Totalement. Chaque établissement dispose de son propre schéma de base de données et d’un sous-domaine dédié : les données ne sont jamais partagées ni mélangées entre établissements, et chaque requête est en plus limitée selon le rôle.',
  'Can several institutions really run on the same platform?':
    'Plusieurs établissements peuvent-ils vraiment fonctionner sur la même plateforme ?',
  'Yes, that is the core design. Universities, faculties, schools and training centers each run in their own fully independent space, with their own branding, users, roles and data, all on one platform.':
    'Oui, c’est le principe même de la conception. Universités, facultés, écoles et centres de formation fonctionnent chacun dans un espace totalement indépendant, avec leur identité visuelle, leurs utilisateurs, leurs rôles et leurs données, le tout sur une seule plateforme.',
  'How long does onboarding take?': 'Combien de temps prend la mise en route ?',
  'Minutes. Registration provisions your workspace automatically: schema, modules and default roles included. There is no deployment step and nothing to install.':
    'Quelques minutes. L’inscription provisionne votre espace automatiquement : schéma, modules et rôles par défaut compris. Aucune étape de déploiement, rien à installer.',
  'Can I bring my existing courses?': 'Puis-je reprendre mes cours existants ?',
  'Yes. Build courses from scratch or import your materials (PDFs, slides and videos) into modules and lessons.':
    'Oui. Créez vos cours de zéro ou importez vos supports (PDF, diapositives et vidéos) dans des modules et des leçons.',
  'Does it work on phones and tablets?': 'Fonctionne-t-il sur téléphone et tablette ?',
  'Yes. EduScola is fully responsive, so students and teachers can learn and teach from any device.':
    'Oui. EduScola est entièrement responsive : étudiants et enseignants peuvent apprendre et enseigner depuis n’importe quel appareil.',
  'How does grading work?': 'Comment fonctionne la notation ?',
  'Set assignments and quizzes with due dates. Students submit online, you grade and give feedback in one place, and grades roll up automatically.':
    'Créez des devoirs et des quiz avec des échéances. Les étudiants rendent en ligne, vous notez et commentez au même endroit, et les notes se consolident automatiquement.',
  'How does billing work?': 'Comment fonctionne la facturation ?',
  'Plans are based on the number of active students. Start on a free trial and upgrade in-product whenever you’re ready.':
    'Les offres dépendent du nombre d’étudiants actifs. Commencez par un essai gratuit et passez à l’offre supérieure depuis la plateforme quand vous le souhaitez.',
  'Create your tenant, brand it as your own and start managing students, in a single afternoon, with your data fully isolated from every other institution on the platform.':
    'Créez votre espace, mettez-le à vos couleurs et commencez à gérer vos étudiants en un seul après-midi, avec des données totalement isolées de celles de tous les autres établissements de la plateforme.',
  'Request a Demo': 'Demander une démo',
  'EduScola: Educational ERP for higher education and vocational training':
    'EduScola : ERP éducatif pour l’enseignement supérieur et la formation professionnelle',
  'One secure, isolated space per institution: your own data, your own branding, your own subdomain, for universities, faculties, schools and training centers.':
    'Un espace sécurisé et isolé par établissement : vos données, votre identité visuelle, votre sous-domaine, pour les universités, facultés, écoles et centres de formation.',
  'Product': 'Produit',
  'Apply now': 'Candidater',
  'Create institution': 'Créer un établissement',
  'EduScola is a solution developed and operated by Neivos, a French technology company specialising in digital solutions for education and institutional management.':
    'EduScola est une solution développée et exploitée par Neivos, entreprise technologique française spécialisée dans les solutions numériques pour l’éducation et la gestion des établissements.',
  'EduScola is the product. Neivos is the company behind it.':
    'EduScola est le produit. Neivos est l’entreprise qui le porte.',
  'Neivos is a French company that publishes EduScola, operates it, and is responsible for its exploitation: the contracts, the hosting, the security of the data it holds and the support institutions receive. When you subscribe to EduScola, your counterparty is Neivos.':
    'Neivos est une entreprise française qui édite EduScola, l’exploite et en assume la responsabilité : les contrats, l’hébergement, la sécurité des données qu’il contient et le support dont bénéficient les établissements. Lorsque vous souscrivez à EduScola, votre interlocuteur contractuel est Neivos.',
  'Educational institutions are asked to account for more every year (results, attendance, competencies, quality, employability) using tools designed for none of it.':
    'On demande chaque année aux établissements de rendre compte de davantage de choses (résultats, assiduité, compétences, qualité, employabilité) avec des outils qui n’ont été conçus pour aucune d’entre elles.',
  'Give educational institutions a single system in which the academic, administrative, financial and quality realities of the establishment are the same record, so that reporting is a consequence of running the institution rather than a separate exercise.':
    'Donner aux établissements un système unique dans lequel les réalités académique, administrative, financière et qualité sont un seul et même dossier, pour que le reporting découle du fonctionnement de l’établissement au lieu d’être un exercice à part.',
  'An educational ERP built for how institutions in this region actually operate (multi-site, multi-programme, with juries, deliberation, competency frameworks and accreditation obligations) rather than a foreign product adapted afterwards.':
    'Un ERP éducatif conçu pour la manière dont les établissements de la région fonctionnent réellement (multi-sites, multi-programmes, avec jurys, délibérations, référentiels de compétences et obligations d’accréditation) plutôt qu’un produit étranger adapté après coup.',
  'Each institution\'s data stays isolated in its own space, is never used to train anything, and is never shared with another establishment. Analysis produced by the platform is decision support and remains subject to validation by the institution\'s own staff.':
    'Les données de chaque établissement restent isolées dans leur propre espace, ne servent jamais à entraîner quoi que ce soit et ne sont jamais partagées avec un autre établissement. Les analyses produites par la plateforme sont une aide à la décision et restent soumises à la validation du personnel de l’établissement.',
  'Neivos has not yet supplied the dates and milestones for this section. Rather than fill it with a generic founding narrative, it stays empty until there is a factual account to publish.':
    'Neivos n’a pas encore fourni les dates et les jalons de cette section. Plutôt que de la remplir d’un récit fondateur générique, elle reste vide jusqu’à ce qu’il y ait un compte rendu factuel à publier.',
  '§7 asks this page to present the founding team and its areas of expertise.':
    'Le §7 demande que cette page présente l’équipe fondatrice et ses domaines d’expertise.',
  'Names, roles and biographies will be published once Neivos supplies them and the individuals concerned have agreed to appear. Inventing plausible profiles (the same fault as an invented testimonial) is not an option, so the section waits.':
    'Les noms, fonctions et biographies seront publiés une fois que Neivos les aura fournis et que les personnes concernées auront accepté d’apparaître. Inventer des profils plausibles (la même faute qu’un témoignage inventé) n’est pas une option : la section attend.',
  'Institutions, academic and technology partners, research laboratories and quality experts.':
    'Établissements, partenaires académiques et technologiques, laboratoires de recherche et experts qualité.',
  'No partner or reference institution is named publicly without its written authorisation, and no logo is published without permission to use the mark.':
    'Aucun partenaire ni établissement de référence n’est nommé publiquement sans son autorisation écrite, et aucun logo n’est publié sans autorisation d’utiliser la marque.',
  'For a demonstration, a proposal or a question about a deployment:':
    'Pour une démonstration, une proposition ou une question sur un déploiement :',
  'The EduScola solution': 'La solution EduScola',
  'EduScola is built for institutions that award qualifications and must account for how they do it, not for a single classroom, and not for a corporate training catalogue.':
    'EduScola est conçu pour les établissements qui délivrent des diplômes et doivent rendre compte de la manière dont ils le font, pas pour une salle de classe isolée ni pour un catalogue de formation d’entreprise.',
  'Multi-programme institutions with juries, credit structures, deliberation and accreditation obligations.':
    'Des établissements multi-programmes avec jurys, structures de crédits, délibérations et obligations d’accréditation.',
  'Schools and institutes that must combine academic rigour with tuition management and a competitive student experience.':
    'Des écoles et instituts qui doivent concilier rigueur académique, gestion des frais de scolarité et expérience étudiante compétitive.',
  'Centres running short cycles, competency-based assessment, internships and employer relationships across several sites.':
    'Des centres qui gèrent des cycles courts, l’évaluation par compétences, des stages et des relations avec les employeurs sur plusieurs sites.',
  'Every institution we meet describes some combination of the same seven problems. They are symptoms of one cause: the data lives in as many places as there are services.':
    'Chaque établissement que nous rencontrons décrit une combinaison des sept mêmes problèmes. Ce sont les symptômes d’une seule cause : les données vivent dans autant d’endroits qu’il y a de services.',
  'No consolidated view of performance, attendance or revenue':
    'Aucune vue consolidée des performances, de l’assiduité ou des recettes',
  'Coordination between registry, teaching and finance done by email':
    'Une coordination entre scolarité, enseignement et finances qui se fait par e-mail',
  'Competency-based approaches documented but not operated':
    'Des approches par compétences documentées mais pas mises en œuvre',
  'Fear that a migration will lose years of student history':
    'La crainte qu’une migration fasse perdre des années d’historique étudiant',
  'The modules are not a suite of separate products sharing a login. Each one owns its data and answers questions about it; the others ask rather than copy. A mark recorded by a teacher is the same mark the jury deliberates, the transcript prints and the parent portal shows.':
    'Les modules ne sont pas une suite de produits distincts partageant un identifiant. Chacun possède ses données et répond aux questions qui les concernent ; les autres interrogent au lieu de copier. Une note saisie par un enseignant est la même note que le jury délibère, que le relevé imprime et que l’espace parent affiche.',
  'Enrolment, timetable, marks, documents, fees':
    'Inscription, emploi du temps, notes, documents, frais',
  'Attendance, marks, competencies, sessions': 'Assiduité, notes, compétences, séances',
  'Registry, documents, fees, admissions': 'Scolarité, documents, frais, admissions',
  'Consolidated indicators and decisions': 'Indicateurs consolidés et décisions',
  'Programmes, modules, timetables, juries': 'Programmes, modules, emplois du temps, jurys',
  'ISO 21001 requirements, audits, action plans': 'Exigences ISO 21001, audits, plans d’action',
  'Internship placements, supervision, evaluation': 'Stages, encadrement, évaluation',
  'Concretely: enrolling a student in a class makes them appear on the teacher’s attendance register, in the grade book, on the examination seating plan, in the fee schedule and in the deliberation for that class, without a single re-entry, and without any module holding a second copy of the roll.':
    'Concrètement : inscrire un étudiant dans une classe le fait apparaître sur la feuille de présence de l’enseignant, dans le carnet de notes, sur le plan de salle d’examen, dans l’échéancier des frais et dans la délibération de cette classe, sans aucune ressaisie et sans qu’aucun module ne détienne une seconde copie de la liste.',
  'Each fact has exactly one owner. Cross-module questions are answered by asking that owner, so there is no second copy to drift.':
    'Chaque donnée a exactement un propriétaire. Les questions transversales sont résolues en interrogeant ce propriétaire : il n’existe aucune seconde copie susceptible de dériver.',
  'Every establishment has its own database schema. Two institutions on the platform cannot see each other\'s data by any route: the separation is structural, not a filter on a query.':
    'Chaque établissement dispose de son propre schéma de base de données. Deux établissements de la plateforme ne peuvent voir les données l’un de l’autre par aucun chemin : la séparation est structurelle, pas un filtre sur une requête.',
  'Roles carry view and write permissions per module, and teachers, students and parents are automatically scoped to their own records. Anyone whose identity resolves to nothing sees nothing.':
    'Les rôles portent des permissions de lecture et d’écriture par module, et les enseignants, étudiants et parents sont automatiquement limités à leurs propres dossiers. Quiconque dont l’identité ne correspond à rien ne voit rien.',
  'Which modules are failing more students this year than last?':
    'Quels modules mettent en échec plus d’étudiants cette année que l’an dernier ?',
  'Which students have crossed the absence threshold this term?':
    'Quels étudiants ont dépassé le seuil d’absences ce semestre ?',
  'What proportion of tuition is outstanding, by programme?':
    'Quelle part des frais de scolarité reste impayée, par programme ?',
  'Which quality requirements have no evidence attached?':
    'Quelles exigences qualité n’ont aucune preuve rattachée ?',
  'How many hours has each teacher actually delivered?':
    'Combien d’heures chaque enseignant a-t-il réellement assurées ?',
  'Decisions taken on figures the departments recognise':
    'Des décisions prises sur des chiffres que les services reconnaissent',
  'Intervention while the term can still be affected':
    'Une intervention tant que le semestre peut encore être infléchi',
  'Accreditation evidence that exists before it is requested':
    'Des preuves d’accréditation qui existent avant qu’on les demande',
  'Reporting that does not depend on one person being available':
    'Un reporting qui ne dépend pas de la disponibilité d’une seule personne',
  'One further module is announced on the roadmap and marked as such below: nothing on this page is presented as available before it is.':
    'Un module supplémentaire est annoncé sur la feuille de route et signalé comme tel ci-dessous : rien sur cette page n’est présenté comme disponible avant de l’être.',
  'The state of the institution on one screen, the moment you sign in: enrolment, staffing, class load and outstanding fees, each drawn live from the module that owns it.':
    'L’état de l’établissement sur un seul écran, dès la connexion : inscriptions, effectifs enseignants, charge des classes et frais impayés, chacun tiré en direct du module qui le possède.',
  'Live enrolment, teaching-staff and class counts':
    'Effectifs d’étudiants, d’enseignants et de classes en direct',
  'Plan usage against the subscribed limits':
    'Utilisation de l’offre par rapport aux limites souscrites',
  'Shared academic calendar with the current day highlighted':
    'Calendrier universitaire partagé avec le jour courant mis en évidence',
  'Quick actions into the modules used most often': 'Raccourcis vers les modules les plus utilisés',
  'Unread internal messages': 'Messages internes non lus',
  'A single, current picture instead of four spreadsheets':
    'Une seule image à jour au lieu de quatre tableurs',
  'Decisions taken on the same figures the departments see':
    'Des décisions prises sur les mêmes chiffres que ceux des services',
  'Anomalies visible the day they appear, not at year end':
    'Des anomalies visibles le jour où elles apparaissent, pas en fin d’année',
  'Cohort performance, attendance trends and financial reporting across the whole institution, with the ability to compare classes, programmes and academic years.':
    'Performance des promotions, tendances d’assiduité et reporting financier à l’échelle de l’établissement, avec la possibilité de comparer classes, programmes et années universitaires.',
  'Results by cohort, programme and module': 'Résultats par promotion, programme et module',
  'Attendance and absenteeism trends': 'Tendances d’assiduité et d’absentéisme',
  'Revenue, outstanding fees and collection rates': 'Recettes, impayés et taux de recouvrement',
  'Comparison across academic years': 'Comparaison entre années universitaires',
  'Evidence for accreditation and steering committees':
    'Des preuves pour l’accréditation et les comités de pilotage',
  'Under-performing modules identified while the term can still be changed':
    'Des modules en difficulté identifiés tant que le semestre peut encore être corrigé',
  'Reporting that does not depend on one person’s spreadsheet':
    'Un reporting qui ne dépend pas du tableur d’une seule personne',
  'The complete registry of students, teachers, classes and parents, with role-scoped access so each person sees exactly the records their function requires.':
    'Le registre complet des étudiants, enseignants, classes et parents, avec un accès limité par rôle pour que chacun voie exactement les dossiers que sa fonction exige.',
  'Full student file: identity, contact, enrolment, class, fees, documents':
    'Dossier étudiant complet : identité, contact, inscription, classe, frais, documents',
  'Teacher records with subjects, contracts and taught hours':
    'Fiches enseignants avec matières, contrats et heures assurées',
  'Parent accounts linked to their own children only':
    'Comptes parents reliés uniquement à leurs propres enfants',
  'Bulk import from Excel/CSV with column mapping':
    'Import en masse depuis Excel/CSV avec correspondance des colonnes',
  'Export of the full record set for reporting': 'Export de l’ensemble des dossiers pour le reporting',
  'The end of duplicate data entry across services': 'La fin des doubles saisies entre services',
  'One authoritative record per person': 'Un seul dossier de référence par personne',
  'Access limited by role, not by trust': 'Un accès limité par le rôle, pas par la confiance',
  'Subjects, modules, programmes and credit structures organised per institution, with the grading rules each programme applies.':
    'Matières, modules, programmes et structures de crédits organisés par établissement, avec les règles de notation propres à chaque programme.',
  'Programmes, modules and subjects with credits and coefficients':
    'Programmes, modules et matières avec crédits et coefficients',
  'Per-programme grading formula (continuous assessment vs. examination)':
    'Formule de notation par programme (contrôle continu vs examen)',
  'Per-class override of the weighting when a course needs it':
    'Pondération ajustable par classe quand un cours l’exige',
  'Class groups with capacity, room and weekly hours':
    'Groupes de classe avec capacité, salle et heures hebdomadaires',
  'Programme structures that survive a change of coordinator':
    'Des structures de programme qui survivent au changement de coordinateur',
  'Grading rules applied consistently, not re-derived each session':
    'Des règles de notation appliquées de façon cohérente, sans être reconstruites à chaque session',
  'A curriculum that can actually be audited': 'Un cursus qui peut réellement être audité',
  'A drag-and-drop timetable builder with live conflict detection, room allocation and a shared academic calendar.':
    'Un constructeur d’emploi du temps par glisser-déposer avec détection des conflits en direct, affectation des salles et calendrier universitaire partagé.',
  'Drag-and-drop construction with instant conflict shading':
    'Construction par glisser-déposer avec signalement immédiat des conflits',
  'Teacher, room and class double-booking refused server-side':
    'Doubles réservations d’enseignant, de salle ou de classe refusées côté serveur',
  'Even/odd week alternation': 'Alternance semaines paires/impaires',
  'Ten-step undo and redo': 'Annuler et rétablir sur dix étapes',
  'Daily planning view and room occupancy': 'Vue du planning journalier et occupation des salles',
  'Timetables built in an afternoon rather than a fortnight':
    'Des emplois du temps construits en un après-midi plutôt qu’en quinze jours',
  'Conflicts caught at the moment of the drop': 'Des conflits détectés au moment du dépôt',
  'One published schedule everyone reads from': 'Un seul emploi du temps publié, consulté par tous',
  'Marks, examinations, attendance, transcripts and full jury deliberation: from the first continuous-assessment mark to the signed procès-verbal.':
    'Notes, examens, assiduité, relevés et délibération de jury complète : de la première note de contrôle continu au procès-verbal signé.',
  'Marks by category: continuous assessment, examination, resit, project':
    'Notes par catégorie : contrôle continu, examen, rattrapage, projet',
  'Examination scheduling with seating plans and invigilators':
    'Planification des examens avec plans de salle et surveillants',
  'Jury deliberation applying each programme’s formula':
    'Délibération du jury appliquant la formule de chaque programme',
  'Decisions and mentions, resit lists, module debts':
    'Décisions et mentions, listes de rattrapage, dettes de modules',
  'PV, émargement, laureate and resit sheets as PDF':
    'PV, émargement, listes des lauréats et de rattrapage en PDF',
  'A deliberation session that runs on computed averages, not manual arithmetic':
    'Une délibération qui s’appuie sur des moyennes calculées, pas sur de l’arithmétique manuelle',
  'Every decision traceable to the marks that produced it':
    'Chaque décision traçable jusqu’aux notes qui l’ont produite',
  'Transcripts issued without re-keying anything': 'Des relevés délivrés sans rien ressaisir',
  'Jury members': 'Membres du jury',
  'Session-by-session attendance for every class, feeding both the student file and the teacher’s taught-hours record.':
    'L’assiduité séance par séance pour chaque classe, alimentant à la fois le dossier de l’étudiant et le décompte des heures assurées par l’enseignant.',
  'Attendance register per session, marked in one pass':
    'Feuille de présence par séance, remplie en une passe',
  'Absence totals per student, class and period': 'Totaux d’absences par étudiant, classe et période',
  'Teacher session clock producing actual taught hours':
    'Pointage des séances produisant les heures réellement enseignées',
  'Attendance reports as PDF': 'Rapports d’assiduité en PDF',
  'Absenteeism visible before it becomes a failure':
    'Un absentéisme visible avant qu’il ne devienne un échec',
  'Parents informed from the same record the school keeps':
    'Des parents informés à partir du même dossier que celui tenu par l’école',
  'Teacher payment based on hours actually taught':
    'Une rémunération des enseignants fondée sur les heures réellement assurées',
  'Examination sessions with rooms, invigilators and deterministic seating plans that respect room capacity.':
    'Des sessions d’examen avec salles, surveillants et plans de salle déterministes respectant la capacité des salles.',
  'Examination calendar per class and module': 'Calendrier des examens par classe et par module',
  'Room assignment with capacity checking': 'Affectation des salles avec contrôle de capacité',
  'Invigilator assignment': 'Affectation des surveillants',
  'Seeded seating plan, reproducible and printable': 'Plan de salle généré, reproductible et imprimable',
  'Seating plans generated instead of drawn': 'Des plans de salle générés au lieu d’être dessinés',
  'Capacity conflicts refused rather than discovered on the day':
    'Des conflits de capacité refusés plutôt que découverts le jour J',
  'Signature sheets produced from the plan itself':
    'Des feuilles d’émargement produites à partir du plan lui-même',
  'Student fees, instalments, receipts and overdue tracking, plus teacher fees computed from the sessions actually delivered.':
    'Frais de scolarité, échéances, reçus et suivi des retards, plus les honoraires enseignants calculés à partir des séances réellement assurées.',
  'Fee schedules, instalments and payment status per student':
    'Échéanciers, versements et état des paiements par étudiant',
  'Receipts as PDF': 'Reçus en PDF',
  'Outstanding and overdue tracking': 'Suivi des impayés et des retards',
  'Teacher fees calculated from recorded sessions':
    'Honoraires enseignants calculés à partir des séances enregistrées',
  'Collection followed continuously rather than at term end':
    'Un recouvrement suivi en continu plutôt qu’en fin de semestre',
  'Financial position tied to the academic record it comes from':
    'Une situation financière rattachée au dossier académique dont elle découle',
  'Payroll inputs that do not need reconstructing':
    'Des éléments de paie qui n’ont pas besoin d’être reconstitués',
  'Finance officer': 'Responsable financier',
  'A catalogue of issuable documents with a request workflow (requested, prepared, delivered or refused) and parent e-signature where it is required.':
    'Un catalogue de documents délivrables avec un circuit de demande (demandé, préparé, délivré ou refusé) et la signature électronique des parents lorsqu’elle est requise.',
  'Document type catalogue managed by the institution':
    'Catalogue des types de documents géré par l’établissement',
  'Request workflow with status and history': 'Circuit de demande avec statut et historique',
  'Certificates, attestations, transcripts and receipts as PDF':
    'Certificats, attestations, relevés et reçus en PDF',
  'Parent electronic signature': 'Signature électronique des parents',
  'Counter queues replaced by a tracked request':
    'Les files d’attente au guichet remplacées par une demande suivie',
  'Every issued document recorded against the student file':
    'Chaque document délivré enregistré dans le dossier de l’étudiant',
  'Turnaround that can be measured': 'Des délais de traitement mesurables',
  'Documents attached to a course by the teacher who owns it, and downloadable by exactly the students enrolled in it, no parallel accounts to create, no second platform to keep in step.':
    'Des documents rattachés à un cours par l’enseignant qui en est responsable, et téléchargeables exactement par les étudiants qui y sont inscrits : aucun compte parallèle à créer, aucune seconde plateforme à maintenir.',
  'Files attached to a course, with a title and description':
    'Fichiers rattachés à un cours, avec titre et description',
  'Download restricted to the students enrolled in that course':
    'Téléchargement réservé aux étudiants inscrits à ce cours',
  'Upload and removal reserved to the course’s own teacher':
    'Dépôt et suppression réservés à l’enseignant du cours',
  'Course documents where the course already is': 'Les documents de cours là où se trouve déjà le cours',
  'No separate learning platform to administer':
    'Aucune plateforme d’apprentissage distincte à administrer',
  'Access that follows enrolment, with nothing to grant by hand':
    'Un accès qui suit l’inscription, sans rien accorder à la main',
  'Competency frameworks mapped onto courses, assessed per student, with the gaps made visible.':
    'Des référentiels de compétences reliés aux cours, évalués par étudiant, avec les écarts rendus visibles.',
  'Competency reference frameworks': 'Référentiels de compétences',
  'Mapping of competencies to programmes and teaching units':
    'Correspondance des compétences avec les programmes et les unités d’enseignement',
  'Assessment by competency alongside marks': 'Évaluation par compétence à côté des notes',
  'Per-student attainment tracking and gap visualisation':
    'Suivi des acquis par étudiant et visualisation des écarts',
  'A competency approach that is operated, not just documented':
    'Une approche par compétences mise en œuvre, pas seulement documentée',
  'Evidence of attainment for accreditation bodies':
    'Des preuves d’acquisition pour les organismes d’accréditation',
  'Gaps identified per student rather than per cohort average':
    'Des écarts identifiés par étudiant plutôt que par moyenne de promotion',
  'ISO 21001 requirements, compliance indicators, internal audits and improvement plans, kept in the same system as the evidence they refer to.':
    'Exigences ISO 21001, indicateurs de conformité, audits internes et plans d’amélioration, tenus dans le même système que les preuves auxquelles ils renvoient.',
  'Requirement register with compliance state': 'Registre des exigences avec état de conformité',
  'Internal audit preparation and findings': 'Préparation des audits internes et constats',
  'Non-conformity tracking and improvement plans': 'Suivi des non-conformités et plans d’amélioration',
  'An audit trail that already exists when the auditor arrives':
    'Une piste d’audit qui existe déjà quand l’auditeur arrive',
  'Improvement actions with owners and dates':
    'Des actions d’amélioration avec responsables et échéances',
  'Documentary structure aligned with ISO 21001': 'Une structure documentaire alignée sur ISO 21001',
  'Analysis over the institution’s own data: performance patterns, students at risk, and suggested actions. Results are decision support and remain subject to validation by the responsible staff.':
    'Des analyses sur les données propres de l’établissement : tendances de performance, étudiants à risque et actions suggérées. Les résultats sont une aide à la décision et restent soumis à la validation du personnel responsable.',
  'Academic performance analysis by cohort and module':
    'Analyse des performances académiques par promotion et par module',
  'Trend identification across periods': 'Identification des tendances entre périodes',
  'Detection of at-risk situations': 'Détection des situations à risque',
  'Suggested actions and an assistant over institutional data':
    'Actions suggérées et assistant sur les données de l’établissement',
  'Attention directed at the students who need it soonest':
    'Une attention dirigée vers les étudiants qui en ont besoin le plus tôt',
  'Patterns surfaced that a monthly report would miss':
    'Des tendances révélées qu’un rapport mensuel manquerait',
  'Analysis grounded in the institution’s own records':
    'Des analyses ancrées dans les dossiers propres de l’établissement',
  'Internships by year of study, with supervisors, a weekly journal, evaluation and validation: the bridge between the programme and the employer.':
    'Des stages par année d’études, avec tuteurs, journal hebdomadaire, évaluation et validation : le pont entre le programme et l’employeur.',
  'Placement records with host company and supervisor':
    'Fiches de stage avec entreprise d’accueil et tuteur',
  'A weekly internship journal, commented by the supervisor': 'Un journal de stage hebdomadaire, commenté par l’encadrant',
  'Evaluation out of 20 and formal validation': 'Évaluation sur 20 et validation formelle',
  'Follow-up per student and per cohort': 'Suivi par étudiant et par promotion',
  'Placements followed rather than merely recorded':
    'Des stages suivis plutôt que simplement enregistrés',
  'Evaluation captured in the student file': 'Une évaluation consignée dans le dossier de l’étudiant',
  'A usable view of employer relationships': 'Une vue exploitable des relations avec les employeurs',
  'Internship coordinators': 'Coordinateurs de stages',
  'Users, roles, permissions, branding, subscription and audit: the controls that make the institution’s space its own.':
    'Utilisateurs, rôles, permissions, identité visuelle, abonnement et audit : les réglages qui font de l’espace de l’établissement le sien.',
  'Users and role assignment': 'Utilisateurs et attribution des rôles',
  'View and write permissions per role, per module':
    'Permissions de lecture et d’écriture par rôle et par module',
  'Institution branding: logo, colours, sign-in page, theme':
    'Identité visuelle de l’établissement : logo, couleurs, page de connexion, thème',
  'Audit trail of sensitive actions and error log':
    'Piste d’audit des actions sensibles et journal des erreurs',
  'Subscription and module activation': 'Abonnement et activation des modules',
  'Access granted by function rather than by habit':
    'Un accès accordé selon la fonction plutôt que par habitude',
  'A space that carries the institution’s identity, not the vendor’s':
    'Un espace qui porte l’identité de l’établissement, pas celle de l’éditeur',
  'Actions traceable when a question is asked later':
    'Des actions traçables lorsqu’une question se pose plus tard',
  'Administrators': 'Administrateurs',
  'IT': 'Informatique',
  'Graduate tracking, employment outcomes and alumni relations. Announced on the roadmap and not available today: it is listed here so that interest in it can be recorded, not because it can be demonstrated.':
    'Suivi des diplômés, insertion professionnelle et relations avec les alumni. Annoncé sur la feuille de route et non disponible aujourd’hui : il figure ici pour que l’intérêt puisse être enregistré, pas parce qu’il peut être démontré.',
  'Graduate directory and cohort follow-up': 'Annuaire des diplômés et suivi des promotions',
  'Employment outcome tracking': 'Suivi de l’insertion professionnelle',
  'Alumni communication': 'Communication avec les alumni',
  'Employability evidence for accreditation and marketing':
    'Des preuves d’employabilité pour l’accréditation et la communication',
  'A maintained relationship with graduates': 'Une relation entretenue avec les diplômés',
  'Career services': 'Service carrières',
  'Alumni relations': 'Relations alumni',
  'Explore the EduScola platform': 'Explorer la plateforme EduScola',
  'Years of student history are the reason most institutions postpone changing systems. The migration is therefore treated as a project with its own stages, its own validation and its own reversibility, not as a data load performed the weekend before go-live.':
    'Des années d’historique étudiant sont la raison pour laquelle la plupart des établissements repoussent le changement de système. La migration est donc traitée comme un projet avec ses propres étapes, sa propre validation et sa propre réversibilité, et non comme un chargement de données effectué le week-end précédant la mise en service.',
  'Six stages. The institution validates the result before anything becomes authoritative, and the previous system stays available until it does.':
    'Six étapes. L’établissement valide le résultat avant que quoi que ce soit ne fasse foi, et l’ancien système reste disponible jusque-là.',
  'Audit of the existing data, applications and constraints: what exists, where it lives, what quality it is in, and what must be preserved for legal or accreditation reasons.':
    'Audit des données, applications et contraintes existantes : ce qui existe, où cela se trouve, dans quel état, et ce qui doit être conservé pour des raisons légales ou d’accréditation.',
  'Cleaning, normalisation and the rules that govern the transfer: how duplicates are resolved, how incomplete records are treated, what is deliberately not migrated.':
    'Nettoyage, normalisation et règles qui régissent le transfert : comment les doublons sont résolus, comment les dossiers incomplets sont traités, ce qui n’est délibérément pas migré.',
  'Import into a test environment, so the result can be examined before any decision is irreversible.':
    'Import dans un environnement de test, pour que le résultat puisse être examiné avant toute décision irréversible.',
  'Checks and formal acceptance by the institution. Counts, spot checks against the source, and confirmation by the services that own each dataset.':
    'Contrôles et recette formelle par l’établissement. Comptages, vérifications par sondage contre la source et confirmation par les services propriétaires de chaque jeu de données.',
  'Progressive move into production, service by service or cohort by cohort rather than all at once.':
    'Passage progressif en production, service par service ou promotion par promotion plutôt que tout à la fois.',
  'Training, support and stabilisation through the first full cycle: the period in which the questions that matter actually arise.':
    'Formation, accompagnement et stabilisation pendant le premier cycle complet : la période où les questions qui comptent se posent réellement.',
  'Institutions rarely have one source. A typical migration draws on four or five of these at once, each maintained by a different service.':
    'Les établissements ont rarement une seule source. Une migration type puise dans quatre ou cinq d’entre elles à la fois, chacune tenue par un service différent.',
  'The most common starting point: one file per service, each with its own conventions.':
    'Le point de départ le plus courant : un fichier par service, chacun avec ses propres conventions.',
  'Direct extraction from an existing schema, mapped onto the target model.':
    'Extraction directe depuis un schéma existant, projetée sur le modèle cible.',
  'Export-led migration where the incumbent system permits it.':
    'Migration par export lorsque le système en place le permet.',
  'Users, courses and enrolments from an existing LMS.':
    'Utilisateurs, cours et inscriptions issus d’un LMS existant.',
  'Registry, enrolment history and academic records.':
    'Registre, historique des inscriptions et dossiers académiques.',
  'In-house tools built around one service, often undocumented.':
    'Outils maison construits autour d’un service, souvent non documentés.',
  'Fee schedules, payment history and outstanding balances.':
    'Échéanciers, historique des paiements et soldes restant dus.',
  'Available today and planned, kept strictly apart. Nothing below is described as operational before it has been validated technically.':
    'Disponible aujourd’hui et prévu, strictement distingués. Rien ci-dessous n’est décrit comme opérationnel avant d’avoir été validé techniquement.',
  'Account provisioning and single sign-on for institutions on Microsoft 365.':
    'Provisionnement des comptes et authentification unique pour les établissements sous Microsoft 365.',
  'Google Workspace sign-in': 'Connexion Google Workspace',
  'Single sign-on for institutions using Google Workspace.':
    'Authentification unique pour les établissements utilisant Google Workspace.',
  'CSV / XLSX import': 'Import CSV / XLSX',
  'Guided import with column detection, for students, teachers and other registries.':
    'Import guidé avec détection des colonnes, pour les étudiants, les enseignants et les autres registres.',
  'Accounting and payroll systems': 'Systèmes de comptabilité et de paie',
  'Push of fee and payroll data into an external accounting system.':
    'Transfert des données de frais et de paie vers un système comptable externe.',
  'National student information exchanges': 'Échanges nationaux d’informations sur les étudiants',
  'Reporting to ministry or regulator platforms.':
    'Remontées vers les plateformes ministérielles ou réglementaires.',
  'Payment providers': 'Prestataires de paiement',
  'Online tuition payment collected directly through the platform.':
    'Paiement en ligne des frais de scolarité encaissé directement via la plateforme.',
  'If an integration you depend on is in the second list, say so when you request a demonstration. It changes the shape of a deployment plan, and it is better established before a contract than after one.':
    'Si une intégration dont vous dépendez figure dans la seconde liste, signalez-le lors de votre demande de démonstration. Cela change la forme d’un plan de déploiement, et mieux vaut l’établir avant un contrat qu’après.',
  'Three offers sized by the shape of the institution rather than by a feature count, and four things that make up the cost of a deployment. Pricing is established with you and communicated on quote.':
    'Trois offres dimensionnées selon la forme de l’établissement plutôt que selon un nombre de fonctionnalités, et quatre composantes qui font le coût d’un déploiement. Les tarifs sont établis avec vous et communiqués sur devis.',
  'Module availability follows the offer. Everything listed is in production today; nothing on this page depends on a roadmap item.':
    'La disponibilité des modules suit l’offre. Tout ce qui est listé est en production aujourd’hui ; rien sur cette page ne dépend d’un élément de la feuille de route.',
  'A deployment is not only a subscription. Being explicit about the four components avoids the conversation where a quote arrives larger than a price list implied.':
    'Un déploiement n’est pas seulement un abonnement. Expliciter les quatre composantes évite la conversation où un devis arrive plus élevé que ce qu’une grille tarifaire laissait entendre.',
  'Set-up, configuration to the institution\'s programmes and rules, data migration from the existing systems, and validation before go-live. Sized by the state of the existing data more than by the number of students.':
    'Mise en place, paramétrage selon les programmes et règles de l’établissement, migration des données depuis les systèmes existants et validation avant la mise en service. Dimensionnée par l’état des données existantes plus que par le nombre d’étudiants.',
  'The recurring cost of running the platform: hosting, isolation, backups, security updates and every functional improvement released during the term.':
    'Le coût récurrent de fonctionnement de la plateforme : hébergement, isolation, sauvegardes, mises à jour de sécurité et toutes les améliorations fonctionnelles publiées pendant la période.',
  'Training for each role, assistance through the first full academic cycle, and ongoing support. The level is part of the offer and can be reinforced.':
    'Formation pour chaque rôle, accompagnement pendant le premier cycle académique complet et support continu. Le niveau fait partie de l’offre et peut être renforcé.',
  'Integrations with systems particular to the institution, bespoke documents and reports, and functional additions requested by the establishment. Quoted separately, per scope.':
    'Intégrations avec les systèmes propres à l’établissement, documents et rapports sur mesure, et ajouts fonctionnels demandés par l’établissement. Devis séparé, par périmètre.',
  'A quote depends on the number of students, the number of sites, the modules retained, the state of the data to migrate and the level of support required. Those five things vary enough between institutions that a single published price would be wrong for almost everyone: high for a small centre, low for a multi-site group, and misleading for both.':
    'Un devis dépend du nombre d’étudiants, du nombre de sites, des modules retenus, de l’état des données à migrer et du niveau de support requis. Ces cinq paramètres varient assez d’un établissement à l’autre pour qu’un prix unique publié soit faux pour presque tout le monde : trop élevé pour un petit centre, trop bas pour un groupe multi-sites, et trompeur pour les deux.',
  'The demonstration request captures exactly those parameters, which is why a proposal usually follows the demonstration rather than preceding it.':
    'La demande de démonstration recueille exactement ces paramètres : c’est pourquoi une proposition suit généralement la démonstration au lieu de la précéder.',
  'Proof matters more than claims. This page lists the institutions and partners who have agreed to be named, and nothing else.':
    'Les preuves comptent plus que les affirmations. Cette page liste les établissements et partenaires qui ont accepté d’être nommés, et rien d’autre.',
  'Neivos works with five kinds of organisation around EduScola. Each has a different relationship with the product and appears differently on this page.':
    'Neivos travaille avec cinq types d’organisations autour d’EduScola. Chacun entretient une relation différente avec le produit et apparaît différemment sur cette page.',
  'Establishments running EduScola in production, and those trialling it on a defined scope before a wider deployment.':
    'Les établissements qui utilisent EduScola en production, et ceux qui l’expérimentent sur un périmètre défini avant un déploiement plus large.',
  'Universities, schools and training bodies collaborating on programme structures, competency frameworks and pedagogical practice.':
    'Universités, écoles et organismes de formation collaborant sur les structures de programmes, les référentiels de compétences et les pratiques pédagogiques.',
  'Providers whose platforms EduScola integrates with, and integrators who deploy it for their own customers.':
    'Les éditeurs dont les plateformes s’intègrent à EduScola, et les intégrateurs qui le déploient pour leurs propres clients.',
  'Teams working with Neivos on educational data analysis and the evaluation of what the intelligence module actually predicts.':
    'Les équipes qui travaillent avec Neivos sur l’analyse des données éducatives et l’évaluation de ce que le module d’intelligence prédit réellement.',
  'ISO 21001 specialists, accreditation consultants and organisations supporting institutions through certification.':
    'Spécialistes ISO 21001, consultants en accréditation et organisations accompagnant les établissements vers la certification.',
  'Each reference below carries the institution\'s name, its type, the nature of the collaboration and, where the institution has validated one, a quotation in its own words.':
    'Chaque référence ci-dessous porte le nom de l’établissement, son type, la nature de la collaboration et, lorsque l’établissement en a validé une, une citation dans ses propres mots.',
  'Institutions are named here only once they have authorised it in writing, and logos only once permission to publish the mark has been given. Rather than fill this section with placeholder names or unattributed quotations, it stays empty until there is something real to put in it. If you would like to speak to a reference institution about their deployment, ask us and we will arrange an introduction where the institution agrees.':
    'Les établissements ne sont nommés ici qu’une fois qu’ils l’ont autorisé par écrit, et les logos seulement une fois la permission de publier la marque accordée. Plutôt que de remplir cette section de noms fictifs ou de citations non attribuées, elle reste vide jusqu’à ce qu’il y ait quelque chose de réel à y mettre. Si vous souhaitez échanger avec un établissement de référence sur son déploiement, demandez-le-nous et nous organiserons une mise en relation avec l’accord de l’établissement.',
  'Two routes, depending on what you bring.': 'Deux voies, selon ce que vous apportez.',
  'Integrators and technology partners': 'Intégrateurs et partenaires technologiques',
  'If you deploy systems for educational institutions, or run a platform that would be more useful connected to the academic record, we are interested in the integration before the commercial arrangement.':
    'Si vous déployez des systèmes pour des établissements d’enseignement, ou exploitez une plateforme qui gagnerait à être reliée au dossier académique, l’intégration nous intéresse avant l’accord commercial.',
  'Academic and quality partners': 'Partenaires académiques et qualité',
  'Competency frameworks, assessment practice and ISO 21001 are areas where the product improves through contact with people who do the work. Those collaborations are named here with the partner\'s agreement.':
    'Les référentiels de compétences, les pratiques d’évaluation et ISO 21001 sont des domaines où le produit progresse au contact de ceux qui font le travail. Ces collaborations sont nommées ici avec l’accord du partenaire.',
  'Material on ISO 21001, the competency approach and the digital transformation of educational institutions, classified by theme, language, format and date.':
    'Des contenus sur ISO 21001, l’approche par compétences et la transformation numérique des établissements d’enseignement, classés par thème, langue, format et date.',
  'Filter by what you are looking for.': 'Filtrez selon ce que vous cherchez.',
  'Guides, white papers, case studies and videos are published here as they are produced, rather than listed in advance. In the meantime, the pages on the solution, the modules and migration answer most of what these documents will cover, and a demonstration answers the rest.':
    'Guides, livres blancs, études de cas et vidéos sont publiés ici au fur et à mesure de leur production, plutôt que listés à l’avance. En attendant, les pages sur la solution, les modules et la migration répondent à l’essentiel de ce que ces documents couvriront, et une démonstration répond au reste.',
  'A demonstration is only useful if it shows your institution\'s own reality. The more of this we know beforehand, the more precise the session will be. Only your name and email are required.':
    'Une démonstration n’est utile que si elle montre la réalité de votre établissement. Plus nous en savons à l’avance, plus la session sera précise. Seuls votre nom et votre e-mail sont obligatoires.',
  'University': 'Université',
  'Faculty': 'Faculté',
  'Training Center': 'Centre de formation',
  'Institute': 'Institut',
  'College': 'Collège',
  'Language School': 'École de langues',
  'Online Academy': 'Académie en ligne',
  'Research Center': 'Centre de recherche',
  'Spreadsheets, in-house tool, another ERP…': 'Tableurs, outil maison, un autre ERP…',
  'my-institution': 'mon-etablissement',
  'Apply for admission': 'Candidater à une admission',
  'Powered by': 'Propulsé par',
  'The management platform for schools and universities.': 'La plateforme de gestion des écoles et universités.',
  'Application submitted 🎉': 'Candidature envoyée 🎉',
  'Submit another application': 'Envoyer une autre candidature',
  'Submitting…': 'Envoi…',
  'Select a program…': 'Choisissez une filière…',
  'Fill in your details to submit an application.':
    'Renseignez vos informations pour déposer une candidature.',
  'First name': 'Prénom',
  'Last name': 'Nom',
  'Program': 'Programme',
  'Preferred start': 'Rentrée souhaitée',
  'Notes': 'Remarques',
  'Submit application': 'Envoyer la candidature',
  'e.g. acme': 'ex. acme',
  'e.g. CS': 'ex. INFO',
  'Anything you\'d like the admissions team to know':
    'Tout ce que vous souhaitez faire savoir au service des admissions',
  'Pre-enrollment': 'Pré-inscription',
  'Tell us about yourself and we\'ll get back to you with the next steps.':
    'Parlez-nous de vous et nous reviendrons vers vous avec les prochaines étapes.',
  'Date of birth': 'Date de naissance',
  'Place of birth': 'Lieu de naissance',
  'CIN / Passport': 'CIN / Passeport',
  'Gender': 'Genre',
  'Male': 'Masculin',
  'Female': 'Féminin',
  'Photo': 'Photo',
  'Choose a photo': 'Choisir une photo',
  'Bac type': 'Type de bac',
  'Bac year': 'Année du bac',
  'Submit pre-enrollment': 'Envoyer la pré-inscription',
  'e.g. Sciences': 'ex. Sciences',
  'e.g. 2025': 'ex. 2025',
  'Blog & News': 'Blog et actualités',
  'Stories, announcements, and insights from our community.':
    'Récits, annonces et éclairages de notre communauté.',
  'Search posts…': 'Rechercher un article…',
  'No posts published yet. Check back soon!': 'Aucun article publié pour l’instant. Revenez bientôt !',
  'No posts match your filters.': 'Aucun article ne correspond à vos filtres.',
  'Our Programs': 'Nos programmes',
  'Discover academic tracks designed to prepare you for what\'s next. Search below to find the right fit.':
    'Découvrez des parcours académiques conçus pour préparer la suite. Cherchez ci-dessous celui qui vous correspond.',
  'Search programs by name or code…': 'Rechercher un programme par nom ou par code…',
  'No programs are published yet. Check back soon!':
    'Aucun programme publié pour l’instant. Revenez bientôt !',
  'No programs match your search.': 'Aucun programme ne correspond à votre recherche.',
  'Reset your password': 'Réinitialiser votre mot de passe',
  'Enter the address you sign in with and we\'ll send you a link to choose a new password.':
    'Saisissez l’adresse avec laquelle vous vous connectez et nous vous enverrons un lien pour choisir un nouveau mot de passe.',
  'Send reset link': 'Envoyer le lien de réinitialisation',
  'Back to sign in': 'Retour à la connexion',
  'Teaching and learning, all in one place.': 'Enseigner et apprendre, tout au même endroit.',
  'Courses, students and teachers together in one place — build lessons, grade work and track progress from a single platform.':
    'Cours, étudiants et enseignants réunis au même endroit — construisez vos leçons, notez les travaux et suivez la progression depuis une seule plateforme.',
  'Cloud LMS': 'LMS dans le cloud',
  'Always in sync': 'Toujours synchronisé',
  'Secure by design': 'Sécurisé par conception',
  'Welcome back — let\'s pick up where you left off.':
    'Bon retour — reprenons là où vous vous étiez arrêté.',
  'Forgot your password?': 'Mot de passe oublié ?',
  'Show password': 'Afficher le mot de passe',
  'Set up your school on EduScola — you\'ll be its administrator.':
    'Créez votre établissement sur EduScola — vous en serez l’administrateur.',
  'Personal': 'Identité',
  'Confirm': 'Confirmation',
  'Full name': 'Nom complet',
  'Work email': 'E-mail professionnel',
  'Confirm password': 'Confirmer le mot de passe',
  'Phone number': 'Numéro de téléphone',
  'Already have an account? Sign in at your institution\'s own web address.':
    'Vous avez déjà un compte ? Connectez-vous à l’adresse web de votre établissement.',
  'Get your classroom online in minutes.': 'Mettez votre établissement en ligne en quelques minutes.',
  'Progress': 'Progression',
  'Re-enter your password': 'Saisissez à nouveau votre mot de passe',
  'you@school.edu': 'vous@ecole.edu',
  'Jane Doe': 'Prénom Nom',
  'Temporarily unavailable': 'Temporairement indisponible',
  'We could not load this sign-in page. This is usually brief.':
    'Impossible de charger cette page de connexion. Cela dure généralement peu de temps.',
  'Institution not found': 'Établissement introuvable',
  'Check the address or contact your administrator.': 'Vérifiez l’adresse ou contactez votre administrateur.',
  'Back to EduScola': 'Retour à EduScola',
  // ── 2026-10-20 — conversion to t(): sentences rebuilt whole (one key per sentence,
  // composed from the validated fragments above), the strings that had no French,
  // and the page SEO descriptions (they reach <head> directly now). ─────────────
  'Legal notice': 'Mentions légales',
  'Privacy policy': 'Politique de confidentialité',
  'EduScola is an enterprise product designed and engineered by <link>Neivos Groupe</link>.':
    'EduScola est un produit d’entreprise conçu et développé par <link>Neivos Groupe</link>.',
  '© {year} eduscola. All rights reserved.': '© {year} eduscola. Tous droits réservés.',
  '© {year} EduScola. All rights reserved.': '© {year} EduScola. Tous droits réservés.',
  'Thank you, {name}. We have received your message and sent a confirmation to {email}.':
    'Merci, {name}. Nous avons bien reçu votre message et envoyé une confirmation à {email}.',
  'I agree that my details may be used to answer my request, as described in the <link>privacy policy</link>.':
    'J’accepte que mes coordonnées soient utilisées pour répondre à ma demande, comme décrit dans la <link>politique de confidentialité</link>.',
  'Neivos is a technology company specialising in digital solutions for education and institutional management, and the publisher of EduScola.':
    'Neivos est une société technologique spécialisée dans les solutions numériques pour l’éducation et la gestion institutionnelle, et l’éditeur d’EduScola.',
  'EduScola is a SaaS educational ERP for higher education and vocational training institutions. It brings academic, pedagogical, administrative, financial and decision-making management into one platform.':
    'EduScola est un ERP éducatif SaaS destiné aux établissements d’enseignement supérieur et de formation professionnelle. Il réunit la gestion académique, pédagogique, administrative, financière et décisionnelle dans une seule plateforme.',
  'Neivos is the company that publishes, operates and is responsible for EduScola: a technology company specialising in digital solutions for education and institutional management.':
    'Neivos est la société qui édite, exploite et assume la responsabilité d’EduScola : une société technologique spécialisée dans les solutions numériques pour l’éducation et la gestion institutionnelle.',
  'Entries marked <mark>[à compléter]</mark> have not been supplied by the publisher yet and are deliberately left blank rather than approximated.':
    'Les mentions marquées <mark>[à compléter]</mark> n’ont pas encore été fournies par l’éditeur et sont volontairement laissées vides plutôt qu’approximées.',
  "Sign in to your institution's EduScola space. Every institution has its own address and its own branded sign-in page.":
    'Connectez-vous à l’espace EduScola de votre établissement. Chaque établissement dispose de sa propre adresse et de sa propre page de connexion à ses couleurs.',
  'No institution found with the code "{code}". Check the code and try again.':
    'Aucun établissement trouvé avec le code « {code} ». Vérifiez le code et réessayez.',
  "This is the first part of your institution's web address, for example <b>my-institution</b> in <b>my-institution.eduscola.net</b>.":
    'Il s’agit de la première partie de l’adresse web de votre établissement, par exemple <b>mon-etablissement</b> dans <b>mon-etablissement.eduscola.net</b>.',
  'Setting up a new institution instead? <link>Create your institution</link>.':
    'Vous mettez en place un nouvel établissement ? <link>Créer mon établissement</link>.',
  'News, stories, and updates from our school community.':
    'Actualités, histoires et mises à jour de la communauté de notre établissement.',
  // The tag filter's first chip: every tag.
  'tags::All': 'Tous',
  'Loading posts…': 'Chargement des articles…',
  'Page {page} of {count}': 'Page {page} sur {count}',
  'Read more': 'Lire la suite',
  Post: 'Article',
  'All posts': 'Tous les articles',
  'This post may have been unpublished.': 'Cet article a peut-être été dépublié.',
  'Back to blog': 'Retour au blog',
  '{count} view': '{count} vue',
  '{count} views': '{count} vues',
  "Get in touch, we'd love to hear from you.": 'Contactez-nous, nous serons ravis d’échanger avec vous.',
  'Tell us about your institution and we will prepare a demonstration of EduScola around the modules you actually need.':
    'Parlez-nous de votre établissement et nous préparerons une démonstration d’EduScola autour des modules dont vous avez réellement besoin.',
  'Thank you, {name}. We have sent a confirmation to {email} and our team will contact you to agree on a slot.':
    'Merci, {name}. Nous avons envoyé une confirmation à {email} et notre équipe vous contactera pour convenir d’un créneau.',
  'A guided tour of the EduScola interface, module by module, illustrated with real captures of the running application.':
    'Une visite guidée de l’interface EduScola, module par module, illustrée de captures réelles de l’application en fonctionnement.',
  '{module}: captured in the running application.': '{module} : capturé dans l’application en fonctionnement.',
  'The {module} screen of EduScola': 'L’écran {module} d’EduScola',
  'Competency frameworks, ISO 21001 quality management and educational intelligence in EduScola, with AI results positioned as decision support subject to validation.':
    'Référentiels de compétences, management de la qualité ISO 21001 et intelligence éducative dans EduScola, avec des résultats d’IA présentés comme une aide à la décision soumise à validation.',
  'Microsoft Entra ID / Teams': 'Microsoft Entra ID / Teams',
  'How EduScola migrates existing student, academic and financial data: a six-stage journey from diagnosis to support, with a clear separation between available and planned integrations.':
    'Comment EduScola migre les données étudiantes, académiques et financières existantes : un parcours en six étapes, du diagnostic à l’accompagnement, avec une séparation nette entre intégrations disponibles et prévues.',
  '{count} modules in production, covering the academic, administrative, pedagogical, financial and quality life of an institution. Availability depends on the offer chosen.':
    '{count} modules en production, couvrant la vie académique, administrative, pédagogique, financière et qualité d’un établissement. La disponibilité dépend de l’offre choisie.',
  'The functional coverage of EduScola: student records, planning, assessment and deliberation, finance, documents, online learning, competencies, quality, internships and administration.':
    'La couverture fonctionnelle d’EduScola : scolarité, planification, évaluation et délibération, finances, documents, enseignement en ligne, compétences, qualité, stages et administration.',
  '{count} further modules are announced on the roadmap and marked as such below: nothing on this page is presented as available before it is.':
    '{count} modules supplémentaires sont annoncés sur la feuille de route et signalés comme tels ci-dessous : rien sur cette page n’est présenté comme disponible avant de l’être.',
  '{module}: screenshot of the EduScola interface': '{module} : capture d’écran de l’interface EduScola',
  unlimited: 'illimité',
  'Up to {students} students, {teachers} teachers and {classes} classes':
    'Jusqu’à {students} étudiants, {teachers} enseignants et {classes} classes',
  'The three EduScola offers (Starter, Professional and Enterprise) and the four components of a deployment: implementation, SaaS subscription, support and specific developments.':
    'Les trois offres EduScola (Starter, Professionnel et Entreprise) et les quatre composantes d’un déploiement : implémentation, abonnement SaaS, accompagnement et développements spécifiques.',
  '{count} predefined sign-in and dashboard themes': '{count} thèmes prédéfinis pour la connexion et le tableau de bord',
  'Institutions, academic and technology partners, research laboratories and quality experts working with Neivos around EduScola.':
    'Établissements, partenaires académiques et technologiques, laboratoires de recherche et experts qualité qui travaillent avec Neivos autour d’EduScola.',
  '{name} logo': 'Logo de {name}',
  'Learn about the {program} program at eduscola.': 'Découvrez le programme {program} sur eduscola.',
  // The public programme pages say «programme»; the dashboard's «All programs» is «Toutes les filières».
  'programs::All programs': 'Tous les programmes',
  'This program may have been removed.': 'Ce programme a peut-être été retiré.',
  'Browse programs': 'Parcourir les programmes',
  '{count} year': '{count} an',
  '{count} years': '{count} ans',
  'Enrolled students': 'Étudiants inscrits',
  'About this program': 'À propos de ce programme',
  'Full program details are coming soon. Reach out to our admissions team to learn more about the curriculum, entry requirements, and career outcomes.':
    'Le détail complet du programme sera bientôt disponible. Contactez notre service des admissions pour en savoir plus sur le cursus, les conditions d’admission et les débouchés.',
  'Ready to join {program}?': 'Prêt à rejoindre {program} ?',
  'Start your application today, it only takes a few minutes.':
    'Déposez votre candidature dès aujourd’hui : cela ne prend que quelques minutes.',
  'Apply Now': 'Candidater',
  'Explore our academic programs and find the track that fits your goals.':
    'Découvrez nos programmes et trouvez le parcours qui correspond à vos objectifs.',
  'Loading programs…': 'Chargement des programmes…',
  'Articles, guides, white papers, case studies and videos from Neivos on ISO 21001, competency-based approaches and the digital transformation of education.':
    'Articles, guides, livres blancs, études de cas et vidéos de Neivos sur ISO 21001, les approches par compétences et la transformation numérique de l’éducation.',
  '{count} resource': '{count} ressource',
  '{count} resources': '{count} ressources',
  'Widen the selection above: there are resources published under other themes and formats.':
    'Élargissez la sélection ci-dessus : des ressources sont publiées sous d’autres thèmes et formats.',
  Article: 'Article',
  'How EduScola unifies academic, administrative, pedagogical, financial and quality management for higher education and vocational training institutions.':
    'Comment EduScola unifie la gestion académique, administrative, pédagogique, financière et qualité des établissements d’enseignement supérieur et de formation professionnelle.',
  'The {count} modules in production exist so that management can answer questions from the record rather than from a request to four services.':
    'Les {count} modules en production existent pour que la direction puisse répondre aux questions à partir du dossier, et non en sollicitant quatre services.',
  // ProgramCard (programme cards on the home page and /programmes).
  '{years} yr': '{years} an(s)',
  '{count} student': '{count} étudiant',
  '{count} students': '{count} étudiants',
  'Learn more': 'En savoir plus',

  // The site header's menu, from the 2026-11-27 design (new_design/).
  'AI & Quality': 'IA & Qualité',
  // The footer bar of the 2026-11-27 design.
  '© {year} EduScola — By <link>Neivos Groupe</link>': '© {year} EduScola — Par <link>Neivos Groupe</link>',
  Partners: 'Partenaires',
} satisfies Record<string, string>;

export default marketing;
