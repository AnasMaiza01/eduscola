import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';

/**
 * Lightweight i18n (iteam/Audexy parity: fr/en with a language switcher) —
 * a dependency-free translation context. Keys cover the shell (navigation,
 * header, common actions); pages fall back to the key's English text when a
 * translation is missing, so partial coverage never breaks the UI.
 * The choice persists in localStorage ('eduscola.lang').
 */

export type Lang = 'en' | 'fr';
const LANG_KEY = 'eduscola.lang';

export const FR: Record<string, string> = {
  Dashboard: 'Tableau de bord',
  Programs: 'Filières',
  Modules: 'Modules',
  Students: 'Étudiants',
  Teachers: 'Enseignants',
  Courses: 'Matières',
  Classes: 'Classes',
  Grades: 'Notes',
  Deliberation: 'Délibération',
  Transcripts: 'Relevés de notes',
  Attendance: 'Assiduité',
  Exams: 'Examens',
  Rooms: 'Salles',
  Calendar: 'Calendrier',
  Timetable: 'Emploi du temps',
  'Daily Planning': 'Planning du jour',
  Analytics: 'Analytique',
  Internships: 'Stages',
  Documents: 'Documents',
  'Teacher Sessions': 'Séances enseignants',
  'E-Learning': 'E-Learning',
  Messages: 'Messagerie',
  Payments: 'Paiements',
  'Teacher Pay': 'Honoraires',
  Portals: 'Portails',
  'Teacher Portal': 'Portail enseignant',
  'Student Portal': 'Portail étudiant',
  'Parent Portal': 'Portail parent',
  Parents: 'Parents',
  Admissions: 'Admissions',
  Website: 'Site web',
  Blog: 'Blog',
  'Contact Inbox': 'Boîte de contact',
  Feedback: 'Retours',
  'Audit & Errors': 'Audit & erreurs',
  'Data Import': 'Import de données',
  Users: 'Utilisateurs',
  Roles: 'Rôles',
  Subscription: 'Abonnement',
  Settings: 'Paramètres',
  School: 'École',
  // Keyed 'Logout' because that is the button's actual label. A 'Sign out' entry
  // used to sit here translating a string the shell never renders, which made
  // the button look covered while it stayed English.
  Logout: 'Déconnexion',
  Cancel: 'Annuler',
  'Are you sure you want to sign out?': 'Voulez-vous vraiment vous déconnecter ?',
  'Toggle theme': 'Changer de thème',
  'Academic year': 'Année académique',
  Academics: 'Académique',
  People: 'Personnes',
  Planning: 'Planification',
  Finance: 'Finance',
  Communication: 'Communication',
  Insights: 'Analyses',
  Administration: 'Administration',
  'ISO 21001': 'ISO 21001',
  Competencies: 'Compétences',
  // Dashboard page
  'Good morning': 'Bonjour',
  'Good afternoon': 'Bon après-midi',
  'Good evening': 'Bonsoir',
  'You are signed in to': 'Vous êtes connecté à',
  'Unread messages': 'Messages non lus',
  'Quick actions': 'Actions rapides',
  'Plan usage': 'Utilisation du forfait',
  'View full calendar': 'Voir le calendrier complet',
  'Previous month': 'Mois précédent',
  'Next month': 'Mois suivant',
  // Grades page
  'Select a class, then enter a grade for each student and save them all at once.':
    'Sélectionnez une classe, puis saisissez une note pour chaque étudiant et enregistrez-les toutes en une fois.',
  Class: 'Classe',
  Category: 'Catégorie',
  'Select a class…': 'Sélectionner une classe…',
  'exam, CC…': 'examen, CC…',
  Exam: 'Examen',
  Rattrapage: 'Rattrapage',
  Project: 'Projet',
  'Save all grades': 'Enregistrer toutes les notes',
  'Enter at least one grade value.': 'Saisissez au moins une note.',
  'Pick a class to enter grades.': 'Choisissez une classe pour saisir les notes.',
  'Loading…': 'Chargement…',
  'No students enrolled in this class.': 'Aucun étudiant inscrit dans cette classe.',
  Student: 'Étudiant',
  'Existing grades': 'Notes existantes',
  Avg: 'Moy.',
  'New value': 'Nouvelle note',
  Coef: 'Coef.',
  'Grade history': 'Historique des notes',
  'Overall average': 'Moyenne générale',
  'No grades yet.': 'Aucune note pour le moment.',
  Value: 'Valeur',
  grades: 'notes',
  // Unified navigation: role-specific module labels (utils/moduleLabels.ts).
  'My Students': 'Mes étudiants',
  'My Courses': 'Mes cours',
  'My Classes': 'Mes classes',
  'My Grades': 'Mes notes',
  'My Attendance': 'Mes présences',
  'My Exams': 'Mes examens',
  'My Schedule': 'Mon emploi du temps',
  'My Payments': 'Mes paiements',
  'My Documents': 'Mes documents',
  'My Competencies': 'Mes compétences',
  "My Classes' Grades": 'Notes de mes classes',
  "My Classes' Attendance": 'Présences de mes classes',
  "My Classes' Exams": 'Examens de mes classes',
  "My Children's Courses": 'Cours de mes enfants',
  "My Children's Classes": 'Classes de mes enfants',
  "My Children's Grades": 'Notes de mes enfants',
  "My Children's Attendance": 'Présences de mes enfants',
  "My Children's Exams": 'Examens de mes enfants',
  "My Children's Schedule": 'Emploi du temps de mes enfants',
  "My Children's Payments": 'Paiements de mes enfants',
  "My Children's Documents": 'Documents de mes enfants',
  "My Children's Competencies": 'Compétences de mes enfants',
  'My Children': 'Mes enfants',
  Type: 'Type',
  Date: 'Date',
// Common actions
  'Save': 'Enregistrer',
  'Save changes': 'Enregistrer les modifications',
  'Delete': 'Supprimer',
  'Edit': 'Modifier',
  'Actions': 'Actions',
  'Search': 'Rechercher',
  'Reset': 'Réinitialiser',
  'Generate': 'Générer',
  'Import': 'Importer',
  'Export': 'Exporter',
  'Export CSV': 'Exporter CSV',
  'Upload': 'Téléverser',
  'Download': 'Télécharger',
  'Print': 'Imprimer',
  'Close': 'Fermer',
  'Back': 'Retour',
  'Confirm': 'Confirmer',
  'Discard': 'Abandonner',
  'Continue': 'Continuer',
  'No results': 'Aucun résultat',
  'Load more': 'Charger plus',
// Students
  'Add Student': 'Ajouter un étudiant',
  'Search students by name…': 'Rechercher un étudiant par nom…',
  'No students yet': 'Aucun étudiant pour le moment',
  'Set password': 'Définir le mot de passe',
// Teachers
  'Add Teacher': 'Ajouter un enseignant',
  'Search teachers…': 'Rechercher un enseignant…',
  'No teachers yet': 'Aucun enseignant pour le moment',
// Classes
  'Add Class': 'Ajouter une classe',
  'Roster': 'Effectif',
  'Enroll student': 'Inscrire un étudiant',
  'No classes yet': 'Aucune classe pour le moment',
// Courses
  'Add Course': 'Ajouter une matière',
  'No courses yet': 'Aucune matière pour le moment',
  'Code': 'Code',
  'Duration': 'Durée',
// Rooms
  'Add Room': 'Ajouter une salle',
  'Capacity': 'Capacité',
  'Equipment': 'Équipement',
  'No rooms yet': 'Aucune salle pour le moment',
// Grades
  'Average': 'Moyenne',
  'Coefficient': 'Coefficient',
  'No grades recorded': 'Aucune note enregistrée',
// Exams
  'Add Exam': 'Ajouter un examen',
  'Seating': 'Places',
  'Generate seating plan': 'Générer le plan de salle',
  'No exams scheduled': 'Aucun examen planifié',
// Attendance
  'Mark all present': 'Marquer tous présents',
  'Present': 'Présent',
  'Absent': 'Absent',
  'Late': 'En retard',
  'No sessions today': 'Aucune séance aujourd\'hui',
// Dashboard
  'Quick stats': 'Aperçu rapide',
  "Today's schedule": 'Emploi du temps d\'aujourd\'hui',
  'No upcoming classes': 'Aucune classe à venir',
// Settings
  'Platform logo': 'Logo de la plateforme',
  'Brand colours': 'Couleurs de la marque',
  'Upload logo': 'Téléverser le logo',
  'Upload favicon': 'Téléverser le favicon',
  'Upload background': 'Téléverser l\'arrière-plan',
  'Theme': 'Thème',
  'Two-factor authentication': 'Authentification à deux facteurs',
  'Set up MFA': 'Configurer la MFA',
  'Disable MFA': 'Désactiver la MFA',
  "Reset a user's password": 'Réinitialiser le mot de passe d\'un utilisateur',
  'Resend a verification email': 'Renvoyer un e-mail de vérification',
// Roles
  'Add Role': 'Ajouter un rôle',
  'Control who can do what': 'Contrôler qui peut faire quoi',
  'Delete role?': 'Supprimer le rôle ?',
  'Name': 'Nom',
  'Description': 'Description',
  'Feature access': 'Accès aux fonctionnalités',
  'Grant all': 'Tout accorder',
  'Clear': 'Effacer',
  'View': 'Voir',
// Subscription
  'Current plan': 'Forfait actuel',
  'Usage': 'Utilisation',
  'Features': 'Fonctionnalités',
  'Upgrade': 'Améliorer',
  'Top tier': 'Niveau supérieur',
  'Unlimited': 'Illimité',
// Users
  'New User': 'Nouvel utilisateur',
  'Sync All Users to Teams': 'Synchroniser tous les utilisateurs vers Teams',
  'Search users by email or name…': 'Rechercher un utilisateur par e-mail ou nom…',
  'Pending Activation': 'En attente d\'activation',
  'Active': 'Actif',
  'Failed': 'Échec',
  'Not configured': 'Non configuré',
  'Temporary password': 'Mot de passe temporaire',
// Timetable
  'Your weekly schedule': 'Votre emploi du temps hebdomadaire',
  'Drag a class onto the grid': 'Glissez une classe sur la grille',
  'Add Slot': 'Ajouter un créneau',
  'Show weekend': 'Afficher le week-end',
  'Whole school': 'Tout l\'établissement',
  'By class': 'Par classe',
  'By teacher': 'Par enseignant',
  'By room': 'Par salle',
  'No scheduled sessions yet': 'Aucune séance planifiée',
  'Undo': 'Annuler',
  'Redo': 'Rétablir',
  'Scheduling conflict': 'Conflit d\'horaire',
// Teacher Portal
  'My Internships': 'Mes stages',
  'My Sessions': 'Mes séances',
  'Start': 'Démarrer',
  'End': 'Fin',
// Teacher Sessions
  'Plan session': 'Planifier une séance',
  'Teacher attendance': 'Présence des enseignants',
  'All teachers': 'Tous les enseignants',
  'Justified': 'Justifié',
  'Mark': 'Marquer',
// Teacher Payments
  'Rates': 'Tarifs',
  'Record Payment': 'Enregistrer un paiement',
  'All statuses': 'Tous les statuts',
  'Unpaid': 'Impayé',
  'Paid': 'Payé',
  'Set rate': 'Définir le tarif',
  'History': 'Historique',
  'Auto-calculate': 'Calcul automatique',
  'From clocked sessions': 'À partir des séances pointées',
  'Mark as paid?': 'Marquer comme payé ?',
  'Delete payment?': 'Supprimer le paiement ?',
// Transcripts
  'Generate and view student report cards': 'Générer et consulter les bulletins',
  'All students (admin)': 'Tous les étudiants (admin)',
  'Academic Transcript': 'Relevé de notes académique',
  'Total credits': 'Total des crédits',
// Expenses
  'Expenses': 'Dépenses',
  'Add Expense': 'Ajouter une dépense',
  'All categories': 'Toutes les catégories',
  'Amount': 'Montant',
  'Status': 'Statut',
  'No expenses recorded': 'Aucune dépense enregistrée',
  'Delete expense?': 'Supprimer la dépense ?',
// Installments
  'Installment Plans': 'Plans de paiement',
  'New Plan': 'Nouveau plan',
  'No installment plans created': 'Aucun plan de paiement créé',
  'Delete plan?': 'Supprimer le plan ?',
  'Mark Paid': 'Marquer payé',
// Cash Register
  'Cash Register': 'Caisse',
  'Add Transaction': 'Ajouter une transaction',
  'Current Balance': 'Solde actuel',
  'This Period Credits': 'Crédits de la période',
  'This Period Debits': 'Débits de la période',
  'Net': 'Net',
  'Today': 'Aujourd\'hui',
  'This Week': 'Cette semaine',
  'This Month': 'Ce mois',
  'Credit (incoming)': 'Crédit (entrant)',
  'Debit (outgoing)': 'Débit (sortant)',
// Messages
  'Inbox': 'Boîte de réception',
  'Sent': 'Envoyés',
  'Compose': 'Composer',
  'No messages': 'Aucun message',
  'Subject': 'Sujet',
  'Reply': 'Répondre',
  'Forward': 'Transférer',
// Documents
  'Request document': 'Demander un document',
  'No documents': 'Aucun document',
  'Ready': 'Prêt',
  'Delivered': 'Livré',
  'Rejected': 'Rejeté',
// Internships
  'New Internship': 'Nouveau stage',
  'Company': 'Entreprise',
  'Period': 'Période',
  'No internships': 'Aucun stage',
// Programs
  'Add Program': 'Ajouter une filière',
  'No programs yet': 'Aucune filière pour le moment',
// Deliberation
  'Jury': 'Jury',
  'Decisions': 'Décisions',
  'Mentions': 'Mentions',
  'Module debts': 'Dettes de modules',
// Feedback & Modals
  'Report a problem': 'Signaler un problème',
  'Submit report': 'Soumettre le rapport',
  'Something is broken': 'Quelque chose ne fonctionne pas',
  'Display / layout issue': 'Problème d\'affichage',
  'Other problem': 'Autre problème',
  'Attach a screenshot': 'Joindre une capture d\'écran',
  'Notifications': 'Notifications',
  "You're all caught up": 'Vous êtes à jour',
  'View all messages': 'Voir tous les messages',
  'AI Assistant': 'Assistant IA',
  'Ask a question…': 'Poser une question…',
  'Search…': 'Rechercher…',
  'Type to search…': 'Tapez pour rechercher…',
// Common form labels
  'Email': 'E-mail',
  'Password': 'Mot de passe',
  'Phone': 'Téléphone',
  'Address': 'Adresse',
  'Full Name': 'Nom complet',
  'Role': 'Rôle',
  'Mark as paid': 'Marquer comme payé',
  'Mark as delivered': 'Marquer comme livré',
  'Mark as rejected': 'Marquer comme rejeté',
  'Are you sure?': 'Êtes-vous sûr ?',
  'This action cannot be undone.': 'Cette action est irréversible.',
  'Loading': 'Chargement',
  'Error': 'Erreur',
  'Success': 'Succès',
  'Info': 'Info',
  'Warning': 'Avertissement',
  'Enabled': 'Activé',
  'Disabled': 'Désactivé',
  'Default': 'Par défaut',
  'None': 'Aucun',
  'All': 'Tout',
  'Other': 'Autre',
  'Custom': 'Personnalisé',
  'Required': 'Requis',
  'Optional': 'Optionnel',
// Navigation
  'Home': 'Accueil',
  'Profile': 'Profil',
  'Help': 'Aide',
  'Documentation': 'Documentation',
  'Sign out': 'Se déconnecter',
  'Sign in': 'Se connecter',
  'Register': 'S\'inscrire',
// Settings extras
  'General': 'Général',
  'Security': 'Sécurité',
  'Privacy': 'Confidentialité',
  'Language': 'Langue',
  'Appearance': 'Apparence',
// Student detail
  'Personal Info': 'Informations personnelles',
  'Contact Info': 'Coordonnées',
  'Academic Info': 'Informations académiques',
  'Enrolled Classes': 'Classes inscrites',
  'No classes enrolled': 'Aucune classe inscrite',
  'No contact information': 'Aucune coordonnée',
// Table headers
  'ID': 'Identifiant',
  'Created': 'Créé',
  'Updated': 'Mis à jour',
  'Modified': 'Modifié',
  'Author': 'Auteur',
  'Order': 'Ordre',
  'Position': 'Position',
};

interface I18nContextValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string) => string;
}
const I18nContext = createContext<I18nContextValue>({ lang: 'en', setLang: () => undefined, t: (k) => k });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'fr'));
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    localStorage.setItem(LANG_KEY, l);
    // No reload: switching re-renders in place. Strings from the FR map above
    // re-render because `t` depends on `lang`; the whole-page auto-translator's
    // in-place DOM edits are undone by its own cleanup when AppShell re-runs the
    // effect for the new language (see autotranslate.ts).
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const t = useCallback((key: string) => (lang === 'fr' ? (FR[key] ?? key) : key), [lang]);
  return <I18nContext.Provider value={{ lang, setLang, t }}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

/** FR/EN toggle for the header. */
export function LanguageSwitcher() {
  const { lang, setLang } = useI18n();
  return (
    <div className="flex overflow-hidden rounded-lg border border-surface-200 text-xs font-bold dark:border-surface-700">
      {(['en', 'fr'] as Lang[]).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          className={
            'px-2 py-1.5 uppercase transition ' +
            (lang === l ? 'bg-brand-600 text-white' : 'text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800')
          }
        >
          {l}
        </button>
      ))}
    </div>
  );
}
