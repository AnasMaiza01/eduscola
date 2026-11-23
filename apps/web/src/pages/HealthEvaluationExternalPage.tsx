import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import {
  apiHealthEvaluationLinkPreview,
  apiHealthEvaluationLinkSubmit,
  HealthEvaluationInput,
  HealthEvaluationLinkPreview,
} from '../api';
import { Logo } from '../components/Logo';
import { Seo } from '../components/Seo';
import { useI18n } from '../i18n';
import { HealthEvaluationForm } from '../components/HealthEvaluationForm';

/**
 * Hospital supervisor's page (route /stage-sante/evaluation/:token, no sign-in).
 *
 * The school sends the supervisor of a health placement a personal link; this
 * page shows the evaluation grid of that one placement and nothing else about
 * the student. The link is the credential: it expires and submits once.
 *
 * The bottom padding is deliberate: a first-time visitor on a phone still has the
 * cookie banner fixed to the bottom of the screen, and without that room it sits
 * on top of the Submit button.
 */
export function HealthEvaluationExternalPage() {
  const { t, formatDate } = useI18n();
  const { token = '' } = useParams();
  const [data, setData] = useState<HealthEvaluationLinkPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    apiHealthEvaluationLinkPreview(token).then(setData).catch((e) => setError((e as Error).message));
  }, [token]);

  async function submit(input: HealthEvaluationInput) {
    setBusy(true);
    setSendError(null);
    try {
      await apiHealthEvaluationLinkSubmit(token, input);
      setDone(true);
    } catch (e) {
      setSendError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-surface-50 px-4 pb-56 pt-10 dark:bg-surface-950">
      <Seo title={t('Health internship — evaluation booklet')} noindex />
      <main className="mx-auto max-w-2xl space-y-6">
        <div className="flex justify-center"><Logo /></div>

        {error && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
            <p className="font-semibold">{t('This link cannot be used')}</p>
            <p className="mt-1">{t('This link is not valid or has expired.')}</p>
            <p className="mt-2 text-xs opacity-80">{t('An evaluation link works for a limited time and can only be sent once. Ask the school for a new link if you need one.')}</p>
          </div>
        )}

        {!data && !error && <div className="flex justify-center py-12 text-surface-400"><Loader2 className="animate-spin" /></div>}

        {data && done && (
          <div className="card flex flex-col items-center gap-2 py-10 text-center">
            <CheckCircle2 size={32} className="text-emerald-600" />
            <p className="text-lg font-semibold">{t('Thank you — the evaluation has been sent.')}</p>
            <p className="text-sm text-surface-500">{t('You can close this page.')}</p>
          </div>
        )}

        {data && !done && (
          <section className="card space-y-5">
            <div>
              <h1 className="text-xl font-bold">{t('Evaluation booklet')}</h1>
              <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">
                {[data.studentName, data.hospitalName, data.departmentName].filter(Boolean).join(' · ')}
              </p>
              {data.startDate && data.endDate && (
                <p className="text-sm text-surface-500">{t('From {start} to {end}', { start: formatDate(data.startDate), end: formatDate(data.endDate) })}</p>
              )}
            </div>
            <p className="text-sm text-surface-500">{t('Score each line, add your appreciation and sign with your name. The evaluation can only be sent once.')}</p>
            {sendError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{sendError}</p>}
            <HealthEvaluationForm
              evaluation={{ ...data.evaluation, evaluatorName: null }}
              requireName
              allowDraft={false}
              busy={busy}
              onSave={(input) => void submit(input)}
            />
          </section>
        )}
      </main>
    </div>
  );
}
