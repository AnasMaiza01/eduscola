import { useEffect, useState } from 'preact/hooks';
import { api, qs } from '../api';
import { FEE_STATUS, FEE_TYPES, fmtDate, fmtMoney, label } from '../format';
import type { FeeTemplate, Student, StudentFee } from '../types';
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

interface TplForm {
  id?: string;
  name: string;
  type: string;
  amount: string;
  programId: string;
  semester: string;
  isRequired: boolean;
}

const emptyTpl = (): TplForm => ({ name: '', type: 'tuition', amount: '', programId: '', semester: '', isRequired: false });

export function Fees() {
  const [templates, setTemplates] = useState<FeeTemplate[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [assignments, setAssignments] = useState<StudentFee[]>([]);
  const [error, setError] = useState('');
  const [tplForm, setTplForm] = useState<TplForm | null>(null);
  const [assignForm, setAssignForm] = useState<{
    id?: string;
    studentId: string;
    feeTemplateId: string;
    academicYearId: string;
    amount: string;
    dueDate: string;
  } | null>(null);
  const [fStudent, setFStudent] = useState('');
  const [fStatus, setFStatus] = useState('');

  const loadTemplates = () =>
    api<FeeTemplate[]>('/api/fee-templates').then(setTemplates).catch((e) => setError(errText(e)));
  const loadStudents = () => api<Student[]>('/api/students').then(setStudents).catch(() => undefined);
  const loadAssignments = () =>
    api<StudentFee[]>(`/api/student-fees${qs({ studentId: fStudent, status: fStatus })}`)
      .then(setAssignments)
      .catch((e) => setError(errText(e)));

  useEffect(() => {
    loadTemplates();
    loadStudents();
  }, []);
  useEffect(() => { loadAssignments(); }, [fStudent, fStatus]);

  async function saveTpl(e: Event) {
    e.preventDefault();
    if (!tplForm) return;
    try {
      const body = {
        name: tplForm.name,
        type: tplForm.type,
        amount: Number(tplForm.amount),
        programId: tplForm.programId,
        semester: tplForm.semester,
        isRequired: tplForm.isRequired,
      };
      await api(tplForm.id ? `/api/fee-templates/${tplForm.id}` : '/api/fee-templates', {
        method: tplForm.id ? 'PUT' : 'POST',
        body,
      });
      setTplForm(null);
      await loadTemplates();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function saveAssign(e: Event) {
    e.preventDefault();
    if (!assignForm) return;
    try {
      const body: Record<string, unknown> = {
        studentId: assignForm.studentId,
        feeTemplateId: assignForm.feeTemplateId,
        academicYearId: assignForm.academicYearId,
        dueDate: assignForm.dueDate,
      };
      if (assignForm.amount !== '') body.amount = Number(assignForm.amount);
      await api(assignForm.id ? `/api/student-fees/${assignForm.id}` : '/api/student-fees', {
        method: assignForm.id ? 'PUT' : 'POST',
        body,
      });
      setAssignForm(null);
      await loadAssignments();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function del(path: string, msg: string) {
    if (!window.confirm(msg)) return;
    try {
      await api(path, { method: 'DELETE' });
      await Promise.all([loadTemplates(), loadAssignments()]);
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <div>
      <PageHeader title="Frais de scolarité" subtitle="Modèles de frais et affectation aux étudiants" />

      <div class="space-y-6">
        {/* ------- fee templates ------- */}
        <Card
          title="Modèles de frais"
          right={
            <Btn onClick={() => setTplForm(emptyTpl())}>+ Nouveau modèle</Btn>
          }
        >
          <ErrorBox message={error} />
          <div class="overflow-x-auto">
            <table class="w-full">
              <thead class="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th class={thCls}>Nom</th>
                  <th class={thCls}>Type</th>
                  <th class={`${thCls} text-right`}>Montant</th>
                  <th class={thCls}>Programme</th>
                  <th class={thCls}>Semestre</th>
                  <th class={thCls}>Obligatoire</th>
                  <th class={`${thCls} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-50">
                {templates.map((t) => (
                  <tr key={t.id} class={rowHover}>
                    <td className={`${tdCls} font-medium`}>{t.name}</td>
                    <td className={tdCls}>{label(FEE_TYPES, t.type)}</td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums`}>{fmtMoney(t.amount)}</td>
                    <td className={`${tdCls} text-slate-500`}>{t.programId || '—'}</td>
                    <td className={`${tdCls} text-slate-500`}>{t.semester || '—'}</td>
                    <td className={tdCls}>{t.isRequired ? '✔' : '—'}</td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      <button
                        class={iconBtn}
                        title="Modifier"
                        onClick={() =>
                          setTplForm({
                            id: t.id,
                            name: t.name,
                            type: t.type,
                            amount: String(t.amount),
                            programId: t.programId ?? '',
                            semester: t.semester ?? '',
                            isRequired: !!t.isRequired,
                          })
                        }
                      >
                        ✎
                      </button>
                      <button class={iconBtn} title="Supprimer" onClick={() => del(`/api/fee-templates/${t.id}`, `Supprimer le modèle « ${t.name} » ?`)}>
                        🗑
                      </button>
                    </td>
                  </tr>
                ))}
                {!templates.length && <EmptyRow colSpan={7} />}
              </tbody>
            </table>
          </div>
        </Card>

        {/* ------- assignments ------- */}
        <Card
          title="Frais affectés aux étudiants"
          right={
            <div class="flex flex-wrap items-center gap-2">
              <SelectInput value={fStudent} onChange={(e) => setFStudent((e.target as HTMLSelectElement).value)} class="!w-56">
                <option value="">Tous les étudiants</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})
                  </option>
                ))}
              </SelectInput>
              <SelectInput value={fStatus} onChange={(e) => setFStatus((e.target as HTMLSelectElement).value)} class="!w-40">
                <option value="">Tous statuts</option>
                {Object.entries(FEE_STATUS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </SelectInput>
              <Btn onClick={() => setAssignForm({ studentId: '', feeTemplateId: '', academicYearId: '', amount: '', dueDate: '' })}>
                + Affecter des frais
              </Btn>
            </div>
          }
        >
          <div class="overflow-x-auto">
            <table class="w-full">
              <thead class="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th class={thCls}>Étudiant</th>
                  <th class={thCls}>Frais</th>
                  <th class={`${thCls} text-right`}>Montant</th>
                  <th class={`${thCls} text-right`}>Payé</th>
                  <th className={`${thCls} text-right`}>Reste</th>
                  <th class={thCls}>Échéance</th>
                  <th class={thCls}>Statut</th>
                  <th class={`${thCls} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-50">
                {assignments.map((a) => (
                  <tr key={a.id} class={rowHover}>
                    <td className={`${tdCls} font-medium`}>
                      {a.studentName}
                      <span className="ml-1 text-xs text-slate-400">{a.studentCode}</span>
                    </td>
                    <td className={tdCls}>
                      {a.feeName}
                      <span className="ml-1 text-xs text-slate-400">{label(FEE_TYPES, a.feeType ?? '')}</span>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmtMoney(a.amount)}</td>
                    <td className={`${tdCls} text-right text-emerald-600 tabular-nums`}>{fmtMoney(a.paid ?? 0)}</td>
                    <td className={`${tdCls} text-right font-semibold text-rose-600 tabular-nums`}>{fmtMoney(Math.max(0, a.amount - (a.paid ?? 0)))}</td>
                    <td className={`${tdCls} text-slate-500`}>{fmtDate(a.dueDate)}</td>
                    <td className={tdCls}>
                      <Badge value={a.status} label={label(FEE_STATUS, a.status)} />
                    </td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      <button
                        class={iconBtn}
                        title="Modifier"
                        onClick={() =>
                          setAssignForm({
                            id: a.id,
                            studentId: a.studentId,
                            feeTemplateId: a.feeTemplateId,
                            academicYearId: a.academicYearId ?? '',
                            amount: String(a.amount),
                            dueDate: (a.dueDate || '').slice(0, 10),
                          })
                        }
                      >
                        ✎
                      </button>
                      <button class={iconBtn} title="Supprimer" onClick={() => del(`/api/student-fees/${a.id}`, 'Supprimer cette affectation de frais ?')}>
                        🗑
                      </button>
                    </td>
                  </tr>
                ))}
                {!assignments.length && <EmptyRow colSpan={8} />}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* ------- template modal ------- */}
      {tplForm && (
        <Modal title={tplForm.id ? 'Modifier le modèle' : 'Nouveau modèle de frais'} onClose={() => setTplForm(null)}>
          <form onSubmit={saveTpl} class="grid grid-cols-2 gap-4">
            <div class="col-span-2">
              <Field label="Nom du frais" required>
                <TextInput value={tplForm.name} required placeholder="ex : Frais d'inscription S1"
                  onInput={(e) => setTplForm({ ...tplForm, name: (e.target as HTMLInputElement).value })} />
              </Field>
            </div>
            <Field label="Type">
              <SelectInput value={tplForm.type} onChange={(e) => setTplForm({ ...tplForm, type: (e.target as HTMLSelectElement).value })}>
                {Object.entries(FEE_TYPES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Montant (DT)" required>
              <TextInput type="number" step="0.001" min="0" value={tplForm.amount} required
                onInput={(e) => setTplForm({ ...tplForm, amount: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Programme">
              <TextInput value={tplForm.programId} placeholder="ex : ING-INFO"
                onInput={(e) => setTplForm({ ...tplForm, programId: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Semestre">
              <TextInput value={tplForm.semester} placeholder="ex : S1"
                onInput={(e) => setTplForm({ ...tplForm, semester: (e.target as HTMLInputElement).value })} />
            </Field>
            <label class="col-span-2 flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={tplForm.isRequired}
                onChange={(e) => setTplForm({ ...tplForm, isRequired: (e.target as HTMLInputElement).checked })}
                class="h-4 w-4 rounded border-slate-300 accent-indigo-600" />
              Frais obligatoire pour tous les étudiants du programme
            </label>
            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setTplForm(null)}>Annuler</Btn>
              <Btn type="submit">{tplForm.id ? 'Enregistrer' : 'Créer'}</Btn>
            </div>
          </form>
        </Modal>
      )}

      {/* ------- assignment modal ------- */}
      {assignForm && (
        <Modal title={assignForm.id ? "Modifier l'affectation" : 'Affecter des frais à un étudiant'} onClose={() => setAssignForm(null)}>
          <form onSubmit={saveAssign} class="grid grid-cols-2 gap-4">
            <div class="col-span-2">
              <Field label="Étudiant" required>
                <SelectInput value={assignForm.studentId} required disabled={!!assignForm.id}
                  onChange={(e) => setAssignForm({ ...assignForm, studentId: (e.target as HTMLSelectElement).value })}>
                  <option value="">— Choisir un étudiant —</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </div>
            <div class="col-span-2">
              <Field label="Modèle de frais" required hint="Le montant du modèle est repris par défaut, ajustable ci-dessous.">
                <SelectInput value={assignForm.feeTemplateId} required disabled={!!assignForm.id}
                  onChange={(e) => {
                    const id = (e.target as HTMLSelectElement).value;
                    const t = templates.find((x) => x.id === id);
                    setAssignForm({ ...assignForm, feeTemplateId: id, amount: assignForm.amount || (t ? String(t.amount) : '') });
                  }}>
                  <option value="">— Choisir un modèle —</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} — {fmtMoney(t.amount)}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </div>
            <Field label="Montant (DT)" required={!assignForm.id}>
              <TextInput type="number" step="0.001" min="0" value={assignForm.amount} required={!assignForm.id}
                onInput={(e) => setAssignForm({ ...assignForm, amount: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Échéance">
              <TextInput type="date" value={assignForm.dueDate} max="2999-12-31"
                onInput={(e) => setAssignForm({ ...assignForm, dueDate: (e.target as HTMLInputElement).value })} />
            </Field>
            <div class="col-span-2">
              <Field label="Année académique">
                <TextInput value={assignForm.academicYearId} placeholder="ex : 2025/2026"
                  onInput={(e) => setAssignForm({ ...assignForm, academicYearId: (e.target as HTMLInputElement).value })} />
              </Field>
            </div>
            {!assignForm.dueDate && !assignForm.id && (
              <p class="col-span-2 text-xs text-slate-400">Astuce : sans échéance, le reste restera « en attente ».</p>
            )}
            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setAssignForm(null)}>Annuler</Btn>
              <Btn type="submit">{assignForm.id ? 'Enregistrer' : 'Affecter'}</Btn>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
