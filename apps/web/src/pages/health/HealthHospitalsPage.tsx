import { FormEvent, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, ChevronDown, Download, ExternalLink, Building2, Loader2, Lock, LockOpen, Pencil, Phone, Plus, RefreshCw, Search, ShieldAlert, ShieldCheck, Trash2, Upload, UserPlus, X } from 'lucide-react';
import {
  apiDownloadHealthDepartmentAuthorization,
  apiDownloadHealthHospitalConvention,
  apiCreateHealthDepartment,
  apiCreateHealthHospital,
  apiDeleteHealthDepartment,
  apiDeleteHealthDepartmentSupervisor,
  apiSaveHealthDepartmentSupervisor,
  HealthDepartmentSupervisor,
  apiDeleteHealthHospital,
  apiApplyHealthPlacement,
  apiListHealthHospitals,
  apiListMyHealthPlacements,
  HealthPlacement,
  apiGetHealthRegionalQuotas,
  apiUploadHealthDepartmentAuthorization,
  apiUploadHealthHospitalConvention,
  apiSeedTunisiaHealthHospitals,
  apiSetHealthRegionalQuota,
  apiUpdateHealthDepartment,
  HealthDepartment,
  HealthHospital,
  HealthHospitalInput,
  HealthRegionalQuota,
} from '../../api';
import { ConfirmModal, modalHost } from '../../components/ui/Modal';
import { Pager, usePaged } from '../../components/ui/Pager';
import { useI18n } from '../../i18n';
import { useAuth } from '../../auth';
import { HealthPluginLayout } from './HealthPluginLayout';
import { AssignPlacementModal, MyPlacementCard, PendingApplicationsPanel } from './HealthPlacements';
import { approvalDocumentInput, clearanceLabel, HEALTH_APPROVAL_ACCEPT, healthErrorText, PlacesInput } from './healthShared';
import { useToast } from '../../toast';
import { Modal } from '../../components/ui/Modal';

export function HealthHospitalsPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  return (
    <HealthPluginLayout
      subtitle={isStaff ? t('Define the regional caps, then open hospitals and their services to students.') : undefined}
    >
      {isStaff ? <HospitalsAdminView canConfigureDRS={user?.role === 'Admin'} /> : <HospitalsStudentView />}
    </HealthPluginLayout>
  );
}

