import { useEffect, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStagesAccess } from '../components/internships/stages-access';
import { StagesPermissionsAdmin } from '../components/internships/StagesPermissionsAdmin';
import {
  Loader2,
  Plus,
  Pencil,
  Trash2,
  X,
  Building2,
  Briefcase,
  ClipboardList,
  GraduationCap,
  Megaphone,
  Hourglass,
  ThumbsUp,
  ThumbsDown,
  Send,
} from 'lucide-react';
import {
  apiInternshipDashboard,
  apiListCompanies,
  apiCreateCompany,
  apiUpdateCompany,
  apiDeleteCompany,
  apiListOffers,
  apiCreateOffer,
  apiUpdateOffer,
  apiDeleteOffer,
  apiListApplications,
  apiUpdateApplicationStatus,
  OFFER_STATUSES,
  Company,
  CompanyInput,
  Offer,
  OfferInput,
  OfferStatus,
  Application,
  ApplicationStatus,
  InternshipDashboard,
  InternshipStatus,
} from '../api';
import { StaffManager } from '../components/internships/StaffManager';
import { TypesAdmin } from '../components/internships/TypesAdmin';
import { ValidationsDesk } from '../components/internships/ValidationsDesk';
import { ColorStat, EmptyState, Initials, SpaceTabs, StagesFrame, TONE, type Tone } from '../components/internships/stages-ui';
import { CompanySupervisorProfile, PfeSettingsAdmin, SupervisionDesk } from '../components/internships/PfeAdmin';
import { STATUS_LABEL as LIFECYCLE_LABEL, LIFECYCLE } from '../components/internships/labels';
import { useToast } from '../toast';
import { Overlay } from '../components/ui/Modal';
import { Pager, usePaged } from '../components/ui/Pager';
import { SpaceMenu, spacePath, type SpaceScreenProps } from '../components/internships/spaces';
import { msg, useI18n, type TranslationKey } from '../i18n';

/** Admin tables: a tinted header row and a hover tint on each line. */
const TABLE_HEAD = 'border-b border-surface-200 bg-surface-50 text-left text-xs font-semibold uppercase tracking-wide text-surface-500 dark:border-surface-800 dark:bg-surface-800/50 dark:text-surface-400';
const ROW = 'transition hover:bg-brand-500/5';

/** The school's set-up, three screens shown as ONE menu entry (« Settings ») with tabs inside. */
const CONFIG_SECTIONS: Array<{ id: string; label: TranslationKey }> = [
  { id: 'settings', label: msg('Internship configuration') },
  { id: 'types', label: msg('Internship types') },
  { id: 'permissions', label: msg('Permissions') },
];
const IS_CONFIG = (id: string) => CONFIG_SECTIONS.some((c) => c.id === id);

/**
 * The administration's space (« Validations »): its own screens, one per entry
 * of the menu the server granted (validations queue, files, supervision &
 * quotas, offers, dashboard, and — with stages.config.manage — the school's
 * configuration). To keep the menu short, the three configuration screens share
 * one entry and switch with tabs; each keeps its own address. The guards below
 * repeat the server's filter for the screens that need a specific permission;
 * the API enforces both.
 */
export function StagesPage({ section, item, menu }: SpaceScreenProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { has } = useStagesAccess();
  const isAdmin = has('stages.config.manage');
  const validates = has(['stages.documents.validate', 'stages.encadrement.validate', 'stages.pv.validate']);
  const quotasOpen = menu.some((e) => e.id === 'supervision');
  const configTabs = CONFIG_SECTIONS.filter((c) => menu.some((e) => e.id === c.id));
  const configEntry = configTabs[0]?.id;
  const shortMenu = menu.filter((e) => !IS_CONFIG(e.id) || e.id === configEntry);
  return (
    <StagesFrame>
      <SpaceMenu space="validations" menu={shortMenu} current={IS_CONFIG(section) && configEntry ? configEntry : section}
        labels={configEntry ? { [configEntry]: msg('Settings') } : undefined} />
      {IS_CONFIG(section) && configTabs.length > 1 && (
        <SpaceTabs label={t('Settings')} value={section} onChange={(id) => navigate(spacePath('validations', id))}
          tabs={configTabs.map((c) => ({ key: c.id, label: t(c.label) }))} />
      )}
      {section === 'queue' && validates && <ValidationsDesk onEditQuotas={quotasOpen ? () => navigate(spacePath('validations', 'supervision')) : undefined} />}
      {section === 'files' && <StaffManager />}
      {section === 'supervision' && (item
        ? <CompanySupervisorProfile refId={item} canCreate={has('stages.encadrement.validate')} onBack={() => navigate(spacePath('validations', 'supervision'))} />
        : <SupervisionDesk isAdmin={has('stages.encadrement.validate')} />)}
      {section === 'offers' && <OffersTab />}
      {section === 'dashboard' && <DashboardTab />}
      {section === 'types' && isAdmin && <TypesAdmin />}
      {section === 'settings' && isAdmin && <PfeSettingsAdmin />}
      {section === 'permissions' && isAdmin && <StagesPermissionsAdmin />}
    </StagesFrame>
  );
}

