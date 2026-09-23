import { useCallback, useEffect, useRef, useState } from 'react';
import html2canvas from 'html2canvas';
import { Camera, History, Loader2, MousePointerClick, RotateCcw, Square, Wand2, X } from 'lucide-react';
import { getToken } from '../api';
import { useAuth } from '../auth';
import { useFloatingWidgetCoordination } from '../floatingWidgets';
import { describeElement, PickedElement } from './reactSource';

/**
 * Dev Editor — the floating "change this" panel of the DEV stack.
 *
 * Describe a change while looking at the page, optionally click the element
 * you mean, and an agent edits the repository; Vite's HMR then paints the
 * result in place, and a backend change restarts the dev server for you.
 * Every job is a git commit you can roll back from the History tab.
 *
 * This file is DEV-ONLY twice over: App.tsx mounts it behind
 * `import.meta.env.DEV`, so a production bundle contains neither this module
 * nor the html2canvas call, and the service behind `/__dev-editor` is a
 * loopback process reached only through Vite's proxy (automation/src/dev-editor.js
 * — its header is the security design). It renders for Admins only: the service
 * checks the same session token, so this gate is a courtesy, not the guard.
 *
 * It deliberately borrows nothing from FeedbackWidget: that one is an
 * END-USER problem report channel with a review queue; this one is a
 * developer tool that acts immediately. Mixing them would blur exactly the
 * trust boundary SECURITY.md draws.
 */

const API = '/__dev-editor/api';

interface Ev {
  t: number;
  type: string;
  [k: string]: unknown;
}

interface JobSummary {
  id: string;
  status: string;
  prompt: string;
  pageUrl: string | null;
  element: { component: string | null; source: string | null } | null;
  startedAt: number;
  endedAt: number | null;
  commit: string | null;
  files: string[];
  gates: Array<{ name: string; ok: boolean; ms: number }>;
  reverted: string | null;
  error: string | null;
}

