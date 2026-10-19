/**
 * The Statistics module's own strings, in both languages, side by side.
 *
 * Not the global FR map + runtime auto-translator: figures with definitions
 * ("re-enrolment", "collected", "outstanding") must read exactly as validated,
 * not as a machine guessed them, so the page is `data-no-translate` and every
 * string comes from here. Each entry MUST carry both `en` and `fr` (the type
 * enforces it); `{name}` placeholders are filled by `statsText()`, and the
 * statistics e2e suite checks that both languages use the same placeholders.
 *
 * Pure data with no browser dependency — the backend e2e suite imports it.
 */
export const STATISTICS_TEXT = {
  // Page + tabs
  title: { en: 'Statistics', fr: 'Statistiques' },
  subtitle: {
    en: 'Institution figures for {year}, computed from the records in EduScola.',
    fr: "Indicateurs de l'établissement pour {year}, calculés à partir des données d'EduScola.",
  },
  subtitleNoYear: { en: 'Institution figures, computed from the records in EduScola.', fr: "Indicateurs de l'établissement, calculés à partir des données d'EduScola." },
  tabsLabel: { en: 'Statistics sections', fr: 'Rubriques des statistiques' },
  tabOverview: { en: 'Overview', fr: "Vue d'ensemble" },
  tabEnrollment: { en: 'Enrolment', fr: 'Effectifs' },
  tabTeachers: { en: 'Teachers', fr: 'Enseignants' },
  tabGrades: { en: 'Assessments', fr: 'Évaluations' },
  tabAttendance: { en: 'Attendance', fr: 'Assiduité' },
  tabFinance: { en: 'Finance', fr: 'Finances' },

  // Generic states
  loading: { en: 'Loading statistics…', fr: 'Chargement des statistiques…' },
  errorTitle: { en: 'Statistics could not be loaded', fr: 'Impossible de charger les statistiques' },
  errorForbidden: { en: 'You do not have access to this section.', fr: "Vous n'avez pas accès à cette rubrique." },
  retry: { en: 'Retry', fr: 'Réessayer' },
  viewDetails: { en: 'View details', fr: 'Voir le détail' },
  openRecords: { en: 'Open the records', fr: 'Ouvrir les fiches' },
  notAvailable: { en: 'Not available', fr: 'Non disponible' },
  sampleSize: { en: 'n = {n}', fr: 'n = {n}' },
  basedOn: { en: 'Based on {n}', fr: 'Sur {n}' },
  noData: { en: 'No data for this year.', fr: 'Aucune donnée pour cette année.' },
  sourcesUnavailable: {
    en: 'Some sources did not answer ({sources}); their figures are shown as not available, not as zero.',
    fr: "Certaines sources n'ont pas répondu ({sources}) : leurs chiffres sont indiqués comme non disponibles, pas comme nuls.",
  },
  demoExcluded: {
    en: 'Demonstration data is excluded from every figure.',
    fr: 'Les données de démonstration sont exclues de tous les chiffres.',
  },

  // Reasons (MetricReason codes)
  reason_no_academic_year: { en: 'No academic year is selected or active.', fr: "Aucune année universitaire n'est sélectionnée ou active." },
  reason_no_previous_year: { en: 'There is no previous academic year to compare with.', fr: "Il n'y a pas d'année universitaire précédente pour comparer." },
  reason_small_sample: { en: 'Too few records for a reliable rate (n = {n}).', fr: 'Trop peu de données pour un taux fiable (n = {n}).' },
  reason_no_data: { en: 'No records for this period.', fr: 'Aucune donnée pour cette période.' },
  reason_source_unavailable: { en: 'The data source did not answer.', fr: "La source de données n'a pas répondu." },
  reason_unassigned_pairs_not_derivable: {
    en: 'The subjects each group should have are not recorded per group, so missing teacher assignments cannot be listed.',
    fr: "Les matières attendues de chaque groupe ne sont pas enregistrées par groupe : les affectations manquantes ne peuvent pas être listées.",
  },
  reason_final_results_not_reliable: {
    en: 'Final averages and pass rates are not shown yet: exam marks and jury deliberations are still too incomplete.',
    fr: "Les moyennes finales et taux de réussite ne sont pas encore affichés : les notes d'examen et les délibérations sont encore trop incomplètes.",
  },
  reason_inconsistent_sources: {
    en: 'The grade and enrolment records disagree for this year, so no rate is shown.',
    fr: "Les notes et les inscriptions ne concordent pas pour cette année : aucun taux n'est affiché.",
  },

  // Overview
  kpiEnrolled: { en: 'Enrolled students', fr: 'Étudiants inscrits' },
  kpiEnrolledHint: { en: 'Distinct people, {year}', fr: 'Personnes distinctes, {year}' },
  kpiChange: { en: 'Change vs previous year', fr: "Évolution sur l'année précédente" },
  kpiChangeHint: { en: '{prev} in {year}', fr: '{prev} en {year}' },
  kpiTeachers: { en: 'Teachers this year', fr: "Enseignants de l'année" },
  kpiGroupsWithout: { en: 'Groups without any teacher assignment', fr: 'Groupes sans aucune affectation' },
  kpiGroupsWithoutHint: { en: 'out of {n} groups', fr: 'sur {n} groupes' },
  kpiCollection: { en: 'Collection rate', fr: 'Taux de recouvrement' },
  kpiCollectionHint: { en: '{collected} collected of {billed}', fr: '{collected} encaissés sur {billed}' },
  kpiAttendance: { en: 'Attendance rate', fr: "Taux d'assiduité" },
  kpiAttendanceHint: { en: '{n} attendance records', fr: '{n} relevés de présence' },

  // Enrolment
  enrollmentRows: { en: '{n} enrolment records for {people} people', fr: '{n} inscriptions pour {people} personnes' },
  previousEnrolled: { en: 'Enrolled in {year}', fr: 'Inscrits en {year}' },
  reEnrollment: { en: 'Re-enrolment rate', fr: 'Taux de réinscription' },
  reEnrollmentDef: {
    en: 'People enrolled in {prev} who are enrolled again in {year}, out of the people of {prev} who can be traced. This is not retention: graduations and drop-outs are not recorded reliably, so a graduate who left counts as not re-enrolled.',
    fr: "Personnes inscrites en {prev} et de nouveau inscrites en {year}, sur les personnes de {prev} qu'on peut suivre. Ce n'est pas un taux de rétention : les diplomations et abandons ne sont pas enregistrés de façon fiable, un diplômé parti compte donc comme non réinscrit.",
  },
  byProgram: { en: 'Students by programme', fr: 'Étudiants par filière' },
  byGroup: { en: 'Students by group', fr: 'Étudiants par groupe' },
  gender: { en: 'Gender', fr: 'Genre' },
  nationality: { en: 'Nationality', fr: 'Nationalité' },
  gender_female: { en: 'Female', fr: 'Féminin' },
  gender_male: { en: 'Male', fr: 'Masculin' },
  gender_other: { en: 'Other', fr: 'Autre' },
  gender_unspecified: { en: 'Not specified', fr: 'Non renseigné' },
  nationality_other: { en: 'Other nationalities (fewer than {n} students each)', fr: 'Autres nationalités (moins de {n} étudiants chacune)' },
  nationality_unspecified: { en: 'Not specified', fr: 'Non renseignée' },
  unnamed: { en: 'Not assigned', fr: 'Non affecté' },
  students: { en: 'Students', fr: 'Étudiants' },
  showAll: { en: 'Show all ({n})', fr: 'Tout afficher ({n})' },
  showLess: { en: 'Show fewer', fr: 'Afficher moins' },
  enrollmentDef: {
    en: 'A student counts once per year (same person, several records = one), excluding cancelled, deleted and pre-enrolled records.',
    fr: "Un étudiant compte une fois par année (même personne, plusieurs fiches = une), hors inscriptions annulées, supprimées et pré-inscriptions.",
  },

  // Teachers
  teachersPrev: { en: 'Teachers in {year}', fr: 'Enseignants en {year}' },
  teachersDef: {
    en: 'Teachers attached to the academic year. Active/inactive status is not used: it is blank for most imported teachers.',
    fr: "Enseignants rattachés à l'année universitaire. Le statut actif/inactif n'est pas utilisé : il est vide pour la plupart des enseignants importés.",
  },
  assignments: { en: 'Subject assignments', fr: 'Affectations de matières' },
  assignmentsPairs: { en: '{n} (group, subject) assignments', fr: '{n} affectations (groupe, matière)' },
  teachersAssigned: { en: '{n} teachers assigned', fr: '{n} enseignants affectés' },
  perTeacher: { en: 'Assignments per teacher', fr: 'Affectations par enseignant' },
  perTeacherBucket: { en: '{bucket} assignment(s)', fr: '{bucket} affectation(s)' },
  teachersCount: { en: 'Teachers', fr: 'Enseignants' },
  unassignedPairs: { en: 'Subjects without a teacher', fr: 'Matières sans enseignant' },

  // Grades
  pairCoverage: { en: 'Assignments with CC marks', fr: 'Affectations avec des notes CC' },
  pairCoverageDef: { en: 'Share of recorded (group, subject) assignments with at least one continuous-assessment mark.', fr: "Part des affectations (groupe, matière) ayant au moins une note de contrôle continu." },
  studentCoverage: { en: 'Students with CC marks', fr: 'Étudiants ayant des notes CC' },
  studentCoverageDef: { en: 'Share of enrolled students with at least one continuous-assessment mark this year.', fr: "Part des étudiants inscrits ayant au moins une note de contrôle continu cette année." },
  ccDistribution: { en: 'CC note distribution', fr: 'Répartition des notes CC' },
  ccDistributionDef: {
    en: 'One CC note per student and subject: the coefficient-weighted average of its CC marks, as in Gestion notes CC. Ranges include their lower bound; 16–20 includes 20.',
    fr: "Une note CC par étudiant et par matière : la moyenne pondérée par les coefficients de ses notes CC, comme dans Gestion notes CC. Chaque tranche inclut sa borne basse ; 16–20 inclut 20.",
  },
  ccMean: { en: 'Mean CC note', fr: 'Note CC moyenne' },
  ccNotes: { en: 'CC notes', fr: 'Notes CC' },
  finalResults: { en: 'Final results', fr: 'Résultats finaux' },
  examMarks: { en: '{n} exam marks recorded this year', fr: "{n} notes d'examen saisies cette année" },

  // Attendance
  attendanceDef: {
    en: 'Present ÷ (present + absent). A justified absence is still an absence.',
    fr: 'Présents ÷ (présents + absents). Une absence justifiée reste une absence.',
  },
  attendanceCounts: { en: '{present} present, {absent} absent ({justified} justified) over {sessions} sessions', fr: '{present} présents, {absent} absents ({justified} justifiées) sur {sessions} séances' },
  attendanceByGroup: { en: 'Attendance by group', fr: 'Assiduité par groupe' },
  attendanceByMonth: { en: 'Attendance by month', fr: 'Assiduité par mois' },
  present: { en: 'Present', fr: 'Présents' },
  absent: { en: 'Absent', fr: 'Absents' },
  rate: { en: 'Rate', fr: 'Taux' },
  group: { en: 'Group', fr: 'Groupe' },
  records: { en: 'Records', fr: 'Relevés' },
  smallSampleNote: { en: 'Small sample: read these figures with caution.', fr: 'Échantillon réduit : à interpréter avec prudence.' },

  // Finance
  billed: { en: 'Billed', fr: 'Facturé' },
  collected: { en: 'Collected', fr: 'Encaissé' },
  outstanding: { en: 'Outstanding', fr: 'Reste à encaisser' },
  overdue: { en: 'Overdue', fr: 'En retard' },
  overdueHint: { en: '{n} charges past their due date', fr: '{n} frais échus non réglés' },
  refunded: { en: 'Refunded', fr: 'Remboursé' },
  financeDef: {
    en: 'Student payments ledger for the year. Billed = charges not cancelled; collected = paid charges and receipts; outstanding = what remains due (billed = collected + outstanding). Refunds are shown separately. This is not accounting revenue, and legacy imported balances are not included.',
    fr: "Registre des paiements étudiants de l'année. Facturé = frais non annulés ; encaissé = frais réglés et reçus ; reste à encaisser = ce qui reste dû (facturé = encaissé + reste). Les remboursements sont présentés à part. Ce n'est pas un chiffre d'affaires comptable, et les soldes importés de l'ancien système ne sont pas inclus.",
  },
  partialWithoutReceipts: {
    en: '{n} partially paid charge(s) have no receipt: their paid share is unknown, so they count as fully outstanding.',
    fr: "{n} frais partiellement réglé(s) sans reçu : la part payée est inconnue, ils comptent donc comme entièrement à encaisser.",
  },
  byFeeType: { en: 'By fee type', fr: 'Par type de frais' },
  byMonth: { en: 'By month', fr: 'Par mois' },
  feeType: { en: 'Fee type', fr: 'Type de frais' },
  charges: { en: '{n} charges', fr: '{n} frais' },
  fee_tuition: { en: 'Tuition', fr: 'Scolarité' },
  fee_registration: { en: 'Registration', fr: 'Inscription' },
  fee_examination: { en: 'Examination', fr: 'Examen' },
  fee_transport: { en: 'Transport', fr: 'Transport' },
  fee_lab: { en: 'Laboratory', fr: 'Laboratoire' },
  fee_library: { en: 'Library', fr: 'Bibliothèque' },
  fee_other: { en: 'Other', fr: 'Autre' },
} as const satisfies Record<string, { en: string; fr: string }>;

export type StatisticsTextKey = keyof typeof STATISTICS_TEXT;

/** The string for `key` in `lang`, `{placeholders}` filled from `vars`. */
export function statsText(lang: string, key: StatisticsTextKey, vars?: Record<string, string | number>): string {
  const entry = STATISTICS_TEXT[key];
  let s: string = lang === 'fr' ? entry.fr : entry.en;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
