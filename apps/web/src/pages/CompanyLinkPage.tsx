import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { apiStageCompanyConfirm, apiStageCompanyEvaluate, apiStageCompanyView, type StageCompanyView } from '../api';
import { Logo } from '../components/Logo';
import { Seo } from '../components/Seo';
import { useI18n } from '../i18n';

/**
 * The company supervisor's page (route /stage/entreprise/:token, no sign-in).
 *
 * The school e-mails the supervisor a personal link once the internship is validated. It shows
 * that one internship (student's name, company, subject, dates — nothing else about the student),
 * lets them confirm they host the student, and send ONE evaluation (grade out of 20 + comment).
 * The link is the credential; it expires 60 days after the internship ends.
 *
 * The bottom padding leaves room for the cookie banner on a phone (it sits over the button otherwise).
 */
export function CompanyLinkPage() {
  const { t, formatDate } = useI18n();
  const { token = '' } = useParams();
  const [view, setView] = useState<StageCompanyView | null>(null);
  const [error, setError] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [grade, setGrade] = useState('');
  const [comment, setComment] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    apiStageCompanyView(token).then(setView).catch(() => setError(true));
  }, [token]);

  async function run(fn: () => Promise<unknown>, after: () => void) {
    setBusy(true);
    setSendError(null);
    try {
      await fn();
      after();
    } catch (e) {
      setSendError(/already been sent/.test((e as Error).message) ? t('The evaluation has already been sent.') : t('Your answer could not be sent.'));
    } finally {
      setBusy(false);
    }
  }

  const n = Number(grade.replace(',', '.'));
  const gradeOk = grade.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 20;
  const input = 'mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';

  return (
    <div className="min-h-screen bg-surface-50 px-4 pb-56 pt-10 dark:bg-surface-950">
      <Seo title={t('Internship — company supervisor')} noindex />
      <main className="mx-auto max-w-2xl space-y-6">
        <div className="flex justify-center"><Logo /></div>

        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
            <p className="font-semibold">{t('This link cannot be used')}</p>
            <p className="mt-1">{t('This link is not valid or has expired.')}</p>
            <p className="mt-2 text-xs opacity-80">{t('Ask the school for a new link if you need one.')}</p>
          </div>
        )}

        {!view && !error && <div className="flex justify-center py-12 text-surface-400"><Loader2 className="animate-spin" /></div>}

        {view && (
          <section className="card space-y-5">
            <div>
              <h1 className="text-xl font-bold">{t('Internship of {name}', { name: view.studentName ?? '—' })}</h1>
              {view.schoolName && <p className="mt-1 text-sm text-surface-500">{view.schoolName}</p>}
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {view.typeLabel && <div><dt className="text-xs font-semibold uppercase text-surface-500">{t('companyLink::Internship')}</dt><dd>{view.typeLabel}</dd></div>}
              <div><dt className="text-xs font-semibold uppercase text-surface-500">{t('companyLink::Company')}</dt><dd>{view.company}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs font-semibold uppercase text-surface-500">{t('companyLink::Subject')}</dt><dd>{view.subject}</dd></div>
              <div><dt className="text-xs font-semibold uppercase text-surface-500">{t('companyLink::Period')}</dt><dd>{formatDate(view.startDate)} → {formatDate(view.endDate)}</dd></div>
              <div><dt className="text-xs font-semibold uppercase text-surface-500">{t('companyLink::Supervisor')}</dt><dd>{view.supervisorName}</dd></div>
            </dl>

            {sendError && <p role="alert" className="text-sm text-red-600">{sendError}</p>}

            {view.confirmedAt ? (
              <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={16} aria-hidden /> {t('You confirmed this internship on {date}.', { date: formatDate(view.confirmedAt) })}</p>
            ) : (
              <div className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
                <p className="text-sm">{t('Please confirm that your company hosts this student for this internship.')}</p>
                <button type="button" disabled={busy} className="btn-primary mt-3"
                  onClick={() => void run(() => apiStageCompanyConfirm(token), () => setView({ ...view, confirmedAt: new Date().toISOString() }))}>
                  {t('I confirm the internship')}
                </button>
              </div>
            )}

            {sent || view.evaluatedAt ? (
              <div className="flex flex-col items-center gap-2 py-6 text-center">
                <CheckCircle2 size={32} className="text-emerald-600" />
                <p className="text-lg font-semibold">{t('Thank you — the evaluation has been sent.')}</p>
                <p className="text-sm text-surface-500">{t('You can close this page.')}</p>
              </div>
            ) : (
              <form className="space-y-3 rounded-xl border border-surface-200 p-4 dark:border-surface-800"
                onSubmit={(e) => { e.preventDefault(); if (gradeOk && comment.trim()) void run(() => apiStageCompanyEvaluate(token, { grade: n, comment: comment.trim() }), () => setSent(true)); }}>
                <h2 className="font-semibold">{t('Evaluate the intern')}</h2>
                <p className="text-xs text-surface-500">{t('You can send the evaluation once only.')}</p>
                <label className="block text-sm font-medium">{t('Grade out of 20')}
                  <input inputMode="decimal" value={grade} onChange={(e) => setGrade(e.target.value)} required className={input + ' max-w-[8rem]'} />
                </label>
                <label className="block text-sm font-medium">{t('Your assessment')}
                  <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={4} required className={input} />
                </label>
                <button type="submit" disabled={busy || !gradeOk || !comment.trim()} className="btn-primary">{t('Send the evaluation')}</button>
              </form>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
