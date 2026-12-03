import { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { apiSuggestPdfTemplateFields, type DocumentPdfKind, type PdfTemplateFields, type ReleveSession } from '../api';
import { useI18n } from '../i18n';
import { useToast } from '../toast';

/**
 * The placeholders of the template a student document prints from, each with a box for a value
 * typed by staff (Évaluations → certificates, and the transcript's Print — feedback #697).
 * Typed values go with that one print and are not stored; an empty box keeps the platform's
 * value. "Suggest with AI" proposes values for the placeholders nothing fills: a suggestion
 * lands in its (still empty) box, marked, for staff to keep, edit or clear before printing.
 */
export function PdfPlaceholderFields({
  kind,
  studentId,
  transcriptId,
  session,
  fields,
  values,
  onChange,
}: {
  kind: DocumentPdfKind;
  studentId: string;
  transcriptId?: string;
  /** The relevé's session: the resit fields are locked when the student did not pass it. */
  session?: ReleveSession;
  fields: PdfTemplateFields;
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [suggesting, setSuggesting] = useState(false);
  // placeholder → the suggested value and why, while the box still holds that exact value.
  const [suggested, setSuggested] = useState<Record<string, { value: string; reason: string }>>({});

  const templateName = fields.template.filename ?? fields.template.name ?? null;
  const unfilled = fields.fields.filter((f) => !f.locked && f.autoValue === null && !values[f.placeholder]?.trim());
  // The button is always shown when there are placeholders (feedback #701: it used to vanish
  // without a word whenever the platform filled every box, or the school's switch was off);
  // when it cannot run, it is disabled and the reason is written next to it.
  const aiBlocked = !fields.ai?.available
    ? t('AI is not available for this school.')
    : !fields.ai.enabled
      ? t('AI suggestions are turned off for this school — an Admin can turn them on in Documents.')
      : unfilled.length === 0
        ? t('Every placeholder already has a value — type over a box to change it.')
        : null;

  async function suggest() {
    setSuggesting(true);
    try {
      const suggestions = await apiSuggestPdfTemplateFields(kind, studentId, transcriptId, session);
      const next = { ...values };
      const marks = { ...suggested };
      let filled = 0;
      for (const s of suggestions) {
        if (next[s.placeholder]?.trim() || fields.fields.some((f) => f.locked && f.placeholder === s.placeholder)) continue; // never over a value staff typed, nor a locked field
        next[s.placeholder] = s.value;
        marks[s.placeholder] = { value: s.value, reason: s.reason };
        filled += 1;
      }
      onChange(next);
      setSuggested(marks);
      toast(
        filled ? t('{n} AI suggestion(s) added — check each one before printing.', { n: filled }) : t('The AI found no value it could support for these placeholders.'),
        filled ? 'success' : 'info',
      );
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSuggesting(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs text-surface-500">
          {templateName ? t('Template: {name}', { name: templateName }) : t('Built-in layout')}
          {fields.fields.length > 0
            ? ` — ${t("Type a value to replace the platform's for this print only; leave a box empty to keep it.")}`
            : ` — ${t('No placeholders to fill.')}`}
        </p>
        {fields.fields.length > 0 && (
          <button
            type="button"
            className="btn-secondary inline-flex shrink-0 items-center gap-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
            disabled={suggesting || aiBlocked !== null}
            title={aiBlocked ?? undefined}
            onClick={suggest}
          >
            {suggesting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} {t('Suggest with AI')}
          </button>
        )}
      </div>
      {fields.fields.length > 0 && aiBlocked && <p className="text-right text-[11px] text-surface-500">{aiBlocked}</p>}
      {fields.fields.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.fields.map((f) => {
            const value = values[f.placeholder] ?? '';
            const fromAi = suggested[f.placeholder] && suggested[f.placeholder].value === value ? suggested[f.placeholder] : null;
            return (
              <label key={f.placeholder} className="block">
                <span className="mb-1 block text-xs font-medium text-surface-600 dark:text-surface-300" translate="no">{`{${f.placeholder}}`}</span>
                <input
                  className="field disabled:cursor-not-allowed disabled:opacity-60"
                  value={f.locked ? '' : value}
                  maxLength={500}
                  readOnly={f.locked}
                  disabled={f.locked}
                  onChange={(e) => onChange({ ...values, [f.placeholder]: e.target.value })}
                  placeholder={f.locked ? '' : (f.autoValue ?? t('No value — prints empty'))}
                />
                {f.locked && <span className="mt-0.5 block text-[11px] text-surface-500">{t('Locked — this relevé has no resit result, so the field stays empty.')}</span>}
                {fromAi ? (
                  <span className="mt-0.5 flex items-start gap-1 text-[11px] text-brand-700 dark:text-brand-300">
                    <Sparkles size={11} className="mt-0.5 shrink-0" />
                    <span>{t('AI suggestion — check it before printing.')}{fromAi.reason && <span translate="no"> {fromAi.reason}</span>}</span>
                  </span>
                ) : !f.locked && f.autoValue === null && !value.trim() && (
                  <span className="mt-0.5 block text-[11px] text-amber-600">{t('Nothing fills this placeholder.')}</span>
                )}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