/* =================== 3. Offres & Candidatures =================== */

function OffersTab() {
  const { t } = useI18n();
  const [section, setSection] = useState<'companies' | 'offers' | 'applications'>('offers');
  // The counts on the tabs are a convenience: without them the tab still works.
  const [figures, setFigures] = useState<InternshipDashboard | null>(null);
  useEffect(() => { apiInternshipDashboard().then(setFigures).catch(() => undefined); }, [section]);
  const tabs: Array<{ key: typeof section; label: string; icon: typeof Megaphone; tone: Tone; count?: number }> = [
    { key: 'offers', label: t('Offers'), icon: Megaphone, tone: 'brand', count: figures?.offers.total },
    { key: 'companies', label: t('Companies'), icon: Building2, tone: 'sky', count: figures?.companies },
    { key: 'applications', label: t('Applications'), icon: ClipboardList, tone: 'amber', count: figures ? figures.applications.submitted + figures.applications.underReview : undefined },
  ];
  return (
    <div className="space-y-5">
      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map((tb) => {
          const active = section === tb.key;
          return (
            <button key={tb.key} type="button" role="tab" aria-selected={active} onClick={() => setSection(tb.key)}
              className={'inline-flex min-h-[44px] items-center gap-2.5 rounded-xl border px-4 text-[14.5px] transition ' + (active
                ? 'border-brand-600 bg-brand-600 font-semibold text-white shadow-sm dark:border-brand-500 dark:bg-brand-500'
                : 'border-surface-200 bg-white font-medium text-surface-700 hover:border-brand-300 hover:bg-brand-500/5 dark:border-surface-800 dark:bg-surface-900 dark:text-surface-300')}>
              <tb.icon size={17} aria-hidden />
              {tb.label}
              {tb.count !== undefined && (
                <span className={'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ' + (active ? 'bg-white/20 text-white' : TONE[tb.tone].chip)}>{tb.count}</span>
              )}
            </button>
          );
        })}
      </div>
      {section === 'companies' && <CompaniesSection />}
      {section === 'offers' && <OffersSection />}
      {section === 'applications' && <ApplicationsSection />}
    </div>
  );
}

