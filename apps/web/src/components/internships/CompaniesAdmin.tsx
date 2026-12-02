import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, GitMerge, Search, Split, Trash2 } from 'lucide-react';
import {
  apiDeleteStageCompany,
  apiDetachStageCompany,
  apiGetStageCompany,
  apiListStageCompanies,
  apiMergeStageCompany,
  apiUpdateStageCompany,
  type Stage,
  type StageCompany,
  type StageCompanyDetail,
  type StageCompanyInput,
} from '../../api';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { EntityPicker } from '../EntityPicker';
import { Badge } from '../ui/Badge';
import { ConfirmModal, Modal } from '../ui/Modal';
import { LoadingState } from '../ui/States';
import { STATUS_TONE, explainStageError, statusText } from './labels';

/**
 * The companies directory (feedback #718). Nobody types it: each company a student names in an
 * internship the school has received is recorded once — the same name, or another spelling the
 * AI recognised — and completed by what later students say (its city, its supervisors). The
 * office reads it here, completes a record, and corrects the two possible mistakes: two records
 * of one company (merge) and an internship filed under the wrong company (set apart).
 */
export function CompaniesAdmin({ onOpen }: { onOpen: (s: Stage) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [companies, setCompanies] = useState<StageCompany[] | null>(null);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(() => {
    apiListStageCompanies().then(setCompanies).catch((e) => { setCompanies([]); toast(explainStageError((e as Error).message), 'error'); });
  }, [toast]);
  useEffect(load, [load]);

  const shown = useMemo(() => {
    const plain = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const q = plain(search.trim());
    if (!companies || !q) return companies ?? [];
    return companies.filter((c) => [c.name, c.city ?? '', c.sector ?? '', ...c.otherNames].some((v) => plain(v).includes(q)));
  }, [companies, search]);

  if (!companies) return <LoadingState />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-surface-600 dark:text-surface-300">
          {t('stage::Companies are added by themselves from the internships students send. A company written differently is recognised and completed, not added twice.')}
        </p>
        <label className="relative">
          <span className="sr-only">{t('stage::Search a company')}</span>
          <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('stage::Search a company')}
            className="w-64 rounded-lg border border-surface-300 bg-white py-2 pl-9 pr-3 text-sm dark:border-surface-700 dark:bg-surface-900" />
        </label>
      </div>

      {shown.length === 0 ? (
        <p className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-surface-300 p-6 text-center text-sm text-surface-500 dark:border-surface-700">
          <Building2 size={22} aria-hidden className="text-surface-400" />
          {companies.length === 0 ? t('stage::No company yet. The first one appears when a student sends an internship request.') : t('stage::No company matches this search.')}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-surface-200 dark:border-surface-800">
          <table className="w-full text-sm">
            <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500 dark:bg-surface-800/60">
              <tr>
                <th className="px-3 py-2">{t('stage::Company')}</th>
                <th className="px-3 py-2">{t('stage::City')}</th>
                <th className="px-3 py-2">{t('stage::Sector')}</th>
                <th className="px-3 py-2 text-right">{t('stage::Internships')}</th>
                <th className="px-3 py-2 text-right">{t('stage::Supervisors')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id} onClick={() => setOpenId(c.id)} className="cursor-pointer border-t border-surface-200 hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800/50">
                  <td className="px-3 py-2">
                    <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(c.id); }} className="text-left font-semibold hover:underline" translate="no">{c.name}</button>
                    {!c.reviewed && <Badge tone="warning" className="ml-2">{t('stage::To check')}</Badge>}
                    {c.otherNames.length > 0 && (
                      <span className="block truncate text-xs text-surface-500">{t('stage::Also written: {names}', { names: c.otherNames.join(', ') })}</span>
                    )}
                  </td>
                  <td className="px-3 py-2" translate="no">{c.city ?? '—'}</td>
                  <td className="px-3 py-2" translate="no">{c.sector ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.stageCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.contactCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {openId && (
        <CompanyModal key={openId} id={openId} others={companies.filter((c) => c.id !== openId)} onOpenStage={onOpen}
          onClose={() => setOpenId(null)} onChanged={load} onMoved={(id) => { setOpenId(id); load(); }} />
      )}
    </div>
  );
}

