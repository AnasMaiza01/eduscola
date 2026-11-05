import { FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, ChevronDown, Download, ExternalLink, Hospital, Loader2, Plus, RefreshCw, ShieldAlert, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import {
  apiDownloadHealthDepartmentAuthorization,
  apiDownloadHealthHospitalConvention,
  apiCreateHealthDepartment,
  apiCreateHealthHospital,
  apiDeleteHealthDepartment,
  apiDeleteHealthHospital,
  apiListHealthHospitals,
  apiGetHealthRegionalQuotas,
  apiUploadHealthDepartmentAuthorization,
  apiUploadHealthHospitalConvention,
  apiSeedTunisiaHealthHospitals,
  apiSetHealthRegionalQuota,
  apiUpdateHealthDepartment,
  apiUpdateHealthHospital,
  HealthDepartment,
  HealthHospital,
  HealthHospitalInput,
  HealthRegionalQuota,
} from '../../api';
import { ConfirmModal, modalHost } from '../../components/ui/Modal';
import { Pager, usePaged } from '../../components/ui/Pager';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { translate } from '../../i18n/runtime';
import { useAuth } from '../../auth';
import { HealthPluginLayout } from './HealthPluginLayout';

export function HealthHospitalsPage() {
  const { user } = useAuth();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  return <HealthPluginLayout>{isStaff ? <HospitalsAdminView canConfigureDRS={user?.role === 'Admin'} /> : <HospitalsStudentView />}</HealthPluginLayout>;
}

function HospitalsAdminView({ canConfigureDRS }: { canConfigureDRS: boolean }) {
  const { t } = useI18n();
  const [hospitals, setHospitals] = useState<HealthHospital[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const pagedHospitals = usePaged(hospitals, 10);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setHospitals(await apiListHealthHospitals());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void reload(); }, []);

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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('Hospital management')}</h2>
          <p className="mt-1 text-sm text-surface-500">{t('Hospitals and departments remain unavailable until each clearance gate is approved.')}</p>
        </div>
        <button type="button" className="btn-primary" onClick={() => setShowCreate(true)}>
          <Plus size={16} /> {t('Add hospital')}
        </button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {hospitals.length > 0 && (
        <RegionalQuotaManager
          regions={[...new Set(hospitals.map((hospital) => hospital.region))].sort()}
          canConfigure={canConfigureDRS}
        />
      )}
      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : error ? null : hospitals.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 py-12 text-center">
          <Hospital className="text-brand-600" size={28} />
          <p className="text-sm text-surface-600 dark:text-surface-300">{t("Aucun hôpital n'est configuré pour cet établissement.")}</p>
          <button type="button" className="btn-primary" onClick={() => void seedPresets()} disabled={seeding}>
            {seeding && <Loader2 size={15} className="animate-spin" />}
            {t('Load Tunisian university hospitals')}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {pagedHospitals.rows.map((hospital) => (
            <HospitalAdminCard key={hospital.id} hospital={hospital} onChanged={reload} />
          ))}
          <Pager paged={pagedHospitals} />
        </div>
      )}
      {showCreate && <CreateHospitalModal onClose={() => setShowCreate(false)} onCreated={async () => { setShowCreate(false); await reload(); }} />}
    </section>
  );
}