function CompaniesSection() {
  const { t } = useI18n();
  const toast = useToast();
  const [companies, setCompanies] = useState<Company[]>([]);
  const companiesPaged = usePaged(companies);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ company: Company | null } | null>(null);

  async function reload() {
    setLoading(true);
    try { setCompanies(await apiListCompanies()); } catch (e) { toast((e as Error).message, 'error'); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(c: Company) {
    if (!window.confirm(t('Delete “{name}”? Existing offers/internships keep their historical link.', { name: c.name }))) return;
    try { await apiDeleteCompany(c.id); await reload(); } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <div className="card p-0 overflow-hidden">
      <div className="flex items-center justify-between border-b border-surface-200 p-4 dark:border-surface-800">
        <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-surface-800 dark:text-surface-200">
          <span aria-hidden className={`grid h-8 w-8 place-items-center rounded-lg ${TONE.sky.chip}`}><Building2 size={16} /></span>{t('Companies')}
        </h3>
        <button className="btn-primary" onClick={() => setEditing({ company: null })}><Plus size={16} className="mr-1.5" /> {t('New company')}</button>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : companies.length === 0 ? (
        <EmptyState icon={<Building2 size={24} />}>{t('No companies yet.')}</EmptyState>
      ) : (<>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className={TABLE_HEAD}>
                <th className="px-4 py-2">{t('Name')}</th>
                <th className="px-4 py-2">{t('Contact')}</th>
                <th className="px-4 py-2">{t('Sector')}</th>
                <th className="px-4 py-2 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {companiesPaged.rows.map((c) => (
                <tr key={c.id} className={ROW}>
                  <td className="px-4 py-3 font-medium">
                    <span className="flex items-center gap-3"><Initials name={c.name} size={34} />
                      <span>{c.name}{c.address && <span className="block text-xs font-normal text-surface-500">{c.address}</span>}</span>
                    </span>
                  </td>
                  <td className="px-4 py-2 text-surface-500">{c.contactPerson ?? '—'}{c.email && <span className="block text-xs">{c.email}</span>}</td>
                  <td className="px-4 py-2">{c.sector ? <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE.violet.chip}`}>{c.sector}</span> : <span className="text-surface-400">—</span>}</td>
                  <td className="px-4 py-2">
                    <div className="flex justify-end gap-1">
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing({ company: c })}><Pencil size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => remove(c)}><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager paged={companiesPaged} />
      </>)}
      {editing && (
        <CompanyModal company={editing.company} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
      )}
    </div>
  );
}

function CompanyModal({ company, onClose, onSaved }: { company: Company | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [form, setForm] = useState<CompanyInput>({
    name: company?.name ?? '', address: company?.address ?? '', phone: company?.phone ?? '',
    email: company?.email ?? '', website: company?.website ?? '', contactPerson: company?.contactPerson ?? '', sector: company?.sector ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof CompanyInput>(k: K, v: CompanyInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.name.trim()) throw new Error(t('Name is required'));
      if (company) await apiUpdateCompany(company.id, form);
      else await apiCreateCompany(form);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{company ? t('Edit company') : t('New company')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
            <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Address')}</label>
            <input className="field" value={form.address ?? ''} onChange={(e) => set('address', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Phone')}</label>
            <input className="field" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
            <input className="field" type="email" value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Website')}</label>
            <input className="field" value={form.website ?? ''} onChange={(e) => set('website', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Sector')}</label>
            <input className="field" value={form.sector ?? ''} onChange={(e) => set('sector', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Contact person')}</label>
            <input className="field" value={form.contactPerson ?? ''} onChange={(e) => set('contactPerson', e.target.value)} />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} {t('Save')}</button>
        </div>
      </form>
    </Overlay>
  );
}

const OFFER_STATUS_LABEL: Record<OfferStatus, TranslationKey> = { draft: msg('Draft'), published: msg('offer::Published'), closed: msg('offer::Closed') };
const OFFER_STATUS_CLS: Record<OfferStatus, string> = {
  draft: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  published: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  closed: 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400',
};

function OffersSection() {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [offers, setOffers] = useState<Offer[]>([]);
  // Offers, companies and applications grow with the school: each list is paged, 20 a page (feedback #507).
  const offersPaged = usePaged(offers);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ offer: Offer | null } | null>(null);
  const [creatingCompanyFirst, setCreatingCompanyFirst] = useState(false);

  async function reload() {
    setLoading(true);
    try {
      const [o, c] = await Promise.all([apiListOffers(), apiListCompanies()]);
      setOffers(o);
      setCompanies(c);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(o: Offer) {
    if (!window.confirm(t('Delete “{name}”?', { name: o.title }))) return;
    try { await apiDeleteOffer(o.id); await reload(); } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <div className="card p-0 overflow-hidden">
      <div className="flex items-center justify-between border-b border-surface-200 p-4 dark:border-surface-800">
        <div>
          <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-surface-800 dark:text-surface-200">
            <span aria-hidden className={`grid h-8 w-8 place-items-center rounded-lg ${TONE.brand.chip}`}><Megaphone size={16} /></span>{t('Internship offers')}
          </h3>
          {companies.length === 0 && !loading && (
            <p className="mt-0.5 text-xs text-surface-400">{t('An offer belongs to a company, so creating your first offer will ask for one.')}</p>
          )}
        </div>
        <button className="btn-primary" onClick={() => (companies.length === 0 ? setCreatingCompanyFirst(true) : setEditing({ offer: null }))}>
          <Plus size={16} className="mr-1.5" /> {t('New offer')}
        </button>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : offers.length === 0 ? (
        <EmptyState icon={<Megaphone size={24} />}>{t('No offers yet.')}</EmptyState>
      ) : (<>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className={TABLE_HEAD}>
                <th className="px-4 py-2">{t('Title')}</th>
                <th className="px-4 py-2">{t('Company')}</th>
                <th className="px-4 py-2">{t('Positions')}</th>
                <th className="px-4 py-2">{t('Applications')}</th>
                <th className="px-4 py-2">{t('Status')}</th>
                <th className="px-4 py-2 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {offersPaged.rows.map((o) => (
                <tr key={o.id} className={ROW}>
                  <td className="px-4 py-3 font-medium">{o.title}{o.deadline && <span className="block text-xs font-normal text-surface-500">{t('Deadline {date}', { date: formatDate(o.deadline) })}</span>}</td>
                  <td className="px-4 py-2 text-surface-600 dark:text-surface-300">
                    {o.companyName ? <span className="flex items-center gap-2.5"><Initials name={o.companyName} size={30} />{o.companyName}</span> : '—'}
                  </td>
                  <td className="px-4 py-2"><span className={`inline-grid h-7 min-w-[28px] place-items-center rounded-lg px-2 text-xs font-semibold tabular-nums ${TONE.sky.chip}`}>{o.positions}</span></td>
                  <td className="px-4 py-2"><span className={`inline-grid h-7 min-w-[28px] place-items-center rounded-lg px-2 text-xs font-semibold tabular-nums ${o.applicationCount > 0 ? TONE.amber.chip : 'bg-surface-100 text-surface-500 dark:bg-surface-800'}`}>{o.applicationCount}</span></td>
                  <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${OFFER_STATUS_CLS[o.status]}`}>{OFFER_STATUS_LABEL[o.status] ? t(OFFER_STATUS_LABEL[o.status]) : o.status}</span></td>
                  <td className="px-4 py-2">
                    <div className="flex justify-end gap-1">
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing({ offer: o })}><Pencil size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => remove(o)}><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager paged={offersPaged} />
      </>)}
      {editing && (
        <OfferModal offer={editing.offer} companies={companies} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
      )}
      {creatingCompanyFirst && (
        <CompanyModal
          company={null}
          onClose={() => setCreatingCompanyFirst(false)}
          onSaved={async () => {
            setCreatingCompanyFirst(false);
            await reload();
            setEditing({ offer: null });
          }}
        />
      )}
    </div>
  );
}

