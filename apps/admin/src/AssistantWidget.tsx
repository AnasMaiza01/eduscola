import { FormEvent, useEffect, useRef, useState } from 'react';
import { Bot, Send, X, Sparkles } from 'lucide-react';
import { ApiError, askAssistant } from './api';

/**
 * Floating platform-operations assistant (bottom-right, on every backoffice
 * page). Read-only Q&A over PLATFORM metadata — tenants, stats, health, audit —
 * never tenant business data. Submit-only chat; history is in-memory per session.
 */
interface Turn {
  role: 'you' | 'assistant';
  text: string;
}

const SUGGESTIONS = [
  'Which tenants are suspended?',
  'How many users per subscription tier?',
  'Summarize the most recent admin actions.',
];

export function AssistantWidget() {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, busy]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setInput('');
    setTurns((t) => [...t, { role: 'you', text: q }]);
    setBusy(true);
    try {
      const { answer } = await askAssistant(q);
      setTurns((t) => [...t, { role: 'assistant', text: answer }]);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'The assistant is unavailable right now.';
      setTurns((t) => [...t, { role: 'assistant', text: msg }]);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(input);
  }

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          title="Ask the platform assistant"
          className="fixed bottom-6 right-6 z-40 grid h-14 w-14 place-items-center rounded-full bg-brand-600 text-white shadow-elevated transition hover:bg-brand-700"
        >
          <Bot size={24} />
        </button>
      )}

      {open && (
        <div className="fixed bottom-6 right-6 z-40 flex max-h-[36rem] w-[92vw] max-w-md flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated">
          <div className="flex items-center justify-between border-b border-surface-200 bg-brand-600 px-4 py-3 text-white">
            <div className="flex items-center gap-2 font-semibold">
              <Sparkles size={18} /> Platform assistant
            </div>
            <button onClick={() => setOpen(false)} className="text-white/80 hover:text-white">
              <X size={18} />
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-4">
            {turns.length === 0 && (
              <div className="text-sm text-surface-500">
                <p className="mb-3">
                  Ask about platform metadata — tenants, subscriptions, users, health, and recent admin activity. It is
                  read-only and cannot see any tenant&rsquo;s business data.
                </p>
                <div className="space-y-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      onClick={() => ask(s)}
                      className="block w-full rounded-lg border border-surface-200 px-3 py-2 text-left text-sm text-surface-700 transition hover:bg-surface-50"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className={t.role === 'you' ? 'text-right' : 'text-left'}>
                <div
                  className={
                    'inline-block max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ' +
                    (t.role === 'you' ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-800')
                  }
                >
                  {t.text}
                </div>
              </div>
            ))}
            {busy && <div className="text-left text-sm text-surface-400">Thinking…</div>}
          </div>

          <form onSubmit={onSubmit} className="flex gap-2 border-t border-surface-200 p-3">
            <input
              className="field"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about the platform…"
              autoFocus
            />
            <button type="submit" className="btn-primary" disabled={busy || !input.trim()}>
              <Send size={16} />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
