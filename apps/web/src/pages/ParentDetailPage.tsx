import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { Users, Loader2, UserPlus, Trash2, ChevronRight, Contact, Mail, Phone, CalendarDays } from 'lucide-react';
import {
  apiGetParent, apiUpdateParent, apiParentChildren, apiListStudents,
  apiLinkParentStudent, apiUnlinkParentStudent,
  Parent, ParentChild, Student,
} from '../api';
import { useSubscription } from '../subscription';
import { RecordDetail, DetailSection } from '../components/RecordDetail';
import { SectionTitle } from '../components/ProfileLayout';
import { ImpersonateButton } from '../components/ImpersonateButton';
import { useI18n } from '../i18n';

/**
 * The full record for one parent.
 *
 * Unlike students and teachers there are NO hidden columns to surface — the
 * parents table is only name/email/phone. What a parent record actually means
 * is WHO THEIR CHILDREN ARE, so the substance of this page is the linked
 * students: listed, navigable to each child's own detail page, and editable
 * (link / unlink) in place.
 *
 * Every route behind it is Admin/Manager (the parents controller carries a
 * class-level @Roles), which is why children link straight through to the
 * student detail page — the same audience may open both.
 */
const sectionsFor = (t: ReturnType<typeof useI18n>['t']): DetailSection[] => [
  {
    title: t('Contact'),
    icon: Contact,
    fields: [
      { key: 'name', label: t('Full name') },
      { key: 'email', label: t('Email'), kind: 'email' },
      { key: 'phone', label: t('Phone'), kind: 'tel' },
    ],
  },
];

export function ParentDetailPage() {
  const { t, formatDate } = useI18n();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { canWrite } = useSubscription();
  // 'parents' is not a registered feature key anywhere (MANAGEABLE_FEATURES/
  // FEATURES_MAP only have 'parent-portal', the same key this route's own
  // FeatureGate uses) — canWrite('parents') could never be true for ANY role
  // on ANY tier, permanently hiding link/unlink/edit/delete here. Found via
  // the Playwright suite (parents.spec.ts's link-a-child test).
  const mayWrite = canWrite('parent-portal');

  const [parent, setParent] = useState<Parent | null>(null);
  const [children, setChildren] = useState<ParentChild[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadChildren() {
    setChildren(await apiParentChildren(id).catch(() => []));
  }

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetParent(id)
      .then((p) => { if (live) setParent(p); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    apiParentChildren(id).then((c) => live && setChildren(c)).catch(() => undefined);
    apiListStudents().then((s) => live && setStudents(s)).catch(() => undefined);
    return () => { live = false; };
  }, [id]);

  /** Students not already linked — linking one twice is a 4xx, so don't offer it. */
  const linkable = useMemo(() => {
    const taken = new Set(children.map((c) => String(c.id)));
    return students.filter((s) => !taken.has(String(s.id)));
  }, [students, children]);

  async function link() {
    if (!linking) return;
    setBusy(true);
    setError(null);
    try {
      await apiLinkParentStudent(id, linking);
      setLinking('');
      await loadChildren();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function unlink(studentId: string) {
    // A parent must keep at least one child (enforced at creation); removing the
    // last link here would leave a parent who can see nothing.
    if (children.length <= 1) {
      setError(t('A parent must stay linked to at least one student. Link another child first.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiUnlinkParentStudent(id, studentId);
      await loadChildren();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }
  if (error && !parent) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <button onClick={() => navigate('/dashboard/scolarite?tab=parents')} className="text-sm font-medium text-surface-500 hover:text-surface-800">← {t('Back to parents')}</button>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!parent) return null;

  const childrenCard = (
    <div className="card space-y-3">
      <SectionTitle title={t('Children ({n})', { n: children.length })} icon={Users} />

      {error && parent && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {children.length === 0 ? (
        <p className="text-sm text-surface-500">{t('No students are linked to this parent.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {children.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
              <Link
                to={`/dashboard/students/${c.id}`}
                className="group flex min-w-0 flex-col text-sm hover:text-brand-700 dark:hover:text-brand-300"
              >
                <span className="truncate font-medium">
                  {c.name ?? `#${c.id}`}
                  <ChevronRight size={13} className="ml-0.5 inline opacity-0 transition group-hover:opacity-100" />
                </span>
                {c.email && <span className="truncate text-xs text-surface-500">{c.email}</span>}
              </Link>
              {mayWrite && (
                <button
                  onClick={() => unlink(String(c.id))}
                  disabled={busy}
                  title={t('Unlink this child')}
                  className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:bg-red-500/10"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {mayWrite && (
        <div className="flex flex-wrap items-center gap-2 border-t border-surface-100 pt-3 dark:border-surface-800">
          <select className="field max-w-xs" value={linking} onChange={(e) => setLinking(e.target.value)}>
            <option value="">{t('Link another child…')}</option>
            {linkable.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{s.email ? ` · ${s.email}` : ''}</option>
            ))}
          </select>
          <button className="btn-primary" onClick={link} disabled={!linking || busy}>
            {busy ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <UserPlus size={15} className="mr-1.5" />} {t('Link')}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <RecordDetail
      record={parent as unknown as Record<string, unknown>}
      sections={sectionsFor(t)}
      mayWrite={mayWrite}
      editLabel={t('Edit parent')}
      backTo="/dashboard/scolarite?tab=parents"
      backLabel={t('Back to parents')}
      title={parent.name}
      contact={
        <>
          {parent.email && (
            <a href={`mailto:${parent.email}`} className="inline-flex items-center gap-1.5 hover:text-brand-600">
              <Mail size={14} /> {parent.email}
            </a>
          )}
          {parent.phone && <span className="inline-flex items-center gap-1.5"><Phone size={14} /> {parent.phone}</span>}
          <span className="text-surface-400">#{parent.id}</span>
        </>
      }
      actions={<ImpersonateButton email={parent.email} kind="parent" recordId={parent.id} />}
      facts={[
        { icon: Users, label: t('Children'), value: String(children.length) },
        { icon: Phone, label: t('Phone'), value: parent.phone ?? '' },
        { icon: Mail, label: t('Email'), value: parent.email ?? '' },
        { icon: CalendarDays, label: t('Created'), value: parent.createdAt ? formatDate(parent.createdAt) : '' },
      ]}
      onSave={async (changed) => { setParent(await apiUpdateParent(parent.id, changed)); }}
      tabs={[{ id: 'children', label: t('Children ({n})', { n: children.length }), icon: Users, content: childrenCard }]}
    />
  );
}