function OfferModal({ offer, companies, onClose, onSaved }: { offer: Offer | null; companies: Company[]; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [form, setForm] = useState<OfferInput>({
    companyId: offer?.companyId ?? companies[0]?.id ?? '',
    title: offer?.title ?? '',
    description: offer?.description ?? '',
    duration: offer?.duration ?? '',
    location: offer?.location ?? '',
    skills: offer?.skills ?? '',
    positions: offer?.positions ?? 1,
    deadline: offer?.deadline ?? '',
    status: offer?.status ?? 'draft',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof OfferInput>(k: K, v: OfferInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.companyId) throw new Error(t('Please select a company'));
      if (!form.title.trim()) throw new Error(t('Title is required'));
      const payload = { ...form, deadline: form.deadline || undefined };
      if (offer) await apiUpdateOffer(offer.id, payload);
      else await apiCreateOffer(payload);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{offer ? t('Edit offer') : t('New offer')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Company')}</label>
            <select className="field" value={form.companyId} onChange={(e) => set('companyId', e.target.value)} required>
              <option value="">{t('Select a company…')}</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Title')}</label>
            <input className="field" value={form.title} onChange={(e) => set('title', e.target.value)} required />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Description')}</label>
            <textarea className="field" rows={2} value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Duration')}</label>
            <input className="field" value={form.duration ?? ''} onChange={(e) => set('duration', e.target.value)} placeholder={t('e.g. 3 months')} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Location')}</label>
            <input className="field" value={form.location ?? ''} onChange={(e) => set('location', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Required skills')}</label>
            <input className="field" value={form.skills ?? ''} onChange={(e) => set('skills', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Positions')}</label>
            <input className="field" type="number" min={1} value={form.positions ?? 1} onChange={(e) => set('positions', Number(e.target.value))} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Application deadline')}</label>
            <input className="field" type="date" value={form.deadline ?? ''} onChange={(e) => set('deadline', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
            <select className="field" value={form.status} onChange={(e) => set('status', e.target.value as OfferStatus)}>
              {OFFER_STATUSES.map((s) => <option key={s} value={s}>{t(OFFER_STATUS_LABEL[s])}</option>)}
            </select>
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} {t('Save')}</button>
        </div>
      </form>
    </Overlay>
  );
}

const APPLICATION_STATUS_LABEL: Record<ApplicationStatus, TranslationKey> = {
  submitted: msg('application::Submitted'),
  under_review: msg('Under review'),
  accepted: msg('application::Accepted'),
  rejected: msg('application::Rejected'),
  withdrawn: msg('application::Withdrawn'),
};
const APPLICATION_STATUS_CLS: Record<ApplicationStatus, string> = {
  submitted: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  under_review: 'bg-navy-100 text-navy-700 dark:bg-navy-400/10 dark:text-navy-300',
  accepted: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  withdrawn: 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400',
};

function ApplicationsSection() {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [applications, setApplications] = useState<Application[]>([]);
  const applicationsPaged = usePaged(applications);
  const [statusFilter, setStatusFilter] = useState<'' | ApplicationStatus>('');
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState<Application | null>(null);

  async function reload() {
    setLoading(true);
    try { setApplications(await apiListApplications(statusFilter ? { status: statusFilter } : undefined)); } catch (e) { toast((e as Error).message, 'error'); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, [statusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function setStatus(a: Application, status: ApplicationStatus) {
    try {
      await apiUpdateApplicationStatus(a.id, status);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-3">
      <select className="field max-w-xs" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as '' | ApplicationStatus)}>
        <option value="">{t('All statuses')}</option>
        {(['submitted', 'under_review', 'accepted', 'rejected', 'withdrawn'] as const).map((s) => <option key={s} value={s}>{t(APPLICATION_STATUS_LABEL[s])}</option>)}
      </select>
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : applications.length === 0 ? (
          <EmptyState icon={<ClipboardList size={24} />}>{t('No applications yet.')}</EmptyState>
        ) : (<>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className={TABLE_HEAD}>
                  <th className="px-4 py-2">{t('Student')}</th>
                  <th className="px-4 py-2">{t('Offer')}</th>
                  <th className="px-4 py-2">{t('Applied')}</th>
                  <th className="px-4 py-2">{t('Status')}</th>
                  <th className="px-4 py-2 text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {applicationsPaged.rows.map((a) => (
                  <tr key={a.id} className={ROW}>
                    <td className="px-4 py-3 font-medium"><span className="flex items-center gap-3"><Initials name={a.studentName} size={34} />{a.studentName ?? a.studentId}</span></td>
                    <td className="px-4 py-2 text-surface-500">{a.offerTitle ?? '—'}<span className="block text-xs">{a.companyName}</span></td>
                    <td className="px-4 py-2 text-xs text-surface-500">{formatDate(a.appliedAt)}</td>
                    <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${APPLICATION_STATUS_CLS[a.status]}`}>{APPLICATION_STATUS_LABEL[a.status] ? t(APPLICATION_STATUS_LABEL[a.status]) : a.status}</span></td>
                    <td className="px-4 py-2">
                      {(a.status === 'submitted' || a.status === 'under_review') && (
                        <div className="flex justify-end gap-1">
                          {a.status === 'submitted' && (
                            <button className="rounded-lg px-2 py-1 text-xs font-semibold text-navy-700 hover:bg-navy-50 dark:text-navy-300 dark:hover:bg-navy-400/10" onClick={() => setStatus(a, 'under_review')}>{t('Review')}</button>
                          )}
                          <button className="rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10" onClick={() => setAccepting(a)}>{t('Accept')}</button>
                          <button className="rounded-lg px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10" onClick={() => setStatus(a, 'rejected')}>{t('Reject')}</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager paged={applicationsPaged} />
        </>)}
      </div>
      {accepting && (
        <AcceptApplicationModal
          application={accepting}
          onClose={() => setAccepting(null)}
          onAccepted={async () => { setAccepting(null); toast(t('Application accepted, internship created'), 'success'); await reload(); }}
        />
      )}
    </div>
  );
}

function AcceptApplicationModal({ application, onClose, onAccepted }: { application: Application; onClose: () => void; onAccepted: () => void | Promise<void> }) {
  const { t } = useI18n();
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!endDate) throw new Error(t('End date is required'));
      await apiUpdateApplicationStatus(application.id, 'accepted', { startDate, endDate });
      await onAccepted();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Accept application')}</h2>
        <p className="text-sm text-surface-500">
          {t('{student} · {offer}. Accepting creates an internship record for these dates.', { student: application.studentName ?? application.studentId, offer: application.offerTitle ?? '' })}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Start date')}</label>
            <input className="field" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End date')}</label>
            <input className="field" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} {t('Accept & place')}</button>
        </div>
      </form>
    </Overlay>
  );
}

/* ============================ 4. Tableau de bord ============================ */

function DashboardTab() {
  const { t } = useI18n();
  const toast = useToast();
  const [dashboard, setDashboard] = useState<InternshipDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiInternshipDashboard().then(setDashboard).catch((e) => toast((e as Error).message, 'error')).finally(() => setLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  if (!dashboard) return null;

  // Exact count per lifecycle status (only the ones in use), in lifecycle order, side states last.
  const statusRows = ([...LIFECYCLE, 'planned', 'suspended', 'rejected', 'cancelled'] as InternshipStatus[])
    .map((st) => ({ status: st, value: dashboard.internships.byStatusAll?.[st] ?? 0 }))
    .filter((r) => r.value > 0);
  const maxStatus = Math.max(1, ...statusRows.map((r) => r.value));
  const maxCompany = Math.max(1, ...dashboard.topCompanies.map((c) => c.internshipCount));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <ColorStat tone="brand" icon={<GraduationCap size={20} />} label={t('Internships')} value={dashboard.internships.total} />
        <ColorStat tone="sky" icon={<Building2 size={20} />} label={t('Companies')} value={dashboard.companies} />
        <ColorStat tone="emerald" icon={<Megaphone size={20} />} label={t('Published offers')} value={dashboard.offers.published} suffix={`/ ${dashboard.offers.total}`} />
        <ColorStat tone="amber" icon={<Hourglass size={20} />} label={t('Pending applications')} value={dashboard.applications.submitted + dashboard.applications.underReview} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card space-y-3">
          <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-surface-800 dark:text-surface-200">
            <span aria-hidden className={`grid h-8 w-8 place-items-center rounded-lg ${TONE.brand.chip}`}><Briefcase size={16} /></span>{t('Internships by status')}
          </h3>
          {statusRows.length === 0 && <p className="text-sm text-surface-400">{t('No internships yet.')}</p>}
          {statusRows.map((r) => (
            <div key={r.status}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-surface-600 dark:text-surface-300">{t(LIFECYCLE_LABEL[r.status])}</span>
                <span className="font-semibold">{r.value}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                <div className={`h-full rounded-full ${r.status === 'rejected' || r.status === 'cancelled' || r.status === 'suspended' ? 'bg-red-500' : r.status === 'completed' || r.status === 'evaluated' || r.status === 'closed' ? 'bg-emerald-500' : r.status === 'in-progress' ? 'bg-brand-500' : 'bg-amber-500'}`} style={{ width: `${(r.value / maxStatus) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>

        <div className="card space-y-3">
          <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-surface-800 dark:text-surface-200">
            <span aria-hidden className={`grid h-8 w-8 place-items-center rounded-lg ${TONE.sky.chip}`}><Building2 size={16} /></span>{t('Top companies')}
          </h3>
          {dashboard.topCompanies.length === 0 ? (
            <p className="text-sm text-surface-400">{t('No internships yet.')}</p>
          ) : dashboard.topCompanies.map((c) => (
            <div key={c.companyId ?? c.companyName}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-surface-600 dark:text-surface-300">{c.companyName}</span>
                <span className="font-semibold">{c.internshipCount}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                <div className="h-full rounded-full bg-navy-500" style={{ width: `${(c.internshipCount / maxCompany) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card space-y-3">
        <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-surface-800 dark:text-surface-200">
          <span aria-hidden className={`grid h-8 w-8 place-items-center rounded-lg ${TONE.amber.chip}`}><ClipboardList size={16} /></span>{t('Applications funnel')}
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {([
            { label: msg('applications::Submitted'), value: dashboard.applications.submitted, tone: 'sky', icon: <Send size={20} /> },
            { label: msg('Under review'), value: dashboard.applications.underReview, tone: 'amber', icon: <Hourglass size={20} /> },
            { label: msg('applications::Accepted'), value: dashboard.applications.accepted, tone: 'emerald', icon: <ThumbsUp size={20} /> },
            { label: msg('applications::Rejected'), value: dashboard.applications.rejected, tone: 'rose', icon: <ThumbsDown size={20} /> },
          ] as Array<{ label: TranslationKey; value: number; tone: Tone; icon: JSX.Element }>).map((c) => (
            <ColorStat key={c.label} tone={c.tone} icon={c.icon} label={t(c.label)} value={c.value} />
          ))}
        </div>
      </div>
    </div>
  );
}

