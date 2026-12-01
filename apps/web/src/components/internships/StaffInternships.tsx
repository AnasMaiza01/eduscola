import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Megaphone, Plus } from 'lucide-react';
import {
  apiListStageTypes,
  apiListStages,
  apiListStudents,
  apiStageStats,
  type Stage,
  type StageStats,
  type StageStatus,
  type StageType,
  type Student,
} from '../../api';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { Modal } from '../ui/Modal';
import { LoadingState } from '../ui/States';
import { StudentPicker } from '../StudentPicker';
import { STATUS_LABEL, explainStageError } from './labels';
import { AnnounceModal } from './AnnounceModal';
import { RequestModal } from './RequestModal';
import { StageList } from './StageList';

const FILTERS: StageStatus[] = ['submitted', 'returned', 'validated', 'completed', 'draft', 'rejected', 'cancelled'];

/**
 * The office's list: requests to decide first (submitted), then the rest, filtered by status and
 * type. « New internship » files one for a student (no path lock for the office).
 */
export function StaffInternships({ onOpen }: { onOpen: (s: Stage) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<StageStatus | ''>('submitted');
  const [typeId, setTypeId] = useState('');
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [stats, setStats] = useState<StageStats | null>(null);
  const [types, setTypes] = useState<StageType[]>([]);
  const [creating, setCreating] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const [filing, setFiling] = useState<{ studentId: string; type: StageType } | null>(null);
  const navigate = useNavigate();

  const load = useCallback(() => {
    setStages(null);
    apiListStages({ status, typeId }).then(setStages).catch((e) => { setStages([]); toast(explainStageError((e as Error).message), 'error'); });
    apiStageStats().then(setStats).catch(() => undefined);
  }, [status, typeId, toast]);
  useEffect(load, [load]);
  useEffect(() => { apiListStageTypes(true).then(setTypes).catch(() => undefined); }, []);

  const select = 'rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label={t('stage::Status')}>
          {[...FILTERS, ''].map((s) => (
            <button key={s || 'all'} type="button" role="tab" aria-selected={status === s} onClick={() => setStatus(s as StageStatus | '')}
              className={'rounded-full px-3 py-1.5 text-sm font-semibold ' + (status === s ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-700 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-200')}>
              {s ? t(STATUS_LABEL[s as StageStatus]) : t('stage::All')}
              {s && stats ? ` (${stats.byStatus[s as StageStatus] ?? 0})` : s === '' && stats ? ` (${stats.total})` : ''}
            </button>
          ))}
        </div>
        <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className={select + ' ml-auto'} aria-label={t('stage::Type')}>
          <option value="">{t('stage::All types')}</option>
          {types.map((ty) => <option key={ty.id} value={ty.id}>{ty.label}{ty.cycle ? ` (${ty.cycle})` : ''}</option>)}
        </select>
        <button type="button" onClick={() => setAnnouncing(true)} className="btn-secondary inline-flex items-center gap-2"><Megaphone size={15} aria-hidden /> {t('stage::Notify students')}</button>
        <button type="button" onClick={() => setCreating(true)} className="btn-primary inline-flex items-center gap-2"><Plus size={15} aria-hidden /> {t('stage::New internship')}</button>
      </div>

      {stages === null ? <LoadingState /> : (
        <StageList stages={stages} showStudent onOpen={onOpen} empty={status === 'submitted' ? t('stage::No request waiting for a decision.') : t('stage::No internship.')} />
      )}

      {creating && (
        <NewForStudent types={types.filter((x) => x.active)} onClose={() => setCreating(false)}
          onSetUpTypes={() => { setCreating(false); navigate('/dashboard/internships/types'); }}
          onNext={(studentId, type) => { setCreating(false); setFiling({ studentId, type }); }} />
      )}
      {announcing && <AnnounceModal onClose={() => setAnnouncing(false)} />}
      {filing && (
        <RequestModal type={filing.type} staffForStudentId={filing.studentId} onClose={() => setFiling(null)} onChanged={load}
          onOpenJournal={(s) => { setFiling(null); onOpen(s); }} />
      )}
    </div>
  );
}

function NewForStudent({ types, onClose, onNext, onSetUpTypes }: {
  types: StageType[];
  onClose: () => void;
  onNext: (studentId: string, type: StageType) => void;
  onSetUpTypes: () => void;
}) {
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[] | null>(null);
  const [studentId, setStudentId] = useState('');
  const [typeId, setTypeId] = useState('');
  useEffect(() => { apiListStudents().then(setStudents).catch(() => setStudents([])); }, []);
  const type = types.find((x) => x.id === typeId);
  return (
    <Modal onClose={onClose} title={t('stage::New internship')} onSubmit={(e) => { e.preventDefault(); if (studentId && type) onNext(studentId, type); }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={!studentId || !type} className="btn-primary">{t('stage::Next')}</button>
        </>
      )}>
      <div className="flex flex-col gap-3">
        {students === null ? <LoadingState /> : (
          <StudentPicker students={students} value={studentId} onChange={setStudentId} label={t('stage::Student')} placeholder={t('Name, e-mail or code…')} required />
        )}
        {types.length === 0 ? (
          // Types are configured per school (none ship by default): an empty « — » list read as
          // a bug (feedback #692), so say why and lead to where they are set up.
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <p>{t('stage::No internship type is set up yet: create one, or apply the Tunisian university preset, under Internship types.')}</p>
            <button type="button" onClick={onSetUpTypes} className="mt-2 font-semibold text-brand-700 underline underline-offset-2 hover:text-brand-800 dark:text-brand-300">
              {t('stage::Set up the internship types')}
            </button>
          </div>
        ) : (
          <label className="text-sm font-medium">{t('stage::Type')}
            <select value={typeId} onChange={(e) => setTypeId(e.target.value)} required className="mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900">
              <option value="">—</option>
              {types.map((ty) => <option key={ty.id} value={ty.id}>{ty.label}{ty.cycle ? ` (${ty.cycle})` : ''}</option>)}
            </select>
          </label>
        )}
      </div>
    </Modal>
  );
}
