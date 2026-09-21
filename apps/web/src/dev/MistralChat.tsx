import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Loader2, Send, Trash2, X, FileCode2 } from 'lucide-react';
import { getToken } from '../api';
import { useAuth } from '../auth';
import { useFloatingWidgetCoordination } from '../floatingWidgets';

/**
 * DEV ONLY — the developer's Mistral Q&A panel ("what is this page for?", "what
 * does this module do?", or anything else about the codebase).
 *
 * Mounted from App.tsx behind `import.meta.env.DEV`, so production builds carry
 * none of it. The model call and the grounding (page source, NAVIGATION.md,
 * CLAUDE.md) happen in the loopback Dev Editor service
 * (automation/src/dev-mistral.js), reached through Vite's `/__dev-editor`
 * proxy with this session's token — this component only sends the question,
 * the conversation, and the URL you are on.
 */

const API = '/__dev-editor/api/mistral';

/** Mistral's palette: the logo's five bands, top to bottom, plus its orange and cream. */
const BANDS = ['#FFD800', '#FFAF00', '#FF8205', '#FA500F', '#E10500'];
const ORANGE = '#FA520F';
const CREAM = '#FFFAEB';

interface Msg { role: 'user' | 'assistant'; content: string; meta?: string; error?: boolean }

interface Grounding { route: string | null; redirectedTo: string | null; page: string | null; tab: string | null; tabFile: string | null }

const SUGGESTIONS = [
  'Quel est le rôle de cette page ?',
  'À quoi sert ce module ?',
  'Quels fichiers implémentent cette page ?',
  "Explique le flux de données de cette page, du bouton jusqu'à la base.",
];

