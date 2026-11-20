import { FormEvent, useState } from 'react';
import { Check, Copy, Loader2, Users } from 'lucide-react';
import { CreateTenantInput, CreateTenantResult, createTenant } from '../api';
import { ErrorNote, Modal, schoolCode } from '../ui';

const ORG_TYPES = [
  'university',
  'faculty',
  'school',
  'training_center',
  'institute',
  'college',
  'language_school',
  'online_academy',
  'research_center',
  'other',
] as const;

const LANGUAGES = ['en', 'fr'] as const;

// ISO 3166-1 alpha-2 — mirrored by hand from packages/contracts/src/registration.ts
// (this SPA deliberately does not import the contracts package).
const ISO_COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO ' +
  'FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE ' +
  'JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO ' +
  'MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW ' +
  'PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM ' +
  'TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

/**
 * Provision a brand-new organisation + its first Admin as a super admin.
 * Reuses the same control-plane path as self-service registration; the gateway
 * generates the temporary password, returns it ONCE here, and best-effort
 * emails it to the prospect. `initial` pre-fills the form (used when creating
 * from a lead).
 */
export function CreateTenantModal({
  initial,
  onClose,
  onCreated,
}: {
  initial?: Partial<CreateTenantInput>;
  onClose: () => void;
  /** Fired once the tenant is provisioned (before the password panel is
   *  dismissed), so callers can react while the modal stays open. */
  onCreated?: (result: CreateTenantResult) => void;
}) {
  const [form, setForm] = useState<CreateTenantInput>({
    tenantName: initial?.tenantName ?? '',
    tenantCode: initial?.tenantCode ?? '',
    email: initial?.email ?? '',
    userFullName: initial?.userFullName ?? '',
    phone: initial?.phone ?? '',
    orgType: initial?.orgType ?? '',
    country: initial?.country ?? '',
    language: initial?.language ?? '',
    contactPerson: initial?.contactPerson ?? '',
  });
  const [result, setResult] = useState<CreateTenantResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  function set<K extends keyof CreateTenantInput>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload: CreateTenantInput = {
        tenantName: form.tenantName.trim(),
        tenantCode: schoolCode(form.tenantCode.trim().toLowerCase()),
        email: form.email.trim().toLowerCase(),
        ...(form.userFullName?.trim() ? { userFullName: form.userFullName.trim() } : {}),
        ...(form.phone?.trim() ? { phone: form.phone.trim() } : {}),
        ...(form.orgType ? { orgType: form.orgType } : {}),
        ...(form.country ? { country: form.country } : {}),
        ...(form.language ? { language: form.language } : {}),
        ...(form.contactPerson?.trim() ? { contactPerson: form.contactPerson.trim() } : {}),
      };
      const result = await createTenant(payload);
      setResult(result);
      onCreated?.(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <Modal title="Client created" onClose={onClose}>
        <div className="space-y-3">
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3">
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-800">
              <Check size={16} /> {result.name} ({schoolCode(result.code)}) is live.
            </p>
            <p className="mt-1 text-sm text-emerald-700">
              Its Admin is <span className="font-semibold">{result.adminEmail}</span>.
            </p>
            <p className="mt-1 text-sm text-emerald-700">
              Sign-in URL: <a className="font-semibold underline" href={result.loginUrl} target="_blank" rel="noreferrer">{result.loginUrl}</a>
              {result.emailed ? ' (included in the email).' : ''}
            </p>
          </div>

          {/* Null only when the account already existed AND rotating its password
              failed: it keeps its old one, so a temporary one here would not work. */}
          {result.temporaryPassword === null ? (
            <div className="rounded-xl border border-navy-200 bg-navy-50 p-3">
              <p className="text-sm font-medium text-navy-800">
                This address already had an EduScola account — it was added to the new school as its Admin, but its password could not be reset.
              </p>
              <p className="mt-1 text-sm text-navy-700">
                They sign in with the one they already use (the email links them to "Forgot password" if they don't remember it), then pick{' '}
                <span className="font-semibold">{result.name}</span> from the school switcher in the header.
                {result.emailed ? ' They have been emailed to that effect.' : ' The email failed, so tell them yourself.'}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
              {result.attachedExisting && (
                <p className="mb-2 text-sm text-amber-800">
                  This address already had an EduScola account: this password <span className="font-semibold">replaces its previous one</span> for all their schools.
                </p>
              )}
              <p className="mb-2 text-sm font-medium text-amber-800">
                Temporary password — shown only once. {result.emailed ? 'It was also emailed to the prospect.' : 'The email failed, so share it manually.'}
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 break-all rounded bg-white px-2 py-1.5 font-mono text-sm">{result.temporaryPassword}</code>
                <button
                  className="btn-secondary shrink-0"
                  onClick={() => {
                    navigator.clipboard.writeText(result.temporaryPassword ?? '').catch(() => {});
                    setCopied(true);
                  }}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="mt-2 text-xs text-amber-700">
                The prospect signs in at <code>{schoolCode(result.code)}.&lt;domain&gt;/login</code> and should change it immediately.
              </p>
            </div>
          )}

          <div className="mt-5 flex justify-end">
            <button className="btn-primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Create a client" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Organisation name</span>
              <input className="field" value={form.tenantName} onChange={(e) => set('tenantName', e.target.value)} required autoFocus />
            </label>
          </div>
          <div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Client code</span>
              <input
                className="field font-mono"
                value={form.tenantCode}
                onChange={(e) => set('tenantCode', schoolCode(e.target.value.toLowerCase()))}
                placeholder="my-school"
                required
              />
              <span className="mt-1 block text-xs text-surface-400">Lowercase letters, digits, hyphens — used for the login subdomain.</span>
            </label>
          </div>
          <div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Admin email</span>
              <input className="field" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} required />
            </label>
          </div>
          <div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Admin full name</span>
              <input className="field" value={form.userFullName ?? ''} onChange={(e) => set('userFullName', e.target.value)} />
            </label>
          </div>
          <div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Phone</span>
              <input className="field" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
            </label>
          </div>
          <div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Organisation type</span>
              <select className="field" value={form.orgType ?? ''} onChange={(e) => set('orgType', e.target.value)}>
                <option value="">—</option>
                {ORG_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Country</span>
              <select className="field" value={form.country ?? ''} onChange={(e) => set('country', e.target.value)}>
                <option value="">—</option>
                {ISO_COUNTRY_CODES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-700">Default language</span>
              <select className="field capitalize" value={form.language ?? ''} onChange={(e) => set('language', e.target.value)}>
                <option value="">—</option>
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {error && <ErrorNote message={error} />}

        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Users size={15} />} Create client
          </button>
        </div>
      </form>
    </Modal>
  );
}
