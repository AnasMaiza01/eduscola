import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Download, Loader2 } from 'lucide-react';
import {
  apiExternalDownload,
  apiExternalEvaluate,
  apiExternalExecute,
  apiExternalPreview,
  ExternalPreview,
} from '../api';
import { Logo } from '../components/Logo';
import { Seo } from '../components/Seo';
import { useI18n } from '../i18n';

/**
 * Company supervisor's page (route /stage/external/:token, no sign-in).
 *
 * The school sends a company supervisor a one-purpose link; this page shows only
 * what that link is for — sign the internship agreement, review the student's
 * logbook, or give the final evaluation — and nothing else about the student.
 * The link is the credential: it expires, reaches one internship, and the server
 * checks its purpose on every action. Wording is plain: the person on the other
 * end works for a company, not for the school.
 */
export function ExternalSupervisorPage() {
  const { t, formatDate } = useI18n();
  const { token = '' } = useParams();
  const [data, setData] = useState<ExternalPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await apiExternalPreview(token));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const i = data?.internship;

  return (
    <div className="min-h-screen bg-surface-50 px-4 py-10 dark:bg-surface-950">
      <Seo title={t('Internship — company supervisor')} noindex />
      <main className="mx-auto max-w-2xl space-y-6">
        <div className="flex justify-center"><Logo /></div>

        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
            <p className="font-semibold">{t('This link cannot be used')}</p>
            <p className="mt-1">{error}</p>
            <p className="mt-2 text-xs opacity-80">{t('A link works for a limited time, and a signature or an evaluation can only be sent once. Ask the school for a new link if you need one.')}</p>
          </div>
        )}

        {!data && !error && <div className="flex justify-center py-12 text-surface-400"><Loader2 className="animate-spin" /></div>}

        {data && i && (
          <div className="space-y-5 rounded-xl border border-surface-200 bg-white p-6 shadow-sm dark:border-surface-800 dark:bg-surface-900">
            <header>
              <h1 className="text-xl font-bold tracking-tight">
                {data.purpose === 'final_evaluation' ? t('Evaluate the intern') : data.purpose === 'convention_sign' ? t('Sign the internship agreement') : t('Review the logbook')}
              </h1>
              <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">
                {t('{student} · {company} · {subject}', { student: i.studentName ?? '—', company: i.company, subject: i.subject })}
              </p>
              <p className="text-xs text-surface-500">{formatDate(i.startDate)} → {formatDate(i.endDate)}</p>
            </header>

            {done ? (
              <div role="status" className="flex items-start gap-2 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200">
                <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">{t('Thank you — your answer has been sent.')}</p>
                  {data.purpose !== 'logbook_review' && <p className="mt-0.5">{t('You can close this page.')}</p>}
                </div>
              </div>
            ) : null}

            {data.purpose === 'final_evaluation' && !done && <EvaluationForm token={token} onDone={() => setDone(true)} />}
            {data.purpose === 'convention_sign' && !done && <SignForm token={token} data={data} onDone={() => setDone(true)} />}
            {data.purpose === 'logbook_review' && <LogbookReview token={token} data={data} onChanged={load} />}
          </div>
        )}
      </main>
    </div>
  );
}

const field = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';

function EvaluationForm({ token, onDone }: { token: string; onDone: () => void }) {
  const { t } = useI18n();
  const [grade, setGrade] = useState('');
  const [validated, setValidated] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await apiExternalEvaluate(token, { evaluationGrade: Number(grade), validated });
          onDone();
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <p className="text-sm text-surface-600 dark:text-surface-300">{t('Give your overall assessment of the intern’s work, out of 20. You can only send it once.')}</p>
      <label className="block text-sm font-medium">
        {t('Grade (/20)')}
        <input type="number" min={0} max={20} step="0.25" value={grade} onChange={(e) => setGrade(e.target.value)} required className={field} />
      </label>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="rounded" checked={validated} onChange={(e) => setValidated(e.target.checked)} />
        {t('The internship was satisfactory and is validated')}
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy || grade === ''} className="btn-primary inline-flex items-center gap-2">{busy && <Loader2 size={14} className="animate-spin" />}{t('Send my evaluation')}</button>
    </form>
  );
}

