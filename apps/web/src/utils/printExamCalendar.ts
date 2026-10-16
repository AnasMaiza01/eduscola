import type { Exam } from '../api';

/**
 * Printable exam calendar (feedback #508): the school posts the exam period like it
 * posts the timetable. One A4-landscape page per week, one column per day, each exam
 * a card with its time, subject, class, room and invigilators. Opens in its own window
 * and prints, like the timetable's printout — the platform's own UI never reaches paper.
 */

const DAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const local = (d: string) => new Date(`${d}T00:00:00`);
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const short = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
const long = (d: string) => local(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const hhmm = (t: string) => t.slice(0, 5);
/** Monday of the week holding `d` (weeks run Monday–Sunday). */
const monday = (d: Date) => { const m = new Date(d); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };

export interface ExamCalendarOptions {
  exams: Exam[];
  /** Class name when the calendar is for one class; omitted = every class (each card names its class). */
  className?: string | null;
  /** Free-text filter summary such as "S1 · Session de rattrapage". */
  scope?: string | null;
  logoUrl?: string | null;
}

/** Returns an error message when it could not open the print window, otherwise null. */
export function printExamCalendar({ exams, className, scope, logoUrl }: ExamCalendarOptions): string | null {
  const rows = [...exams].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  if (rows.length === 0) return null;

  const first = local(rows[0].date);
  const last = local(rows[rows.length - 1].date);
  const logo = logoUrl && /^(data:image\/|https?:\/\/|\/)/i.test(logoUrl) ? logoUrl : null;
  const allClasses = !className;

  const byDate = new Map<string, Exam[]>();
  for (const e of rows) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);

  const card = (e: Exam) => {
    const cancelled = e.status === 'cancelled';
    const room = e.roomName ?? e.room;
    const who = (e.invigilatorNames ?? []).join(', ');
    return `<div class="exam${cancelled ? ' cancelled' : ''}">
      <div class="time">${esc(hhmm(e.startTime))}–${esc(hhmm(e.endTime))}${cancelled ? ' <span class="tag">Annulé</span>' : ''}${e.session === 'retake' ? ' <span class="tag">Rattrapage</span>' : ''}</div>
      <div class="title">${esc(e.courseName ?? e.name)}</div>
      ${e.courseName && e.name && e.name !== e.courseName ? `<div class="meta">${esc(e.name)}</div>` : ''}
      ${allClasses && e.className ? `<div class="meta">${esc(e.className)}</div>` : ''}
      ${room ? `<div class="meta">Salle ${esc(room)}</div>` : ''}
      ${who ? `<div class="meta">Surveillants : ${esc(who)}</div>` : ''}
    </div>`;
  };

  // One page per Monday–Sunday week that holds at least one exam; Sunday only when used.
  const weeks: string[] = [];
  for (let m = monday(first); m <= last; m.setDate(m.getDate() + 7)) {
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(m); d.setDate(d.getDate() + i); return d; });
    const hasAny = days.some((d) => byDate.has(ymd(d)));
    if (!hasAny) continue;
    const shown = days.filter((d, i) => i < 6 || byDate.has(ymd(d)));
    weeks.push(`<section class="week">
      <div class="grid" style="grid-template-columns:repeat(${shown.length},1fr)">
        ${shown.map((d) => `<div class="head">${DAY_NAMES[(d.getDay() + 6) % 7]}<small>${short(d)}</small></div>`).join('')}
        ${shown.map((d) => `<div class="day">${(byDate.get(ymd(d)) ?? []).map(card).join('')}</div>`).join('')}
      </div>
      <p class="weeklabel">Semaine du ${short(days[0])} au ${short(days[6])}</p>
    </section>`);
  }

  const title = `Calendrier des examens — ${className ?? 'Toutes les classes'}`;
  const period = `Du ${long(rows[0].date)} au ${long(rows[rows.length - 1].date)}${scope ? ` · ${scope}` : ''}`;
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;color:#0f172a}
    .doc-head{display:flex;align-items:center;gap:12px;margin:0 0 6px}.doc-logo{max-height:48px;max-width:150px;object-fit:contain}
    .doc-title{font-size:15px;font-weight:700;margin:0 0 1px}.doc-period{font-size:11.5px;color:#334155;margin:0}
    .week{page-break-after:always;break-after:page}.week:last-of-type{page-break-after:auto;break-after:auto}
    .grid{display:grid;border:1px solid #94a3b8;border-radius:6px;overflow:hidden}
    .head{background:#e5e7eb;color:#111827;font-weight:700;font-size:12px;text-align:center;padding:6px 2px;border-left:1px solid #cbd5e1}
    .head:first-child{border-left:0}.head small{display:block;font-weight:400;color:#475569}
    .day{min-height:120mm;border-left:1px solid #cbd5e1;border-top:1px solid #cbd5e1;padding:4px;display:flex;flex-direction:column;gap:4px}
    .exam{border:1px solid #b45309;border-left-width:4px;border-radius:4px;background:#fef3c7;padding:4px 6px;font-size:10px;line-height:1.3}
    .exam .time{font-weight:700;color:#334155}.exam .title{font-weight:700;font-size:11px}.exam .meta{color:#334155}
    .exam.cancelled{background:#f1f5f9;border-color:#94a3b8;color:#64748b;text-decoration:line-through}
    .tag{font-size:8px;text-transform:uppercase;border:1px solid #b45309;border-radius:3px;padding:0 3px;color:#92400e;text-decoration:none;display:inline-block}
    .weeklabel{margin:4px 0 0;font-size:10px;color:#475569;text-align:right}
    @page{size:A4 landscape;margin:9mm}
  </style></head><body>
    <div class="doc-head">
      ${logo ? `<img class="doc-logo" src="${esc(logo)}" alt="">` : ''}
      <div><p class="doc-title">${esc(title)}</p><p class="doc-period">${esc(period)}</p></div>
    </div>
    ${weeks.join('')}
  </body></html>`;

  const w = window.open('', '_blank', 'width=1100,height=750');
  if (!w) return "Le navigateur a bloqué la fenêtre d'impression. Autorisez les pop-ups pour ce site puis réessayez.";
  w.document.write(html);
  w.document.close();
  w.focus();
  // Print once the logo has loaded (or after 2.5 s): printing a half-loaded image drops it.
  const imgs = Array.from(w.document.images);
  const loaded = Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : new Promise<void>((done) => { img.onload = () => done(); img.onerror = () => done(); }))));
  void Promise.race([loaded, new Promise((done) => setTimeout(done, 2500))]).then(() => setTimeout(() => w.print(), 200));
  return null;
}
