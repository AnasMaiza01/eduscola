import { useState, FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { apiCreateSchool, apiSwitchSchool, landAfterSchoolSwitch } from '../api';
import { useI18n } from '../i18n';
import {
  ORG_TYPE_OPTIONS,
  LANGUAGE_OPTIONS,
  countryOptions,
  detectTimezone,
  toCode,
  codeError,
  typedCode,
} from '../registration-options';
import { Modal } from './ui/Modal';

/**
 * Create ANOTHER organisation from inside the app.
 *
 * Deliberately shorter than the public registration wizard: that one has three
 * steps because it also creates a person (credentials, profile, consent). Here
 * the person already exists and is signed in, so all that is left is the
 * organisation itself — one step, two required fields.
 *
 * On success it switches the session into the new organisation, which is what
 * makes this feel like "create and go" rather than "file a form and wait": the
 * whole point of the change is that nobody has to approve it.
 */
export function CreateSchoolModal({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [orgType, setOrgType] = useState('');
  const [country, setCountry] = useState('');
  const [language, setLanguage] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The code is proposed from the name until the user takes it over — same
  // behaviour as the registration wizard, so the same name yields the same code
  // whichever door you came through.
  function onNameChange(v: string) {
    setName(v);
    if (!codeEdited) setCode(toCode(v));
  }

  const normalizedCode = typedCode(code.trim());
  const codeProblem = normalizedCode ? codeError(normalizedCode) : null;
  const valid = name.trim().length > 0 && !codeError(normalizedCode);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { tenantId } = await apiCreateSchool({
        tenantName: name.trim(),
        tenantCode: normalizedCode,
        timezone: detectTimezone(),
        ...(orgType ? { orgType } : {}),
        ...(country ? { country } : {}),
        ...(language ? { language } : {}),
      });
      // Move into it. A JWT names exactly one school, so this mints a new token
      // and then navigates — on a subdomain deployment that also changes host,
      // which is why nothing is rendered in place afterwards.
      const user = await apiSwitchSchool(tenantId);
      landAfterSchoolSwitch(user);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={t('Create an organization')}
      description={t('You will be its administrator. It starts on the Starter plan.')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={!valid || saving}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : null}
            {saving ? t('Creating…') : t('Create organization')}
          </button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
          <input className="field" value={name} onChange={(e) => onNameChange(e.target.value)} required autoFocus />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Code')}</label>
          <input
            className="field"
            value={code}
            onChange={(e) => {
              setCodeEdited(true);
              setCode(typedCode(e.target.value));
            }}
            required
          />
          {codeProblem ? (
            <p className="mt-1 text-xs text-red-600">{t(codeProblem)}</p>
          ) : (
            <p className="mt-1 text-xs text-surface-400">
              {t('Used in the address and cannot be changed later.')}
            </p>
          )}
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Type')}</label>
          <select className="field" value={orgType} onChange={(e) => setOrgType(e.target.value)}>
            <option value="">—</option>
            {ORG_TYPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{t(o.label)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Country')}</label>
          <select className="field" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">—</option>
            {countryOptions(lang).map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Language')}</label>
          <select className="field" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="">—</option>
            {LANGUAGE_OPTIONS.map((l) => (
              <option key={l.value} value={l.value}>{t(l.label)}</option>
            ))}
          </select>
        </div>
      </div>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}
