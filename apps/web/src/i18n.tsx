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

const FR: Record<string, string> = {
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
