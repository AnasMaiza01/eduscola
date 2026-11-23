import { useState } from 'react';
import type { HealthEvaluation, HealthEvaluationInput } from '../api';
import { useI18n } from '../i18n';

/**
 * The grid of one booklet: one points input per line, a comment and the
 * evaluator's name. Shared by staff (dashboard) and by the hospital supervisor
 * (public link), so it takes callbacks and knows nothing about sessions.
 */
export function HealthEvaluationForm({
  evaluation,
  requireName,
  allowDraft,
  busy,
  onSave,
}: {
  evaluation: HealthEvaluation;
  requireName: boolean;
  allowDraft: boolean;
  busy: boolean;
  onSave: (input: HealthEvaluationInput) => void;
}) {
  const { t, formatNumber } = useI18n();
  const [points, setPoints] = useState<Record<string, string>>(() =>
    Object.fromEntries(evaluation.scores.map((score) => [score.criterionId, score.points === null ? '' : String(score.points)])),
  );
  const [comment, setComment] = useState(evaluation.comment ?? '');
  const [name, setName] = useState(evaluation.evaluatorName ?? '');
  const [problem, setProblem] = useState<string | null>(null);

  const value = (id: string): number | null => {
    const raw = (points[id] ?? '').replace(',', '.').trim();
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : NaN;
  };
  const total = evaluation.scores.reduce((sum, score) => sum + (value(score.criterionId) || 0), 0);

  function build(submit: boolean): HealthEvaluationInput | null {
    const scores: HealthEvaluationInput['scores'] = [];
    for (const score of evaluation.scores) {
      const given = value(score.criterionId);
      if (given === null) {
        if (submit) { setProblem(t('Every line of the grid must be scored.')); return null; }
        continue;
      }
      if (Number.isNaN(given) || given < 0 || given > score.maxPoints || Math.round(given * 4) !== given * 4) {
        setProblem(t('“{label}”: enter a number from 0 to {max}, in steps of 0.25.', { label: score.label, max: formatNumber(score.maxPoints) }));
        return null;
      }
      scores.push({ criterionId: score.criterionId, points: given });
    }
    if (submit && requireName && !name.trim()) { setProblem(t('Enter your name to sign the evaluation.')); return null; }
    setProblem(null);
    return { scores, comment: comment.trim() || null, evaluatorName: name.trim() || null, submit };
  }

  const send = (submit: boolean) => {
    const input = build(submit);
    if (input) onSave(input);
  };

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send(true); }}>
      <ul className="divide-y divide-surface-100 rounded-lg border border-surface-200 dark:divide-surface-800 dark:border-surface-800">
        {evaluation.scores.map((score) => (
          <li key={score.criterionId} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <label htmlFor={`health-score-${score.criterionId}`} className="min-w-0 flex-1">
              <span className="font-medium">{score.label}</span>
              {score.description && <span className="mt-0.5 block text-sm text-surface-500">{score.description}</span>}
            </label>
            <div className="flex items-center gap-2">
              <input
                id={`health-score-${score.criterionId}`}
                inputMode="decimal"
                className="field w-24 text-right"
                value={points[score.criterionId] ?? ''}
                onChange={(e) => setPoints((prev) => ({ ...prev, [score.criterionId]: e.target.value }))}
              />
              <span className="w-14 text-sm text-surface-500">/ {formatNumber(score.maxPoints)}</span>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-right text-sm font-semibold">{t('Total: {total} / {max}', { total: formatNumber(total), max: formatNumber(evaluation.maxTotal) })}</p>
      <div>
        <label className="label" htmlFor="health-evaluation-comment">{t('Overall appreciation')}</label>
        <textarea id="health-evaluation-comment" className="field" rows={4} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor="health-evaluation-name">{requireName ? t('Your first and last name') : t('Evaluator')}</label>
        <input id="health-evaluation-name" className="field" maxLength={160} required={requireName} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      {problem && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{problem}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {allowDraft && <button type="button" className="btn-secondary" disabled={busy} onClick={() => send(false)}>{t('Save without submitting')}</button>}
        <button type="submit" className="btn-primary" disabled={busy}>{t('Submit the evaluation')}</button>
      </div>
    </form>
  );
}

/** A submitted booklet, read-only. */
export function HealthEvaluationSheet({ evaluation }: { evaluation: HealthEvaluation }) {
  const { t, formatNumber, formatDate } = useI18n();
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-surface-100 rounded-lg border border-surface-200 dark:divide-surface-800 dark:border-surface-800">
        {evaluation.scores.map((score) => (
          <li key={score.criterionId} className="flex items-center justify-between gap-3 p-3">
            <span className="min-w-0">
              <span className="font-medium">{score.label}</span>
              {score.description && <span className="mt-0.5 block text-sm text-surface-500">{score.description}</span>}
            </span>
            <span className="whitespace-nowrap font-semibold">{formatNumber(score.points ?? 0)} / {formatNumber(score.maxPoints)}</span>
          </li>
        ))}
      </ul>
      <p className="text-right font-semibold">{t('Total: {total} / {max}', { total: formatNumber(evaluation.total), max: formatNumber(evaluation.maxTotal) })}</p>
      {evaluation.comment && (
        <div>
          <p className="label">{t('Overall appreciation')}</p>
          <p className="whitespace-pre-wrap rounded-lg bg-surface-50 px-3 py-2 text-sm dark:bg-surface-800">{evaluation.comment}</p>
        </div>
      )}
      {(evaluation.evaluatorName || evaluation.submittedAt) && (
        <p className="text-sm text-surface-500">
          {evaluation.evaluatorName && evaluation.submittedAt
            ? t('Evaluated by {name} on {date}', { name: evaluation.evaluatorName, date: formatDate(evaluation.submittedAt) })
            : evaluation.evaluatorName ?? formatDate(evaluation.submittedAt)}
        </p>
      )}
    </div>
  );
}