function SignForm({ token, data, onDone }: { token: string; data: ExternalPreview; onDone: () => void }) {
  const { t } = useI18n();
  const docs = data.documents ?? [];
  const [name, setName] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (docs.length === 0) return <p className="text-sm text-surface-600">{t('No agreement is waiting for a signature yet. Please ask the school.')}</p>;
  const open = docs.filter((d) => !d.signedAt);
  if (open.length === 0) return <p className="text-sm text-surface-600">{t('This agreement has already been signed.')}</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-surface-600 dark:text-surface-300">{t('Read the agreement, then sign it by entering your full name. You can only sign once.')}</p>
      <ul className="space-y-2">
        {open.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700">
            <span className="min-w-0 truncate">{d.filename}</span>
            <button type="button" onClick={() => void apiExternalDownload(token, d).catch((e) => setError((e as Error).message))} className="inline-flex shrink-0 items-center gap-1 text-brand-600 hover:underline"><Download size={14} /> {t('Read')}</button>
          </li>
        ))}
      </ul>
      <label className="block text-sm font-medium">{t('Your full name')}<input value={name} onChange={(e) => setName(e.target.value)} className={field} autoComplete="name" /></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 rounded" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> {t('I have read the agreement and I sign it on behalf of the company.')}</label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button
        type="button"
        disabled={!agree || name.trim().length < 3 || busy !== null}
        onClick={async () => {
          setBusy(open[0].id);
          setError(null);
          try {
            await apiExternalExecute(token, { action: 'sign_convention', documentId: open[0].id, signedBy: name.trim() });
            onDone();
          } catch (e) {
            setError((e as Error).message);
            setBusy(null);
          }
        }}
        className="btn-primary inline-flex items-center gap-2"
      >
        {busy && <Loader2 size={14} className="animate-spin" />}{t('Sign the agreement')}
      </button>
    </div>
  );
}

function LogbookReview({ token, data, onChanged }: { token: string; data: ExternalPreview; onChanged: () => Promise<void> }) {
  const { t, formatDate } = useI18n();
  const entries = data.entries ?? [];
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function review(id: string, status: 'approved' | 'needs_revision') {
    setBusy(id);
    setError(null);
    try {
      await apiExternalExecute(token, { action: 'review_logbook', entryId: id, status, supervisorFeedback: notes[id]?.trim() || undefined });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (entries.length === 0) return <p className="text-sm text-surface-600">{t('The student has not written any logbook entry yet.')}</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-surface-600 dark:text-surface-300">{t('Approve each week, or send it back with a comment. You can come back to this page until the link expires.')}</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <ul className="space-y-3">
        {entries.map((e) => (
          <li key={e.id} className="rounded-lg border border-surface-200 p-3 text-sm dark:border-surface-700">
            <p className="font-semibold">{t('Week {week}', { week: e.weekNumber })} <span className="font-normal text-surface-500">· {formatDate(e.startDate)} → {formatDate(e.endDate)} · {t('{hours} h', { hours: e.hoursLogged })}</span></p>
            <p className="mt-1 whitespace-pre-wrap">{e.tasksSummary}</p>
            {e.skillsUsed && <p className="mt-1 text-xs text-surface-500">{e.skillsUsed}</p>}
            {e.status === 'approved' ? (
              <p className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={13} /> {t('Approved')}</p>
            ) : (
              <div className="mt-3 space-y-2">
                {e.status === 'needs_revision' && <p className="text-xs text-amber-700 dark:text-amber-300">{t('Sent back — waiting for the student’s correction.')}</p>}
                <input value={notes[e.id] ?? ''} onChange={(ev) => setNotes({ ...notes, [e.id]: ev.target.value })} placeholder={t('Comment (optional)')} className={field} />
                <div className="flex gap-2">
                  <button type="button" disabled={busy !== null} onClick={() => void review(e.id, 'approved')} className="btn-primary">{busy === e.id ? <Loader2 size={13} className="animate-spin" /> : t('Approve')}</button>
                  <button type="button" disabled={busy !== null || e.status === 'needs_revision'} onClick={() => void review(e.id, 'needs_revision')} className="rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800">{t('Send back')}</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
