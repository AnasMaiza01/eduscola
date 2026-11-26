import { useEffect, useRef, useState, FormEvent } from 'react';
import { Sparkles, X, Send, Loader2, Bot } from 'lucide-react';
import { apiAskAssistant, AiContext, AssistantPage } from '../api';
import { useFloatingWidgetCoordination } from '../floatingWidgets';
import { msg, useI18n, type TranslationKey } from '../i18n';

/** A chat line; `intro` is the assistant's greeting, translated where it is rendered. */
interface Msg { role: 'user' | 'assistant'; text: string; intro?: boolean }

const CONTEXTS: AiContext[] = ['general', 'students', 'teachers', 'classes', 'grades', 'attendance', 'payments'];
const CONTEXT_LABEL: Record<string, TranslationKey> = {
  general: msg('General'),
  students: msg('Students'),
  teachers: msg('Teachers'),
  classes: msg('Classes'),
  grades: msg('Grades'),
  attendance: msg('Attendance'),
  payments: msg('Payments'),
};

/** Minimal markdown-ish render: preserve newlines, bold **x**, inline `code`. */
function render(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={i} className="rounded bg-surface-200 px-1 text-[0.85em] dark:bg-surface-700">{p.slice(1, -1)}</code>;
    return <span key={i}>{p}</span>;
  });
}

/** On-screen text as one bounded line (the server rejects control characters). */
function oneLine(text: string | null | undefined, max: number): string | undefined {
  const line = (text ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, max).trim();
  return line || undefined;
}

/**
 * Where the user is when they ask, read from the location and from what the
 * screen shows, so "this page", "this tab" and "the link" mean something to the
 * assistant. Tabs are the selected `role="tab"` (PageTabs) and the in-page links
 * marked `aria-current="page"` (NavLink tab strips) inside <main>, which keeps
 * the sidebar out; the dialog is the open modal's title.
 */
function currentPage(): AssistantPage {
  const main = document.querySelector('main');
  const tabs: string[] = [];
  main?.querySelectorAll('[role="tab"][aria-selected="true"], a[aria-current="page"]').forEach((tab) => {
    const label = oneLine(tab.textContent, 120);
    if (label && !tabs.includes(label) && tabs.length < 4) tabs.push(label);
  });
  const dialog = document.querySelector('[role="dialog"]');
  const dialogTitleId = dialog?.getAttribute('aria-labelledby');
  const dialogTitle = dialog?.getAttribute('aria-label')
    ?? (dialogTitleId ? document.getElementById(dialogTitleId) : dialog?.querySelector('h1, h2, h3'))?.textContent;
  const { href, pathname, search, hash } = window.location;
  return {
    url: href.length <= 1000 ? href : undefined,
    path: `${pathname}${search}${hash}`.slice(0, 500),
    title: oneLine(document.title, 200),
    heading: oneLine(main?.querySelector('h1')?.textContent, 200),
    ...(tabs.length ? { tabs } : {}),
    dialog: oneLine(dialogTitle, 200),
  };
}

/**
 * Floating AI Assistant (bottom-right). Enterprise-gated by the caller. Users ask
 * natural-language questions, optionally scoped to a data context; answers come
 * from the AI plugin via POST /ai/ask.
 */
export function AiAssistant() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'assistant', text: '', intro: true }]);
  const [q, setQ] = useState('');
  const [context, setContext] = useState<AiContext>('general');
  const [loading, setLoading] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [msgs, loading]);

  // Closes us (and hides our launcher) the moment another floating widget
  // opens, and vice versa — see floatingWidgets.ts.
  const othersOpen = useFloatingWidgetCoordination('assistant', open, setOpen);

  async function ask(e: FormEvent) {
    e.preventDefault();
    const question = q.trim();
    if (!question || loading) return;
    setMsgs((m) => [...m, { role: 'user', text: question }]);
    setQ('');
    setLoading(true);
    try {
      const { answer } = await apiAskAssistant(question, context, currentPage());
      setMsgs((m) => [...m, { role: 'assistant', text: answer }]);
    } catch (err) {
      setMsgs((m) => [...m, { role: 'assistant', text: `⚠️ ${(err as Error).message}` }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {!open && !othersOpen && (
        <button onClick={() => setOpen(true)} title={t('AI Assistant')}
          className="fixed bottom-6 right-6 z-40 grid h-14 w-14 place-items-center rounded-full bg-brand-600 text-white shadow-elevated transition hover:bg-brand-700">
          <Sparkles size={24} />
        </button>
      )}

      {open && (
        <div className="fixed bottom-6 right-6 z-40 flex h-[32rem] w-[92vw] max-w-sm flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900">
          <div className="flex items-center justify-between border-b border-surface-200 bg-brand-600 px-4 py-3 text-white dark:border-surface-700">
            <div className="flex items-center gap-2 font-semibold"><Bot size={18} /> {t('AI Assistant')}</div>
            <button onClick={() => setOpen(false)} className="text-white/80 hover:text-white"><X size={18} /></button>
          </div>

          <div ref={scroller} className="flex-1 space-y-3 overflow-auto p-3">
            {msgs.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div className={'max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ' + (m.role === 'user' ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-800 dark:bg-surface-800 dark:text-surface-100')}>
                  {m.intro ? t("Hi! I'm your EduScola assistant. Ask me about students, classes, grades, payments and more.") : render(m.text)}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start"><div className="flex items-center gap-1.5 rounded-2xl bg-surface-100 px-3 py-2 text-sm text-surface-500 dark:bg-surface-800"><Loader2 size={14} className="animate-spin" /> {t('Thinking…')}</div></div>
            )}
          </div>

          <form onSubmit={ask} className="border-t border-surface-200 p-3 dark:border-surface-700">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-xs text-surface-400">{t('Context:')}</span>
              <select value={context} onChange={(e) => setContext(e.target.value as AiContext)}
                className="rounded-md border border-surface-200 bg-surface-50 px-2 py-1 text-xs capitalize outline-none dark:border-surface-700 dark:bg-surface-800">
                {CONTEXTS.map((c) => (<option key={c} value={c}>{CONTEXT_LABEL[c] ? t(CONTEXT_LABEL[c]) : c}</option>))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Ask a question…')}
                className="field flex-1" />
              <button type="submit" className="btn-primary shrink-0" disabled={loading || !q.trim()}>
                {loading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
