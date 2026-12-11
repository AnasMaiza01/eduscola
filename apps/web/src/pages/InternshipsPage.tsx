import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { apiListStages, apiListStageTypes, type Stage, type StageType } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { PageContainer, PageHeader } from '../components/ui/Page';
import { LoadingState } from '../components/ui/States';
import { RequestModal } from '../components/internships/RequestModal';
import { StageDetail, type StageViewer } from '../components/internships/StageDetail';
import { StageList } from '../components/internships/StageList';
import { StaffInternships } from '../components/internships/StaffInternships';
import { TypesAdmin } from '../components/internships/TypesAdmin';
import { CompaniesAdmin } from '../components/internships/CompaniesAdmin';
import { explainStageError } from '../components/internships/labels';
import { StudentPortal } from '../components/internships/student/StudentPortal';
import { StudentDossier } from '../components/internships/student/StudentDossier';
import { StarterDocs } from '../components/internships/StarterDocs';

/** Who is looking — the same split the API makes (ScopeService): the three portal roles, else the office. */
function viewerOf(role: string | null | undefined): StageViewer {
  if (role === 'Student') return 'student';
  if (role === 'Teacher') return 'teacher';
  if (role === 'Parent') return 'parent';
  return 'staff';
}

/**
 * Internships — /dashboard/internships[/types | /companies | /new/:typeId | /:id[/journal|final|defence]].
 *
 *  - student: the « Stages & PFE » portal — one card per internship of their study path (this
 *    year's highlighted, later ones locked), then each internship as a four-step path: the request
 *    form, the office's review, the weekly journal, the final report and the defence;
 *  - office: the requests to decide, every internship of the year, the types configuration
 *    (with the Tunisian preset and the student preview) and the companies directory built from
 *    what students write (feedback #718);
 *  - teacher: the internships they supervise or sit on the jury of;
 *  - parent: their children's internships, read-only.
 *
 * What each viewer may read or change is decided by the API; this page only picks the screen.
 */
export function InternshipsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const viewer = viewerOf(user?.role);
  const { id, tab } = useParams<{ id?: string; tab?: string }>();
  const navigate = useNavigate();
  const open = (s: Stage, journal = false) => navigate(`/dashboard/internships/${s.id}${journal ? '/journal' : ''}`);
  const [resume, setResume] = useState<{ stage: Stage; type: StageType } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const onContinue = async (s: Stage) => {
    const types = await apiListStageTypes(viewer === 'staff').catch(() => [] as StageType[]);
    const type = types.find((x) => x.id === s.typeId);
    if (type) setResume({ stage: s, type });
  };

  // Addresses of the old module (/internships/validations/queue, /internships/student/all, …) land on the home.
  // « companies » is the office's alone; anyone else lands on the home like any unknown address.
  const section = id === 'types' ? 'types' : id === 'companies' && viewer === 'staff' ? 'companies' : id === 'documents' && viewer === 'staff' ? 'documents' : null;
  if (id && !section && !(id === 'new' && viewer === 'student' && tab) && !/^\d+$/.test(id)) return <Navigate to="/dashboard/internships" replace />;

  // The student's own screens are full pages of their own (header included).
  if (viewer === 'student' && id !== 'types') {
    return (
      <PageContainer width="2xl">
        {id ? (
          <StudentDossier key={`${id}:${tab ?? ''}`} stageId={id === 'new' ? undefined : id} typeId={id === 'new' ? tab : undefined}
            initialTab={id === 'new' ? undefined : tab}
            onBack={() => navigate('/dashboard/internships')}
            onOpen={(stageId, t) => navigate(`/dashboard/internships/${stageId}${t ? `/${t}` : ''}`, { replace: id === 'new' })} />
        ) : (
          <StudentPortal onOpen={(s, t) => open(s, t === 'journal')} onStart={(ty) => navigate(`/dashboard/internships/new/${encodeURIComponent(ty.id)}`)} />
        )}
      </PageContainer>
    );
  }

  let body: JSX.Element;
  if (id && !section) {
    body = (
      <StageDetail key={`${id}:${reloadKey}`} stageId={id} viewer={viewer} initialTab={tab === 'journal' ? 'journal' : 'overview'}
        onBack={() => navigate('/dashboard/internships')} onContinue={(s) => void onContinue(s)} />
    );
  } else if (viewer === 'staff') {
    const tabs: Array<[typeof section, string, string]> = [
      [null, '/dashboard/internships', t('stage::Internships')],
      ['types', '/dashboard/internships/types', t('stage::Internship types')],
      ['companies', '/dashboard/internships/companies', t('stage::Companies')],
      ['documents', '/dashboard/internships/documents', t('stage::Documents')],
    ];
    body = (
      <div className="flex flex-col gap-5">
        <nav className="flex gap-1 border-b border-surface-200 dark:border-surface-800" aria-label={t('stage::Internship sections')}>
          {tabs.map(([key, to, label]) => (
            <button key={to} type="button" onClick={() => navigate(to)}
              aria-current={section === key ? 'page' : undefined}
              className={'-mb-px border-b-2 px-3 py-2 text-sm font-semibold ' + (section === key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}>
              {label}
            </button>
          ))}
        </nav>
        {section === 'types' ? <TypesAdmin /> : section === 'companies' ? <CompaniesAdmin onOpen={(s) => open(s)} /> : section === 'documents' ? <StarterDocs canWrite /> : <StaffInternships onOpen={(s) => open(s)} />}
      </div>
    );
  } else {
    body = <ReadOnlyHome viewer={viewer} onOpen={(s) => open(s)} />;
  }

  return (
    <PageContainer width="2xl">
      <PageHeader title={t('stage::Internships')} />
      {body}
      {resume && (
        <RequestModal type={resume.type} existing={resume.stage} staffForStudentId={viewer === 'staff' ? resume.stage.studentId : undefined}
          onClose={() => { setResume(null); setReloadKey((k) => k + 1); }}
          onChanged={() => undefined}
          onOpenJournal={(s) => { setResume(null); setReloadKey((k) => k + 1); open(s, viewer === 'student'); }} />
      )}
    </PageContainer>
  );
}

/** Teacher (supervised / jury) and parent (children): a list, read-only apart from journal comments. */
function ReadOnlyHome({ viewer, onOpen }: { viewer: StageViewer; onOpen: (s: Stage) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [stages, setStages] = useState<Stage[] | null>(null);
  useEffect(() => { apiListStages().then(setStages).catch((e) => { setStages([]); toast(explainStageError((e as Error).message), 'error'); }); }, [toast]);
  if (!stages) return <LoadingState />;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-bold">{viewer === 'teacher' ? t('stage::Internships I supervise') : t('stage::My children’s internships')}</h2>
      <StageList stages={stages} showStudent onOpen={onOpen}
        empty={viewer === 'teacher' ? t('stage::You supervise no internship yet.') : t('stage::No internship.')} />
    </section>
  );
}