interface Status {
  ok: boolean;
  model: string;
  claude: string | null;
  restartBackend: boolean;
  repo: { branch: string; dirty: number; head: string };
  running: JobSummary | null;
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${getToken() ?? ''}`, 'Content-Type': 'application/json' };
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...headers(), ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
  return body as T;
}

/** Page capture without the panel itself — same budget rule as the feedback widget. */
async function capturePage(): Promise<string | undefined> {
  try {
    const height = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    const scale = Math.min(1, 1400 / window.innerWidth, Math.sqrt(16_000_000 / (window.innerWidth * height)));
    const canvas = await html2canvas(document.body, {
      scale,
      logging: false,
      useCORS: true,
      ignoreElements: (el) => el instanceof HTMLElement && el.dataset.devEditor !== undefined,
    });
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------------ */
/* element picker                                                            */
/* ------------------------------------------------------------------------ */

function ElementPicker({ onPick, onCancel }: { onPick: (el: PickedElement) => void; onCancel: () => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [label, setLabel] = useState('');
  const hovered = useRef<Element | null>(null);

  useEffect(() => {
    const isOurs = (el: Element | null) => !!el?.closest('[data-dev-editor]');
    const onMove = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || isOurs(el)) return;
      hovered.current = el;
      setRect(el.getBoundingClientRect());
      const info = describeElement(el);
      setLabel(`${info.components[0]?.name ?? info.tag}${info.source ? ` · ${info.source}` : ''}`);
    };
    // Capture phase + preventDefault so the click never reaches the page: a
    // pick must not also open the modal or follow the link it landed on.
    const onClick = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || isOurs(el)) return;
      e.preventDefault();
      e.stopPropagation();
      onPick(describeElement(el));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onPick, onCancel]);

  return (
    <div data-dev-editor className="pointer-events-none fixed inset-0 z-[95]">
      {rect && (
        <div
          className="absolute rounded-sm ring-2 ring-fuchsia-500 ring-offset-0 bg-fuchsia-500/10 transition-[top,left,width,height] duration-75"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
        />
      )}
      <div className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-fuchsia-600 px-4 py-1.5 font-mono text-xs text-white shadow-elevated">
        {label || 'Click the element you mean · Esc to cancel'}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* stream rendering                                                          */
/* ------------------------------------------------------------------------ */

function EventLine({ ev }: { ev: Ev }) {
  const s = (k: string) => (typeof ev[k] === 'string' ? (ev[k] as string) : '');
  switch (ev.type) {
    case 'start':
      return <p className="text-xs text-surface-500">On <b>{s('branch')}</b> @ {s('head')}{typeof ev.dirty === 'number' && ev.dirty > 0 ? ` · ${ev.dirty} uncommitted` : ''}</p>;
    case 'snapshot':
      return <p className="text-xs text-surface-500">Snapshotted your uncommitted work as {s('sha')}</p>;
    case 'agent':
      return ev.state === 'started'
        ? <p className="text-xs text-surface-500">Agent started ({s('model')})</p>
        : <p className="text-xs text-surface-500">Agent {s('state')}{typeof ev.turns === 'number' ? ` · ${ev.turns} turns` : ''}{typeof ev.ms === 'number' ? ` · ${Math.round((ev.ms as number) / 1000)}s` : ''}</p>;
    case 'text':
      return <p className="whitespace-pre-wrap text-sm">{s('text')}</p>;
    case 'tool':
      return <p className="truncate font-mono text-xs text-brand-700 dark:text-brand-300">▸ {s('name')} {s('brief')}</p>;
    case 'stderr':
      return <pre className="max-h-32 overflow-auto rounded bg-red-50 p-2 text-[11px] text-red-700 dark:bg-red-500/10 dark:text-red-300">{s('text')}</pre>;
    case 'changes': {
      const files = (ev.files as string[]) ?? [];
      return files.length
        ? <div className="text-xs"><span className="text-surface-500">Changed:</span>{files.map((f) => <div key={f} className="truncate font-mono">{f}</div>)}</div>
        : <p className="text-xs text-surface-500">No files changed.</p>;
    }
    case 'gate': {
      const state = s('state');
      const tone = state === 'passed' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
        : state === 'failed' ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'
        : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300';
      return (
        <div className="text-xs">
          <span className={`rounded-md px-2 py-0.5 font-medium ${tone}`}>{s('name')}: {state}{typeof ev.ms === 'number' ? ` (${Math.round((ev.ms as number) / 1000)}s)` : ''}</span>
          {state === 'failed' && s('tail') && <pre className="mt-1 max-h-40 overflow-auto rounded bg-surface-100 p-2 text-[11px] dark:bg-surface-800">{s('tail')}</pre>}
        </div>
      );
    }
    case 'backend':
      return <p className="text-xs text-surface-500">Dev server: {s('state')}{s('detail') ? ` — ${s('detail')}` : ''}{typeof ev.ms === 'number' ? ` (${Math.round((ev.ms as number) / 1000)}s)` : ''}</p>;
    case 'commit':
      return <p className="text-xs">Committed <b className="font-mono">{s('sha')}</b></p>;
    case 'done':
      return <p className="text-sm font-semibold">{s('status') === 'done' ? 'Done.' : `Finished: ${s('status')}`}{s('error') ? ` — ${s('error')}` : ''}</p>;
    default:
      return null;
  }
}

/* ------------------------------------------------------------------------ */
/* the panel                                                                 */
/* ------------------------------------------------------------------------ */

export default function DevEditor() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  // Closes us (and hides our launcher) the moment another floating widget
  // opens, and vice versa — see floatingWidgets.ts.
  const othersOpen = useFloatingWidgetCoordination('dev-editor', open, setOpen);
  const [tab, setTab] = useState<'compose' | 'history'>('compose');
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [attachShot, setAttachShot] = useState(true);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<PickedElement | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const logRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [st, js] = await Promise.all([call<Status>('/status'), call<{ jobs: JobSummary[] }>('/jobs')]);
      setStatus(st);
      setJobs(js.jobs);
      setStatusError(null);
      return st;
    } catch (e) {
      setStatusError((e as Error).message);
      return null;
    }
  }, []);

  const stream = useCallback(async (id: string) => {
    setBusy(true);
    setEvents([]);
    try {
      const res = await fetch(`${API}/jobs/${id}/stream`, { headers: headers() });
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const data = frame.split('\n').find((l) => l.startsWith('data:'));
          if (!data) continue;
          try {
            const ev = JSON.parse(data.slice(5)) as Ev;
            setEvents((list) => [...list, ev]);
          } catch {
            /* keep-alive or malformed frame */
          }
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      void refresh();
    }
  }, [refresh]);

  // A ref, not a dependency, on purpose: `reattach` is called from a
  // setInterval closure that lives for 5s at a time, and closing over the
  // `busy` STATE would freeze it at whatever `busy` was when that particular
  // interval tick was scheduled — reading `busy` again would silently start
  // a second, overlapping stream the moment a job began after that snapshot.
  // The ref is always current, so `reattach` itself can be a stable function.
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  /**
   * Re-attach to a job that is still running, so the collapsed wand's spinner
   * (and the accumulated log, once reopened) survive HIDING the panel —
   * closing it must not look or behave like losing track of the job.
   */
  const reattach = useCallback(async () => {
    const st = await refresh();
    if (st?.running && !busyRef.current) {
      setJobId(st.running.id);
      void stream(st.running.id);
    }
  }, [refresh, stream]);

  // Runs on MOUNT (not just when the panel opens): a job started before this
  // page load — or from another tab — must still show as running on the
  // collapsed icon, and its log must already be building when the panel is
  // opened, not start empty. Also polls every 5s while idle, so a job kicked
  // off elsewhere while this tab sits minimized is picked up without a
  // reload; the poll is a no-op once streaming (stream()'s own SSE keeps
  // status current, and its `finally` refreshes once the job ends).
  // Only for a signed-in Admin: the panel renders nothing for anyone else, and
  // polling anonymously (login page, expired session) just floods the console
  // with 401s every 5 seconds.
  const isAdmin = user?.role === 'Admin';
  useEffect(() => {
    if (!isAdmin) return;
    void reattach();
    const poll = setInterval(() => {
      if (!busyRef.current) void reattach();
    }, 5000);
    return () => clearInterval(poll);
  }, [reattach, isAdmin]);

  // Also re-check the instant the panel is opened by hand — covers the
  // window between page load and the first poll tick.
  useEffect(() => {
    if (open) void reattach();
  }, [open, reattach]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [events]);

  const onPick = useCallback((el: PickedElement) => {
    setPicked(el);
    setPicking(false);
    setOpen(true);
  }, []);
  const onCancelPick = useCallback(() => setPicking(false), []);

  if (user?.role !== 'Admin') return null;

  async function run() {
    if (!prompt.trim() || busy) return;
    setError(null);
    setBusy(true);
    try {
      // Hide the panel while capturing so the screenshot is the page, not us.
      const screenshot = attachShot ? await capturePage() : undefined;
      const { id } = await call<{ id: string }>('/jobs', {
        method: 'POST',
        body: JSON.stringify({
          prompt: prompt.trim(),
          screenshot,
          context: {
            url: window.location.pathname + window.location.search,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            element: picked,
          },
        }),
      });
      setJobId(id);
      setPrompt('');
      setPicked(null);
      setTab('compose');
      await stream(id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function cancel() {
    if (!jobId) return;
    try {
      await call(`/jobs/${jobId}/cancel`, { method: 'POST' });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function rollback(id: string) {
    if (!window.confirm('Revert this job\'s commit? (a new revert commit is created; nothing is lost)')) return;
    setError(null);
    try {
      await call(`/jobs/${id}/rollback`, { method: 'POST' });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const running = busy || !!status?.running;

  return (
    <div data-dev-editor data-no-translate>
      {picking && <ElementPicker onPick={onPick} onCancel={onCancelPick} />}

      {/* BOTTOM-RIGHT, not bottom-left: left-side placement floated over
          whatever the main content happened to be at that scroll position
          (nothing pinned it to a landmark) and needed a sidebar-width dodge
          (`lg:left-[16rem]`) that broke every time the sidebar's own width
          or design changed — twice, already. The app already has an
          established corner for floating utility widgets: FeedbackWidget
          and AiAssistant both live bottom-right. In production that's the
          whole corner (2 buttons, stacked vertically on `bottom-*` when both
          are present — see FeedbackWidget.tsx). In dev, this + MistralChat
          join the SAME corner, and with four buttons a vertical stack got
          tall, so the row runs HORIZONTALLY instead: all four share
          `bottom-6`, spaced by `right-*` at 4.5rem steps (button width +
          gap) — AiAssistant right-6, FeedbackWidget right-24 (or right-6
          when the assistant is absent, taking its slot), this one at
          right-[10.5rem], MistralChat at right-[15rem]. z-[71] here, one
          above MistralChat's z-[70], so an open Dev Editor panel paints over
          Mistral's launcher rather than the reverse (DOM order alone would
          do the opposite: Mistral mounts after this component in App.tsx).
          Panels don't need this spacing — only one is ever open at a time
          (see useFloatingWidgetCoordination), so every panel collapses to
          the same bottom-6 right-6 corner FeedbackWidget/AiAssistant's
          panels already use, rather than opening where its own button was. */}
      {!open && !picking && !othersOpen && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={running ? 'Dev Editor is working — click to view progress' : 'Dev Editor — describe a change on this page'}
          // h-14 w-14, matching FeedbackWidget/AiAssistant — all four floating
          // buttons in this stack are now the same size (was h-12, the odd
          // one out at two different sizes in the same corner).
          className="fixed bottom-6 right-[10.5rem] z-[71] grid h-14 w-14 place-items-center rounded-full bg-fuchsia-600 text-white shadow-elevated transition hover:bg-fuchsia-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-500/50"
        >
          {/* A ping ring, not just the spin icon: closing the panel while a
              job runs must read as "still going, minimized", not as "idle" —
              a spinning icon alone is easy to mistake for a loading spinner. */}
          {running && <span className="absolute inset-0 -z-10 animate-ping rounded-full bg-fuchsia-500/60" aria-hidden />}
          {running ? <Loader2 size={24} className="animate-spin" /> : <Wand2 size={24} />}
        </button>
      )}

      {open && !picking && (
        <div className="fixed bottom-6 right-6 z-[71] flex max-h-[min(40rem,calc(100vh-3rem))] w-[94vw] max-w-md flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white text-surface-900 shadow-elevated dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100">
          <div className="flex items-center gap-2 border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
            <Wand2 size={16} className="text-fuchsia-600" />
            <span className="text-sm font-semibold">Dev Editor</span>
            <span className="rounded-md bg-fuchsia-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-fuchsia-700 dark:bg-fuchsia-500/10 dark:text-fuchsia-300">dev</span>
            {status && <span className="truncate font-mono text-[11px] text-surface-500">{status.repo.branch} @ {status.repo.head}{status.repo.dirty ? ` · ${status.repo.dirty} dirty` : ''}</span>}
            <div className="ml-auto flex items-center gap-1">
              <button type="button" onClick={() => setTab(tab === 'history' ? 'compose' : 'history')} title="History" className={`rounded-lg p-1.5 hover:bg-surface-100 dark:hover:bg-surface-800 ${tab === 'history' ? 'text-fuchsia-600' : 'text-surface-500'}`}>
                <History size={16} />
              </button>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1.5 text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800">
                <X size={16} />
              </button>
            </div>
          </div>

          {statusError && (
            <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
              Service unreachable: {statusError}. Start it with <code>./scripts/start-dev-editor.sh</code>.
            </p>
          )}
          {status && !status.claude && (
            <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
              The Claude CLI was not found on the server's PATH — jobs will fail to start.
            </p>
          )}

          {tab === 'history' ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
              {jobs.length === 0 && <p className="px-1 py-6 text-center text-xs text-surface-500">No jobs yet.</p>}
              {jobs.map((j) => (
                <div key={j.id} className="mb-2 rounded-xl border border-surface-200 p-3 dark:border-surface-800">
                  <div className="flex items-start justify-between gap-2">
                    <p className="line-clamp-2 text-sm">{j.prompt}</p>
                    <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${j.status === 'done' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : j.status === 'running' ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'}`}>{j.status}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-surface-500">
                    {new Date(j.startedAt).toLocaleString()}{j.pageUrl ? ` · ${j.pageUrl}` : ''}{j.element?.component ? ` · ${j.element.component}` : ''}
                    {j.commit ? <> · <span className="font-mono">{j.commit}</span> ({j.files.length} files)</> : ' · no commit'}
                    {j.reverted && <> · reverted in <span className="font-mono">{j.reverted}</span></>}
                  </p>
                  {j.gates.length > 0 && (
                    <p className="mt-1 text-[11px]">{j.gates.map((g) => <span key={g.name} className={`mr-1 rounded px-1 ${g.ok ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'}`}>{g.name}</span>)}</p>
                  )}
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => { setJobId(j.id); setTab('compose'); void stream(j.id); }} className="rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">View log</button>
                    {j.commit && !j.reverted && (
                      <button type="button" onClick={() => rollback(j.id)} disabled={running} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:border-red-500/30 dark:hover:bg-red-500/10">
                        <RotateCcw size={12} /> Roll back
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="space-y-2 border-b border-surface-200 p-3 dark:border-surface-800">
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void run(); }}
                  rows={3}
                  disabled={running}
                  placeholder="Describe the change you want on this page… (Ctrl+Enter to run)"
                  className="field text-sm"
                />
                {picked && (
                  <div className="flex items-start gap-2 rounded-lg bg-fuchsia-50 px-2.5 py-1.5 text-xs text-fuchsia-800 dark:bg-fuchsia-500/10 dark:text-fuchsia-200">
                    <MousePointerClick size={14} className="mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{picked.components[0]?.name ?? picked.tag}{picked.text ? ` — “${picked.text.slice(0, 60)}”` : ''}</div>
                      {picked.source && <div className="truncate font-mono text-[11px] opacity-80">{picked.source}</div>}
                    </div>
                    <button type="button" onClick={() => setPicked(null)} aria-label="Clear element" className="shrink-0 opacity-70 hover:opacity-100"><X size={14} /></button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => { setOpen(false); setPicking(true); }} disabled={running} className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-2.5 py-1.5 text-xs font-medium hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800">
                    <MousePointerClick size={14} /> {picked ? 'Pick another' : 'Pick element'}
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-surface-600 dark:text-surface-300">
                    <input type="checkbox" checked={attachShot} onChange={(e) => setAttachShot(e.target.checked)} className="rounded" />
                    <Camera size={14} /> screenshot
                  </label>
                  <div className="ml-auto flex items-center gap-2">
                    {busy && jobId && (
                      <button type="button" onClick={cancel} className="inline-flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1.5 text-xs font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                        <Square size={12} /> Stop
                      </button>
                    )}
                    <button type="button" onClick={run} disabled={running || !prompt.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-fuchsia-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-fuchsia-700 disabled:opacity-50">
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />} {busy ? 'Working…' : 'Run'}
                    </button>
                  </div>
                </div>
                {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
              </div>

              <div ref={logRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
                {events.length === 0 && !busy && (
                  <p className="py-6 text-center text-xs text-surface-500">
                    Progress appears here. Each run is one git commit; the History tab can roll it back.
                  </p>
                )}
                {events.map((ev, i) => <EventLine key={i} ev={ev} />)}
                {busy && events.length > 0 && <Loader2 size={14} className="animate-spin text-surface-400" />}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
