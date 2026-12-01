import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Bot, Check, Clock, History, Loader2, MapPin, MousePointerClick, PanelRightClose, Plus, Send, ShieldAlert, Sparkles, Square, Trash2, Wrench, X } from 'lucide-react';
import {
  AssistantAction,
  AssistantChatMessage,
  AssistantConversation,
  AssistantPage,
  AssistantRequestError,
  AssistantRisk,
  AssistantScreen,
  AssistantToolTrace,
  AssistantUiStep,
  apiAssistantApprove,
  apiAssistantChat,
  apiAssistantContinue,
  apiAssistantConversation,
  apiAssistantConversations,
  apiAssistantDeleteConversation,
  apiAssistantReject,
} from '../api';
import { useFloatingWidgetCoordination } from '../floatingWidgets';
import { ApprovalRequest, holdGuard, readScreen, releaseGuard, runStep, targetName } from './assistantScreen';
import { msg, useI18n, type TranslationKey } from '../i18n';

/**
 * The assistant, as a right sidebar of the dashboard.
 *
 * ≥lg it is a column beside the page (the page keeps its full height and simply
 * gets narrower); below it is a full-screen drawer. It stays open across
 * navigation and remembers its conversation, so it follows the user from page
 * to page and knows which one they are on.
 *
 * It only talks to /ai/assistant/*. A change the assistant proposes arrives as
 * an action card: nothing happens until the user presses Approve here, and the
 * server — not this file — decides whether an approval is still valid.
 *
 * The assistant can also work on the user's screen (assistantScreen.ts): a
 * reply may carry steps (open a page, click, fill fields) that this panel
 * carries out, then sends back with the screen as it is. A click that would
 * save, and any request that would change data while it works, waits for the
 * user's Approve on a card in this conversation. The panel itself is marked
 * `data-assistant-ignore`: the assistant can never read or press it.
 */

const OPEN_KEY = 'eduscola.assistant.open';
const CONVERSATION_KEY = 'eduscola.assistant.conversation';
const DESKTOP = '(min-width: 1024px)';

/** A screen step waiting for (or given) the user's decision, shown in the conversation. */
interface ScreenApproval {
  kind: 'click' | 'request';
  /** The control's label as the page shows it (page text, not translated). */
  target?: string;
  where?: string | null;
  fields?: Array<{ label: string; value: string }>;
  method?: string;
  path?: string;
  status: 'pending' | 'approved' | 'declined';
}

interface UiMessage {
  key: string;
  role: 'user' | 'assistant';
  text: string;
  tools: AssistantToolTrace[];
  actionIds: string[];
  failed?: boolean;
  approval?: ScreenApproval;
}

/**
 * One indicator per tool and outcome, with how many times it ran: a search that
 * reads sixty classes shows "Look up grades ×60", not sixty identical chips.
 */
function groupTools(tools: AssistantToolTrace[]): Array<AssistantToolTrace & { count: number }> {
  const groups: Array<AssistantToolTrace & { count: number }> = [];
  for (const tool of tools) {
    const same = groups.find((g) => g.tool === tool.tool && g.ok === tool.ok && g.title === tool.title);
    if (same) same.count += 1;
    else groups.push({ ...tool, count: 1 });
  }
  return groups;
}

/** The screen, or nothing when it cannot be read: a hint, never worth failing the message over. */
function screenNow(): AssistantScreen | undefined {
  try {
    return readScreen();
  } catch {
    return undefined;
  }
}

const fromServer = (m: AssistantChatMessage): UiMessage => ({ key: `m${m.id}`, role: m.role, text: m.text, tools: m.tools ?? [], actionIds: m.actionIds ?? [] });

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* private mode: the panel simply does not remember */
  }
}

