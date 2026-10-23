import { Link } from 'react-router-dom';
import { GraduationCap, Users, Clock, ArrowRight } from 'lucide-react';
import { Program } from '../api';
import { useI18n } from '../i18n';

/** A single program, shown as a card on the public /programs listing + homepage. */
export function ProgramCard({ program }: { program: Program }) {
  const { t, plural } = useI18n();
  return (
    <Link
      to={`/programs/${program.code}`}
      className="group flex flex-col rounded-2xl border border-surface-200 bg-white p-6 transition hover:border-brand-300 hover:shadow-lg dark:border-surface-800 dark:bg-surface-900 dark:hover:border-brand-700"
    >
      <div className="mb-4 flex items-center justify-between">
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
          <GraduationCap size={22} />
        </div>
        <span className="rounded-full bg-surface-100 px-2.5 py-1 font-mono text-xs uppercase tracking-wide text-surface-500 dark:bg-surface-800">{program.code}</span>
      </div>
      <h3 className="text-lg font-semibold tracking-tight">{program.name}</h3>
      {program.description && <p className="mt-2 line-clamp-3 flex-1 text-sm text-surface-500">{program.description}</p>}
      <div className="mt-4 flex items-center gap-4 text-xs text-surface-500">
        <span className="inline-flex items-center gap-1"><Clock size={13} /> {t('{years} yr', { years: program.durationYears })}</span>
        <span className="inline-flex items-center gap-1"><Users size={13} /> {plural(program.studentCount, { one: '{count} student', other: '{count} students' })}</span>
      </div>
      <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600 group-hover:gap-2 dark:text-brand-300">
        {t('Learn more')} <ArrowRight size={15} className="transition-all" />
      </span>
    </Link>
  );
}