/** A pixel "M" in Mistral's banded colours. */
function MistralMark({ size = 22 }: { size?: number }) {
  // 7 columns × 5 rows; 1 = filled square.
  const rows = ['1100011', '1110111', '1111111', '1101011', '1100011'];
  return (
    <svg width={size} height={(size * 5) / 7} viewBox="0 0 7 5" aria-hidden="true" shapeRendering="crispEdges">
      {rows.map((row, y) =>
        [...row].map((c, x) => (c === '1' ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={BANDS[y]} /> : null)),
      )}
    </svg>
  );
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${getToken() ?? ''}`, 'Content-Type': 'application/json' };
}

/** Small markdown subset: ``` fences, `code`, **bold**, # headings; the rest keeps its newlines. */
function Rendered({ text }: { text: string }) {
  const blocks = text.split(/```[a-zA-Z0-9]*\n?/);
  return (
    <>
      {blocks.map((block, i) =>
        i % 2 === 1 ? (
          <pre key={i} className="my-2 overflow-x-auto rounded-lg bg-black p-2.5 font-mono text-[12px] leading-relaxed text-[#FFFAEB]">{block.replace(/\n$/, '')}</pre>
        ) : (
          <span key={i}>
            {block.split('\n').map((line, j, all) => {
              const heading = line.match(/^#{1,4}\s+(.*)$/);
              const content = heading ? heading[1] : line;
              const parts = content.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, k) =>
                p.startsWith('**') && p.endsWith('**') ? <strong key={k}>{p.slice(2, -2)}</strong>
                : p.startsWith('`') && p.endsWith('`') ? <code key={k} className="rounded bg-black/[0.06] px-1 font-mono text-[0.85em]">{p.slice(1, -1)}</code>
                : <span key={k}>{p}</span>,
              );
              return (
                <span key={j} className={heading ? 'font-semibold' : undefined}>
                  {parts}
                  {j < all.length - 1 && '\n'}
                </span>
              );
            })}
          </span>
        ),
      )}
    </>
  );
}

function groundingLabel(g: Grounding | undefined, model: string | undefined): string | undefined {
  if (!g) return model;
  const file = (p: string | null) => (p ? p.split('/').pop() : null);
  const bits = [
    g.page ? `Basé sur ${file(g.page)}` : g.route ? `Route ${g.route} (aucun composant trouvé)` : 'Aucune route correspondante',
    g.tab ? `onglet ${g.tab}${g.tabFile ? ` → ${file(g.tabFile)}` : ''}` : null,
    model,
  ];
  return bits.filter(Boolean).join(' · ');
}

export default function MistralChat() {
  const { user } = useAuth();
  const location = useLocation();
  const [status, setStatus] = useState<'unknown' | 'ready' | 'no-key' | 'hidden'>('unknown');
  const [model, setModel] = useState('');
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const isAdmin = user?.role === 'Admin';

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    fetch(`${API}/status`, { headers: authHeaders() })
      .then(async (r) => {
        if (cancelled) return;
        // 401/403 = not the developer (or the service is down): show nothing at all.
        if (!r.ok) return setStatus('hidden');
        const body = (await r.json()) as { configured: boolean; model: string };
        setModel(body.model);
        setStatus(body.configured ? 'ready' : 'no-key');
      })
      .catch(() => { if (!cancelled) setStatus('hidden'); });
    return () => { cancelled = true; };
  }, [isAdmin]);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [msgs, busy]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  // Closes us (and hides our launcher) the moment another floating widget
  // opens, and vice versa — see floatingWidgets.ts.
  const othersOpen = useFloatingWidgetCoordination('mistral', open, setOpen);

  if (!isAdmin || status === 'unknown' || status === 'hidden') return null;

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const history = [...msgs.filter((m) => !m.error), { role: 'user' as const, content: q }];
    setMsgs((m) => [...m, { role: 'user', content: q }]);
    setDraft('');
    setBusy(true);
    try {
      const r = await fetch(`${API}/chat`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
          page: { path: location.pathname, search: location.search },
        }),
      });
      const body = (await r.json().catch(() => ({}))) as { answer?: string; model?: string; grounding?: Grounding; error?: string };
      if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
      setMsgs((m) => [...m, { role: 'assistant', content: body.answer || '(réponse vide)', meta: groundingLabel(body.grounding, body.model) }]);
    } catch (err) {
      setMsgs((m) => [...m, { role: 'assistant', content: (err as Error).message, error: true }]);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(draft);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send(draft);
    }
  }

  return (
    <div data-dev-editor data-no-translate>
      {!open && !othersOpen && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Mistral — assistant développeur (dev uniquement)"
          aria-label="Ouvrir Mistral"
          // BOTTOM-RIGHT, in the same floating-widget corner DevEditor.tsx
          // joins (see its own comment for the full reasoning) — all four
          // buttons in dev share `bottom-6` and run in a horizontal row;
          // this is the last (leftmost) slot, right-[15rem], one
          // button-width-plus-gap past DevEditor's right-[10.5rem].
          // h-14 w-14, matching FeedbackWidget/AiAssistant/DevEditor — all
          // four floating buttons in this stack are the same size.
          className="fixed bottom-6 right-[15rem] z-[70] grid h-14 w-14 place-items-center rounded-full bg-black shadow-elevated ring-2 ring-[#FA520F]/60 transition hover:ring-[#FA520F] focus-visible:outline-none focus-visible:ring-4"
        >
          <MistralMark size={24} />
        </button>
      )}

      {open && (
        <section
          aria-label="Mistral"
          // Only one floating panel is ever open at a time (see
          // useFloatingWidgetCoordination), so this collapses to the same
          // bottom-6 right-6 corner every other widget's panel uses, rather
          // than opening where this button was in the row.
          className="fixed bottom-6 right-6 z-[70] flex h-[min(40rem,calc(100vh-3rem))] w-[94vw] max-w-md flex-col overflow-hidden rounded-2xl border border-black/10 shadow-elevated"
          style={{ background: CREAM }}
        >
          <header className="flex items-center gap-2.5 bg-black px-4 py-3 text-white">
            <MistralMark size={26} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-tight">Mistral</p>
              <p className="truncate font-mono text-[11px] text-white/60">{model || '…'} · dev</p>
            </div>
            <button
              type="button"
              onClick={() => setMsgs([])}
              disabled={!msgs.length || busy}
              title="Effacer la conversation"
              aria-label="Effacer la conversation"
              className="grid h-8 w-8 place-items-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-30"
            >
              <Trash2 size={16} />
            </button>
            <button type="button" onClick={() => setOpen(false)} aria-label="Fermer" className="grid h-8 w-8 place-items-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white">
              <X size={18} />
            </button>
          </header>
          {/* The logo's bands as a strip — Mistral's signature gradient. */}
          <div className="flex h-1" aria-hidden="true">
            {BANDS.map((c) => <span key={c} className="flex-1" style={{ background: c }} />)}
          </div>

          <div className="flex items-center gap-1.5 border-b border-black/10 px-4 py-2 font-mono text-[11px] text-black/60">
            <FileCode2 size={13} className="shrink-0" />
            <span className="truncate" title={location.pathname + location.search}>{location.pathname}{location.search}</span>
          </div>

          <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto p-4 text-sm text-black">
            {status === 'no-key' && (
              <p className="rounded-lg border border-[#E10500]/30 bg-[#E10500]/10 px-3 py-2 text-[#9a0300]">
                MISTRAL_API_KEY n'est pas défini (env ou .env du dépôt) — le service ne peut pas appeler Mistral.
              </p>
            )}
            {!msgs.length && status === 'ready' && (
              <div className="space-y-3">
                <p className="text-black/70">
                  Posez une question sur la page où vous êtes, son module, ou le code. Mistral reçoit le fichier de la page,
                  l'onglet actif, NAVIGATION.md et les passages utiles de CLAUDE.md.
                </p>
                <div className="flex flex-col items-start gap-1.5">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void send(s)}
                      className="rounded-full border border-black/15 bg-white px-3 py-1.5 text-left text-[13px] text-black transition hover:border-[#FA520F] hover:text-[#c23b00]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex flex-col items-start'}>
                <div
                  className={
                    'max-w-[90%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 leading-relaxed ' +
                    (m.role === 'user'
                      ? 'text-white'
                      : m.error
                        ? 'border border-[#E10500]/30 bg-[#E10500]/10 text-[#9a0300]'
                        : 'border border-black/10 bg-white')
                  }
                  style={m.role === 'user' ? { background: ORANGE } : undefined}
                >
                  {m.role === 'assistant' && !m.error ? <Rendered text={m.content} /> : m.content}
                </div>
                {m.meta && <p className="mt-1 px-1 font-mono text-[10.5px] text-black/45">{m.meta}</p>}
              </div>
            ))}
            {busy && (
              <div className="flex items-center gap-2 text-black/60">
                <Loader2 size={14} className="animate-spin" style={{ color: ORANGE }} /> Mistral réfléchit…
              </div>
            )}
          </div>

          <form onSubmit={onSubmit} className="flex items-end gap-2 border-t border-black/10 bg-white p-3">
            <textarea
              ref={input}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              rows={2}
              maxLength={8000}
              placeholder="Votre question… (Entrée pour envoyer, Maj+Entrée pour une nouvelle ligne)"
              aria-label="Question pour Mistral"
              disabled={status !== 'ready'}
              className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-black/15 bg-white px-3 py-2 text-sm text-black outline-none placeholder:text-black/40 focus:border-[#FA520F] focus:ring-2 focus:ring-[#FA520F]/25 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={busy || !draft.trim() || status !== 'ready'}
              aria-label="Envoyer"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white transition hover:brightness-110 disabled:opacity-40"
              style={{ background: ORANGE }}
            >
              {busy ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
