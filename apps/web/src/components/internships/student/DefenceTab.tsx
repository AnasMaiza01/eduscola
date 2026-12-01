import { CalendarDays, CheckCircle2, Clock, GraduationCap, MapPin, Quote, Star, Users } from 'lucide-react';
import type { Stage } from '../../../api';
import { useI18n } from '../../../i18n';
import { Avatar, Card } from './parts';

/**
 * « Soutenance & notes » — the defence as the office scheduled it (date, room, jury) and, once
 * entered, the final grade with the jury's comment. A completed internship opens on a banner.
 * Nothing here is computed: every figure is what the office entered.
 */
export function DefenceTab({ stage }: { stage: Stage }) {
  const { t, formatDate } = useI18n();
  const date = stage.defenceDate;
  const when = date ? `${formatDate(date.slice(0, 10))}${date.length > 10 ? ` · ${date.slice(11, 16)}` : ''}` : null;
  const done = stage.status === 'completed' && stage.finalGrade != null;

  return (
    <div className="flex flex-col gap-6">
      {done ? (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-gradient-to-r from-emerald-800 to-emerald-700 p-5 text-white shadow-sm">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-300 text-emerald-950"><GraduationCap size={24} aria-hidden /></span>
            <div>
              <p className="text-lg font-semibold">{when ? t('stage::Defence passed on {date}', { date: formatDate(date!.slice(0, 10)) }) : t('stage::Internship completed')}</p>
              <p className="text-sm text-emerald-100">{t('stage::Your internship is validated by the school.')}</p>
            </div>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-1.5 text-sm font-semibold ring-1 ring-inset ring-white/20">
            <CheckCircle2 size={16} aria-hidden /> {t('stage::Internship completed')}
          </span>
        </section>
      ) : (
        <p className="flex items-center gap-2 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900 dark:bg-brand-500/10 dark:text-brand-100">
          <Clock size={16} aria-hidden />
          {when ? t('stage::Your defence is scheduled on {date}.', { date: when }) : t('stage::Your defence is not scheduled yet: the internship office sets the date, the room and the jury.')}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col gap-4">
          <section className="rounded-xl bg-brand-800 p-6 text-white shadow-sm">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">{t('stage::Result')}</p>
            <div className="mt-4 flex items-end justify-between gap-4">
              <p className="text-lg font-semibold leading-snug">{t('stage::Final grade')}</p>
              {stage.finalGrade != null ? (
                <p className="text-right"><span className="text-5xl font-bold tabular-nums">{stage.finalGrade.toFixed(2)}</span><span className="text-lg text-white/75"> / 20</span></p>
              ) : <p className="text-right text-sm text-white/80">{t('stage::Entered after the defence')}</p>}
            </div>
            <p className="mt-5 flex items-center gap-2 border-t border-white/15 pt-4 text-sm text-white/85">
              <Star size={15} aria-hidden /> {t('stage::Grade entered by the internship office.')}
            </p>
          </section>

          {stage.gradeComment && (
            <section className="rounded-xl bg-brand-50 p-5 dark:bg-brand-500/10">
              <h3 className="flex items-center gap-2 font-semibold text-brand-800 dark:text-brand-200"><Quote size={18} aria-hidden /> {t('stage::The jury’s comment')}</h3>
              <p className="mt-3 whitespace-pre-line text-sm italic leading-relaxed text-surface-700 dark:text-surface-200">« {stage.gradeComment} »</p>
            </section>
          )}
        </div>

        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"><Users size={20} aria-hidden /></span>
              <div>
                <h2 className="text-lg font-semibold">{t('stage::Defence jury')}</h2>
                <p className="text-sm text-surface-500">{stage.typeLabel}</p>
              </div>
            </div>
            {stage.defenceRoom && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-800 dark:bg-brand-500/10 dark:text-brand-200"><MapPin size={15} aria-hidden /> {stage.defenceRoom}</span>
            )}
          </div>

          <p className="mt-4 flex items-center gap-2 rounded-lg bg-surface-50 px-4 py-3 text-sm dark:bg-surface-800/50">
            <CalendarDays size={16} className="text-brand-600" aria-hidden />
            {t('stage::Date:')} <b>{when ?? t('stage::Not scheduled yet')}</b>
          </p>

          {stage.juryNames.length === 0 ? (
            <p className="mt-4 text-sm text-surface-500">{t('stage::The jury has not been named yet.')}</p>
          ) : (
            <ul className="mt-4 flex flex-col gap-2">
              {stage.juryNames.map((name, i) => {
                const supervisor = stage.juryTeacherIds[i] != null && stage.juryTeacherIds[i] === stage.academicTeacherId;
                return (
                  <li key={`${name}-${i}`} className="flex items-center gap-3 rounded-lg bg-surface-50 px-3 py-2.5 dark:bg-surface-800/50">
                    <Avatar name={name} />
                    <span className="min-w-0 flex-1 font-semibold">{name}</span>
                    {supervisor && <span className="rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-semibold text-brand-800 dark:bg-brand-500/20 dark:text-brand-200">{t('stage::Academic supervisor')}</span>}
                  </li>
                );
              })}
            </ul>
          )}

          {stage.companySupervisor && (
            <div className="mt-4 flex items-center gap-3 border-t border-surface-200 pt-4 dark:border-surface-800">
              <Avatar name={stage.companySupervisor.name} className="bg-surface-500" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{stage.companySupervisor.name}</span>
                <span className="block text-sm text-surface-500">{[stage.companySupervisor.jobTitle, stage.company].filter(Boolean).join(' • ')}</span>
              </span>
              <span className="rounded-full bg-surface-100 px-2.5 py-0.5 text-xs font-semibold text-surface-700 dark:bg-surface-800 dark:text-surface-200">{t('stage::Company supervisor')}</span>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
