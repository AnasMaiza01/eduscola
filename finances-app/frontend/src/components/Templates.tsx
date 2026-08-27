import { useEffect, useRef, useState } from 'preact/hooks';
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
  errText,
  iconBtn,
  rowHover,
  tdCls,
  thCls,
} from '../ui';
import { fmtDate, fmtMoney } from '../format';
import {
  api,
  downloadBlob,
  fetchTemplateSettings,
  generateFromTemplate,
  setTemplateSetting,
  type TplSettings,
} from '../api';
import type { Invoice, Payment, Student, TeacherPayroll } from '../types';

interface TemplateInfo {
  name: string;
  size: number;
  modifiedAt: string;
  placeholders: string[];
  builtin: boolean;
}

const FIELD_HINT: Record<string, string> = {
  'RECU_PAIEMENT.docx': 'Utilisé pour les reçus de paiement.',
  'FACTURE.docx': 'Utilisé pour les factures (jusqu’à 6 lignes : Article 1..6, Montant 1..6).',
  'BULLETIN_PAIE.docx': 'Utilisé pour les bulletins de paie des enseignants.',
};

const DOC_KINDS: Array<{ key: keyof TplSettings; label: string; fallback: string }> = [
  { key: 'receipt', label: 'Reçu de paiement', fallback: 'RECU_PAIEMENT.docx' },
  { key: 'invoice', label: 'Facture', fallback: 'FACTURE.docx' },
  { key: 'payslip', label: 'Bulletin de paie', fallback: 'BULLETIN_PAIE.docx' },
];

type Entity = 'payment' | 'invoice' | 'payroll' | 'student';

const ENTITIES: Array<{ key: Entity; label: string }> = [
  { key: 'payment', label: 'Un paiement (reçu)' },
  { key: 'invoice', label: 'Une facture' },
  { key: 'payroll', label: 'Une ligne de paie' },
  { key: 'student', label: 'Un étudiant' },
];

