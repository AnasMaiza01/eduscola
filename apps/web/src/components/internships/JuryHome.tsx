import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Gavel } from 'lucide-react';
import { apiJuryInternships, Internship } from '../../api';
import { useI18n } from '../../i18n';
import { EmptyState, LoadingState } from '../ui/States';
import { InternshipDetail } from './InternshipDetail';
import { JuryPvView } from './JuryPv';
import { explainInternshipError, statusText } from './labels';
import { studentLabel } from './Modals';
import { SpaceMenu, spacePath, type SpaceScreenProps } from './spaces';
import { btn, Card, PageHeading, Pill, StagesFrame } from './stages-ui';

/**
 * The juror's space (design "Jury · PV de soutenance"): ONLY the defenses whose
 * jury the viewer sits on (GET /internships/jury, scoped server-side — the space
 * itself is offered only to a teacher who sits on one), and the PV of each at
 * /dashboard/internships/jury/defenses/:internshipId. Grading is limited to the
 * viewer's own line; locking the PV is the administration's.
 */
export function JuryHome({ section, item, menu }: SpaceScreenProps) {
  const { t, formatDate } = useI18n();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Internship[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await apiJuryInternships());
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  if (item) {
    // A defense that is not in my juries does not exist for me (the API answers 404 too).
    if (rows && !rows.some((r) => r.id === item)) return <StagesFrame><EmptyState icon={<Gavel size={26} />} title={t('This defense is not one of your juries')} /></StagesFrame>;
    return (
      <>
        <JuryPvView internshipId={item} onBack={() => { navigate(spacePath('jury', section)); void load(); }} onOpenFile={() => setFile(item)} />
        {file && <InternshipDetail internshipId={file} viewer="jury" onClose={() => setFile(null)} onChanged={() => undefined} />}
      </>
    );
  }

  const sorted = [...(rows ?? [])].sort((a, b) => (a.defenseDate ?? '9999').localeCompare(b.defenseDate ?? '9999'));
  return (
    <StagesFrame>
      <SpaceMenu space="jury" menu={menu} current={section} />
      <PageHeading eyebrow={t('Jury space')} title={t('My juries')} lede={t('The defenses where you sit on the jury, and their reports.')} />
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows === null ? (error ? null : <LoadingState />) : (
        <Card title={t('My defenses')} className="gap-1.5">
          {sorted.length === 0 ? <EmptyState icon={<Gavel size={26} />} title={t('You do not sit on any jury yet')} /> : (
            <div>
              {sorted.map((j, n) => (
                <div key={j.id} className={`flex flex-wrap items-center gap-3 py-3.5 ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] bg-surface-50 text-surface-600 dark:bg-surface-800 dark:text-surface-300"><Gavel size={18} aria-hidden /></span>
                  <div className="flex min-w-[12rem] flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2 text-[14.5px] font-semibold">{studentLabel(j)}<Pill tone="neutral" icon={false}>{statusText(t, j.status)}</Pill></span>
                    <span className="text-[13.5px] text-surface-600 dark:text-surface-400">
                      {[j.subject, j.defenseDate ? formatDate(j.defenseDate.slice(0, 10)) : null, j.defenseLocation].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  <button type="button" className={btn('primary', true)} onClick={() => navigate(spacePath('jury', section, j.id))}>{t('Open the PV')}</button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </StagesFrame>
  );
}
