import { useEffect, useState } from 'preact/hooks';
import { api, qs } from '../api';
import { fmtDate, fmtMoney, todayIso } from '../format';
import type { Teacher, TeacherPayroll } from '../types';
import {
  Badge,
  Btn,
  Card,
  EmptyRow,
  ErrorBox,
  Field,
  Modal,
  PageHeader,
  SelectInput,
  TextInput,
  errText,
  iconBtn,
  rowHover,
  tdCls,
  thCls,
} from '../ui';

interface TeacherForm {
  id?: string;
  firstName: string;
  lastName: string;
  email: string;
  specialization: string;
  hireDate: string;
  status: string;
  hourlyRate: string;
}

interface PayForm {
  id?: string;
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  hoursWorked: string;
  hourlyRate: string;
  deductions: string;
  status: string;
}

const emptyTeacher = (): TeacherForm => ({
  firstName: '',
  lastName: '',
  email: '',
  specialization: '',
  hireDate: todayIso(),
  status: 'active',
  hourlyRate: '',
});

export function Payroll() {
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [rows, setRows] = useState<TeacherPayroll[]>([]);
  const [error, setError] = useState('');
  const [tForm, setTForm] = useState<TeacherForm | null>(null);
  const [pForm, setPForm] = useState<PayForm | null>(null);
  const [filters, setFilters] = useState({ teacherId: '', status: '' });

  const loadTeachers = () =>
    api<Teacher[]>('/api/payroll/teachers').then(setTeachers).catch((e) => setError(errText(e)));

  async function load() {
    try {
      setRows(await api<TeacherPayroll[]>(`/api/payroll${qs({ ...filters })}`));
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }
  useEffect(() => {
    loadTeachers();
  }, []);
  useEffect(() => { load(); }, [filters]);

  async function saveTeacher(e: Event) {
    e.preventDefault();
    if (!tForm) return;
    try {
      await api(tForm.id ? `/api/payroll/teachers/${tForm.id}` : '/api/payroll/teachers', {
        method: tForm.id ? 'PUT' : 'POST',
        body: {
          firstName: tForm.firstName,
          lastName: tForm.lastName,
          email: tForm.email,
          specialization: tForm.specialization,
          hireDate: tForm.hireDate,
          status: tForm.status,
          hourlyRate: Number(tForm.hourlyRate) || 0,
        },
      });
      setTForm(null);
      await loadTeachers();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function savePay(e: Event) {
    e.preventDefault();
    if (!pForm) return;
    try {
      await api(pForm.id ? `/api/payroll/${pForm.id}` : '/api/payroll', {
        method: pForm.id ? 'PUT' : 'POST',
        body: {
          teacherId: pForm.teacherId,
          periodStart: pForm.periodStart,
          periodEnd: pForm.periodEnd,
          hoursWorked: Number(pForm.hoursWorked),
          hourlyRate: pForm.hourlyRate !== '' ? Number(pForm.hourlyRate) : undefined,
          deductions: Number(pForm.deductions) || 0,
          status: pForm.status,
        },
      });
      setPForm(null);
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function markPaid(p: TeacherPayroll) {
    try {
      await api(`/api/payroll/${p.id}`, { method: 'PUT', body: { status: 'paid' } });
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function removeTeacher(t: Teacher) {
    if (!window.confirm(`Supprimer l'enseignant ${t.firstName} ${t.lastName} ? Ses lignes de paie seront également supprimées.`)) return;
    try {
      await api(`/api/payroll/teachers/${t.id}`, { method: 'DELETE' });
      await Promise.all([loadTeachers(), load()]);
    } catch (err) {
      setError(errText(err));
    }
  }

  async function removePay(p: TeacherPayroll) {
    if (!window.confirm('Supprimer cette ligne de paie ?')) return;
    try {
      await api(`/api/payroll/${p.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  function newPayFor(t?: Teacher): PayForm {
    const monthStart = `${todayIso().slice(0, 7)}-01`;
    return {
      teacherId: t?.id ?? '',
      periodStart: monthStart,
      periodEnd: todayIso(),
      hoursWorked: '',
      hourlyRate: t ? String(t.hourlyRate) : '',
      deductions: '',
      status: 'pending',
    };
  }

  const preview = pForm
    ? (() => {
        const gross = (Number(pForm.hoursWorked) || 0) * (Number(pForm.hourlyRate) || 0);
        return { gross, net: gross - (Number(pForm.deductions) || 0) };
      })()
    : null;

  return (
    <div>
      <PageHeader title="Horaire enseignants" subtitle="Paie des enseignants basée sur les heures travaillées">
        <Btn onClick={() => setPForm(newPayFor())}>+ Nouvelle ligne de paie</Btn>
      </PageHeader>

      <ErrorBox message={error} />

      <div class="space-y-6">
        <Card title="Enseignants" right={<Btn kind="secondary" onClick={() => setTForm(emptyTeacher())}>+ Nouvel enseignant</Btn>}>
          <div class="overflow-x-auto">
            <table class="w-full">
              <thead class="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th class={thCls}>Nom</th>
                  <th class={thCls}>Spécialité</th>
                  <th class={thCls}>Email</th>
                  <th class={thCls}>Embauche</th>
                  <th className={`${thCls} text-right`}>Taux horaire</th>
                  <th className={`${thCls} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-50">
                {teachers.map((t) => (
                  <tr key={t.id} class={rowHover}>
                    <td className={`${tdCls} font-medium`}>
                      {t.firstName} {t.lastName}
                      {t.status !== 'active' && <span className="ml-2 text-xs text-slate-400">(inactif)</span>}
                    </td>
                    <td className={tdCls}>{t.specialization || '—'}</td>
                    <td className={`${tdCls} text-slate-500`}>{t.email || '—'}</td>
                    <td className={tdCls}>{fmtDate(t.hireDate)}</td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums`}>{fmtMoney(t.hourlyRate)}</td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      <button class={iconBtn} title="Nouvelle paie" onClick={() => setPForm(newPayFor(t))}>❖</button>
                      <button
                        class={iconBtn}
                        title="Modifier"
                        onClick={() =>
                          setTForm({
                            id: t.id,
                            firstName: t.firstName,
                            lastName: t.lastName,
                            email: t.email ?? '',
                            specialization: t.specialization ?? '',
                            hireDate: (t.hireDate || '').slice(0, 10),
                            status: t.status,
                            hourlyRate: String(t.hourlyRate),
                          })
                        }
                      >
                        ✎
                      </button>
                      <button class={iconBtn} title="Supprimer" onClick={() => removeTeacher(t)}>🗑</button>
                    </td>
                  </tr>
                ))}
                {!teachers.length && <EmptyRow colSpan={6} />}
              </tbody>
            </table>
          </div>
        </Card>

        <Card
          title={`Lignes de paie (${rows.length})`}
          right={
            <div class="flex flex-wrap items-center gap-2">
              <SelectInput value={filters.teacherId} onChange={(e) => setFilters({ ...filters, teacherId: (e.target as HTMLSelectElement).value })} class="!w-56">
                <option value="">Tous les enseignants</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>
                ))}
              </SelectInput>
              <SelectInput value={filters.status} onChange={(e) => setFilters({ ...filters, status: (e.target as HTMLSelectElement).value })} class="!w-36">
                <option value="">Tous statuts</option>
                <option value="pending">En attente</option>
                <option value="paid">Payé</option>
              </SelectInput>
            </div>
          }
        >
          <div class="overflow-x-auto">
            <table class="w-full">
              <thead class="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th class={thCls}>Enseignant</th>
                  <th class={thCls}>Période</th>
                  <th className={`${thCls} text-right`}>Heures</th>
                  <th className={`${thCls} text-right`}>Taux</th>
                  <th className={`${thCls} text-right`}>Brut</th>
                  <th className={`${thCls} text-right`}>Déductions</th>
                  <th className={`${thCls} text-right`}>Net</th>
                  <th class={thCls}>Statut</th>
                  <th className={`${thCls} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-50">
                {rows.map((p) => (
                  <tr key={p.id} class={rowHover}>
                    <td className={`${tdCls} font-medium`} title={p.specialization ?? ''}>{p.teacherName}</td>
                    <td className={`${tdCls} whitespace-nowrap text-slate-500`}>
                      {fmtDate(p.periodStart)} → {fmtDate(p.periodEnd)}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{p.hoursWorked}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmtMoney(p.hourlyRate)}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmtMoney(p.grossPay)}</td>
                    <td className={`${tdCls} text-right tabular-nums text-rose-500`}>{fmtMoney(p.deductions)}</td>
                    <td className={`${tdCls} text-right font-bold tabular-nums text-emerald-600`}>{fmtMoney(p.netPay)}</td>
                    <td className={tdCls}>
                      <Badge value={p.status} label={p.status === 'paid' ? 'Payé' : 'En attente'} />
                    </td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      <a href={`/api/payroll/${p.id}/payslip`} download class={iconBtn} title="Télécharger le bulletin de paie">⤓</a>
                      {p.status !== 'paid' && (
                        <button class={iconBtn} title="Marquer payé" onClick={() => markPaid(p)}>✔</button>
                      )}
                      <button
                        class={iconBtn}
                        title="Modifier"
                        onClick={() =>
                          setPForm({
                            id: p.id,
                            teacherId: p.teacherId,
                            periodStart: p.periodStart.slice(0, 10),
                            periodEnd: p.periodEnd.slice(0, 10),
                            hoursWorked: String(p.hoursWorked),
                            hourlyRate: String(p.hourlyRate),
                            deductions: String(p.deductions),
                            status: p.status,
                          })
                        }
                      >
                        ✎
                      </button>
                      <button class={iconBtn} title="Supprimer" onClick={() => removePay(p)}>🗑</button>
                    </td>
                  </tr>
                ))}
                {!rows.length && <EmptyRow colSpan={9} />}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* teacher modal */}
      {tForm && (
        <Modal title={tForm.id ? "Modifier l'enseignant" : 'Nouvel enseignant'} onClose={() => setTForm(null)}>
          <form onSubmit={saveTeacher} class="grid grid-cols-2 gap-4">
            <Field label="Prénom" required>
              <TextInput value={tForm.firstName} required onInput={(e) => setTForm({ ...tForm, firstName: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Nom" required>
              <TextInput value={tForm.lastName} required onInput={(e) => setTForm({ ...tForm, lastName: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Spécialité">
              <TextInput value={tForm.specialization} placeholder="ex : Mathématiques"
                onInput={(e) => setTForm({ ...tForm, specialization: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Email">
              <TextInput type="email" value={tForm.email}
                onInput={(e) => setTForm({ ...tForm, email: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Date d'embauche">
              <TextInput type="date" value={tForm.hireDate} max="2999-12-31"
                onInput={(e) => setTForm({ ...tForm, hireDate: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Statut">
              <SelectInput value={tForm.status} onChange={(e) => setTForm({ ...tForm, status: (e.target as HTMLSelectElement).value })}>
                <option value="active">Actif</option>
                <option value="inactive">Inactif</option>
              </SelectInput>
            </Field>
            <div class="col-span-2">
              <Field label="Taux horaire (DT)" required hint="Utilisé par défaut lors du calcul de la paie.">
                <TextInput type="number" step="0.001" min="0" value={tForm.hourlyRate} required
                  onInput={(e) => setTForm({ ...tForm, hourlyRate: (e.target as HTMLInputElement).value })} />
              </Field>
            </div>
            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setTForm(null)}>Annuler</Btn>
              <Btn type="submit">{tForm.id ? 'Enregistrer' : 'Créer'}</Btn>
            </div>
          </form>
        </Modal>
      )}

      {/* payroll modal */}
      {pForm && (
        <Modal title={pForm.id ? 'Modifier la ligne de paie' : 'Nouvelle ligne de paie'} onClose={() => setPForm(null)}>
          <form onSubmit={savePay} class="grid grid-cols-2 gap-4">
            <div class="col-span-2">
              <Field label="Enseignant" required>
                <SelectInput
                  value={pForm.teacherId}
                  required
                  onChange={(e) => {
                    const id = (e.target as HTMLSelectElement).value;
                    const t = teachers.find((x) => x.id === id);
                    setPForm({ ...pForm, teacherId: id, hourlyRate: t ? String(t.hourlyRate) : pForm.hourlyRate });
                  }}
                >
                  <option value="">— Choisir un enseignant —</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.firstName} {t.lastName} — {fmtMoney(t.hourlyRate)}/h
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </div>
            <Field label="Début de période" required>
              <TextInput type="date" value={pForm.periodStart} required max="2999-12-31"
                onInput={(e) => setPForm({ ...pForm, periodStart: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Fin de période" required>
              <TextInput type="date" value={pForm.periodEnd} required max="2999-12-31"
                onInput={(e) => setPForm({ ...pForm, periodEnd: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Heures travaillées" required>
              <TextInput type="number" step="0.5" min="0.5" value={pForm.hoursWorked} required
                onInput={(e) => setPForm({ ...pForm, hoursWorked: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Taux horaire (DT)" hint="Prérempli depuis la fiche enseignant.">
              <TextInput type="number" step="0.001" min="0" value={pForm.hourlyRate} required
                onInput={(e) => setPForm({ ...pForm, hourlyRate: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Déductions (DT)">
              <TextInput type="number" step="0.001" min="0" value={pForm.deductions}
                onInput={(e) => setPForm({ ...pForm, deductions: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Statut">
              <SelectInput value={pForm.status} onChange={(e) => setPForm({ ...pForm, status: (e.target as HTMLSelectElement).value })}>
                <option value="pending">En attente</option>
                <option value="paid">Payé</option>
              </SelectInput>
            </Field>
            {preview && (
              <div class="col-span-2 rounded-lg border border-emerald-100 bg-emerald-50/50 px-3 py-2 text-sm">
                <span class="text-slate-600">Brut :</span>{' '}
                <b class="tabular-nums">{fmtMoney(preview.gross)}</b>
                <span class="mx-3 text-slate-300">|</span>
                <span class="text-slate-600">Net à payer :</span>{' '}
                <b class="tabular-nums text-emerald-700">{fmtMoney(preview.net)}</b>
              </div>
            )}
            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setPForm(null)}>Annuler</Btn>
              <Btn type="submit">{pForm.id ? 'Enregistrer' : 'Calculer et enregistrer'}</Btn>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
