import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, FileText, Info, Lock, Upload } from 'lucide-react';
import {
  apiInternshipOverview,
  apiListInternshipDocuments,
  apiListJournal,
  apiOpenInternshipDocumentLink,
  apiOpenPvPdf,
  apiOpenReportLink,
  apiPfeOverview,
  apiSavePvRow,
  Internship,
  InternshipDocument,
  PfeOverview,
  PfePv,
  PfePvRow,
} from '../../api';
import { useToast } from '../../toast';
import { useI18n } from '../../i18n';
import { LoadingState } from '../ui/States';
import { documentKindText, explainInternshipError } from './labels';
import { PV_ROLE_LABEL } from './pfeLabels';
import { areaCls, btn, Card, Field, fieldCls, ItemRow, KeyValues, PageHeading, Pill, StagesFrame } from './stages-ui';

/**
 * Jury · defense report (design screen "Jury · PV de soutenance"): the defense,
 * the jury lines (another member's grade stays hidden until the viewer submitted
 * theirs — the API decides, this only renders `hidden`), the viewer's own
 * evaluation, and the student's file. Locking the PV is the administration's.
 */
export function JuryPvView({ internshipId, onBack, onOpenFile }: { internshipId: string; onBack: () => void; onOpenFile: () => void }) {
  const { t, formatDate, formatDateTime } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<{ internship: Internship; pfe: PfeOverview; docs: InternshipDocument[]; entries: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [ov, pfe] = await Promise.all([apiInternshipOverview(internshipId), apiPfeOverview(internshipId)]);
      const docs = await apiListInternshipDocuments(internshipId).catch(() => [] as InternshipDocument[]);
      const entries = await apiListJournal(internshipId).then((r) => r.entries.length).catch(() => null);
      setData({ internship: ov.internship, pfe, docs, entries });
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [internshipId, t]);
  useEffect(() => { void load(); }, [load]);

  const back = <button type="button" className={btn('ghost', true, 'self-start')} onClick={onBack}><ArrowLeft size={16} aria-hidden />{t('Back to my juries')}</button>;
  if (!data) return <StagesFrame>{back}{error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />}</StagesFrame>;

  const { internship: i, pfe, docs } = data;
  const pv = pfe.pv;
  const final = pfe.defenses.find((d) => d.kind === 'final' && d.status !== 'cancelled');
  const myRow = pfe.viewerTeacherId && pv ? pv.rows.find((r) => r.teacherId === String(pfe.viewerTeacherId)) : undefined;
  const submitted = pv?.rows.filter((r) => r.submitted).length ?? 0;
  const sheet = docs.filter((d) => d.kind === pfe.evaluationSheet.documentCode && !d.supersededAt).sort((a, b) => Number(b.id) - Number(a.id))[0];
  const open = (fn: () => Promise<void>) => fn().catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'));

  return (
    <StagesFrame>
      {back}
      <PageHeading eyebrow={t('Jury space · Final defense')} title={t('Defense report (PV)')}
        lede={t('Enter your grade and your observations. The administration validates the PV once every grade is entered.')}
        actions={pv && (pv.status === 'locked' || myRow) ? <button type="button" className={btn('secondary')} onClick={() => void open(() => apiOpenPvPdf(i.id))}><FileText size={16} aria-hidden />{pv.status === 'locked' ? t('PV (PDF)') : t('Draft PV (PDF)')}</button> : undefined} />
      <Card title={i.typeLabel ? t('{type} defense', { type: i.typeLabel }) : t('Defense')} aside={pv?.status === 'locked' ? <Pill tone="success" locked>{t('Validated and locked')}</Pill> : undefined}>
        <KeyValues rows={[
          { k: t('Student'), v: `${i.studentName ?? '—'}${pfe.speciality ? ` · ${pfe.speciality}` : ''}` },
          { k: t('Subject'), v: i.subject },
          { k: t('Company'), v: `${i.company} · ${formatDate(i.startDate)} → ${formatDate(i.endDate)}` },
          { k: t('Date'), v: final?.scheduledAt ? `${formatDateTime(final.scheduledAt)}${final.location ? ` · ${final.location}` : ''}` : t('Final defense not scheduled yet') },
        ]} />
      </Card>
      {!pv ? (
        <Card title={t('Members of the jury')}><p className="text-sm text-surface-600 dark:text-surface-400">{t('The jury has not been set yet.')}</p></Card>
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-5">
            <Card title={t('Members of the jury')} description={t('Each member can only change their own line.')}
              aside={<Pill tone={submitted === pv.rows.length && pv.rows.length > 0 ? 'success' : 'warning'}>{t('{n} grades of {total}', { n: submitted, total: pv.rows.length })}</Pill>}>
              <JuryTable pv={pv} me={pfe.viewerTeacherId ? String(pfe.viewerTeacherId) : null} />
              {pv.missingRoles.length > 0 && <p className="text-[13.5px] text-amber-800 dark:text-amber-300">{t('Missing on the jury: {roles}', { roles: pv.missingRoles.map((r) => t(PV_ROLE_LABEL[r])).join(', ') })}</p>}
              {pv.status === 'locked' && pv.finalGrade !== null && <p className="text-[15px] font-semibold">{t('Final grade')} : {pv.finalGrade} / 20</p>}
            </Card>
            {myRow && pv.status === 'open' && (
              <MyEvaluation pv={pv} row={myRow} onSave={async (scores, comment, submit) => {
                try {
                  await apiSavePvRow(i.id, scores, comment, submit);
                  toast(submit ? t('Grade submitted') : t('Draft saved'), 'success');
                  await load();
                } catch (e) {
                  toast(explainInternshipError(t, (e as Error).message), 'error');
                }
              }} />
            )}
          </div>
          <div className="flex min-w-0 flex-[2_1_340px] flex-col gap-5">
            <Card title={t('Student’s file')} className="gap-2">
              <div>
                <ItemRow first icon={<FileText size={19} aria-hidden />} title={t('Final report')}
                  detail={i.reportSubmitted ? `${pfe.finalReportAllowed ? t('Filing authorized') : ''}${i.reportFilename ? `${pfe.finalReportAllowed ? ' · ' : ''}${i.reportFilename}` : ''}` : t('Not filed yet')}
                  right={i.reportSubmitted ? <button type="button" className={btn('secondary', true)} onClick={() => void open(() => apiOpenReportLink(i.id))}>{t('action::Open')}</button> : <Pill tone="neutral" icon={false}>{t('Missing')}</Pill>} />
                <ItemRow icon={<Upload size={19} aria-hidden />} title={documentKindText(t, pfe.evaluationSheet.documentCode)}
                  detail={sheet ? sheet.filename : t('Not filed yet')}
                  right={sheet ? <button type="button" className={btn('secondary', true)} onClick={() => void open(() => apiOpenInternshipDocumentLink(sheet))}>{t('action::Open')}</button> : <Pill tone="neutral" icon={false}>{t('Missing')}</Pill>} />
                <ItemRow icon={<BookOpen size={19} aria-hidden />} title={t('Internship journal')}
                  detail={data.entries !== null ? t('{n} entries · progress {pct} %', { n: data.entries, pct: Math.round(pfe.progress.pct ?? 0) }) : t('Progress {pct} %', { pct: Math.round(pfe.progress.pct ?? 0) })}
                  right={<button type="button" className={btn('secondary', true)} onClick={onOpenFile}>{t('action::Open')}</button>} />
              </div>
            </Card>
            <div className="flex items-start gap-3 rounded-2xl bg-brand-500/5 p-5 dark:bg-brand-500/10">
              <Info size={18} className="mt-0.5 flex-none text-brand-700 dark:text-brand-300" aria-hidden />
              <p className="text-[14px] leading-snug"><strong>{t('After validation')}</strong> — {t('The PV is locked and generated as a PDF that cannot be modified. No grade can be changed any more.')}</p>
            </div>
          </div>
        </div>
      )}
    </StagesFrame>
  );
}