function RegionalQuotaManager({ regions, canConfigure }: { regions: string[]; canConfigure: boolean }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [quotas, setQuotas] = useState<HealthRegionalQuota[]>([]);
  const [caps, setCaps] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [savingRegion, setSavingRegion] = useState<string | null>(null);
  const regionKey = regions.join('\u0000');

  async function reload() {
    try {
      const next = await apiGetHealthRegionalQuotas();
      setQuotas(next);
      setCaps(Object.fromEntries(next.map((quota) => [quota.region, quota.maxQuota?.toString() ?? ''])));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => { void reload(); }, [regionKey]);

  async function save(region: string) {
    const cap = Number(caps[region]);
    const quota = quotas.find((item) => item.region === region);
    if (!Number.isSafeInteger(cap) || cap < (quota?.allocatedQuota ?? 0)) {
      setError(t('Regional quota must be at least the assigned department places.'));
      return;
    }
    setSavingRegion(region);
    setError(null);
    try {
      await apiSetHealthRegionalQuota(region, cap);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingRegion(null);
    }
  }

  const rows = [...new Set([...regions, ...quotas.map((quota) => quota.region)])].sort();
  return (
    <section className="card p-0">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 p-4 text-left"
        aria-expanded={expanded}
        aria-controls="health-drs-regional-caps"
        onClick={() => setExpanded((value) => !value)}
      >
        <span>
          <span className="block font-semibold">{t('DRS regional caps')}</span>
          <span className="mt-1 block text-sm text-surface-500">{t('Set each regional limit according to the current DRS decision. Department quotas cannot exceed this cap.')}</span>
        </span>
        <ChevronDown size={18} className={`shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>
      {expanded && (
        <div id="health-drs-regional-caps" className="space-y-3 border-t border-surface-200 p-4 dark:border-surface-800">
          {!canConfigure && <p className="text-xs text-surface-500">{t('Only tenant admins can configure DRS caps.')}</p>}
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
          <div className="space-y-2">
            {rows.map((region) => {
              const quota = quotas.find((item) => item.region === region);
              return (
                <div key={region} className="flex flex-wrap items-center gap-3 rounded-lg border border-surface-200 p-3 dark:border-surface-800">
                  <span className="min-w-24 font-medium">{region}</span>
                  <span className="text-sm text-surface-500">
                    {t('{allocated} places assigned', { allocated: quota?.allocatedQuota ?? 0 })}
                  </span>
                  <label className="ml-auto flex items-center gap-2 text-sm">
                    <span>{t('DRS regional cap')}</span>
                    <input
                      className="field w-24"
                      type="number"
                      min={quota?.allocatedQuota ?? 0}
                      step="1"
                      value={caps[region] ?? ''}
                      placeholder={t('Not configured')}
                      disabled={!canConfigure || savingRegion === region}
                      onChange={(event) => setCaps((current) => ({ ...current, [region]: event.target.value }))}
                      aria-label={`${t('DRS regional cap')}: ${region}`}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={!canConfigure || savingRegion === region || caps[region] === ''}
                    onClick={() => void save(region)}
                  >
                    {savingRegion === region && <Loader2 size={14} className="animate-spin" />}
                    {t('Save DRS cap')}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function HospitalAdminCard({ hospital, onChanged }: { hospital: HealthHospital; onChanged: () => Promise<void> }) {
  const { t } = useI18n();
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

  async function updateDepartment(department: HealthDepartment, patch: { isChefApproved?: boolean; maxQuota?: number }) {
    setBusy(true);
    setError(null);
    try {
      await apiUpdateHealthDepartment(hospital.id, department.id, patch);
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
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
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleInstitutionalApproval(approved: boolean) {
    setBusy(true);
    setError(null);
    try {
      await apiUpdateHealthHospital(hospital.id, { isInstitutionallyApproved: approved });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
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
      setError((e as Error).message);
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
      setError((e as Error).message);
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

  return (
    <details className="card p-0">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <HospitalImage imageUrl={hospital.imageUrl} name={hospital.nameFr} className="h-14 w-20 shrink-0 rounded-lg" />
          <div>
            <h3 className="font-semibold">{hospital.nameFr}</h3>
            <p className="text-sm text-surface-500">{hospital.region} · {hospital.type}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <StatusPill good={hospital.isInstitutionallyApproved} label={hospital.isInstitutionallyApproved ? t('Institutionally approved') : t('Convention approval required')} />
          <button
            type="button"
            className="inline-flex items-center gap-1 text-sm font-medium text-red-600 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy || hospital.departments.some((department) => department.currentEnrolled > 0)}
            title={hospital.departments.some((department) => department.currentEnrolled > 0) ? t('A hospital with active placements cannot be deleted.') : t('Remove hospital')}
            aria-label={`${t('Remove hospital')}: ${hospital.nameFr}`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setConfirmDelete(true);
            }}
          >
            <Trash2 size={14} /> {t('Remove hospital')}
          </button>
        </div>
      </summary>
      <div className="space-y-4 border-t border-surface-200 p-4 dark:border-surface-800">
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="grid gap-3 text-sm sm:grid-cols-2">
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
                accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.csv,.xls,.xlsx,.ods,.ppt,.pptx,.odp,.jpg,.jpeg,.png,.gif,.webp,.tif,.tiff,.bmp,.heic,.heif"
                className="hidden"
                disabled={uploadingConvention}
                onChange={(event) => { void uploadConvention(event.target.files?.[0]); event.target.value = ''; }}
              />
            </label>
          </div>
          <div>
            <p className="text-surface-500">{t('Convention expires')}</p>
            <p className="font-medium">{hospital.conventionExpiresAt ? new Date(hospital.conventionExpiresAt).toLocaleDateString() : '—'}</p>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={hospital.isInstitutionallyApproved} disabled={busy || !hospital.conventionDocFilename || !hospital.conventionExpiresAt || new Date(hospital.conventionExpiresAt) <= new Date()} onChange={(event) => void toggleInstitutionalApproval(event.target.checked)} />
          {t('University has verified the active convention')}
        </label>

        <div className="space-y-3">
          <h4 className="font-semibold">{t('Departments')}</h4>
          {hospital.departments.map((department) => (
            <DepartmentAdminRow
              key={department.id}
              department={department}
              busy={busy}
              onUpdate={(patch) => updateDepartment(department, patch)}
              onUpload={(file) => uploadDepartmentAuthorization(department.id, file)}
              onDownload={() => downloadDepartmentAuthorization(department)}
              onDelete={() => deleteDepartment(department)}
            />
          ))}
          <form onSubmit={(event) => void addDepartment(event)} className="flex flex-wrap gap-2">
            <input className="field min-w-48 flex-1" value={departmentName} onChange={(event) => setDepartmentName(event.target.value)} placeholder={t('Department name')} />
            <input className="field w-28" type="number" min="0" value={departmentQuota} onChange={(event) => setDepartmentQuota(event.target.value)} aria-label={t('Max places')} />
            <button type="submit" className="btn-secondary" disabled={busy || !departmentName.trim()}><Plus size={15} /> {t('Add department')}</button>
          </form>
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
  busy,
  onUpdate,
  onUpload,
  onDownload,
  onDelete,
}: {
  department: HealthDepartment;
  busy: boolean;
  onUpdate: (patch: { isChefApproved?: boolean; maxQuota?: number }) => Promise<void>;
  onUpload: (file: File) => Promise<void>;
  onDownload: () => Promise<void>;
  onDelete: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [quota, setQuota] = useState(String(department.maxQuota));
  const [uploading, setUploading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setQuota(String(department.maxQuota)), [department.maxQuota]);

  async function saveQuota() {
    const value = Number(quota);
    if (Number.isInteger(value) && value >= 0 && value !== department.maxQuota) await onUpdate({ maxQuota: value });
  }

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
    <div className="grid gap-3 rounded-lg border border-surface-200 p-3 sm:grid-cols-[1fr_auto_auto] sm:items-center dark:border-surface-800">
      <div>
        <p className="font-medium">{department.name}</p>
        <p className="text-xs text-surface-500">{department.chefDeServiceName ?? t('Head of department not set')}</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <span>{t('Max places')}</span>
        <input
          className="field w-24"
          type="number"
          min="0"
          value={quota}
          disabled={busy}
          onChange={(event) => setQuota(event.target.value)}
          onBlur={() => void saveQuota()}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void saveQuota(); } }}
          aria-label={`${t('Max places')}: ${department.name}`}
        />
      </label>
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
            accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.csv,.xls,.xlsx,.ods,.ppt,.pptx,.odp,.jpg,.jpeg,.png,.gif,.webp,.tif,.tiff,.bmp,.heic,.heif"
            className="hidden"
            disabled={busy || uploading}
            onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }}
          />
        </label>
      </div>
    </div>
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

function CreateHospitalModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => Promise<void> }) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const expiry = data.get('conventionExpiresAt')?.toString() ?? '';
    const input: HealthHospitalInput = {
      nameFr: data.get('nameFr')?.toString().trim() ?? '',
      nameAr: data.get('nameAr')?.toString().trim() || null,
      type: data.get('type') as HealthHospitalInput['type'],
      region: data.get('region')?.toString().trim() ?? '',
      address: data.get('address')?.toString().trim() || null,
      imageUrl: data.get('imageUrl')?.toString().trim() || null,
      conventionDocUrl: data.get('conventionDocUrl')?.toString().trim() || null,
      conventionExpiresAt: expiry ? new Date(`${expiry}T23:59:59.999Z`).toISOString() : null,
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
            <label className="block text-sm font-medium">{t('Convention expires')}<input className="field mt-1" name="conventionExpiresAt" type="date" /></label>
            <p className="text-xs text-surface-500">{t('The hospital remains locked until an Admin verifies the document and enables approval.')}</p>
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
  const [hospitals, setHospitals] = useState<HealthHospital[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pagedHospitals = usePaged(hospitals, 10);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setHospitals(await apiListHealthHospitals());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void reload(); }, []);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('Hospitals open to internship applications')}</h2>
          <p className="mt-1 text-sm text-surface-500">{t('Availability reflects the hospital agreement, department capacity and your verified health file.')}</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void reload()} disabled={loading}><RefreshCw size={15} /> {t('Refresh availability')}</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : hospitals.length === 0 ? (
        <div className="card py-12 text-center text-sm text-surface-500"><Hospital className="mx-auto mb-2" />{t('No hospitals are listed yet.')}</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {pagedHospitals.rows.map((hospital) => <HospitalStudentCard key={hospital.id} hospital={hospital} />)}
        </div>
      )}
      {!loading && !error && <Pager paged={pagedHospitals} />}
    </section>
  );
}

function HospitalStudentCard({ hospital }: { hospital: HealthHospital }) {
  const { t } = useI18n();
  const conventionMissing = !hospital.isInstitutionallyApproved ||
    !hospital.conventionExpiresAt ||
    new Date(hospital.conventionExpiresAt).getTime() <= Date.now() ||
    hospital.departments.some((department) =>
      department.missingClearances?.some((item) => item.includes('Convention Hospitalière')),
    );
  return (
    <article className="card space-y-4">
      <HospitalImage imageUrl={hospital.imageUrl} name={hospital.nameFr} className="h-40 w-full rounded-lg" />
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"><Hospital size={20} /></span>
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
          {hospital.departments.map((department) => (
            <DepartmentStudentRow key={department.id} department={department} />
          ))}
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
        : <Hospital size={24} aria-label={name} />}
    </span>
  );
}

function DepartmentStudentRow({ department }: { department: HealthDepartment }) {
  const { t } = useI18n();
  const missing = department.missingClearances ?? [];
  const available = department.isAvailableForApply === true;
  const status = available
    ? t('Available')
    : missing.some((item) => item.includes('Convention'))
      ? t('Unavailable — hospital agreement missing')
      : missing.some((item) => item.includes('Quota DRS'))
        ? t('Pending — DRS regional quota')
      : missing.some((item) => item.includes('Chef') || item.includes('Quota'))
        ? t('Pending — department approval or capacity')
        : t('Health file / insurance not compliant');
  const title = [
    ...missing.map((item) => t(clearanceLabel(item))),
    t('Applications open during the internship registration period.'),
  ].join('\n');
  const availablePlaces = Math.max(0, department.maxQuota - department.currentEnrolled);
  return (
    <details className="rounded-lg border border-surface-200 p-3 dark:border-surface-800">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{department.name}</span>
        <StatusPill good={available} tone={available ? 'good' : missing.some((item) => item.includes('Convention')) ? 'hospital' : missing.some((item) => item.includes('Chef') || item.includes('Quota')) ? 'department' : 'health'} label={status} />
      </summary>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 pt-3 dark:border-surface-800">
        <p className="text-sm text-surface-500">{t('{available} of {quota} places available', { available: availablePlaces, quota: department.maxQuota })}</p>
        <button
          type="button"
          disabled
          title={title}
          aria-label={`${t('Apply')}: ${title}`}
          className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white opacity-50"
        >
          {t('Apply')}
        </button>
      </div>
      {!available && missing.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-surface-500">
          {missing.map((item) => <li key={item}>{t(clearanceLabel(item))}</li>)}
        </ul>
      )}
      {available && <p className="mt-2 flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={13} /> {t('All clearance gates are valid; application submission is not enabled yet.')}</p>}
      {!available && missing.length === 0 && <p className="mt-2 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><ShieldAlert size={13} /> {t('Availability could not be confirmed.')}</p>}
    </details>
  );
}

function clearanceLabel(item: string): TranslationKey {
  if (item.includes('Convention Hospitalière')) return msg('Hospital framework convention missing or expired');
  if (item.includes('Accord Chef de Service')) return msg('Head of department approval pending');
  if (item.includes('Quota DRS')) return msg('DRS regional quota missing or exceeded');
  if (item.includes('Quota')) return msg('Department quota reached');
  if (item.includes('Assurance RC Stage')) return msg('Civil liability insurance is not compliant');
  if (item.includes('Carnet de vaccination')) return msg('Vaccination or medical fitness document missing');
  return msg('Student health file is not verified');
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

async function approvalDocumentInput(file: File) {
  return {
    filename: file.name,
    dataBase64: await readAsBase64(file),
  };
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error(translate(msg('Failed to read file'))));
    reader.readAsDataURL(file);
  });
}