export function Templates() {
  const [rows, setRows] = useState<TemplateInfo[]>([]);
  const [settings, setSettings] = useState<TplSettings | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<string | undefined>(undefined);

  // generation modal
  const [genTpl, setGenTpl] = useState<TemplateInfo | null>(null);
  const [entity, setEntity] = useState<Entity>('payment');
  const [items, setItems] = useState<Array<{ id: string; label: string }>>([]);
  const [itemId, setItemId] = useState('');
  const [genBusy, setGenBusy] = useState(false);
  const [genInfo, setGenInfo] = useState('');

  async function load() {
    try {
      setRows(await fetch('/api/templates').then((r) => r.json()));
      setSettings(await fetchTemplateSettings());
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }
  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!genTpl) return;
    let dead = false;
    setItems([]);
    setItemId('');
    setGenInfo('');
    (async () => {
      try {
        if (entity === 'payment') {
          const list = await api<Payment[]>('/api/payments');
          if (!dead)
            setItems(
              list.map((p) => ({
                id: p.id,
                label: `${p.receiptNumber} · ${p.studentName ?? ''} · ${fmtMoney(p.amount)} · ${fmtDate(p.date)}`,
              })),
            );
        } else if (entity === 'invoice') {
          const list = await api<Invoice[]>('/api/invoices');
          if (!dead)
            setItems(
              list.map((i) => ({
                id: i.id,
                label: `${i.invoiceNumber} · ${i.studentName ?? ''} · ${fmtMoney(i.total)} (${i.status})`,
              })),
            );
        } else if (entity === 'payroll') {
          const list = await api<TeacherPayroll[]>('/api/payroll');
          if (!dead)
            setItems(
              list.map((r) => ({
                id: r.id,
                label: `${r.teacherName ?? ''} · ${fmtDate(r.periodStart)} → ${fmtDate(r.periodEnd)} · net ${fmtMoney(r.netPay)}`,
              })),
            );
        } else {
          const list = await api<Student[]>('/api/students');
          if (!dead)
            setItems(list.map((s) => ({ id: s.id, label: `${s.code} · ${s.fullName ?? `${s.firstName} ${s.lastName}`}` })));
        }
      } catch (e) {
        if (!dead) setError(errText(e));
      }
    })();
    return () => {
      dead = true;
    };
  }, [genTpl, entity]);

  async function upload(file: File, replaceName?: string) {
    setBusy(true);
    setNotice('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (replaceName) fd.append('name', replaceName);
      const res = await fetch('/api/templates', { method: 'POST', body: fd });
      const data = (await res.json().catch(() => null)) as { name?: string; placeholders?: string[]; error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
      setNotice(`${data?.name ?? file.name} importé · ${(data?.placeholders ?? []).length} champ(s) détecté(s)`);
      await load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      replaceRef.current = undefined;
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function pickFiles(files: FileList | null) {
    const f = files?.[0];
    if (f) upload(f, replaceRef.current);
  }

  async function remove(t: TemplateInfo) {
    if (!window.confirm(`Supprimer « ${t.name} » ?${t.builtin ? ' La version par défaut sera restaurée.' : ''}`)) return;
    try {
      await fetch(`/api/templates/${encodeURIComponent(t.name)}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(errText(e));
    }
  }

  async function restore() {
    setBusy(true);
    try {
      await fetch('/api/templates/restore', { method: 'POST' });
      setNotice('Modèles par défaut restaurés.');
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function changeActive(docType: keyof TplSettings, name: string | null) {
    try {
      await setTemplateSetting(docType, name);
      setSettings(await fetchTemplateSettings());
      const k = DOC_KINDS.find((d) => d.key === docType);
      setNotice(name ? `« ${name} » sera utilisé pour : ${k?.label.toLowerCase()}.` : `Modèle par défaut rétabli pour : ${k?.label.toLowerCase()}.`);
    } catch (e) {
      setError(errText(e));
    }
  }

  async function runGenerate() {
    if (!genTpl || !itemId) return;
    setGenBusy(true);
    setGenInfo('');
    try {
      const { blob, unfilled } = await generateFromTemplate(genTpl.name, entity, itemId);
      downloadBlob(blob, genTpl.name.replace(/\.docx$/i, '') + '.docx');
      setGenInfo(
        unfilled.length
          ? `Document téléchargé — champs sans donnée connue, laissés tels quels : ${unfilled.join(', ')}`
          : 'Document généré et téléchargé — tous les champs ont été remplis.',
      );
    } catch (e) {
      setGenInfo(`Erreur : ${errText(e)}`);
    } finally {
      setGenBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title="Modèles de documents" subtitle="Téléversez vos propres modèles Word (.docx) avec des champs [……Nom du champ……]">
        <Btn kind="secondary" onClick={restore} disabled={busy}>Restaurer les modèles par défaut</Btn>
      </PageHeader>

      <ErrorBox message={error} />
      {notice && (
        <div class="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700">{notice}</div>
      )}

      <Card title="Modèles actifs par type de document" class="mb-6">
        <p class="-mt-1 mb-4 text-xs text-slate-500">
          Choisissez quel fichier sert à générer chaque type de document. « Par défaut » utilise le modèle intégré d’origine.
        </p>
        <div class="grid gap-4 sm:grid-cols-3">
          {DOC_KINDS.map((k) => (
            <Field label={k.label}>
              <SelectInput
                value={settings?.[k.key] ?? ''}
                onChange={(e) => changeActive(k.key, (e.target as HTMLSelectElement).value || null)}
              >
                <option value="">Par défaut ({k.fallback})</option>
                {rows.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </SelectInput>
            </Field>
          ))}
        </div>
      </Card>

      <div
        class={`mb-6 rounded-xl border-2 border-dashed p-8 text-center transition ${
          dragging ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-300 bg-white'
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setDragging(false);
          pickFiles(e.dataTransfer?.files ?? null);
        }}
        onClick={() => !busy && fileRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}
      >
        <input ref={fileRef} type="file" accept=".docx" class="hidden" onChange={(e) => pickFiles((e.target as HTMLInputElement).files)} />
        <div class="text-3xl">⇪</div>
        <p class="mt-2 text-sm font-medium text-slate-700">
          {busy ? 'Import en cours…' : 'Glissez un fichier .docx ici, ou cliquez pour choisir un fichier'}
        </p>
        <p class="mt-1 text-xs text-slate-400">
          Déposez un modèle portant le même nom qu’un modèle existant pour le remplacer (ex : RECU_PAIEMENT.docx).
        </p>
      </div>

      <Card title={`${rows.length} modèle(s)`}>
        <div class="overflow-x-auto">
          <table class="w-full">
            <thead class="border-b border-slate-100 bg-slate-50/60">
              <tr>
                <th class={thCls}>Fichier</th>
                <th className={`${thCls} text-right`}>Taille</th>
                <th class={thCls}>Modifié</th>
                <th class={thCls}>Champs</th>
                <th class={thCls}>Type</th>
                <th class={`${thCls} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-50">
              {rows.map((t) => (
                <tr key={t.name} class={rowHover}>
                  <td className={`${tdCls} font-mono text-xs font-semibold`} title={FIELD_HINT[t.name] ?? ''}>
                    {t.name}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{Math.max(1, Math.round(t.size / 1024))} Ko</td>
                  <td className={`${tdCls} text-slate-500`}>{fmtDate(t.modifiedAt)}</td>
                  <td className={tdCls}>
                    {t.placeholders.length === 0 ? (
                      <span class="text-xs text-slate-400">aucun champ détecté</span>
                    ) : expanded === t.name ? (
                      <div class="flex max-w-md flex-wrap gap-1">
                        {t.placeholders.map((p) => (
                          <span key={p} class="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] text-indigo-700 ring-1 ring-inset ring-indigo-600/20">
                            {p}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <button class="text-xs font-medium text-indigo-600 hover:text-indigo-800" onClick={() => setExpanded(t.name)}>
                        {t.placeholders.length} champ(s) — afficher
                      </button>
                    )}
                  </td>
                  <td className={tdCls}>
                    {t.builtin ? (
                      <Badge value="draft" label="Intégré" />
                    ) : (
                      <span class="inline-flex items-center rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700 ring-1 ring-inset ring-violet-600/20">
                        Personnalisé
                      </span>
                    )}
                  </td>
                  <td className={`${tdCls} text-right whitespace-nowrap`}>
                    <button class={iconBtn} title="Générer un document avec ce modèle" onClick={() => setGenTpl(t)}>⚡</button>
                    <a href={`/api/templates/${encodeURIComponent(t.name)}`} download class={iconBtn} title="Télécharger">⤓</a>
                    <button
                      class={iconBtn}
                      title="Remplacer ce fichier"
                      onClick={() => {
                        replaceRef.current = t.name;
                        fileRef.current?.click();
                      }}
                    >
                      ✎
                    </button>
                    <button class={iconBtn} title="Supprimer" onClick={() => remove(t)}>🗑</button>
                  </td>
                </tr>
              ))}
              {!rows.length && <EmptyRow colSpan={6} label="Aucun modèle — importez ou restaurez les modèles par défaut" />}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Comment ça marche" class="mt-6">
        <ul class="list-inside list-disc space-y-1.5 text-sm text-slate-600">
          <li>Un modèle est un document Word <b>.docx</b> contenant des champs à la syntaxe <code class="rounded bg-slate-100 px-1 font-mono text-xs">[……Nom du champ……]</code>.</li>
          <li><b>Deux façons de l'utiliser :</b> le choisir comme modèle actif d'un type de document (reçu, facture, bulletin) ci-dessus, ou cliquer sur ⚡ pour le remplir à la demande avec les données d'un paiement, d'une facture, d'une ligne de paie ou d'un étudiant.</li>
          <li>À la génération, seuls les champs dont le nom correspond à une donnée disponible sont remplis — les autres restent visibles dans le document.</li>
          <li>Pour personnaliser un reçu / facture / bulletin : téléchargez-le (⤓), modifiez-le dans Word en conservant les champs, puis remplacez-le (✎).</li>
        </ul>
      </Card>

      {genTpl && (
        <Modal title={`Générer avec « ${genTpl.name} »`} onClose={() => setGenTpl(null)}>
          <div class="space-y-4">
            <div class="flex flex-wrap gap-1">
              {genTpl.placeholders.length === 0 ? (
                <span class="text-xs text-slate-400">Aucun champ détecté — le document sera généré tel quel.</span>
              ) : (
                genTpl.placeholders.map((p) => (
                  <span key={p} class="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] text-indigo-700 ring-1 ring-inset ring-indigo-600/20">
                    {p}
                  </span>
                ))
              )}
            </div>
            <Field label="Remplir avec les données de…" required>
              <SelectInput value={entity} onChange={(e) => setEntity((e.target as HTMLSelectElement).value as Entity)}>
                {ENTITIES.map((en) => (
                  <option key={en.key} value={en.key}>
                    {en.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Élément" required hint={items.length ? undefined : 'Aucun élément disponible pour ce type.'}>
              <SelectInput value={itemId} onChange={(e) => setItemId((e.target as HTMLSelectElement).value)}>
                <option value="">— choisir —</option>
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            {genInfo && (
              <div class={`rounded-lg border px-3 py-2 text-sm ${genInfo.startsWith('Erreur') ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
                {genInfo}
              </div>
            )}
            <div class="flex justify-end gap-2">
              <Btn kind="secondary" onClick={() => setGenTpl(null)}>Fermer</Btn>
              <Btn onClick={runGenerate} disabled={!itemId || genBusy}>{genBusy ? 'Génération…' : '⚡ Générer et télécharger'}</Btn>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