const FIELDS = ['name', 'city', 'sector', 'website', 'phone', 'email', 'address', 'notes'] as const;
type Field = (typeof FIELDS)[number];

function CompanyModal({ id, others, onClose, onChanged, onMoved, onOpenStage }: {
  id: string;
  others: StageCompany[];
  onClose: () => void;
  /** The list behind must be read again. */
  onChanged: () => void;
  /** The record shown is gone (merged, deleted): show this one instead, or close. */
  onMoved: (id: string | null) => void;
  onOpenStage: (s: Stage) => void;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [company, setCompany] = useState<StageCompanyDetail | null>(null);
  const [form, setForm] = useState<Record<Field, string>>({ name: '', city: '', sector: '', website: '', phone: '', email: '', address: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mergeInto, setMergeInto] = useState('');
  const [confirm, setConfirm] = useState<'merge' | 'delete' | null>(null);

  const load = useCallback(() => {
    apiGetStageCompany(id).then((c) => {
      setCompany(c);
      setForm({ name: c.name, city: c.city ?? '', sector: c.sector ?? '', website: c.website ?? '', phone: c.phone ?? '', email: c.email ?? '', address: c.address ?? '', notes: c.notes ?? '' });
    }).catch((e) => { toast(explainStageError((e as Error).message), 'error'); onClose(); });
  }, [id, toast, onClose]);
  useEffect(load, [load]);

  async function run(work: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(explainStageError((e as Error).message));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const input: StageCompanyInput = { ...form };
    void run(async () => {
      await apiUpdateStageCompany(id, input);
      toast(t('stage::Company saved.'), 'success');
      onChanged();
      load();
    });
  };

  const input = 'mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';
  const target = others.find((c) => c.id === mergeInto);

  return (
    <>
      <Modal onClose={onClose} size="xl" title={company ? <span translate="no">{company.name}</span> : t('stage::Company')} onSubmit={save}
        footer={(
          <>
            <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Close')}</button>
            <button type="submit" disabled={busy || !company} className="btn-primary">{t('Save')}</button>
          </>
        )}>
        {!company ? <LoadingState /> : (
          <div className="flex flex-col gap-6">
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
            {!company.reviewed && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                {t('stage::This record comes from students’ requests only. Saving it marks it as checked.')}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">{t('stage::Name')}<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={200} className={input} /></label>
              <label className="text-sm font-medium">{t('stage::City')}<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} maxLength={120} className={input} /></label>
              <label className="text-sm font-medium">{t('stage::Sector')}<input value={form.sector} onChange={(e) => setForm({ ...form, sector: e.target.value })} maxLength={120} className={input} /></label>
              <label className="text-sm font-medium">{t('stage::Website')}<input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} maxLength={200} className={input} /></label>
              <label className="text-sm font-medium">{t('stage::Phone')}<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={40} inputMode="tel" className={input} /></label>
              <label className="text-sm font-medium">{t('stage::E-mail')}<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={200} className={input} /></label>
              <label className="text-sm font-medium sm:col-span-2">{t('stage::Address')}<input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} maxLength={300} className={input} /></label>
              <label className="text-sm font-medium sm:col-span-2">{t('stage::Notes')}<textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={2000} rows={2} className={input} /></label>
            </div>
            {company.otherNames.length > 0 && (
              <p className="-mt-3 text-xs text-surface-500">{t('stage::Also written: {names}', { names: company.otherNames.join(', ') })}</p>
            )}

            <section>
              <h3 className="mb-2 text-sm font-bold">{t('stage::Supervisors named by students')}</h3>
              {company.contacts.length === 0 ? <p className="text-sm text-surface-500">{t('stage::None yet.')}</p> : (
                <ul className="divide-y divide-surface-200 rounded-xl border border-surface-200 text-sm dark:divide-surface-800 dark:border-surface-800">
                  {company.contacts.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2" translate="no">
                      <span><span className="font-semibold">{c.name}</span>{c.jobTitle && <span className="text-surface-500"> · {c.jobTitle}</span>}</span>
                      <span className="text-surface-600 dark:text-surface-300">{c.email}{c.phone && ` · ${c.phone}`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-bold">{t('stage::Internships at this company')}</h3>
              {company.stages.length === 0 ? <p className="text-sm text-surface-500">{t('stage::No internship.')}</p> : (
                <div className="overflow-x-auto rounded-xl border border-surface-200 dark:border-surface-800">
                  <table className="w-full text-sm">
                    <tbody>
                      {company.stages.map((s) => {
                        const otherSpelling = s.company.trim().toLowerCase() !== company.name.trim().toLowerCase();
                        return (
                          <tr key={s.id} className="border-t border-surface-200 first:border-t-0 dark:border-surface-800">
                            <td className="px-3 py-2">
                              <button type="button" onClick={() => onOpenStage(s)} className="text-left font-semibold hover:underline" translate="no">{s.studentName ?? `#${s.studentId}`}</button>
                              <span className="block text-xs text-surface-500">{s.typeLabel ?? '—'} · {formatDate(s.startDate)} → {formatDate(s.endDate)}</span>
                            </td>
                            <td className="px-3 py-2">
                              {otherSpelling && <span className="block text-xs text-surface-500">{t('stage::Written: {name}', { name: s.company })}</span>}
                              {s.companyMatch === 'ai' && <Badge tone="accent">{t('stage::Recognised by the AI')}</Badge>}
                              {s.companyMatch === 'office' && <Badge tone="neutral">{t('stage::Filed by the office')}</Badge>}
                            </td>
                            <td className="px-3 py-2"><Badge tone={STATUS_TONE[s.status]}>{statusText(t, s.status)}</Badge></td>
                            <td className="whitespace-nowrap px-3 py-2 text-right">
                              {otherSpelling && (
                                <button type="button" disabled={busy} title={t('stage::Not the same company: give this internship a company of its own name.')}
                                  onClick={() => void run(async () => {
                                    const made = await apiDetachStageCompany(id, s.id);
                                    toast(t('stage::{name} is now a company of its own.', { name: made.name }), 'success');
                                    onChanged();
                                    load();
                                  })}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-surface-300 px-2.5 py-1 text-xs font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                                  <Split size={13} aria-hidden /> {t('stage::Set apart')}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="rounded-xl border border-surface-200 p-3 dark:border-surface-800">
              <h3 className="text-sm font-bold">{t('stage::Same company as another record?')}</h3>
              <p className="mb-2 text-xs text-surface-500">{t('stage::Merging moves this record’s internships, supervisors and spellings into the other one, then removes it.')}</p>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[240px] flex-1">
                  <EntityPicker label={t('stage::Merge into')} hideLabel value={mergeInto} onChange={setMergeInto}
                    options={others.map((c) => ({ id: c.id, label: c.name, hint: c.city }))} placeholder={t('stage::Search a company')} />
                </div>
                <button type="button" disabled={!target || busy} onClick={() => setConfirm('merge')}
                  className="inline-flex items-center gap-2 rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800">
                  <GitMerge size={15} aria-hidden /> {t('stage::Merge')}
                </button>
                {company.stageCount === 0 && (
                  <button type="button" disabled={busy} onClick={() => setConfirm('delete')}
                    className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10">
                    <Trash2 size={15} aria-hidden /> {t('Delete')}
                  </button>
                )}
              </div>
            </section>
          </div>
        )}
      </Modal>

      {confirm === 'merge' && company && target && (
        <ConfirmModal title={t('stage::Merge {from} into {into}?', { from: company.name, into: target.name })}
          description={t('stage::{from} will no longer exist as a separate company. This cannot be undone in one click.', { from: company.name })}
          confirmLabel={t('stage::Merge')} busy={busy} onClose={() => setConfirm(null)}
          onConfirm={() => void run(async () => {
            await apiMergeStageCompany(id, target.id);
            toast(t('stage::Companies merged.'), 'success');
            onMoved(target.id);
          })} />
      )}
      {confirm === 'delete' && company && (
        <ConfirmModal destructive title={t('stage::Delete {name}', { name: company.name })} description={t('stage::No internship names this company.')}
          confirmLabel={t('Delete')} busy={busy} onClose={() => setConfirm(null)}
          onConfirm={() => void run(async () => {
            await apiDeleteStageCompany(id);
            onMoved(null);
          })} />
      )}
    </>
  );
}
