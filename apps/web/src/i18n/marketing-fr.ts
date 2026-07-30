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
  'Educational ERP for higher education and vocational training — academic, administrative, financial and decision-making management in one place.':
    'ERP éducatif pour l’enseignement supérieur et la formation professionnelle — gestion académique, administrative, financière et décisionnelle en un seul endroit.',
  'All rights reserved.': 'Tous droits réservés.',
  Menu: 'Menu',

  // ── homepage, §7 zoning ───────────────────────────────────────────────────
  // The slogan and the hero wording come from the cahier des charges itself
  // (its cover page, and §7 Zone 2's «titre proposé» / «texte proposé») — so
  // the French here is the CDC's own, not a translation of our English.
  'More than an ERP, an intelligent assistant for education':
    'Plus qu’un ERP, un assistant intelligent pour l’éducation',
  'Run your institution on': 'Pilotez votre établissement avec',
  'one unified educational platform': 'une plateforme éducative unifiée',
  'EduScola brings student administration, teaching, online learning, quality, competencies and decision support together in an ERP designed for higher education and vocational training.':
    'EduScola centralise la scolarité, la pédagogie, l’enseignement en ligne, la qualité, les compétences et l’aide à la décision dans un ERP conçu pour l’enseignement supérieur et la formation professionnelle.',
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
  'Migration is treated as a project with its own stages and its own acceptance — not as a data load performed the weekend before go-live. The previous system stays available until your teams have validated the result.':
    'La migration est traitée comme un projet, avec ses étapes et sa recette — et non comme un chargement de données effectué le week-end précédant la mise en production. L’ancien système reste disponible jusqu’à la validation par vos équipes.',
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
  'EduScola brings academic, administrative, pedagogical, financial and quality management into a single platform — so that the same fact is recorded once and read everywhere it matters.':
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
  'Functional schema — every actor reads from and writes to the same institutional record.':
    'Schéma fonctionnel — chaque acteur lit et écrit dans le même dossier institutionnel.',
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
  'No screenshot — this module is not in production yet.':
    'Aucune capture d’écran — ce module n’est pas encore en production.',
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
  'Online learning': 'Apprentissage en ligne',
  'Competency framework': 'Approche par compétences',
  'Quality and accreditation': 'Qualité et accréditation',
  'Educational intelligence': 'Intelligence éducative',
  'Internships and company relations': 'Stages et relations entreprises',
  'Alumni and employability': 'Diplômés et insertion professionnelle',

  // ── page: Intelligence, quality, competencies ────────────────────────────
  Differentiators: 'Différenciateurs',
  'Educational intelligence, quality and competencies': 'Intelligence éducative, qualité et compétences',
  'The competency approach': 'L’approche par compétences',
  'Quality and ISO 21001': 'Qualité et ISO 21001',
  'Why it matters at accreditation': 'Pourquoi cela compte lors de l’accréditation',
  'What EduScola claims, precisely': 'Ce qu’EduScola affirme, précisément',
  'Performance analysis': 'Analyse des performances',
  'Trends and risk': 'Tendances et situations à risque',
  'Recommended actions': 'Recommandations d’actions',
  'Results are an aid to analysis, not a decision': 'Les résultats sont une aide à l’analyse, pas une décision',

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
  'On the roadmap — not available today': 'Dans la feuille de route — non disponible aujourd’hui',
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
  Staff: 'Personnel administratif',
  'Teachers & parents': 'Enseignants et parents',
  "Don't know your institution's code?": 'Vous ne connaissez pas le code de votre établissement ?',

  // ── closing call to action, shared by every content page ─────────────────
  'See it against your own institution': 'Voyez-le sur votre propre établissement',
  'A demonstration is prepared around the modules you actually need — tell us about your establishment and we will build the session on that.':
    'La démonstration est préparée autour des modules dont vous avez réellement besoin : parlez-nous de votre établissement et nous construirons la séance sur cette base.',

  'An educational ERP is bought by management, configured by IT, and lived in by everyone else. Each of these publics has a different first question — these are the answers.': 'Un ERP éducatif est acheté par la direction, configuré par l\'informatique, et utilisé au quotidien par tous les autres. Chacun de ces publics a une question différente — voici les réponses.',
  'An offer for every size of institution': 'Une offre pour chaque taille d\'établissement',
  'Built in Tunisia, for schools everywhere': 'Conçu en Tunisie, pour les écoles du monde entier',
  'Designed for scale & isolation': 'Conçu pour l\'échelle et l\'isolation',
  'Designed for universities, faculties, schools and training centers — each fully independent.': 'Conçu pour les universités, facultés, écoles et centres de formation — chacun totalement indépendant.',
  'EduScola brings admissions, academics, and administration together in one place — so your team spends less time on paperwork and more time on students.': 'EduScola réunit les admissions, les études et l\'administration en un seul endroit — pour que votre équipe passe moins de temps sur la paperasse et plus de temps avec les étudiants.',
  'Engineered in Tunisia': 'Conçu en Tunisie',
  'Everything your institution runs on': 'Tout ce dont votre établissement a besoin',
  'Find the academic track that fits your goals.': 'Trouvez la filière qui correspond à vos objectifs.',
  'Fourteen integrated modules in production, from admissions to accreditation — each institution with its own structure and data. Module availability depends on the chosen offer.': 'Quatorze modules intégrés en production, des admissions à l\'accréditation — chaque établissement avec sa propre structure et ses données. La disponibilité des modules dépend de l\'offre choisie.',
  'From sign-up to a live tenant in minutes': 'De l\'inscription à un locataire actif en quelques minutes',
  'Launch your institution on EduScola': 'Lancer votre établissement sur EduScola',
  'One platform serving many institutions — each in its own fully isolated space, never sharing data.': 'Une plateforme au service de nombreux établissements — chacun dans son espace totalement isolé, sans jamais partager de données.',
  'Self-service onboarding — no deployment, no infrastructure, no waiting on IT.': 'Inscription en libre-service — pas de déploiement, pas d\'infrastructure, pas d\'attente informatique.',
  'Three levels of coverage, from a single structure to a multi-site group. Pricing is established with you and communicated on quote.': 'Trois niveaux de couverture, d\'une structure unique à un groupe multisite. La tarification est établie avec vous et communiquée sur devis.',
  'What each role gets out of it': 'Ce que chaque rôle en retire',
  'Most popular': 'Le plus populaire',
  'News, stories, and updates from our community.': 'Actualités, histoires et mises à jour de notre communauté.',
};