function HospitalsAdminView({ canConfigureDRS }: { canConfigureDRS: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const onboardingKey = `eduscola.health-internships.onboarding.${user?.tenantId ?? 'default'}`;
  const [onboardingDismissed, setOnboardingDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(onboardingKey) === '1';
    } catch {
      return false;
    }
  });
  const [hospitals, setHospitals] = useState<HealthHospital[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quotas, setQuotas] = useState<HealthRegionalQuota[]>([]);
  const [quotasLoading, setQuotasLoading] = useState(true);
  const [quotasError, setQuotasError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [assigning, setAssigning] = useState<{ hospitalId: string; departmentId: string } | 'any' | null>(null);
  const [placementsVersion, setPlacementsVersion] = useState(0);
  const [seeding, setSeeding] = useState(false);
  const [search, setSearch] = useState('');
  const [specialityFilter, setSpecialityFilter] = useState('all');

  const specialities = useMemo(() => {
    const set = new Set<string>();
    for (const h of hospitals) {
      for (const d of h.departments) {
        const name = d.name.trim();
        if (name) set.add(name);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [hospitals]);

  const filteredHospitals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hospitals.filter((h) => {
      if (specialityFilter !== 'all') {
        const hasSpec = h.departments.some(
          (d) => d.name.trim().toLowerCase() === specialityFilter.toLowerCase(),
        );
        if (!hasSpec) return false;
      }
      if (!q) return true;
      const matchesHospital =
        h.nameFr.toLowerCase().includes(q) ||
        (h.nameAr && h.nameAr.toLowerCase().includes(q)) ||
        h.region.toLowerCase().includes(q) ||
        (h.address && h.address.toLowerCase().includes(q)) ||
        h.type.toLowerCase().includes(q);
      const matchesSpeciality = h.departments.some(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          (d.nameAr && d.nameAr.toLowerCase().includes(q)) ||
          (d.chefDeServiceName && d.chefDeServiceName.toLowerCase().includes(q)),
      );
      return matchesHospital || matchesSpeciality;
    });
  }, [hospitals, search, specialityFilter]);

  const pagedHospitals = usePaged(filteredHospitals, 10);

  const regionNames = useMemo(
    () => [...new Set([...hospitals.map((hospital) => hospital.region), ...quotas.map((quota) => quota.region)])].sort(),
    [hospitals, quotas],
  );
  const configuredRegions = regionNames.filter(
    (region) => quotas.find((quota) => quota.region === region)?.maxQuota != null,
  ).length;
  const totalRegions = regionNames.length;
  const hasAnyRegionalCap = configuredRegions > 0;
  const hospitalsLocked = !hasAnyRegionalCap;
  const assignmentsLocked = !hasAnyRegionalCap || hospitals.length === 0;
  const stepOneDone = totalRegions > 0 && configuredRegions === totalRegions;
  const steps: Array<{ n: number; label: string; state: 'done' | 'current' | 'pending' }> = [
    { n: 1, label: t('Caps'), state: stepOneDone ? 'done' : 'current' },
    { n: 2, label: t('Hospitals'), state: hospitals.length > 0 ? 'done' : hospitalsLocked ? 'pending' : 'current' },
    { n: 3, label: t('Assignments'), state: assignmentsLocked ? 'pending' : 'current' },
  ];

  // `loading` is only the first load: hiding the list on every save closed the hospital being edited.
  async function reload() {
    setError(null);
    try {
      setHospitals(await apiListHealthHospitals());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function reloadQuotas() {
    setQuotasError(null);
    try {
      setQuotas(await apiGetHealthRegionalQuotas());
    } catch (e) {
      setQuotasError((e as Error).message);
    } finally {
      setQuotasLoading(false);
    }
  }

  useEffect(() => {
    void reload();
    void reloadQuotas();
  }, []);

  function dismissOnboarding(remember: boolean) {
    setOnboardingDismissed(true);
    if (!remember) return;
    try {
      window.localStorage.setItem(onboardingKey, '1');
    } catch {
      /* storage unavailable — hidden for this visit only */
    }
  }

  async function seedPresets() {
    setSeeding(true);
    setError(null);
    try {
      setHospitals(await apiSeedTunisiaHealthHospitals());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSeeding(false);
    }
  }

  return (
    <section className="space-y-4">
      {!onboardingDismissed && (
        <section className="card-tight border-brand-200 bg-brand-50/60 dark:border-brand-500/30 dark:bg-brand-500/10" aria-labelledby="health-onboarding-title">
          <h2 id="health-onboarding-title" className="font-semibold">{t('Getting started')}</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-surface-700 dark:text-surface-200">
            <li>{t('Set the regional caps set by the DRS.')}</li>
            <li>{t('Add hospitals and validate their departments.')}</li>
            <li>{t('Assign students within the authorised number of places.')}</li>
          </ol>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => dismissOnboarding(false)}>{t('Got it')}</button>
            <button type="button" className="btn-secondary" onClick={() => dismissOnboarding(true)}>{t("Don't show again")}</button>
          </div>
        </section>
      )}

      <section className="card-tight" aria-label={t('Progress')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ol className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            {steps.map((step) => (
              <li key={step.n} className="flex items-center gap-2">
                <span className="font-semibold tabular-nums text-surface-500">{step.n}</span>
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 rounded-full ${
                    step.state === 'done'
                      ? 'bg-emerald-500'
                      : step.state === 'current'
                        ? 'bg-brand-600'
                        : 'border-2 border-surface-300 dark:border-surface-600'
                  }`}
                />
                <span className={step.state === 'current' ? 'font-semibold text-surface-900 dark:text-surface-100' : step.state === 'done' ? 'text-surface-700 dark:text-surface-300' : 'text-surface-400'}>
                  {step.label}
                </span>
              </li>
            ))}
          </ol>
          <p className="text-sm text-surface-500">
            {quotasLoading
              ? t('Loading…')
              : totalRegions === 0
                ? t('No region configured yet')
                : t('{configured} of {total} regions configured', { configured: configuredRegions, total: totalRegions })}
          </p>
        </div>
      </section>

      <RegionalCapsSection
        regions={regionNames}
        quotas={quotas}
        loading={quotasLoading}
        loadError={quotasError}
        canConfigure={canConfigureDRS}
        onReload={reloadQuotas}
      />

      <section className="card space-y-4" aria-labelledby="health-hospitals-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="health-hospitals-heading" className="text-lg font-semibold">{t('2. Hospitals and departments')}</h2>
            <p className="mt-1 max-w-3xl text-sm text-surface-500">{t("Add the hospitals of each region and declare their departments. A hospital or department can receive students only once its authorisation is validated.")}</p>
          </div>
          <button type="button" className="btn-primary" disabled={hospitalsLocked} onClick={() => setShowCreate(true)}>
            <Plus size={16} /> {t('Add hospital')}
          </button>
        </div>
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" />
          <p>{t('Hospitals and departments remain unavailable until each clearance gate is approved.')}</p>
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        {quotasLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : hospitalsLocked ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-surface-300 p-8 text-center dark:border-surface-700">
            <Lock size={24} className="text-surface-400" />
            <p className="font-medium">{t('Hospitals and departments are locked')}</p>
            <p className="max-w-md text-sm text-surface-500">{t('Define at least one regional cap in step 1 to unlock this section.')}</p>
          </div>
        ) : (
          <>
            {hospitals.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-64 flex-1">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('Search by hospital or speciality…')}
                    className="field pl-9"
                    aria-label={t('Search by hospital or speciality…')}
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-600 dark:hover:text-surface-200"
                      aria-label={t('Clear search')}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                {specialities.length > 0 && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="health-admin-speciality-filter" className="sr-only">
                      {t('Speciality')}
                    </label>
                    <select
                      id="health-admin-speciality-filter"
                      value={specialityFilter}
                      onChange={(e) => setSpecialityFilter(e.target.value)}
                      className="field max-w-xs"
                    >
                      <option value="all">{t('All specialities')}</option>
                      {specialities.map((spec) => (
                        <option key={spec} value={spec}>
                          {spec}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {(search || specialityFilter !== 'all') && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setSearch('');
                      setSpecialityFilter('all');
                    }}
                  >
                    <X size={14} /> {t('Clear filters')}
                  </button>
                )}
              </div>
            )}
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
            ) : error ? null : hospitals.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-surface-300 p-8 text-center dark:border-surface-700">
                <Building2 className="text-brand-600" size={28} />
                <p className="font-medium">{t('No hospital registered.')}</p>
                <p className="max-w-md text-sm text-surface-500">{t('Add a first hospital, then its departments and their authorisations so you can assign students.')}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" className="btn-primary" onClick={() => setShowCreate(true)}>
                    <Plus size={16} /> {t('Add hospital')}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => void seedPresets()} disabled={seeding}>
                    {seeding && <Loader2 size={15} className="animate-spin" />}
                    {t('Load Tunisian university hospitals')}
                  </button>
                </div>
              </div>
            ) : filteredHospitals.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-12 text-center text-surface-500">
                <Building2 size={24} />
                <p className="text-sm font-medium">{t('No hospitals match your search.')}</p>
                <button
                  type="button"
                  className="btn-secondary mt-2"
                  onClick={() => {
                    setSearch('');
                    setSpecialityFilter('all');
                  }}
                >
                  {t('Clear filters')}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {pagedHospitals.rows.map((hospital) => (
                  <HospitalAdminCard
                    key={hospital.id}
                    hospital={hospital}
                    activeSearch={search}
                    activeSpeciality={specialityFilter}
                    onChanged={reload}
                  />
                ))}
                <Pager paged={pagedHospitals} />
              </div>
            )}
          </>
        )}
      </section>

      <section className={`card space-y-4 ${assignmentsLocked ? 'opacity-60' : ''}`} aria-labelledby="health-assignments-heading" aria-disabled={assignmentsLocked}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="health-assignments-heading" className="text-lg font-semibold">{t('3. Assignments')}</h2>
            <p className="mt-1 max-w-3xl text-sm text-surface-500">{t('Assign students to authorised departments, within the regional caps.')}</p>
          </div>
          <button type="button" className="btn-primary" disabled={assignmentsLocked} onClick={() => setAssigning('any')}>
            <UserPlus size={16} /> {t('Assign students')}
          </button>
        </div>
        {quotasLoading ? (
          <div className="flex items-center justify-center gap-2 py-4 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : assignmentsLocked ? (
          <div className="flex items-start gap-2 rounded-lg border border-dashed border-surface-300 p-4 text-sm text-surface-500 dark:border-surface-700">
            <Lock size={16} className="mt-0.5 shrink-0" />
            <p>
              {!hasAnyRegionalCap
                ? t('Define at least one regional cap in step 1 to unlock assignments.')
                : t('Add a hospital and its departments in step 2 to unlock assignments.')}
            </p>
          </div>
        ) : (
          <PendingApplicationsPanel key={placementsVersion} onChanged={() => void reload()} />
        )}
      </section>

      {assigning && (
        <AssignPlacementModal
          hospitals={hospitals}
          initial={assigning === 'any' ? undefined : assigning}
          onClose={() => setAssigning(null)}
          onDone={() => { setAssigning(null); setPlacementsVersion((n) => n + 1); void reload(); }}
        />
      )}
      {showCreate && <CreateHospitalModal onClose={() => setShowCreate(false)} onCreated={async () => { setShowCreate(false); await reload(); }} />}
    </section>
  );
}

function RegionalCapsSection({
  regions,
  quotas,
  loading,
  loadError,
  canConfigure,
  onReload,
}: {
  regions: string[];
  quotas: HealthRegionalQuota[];
  loading: boolean;
  loadError: string | null;
  canConfigure: boolean;
  onReload: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [caps, setCaps] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showAddRegion, setShowAddRegion] = useState(false);
  const [newRegion, setNewRegion] = useState('');
  const [newCap, setNewCap] = useState('');

  const rows = useMemo(
    () => [...new Set([...regions, ...quotas.map((quota) => quota.region)])].sort(),
    [regions, quotas],
  );
  const quotaSignature = quotas
    .map((quota) => `${quota.region}:${quota.maxQuota ?? ''}:${quota.allocatedQuota}`)
    .join('|');
  useEffect(() => {
    setCaps(Object.fromEntries(quotas.map((quota) => [quota.region, quota.maxQuota?.toString() ?? ''])));
  }, [quotaSignature]);

  const definedCount = rows.filter(
    (region) => quotas.find((quota) => quota.region === region)?.maxQuota != null,
  ).length;
  const dirtyRegions = rows.filter((region) => {
    const saved = quotas.find((quota) => quota.region === region)?.maxQuota;
    return (caps[region] ?? '') !== (saved === null || saved === undefined ? '' : String(saved));
  });

  function focusFirstCap() {
    if (rows.length === 0) {
      setShowAddRegion(true);
      return;
    }
    const first = rows.find(
      (region) => quotas.find((quota) => quota.region === region)?.maxQuota == null,
    ) ?? rows[0];
    document.getElementById(`health-regional-cap-${rows.indexOf(first)}`)?.focus();
  }

  async function saveAll() {
    if (!dirtyRegions.length) return;
    for (const region of dirtyRegions) {
      const value = (caps[region] ?? '').trim();
      const cap = Number(value);
      const allocated = quotas.find((quota) => quota.region === region)?.allocatedQuota ?? 0;
      if (!value || !Number.isSafeInteger(cap) || cap < 0) {
        setError(t('Enter a whole number for each regional cap.'));
        return;
      }
      if (cap < allocated) {
        setError(t('The cap for {region} must be at least the {allocated} places already assigned.', { region, allocated }));
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      for (const region of dirtyRegions) {
        await apiSetHealthRegionalQuota(region, Number(caps[region]));
      }
      await onReload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function addRegion(event: FormEvent) {
    event.preventDefault();
    const region = newRegion.trim();
    const value = newCap.trim();
    const cap = Number(value);
    if (!region) {
      setError(t('Enter a region name.'));
      return;
    }
    if (!value || !Number.isSafeInteger(cap) || cap < 0) {
      setError(t('Enter a whole number for the regional cap.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiSetHealthRegionalQuota(region, cap);
      await onReload();
      setNewRegion('');
      setNewCap('');
      setShowAddRegion(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card space-y-4" aria-labelledby="health-regional-caps-heading">
      <div>
        <h2 id="health-regional-caps-heading" className="text-lg font-semibold">{t('1. Regional caps')}</h2>
        <p className="mt-1 max-w-4xl text-sm text-surface-500">{t('The Regional Health Directorate (DRS) sets, for each region, the maximum number of authorised internship places. Department quotas cannot exceed this cap.')}</p>
        <p className="mt-2 text-sm text-surface-500">{t("Without a cap, the region's departments cannot receive students.")}</p>
      </div>
      {loadError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{loadError}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : (
        <>
          {definedCount === 0 && !showAddRegion && (
            <div className="rounded-xl border border-dashed border-surface-300 p-4 dark:border-surface-700">
              <p className="font-medium">{t('No regional cap has been defined yet.')}</p>
              <p className="mt-1 max-w-3xl text-sm text-surface-500">{t('Start by entering the number of authorised places for each region: this will unlock departments and assignments.')}</p>
              <button type="button" className="btn-primary mt-3" onClick={focusFirstCap}>{t('Define the caps')}</button>
            </div>
          )}
          {rows.length === 0 && showAddRegion && (
            <form onSubmit={(event) => void addRegion(event)} className="flex flex-wrap items-end gap-3 rounded-xl border border-surface-200 p-4 dark:border-surface-800">
              <div className="min-w-48 flex-1">
                <label htmlFor="health-new-region" className="label">{t('Region')}</label>
                <input
                  id="health-new-region"
                  className="field"
                  value={newRegion}
                  maxLength={120}
                  required
                  disabled={!canConfigure || saving}
                  onChange={(event) => setNewRegion(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="health-new-region-cap" className="label">{t('Regional cap')}</label>
                <span className="flex items-center gap-2">
                  <input
                    id="health-new-region-cap"
                    className="field w-28"
                    type="number"
                    min={0}
                    step="1"
                    placeholder={t('Enter a number')}
                    required
                    disabled={!canConfigure || saving}
                    value={newCap}
                    onChange={(event) => setNewCap(event.target.value)}
                  />
                  <span className="text-sm text-surface-500">{t('places')}</span>
                </span>
              </div>
              <button type="submit" className="btn-primary" disabled={!canConfigure || saving}>
                {saving && <Loader2 size={15} className="animate-spin" />}
                {t('Add region')}
              </button>
            </form>
          )}
          {rows.length > 0 && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold uppercase tracking-wide text-surface-500">
                      <th className="pb-2 pr-3">{t('Region')}</th>
                      <th className="pb-2 pr-3">{t('Regional cap')}</th>
                      <th className="pb-2 pr-3">{t('State')}</th>
                      <th className="pb-2">{t('Usage')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((region, index) => {
                      const quota = quotas.find((item) => item.region === region);
                      const defined = quota?.maxQuota != null;
                      const allocated = quota?.allocatedQuota ?? 0;
                      const cap = quota?.maxQuota ?? null;
                      return (
                        <tr key={region} className="border-t border-surface-100 dark:border-surface-800">
                          <td className="py-3 pr-3 font-medium">{region}</td>
                          <td className="py-3 pr-3">
                            <label className="flex items-center gap-2">
                              <input
                                id={`health-regional-cap-${index}`}
                                className="field w-28"
                                type="number"
                                min={allocated}
                                step="1"
                                value={caps[region] ?? ''}
                                placeholder={t('Enter a number')}
                                disabled={!canConfigure || saving}
                                onChange={(event) => setCaps((current) => ({ ...current, [region]: event.target.value }))}
                                aria-label={`${t('Regional cap')}: ${region}`}
                              />
                              <span className="text-sm text-surface-500">{t('places')}</span>
                            </label>
                          </td>
                          <td className="py-3 pr-3">
                            <StatusPill good={defined} label={defined ? t('Defined') : t('Not defined')} />
                          </td>
                          <td className="py-3 text-surface-600 dark:text-surface-300">
                            {cap != null
                              ? t('{allocated} place assigned out of {cap}', { allocated, cap })
                              : t('{allocated} place assigned', { allocated })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-200 pt-4 dark:border-surface-800">
                <p className="text-xs text-surface-500">{!canConfigure ? t('Only tenant admins can configure DRS caps.') : ''}</p>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!canConfigure || saving || dirtyRegions.length === 0}
                  onClick={() => void saveAll()}
                >
                  {saving && <Loader2 size={15} className="animate-spin" />}
                  {t('Save regional caps')}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function HospitalAdminCard({
  hospital,
  activeSearch,
  activeSpeciality,
  onChanged,
}: {
  hospital: HealthHospital;
  activeSearch?: string;
  activeSpeciality?: string;
  onChanged: () => Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [departmentName, setDepartmentName] = useState('');
  const [departmentQuota, setDepartmentQuota] = useState('0');
  const [busy, setBusy] = useState(false);
  const [uploadingConvention, setUploadingConvention] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function deleteHospital(): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await apiDeleteHealthHospital(hospital.id);
      await onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function updateDepartment(department: HealthDepartment, patch: { isChefApproved?: boolean; maxQuota?: number; placesLocked?: boolean }): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await apiUpdateHealthDepartment(hospital.id, department.id, patch);
      if (patch.maxQuota !== undefined) toast(t('Places saved'), 'success');
      await onChanged();
      return true;
    } catch (e) {
      // Also a toast: in a long hospital the note at the top of the card is off screen.
      setError(healthErrorText(e));
      toast(healthErrorText(e), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function deleteDepartment(department: HealthDepartment): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await apiDeleteHealthDepartment(hospital.id, department.id);
      await onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addDepartment(event: FormEvent) {
    event.preventDefault();
    const quota = Number(departmentQuota);
    if (!departmentName.trim() || !Number.isInteger(quota) || quota < 0) return;
    setBusy(true);
    setError(null);
    try {
      await apiCreateHealthDepartment(hospital.id, { name: departmentName.trim(), maxQuota: quota });
      setDepartmentName('');
      setDepartmentQuota('0');
      await onChanged();
    } catch (e) {
      setError(healthErrorText(e));
    } finally {
      setBusy(false);
    }
  }


  async function uploadConvention(file: File | undefined) {
    if (!file) return;
    setUploadingConvention(true);
    setError(null);
    try {
      await apiUploadHealthHospitalConvention(hospital.id, await approvalDocumentInput(file));
      await onChanged();
    } catch (e) {
      setError(healthErrorText(e));
    } finally {
      setUploadingConvention(false);
    }
  }

  async function uploadDepartmentAuthorization(departmentId: string, file: File) {
    setBusy(true);
    setError(null);
    try {
      await apiUploadHealthDepartmentAuthorization(
        hospital.id,
        departmentId,
        await approvalDocumentInput(file),
      );
      await onChanged();
    } catch (e) {
      setError(healthErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function downloadDepartmentAuthorization(department: HealthDepartment) {
    if (!department.authorizationDocFilename) return;
    try {
      await apiDownloadHealthDepartmentAuthorization(hospital.id, department.id, department.authorizationDocFilename);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const allDepartmentsVerified = hospital.departments.length > 0 &&
    hospital.departments.every((department) =>
      department.isChefApproved && Boolean(department.authorizationDocFilename),
    );
  const isDepartmentMatch = (department: HealthDepartment) => {
    const q = activeSearch?.trim().toLowerCase();
    return Boolean(
      (q && (department.name.toLowerCase().includes(q) || (department.nameAr && department.nameAr.toLowerCase().includes(q)))) ||
      (activeSpeciality && activeSpeciality !== 'all' && department.name.toLowerCase() === activeSpeciality.toLowerCase()),
    );
  };
  const matchingDepartments = hospital.departments.filter(isDepartmentMatch);
  const supervisorCount = hospital.departments.reduce((total, department) => total + (department.supervisors?.length ?? 0), 0);
  const hasActivePlacements = hospital.departments.some((department) => department.currentEnrolled > 0);
  const hospitalCardTone = !hospital.isInstitutionallyApproved
    ? ''
    : allDepartmentsVerified
      ? 'bg-emerald-50 dark:bg-emerald-500/5'
      : 'bg-red-50 dark:bg-red-500/5';

  return (
    <details className={`group card p-0 ${hospitalCardTone}`}>
      {/* The flex row is inside the summary. iOS paints the open card on top of a
          summary that is itself a flex box, so the name cannot be opened (feedback #60). */}
      <summary className="cursor-pointer list-none p-4 [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <HospitalImage imageUrl={hospital.imageUrl} name={hospital.nameFr} className="h-14 w-20 shrink-0 rounded-lg" />
          <div className="min-w-0">
            <h3 className="break-words font-semibold">{hospital.nameFr}</h3>
            <p className="text-sm text-surface-500">{hospital.region} · {hospital.type}</p>
            <p className="text-xs text-surface-500">
              {t('Departments: {count}', { count: hospital.departments.length })} · {t('Supervisors: {count}', { count: supervisorCount })}
            </p>
            {matchingDepartments.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {matchingDepartments.map((dept) => (
                  <span key={dept.id} className="inline-flex items-center rounded bg-brand-100 px-1.5 py-0.5 text-[11px] font-medium text-brand-800 ring-1 ring-brand-500 dark:bg-brand-500/20 dark:text-brand-300">
                    {dept.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <StatusPill good={hospital.isInstitutionallyApproved} label={hospital.isInstitutionallyApproved ? t('Institutionally approved') : t('Convention approval required')} />
          <ChevronDown size={18} className="shrink-0 text-surface-400 transition-transform group-open:rotate-180" />
        </div>
        </div>
      </summary>
      <div className="space-y-4 border-t border-surface-200 p-4 dark:border-surface-800">
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <p className="text-surface-500">{t('Convention Cadre')}</p>
            {hospital.conventionDocFilename ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline"
                onClick={() => void apiDownloadHealthHospitalConvention(hospital.id, hospital.conventionDocFilename!).catch((e) => setError((e as Error).message))}
              >
                <Download size={13} /> {t('Download document')}
              </button>
            ) : hospital.conventionDocUrl
              ? <a className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline" href={hospital.conventionDocUrl} target="_blank" rel="noreferrer">{t('Open document')} <ExternalLink size={13} /></a>
              : <p className="font-medium">{t('No uploaded document')}</p>}
            <label className="mt-2 inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
              <Upload size={13} />
              {uploadingConvention ? t('Uploading…') : hospital.conventionDocFilename ? t('Replace document') : t('Upload convention document')}
              <input
                type="file"
                accept={HEALTH_APPROVAL_ACCEPT}
                className="hidden"
                disabled={uploadingConvention}
                onChange={(event) => { void uploadConvention(event.target.files?.[0]); event.target.value = ''; }}
              />
            </label>
            <p className="mt-2 text-xs text-surface-500">{t('The convention is automatically verified when a document is uploaded.')}</p>
          </div>
        </div>

        <div className="space-y-3">
          <h4 className="font-semibold">{t('Departments')}</h4>
          {hospital.departments.map((department) => (
            <DepartmentAdminRow
              key={department.id}
              department={department}
              highlight={isDepartmentMatch(department)}
              busy={busy}
              onUpdate={(patch) => updateDepartment(department, patch)}
              onUpload={(file) => uploadDepartmentAuthorization(department.id, file)}
              onDownload={() => downloadDepartmentAuthorization(department)}
              onDelete={() => deleteDepartment(department)}
              onChanged={onChanged}
            />
          ))}
          <form onSubmit={(event) => void addDepartment(event)} className="flex flex-wrap items-center gap-2">
            <input className="field min-w-48 flex-1" value={departmentName} onChange={(event) => setDepartmentName(event.target.value)} placeholder={t('Department name')} />
            <span className="flex items-center gap-2 text-sm">
              {t('Max places')}
              <PlacesInput value={departmentQuota} onChange={setDepartmentQuota} label={t('Max places')} disabled={busy} />
            </span>
            <button type="submit" className="btn-secondary" disabled={busy || !departmentName.trim()}><Plus size={15} /> {t('Add department')}</button>
          </form>
        </div>
        <div className="flex justify-end border-t border-surface-200 pt-3 dark:border-surface-800">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-sm font-medium text-red-600 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy || hasActivePlacements}
            title={hasActivePlacements ? t('A hospital with active placements cannot be deleted.') : t('Remove hospital')}
            aria-label={`${t('Remove hospital')}: ${hospital.nameFr}`}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={14} /> {t('Remove hospital')}
          </button>
        </div>
      </div>
      {confirmDelete && (
        <ConfirmModal
          title={t('Remove hospital?')}
          description={t('Delete hospital {name}? Its departments, quotas and uploaded documents will also be removed.', { name: hospital.nameFr })}
          confirmLabel={t('Remove hospital')}
          busy={busy}
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            if (await deleteHospital()) setConfirmDelete(false);
          }}
        />
      )}
    </details>
  );
}

function DepartmentAdminRow({
  department,
  highlight = false,
  busy,
  onUpdate,
  onUpload,
  onDownload,
  onDelete,
  onChanged,
}: {
  department: HealthDepartment;
  highlight?: boolean;
  busy: boolean;
  onUpdate: (patch: { isChefApproved?: boolean; maxQuota?: number; placesLocked?: boolean }) => Promise<boolean>;
  onUpload: (file: File) => Promise<void>;
  onDownload: () => Promise<void>;
  onDelete: () => Promise<boolean>;
  onChanged: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [editingPlaces, setEditingPlaces] = useState(false);
  const [confirmUnlock, setConfirmUnlock] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const freePlaces = Math.max(0, department.maxQuota - department.currentEnrolled);

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      await onUpload(file);
    } finally {
      setUploading(false);
    }
  }

  return (
    <>
    <details className={`group/department rounded-lg border ${
      highlight
        ? 'border-brand-400 bg-brand-50/50 dark:border-brand-500 dark:bg-brand-500/10'
        : 'border-surface-200 dark:border-surface-800'
    }`}>
      <summary className="cursor-pointer list-none p-3 [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="break-words font-medium">{department.name}</p>
          {department.chefDeServiceName && <p className="text-xs text-surface-500">{department.chefDeServiceName}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-surface-500">
          <span>{t('Supervisors: {count}', { count: department.supervisors?.length ?? 0 })}</span>
          <span>{t('Places: {enrolled}/{quota}', { enrolled: department.currentEnrolled, quota: department.maxQuota })}</span>
          {department.isChefApproved
            ? <StatusPill good label={t('Approved')} />
            : <StatusPill good={false} label={t('Authorisation to validate')} />}
          <ChevronDown size={16} className="shrink-0 text-surface-400 transition-transform group-open/department:rotate-180" />
        </div>
        </div>
      </summary>
    <div className="grid min-w-0 gap-3 border-t border-surface-200 p-3 dark:border-surface-800 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
      <DepartmentSupervisors department={department} onChanged={onChanged} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span>{t('Total places')} <strong className="tabular-nums">{department.maxQuota}</strong></span>
        <span className="text-surface-500">{t('{taken} taken, {free} free', { taken: department.currentEnrolled, free: freePlaces })}</span>
        {department.placesLocked ? (
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirmUnlock(true)} aria-label={`${t('Unlock')}: ${department.name}`}>
            <Lock size={14} /> {t('Locked')}
          </button>
        ) : (
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditingPlaces(true)} aria-label={`${t('Change the number of places')}: ${department.name}`}>
              <Pencil size={14} /> {t('Edit')}
            </button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void onUpdate({ placesLocked: true })} aria-label={`${t('Lock')}: ${department.name}`}>
              <LockOpen size={14} /> {t('Lock')}
            </button>
          </>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={department.isChefApproved} disabled={busy || !department.authorizationDocFilename} onChange={(event) => void onUpdate({ isChefApproved: event.target.checked })} />
        {t('Head approval')}
      </label>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-sm font-medium text-red-600 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={busy || department.currentEnrolled > 0}
        title={department.currentEnrolled > 0 ? t('A department with active placements cannot be deleted.') : t('Remove department')}
        aria-label={`${t('Remove department')}: ${department.name}`}
        onClick={() => setConfirmDelete(true)}
      >
        <Trash2 size={14} /> {t('Remove department')}
      </button>
      <div className="flex flex-wrap items-center gap-2 text-sm sm:col-span-3">
        {department.authorizationDocFilename ? (
          <button type="button" className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline" onClick={() => void onDownload()}>
            <Download size={13} /> {t('Download document')}
          </button>
        ) : <span className="text-surface-500">{t('Authorization document required before approval')}</span>}
        <label className="inline-flex cursor-pointer items-center gap-1 font-medium text-brand-600 hover:underline">
          <Upload size={13} /> {uploading ? t('Uploading…') : department.authorizationDocFilename ? t('Replace document') : t('Upload authorization document')}
          <input
            type="file"
            accept={HEALTH_APPROVAL_ACCEPT}
            className="hidden"
            disabled={busy || uploading}
            onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }}
          />
        </label>
      </div>
    </div>
    </details>
    {editingPlaces && (
      <DepartmentPlacesModal
        department={department}
        busy={busy}
        onClose={() => setEditingPlaces(false)}
        onSave={async (maxQuota) => { if (await onUpdate({ maxQuota })) setEditingPlaces(false); }}
      />
    )}
    {confirmUnlock && (
      <ConfirmModal
        title={t('Unlock the number of places?')}
        description={t('The number of places of {name} can be changed again until it is locked.', { name: department.name })}
        confirmLabel={t('Unlock')}
        destructive={false}
        busy={busy}
        onClose={() => setConfirmUnlock(false)}
        onConfirm={async () => { if (await onUpdate({ placesLocked: false })) setConfirmUnlock(false); }}
      />
    )}
    {confirmDelete && (
      <ConfirmModal
        title={t('Remove department?')}
        description={t('Delete department {name}? Its uploaded authorization and quota will also be removed.', { name: department.name })}
        confirmLabel={t('Remove department')}
        busy={busy}
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          if (await onDelete()) setConfirmDelete(false);
        }}
      />
    )}
    </>
  );
}

/** Changing the number of places is a deliberate step, never a click in the list (feedback #54). */
function DepartmentPlacesModal({ department, busy, onClose, onSave }: {
  department: HealthDepartment;
  busy: boolean;
  onClose: () => void;
  onSave: (maxQuota: number) => Promise<void>;
}) {
  const { t } = useI18n();
  const [quota, setQuota] = useState(String(department.maxQuota));
  const changed = quota !== '' && Number(quota) !== department.maxQuota;
  return (
    <Modal
      onClose={onClose}
      onSubmit={(event) => { event.preventDefault(); if (changed) void onSave(Number(quota)); }}
      title={t('Change the number of places')}
      description={department.name}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={busy || !changed}>{t('Save')}</button>
        </>
      )}
    >
      <div className="space-y-2 text-sm">
        <p className="label">{t('Total places')}</p>
        <PlacesInput value={quota} onChange={setQuota} label={`${t('Total places')}: ${department.name}`} disabled={busy} />
        <p className="text-surface-500">
          {t('{taken} taken, {free} free', { taken: department.currentEnrolled, free: Math.max(0, Number(quota) - department.currentEnrolled) })}
        </p>
      </div>
    </Modal>
  );
}

/** `YYYY-MM-DD` → `DD/MM/YYYY`: a calendar day, so no time-zone conversion. */
const dayLabel = (day: string) => day.split('-').reverse().join('/');

function supervisorPeriod(supervisor: HealthDepartmentSupervisor, t: ReturnType<typeof useI18n>['t']): string | null {
  const { startDate, endDate } = supervisor;
  if (startDate && endDate) return t('From {start} to {end}', { start: dayLabel(startDate), end: dayLabel(endDate) });
  if (startDate) return t('From {start}', { start: dayLabel(startDate) });
  if (endDate) return t('Until {end}', { end: dayLabel(endDate) });
  return null;
}

function DepartmentSupervisors({ department, onChanged }: { department: HealthDepartment; onChanged: () => Promise<void> }) {
  const { t } = useI18n();
  const toast = useToast();
  const supervisors = department.supervisors ?? [];
  const [editing, setEditing] = useState<HealthDepartmentSupervisor | 'new' | null>(null);
  const [removing, setRemoving] = useState<HealthDepartmentSupervisor | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove(supervisor: HealthDepartmentSupervisor) {
    setBusy(true);
    try {
      await apiDeleteHealthDepartmentSupervisor(department.hospitalId, department.id, supervisor.id);
      setRemoving(null);
      await onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 border-b border-surface-200 pb-3 text-sm dark:border-surface-800 sm:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{t('Department supervisors')}</p>
        <button type="button" className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline" onClick={() => setEditing('new')}>
          <Plus size={13} /> {t('Add a supervisor')}
        </button>
      </div>
      {supervisors.length === 0 ? (
        <p className="text-surface-500">{t('No supervisor listed for this department.')}</p>
      ) : (
        <ul className="space-y-2">
          {supervisors.map((supervisor) => {
            const details = [supervisor.classLabel, supervisorPeriod(supervisor, t), supervisor.schedule].filter(Boolean).join(' · ');
            return (
              <li key={supervisor.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-surface-50 px-3 py-2 dark:bg-surface-800/50">
                <div className="min-w-0">
                  <p className="font-medium">{supervisor.name}</p>
                  {supervisor.phones.length > 0 && (
                    <p className="flex flex-wrap items-center gap-x-3 text-surface-600 dark:text-surface-300">
                      {supervisor.phones.map((phone) => (
                        <a key={phone} className="inline-flex items-center gap-1 hover:underline" href={`tel:${phone.replace(/\s+/g, '')}`}><Phone size={12} /> {phone}</a>
                      ))}
                    </p>
                  )}
                  {details && <p className="text-xs text-surface-500">{details}</p>}
                  {supervisor.note && <p className="text-xs text-surface-500">{supervisor.note}</p>}
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" className="rounded p-1.5 text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing(supervisor)} aria-label={`${t('Edit supervisor')}: ${supervisor.name}`} title={t('Edit supervisor')}>
                    <Pencil size={14} />
                  </button>
                  <button type="button" className="rounded p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => setRemoving(supervisor)} aria-label={`${t('Remove supervisor')}: ${supervisor.name}`} title={t('Remove supervisor')}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <DepartmentSupervisorModal
          department={department}
          supervisor={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await onChanged(); }}
        />
      )}
      {removing && (
        <ConfirmModal
          title={t('Remove supervisor?')}
          description={t('Remove {name} from the supervisors of {department}?', { name: removing.name, department: department.name })}
          confirmLabel={t('Remove supervisor')}
          busy={busy}
          onClose={() => setRemoving(null)}
          onConfirm={() => remove(removing)}
        />
      )}
    </div>
  );
}

function DepartmentSupervisorModal({
  department,
  supervisor,
  onClose,
  onSaved,
}: {
  department: HealthDepartment;
  supervisor: HealthDepartmentSupervisor | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState(supervisor?.name ?? '');
  const [phones, setPhones] = useState((supervisor?.phones ?? []).join('\n'));
  const [classLabel, setClassLabel] = useState(supervisor?.classLabel ?? '');
  const [startDate, setStartDate] = useState(supervisor?.startDate ?? '');
  const [endDate, setEndDate] = useState(supervisor?.endDate ?? '');
  const [schedule, setSchedule] = useState(supervisor?.schedule ?? '');
  const [note, setNote] = useState(supervisor?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (startDate && endDate && startDate > endDate) {
      setError(t('The period ends before it starts.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiSaveHealthDepartmentSupervisor(department.hospitalId, department.id, {
        name: name.trim(),
        phones: phones.split('\n').map((phone) => phone.trim()).filter(Boolean),
        classLabel: classLabel.trim() || null,
        startDate: startDate || null,
        endDate: endDate || null,
        schedule: schedule.trim() || null,
        note: note.trim() || null,
      }, supervisor?.id);
      toast(t('Supervisor saved'), 'success');
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={submit}
      title={supervisor ? t('Edit supervisor') : t('Add a supervisor')}
      description={department.name}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>{t('Save')}</button>
        </>
      )}
    >
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor="health-supervisor-name">{t('Supervisor name')}</label>
          <input id="health-supervisor-name" className="field" required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="health-supervisor-phones">{t('Phone numbers')}</label>
          <textarea id="health-supervisor-phones" className="field" rows={2} value={phones} onChange={(e) => setPhones(e.target.value)} />
          <p className="mt-1 text-xs text-surface-500">{t('One number per line.')}</p>
        </div>
        <div>
          <label className="label" htmlFor="health-supervisor-class">{t('Class or programme')}</label>
          <input id="health-supervisor-class" className="field" maxLength={160} value={classLabel} onChange={(e) => setClassLabel(e.target.value)} />
        </div>
        <fieldset>
          <legend className="label">{t('Supervision period')}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <input className="field" type="date" aria-label={t('Start date')} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <input className="field" type="date" aria-label={t('End date')} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </fieldset>
        <div>
          <label className="label" htmlFor="health-supervisor-schedule">{t('Days and rhythm')}</label>
          <input id="health-supervisor-schedule" className="field" maxLength={160} placeholder={t('e.g. 4 days a week, Monday to Thursday')} value={schedule} onChange={(e) => setSchedule(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="health-supervisor-note">{t('Notes')}</label>
          <textarea id="health-supervisor-note" className="field" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}

function CreateHospitalModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => Promise<void> }) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input: HealthHospitalInput = {
      nameFr: data.get('nameFr')?.toString().trim() ?? '',
      nameAr: data.get('nameAr')?.toString().trim() || null,
      type: data.get('type') as HealthHospitalInput['type'],
      region: data.get('region')?.toString().trim() ?? '',
      address: data.get('address')?.toString().trim() || null,
      imageUrl: data.get('imageUrl')?.toString().trim() || null,
      conventionDocUrl: data.get('conventionDocUrl')?.toString().trim() || null,
    };
    setBusy(true);
    setError(null);
    try {
      await apiCreateHealthHospital(input);
      await onCreated();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="create-health-hospital-title" className="max-h-[90vh] w-full max-w-xl overflow-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-surface-900">
        <header className="mb-4 flex items-center justify-between">
          <h2 id="create-health-hospital-title" className="text-lg font-bold">{t('Add hospital')}</h2>
          <button type="button" className="rounded-lg p-2 text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
        </header>
        <form className="space-y-3" onSubmit={(event) => void submit(event)}>
          <label className="block text-sm font-medium">{t('Name in French')}<input className="field mt-1" name="nameFr" required maxLength={180} /></label>
          <label className="block text-sm font-medium">{t('Name in Arabic')}<input className="field mt-1" name="nameAr" maxLength={180} dir="rtl" /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">{t('Hospital type')}
              <select className="field mt-1" name="type" required>
                <option value="CHU">{t('CHU')}</option>
                <option value="CHR">{t('CHR')}</option>
                <option value="Clinique">{t('Clinique')}</option>
              </select>
            </label>
            <label className="block text-sm font-medium">{t('Region')}<input className="field mt-1" name="region" required maxLength={120} /></label>
          </div>
          <label className="block text-sm font-medium">{t('Address')}<input className="field mt-1" name="address" maxLength={500} /></label>
          <label className="block text-sm font-medium">{t('Hospital image URL')}<input className="field mt-1" name="imageUrl" type="url" /></label>
          <fieldset className="space-y-3 rounded-xl border border-surface-200 p-3 dark:border-surface-700">
            <legend className="px-1 text-sm font-semibold">{t('Institutional clearance')}</legend>
            <label className="block text-sm font-medium">{t('Convention Cadre URL')}<input className="field mt-1" name="conventionDocUrl" type="url" /></label>
            <p className="text-xs text-surface-500">{t('The convention is automatically verified when a document is uploaded.')}</p>
          </fieldset>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy && <Loader2 size={15} className="animate-spin" />}{t('Save hospital')}</button>
          </div>
        </form>
      </section>
    </div>,
    modalHost(),
  );
}

function HospitalsStudentView() {
  const { t } = useI18n();
  const [placements, setPlacements] = useState<HealthPlacement[]>([]);
  const [applying, setApplying] = useState<{ hospital: HealthHospital; department: HealthDepartment } | null>(null);
  // One place at a time: a pending request or a held place closes the catalogue's buttons.
  const active = placements.find((placement) => placement.status === 'pending' || placement.status === 'accepted') ?? null;
  const latest = active ?? placements[0] ?? null;
  const [hospitals, setHospitals] = useState<HealthHospital[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [specialityFilter, setSpecialityFilter] = useState('all');

  const specialities = useMemo(() => {
    const set = new Set<string>();
    for (const h of hospitals) {
      for (const d of h.departments) {
        const name = d.name.trim();
        if (name) set.add(name);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [hospitals]);

  const filteredHospitals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hospitals.filter((h) => {
      if (specialityFilter !== 'all') {
        const hasSpec = h.departments.some(
          (d) => d.name.trim().toLowerCase() === specialityFilter.toLowerCase(),
        );
        if (!hasSpec) return false;
      }
      if (!q) return true;
      const matchesHospital =
        h.nameFr.toLowerCase().includes(q) ||
        (h.nameAr && h.nameAr.toLowerCase().includes(q)) ||
        h.region.toLowerCase().includes(q) ||
        (h.address && h.address.toLowerCase().includes(q)) ||
        h.type.toLowerCase().includes(q);
      const matchesSpeciality = h.departments.some(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          (d.nameAr && d.nameAr.toLowerCase().includes(q)),
      );
      return matchesHospital || matchesSpeciality;
    });
  }, [hospitals, search, specialityFilter]);

  const pagedHospitals = usePaged(filteredHospitals, 10);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, mine] = await Promise.all([apiListHealthHospitals(), apiListMyHealthPlacements()]);
      setHospitals(list);
      setPlacements(mine);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void reload(); }, []);

  return (
    <section className="space-y-4">
      {latest && <MyPlacementCard placement={latest} onChanged={() => void reload()} />}
      {applying && (
        <ApplyModal
          hospital={applying.hospital}
          department={applying.department}
          onClose={() => setApplying(null)}
          onDone={() => { setApplying(null); void reload(); }}
        />
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('Hospitals with internship places')}</h2>
          <p className="mt-1 text-sm text-surface-500">{t('Availability reflects the hospital agreement and the department capacity.')}</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void reload()} disabled={loading}><RefreshCw size={15} /> {t('Refresh availability')}</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {hospitals.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-64 flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search by hospital or speciality…')}
              className="field pl-9"
              aria-label={t('Search by hospital or speciality…')}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-600 dark:hover:text-surface-200"
                aria-label={t('Clear search')}
              >
                <X size={14} />
              </button>
            )}
          </div>
          {specialities.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="health-student-speciality-filter" className="sr-only">
                {t('Speciality')}
              </label>
              <select
                id="health-student-speciality-filter"
                value={specialityFilter}
                onChange={(e) => setSpecialityFilter(e.target.value)}
                className="field max-w-xs"
              >
                <option value="all">{t('All specialities')}</option>
                {specialities.map((spec) => (
                  <option key={spec} value={spec}>
                    {spec}
                  </option>
                ))}
              </select>
            </div>
          )}
          {(search || specialityFilter !== 'all') && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setSearch('');
                setSpecialityFilter('all');
              }}
            >
              <X size={14} /> {t('Clear filters')}
            </button>
          )}
        </div>
      )}
      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : hospitals.length === 0 ? (
        <div className="card py-12 text-center text-sm text-surface-500"><Building2 className="mx-auto mb-2" />{t('No hospitals are listed yet.')}</div>
      ) : filteredHospitals.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-12 text-center text-surface-500">
          <Building2 size={24} />
          <p className="text-sm font-medium">{t('No hospitals match your search.')}</p>
          <button
            type="button"
            className="btn-secondary mt-2"
            onClick={() => {
              setSearch('');
              setSpecialityFilter('all');
            }}
          >
            {t('Clear filters')}
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {pagedHospitals.rows.map((hospital) => (
            <HospitalStudentCard
              key={hospital.id}
              hospital={hospital}
              canApply={!active}
              onApply={(department) => setApplying({ hospital, department })}
              activeSearch={search}
              activeSpeciality={specialityFilter}
            />
          ))}
        </div>
      )}
      {!loading && !error && filteredHospitals.length > 0 && <Pager paged={pagedHospitals} />}
    </section>
  );
}

function HospitalStudentCard({
  hospital,
  canApply,
  onApply,
  activeSearch,
  activeSpeciality,
}: {
  hospital: HealthHospital;
  canApply: boolean;
  onApply: (department: HealthDepartment) => void;
  activeSearch?: string;
  activeSpeciality?: string;
}) {
  const { t } = useI18n();
  const conventionMissing = !hospital.isInstitutionallyApproved ||
    hospital.departments.some((department) =>
      department.missingClearances?.some((item) => item.includes('Convention Hospitalière')),
    );
  return (
    <article className="card space-y-4">
      <HospitalImage imageUrl={hospital.imageUrl} name={hospital.nameFr} className="h-40 w-full rounded-lg" />
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"><Building2 size={20} /></span>
          <div>
            <h3 className="font-semibold">{hospital.nameFr}</h3>
            {hospital.nameAr && <p className="text-sm text-surface-500" dir="rtl">{hospital.nameAr}</p>}
            <p className="mt-1 text-sm text-surface-500">{hospital.region} · {hospital.type}{hospital.address ? ` · ${hospital.address}` : ''}</p>
          </div>
        </div>
        <StatusPill good={!conventionMissing} label={conventionMissing ? t('Hospital agreement missing') : t('Agreement active')} />
      </header>
      {hospital.departments.length === 0 ? (
        <p className="text-sm text-surface-500">{t('No departments listed.')}</p>
      ) : (
        <div className="space-y-2">
          {hospital.departments.map((department) => {
            const q = activeSearch?.trim().toLowerCase();
            const isMatch = Boolean(
              (q && (department.name.toLowerCase().includes(q) || (department.nameAr && department.nameAr.toLowerCase().includes(q)))) ||
              (activeSpeciality && activeSpeciality !== 'all' && department.name.toLowerCase() === activeSpeciality.toLowerCase()),
            );
            return (
              <DepartmentStudentRow
                key={department.id}
                department={department}
                canApply={canApply}
                onApply={() => onApply(department)}
                highlight={isMatch}
              />
            );
          })}
        </div>
      )}
    </article>
  );
}

function HospitalImage({ imageUrl, name, className }: { imageUrl: string | null; name: string; className: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [imageUrl]);
  return (
    <span className={`inline-flex items-center justify-center overflow-hidden bg-surface-100 text-brand-600 dark:bg-surface-800 ${className}`}>
      {imageUrl && !failed
        ? <img src={imageUrl} alt={name} className="h-full w-full object-cover" onError={() => setFailed(true)} />
        : <Building2 size={24} aria-label={name} />}
    </span>
  );
}

function DepartmentStudentRow({
  department,
  canApply,
  onApply,
  highlight = false,
}: {
  department: HealthDepartment;
  canApply: boolean;
  onApply: () => void;
  highlight?: boolean;
}) {
  const { t } = useI18n();
  const missing = department.missingClearances ?? [];
  const available = department.isAvailableForApply === true;
  const status = available
    ? t('Available')
    : missing.some((item) => item.includes('Convention'))
      ? t('Unavailable — hospital agreement missing')
      : missing.some((item) => item.includes('Quota DRS'))
        ? t('Pending — DRS regional quota')
      : t('Pending — department approval or capacity');
  const title = !available
    ? missing.map((item) => t(clearanceLabel(item))).join('\n')
    : canApply ? '' : t('You already hold a place.');
  const availablePlaces = Math.max(0, department.maxQuota - department.currentEnrolled);
  return (
    <details className={`rounded-lg border p-3 ${
      highlight
        ? 'border-brand-400 bg-brand-50/50 dark:border-brand-500 dark:bg-brand-500/10'
        : 'border-surface-200 dark:border-surface-800'
    }`}>
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 font-medium">
          {department.name}
          {/* Visible without opening the row: places are what a student looks for (feedback #45). */}
          <span className={`ml-2 text-xs font-normal ${availablePlaces > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-surface-400'}`}>
            {availablePlaces > 0 ? t('{n} place(s) left', { n: availablePlaces }) : t('Full')}
          </span>
        </span>
        <StatusPill good={available} tone={available ? 'good' : missing.some((item) => item.includes('Convention')) ? 'hospital' : missing.some((item) => item.includes('Chef') || item.includes('Quota')) ? 'department' : 'health'} label={status} />
        </span>
      </summary>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 pt-3 dark:border-surface-800">
        <p className="text-sm text-surface-500">{t('{available} of {quota} places available', { available: availablePlaces, quota: department.maxQuota })}</p>
        <button
          type="button"
          disabled={!available || !canApply}
          title={title || undefined}
          onClick={onApply}
          className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('Take this place')}
        </button>
      </div>
      {!available && missing.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-surface-500">
          {missing.map((item) => <li key={item}>{t(clearanceLabel(item))}</li>)}
        </ul>
      )}
      {available && <p className="mt-2 flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={13} /> {canApply ? t('All authorisations are valid: you can take a place.') : t('You already hold a place.')}</p>}
      {!available && missing.length === 0 && <p className="mt-2 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><ShieldAlert size={13} /> {t('Availability could not be confirmed.')}</p>}
    </details>
  );
}

function ApplyModal({
  hospital,
  department,
  onClose,
  onDone,
}: {
  hospital: HealthHospital;
  department: HealthDepartment;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [motivation, setMotivation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiApplyHealthPlacement({ hospitalId: hospital.id, departmentId: department.id, motivation: motivation.trim() || null });
      toast(t('Place taken'), 'success');
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={submit}
      title={t('Take this place?')}
      description={`${hospital.nameFr} · ${department.name}`}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{t('Take this place')}</button>
        </>
      )}
    >
      <div className="space-y-3">
        <p className="text-sm text-surface-500">{t('The place is yours at once and the department has one place fewer. You can hold one place at a time and give it back until the stage starts.')}</p>
        <div>
          <label className="label" htmlFor="health-apply-motivation">{t('Motivation (optional)')}</label>
          <textarea id="health-apply-motivation" className="field" rows={4} maxLength={2000} value={motivation} onChange={(e) => setMotivation(e.target.value)} />
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}

function StatusPill({
  good,
  label,
  tone,
}: {
  good: boolean;
  label: string;
  tone?: 'good' | 'hospital' | 'department' | 'health';
}) {
  const toneClass = tone === 'hospital'
    ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'
    : tone === 'department'
      ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300'
      : tone === 'health'
        ? 'bg-orange-50 text-orange-800 dark:bg-orange-500/10 dark:text-orange-300'
        : good
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
          : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${toneClass}`}>
      {good ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
      {label}
    </span>
  );
}