/** Minimal markdown-ish render: preserve newlines, bold **x**, inline `code`. */
function render(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) => {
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
 * Where the user is, read from the location and from what the screen shows, so
 * "this page", "this tab" and "the link" mean something to the assistant. Tabs
 * are the selected `role="tab"` and the in-page links marked
 * `aria-current="page"` inside <main> (which keeps the nav rail out); the
 * dialog is the open modal's title.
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

/** Starter questions for the module the user is in. The first matching prefix wins. */
const SUGGESTIONS: Array<{ match: RegExp; prompts: TranslationKey[] }> = [
  { match: /\/(grades|evaluations|deliberation|transcripts)/, prompts: [msg('Show the grades of a student'), msg('Which grades of a class are below 10?'), msg('Correct a grade')] },
  { match: /\/(attendance|roll-call)/, prompts: [msg("Show a student's absences this month"), msg('Which sessions had the most absences this week?'), msg('Mark an absence as justified')] },
  { match: /\/documents/, prompts: [msg('Which document requests are waiting?'), msg('Mark a document request as ready'), msg('Which document types can we issue?')] },
  { match: /\/(internships|health-plugin|stages)/, prompts: [msg('Which internship files are waiting for review?'), msg('What is missing in an internship file?'), msg('Which internships are in progress?')] },
  { match: /\/(planning|calendar|timetable)/, prompts: [msg('What are the next holidays?'), msg('Add an event to the calendar'), msg('Which academic year is active?')] },
  { match: /\/(academics|programs|modules|courses|classes)/, prompts: [msg('List the classes and their number of students'), msg('Which courses belong to a module?'), msg('Assign a student to a class')] },
  { match: /\/(scolarite|students|admissions)/, prompts: [msg('Find a student by name'), msg('How many students are registered this year?'), msg("Correct a student's nationality")] },
  { match: /\/statistics/, prompts: [msg('How many students are registered this year?'), msg('What is the attendance rate by class?'), msg('How are students spread across programs?')] },
];
const DEFAULT_SUGGESTIONS: TranslationKey[] = [msg('What can you do?'), msg('How many students are registered this year?'), msg('Which document requests are waiting?')];

const RISK_LABEL: Record<Exclude<AssistantRisk, 'low'>, TranslationKey> = {
  medium: msg('Medium risk'),
  high: msg('High risk'),
  critical: msg('Critical risk'),
};
const RISK_STYLE: Record<Exclude<AssistantRisk, 'low'>, string> = {
  medium: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200',
  high: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-200',
  critical: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-200',
};
const STATUS_LABEL: Record<AssistantAction['status'], TranslationKey> = {
  pending: msg('Waiting for your approval'),
  executing: msg('Running…'),
  executed: msg('Done'),
  rejected: msg('Rejected'),
  expired: msg('Expired — nothing was changed'),
  stale: msg('Not run: the data changed in the meantime'),
  failed: msg('Failed'),
};
/** Values the server renders for booleans. */
const VALUE_LABEL: Record<string, TranslationKey> = {
  yes: msg('Yes'),
  no: msg('No'),
  // report_problem's types, worded as in the Report a problem widget.
  bug: msg('Something is broken'),
  display: msg('Display / layout issue'),
  other: msg('Other problem'),
};

function ActionCard({ action, now, onDecided }: { action: AssistantAction; now: number; onDecided: (a: AssistantAction) => void }) {
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const msLeft = new Date(action.expiresAt).getTime() - now;
  // The server is the judge of expiry; this only stops offering a button that would be refused.
  const status = action.status === 'pending' && msLeft <= 0 ? 'expired' : action.status;
  const pending = status === 'pending';
  const risk = action.risk === 'low' ? 'medium' : action.risk;
  const needsCode = risk === 'critical' && !!action.confirmationCode;
  const codeOk = !needsCode || code.trim().toUpperCase() === action.confirmationCode;
  const value = (v: string | null) => (v === null ? '—' : VALUE_LABEL[v] ? t(VALUE_LABEL[v]) : v);

  async function decide(kind: 'approve' | 'reject') {
    setBusy(kind);
    setError(null);
    try {
      const res = kind === 'approve' ? await apiAssistantApprove(action.id, needsCode ? code.trim().toUpperCase() : undefined) : await apiAssistantReject(action.id);
      onDecided(res.action);
    } catch (err) {
      const e = err as AssistantRequestError;
      if (e.action) onDecided(e.action);
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }

  const tone = status === 'executed' ? 'text-emerald-700 dark:text-emerald-300' : pending || status === 'executing' ? 'text-surface-600 dark:text-surface-300' : 'text-surface-500 dark:text-surface-400';
  const minutes = Math.max(0, Math.floor(msLeft / 60000));
  const seconds = Math.max(0, Math.floor((msLeft % 60000) / 1000));

  return (
    <div data-testid="assistant-action" data-status={status} className={'rounded-xl border bg-white p-3 text-sm shadow-sm dark:bg-surface-900 ' + (risk === 'critical' && pending ? 'border-red-300 dark:border-red-500/40' : 'border-surface-200 dark:border-surface-700')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-surface-900 dark:text-surface-50">{lang === 'fr' ? action.titleFr || action.title : action.title}</div>
          <div className="truncate text-surface-600 dark:text-surface-300">{action.summary}</div>
        </div>
        <span className={'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ' + RISK_STYLE[risk]}>
          {risk === 'critical' && <ShieldAlert size={12} />}
          {t(RISK_LABEL[risk])}
        </span>
      </div>

      {action.changes.length > 0 && (
        <dl className="mt-2 divide-y divide-surface-100 rounded-lg bg-surface-50 px-2.5 dark:divide-surface-800 dark:bg-surface-800/60">
          {action.changes.map((c, i) => (
            <div key={i} className="py-1.5">
              <dt className="text-[11px] font-medium uppercase tracking-wide text-surface-500 dark:text-surface-400">{lang === 'fr' ? c.labelFr || c.label : c.label}</dt>
              <dd className="flex flex-wrap items-center gap-x-1.5 break-words">
                <span className="text-surface-500 line-through decoration-surface-300 dark:text-surface-400">{value(c.before)}</span>
                <span aria-hidden className="text-surface-400">→</span>
                <span className="whitespace-pre-wrap font-medium text-surface-900 dark:text-surface-50">{value(c.after)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {pending && needsCode && (
        <label className="mt-2 block text-xs text-red-700 dark:text-red-200">
          {t('This cannot be undone. Type {code} to confirm.', { code: action.confirmationCode ?? '' })}
          <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} maxLength={12}
            className="field mt-1 w-full font-mono uppercase tracking-widest" aria-label={t('Confirmation code')} />
        </label>
      )}

      {pending ? (
        <div className="mt-2.5 flex items-center gap-2">
          <button type="button" onClick={() => decide('approve')} disabled={busy !== null || !codeOk}
            className={'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white transition disabled:opacity-50 ' + (risk === 'critical' ? 'bg-red-600 hover:bg-red-700' : 'bg-brand-600 hover:bg-brand-700')}>
            {busy === 'approve' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {t('Approve')}
          </button>
          <button type="button" onClick={() => decide('reject')} disabled={busy !== null}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-surface-300 px-3 text-xs font-semibold text-surface-700 transition hover:bg-surface-50 disabled:opacity-50 dark:border-surface-600 dark:text-surface-200 dark:hover:bg-surface-800">
            {busy === 'reject' ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />} {t('Reject')}
          </button>
          <span className="ml-auto inline-flex items-center gap-1 text-[11px] tabular-nums text-surface-500 dark:text-surface-400" title={t('Time left to decide')}>
            <Clock size={12} /> {minutes}:{String(seconds).padStart(2, '0')}
          </span>
        </div>
      ) : (
        <div className={'mt-2 flex items-center gap-1.5 text-xs font-medium ' + tone}>
          {status === 'executed' ? <Check size={14} /> : status === 'executing' ? <Loader2 size={14} className="animate-spin" /> : status === 'rejected' ? <X size={14} /> : <AlertTriangle size={14} />}
          {t(STATUS_LABEL[status])}
        </div>
      )}
      {(error || (status === 'failed' && action.error)) && <p className="mt-1.5 text-xs text-red-600 dark:text-red-300">{error ?? action.error}</p>}
    </div>
  );
}

function ScreenApprovalCard({ approval, onDecide }: { approval: ScreenApproval; onDecide: (yes: boolean) => void }) {
  const { t } = useI18n();
  const pending = approval.status === 'pending';
  return (
    <div data-testid="assistant-screen-approval" data-status={approval.status}
      className={'rounded-xl border bg-white p-3 text-sm shadow-sm dark:bg-surface-900 ' + (pending ? 'border-amber-300 dark:border-amber-500/40' : 'border-surface-200 dark:border-surface-700')}>
      <div className="flex items-start gap-2">
        <MousePointerClick size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" />
        <div className="min-w-0">
          <div className="font-semibold text-surface-900 dark:text-surface-50">
            {approval.kind === 'click' ? t('Click «{name}» on the page?', { name: approval.target ?? '' }) : t('Let the page send a change?')}
          </div>
          {approval.kind === 'click' && approval.where && <div className="truncate text-surface-600 dark:text-surface-300">{t('In: {place}', { place: approval.where })}</div>}
          {approval.kind === 'request' && <div className="break-all font-mono text-xs text-surface-600 dark:text-surface-300">{approval.method} {approval.path}</div>}
        </div>
      </div>
      {approval.kind === 'click' && !!approval.fields?.length && (
        <dl className="mt-2 divide-y divide-surface-100 rounded-lg bg-surface-50 px-2.5 dark:divide-surface-800 dark:bg-surface-800/60">
          {approval.fields.map((f, i) => (
            <div key={i} className="flex gap-2 py-1">
              <dt className="w-2/5 shrink-0 truncate text-xs text-surface-500 dark:text-surface-400">{f.label}</dt>
              <dd className="min-w-0 break-words text-xs font-medium text-surface-900 dark:text-surface-50">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {pending ? (
        <>
          <p className="mt-2 text-xs text-surface-500 dark:text-surface-400">
            {approval.kind === 'click' ? t('Check the form on the page before you approve.') : t('The assistant pressed something that would change data. Nothing is sent until you approve.')}
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <button type="button" onClick={() => onDecide(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white transition hover:bg-brand-700">
              <Check size={14} /> {t('Approve')}
            </button>
            <button type="button" onClick={() => onDecide(false)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-surface-300 px-3 text-xs font-semibold text-surface-700 transition hover:bg-surface-50 dark:border-surface-600 dark:text-surface-200 dark:hover:bg-surface-800">
              <X size={14} /> {t('Decline')}
            </button>
          </div>
        </>
      ) : (
        <div className={'mt-2 flex items-center gap-1.5 text-xs font-medium ' + (approval.status === 'approved' ? 'text-emerald-700 dark:text-emerald-300' : 'text-surface-500 dark:text-surface-400')}>
          {approval.status === 'approved' ? <Check size={14} /> : <X size={14} />}
          {approval.status === 'approved' ? t('Approved') : t('Declined')}
        </div>
      )}
    </div>
  );
}

/** `bottomInset`: a fixed banner (cookie consent) is covering the bottom of the viewport. */
export function AssistantSidebar({ bottomInset = false }: { bottomInset?: boolean }) {
  const { t, lang, formatDateTime } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const isDesktop = () => typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP).matches;
  // Remembered open only where it is a column; a full-screen drawer never opens by itself.
  const [open, setOpenState] = useState(() => stored(OPEN_KEY) === '1' && isDesktop());
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [conversationId, setConversationId] = useState<string | null>(() => stored(CONVERSATION_KEY));
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [actions, setActions] = useState<Record<string, AssistantAction>>({});
  const [conversations, setConversations] = useState<AssistantConversation[] | null>(null);
  // The conversation whose deletion awaits the user's confirmation. Asked inline,
  // inside the panel: a modal portals out of the data-assistant-ignore subtree.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [page, setPage] = useState<AssistantPage | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const seq = useRef(0);
  /** What the assistant is doing on the screen right now, shown in place of "Thinking…". */
  const [working, setWorking] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const stopRef = useRef(false);
  const resolvers = useRef(new Map<string, (yes: boolean) => void>());

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    store(OPEN_KEY, next ? '1' : null);
  }, []);
  // Where the sidebar is a column (≥lg) it is part of the layout, not a panel
  // over the corner: the problem-report button stays beside it (feedback #678).
  const [desktop, setDesktop] = useState(isDesktop);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(DESKTOP);
    const onChange = () => setDesktop(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  // The corner widgets share one corner: opening one closes the others (floatingWidgets.ts).
  const othersOpen = useFloatingWidgetCoordination('assistant', open, setOpen, { docked: open && desktop });

  const remember = useCallback((id: string | null) => {
    setConversationId(id);
    store(CONVERSATION_KEY, id);
  }, []);

  const mergeActions = useCallback((list: AssistantAction[]) => {
    if (list.length) setActions((prev) => ({ ...prev, ...Object.fromEntries(list.map((a) => [a.id, a])) }));
  }, []);

  const loadConversation = useCallback(async (id: string) => {
    setRestoring(true);
    try {
      const res = await apiAssistantConversation(id);
      setMessages(res.messages.map(fromServer));
      setActions(Object.fromEntries(res.actions.map((a) => [a.id, a])));
      remember(id);
    } catch {
      // Deleted elsewhere, or another account on this browser: start clean.
      setMessages([]);
      setActions({});
      remember(null);
    } finally {
      setRestoring(false);
    }
  }, [remember]);

  // Restore the remembered conversation the first time the panel is shown.
  const restored = useRef(false);
  useEffect(() => {
    if (!open || restored.current) return;
    restored.current = true;
    if (conversationId) void loadConversation(conversationId);
  }, [open, conversationId, loadConversation]);

  // The page chip follows navigation; headings and tabs render a moment after the route changes.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setPage(currentPage()), 250);
    return () => window.clearTimeout(timer);
  }, [open, location.pathname, location.search]);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [messages, loading, view]);

  // A clock only while something is waiting for a decision.
  const hasPending = useMemo(() => Object.values(actions).some((a) => a.status === 'pending'), [actions]);
  useEffect(() => {
    if (!open || !hasPending) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, hasPending]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      // Escape closes the drawer; a column is part of the page and stays.
      if (e.key === 'Escape' && !isDesktop() && !document.querySelector('[role="dialog"]')) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  const decideApproval = useCallback((key: string, yes: boolean) => {
    const resolve = resolvers.current.get(key);
    if (!resolve) return;
    resolvers.current.delete(key);
    setMessages((list) => list.map((m) => (m.key === key && m.approval ? { ...m, approval: { ...m.approval, status: yes ? 'approved' : 'declined' } } : m)));
    resolve(yes);
  }, []);

  /** A screen step waits for the user: a card in the conversation, and the panel opens if it was closed. */
  const askApproval = useCallback((req: ApprovalRequest) => new Promise<boolean>((resolve) => {
    if (stopRef.current) return resolve(false);
    const key = `a${++seq.current}`;
    resolvers.current.set(key, resolve);
    const approval: ScreenApproval = req.kind === 'click'
      ? { kind: 'click', target: req.target, where: req.where, fields: req.fields, status: 'pending' }
      : { kind: 'request', method: req.method, path: req.path, status: 'pending' };
    setMessages((m) => [...m, { key, role: 'assistant', text: '', tools: [], actionIds: [], approval }]);
    setOpen(true);
  }), [setOpen]);

  function stop() {
    stopRef.current = true;
    for (const key of Array.from(resolvers.current.keys())) decideApproval(key, false);
  }

  function describeStep(step: AssistantUiStep): string {
    if (step.kind === 'navigate') return t('Opening {page}…', { page: lang === 'fr' ? step.label.fr : step.label.en });
    if (step.kind === 'click') return t('Clicking «{name}»…', { name: targetName(step.ref) ?? step.ref });
    return t('Filling in fields…');
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || loading) return;
    setView('chat');
    setInput('');
    setMessages((m) => [...m, { key: `u${++seq.current}`, role: 'user', text: message, tools: [], actionIds: [] }]);
    setLoading(true);
    stopRef.current = false;
    let started = false;
    try {
      let reply = await apiAssistantChat(message, { conversationId: conversationId ?? undefined, page: currentPage(), screen: screenNow(), language: lang === 'en' ? 'en' : 'fr' });
      started = true;
      if (reply.conversation.id !== conversationId) remember(reply.conversation.id);
      // Steps on the screen: carry them out, report, and let the assistant go on.
      while (reply.turn) {
        const turn = reply.turn;
        mergeActions(reply.actions);
        setActing(true);
        holdGuard(askApproval);
        setWorking(turn.text || null);
        const results: Array<{ callId: string; ok: boolean; note: string }> = [];
        let halted = false;
        for (const step of turn.steps) {
          if (halted || stopRef.current) {
            results.push({ callId: step.callId, ok: false, note: stopRef.current ? 'not run: the user stopped the assistant' : 'not run: the user declined an earlier step' });
            continue;
          }
          setWorking(describeStep(step));
          const outcome = await runStep(step, askApproval, navigate).catch(() => ({ ok: false, note: 'the step failed in the browser', declined: false }));
          results.push({ callId: step.callId, ok: outcome.ok, note: outcome.note.slice(0, 300) });
          if (outcome.declined) halted = true;
        }
        setWorking(null);
        reply = await apiAssistantContinue(turn.id, { results, page: currentPage(), screen: stopRef.current ? undefined : screenNow(), ...(stopRef.current ? { stop: true } : {}) });
      }
      mergeActions(reply.actions);
      const answer = reply.message;
      if (answer) setMessages((m) => [...m, fromServer(answer)]);
      setConversations(null);
    } catch (err) {
      const e = err as AssistantRequestError;
      // The conversation was removed elsewhere: the next message starts a new one.
      if (e.status === 404 && !started) remember(null);
      setMessages((m) => [...m, { key: `e${++seq.current}`, role: 'assistant', text: e.message, tools: [], actionIds: [], failed: true }]);
    } finally {
      releaseGuard();
      for (const key of Array.from(resolvers.current.keys())) decideApproval(key, false);
      setWorking(null);
      setActing(false);
      setLoading(false);
      composer.current?.focus();
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }
  function onComposerKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input);
    }
  }

  function newConversation() {
    remember(null);
    setMessages([]);
    setActions({});
    setView('chat');
    composer.current?.focus();
  }

  async function showHistory() {
    setView('history');
    setConfirmDelete(null);
    try {
      setConversations((await apiAssistantConversations()).conversations);
    } catch {
      setConversations([]);
    }
  }

  async function removeConversation(id: string) {
    setConfirmDelete(null);
    try {
      await apiAssistantDeleteConversation(id);
    } catch {
      /* already gone */
    }
    setConversations((list) => (list ?? []).filter((c) => c.id !== id));
    if (id === conversationId) newConversation();
  }

  const suggestions = (SUGGESTIONS.find((s) => s.match.test(location.pathname))?.prompts ?? DEFAULT_SUGGESTIONS);
  const where = page ? [page.heading ?? page.title, ...(page.tabs ?? [])].filter(Boolean).join(' › ') : '';
  const iconButton = 'grid h-8 w-8 place-items-center rounded-lg text-surface-500 transition hover:bg-surface-100 hover:text-surface-800 dark:text-surface-400 dark:hover:bg-surface-800 dark:hover:text-surface-100';

  if (!open) {
    return othersOpen ? null : (
      <button type="button" data-assistant-ignore onClick={() => setOpen(true)} title={t('AI Assistant')} aria-label={t('AI Assistant')}
        className="fixed bottom-6 right-6 z-40 grid h-14 w-14 place-items-center rounded-full bg-brand-600 text-white shadow-elevated transition hover:bg-brand-700">
        <Sparkles size={24} />
      </button>
    );
  }

  return (
    <aside aria-label={t('AI Assistant')} data-testid="assistant-sidebar" data-assistant-ignore
      className="fixed inset-0 z-50 flex min-h-0 flex-col bg-white dark:bg-surface-900 lg:static lg:z-auto lg:w-[400px] lg:shrink-0 lg:border-l lg:border-surface-200 lg:dark:border-surface-800 2xl:w-[440px]">
      <header className="flex h-16 shrink-0 items-center gap-1 border-b border-surface-200 px-3 dark:border-surface-800">
        {view === 'history' ? (
          <button type="button" className={iconButton} onClick={() => setView('chat')} title={t('Back to the conversation')} aria-label={t('Back to the conversation')}><ArrowLeft size={18} /></button>
        ) : (
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200"><Bot size={18} /></span>
        )}
        <h2 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold text-surface-900 dark:text-surface-50">{view === 'history' ? t('Conversations') : t('AI Assistant')}</h2>
        <button type="button" className={iconButton} onClick={newConversation} title={t('New conversation')} aria-label={t('New conversation')}><Plus size={18} /></button>
        <button type="button" className={iconButton} onClick={showHistory} title={t('Conversations')} aria-label={t('Conversations')}><History size={18} /></button>
        <button type="button" className={iconButton} onClick={() => setOpen(false)} title={t('Close')} aria-label={t('Close')}><PanelRightClose size={18} /></button>
      </header>

      {view === 'history' ? (
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {conversations === null && <p className="flex items-center gap-2 p-3 text-sm text-surface-500"><Loader2 size={14} className="animate-spin" /> {t('Loading…')}</p>}
          {conversations?.length === 0 && <p className="p-3 text-sm text-surface-500">{t('No conversation yet.')}</p>}
          {conversations?.map((c) => confirmDelete === c.id ? (
            <div key={c.id} role="alertdialog" aria-label={t('Delete this conversation?')}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setConfirmDelete(null); } }}
              className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-2.5 dark:border-red-500/30 dark:bg-red-500/10">
              <div className="truncate text-sm font-medium text-surface-800 dark:text-surface-100">{c.title || t('New conversation')}</div>
              <p className="text-xs text-surface-600 dark:text-surface-300">{t('Delete this conversation?')} {t('This action cannot be undone.')}</p>
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={() => setConfirmDelete(null)} autoFocus>{t('Cancel')}</button>
                <button type="button" className="btn-danger px-3 py-1 text-xs" onClick={() => void removeConversation(c.id)}>{t('Delete')}</button>
              </div>
            </div>
          ) : (
            <div key={c.id} className={'group flex items-center gap-1 rounded-lg px-2 ' + (c.id === conversationId ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-surface-50 dark:hover:bg-surface-800')}>
              <button type="button" className="min-w-0 flex-1 py-2 text-left" onClick={() => { setView('chat'); void loadConversation(c.id); }}>
                <div className="truncate text-sm font-medium text-surface-800 dark:text-surface-100">{c.title || t('New conversation')}</div>
                <div className="text-xs text-surface-500 dark:text-surface-400">{formatDateTime(c.updatedAt)}</div>
              </button>
              <button type="button" className={iconButton + ' opacity-60 group-hover:opacity-100'} onClick={() => setConfirmDelete(c.id)} title={t('Delete')} aria-label={t('Delete')}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      ) : (
        <>
          {where && (
            <div className="flex shrink-0 items-center gap-1.5 border-b border-surface-100 bg-surface-50 px-3 py-1.5 text-xs text-surface-600 dark:border-surface-800 dark:bg-surface-800/50 dark:text-surface-300" title={t('The assistant knows which page you are on.')}>
              <MapPin size={12} className="shrink-0" />
              <span className="truncate">{where}</span>
            </div>
          )}

          <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
            {restoring && <p className="flex items-center gap-2 text-sm text-surface-500"><Loader2 size={14} className="animate-spin" /> {t('Loading…')}</p>}
            {!restoring && messages.length === 0 && (
              <div className="space-y-3 pt-2">
                <p className="text-sm text-surface-700 dark:text-surface-200">{t('Ask about your school, or ask me to do something on this page. I never change anything without your approval.')}</p>
                <div className="flex flex-col gap-1.5">
                  {suggestions.map((s) => (
                    <button key={s} type="button" onClick={() => send(t(s))}
                      className="rounded-xl border border-surface-200 px-3 py-2 text-left text-sm text-surface-700 transition hover:border-brand-300 hover:bg-brand-50 dark:border-surface-700 dark:text-surface-200 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10">
                      {t(s)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => m.approval ? (
              <ScreenApprovalCard key={m.key} approval={m.approval} onDecide={(yes) => decideApproval(m.key, yes)} />
            ) : (
              <div key={m.key} className="space-y-2">
                <div className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                  <div className={'max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ' + (m.role === 'user' ? 'bg-brand-600 text-white' : m.failed ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-200' : 'bg-surface-100 text-surface-800 dark:bg-surface-800 dark:text-surface-100')}>
                    {render(m.text)}
                  </div>
                </div>
                {m.tools.length > 0 && (
                  <ul className="flex flex-wrap gap-1" aria-label={t('What the assistant did')}>
                    {groupTools(m.tools).map((tool, i) => (
                      <li key={i} className={'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ' + (tool.ok ? 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200')}>
                        {tool.ok ? <Wrench size={11} /> : <AlertTriangle size={11} />} {tool.title}
                        {tool.count > 1 && <span className="font-semibold" translate="no">×{tool.count}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {m.actionIds.map((id) => actions[id] && (
                  <ActionCard key={id} action={actions[id]} now={now} onDecided={(a) => mergeActions([a])} />
                ))}
              </div>
            ))}
            {loading && (
              <div className="flex items-center justify-start gap-2">
                <div className="flex min-w-0 items-center gap-1.5 rounded-2xl bg-surface-100 px-3 py-2 text-sm text-surface-500 dark:bg-surface-800">
                  <Loader2 size={14} className="shrink-0 animate-spin" /> <span className="min-w-0 break-words">{working ?? t('Thinking…')}</span>
                </div>
                {acting && <button type="button" onClick={stop} className={iconButton + ' shrink-0'} title={t('Stop')} aria-label={t('Stop')}><Square size={14} /></button>}
              </div>
            )}
          </div>

          <form onSubmit={onSubmit} className="shrink-0 border-t border-surface-200 p-3 dark:border-surface-800">
            <div className="flex items-end gap-2">
              <textarea ref={composer} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onComposerKey} rows={2} maxLength={4000}
                placeholder={t('Ask a question…')} aria-label={t('Ask a question…')} className="field max-h-40 min-h-[2.75rem] flex-1 resize-none" />
              <button type="submit" className="btn-primary shrink-0" disabled={loading || !input.trim()} aria-label={t('Send')}>
                {loading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-surface-400">{t('The assistant can be wrong. Check a change before you approve it.')}</p>
          </form>
        </>
      )}
      {/* Keeps the composer above the banner instead of under it. */}
      {bottomInset && <div aria-hidden className="h-44 shrink-0 sm:h-24" />}
    </aside>
  );
}
