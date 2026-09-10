import { Catalogue } from './marketing-locale';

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
export const FR: Catalogue = {
  // ── navigation, chrome, calls to action ──────────────────────────────────
  Home: 'Accueil',
  Solution: 'Solution',
  Modules: 'Modules',
  Offers: 'Offres',
  Resources: 'Ressources',
  Contact: 'Contact',
  Apply: 'Candidater',
  Programs: 'Filières',
  Blog: 'Blog',
  'Sign in': 'Se connecter',
  'Request a demonstration': 'Demander une démonstration',
  'Request a proposal': 'Demander une proposition',
  'Ask a question': 'Poser une question',
  'Start your institution': 'Créer votre établissement',
  'Create your organization': 'Créer votre organisation',
  'Contact us': 'Nous contacter',
  'Get help': 'Obtenir de l’aide',
  // Header group triggers. Short on purpose: they sit in a tight bar, and
  // each must predict its contents (see SiteHeader.tsx).
  About: 'À propos',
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
  'All rights reserved.': 'Tous droits réservés.',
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
  'Run your institution on': 'Pilotez votre établissement avec',
  'one unified educational platform': 'une plateforme éducative unifiée',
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
  Students: 'Étudiants',
  Teachers: 'Enseignants',
  Administration: 'Administration',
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
  Dashboard: 'Tableau de bord',
  Analytics: 'Analytique',
  'Student records': 'Scolarité et dossiers étudiants',
  'Courses and programmes': 'Matières et programmes',
  'Planning and timetables': 'Planification et emplois du temps',
  'Assessment and deliberation': 'Évaluation et délibération',
  Attendance: 'Assiduité',
  Examinations: 'Examens',
  Finance: 'Finances',
  Documents: 'Documents',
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
  Essential: 'Essentielle',
  Professional: 'Professionnelle',
  Institutional: 'Institutionnelle',
  'Small structures': 'Petites structures',
  'Structured institutions': 'Établissements structurés',
  'Large structures and groups': 'Grandes structures et groupes',
  'Included in every offer': 'Inclus dans toutes les offres',
  'These are not sold by tier. They carry no subscription gate in the product, so an Essential institution has exactly the same access to them as an Institutional one.':
    'Ces éléments ne sont pas vendus par palier. Ils ne portent aucune restriction d’abonnement dans le produit : un établissement en offre Essentielle y accède exactement comme un établissement en offre Institutionnelle.',
  'Up to 200 students, 20 teachers and 50 classes': 'Jusqu’à 200 étudiants, 20 enseignants et 50 classes',
  'Up to 1 000 students, 100 teachers and 500 classes': 'Jusqu’à 1 000 étudiants, 100 enseignants et 500 classes',
  'Unlimited students, teachers and classes': 'Étudiants, enseignants et classes en nombre illimité',
  'Everything in Essential': 'Tout le contenu de l’offre Essentielle',
  'Everything in Professional': 'Tout le contenu de l’offre Professionnelle',
  '3 predefined sign-in and dashboard themes': '3 thèmes prédéfinis pour la connexion et le tableau de bord',
  '5 predefined sign-in and dashboard themes': '5 thèmes prédéfinis pour la connexion et le tableau de bord',
  '8 predefined sign-in and dashboard themes': '8 thèmes prédéfinis pour la connexion et le tableau de bord',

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
  Theme: 'Thème',
  Language: 'Langue',
  Date: 'Date',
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
  'EduScola is a solution developed and operated by Neivos, a technology company specialising in digital solutions for education and institutional management.':
    'EduScola est une solution développée et opérée par Neivos, société technologique spécialisée dans les solutions numériques pour l’éducation et la gestion institutionnelle.',
  'EduScola is the product. Neivos is the company.': 'EduScola est le produit. Neivos est la société éditrice.',
  'Mission and vision': 'Mission et vision',
  Mission: 'Mission',
  Vision: 'Vision',
  Commitments: 'Engagements',
  History: 'Historique',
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
  Name: 'Nom',
  Email: 'Adresse électronique',
  Phone: 'Téléphone',
  Organization: 'Organisation',
  Role: 'Fonction',
  Message: 'Message',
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
  'Select…': 'Sélectionner…',
  Yes: 'Oui',
  No: 'Non',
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
  'No institution found with the code "': 'Aucun établissement trouvé avec le code "',
  '". Check the code and try again.': '". Vérifiez le code et réessayez.',
  "This is the first part of your institution's web address, for example":
    'Il s’agit de la première partie de l’adresse web de votre établissement, par exemple',
  in: 'dans',
  'Timetable, grades, attendance, documents and payments.': 'Emploi du temps, notes, présence, documents et paiements.',
  'Classes, marks, attendance, internships and messages.': 'Classes, notes, présence, stages et messages.',
  'The full administrative, academic and financial back office.':
    'L’ensemble du back-office administratif, pédagogique et financier.',
  "It is in the invitation email your institution sent you. If you cannot find it, ask your institution's administrator, for security reasons we cannot look it up for you.":
    'Il figure dans l’e-mail d’invitation envoyé par votre établissement. Si vous ne le trouvez pas, demandez-le à l’administrateur de votre établissement : pour des raisons de sécurité, nous ne pouvons pas le retrouver pour vous.',
  'Setting up a new institution instead?': 'Vous mettez en place un nouvel établissement ?',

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
  'From sign-up to a live tenant in minutes': 'De l\'inscription à un locataire actif en quelques minutes',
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
  'Learn more about': 'En savoir plus sur',

  // ── homepage: "Discover EduScola in action" (§7 Zone 3) ──────────────────
  'See it working': 'Le produit en fonctionnement',
  'Discover EduScola in action': 'Découvrez EduScola en action',
  'One platform to centralise the academic, administrative and financial management of your institution.':
    'Une plateforme complète pour centraliser la gestion académique, administrative et financière de votre établissement.',
  'Guided walkthrough of the platform:': 'Visite guidée de la plateforme :',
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
  'Intended outcome:': 'Résultat recherché :',
  'management centralised in one place, and a clearer view of what is actually happening in the institution.':
    'une gestion centralisée en un seul endroit, et une meilleure visibilité sur ce qui se passe réellement dans l’établissement.',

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
  ': captured in the running application.': ': capturé dans l’application en fonctionnement.',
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
};