function JuryTable({ pv, me }: { pv: PfePv; me: string | null }) {
  const { t } = useI18n();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[14px]">
        <caption className="sr-only">{t('Members of the jury')}</caption>
        <thead>
          <tr className="text-[13px] text-surface-600 dark:text-surface-400">
            <th className="py-2 pr-3 font-medium">{t('Role')}</th>
            <th className="py-2 pr-3 font-medium">{t('Member')}</th>
            <th className="py-2 pr-3 font-medium">{t('Grade')}</th>
            <th className="py-2 font-medium">{t('Status')}</th>
          </tr>
        </thead>
        <tbody>
          {pv.rows.map((r) => {
            const mine = r.teacherId === me;
            return (
              <tr key={r.teacherId} className={`border-t border-surface-200 dark:border-surface-800 ${mine ? 'bg-brand-500/5 dark:bg-brand-500/10' : ''}`}>
                <td className="py-3 pr-3 font-semibold">{t(PV_ROLE_LABEL[r.role])}</td>
                <td className="py-3 pr-3">{r.teacherName ?? '—'}{mine && <span className="text-surface-600 dark:text-surface-400"> ({t('you')})</span>}</td>
                <td className="py-3 pr-3 tabular-nums">
                  {r.hidden ? <span className="inline-flex items-center gap-1.5 text-surface-600 dark:text-surface-400"><Lock size={13} aria-hidden />{r.submitted ? t('Grade entered') : t('Hidden')}</span>
                    : r.grade === null ? '—' : `${r.grade} / 20`}
                </td>
                <td className="py-3">{r.submitted ? <Pill tone="success">{t('Entered')}</Pill> : <Pill tone="warning">{t('To enter')}</Pill>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The viewer's own line: one score per criterion of the school's grid, saved as a draft or submitted. */
function MyEvaluation({ pv, row, onSave }: { pv: PfePv; row: PfePvRow; onSave: (scores: Record<string, number>, comment: string | undefined, submit: boolean) => Promise<void> }) {
  const { t, lang } = useI18n();
  const [scores, setScores] = useState<Record<string, string>>(() => Object.fromEntries(pv.grid.map((c) => [c.code, row.scores?.[c.code] !== undefined ? String(row.scores[c.code]) : ''])));
  const [comment, setComment] = useState(row.comment ?? '');
  const [saving, setSaving] = useState(false);
  const invalid = (code: string, max: number) => scores[code] !== '' && (Number.isNaN(Number(scores[code])) || Number(scores[code]) < 0 || Number(scores[code]) > max);
  const complete = pv.grid.every((c) => scores[c.code] !== '' && !invalid(c.code, c.max));
  const save = async (submit: boolean) => {
    setSaving(true);
    await onSave(Object.fromEntries(pv.grid.map((c) => [c.code, Number(scores[c.code])])), comment.trim() || undefined, submit);
    setSaving(false);
  };
  if (row.submitted) {
    return (
      <Card title={t('My evaluation')} description={t(PV_ROLE_LABEL[row.role])} aside={<Pill tone="success">{t('Submitted')}</Pill>}>
        <p className="text-sm text-surface-600 dark:text-surface-400">{t('Your grade is submitted.')} {t('The other members’ grades are shown once you submit yours. A submitted grade can no longer be changed.')}</p>
      </Card>
    );
  }
  return (
    <Card title={t('My evaluation')} description={`${t(PV_ROLE_LABEL[row.role])}${row.teacherName ? ` · ${row.teacherName}` : ''}`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (complete) void save(true); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          {pv.grid.map((c) => (
            <Field key={c.code} label={<span>{(lang === 'en' && c.labelEn) || c.label} <span className="font-normal text-surface-600 dark:text-surface-400">/ {c.max}{c.technical ? ` · ${t('technical grade')}` : ''}</span></span>}
              error={invalid(c.code, c.max) ? t('Between 0 and {max}.', { max: c.max }) : undefined}>
              <input className={fieldCls} type="number" inputMode="decimal" min={0} max={c.max} step={0.25} required value={scores[c.code]}
                onChange={(e) => setScores({ ...scores, [c.code]: e.target.value })} aria-invalid={invalid(c.code, c.max)} />
            </Field>
          ))}
        </div>
        <Field label={t('Observations')} hint={t('You can change your grade until you submit it; the administration then validates the PV.')}>
          <textarea className={areaCls} rows={4} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
        </Field>
        <div className="flex flex-wrap justify-end gap-2.5">
          <button type="button" className={btn('secondary')} disabled={saving || !complete} onClick={() => void save(false)}>{t('Save as draft')}</button>
          <button type="submit" className={btn('primary')} disabled={saving || !complete}>{t('Submit my grade')}</button>
        </div>
      </form>
    </Card>
  );
}
