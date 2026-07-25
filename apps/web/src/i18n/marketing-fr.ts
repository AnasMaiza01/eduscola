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
};
