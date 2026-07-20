import { useEffect, useState } from 'react';
import { Users, ClipboardList, CalendarCheck, FileSignature, Wallet, Heart } from 'lucide-react';
import {
  apiParentMe, apiParentPortalChildren, apiParentChildGrades, apiParentChildAttendance, apiParentChildPayments, apiParentDocuments, apiParentSignDocument,
  Parent, ParentChild, Grade, AttendanceSession, Payment, DocumentRequest, weightedAverage,
  portalTabFeature,
} from '../api';
import { useSubscription } from '../subscription';
import { PortalHeader, TabBar, Panel, Table, Row, Stat, PortalError, Loading } from './TeacherPortalPage';

const money = (n: number) => `${n.toFixed(2)} DT`;
type Tab = 'grades' | 'attendance' | 'payments' | 'documents';
const ALL_TABS: Array<{ key: Tab; label: string; icon: JSX.Element }> = [
  { key: 'grades', label: 'Grades', icon: <ClipboardList size={16} /> },
  { key: 'attendance', label: 'Attendance', icon: <CalendarCheck size={16} /> },
  { key: 'payments', label: 'Payments', icon: <Wallet size={16} /> },
  { key: 'documents', label: 'Documents', icon: <FileSignature size={16} /> },
];

export function ParentPortalPage() {
  const { hasFeature } = useSubscription();
  const [parent, setParent] = useState<Parent | null>(null);
  const [children, setChildren] = useState<ParentChild[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Each tab is its own grantable feature (portal.parent.<tab>).
  const TABS = ALL_TABS.filter((t) => hasFeature(portalTabFeature('parent', t.key)));
  const [tab, setTab] = useState<Tab>(TABS[0]?.key ?? 'grades');

  useEffect(() => {
    apiParentMe().then((r) => setParent(r.parent)).catch((e) => setError((e as Error).message));
    apiParentPortalChildren().then((r) => { setChildren(r.children); if (r.children[0]) setSelected(r.children[0].id); }).catch(() => setChildren([]));
  }, []);
  // Permissions arrive asynchronously — snap off any tab that isn't granted.
  const tabKeys = TABS.map((t) => t.key).join(',');
  useEffect(() => {
    if (TABS.length > 0 && !TABS.some((t) => t.key === tab)) setTab(TABS[0].key);
  }, [tabKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <PortalError title="Parent Portal" message={error} />;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PortalHeader icon={<Heart size={22} />} title="Parent Portal" subtitle={parent ? `Welcome, ${parent.name}` : 'Loading…'} />

      {children === null ? (
        <Loading />
      ) : children.length === 0 ? (
        <div className="card py-12 text-center text-sm text-surface-500">No children are linked to your account yet. Contact the school to link your children.</div>
      ) : (
        <>
          <div className="card">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300"><Users size={16} /> My Children</p>
            <div className="flex flex-wrap gap-2">
              {children.map((c) => (
                <button key={c.id} onClick={() => setSelected(c.id)}
                  className={'rounded-lg px-3 py-1.5 text-sm font-medium transition ' + (selected === c.id ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-700 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}>
                  {c.name ?? `#${c.id}`}
                </button>
              ))}
            </div>
          </div>

          {selected && (
            <>
              <TabBar
                tabs={TABS}
                active={tab}
                onChange={(t) => setTab(t as Tab)}
              />
              {tab === 'grades' && <ChildGrades studentId={selected} />}
              {tab === 'attendance' && <ChildAttendance studentId={selected} />}
              {tab === 'payments' && <ChildPayments studentId={selected} />}
              {tab === 'documents' && <ChildDocuments studentId={selected} />}
            </>
          )}
        </>
      )}
    </div>
  );
}

function ChildGrades({ studentId }: { studentId: string }) {
  const [rows, setRows] = useState<Grade[] | null>(null);
  useEffect(() => { setRows(null); apiParentChildGrades(studentId).then((r) => setRows(r.grades)).catch(() => setRows([])); }, [studentId]);
  const avg = rows && rows.length ? weightedAverage(rows) : null;
  return (
    <div className="space-y-4">
      {avg !== null && <Stat label="Weighted average" value={avg.toFixed(2)} tone="text-brand-700 dark:text-brand-300" />}
      <Panel data={rows} empty="No grades yet.">
        {(list: Grade[]) => (
          <Table head={['Class', 'Type', 'Value', 'Coef', 'Date']}>
            {list.map((g) => (<Row key={g.id} cells={[g.class_name ?? '—', g.type ?? '—', g.value, g.coefficient, g.date?.slice(0, 10) ?? '—']} />))}
          </Table>
        )}
      </Panel>
    </div>
  );
}
function ChildAttendance({ studentId }: { studentId: string }) {
  const [rows, setRows] = useState<AttendanceSession[] | null>(null);
  useEffect(() => { setRows(null); apiParentChildAttendance(studentId).then((r) => setRows(r.sessions)).catch(() => setRows([])); }, [studentId]);
  return (
    <Panel data={rows} empty="No attendance records.">
      {(list: AttendanceSession[]) => (
        <Table head={['Class', 'Date', 'Status']}>
          {list.map((s) => (<Row key={s.id} cells={[s.className ?? '—', s.date, s.records[0] ? s.records[0].status : '—']} />))}
        </Table>
      )}
    </Panel>
  );
}
function ChildPayments({ studentId }: { studentId: string }) {
  const [rows, setRows] = useState<Payment[] | null>(null);
  useEffect(() => { setRows(null); apiParentChildPayments(studentId).then((r) => setRows(r.payments)).catch(() => setRows([])); }, [studentId]);
  return (
    <Panel data={rows} empty="No payments on record.">
      {(list: Payment[]) => (
        <Table head={['Description', 'Amount', 'Due', 'Status']}>
          {list.map((p) => (<Row key={p.id} cells={[p.description ?? 'Payment', money(p.amount), p.dueDate, p.status]} />))}
        </Table>
      )}
    </Panel>
  );
}

/** Documents across the parent's children, with the e-signature action. */
function ChildDocuments({ studentId }: { studentId: string }) {
  const [rows, setRows] = useState<DocumentRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => apiParentDocuments().then((all) => setRows(all.filter((r) => String(r.studentId) === String(studentId)))).catch(() => setRows([]));
  useEffect(() => { setRows(null); reload(); }, [studentId]); // eslint-disable-line react-hooks/exhaustive-deps
  async function sign(r: DocumentRequest) {
    if (!window.confirm(`Sign "${r.typeName}" electronically? This records your name and the date.`)) return;
    setError(null);
    try {
      await apiParentSignDocument(r.id);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <Panel data={rows} empty="No documents for this child.">
        {(list: DocumentRequest[]) => (
          <Table head={['Document', 'Status', 'Signature', '']}>
            {list.map((r) => (
              <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800">
                <td className="px-4 py-2.5">{r.typeName}</td>
                <td className="px-4 py-2.5">{r.status}</td>
                <td className="px-4 py-2.5 text-xs">
                  {!r.requiresSignature ? '—' : r.signedBy ? `signed ${r.signedAt ? new Date(r.signedAt).toLocaleDateString() : ''}` : 'awaiting your signature'}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {r.requiresSignature && !r.signedBy && (
                    <button onClick={() => sign(r)} className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700">
                      Sign electronically
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}
