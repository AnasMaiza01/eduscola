import { useCallback, useEffect, useState } from 'react';
import { Loader2, Lock, Save } from 'lucide-react';
import { useI18n, msg, type TranslationKey } from '../../i18n';
import { useToast } from '../../toast';
import {
  apiSetStagesPermissions, apiStagesPermissions, STAGES_PERMISSION_KEYS,
  type StagesPermission, type StagesRoleGrant,
} from '../../api';
import { useStagesAccess } from './stages-access';

/** What each permission lets a role do (labels only; the gateway enforces). */
const PERMISSION_LABEL: Record<StagesPermission, TranslationKey> = {
  'stages.dossier.own': msg('Manage my own internship file'),
  'stages.journal.write': msg('Write my daily journal'),
  'stages.encadrement.propose': msg('Propose a supervision'),
  'stages.encadrement.manage': msg('Follow the students I supervise'),
  'stages.autorisation.give': msg('Give defense and report authorizations'),
  'stages.journal.validate': msg('Validate journal entries and milestones'),
  'stages.documents.validate': msg('Validate internship documents'),
  'stages.encadrement.validate': msg('Validate supervisions and quotas'),
  'stages.soutenance.plan': msg('Plan defenses and juries'),
  'stages.pv.note': msg('Grade on a defense report (as a juror)'),
  'stages.pv.validate': msg('Validate, lock and reopen defense reports'),
  'stages.config.manage': msg('Configure the internships module'),
  'stages.stagiaire.view': msg('Follow my intern (company supervisor)'),
};

/**
 * Settings › Permissions: which `stages.*` permission each of the school's
 * roles holds. A role never configured shows its installation default. A
 * permission is only ever half of a decision — the person must also be related
 * to the file (its student, supervisor, company supervisor, or a juror).
 */
export function StagesPermissionsAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const { refresh } = useStagesAccess();
  const [roles, setRoles] = useState<StagesRoleGrant[] | null>(null);
  const [draft, setDraft] = useState<Record<string, StagesPermission[]>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await apiStagesPermissions();
      setRoles(list);
      setDraft(Object.fromEntries(list.map((r) => [r.roleId, r.permissions])));
    } catch (e) {
      toast((e as Error).message, 'error');
      setRoles([]);
    }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const toggle = (roleId: string, p: StagesPermission) =>
    setDraft((d) => ({ ...d, [roleId]: d[roleId]?.includes(p) ? d[roleId].filter((x) => x !== p) : [...(d[roleId] ?? []), p] }));
  const dirty = (r: StagesRoleGrant) => [...(draft[r.roleId] ?? [])].sort().join() !== [...r.permissions].sort().join();

  async function save(r: StagesRoleGrant) {
    setSaving(r.roleId);
    try {
      const next = await apiSetStagesPermissions(r.roleId, draft[r.roleId] ?? []);
      setRoles((list) => (list ?? []).map((x) => (x.roleId === r.roleId ? next : x)));
      toast(t('Permissions saved'), 'success');
      void refresh();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(null);
    }
  }

  if (!roles) return <div className="flex justify-center p-8"><Loader2 className="animate-spin text-surface-400" aria-label={t('Loading the permissions')} /></div>;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[17px] font-semibold">{t('Permissions')}</h2>
        <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">
          {t('Choose what each role may do in the internships module. A permission applies only to the files the person is related to.')}
        </p>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-surface-200 bg-white dark:border-surface-700 dark:bg-surface-900">
        <table className="min-w-full text-sm">
          <caption className="sr-only">{t('Permissions by role')}</caption>
          <thead>
            <tr className="border-b border-surface-200 text-left dark:border-surface-700">
              <th scope="col" className="px-4 py-3 font-semibold">{t('Permission')}</th>
              {roles.map((r) => (
                <th key={r.roleId} scope="col" className="px-3 py-3 text-center font-semibold">
                  <span className="block">{r.roleName}</span>
                  {!r.unrestricted && !r.stored && <span className="block text-[13px] font-normal text-surface-500">{t('Default')}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {STAGES_PERMISSION_KEYS.map((p) => (
              <tr key={p} className="border-b border-surface-100 last:border-0 dark:border-surface-800">
                <th scope="row" className="px-4 py-2 text-left font-normal">
                  <span className="block">{t(PERMISSION_LABEL[p])}</span>
                  <code className="text-[13px] text-surface-500">{p}</code>
                </th>
                {roles.map((r) => (
                  <td key={r.roleId} className="px-3 py-2 text-center">
                    {r.unrestricted ? (
                      <Lock size={16} className="mx-auto text-surface-400" aria-label={t('Always granted (unrestricted role)')} />
                    ) : (
                      <label className="inline-flex h-11 w-11 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={draft[r.roleId]?.includes(p) ?? false}
                          onChange={() => toggle(r.roleId, p)}
                          aria-label={`${r.roleName} — ${t(PERMISSION_LABEL[p])}`}
                        />
                      </label>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="px-4 py-3" />
              {roles.map((r) => (
                <td key={r.roleId} className="px-3 py-3 text-center">
                  {!r.unrestricted && (
                    <button
                      type="button"
                      className="btn-primary inline-flex min-h-[44px] items-center gap-1.5 disabled:opacity-50"
                      disabled={!dirty(r) || saving !== null}
                      title={!dirty(r) ? t('No change to save') : undefined}
                      onClick={() => void save(r)}
                    >
                      {saving === r.roleId ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                      {t('Save')}
                    </button>
                  )}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
