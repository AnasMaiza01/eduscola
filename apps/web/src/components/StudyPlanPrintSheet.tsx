import { Fragment, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import type { Module, Program } from '../api';
import { useBranding } from '../branding';
import { useI18n } from '../i18n';
import { modalHost } from './ui/Modal';
import { semesterLabel } from '../utils/studyYear';
import { moduleRegimeLabel } from '../utils/moduleRegime';

/** One semester of the plan, already grouped by unit (UE) the way the Academics page shows it. */
export interface StudyPlanSemester {
  studyYear: number;
  semester: number;
  units: Array<{ unit: string; modules: Module[] }>;
}

const hoursOf = (m: Module) => (m.heuresCours ?? 0) + (m.heuresTd ?? 0) + (m.heuresTp ?? 0);
const sum = (mods: Module[], pick: (m: Module) => number) => mods.reduce((n, m) => n + pick(m), 0);
/** An hour cell: blank rather than "0" for a module that has no hours of that kind. */
const h = (n: number | null | undefined) => (n ? n : '');

/**
 * The whole study plan of one filière as a printable document (feedback #683: "print a document
 * that has the whole plan d'étude"). It is the plan the Academics page shows for the header year —
 * every semester, its units and modules with régime, coefficient, ECTS and CM/TD/TP hours — on the
 * school's letterhead. Printing hides the app and keeps the sheet only (`.print-overlay` /
 * `.print-sheet` in index.css, shared with the transcript); "Save as PDF" in the print dialog
 * gives the file.
 */
export function StudyPlanPrintSheet({
  program,
  semesters,
  yearName,
  onClose,
}: {
  program: Program;
  semesters: StudyPlanSemester[];
  /** The header academic year the plan was read for, if one is selected. */
  yearName: string | null;
  onClose: () => void;
}) {
  const { t, lang, formatDate } = useI18n();
  const { branding } = useBranding();
  const issued = formatDate(new Date().toISOString(), { day: 'numeric', month: 'long', year: 'numeric' });
  const all = semesters.flatMap((s) => s.units.flatMap((u) => u.modules));

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const th = 'border border-surface-300 px-2 py-1.5 font-semibold';
  const td = 'border border-surface-300 px-2 py-1';
  const num = `${td} text-center tabular-nums`;

  return createPortal(
    <div
      className="print-overlay fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="print-sheet flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white text-surface-900 shadow-xl print:block print:max-h-none print:overflow-visible">
        <div className="flex items-center justify-between gap-3 border-b border-surface-200 px-6 py-3 print:hidden">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold">{t('Study plan')}</h2>
            <p className="truncate text-xs text-surface-500" translate="no">{program.name}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700"
              onClick={() => window.print()}
            >
              <Printer size={15} className="mr-1.5" /> {t('Print')}
            </button>
            <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-400 hover:bg-surface-100" onClick={onClose} aria-label={t('Close')}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-6 py-5 print:overflow-visible print:p-0">
          <header className="flex items-center justify-between gap-6 border-b-2 border-surface-800 pb-4">
            <div className="flex items-center gap-4">
              {branding?.logoUrl && <img src={branding.logoUrl} alt="" className="h-14 w-auto object-contain" />}
              <p className="text-lg font-bold uppercase tracking-wide" translate="no">{branding?.name ?? ''}</p>
            </div>
            <p className="text-right text-xs text-surface-500">{t('Issued on {date}', { date: issued })}</p>
          </header>

          <h1 className="mt-6 text-center text-2xl font-bold uppercase tracking-widest">{t('Study plan')}</h1>
          <p className="mt-2 text-center text-lg font-semibold" translate="no">{program.name}</p>
          <dl className="mx-auto mt-3 flex flex-wrap justify-center gap-x-6 gap-y-1 text-sm">
            {program.level && (
              <div className="flex gap-1.5">
                <dt className="text-surface-500">{t('Level')}</dt>
                <dd className="font-medium" translate="no">{program.level}</dd>
              </div>
            )}
            <div className="flex gap-1.5">
              <dt className="text-surface-500">{t('Duration')}</dt>
              <dd className="font-medium">{t('{years} yr', { years: program.durationYears })}</dd>
            </div>
            {yearName && (
              <div className="flex gap-1.5">
                <dt className="text-surface-500">{t('Academic year')}</dt>
                <dd className="font-medium" translate="no">{yearName}</dd>
              </div>
            )}
          </dl>

          {semesters.map(({ studyYear, semester, units }) => {
            const mods = units.flatMap((u) => u.modules);
            return (
              <section key={`${studyYear}-${semester}`} className="mt-6 break-inside-avoid-page">
                <h3 className="mb-2 text-base font-bold">{semesterLabel(studyYear, semester, lang)}</h3>
                <table className="w-full border-collapse text-xs">
                  <thead className="bg-surface-100">
                    <tr>
                      <th className={`${th} text-left`}>{t('Unit (UE)')}</th>
                      <th className={`${th} text-left`}>{t('Code')}</th>
                      <th className={`${th} text-left`}>{t('Module')}</th>
                      <th className={`${th} text-left`}>{t('Regime')}</th>
                      <th className={th}>{t('Coef.')}</th>
                      <th className={th}>{t('ECTS')}</th>
                      <th className={th}>{t('CM')}</th>
                      <th className={th}>{t('TD')}</th>
                      <th className={th}>{t('TP')}</th>
                      <th className={th}>{t('Total')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {units.map(({ unit, modules }) => (
                      <Fragment key={unit}>
                        {modules.map((m, i) => (
                          <tr key={m.id} className="break-inside-avoid">
                            {i === 0 && (
                              <td rowSpan={modules.length} className={`${td} align-middle font-semibold`}>
                                {unit === '' ? <span className="text-surface-500">{t('Uncategorized')}</span> : <span translate="no">{unit}</span>}
                              </td>
                            )}
                            <td className={`${td} font-mono`} translate="no">{m.code}</td>
                            <td className={td} translate="no">{m.name}</td>
                            <td className={td}>{moduleRegimeLabel(m.regime) ?? ''}</td>
                            <td className={num}>{m.coefficient ?? ''}</td>
                            <td className={num}>{m.credits ?? ''}</td>
                            <td className={num}>{h(m.heuresCours)}</td>
                            <td className={num}>{h(m.heuresTd)}</td>
                            <td className={num}>{h(m.heuresTp)}</td>
                            <td className={num}>{h(hoursOf(m))}</td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                    <tr className="bg-surface-50 font-semibold">
                      <td colSpan={5} className={`${td} text-right`}>{t('Semester total')}</td>
                      <td className={num}>{sum(mods, (m) => m.credits ?? 0)}</td>
                      <td className={num}>{sum(mods, (m) => m.heuresCours ?? 0)}</td>
                      <td className={num}>{sum(mods, (m) => m.heuresTd ?? 0)}</td>
                      <td className={num}>{sum(mods, (m) => m.heuresTp ?? 0)}</td>
                      <td className={num}>{sum(mods, hoursOf)}</td>
                    </tr>
                  </tbody>
                </table>
              </section>
            );
          })}

          <section className="mt-6 break-inside-avoid border-t-2 border-surface-800 pt-3 text-sm">
            <dl className="flex flex-wrap justify-end gap-x-6 gap-y-1">
              {([
                [t('Modules'), all.length],
                [t('ECTS'), sum(all, (m) => m.credits ?? 0)],
                [t('Total hours'), `${sum(all, hoursOf)} h`],
              ] as const).map(([label, value]) => (
                <div key={label} className="flex gap-1.5">
                  <dt className="text-surface-500">{label}</dt>
                  <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}
